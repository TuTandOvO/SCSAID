"""Private GSE312129 cross-library checks for provisional paired RNA labels."""
import argparse
import csv
import gzip
import json
from dataclasses import dataclass
from itertools import combinations
from pathlib import Path

import h5py
import numpy as np
from sklearn.preprocessing import normalize

from cicero_hc_inputs import digest, matrix, require, strings
from paired_label_readback import HC3, MINIMUM, PINS, UNRESOLVED, auc, pinned, supported

# The complete, independently checked output of paired_label_readback.py.
READBACK = '17ad24b6bcc0d38cc7c99f88746ba1062564fd33d95cc94562f08439128cf0db'
CHROMS = tuple('chr'+str(i) for i in range(1, 23)) + ('chrX', 'chrY')
BAND_MINIMUM = 5


def axis(chrom, start, end):
    result = {}
    for name in CHROMS:
        ids = np.flatnonzero(chrom == name)
        ids = ids[np.argsort(start[ids])]
        a, b = start[ids], end[ids]
        require(np.all(a >= 0) and np.all(a < b) and np.all(b[:-1] <= a[1:]),
                'Invalid or overlapping native peaks')
        result[name] = a, b, ids
    return result


def align(left, right, percent):
    """A reciprocal majority includes the midpoint and is unique on disjoint axes."""
    require(percent in (80, 90, 100), 'Unsupported overlap')
    one, two = [], []
    for name in CHROMS:
        a, b, ix = left[name]
        c, d, iy = right[name]
        pos = np.searchsorted(d, (a+b)//2, side='right')
        i = np.flatnonzero(pos < len(c))
        j = pos[i]
        bp = np.minimum(b[i], d[j])-np.maximum(a[i], c[j])
        ok = 100*bp >= percent*np.maximum(b[i]-a[i], d[j]-c[j])
        one.append(ix[i[ok]])
        two.append(iy[j[ok]])
    return np.concatenate(one), np.concatenate(two)


@dataclass
class Library:
    name: str
    peaks: dict
    counts: object
    depth: np.ndarray
    gross: np.ndarray
    fine: np.ndarray


def load(native, record, proof):
    name = record['sample']
    require(name != HC3 and record['screen_status'] == 'exploratory' and name == proof['sample'],
            'Ineligible library')
    path = native/'native/human/GSE312129'/(name+'.h5ad')
    labels = native/'libraries'/name/'final_cells.tsv.gz'
    require(digest(path) == proof['canonical_atac_sha256'] and
            digest(labels) == record['labels_sha256'], 'Input changed')
    with h5py.File(path) as h:
        ids = strings(h['obs/_index'])
        start, end = (h['var/'+k][:].astype(np.int64) for k in ('start', 'end'))
        peaks = axis(strings(h['var/chrom']), start, end)
        counts = matrix(h['X'], (len(ids), len(start)))
        depth = counts.sum(axis=1, dtype=np.int64).A1
        require(np.all(depth > 0) and np.array_equal(depth, h['obs/total_peak_counts'][:]),
                'Native depth changed')
    with gzip.open(labels, 'rt') as f:
        rows = list(csv.DictReader(f, delimiter='\t'))
    require(len(rows) == record['cells'] == len(ids) and
            all(r['cell_id'] == identity and r['external_source'] == 'paired_RNA_candidate'
                for r, identity in zip(rows, ids)), 'Label axis changed')

    def column(key):
        return np.array([r[key] if r[key] != 'unresolved' else UNRESOLVED for r in rows])

    # Binary features, keeping native insertion totals separately for the controls.
    counts.data = np.ones(counts.nnz, dtype=np.uint8)
    return Library(name, peaks, counts, depth, column('external_label'), column('external_fine'))


def groups(lib, parent, child, covered):
    if child is None:
        called = lib.gross != UNRESOLVED
        target = lib.gross == parent
    else:
        called = (lib.gross == parent) & (lib.fine != UNRESOLVED)
        target = called & (lib.fine == child)
    called &= covered
    return target & called, ~target & called


def evaluate(score, target, depth, direction):
    """Compare within native-depth doublings as well as across all test cells."""
    control = depth*direction
    result = dict(auc=auc(score, target), depth_auc=auc(control, target))
    band = np.floor(np.log2(depth)).astype(int)
    weight = count = covered = 0
    total = baseline = 0.0
    for k in np.unique(band):
        mask = band == k
        y = target[mask]
        w = int(min(y.sum(), (~y).sum()))
        if w < BAND_MINIMUM:
            continue
        total += w*auc(score[mask], y)
        baseline += w*auc(control[mask], y)
        weight += w
        count += 1
        covered += len(y)
    result.update(bands=count, band_cells=covered, weight=weight,
                  within_band_auc=total/weight if weight else None,
                  within_band_depth_auc=baseline/weight if weight else None)
    return result


def project(lib, ids, paths):
    # No mapped peaks means no measurable vector, not a negative example.
    x = normalize(lib.counts[:, ids].astype(np.float64), copy=False)
    covered = np.diff(x.indptr) > 0
    masks = [groups(lib, p, c, covered) for p, c in paths]
    return x, masks


def transfer(train, test, a, b, paths):
    require(train.name != test.name and HC3 not in (train.name, test.name), 'Invalid held-out pair')
    x, train_groups = a
    y, test_groups = b
    result = []
    weights, eligible = [], []
    for path, (pos, neg), (yes, no) in zip(paths, train_groups, test_groups):
        support = [int(z.sum()) for z in (pos, neg, yes, no)]
        row = dict(gross=path[0], fine=path[1], train_target=support[0], train_other=support[1],
                   test_target=support[2], test_other=support[3])
        result.append(row)
        if min(support) < MINIMUM:
            row['status'] = 'insufficient_support'
            continue
        # Only the training library determines the centroids and depth orientation.
        direction = 1 if train.depth[pos].mean() >= train.depth[neg].mean() else -1
        centers = normalize(np.vstack([x[g].sum(axis=0).A1 for g in (pos, neg)]))
        weights.append(centers[0]-centers[1])
        eligible.append((row, yes, yes | no, direction))
    if eligible:
        scores = y @ np.stack(weights, axis=1)
        for column, (row, yes, mask, direction) in enumerate(eligible):
            metrics = evaluate(scores[mask, column], yes[mask], test.depth[mask], direction)
            row.update(status='exploratory', depth_direction=direction, **metrics)
    return dict(train=train.name, test=test.name, contrasts=result)


def audit(native, receipts, readback):
    evidence = pinned(readback, READBACK)
    require(evidence['scientific_status'] == 'HOLD' and not evidence['release_eligible'] and
            evidence['receipts'] == PINS, 'Unexpected readback')
    ref = pinned(receipts/'atac-GSE312129-scsaid-reference-audit.json', PINS['scsaid-reference-audit'])
    source = pinned(receipts/'atac-GSE312129-paired-expression.json', PINS['paired-expression'])
    paths = [(p, None) for p in sorted(supported(ref, 'gross'))] + sorted(supported(ref, 'fine'))
    proofs = {r['sample']: r for r in source['libraries']}
    libraries = [load(native, r, proofs[r['sample']]) for r in evidence['libraries'] if r['sample'] != HC3]
    require(len(libraries) == len({lib.name for lib in libraries}) == 13, 'Incomplete library axis')
    pairs = []
    for left, right in combinations(libraries, 2):
        row = dict(left=left.name, right=right.name, exact=len(align(left.peaks, right.peaks, 100)[0]),
                   comparisons=[])
        for percent in (80, 90):
            i, j = align(left.peaks, right.peaks, percent)
            require(len(i) > 0, 'No overlapping peaks')
            a, b = project(left, i, paths), project(right, j, paths)
            row['comparisons'].append(dict(percent=percent, features=len(i),
                                           directions=[transfer(left, right, a, b, paths),
                                                       transfer(right, left, b, a, paths)]))
        pairs.append(row)
        print('Checked', left.name, right.name, len(pairs), flush=True)
    return dict(schema='multisaid-paired-label-transfer-v1', scientific_status='HOLD',
                release_eligible=False, admission='evidence_only', readback_sha256=READBACK,
                excluded={HC3: 'fragment_discrepancy'}, minimum=MINIMUM,
                minimum_per_depth_band=BAND_MINIMUM, pairs=pairs)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for field in ('native', 'receipts', 'readback', 'output'):
        parser.add_argument(field, type=Path)
    args = parser.parse_args()
    output = audit(args.native, args.receipts, args.readback)
    with args.output.open('x') as f:
        json.dump(output, f, indent=2, allow_nan=False)
        f.write('\n')
    print('Private transfer check', digest(args.output))
