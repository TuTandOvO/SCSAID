"""Consolidate the independent Visium validation receipts and fingerprint their inputs."""
import argparse
import collections
import csv
import hashlib
import json
from pathlib import Path


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def summarize(rows):
    keys = ['units','supported','assigned','edges','endpoints','neighborhood',
            'pearson_pairs','profile_rows','weight_values','replay','niches','markers']
    return dict(objects=len(rows), passed=sum(r['ok'] for r in rows),
                niche_objects=sum(r['niches'] > 0 for r in rows),
                marker_objects=sum(r['markers'] > 0 for r in rows),
                profiles_objects=sum(r['profile_rows'] > 0 for r in rows),
                **{k:sum(r[k] for r in rows) for k in keys})


def main(root, inputs):
    base = root / 'validation'
    parts = sorted(inputs.glob('part-*.jsonl'))
    rows = []
    for p in parts:
        with p.open() as stream:
            rows.extend(json.loads(line) for line in stream)
    rows.sort(key=lambda r:r['dataset'])
    with (root/'selection/index.tsv').open() as stream:
        keys = {r['dataset_key']:r['dataset_id'] for r in csv.DictReader(stream, delimiter='\t')}
    if len(rows) != len(keys) or len(keys) != 203 or {r['key']:r['dataset'] for r in rows} != keys:
        raise ValueError('Incomplete validation set')
    for row in rows:
        if not row['ok'] or digest(root/'graphs'/row['key']/'receipt.json') != row['graph_receipt']:
            raise ValueError(row['dataset'])
    summary = summarize(rows)
    summary['exclusions'] = dict(collections.Counter(r['niche_reason'] for r in rows if not r['niches']))
    summary['by_scale'] = {s:summarize([r for r in rows if r['scale'] == s]) for s in sorted({r['scale'] for r in rows})}
    summary['verification'] = ('Separate reader. Model matrix equality, supported barcodes, centroids, graph edges, '
        'edge-end correlations, selected K and split-half reproducibility, '
        'membership, gradient and niche summaries, and all reported marker ranks, contrasts and denominators. '
        'These are computational checks of a descriptive analysis, not biological validation of cell identities.')
    # Only sums within each row share a common unit; totals across scales are audit volumes.
    verified = inputs/'verified.tsv'
    with verified.open('x') as f:
        w = csv.DictWriter(f,fieldnames=list(rows[0]),delimiter='\t',lineterminator='\n')
        w.writeheader()
        w.writerows(rows)
    report = inputs/'summary.json'
    with report.open('x') as f:
        json.dump(summary,f,sort_keys=True,indent=2)
    tracked = [root/'selection/index.tsv',root/'communities.py',base/'audit.lsf',base/'audit_visium.py',
               base/'summarize.py',verified,report,*parts]
    with (inputs/'SHA256SUMS').open('x') as f:
        for path in tracked:
            print(digest(path)+'  '+str(path.relative_to(root)),file=f)
    print(json.dumps(summary,indent=2))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('parts', type=Path)
    args = parser.parse_args()
    main(Path(__file__).resolve().parents[1], args.parts.resolve())
