"""Check the published paired pilot and independently compute every donor omission."""
import csv
import gzip
import hashlib
import json
from pathlib import Path
import sys

import numpy as np
from scipy.stats import rankdata


def load(folder, filename, digest):
    path = folder / (filename + '.tsv.gz')
    if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
        raise ValueError('Wrong pilot file: ' + path.name)
    with gzip.open(path, 'rt') as src:
        return list(csv.DictReader(src, delimiter='\t'))


def reference(folder):
    records = load(folder, 'donor-values', 'c6adf7acbb616451bb3234e62e5535c10164bbf81936c33437abe0ed54b4fff1')
    results = load(folder, 'associations', 'c39d2c6a9f5a9b4fe200902e9e9b4969d3287556d85de832cb74447d2349043d')
    donors = list(dict.fromkeys(row['donor'] for row in records))
    conditions = {row['donor']: row['condition'] for row in records}
    groups = np.array([conditions[d] for d in donors])
    data = {(r['gene'], r['region'], r['donor']): r for r in records}
    assert len(donors) == 14 and len(data) == len(records) == 4998 and len(results) == 357
    values = np.array([[[float(data[r['gene'], r['region'], d][k]) for d in donors]
                        for k in ['rna_log_cpm', 'atac_log_cpm']] for r in results])
    for r in results:
        r['omissions'] = {}
    for i, name in enumerate(donors):
        keep = np.arange(14) != i
        ranks = rankdata(values[:, :, keep], axis=2)
        for g in set(conditions.values()):
            take = groups[keep] == g
            ranks[:, :, take] -= ranks[:, :, take].mean(axis=2, keepdims=True)
        unit = ranks / np.linalg.norm(ranks, axis=2, keepdims=True)
        for r, value in zip(results, (unit[:, 0] * unit[:, 1]).sum(axis=1)):
            r['omissions'][name] = float(value)
    for r in results:
        v = r['omissions'].values()
        assert abs(min(v) - float(r['loo_min'])) < 1e-12
        assert abs(max(v) - float(r['loo_max'])) < 1e-12
    return results


if __name__ == '__main__':
    print(json.dumps(reference(Path(sys.argv[1])), allow_nan=False))
