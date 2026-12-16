"""Check every reconstructed shared-element count independently with a second fragment parser."""
import argparse
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

import numpy as np
from scipy import sparse

from cicero_hc_inputs import digest, require
from cicero_shared_counts import donor_plan
from paired_fragment_replay import REPORT


def read_matrix(root, pin):
    path = root/'matrix.json'
    require(digest(path) == pin, 'Matrix receipt changed')
    r = json.loads(path.read_text())
    plan = donor_plan(r['donor'])
    require(r['schema'] == 'multisaid-ccre-reconstruction-v1' and r['protocol_sha256'] == plan['protocol_sha256'] and
            r['accession'] == plan['libraries'][r['donor']] and r['assembly'] == 'GRCh38' and
            r['scientific_status'] == 'HOLD' and r['release_eligible'] is False, 'Invalid matrix receipt')
    require(set(r['files']) == {'counts.npz','cells.tsv','elements.tsv'} and
            all(digest(root/name) == value for name,value in r['files'].items()), 'Matrix file changed')
    x = sparse.load_npz(root/'counts.npz')
    require(x.format == 'csr', 'Expected sparse row matrix')
    x.check_format(full_check=True)
    require(x.has_canonical_format and x.dtype.kind in 'iu' and np.all(x.data > 0), 'Invalid sparse counts')
    return r, x


def check_counts(root, x, accession, source, counter):
    with TemporaryDirectory(dir=root.parent) as temp:
        path = Path(temp)/'counts.u32'
        with path.open('xb') as out:
            for array in (x.indptr, x.indices, x.data):
                require(np.all(array >= 0) and np.all(array <= np.iinfo(np.uint32).max), 'Out of range')
                array.astype(np.uint32, copy=False).tofile(out)
        call = [counter.resolve(), root/'elements.tsv', root/'cells.tsv', path, source, accession]
        result = subprocess.check_output(call, text=True)
    rows, retained, assigned, nnz, elements, cells = map(int, result.split())
    require(rows >= retained > 0 and (cells, elements) == x.shape and nnz == x.nnz and
            assigned == x.sum(), 'Independent count dimensions disagree')
    return dict(source_rows=rows, retained_rows=retained, insertions=assigned, nonzero_entries=nnz,
                elements=elements, cells=cells, logical_entries=cells*elements)


def verify(args):
    r, x = read_matrix(args.root, args.pin)
    require(digest(args.inventory) == REPORT, 'Inventory changed')
    item, = [v for v in json.loads(args.inventory.read_text())['libraries'] if v['sample'] == r['accession']]
    expected, = [v for k,v in item['inputs_sha256'].items() if k.endswith('_atac_fragments.tsv.gz')]
    require(digest(args.fragments) == r['archive_sha256'] == expected, 'Fragment archive changed')
    result = check_counts(args.root, x, r['accession'], args.fragments, args.counter)
    require(result['retained_rows'] == item['source_nuclear_fragments'] and
            result['insertions'] == item['assigned_ccre_insertions'] and
            result['nonzero_entries'] == item['nonzero_entries'] and result['cells'] == item['cells'] and
            result['elements'] == item['features'], 'Independent totals disagree with the release')
    receipt = dict(schema='multisaid-ccre-replay-v1', scientific_status='HOLD', release_eligible=False,
                   matrix_sha256=args.pin, protocol_sha256=r['protocol_sha256'], library=r['accession'],
                   verifier_source=digest(Path(__file__).with_suffix('.cpp')), verifier_binary=digest(args.counter),
                   totals=result)
    with args.output.open('x') as out:
        out.write(json.dumps(receipt, indent=2)+'\n')
    print(result, digest(args.output))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('root', type=Path)
    parser.add_argument('pin')
    for field in ('fragments','inventory','counter','output'):
        parser.add_argument(field, type=Path)
    verify(parser.parse_args())
