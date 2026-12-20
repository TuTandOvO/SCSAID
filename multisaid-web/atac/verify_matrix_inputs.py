"""Check all original peak counts for the three time-limited runs before fragment QC.

This is a read-only input check. It neither filters cells nor establishes eligibility.
"""
import argparse
import csv
import gzip
import hashlib
import json
from pathlib import Path

import h5py
import numpy as np
from scipy import io, sparse
from threadpoolctl import threadpool_limits

if __package__:
    from .eligibility import LIMIT
else:
    from eligibility import LIMIT


def require(condition, message):
    if not condition:
        raise ValueError(message)


def check_digest(path, expected):
    h = hashlib.sha256()
    with path.open('rb') as source:
        for block in iter(lambda: source.read(1 << 20), b''):
            h.update(block)
    require(h.hexdigest() == expected, path.name)


def check_counts(author, stored, pin):
    # The deposited Matrix Market files are peaks by cells. AnnData uses cells by peaks.
    with gzip.open(author, 'rb') as source, threadpool_limits(limits=2):
        deposited = io.mmread(source)
    shape = tuple(pin['shape'])
    require(deposited.shape == shape[::-1] and deposited.nnz == pin['entries'], 'GEO dimensions')
    expected = deposited.T.tocsr()
    del deposited
    require(stored.attrs['encoding-type'] == 'csr_matrix' and
            tuple(stored.attrs['shape']) == shape and len(stored['data']) == len(stored['indices']) ==
            stored['indptr'][-1] == pin['entries'], 'Stored dimensions')
    observed = sparse.csr_matrix(
        (stored['data'][:], stored['indices'][:], stored['indptr'][:]), shape=shape,
    )
    for x in (expected, observed):
        x.check_format(full_check=True)
        x.sort_indices()
        require(x.has_canonical_format and x.nnz == pin['entries'], 'Repeated matrix coordinate')
        require(x.dtype.kind in 'iu' and 0 < x.data.min() == pin['min'] and
                x.data.max() == pin['max'] < 2**31, 'Expected positive integer counts')
    for name in ('indptr', 'indices', 'data'):
        require(np.array_equal(getattr(observed, name), getattr(expected, name)), 'Changed ' + name)
    require(observed.data.sum(dtype=np.int64) == pin['total'] and
            np.count_nonzero(np.diff(observed.indptr) == 0) == pin['emptyRows'], 'Matrix summary')


def check_source(root, gsm, pin):
    # GSE227783 uses one manifest beside its code. GSE230842 stores them per library.
    path = Path('code', gsm + '.json') if gsm == 'GSM7108146' else Path('libraries', gsm, 'manifest.json')
    manifest = root / 'held_recovery_20261121' / Path(LIMIT[gsm]).parts[0] / path
    check_digest(manifest, pin['manifest_sha256'])
    record = json.loads(manifest.read_bytes())
    require(record['gsms'] == [gsm] and record['study'] == pin['study'] and
            record['prior_assembly'] == pin['assembly'], gsm)
    h5 = Path(record['source_matrix'])
    check_digest(h5, pin['input_sha256'])
    folder = root.parents[1] / 'ATAC' / pin['study'] / gsm
    files = pin['geo_sha256']
    require(len(files) == 3 and all(Path(n).name == n and n.startswith(gsm + '_') for n in files), gsm)
    for name, digest in files.items():
        check_digest(folder / name, digest)

    def original(suffix):
        # GEO uses NORMALl for the BED and NORMAL for the other two GSM7244925 files.
        name, = [name for name in files if name.endswith('_' + suffix)]
        return folder / name

    with gzip.open(original('barcodes.tsv.gz'), 'rt') as source:
        cells = [gsm + '::' + row.strip() for row in source]
    with gzip.open(original('peaks.bed.gz'), 'rt') as source:
        peaks = [f'{chrom}:{a}-{b}' for chrom, a, b, *_ in csv.reader(source, delimiter='\t')]
    with h5py.File(h5, 'r') as h:
        for axis, labels, size in zip(('obs', 'var'), (cells, peaks), pin['shape']):
            col = h[axis]
            require(len(set(labels)) == len(labels) == size and
                    col[col.attrs['_index']].asstr()[:].tolist() == labels, 'Changed ' + axis)
        check_counts(original('matrix.mtx.gz'), h['X'], pin)
    print(gsm, pin['shape'], pin['entries'], 'nonzero counts verified')


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('root', type=Path, help='ATAC processing root containing held_recovery_20261121')
    args = cli.parse_args()
    pins = json.loads(Path(__file__).with_name('matrix_inputs.json').read_bytes())
    require(pins.keys() == LIMIT.keys(), 'Time-limited runs')
    for sample, evidence in pins.items():
        check_source(args.root.resolve(), sample, evidence)
