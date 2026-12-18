"""Read-only origin verification of approved spatial expression file digests.
Only print aggregate integrity receipts. The authoritative live public-admission
and label audit is a separate, required check in audit_public_labels.py.
"""
import csv
from hashlib import sha256
import json
from pathlib import Path
import sys


def digest(path):
    h = sha256()
    with path.open('rb') as f:
        for b in iter(lambda: f.read(2**20), b''):
            h.update(b)
    return h.hexdigest()


def main(root):
    root = root.resolve(strict=True)
    archive = root.parent.parent if root.parts[-2:] == ('st_persistence_20261203_01','project') else root
    path = root / 'st_scientific_review_20261202_01/index/feature_index.tsv'
    with path.open() as f:
        for r in csv.DictReader(f, delimiter='\t'):
            if r['feature'] != 'Spatial Expression' or r['observation_unit']=='ROI/AOI':
                continue
            matrix = (root / r['path_from_project']).resolve(strict=True)
            if archive not in matrix.parents or matrix.name not in {'host_counts.npz', 'expression_counts_csc.npz'}:
                raise ValueError('Unexpected spatial expression path')
            features = {'GSE289263':'features.tsv', 'GSE314158':'targets.tsv.gz'}.get(r['study'], 'features.tsv.gz')
            assets = [matrix, matrix.parent / 'observations.tsv.gz', matrix.parent / features]
            if any(a.is_symlink() or not a.is_file() for a in assets):
                raise ValueError('Unexpected spatial expression companion')
            receipt = [digest(a) for a in assets]
            if r.get('sha256') and receipt[0] != r['sha256']:
                raise ValueError('Expression object changed')
            print(json.dumps(dict(dataset=r['dataset_id'], hashes=receipt)), flush=True)


if __name__ == '__main__':
    main(Path(sys.argv[1]))
