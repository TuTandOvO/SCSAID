"""Freeze donor-level keratinocyte Cicero inputs with a fixed, independently checked element axis."""
import argparse
import csv
import gzip
import json
from pathlib import Path
from tempfile import TemporaryDirectory

import h5py
import numpy as np
import scipy
import sklearn

from cicero_depth import thin
from cicero_hc_inputs import MANIFEST, coordinates, descriptor, digest, require, tsv
from cicero_shared_counts import design
from cicero_shared_verify import read_matrix


def eligible(x, selected, plan):
    p = plan['parameters']
    require(selected.dtype == bool and selected.shape == (x.shape[0],), 'Invalid population assignment')
    return selected & (x.sum(axis=1).A1 >= plan['depth']) & (x.getnnz(axis=1) >= p['min_cell_peaks'])


def support(y, params):
    tested = y.getnnz(axis=0) >= params['min_peak_cells']
    lost = int((y[:, tested].getnnz(axis=1) == 0).sum())
    low = int((y.getnnz(axis=1) < params['min_cell_peaks']).sum())
    ready = not lost and not low and y.shape[0] >= params['min_cells'] and tested.sum() > 30
    return dict(cells=y.shape[0], supported_peaks=int(tested.sum()), no_supported_peak=lost,
                insufficient_cell_coverage=low, eligible_for_lsi=bool(ready))


def annotations(native, gsm, cells, plan):
    catalog = native/'atac.json'
    require(digest(catalog) == MANIFEST, 'Unknown release')
    path = f'libraries/{gsm}/final_cells.tsv.gz'
    entry, = [r for r in json.loads(catalog.read_text())['artifacts'] if r['path'] == path]
    require(entry['library'] == gsm and entry['study'] == plan['study'] and entry['scientific_status'] == 'HOLD'
            and digest(native/path) == entry['sha256'], 'Invalid cell table')
    with gzip.open(native/path, 'rt') as stream:
        rows = list(csv.DictReader(stream, delimiter='\t'))
    require(np.array_equal(cells, [r['cell_id'] for r in rows]), 'Cell metadata order mismatch')
    mask = np.array([r['external_label'] == plan['population'] and r['external_source'] == plan['evidence']
                     for r in rows])
    return mask, entry['sha256']


def save_counts(out, y, cells, keys):
    require(y.has_canonical_format and y.shape == (len(cells), len(keys)) and np.all(y.data > 0),
            'Noncanonical count matrix')
    path = out/'native.h5ad'
    with h5py.File(path, 'x') as h:
        for key, values in [('obs',cells), ('var',keys)]:
            h.create_group(key).create_dataset('_index', data=np.asarray(values, dtype='S'), compression='gzip')
        group = h.create_group('X')
        group.attrs['encoding-type'] = 'csr_matrix'
        group.attrs['shape'] = np.array(y.shape, dtype=np.int32)
        for name in ('indptr','indices','data'):
            group.create_dataset(name, data=getattr(y, name), compression='gzip')
    return descriptor(path)


def freeze(folder, parent, x, cells, plan, provenance, arm, stats, lengths):
    keep, supported, lsi = coordinates(x, plan['parameters'])
    require(keep.all() and supported == stats['supported_peaks'], 'Eligibility changed during reduction')
    donor = provenance['donor']
    gsm = plan['libraries'][donor]
    keys = []
    def axis():
        with (parent/'elements.tsv').open() as handle:
            for row in csv.DictReader(handle, delimiter='\t'):
                chrom, start, end = row['chrom'], row['start0'], row['end0']
                require(int(end) <= lengths[chrom], 'Coordinate outside primary genome')
                key = f'{chrom}:{start}-{end}'
                keys.append(key)
                yield key, chrom, start, end
    axes = dict(peaks=tsv(folder/'peaks.tsv', 'peak_id chrom start0 end0', axis()),
                genome=tsv(folder/'genome.tsv', 'chrom length', lengths.items()))
    files = dict(h5ad=save_counts(folder, x, cells, keys),
                 cells=tsv(folder/'cells.tsv', 'cell_id donor_id library_id assembly qc_pass',
                           ((c, donor, gsm, 'GRCh38', 1) for c in cells)),
                 coordinates=tsv(folder/'lsi.tsv','cell_id '+' '.join(f'component_{j}' for j in range(1,30)),
                                 ((c,*coords) for c,coords in zip(cells,lsi,strict=True))))
    receipt = dict(schema='multisaid-cicero-library-v1', mode='native', study=plan['study'], assembly='GRCh38',
                   count_unit='insertions', count_provenance=plan['count_provenance'],
                   coordinate_provenance=plan['coordinate_provenance'], qc_provenance=plan['qc'],
                   genome_release='GRCh38 primary nuclear chromosomes', partition_provenance=plan['partition'],
                   parameters=plan['parameters'], protocol_sha256=plan['protocol_sha256'], source=provenance, stats=stats,
                   files=axes, donors=[dict(donor_id=donor, library_id=gsm, partition='independent', files=files)],
                   scientific_status='HOLD', release_eligible=False, candidate_group=plan['population'],
                   arm=arm, sampling_seed=plan['arms'][arm],
                   software=dict(numpy=np.__version__, scipy=scipy.__version__, sklearn=sklearn.__version__))
    path = folder/'receipt.json'
    path.write_text(json.dumps(receipt, indent=2, sort_keys=True)+'\n')
    return digest(path)


def prepare(args):
    verified = args.matrix/'verified.json'
    require(digest(verified) == args.pin and not args.output.exists(), 'Verification changed or output exists')
    evidence = json.loads(verified.read_text())
    plan = design(evidence['protocol_sha256'])
    require(evidence['schema'] == 'multisaid-ccre-replay-v1' and
            evidence['scientific_status'] == 'HOLD' and evidence['release_eligible'] is False and
            evidence['verifier_source'] == digest(Path(__file__).with_name('cicero_shared_verify.cpp')),
            'Need an independent replay of this matrix')
    r, x = read_matrix(args.matrix, evidence['matrix_sha256'])
    require(r['protocol_sha256'] == evidence['protocol_sha256'], 'Replay protocol mismatch')
    gsm = r['accession']
    totals = evidence['totals']
    require(evidence['library'] == gsm and x.shape == (totals['cells'], totals['elements']) and
            x.nnz == totals['nonzero_entries'] and x.sum() == totals['insertions'], 'Wrong replay totals')
    with (args.matrix/'cells.tsv').open() as stream:
        ids = np.array([r['cell_id'] for r in csv.DictReader(stream, delimiter='\t')])
    require(len(ids) == len(set(ids)) == x.shape[0], 'Invalid matrix cell axis')
    selected, annotation = annotations(args.native, gsm, ids, plan)
    chosen = eligible(x, selected, plan)
    cells = ids[chosen]
    original = x[chosen]
    del x
    catalog = json.loads(args.catalog.read_text())
    lengths = catalog['chromosomes']
    require(catalog['assembly'] == 'GRCh38' and catalog['species'] == 'human' and
            set(lengths) == {'chr'+str(c) for c in (*range(1,23),'X','Y')}, 'Wrong reference')
    source = dict(donor=r['donor'], replay_sha256=args.pin, matrix_receipt_sha256=evidence['matrix_sha256'],
                  labels_sha256=annotation, genome_catalog_sha256=digest(args.catalog),
                  candidate_cells=int(selected.sum()), depth_eligible_cells=int(chosen.sum()))
    report = dict(source=source, arms={}, protocol_sha256=plan['protocol_sha256'], scientific_status='HOLD', release_eligible=False)
    with TemporaryDirectory(dir=args.output.parent) as temp:
        root = Path(temp)/'fits'
        root.mkdir()
        for arm, seed in plan['arms'].items():
            y = original if seed is None or not len(cells) else thin(original,cells,plan['depth'],seed)
            stats = support(y, plan['parameters'])
            print(arm, stats, flush=True)
            result = report['arms'][arm] = dict(support=stats)
            if stats['eligible_for_lsi']:
                folder = root/arm
                folder.mkdir()
                result['receipt_sha256'] = freeze(folder, args.matrix, y, cells, plan, source, arm, stats, lengths)
        (root/'support.json').write_text(json.dumps(report, indent=2)+'\n')
        root.rename(args.output)
    print('Support report', digest(args.output/'support.json'))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('matrix', type=Path)
    parser.add_argument('pin')
    for field in ('native','catalog','output'):
        parser.add_argument(field, type=Path)
    prepare(parser.parse_args())
