"""Independent per-base reference for differential footprint tests. Use TOBIAS 0.17.5."""
import csv
from itertools import combinations
import json
from math import comb
import sys

import numpy as np
import tobias
from tobias.utils.signals import tobias_footprint_array


def draws(n, k):
    # Match the fixed Mulberry32 stream, independently using 32-bit integer arithmetic.
    mask = 2**32 - 1
    state = 20261216
    for _ in range(9999):
        order = list(range(n))
        for i in range(k):
            state = (state + 0x6D2B79F5) & mask
            t = ((state ^ (state >> 15)) * (state | 1)) & mask
            t ^= (t + (t ^ (t >> 7)) * (t | 61)) & mask
            j = i + ((t ^ (t >> 14)) * (n - i) >> 32)
            order[i], order[j] = order[j], order[i]
        yield order[:k]


def reference(lines):
    if tobias.__version__ != '0.17.5':
        raise ValueError('Expected TOBIAS 0.17.5')
    samples = {}
    for row in csv.DictReader(lines, delimiter='\t'):
        samples.setdefault(row['donor'], []).append(row)
    ids = sorted(samples)
    groups = np.array([samples[name][0]['group'] for name in ids])
    labels, counts = np.unique(groups, return_counts=True)
    raw = np.array([[r['corrected'] for r in samples[name]] for name in ids], dtype=np.float32)
    scores = np.array([tobias_footprint_array(x.astype(float), 10, 30, 20, 50)[30:-30] for x in raw], dtype=float)
    means = np.array([scores[groups == g].mean(axis=0) for g in labels])
    delta = means[1] - means[0]
    n, k = len(ids), int(min(counts))
    exact = comb(n, k) <= 20000
    assignments = combinations(range(n), k) if exact else draws(n, k)
    raw_tail = np.zeros(len(delta), dtype=np.int64)
    max_tail = np.zeros_like(raw_tail)
    threshold = np.abs(delta) - np.max(scores, axis=0) * 1e-12
    for b, indices in enumerate(assignments, 1):
        selected = np.zeros(n, dtype=bool)
        selected[list(indices)] = True
        diff = np.abs(scores[selected].mean(axis=0) - scores[~selected].mean(axis=0))
        raw_tail += diff >= threshold
        max_tail += diff.max() >= threshold
    add = int(not exact)
    return dict(ids=ids, labels=labels.tolist(), groups=groups.tolist(), sizes=counts.tolist(),
                raw=raw[:, 30:-30].tolist(), scores=scores.tolist(), means=means.tolist(),
                delta=delta.tolist(), exact=exact, draws=b, p=((raw_tail+add)/(b+add)).tolist(),
                adjusted=((max_tail+add)/(b+add)).tolist())


if __name__ == '__main__':
    print(json.dumps(reference(sys.stdin), allow_nan=False))
