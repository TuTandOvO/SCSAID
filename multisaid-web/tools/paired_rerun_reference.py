"""Independent leave-one-donor-out tests for the published pilot."""
import json
from pathlib import Path
import sys

import numpy as np
from scipy.stats import rankdata, false_discovery_control

from paired_reference import load


def reference(folder):
    rows = load(folder, 'donor-values', 'c6adf7acbb616451bb3234e62e5535c10164bbf81936c33437abe0ed54b4fff1')
    donors = dict.fromkeys(r['donor'] for r in rows)
    condition = {r['donor']: r['condition'] for r in rows}
    pairs = list(dict.fromkeys((r['gene'], r['region']) for r in rows))
    raw = {(r['gene'], r['region'], r['donor']): r for r in rows}
    assert len(pairs) == 357 and len(donors) == 14 and len(raw) == len(rows) == 4998
    output = {}
    for omitted in donors:
        keep = [d for d in donors if d != omitted]
        groups = np.array([condition[d] for d in keep])
        data = np.array([[[int(raw[g, r, d][num]) / int(raw[g, r, d][den]) for d in keep]
                          for num, den in [('atac_insertions', 'atac_library'), ('rna_umi', 'rna_library')]]
                         for g, r in pairs])
        eligible = np.min(np.count_nonzero(data, axis=2), axis=1) >= 8
        ranks = rankdata(data, axis=2)
        rng = np.random.default_rng(20261203)
        order = np.zeros((9999, len(keep)), dtype=int)
        for group in sorted(set(groups)):
            ids = np.flatnonzero(groups == group)
            ranks[:, :, ids] -= ranks[:, :, ids].mean(axis=2, keepdims=True)
            order[:, ids] = ids[np.argsort(rng.random((9999, len(ids))), axis=1, kind='stable')]
        norm = np.linalg.norm(ranks, axis=2)
        eligible &= (norm > 1e-12).all(axis=1)
        unit = ranks[eligible] / norm[eligible, :, None]
        rho = np.sum(unit[:, 0] * unit[:, 1], axis=1)
        hits = []
        for (x, y), observed in zip(unit, rho):
            null = np.einsum('ij,j->i', y[order], x)
            hits.append(np.count_nonzero(abs(null) >= abs(observed) - 1e-12))
        p = (np.array(hits) + 1) / 10000
        q = false_discovery_control(p, method='bh')
        output[omitted] = {'/'.join(pairs[i]): [r, Pv, fdr] for i, r, Pv, fdr in
                           zip(np.flatnonzero(eligible), rho, p, q, strict=True)}
    return output


if __name__ == '__main__':
    print(json.dumps(reference(Path(sys.argv[1])), allow_nan=False))
