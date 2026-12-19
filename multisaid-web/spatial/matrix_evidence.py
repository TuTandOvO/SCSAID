"""Check native Visium spot agreements with the archived scSAID RNA refit.

Run on the processing host with annotation.py and select_composition.py.
No source matrix or observation ID is exported. Public release still requires
a second, independent check against the currently admitted map and composition.
"""
import argparse
import base64
from collections import Counter
import csv
import gzip
from hashlib import sha256
import json
from pathlib import Path

import numpy as np
import pandas as pd

from annotation import crosswalk, L1
from select_composition import align_native, check, digest, label, read


INDEX = {
    'candidates.tsv': '1dfe36f9bcc79dbd547bddf507086aa409727fe1394d10f122c38374b9b652d9',
    'index.tsv': 'affdaf016f0c35abcbf730e6c852679af080f4cca2c9e60b1045e51481a571d0',
    'lineages.tsv': '84da47afd7834d2cbc9fa1e8bf197e09eea5b56c3402b702eea76a915fe3a425',
}


def evaluate(root, selection, row, candidate, evidence, proof):
    name = row.dataset_id
    check(proof['ok'] and proof['composition'] == row.sha256, name)
    check(row.rows == row.native_rows == candidate.source_rows == proof['map'], name)
    current, comparison = selection/row.path, root/candidate.source_path
    check(digest(current) == row.sha256 and digest(comparison) == candidate.source_sha256, name)
    native = read(current).set_index('obs_id', verify_integrity=True)
    data = read(comparison).set_index('obs_id', verify_integrity=True)
    check(len(native) == len(data) == row.rows, name)
    align_native(data, native)
    seq = proof['map_sequence_sha256']
    for order in (native.index, data.index, sorted(native.index)):
        if sha256('\n'.join(order).encode()).hexdigest() == seq:
            break
    else:
        raise ValueError(f'Public order mismatch {name}')
    data, native = data.loc[order], native.loc[order]
    names = [k[4:] for k in data if k.startswith('RNA_')]
    check(set(names) == set(evidence.feature) and len(names) == len(evidence)
          and set(names) <= set(L1), name)
    eligible = evidence.loc[evidence.validated == 1]
    check(set(json.loads(candidate.valid_features)) == set(eligible.feature), name)
    check((eligible.calibration.eq(1) & eligible.worst_rho.ge(.65)
           & eligible.worst_mae.le(.12) & eligible.absent_false_weight_p90.le(.10)
           & eligible.marker_rho.ge(.30) & eligible.marker_count.ge(3)).all(), name)
    valid = set(eligible.loc[eligible.posterior_corroboration == 1, 'feature'])
    check(len(valid) == candidate.n_benchmarked, name)
    weights = data[['RNA_'+x for x in names]].copy()
    weights.columns = names
    active = data.weight_supported.to_numpy(bool)
    check(data.weight_supported.isin([0,1]).all() and active.sum() == candidate.technical_supported, name)
    check(weights.loc[~active].isna().all().all(), name)
    check((data.loc[active, 'signature_genes_detected'].ge(8)
           & data.loc[active,'signature_molecules'].ge(16)
           & data.loc[active,'fit_cosine'].ge(.55-1e-6)
           & data.loc[active,'max_split_difference'].le(.35+1e-6)).all(), name)
    result = label(weights, active, list(valid), 'rna', data.fit_cosine.to_numpy(),
                   data.max_split_difference.to_numpy(), None)
    source = native.label.fillna('').tolist()
    canonical, lineage = crosswalk(root/'scsaid_annotation_20261117/taxonomy.tsv',
                                   [(row.study, set(source)-{''})])
    labels = [lineage.get(canonical[row.study].get(x)) for x in source]
    # Check the full-model winner and gates again using the delimited records.
    # No marker-only layer, prior predictions or preferred weights enter this fit.
    mask = bytearray((len(data)+7)//8)
    agreed, compared = Counter(), Counter()
    with gzip.open(comparison, 'rt') as stream:
        raw = {x['obs_id']:x for x in csv.DictReader(stream,delimiter='\t')}
    for i, obs in enumerate(order):
        item = raw[obs]
        winner = 'unresolved'
        if item['weight_supported'] in ('1','True'):
            values = {k:float(item['RNA_'+k]) for k in names}
            top, second = sorted(names, key=values.get, reverse=True)[:2]
            total = sum(values.values())
            if (top in valid and values[top]/total >= .6
                    and (values[top]-values[second])/total >= .15
                    and float(item['fit_cosine']) >= .65
                    and float(item['max_split_difference']) <= .15):
                winner = top
        check(winner == result['label'][i], name+' independent full-model competition')
        if winner != 'unresolved' and labels[i]:
            compared[winner] += 1
            if winner == labels[i]:
                mask[i//8] |= 1 << (i%8)
                agreed[winner] += 1
    count = int((result['label']!='unresolved').sum())
    return dict(dataset=name, digest=row.sha256, candidate=candidate.source_sha256,
                sequence=seq, labels=sha256('\n'.join(source).encode()).hexdigest(),
                units=len(data), supported=int(active.sum()), dominant=count, valid=sorted(valid),
                compared=dict(compared), agreed=dict(agreed), flags=base64.b64encode(mask).decode())


def main(root, output):
    folder = root/'st_composition_20261218_01'
    selection = folder/'selection'
    for file, expected in INDEX.items():
        check(digest(selection/file) == expected, file)
    current, candidates, lineages = [read(selection/k) for k in ('index.tsv','candidates.tsv','lineages.tsv')]
    with (folder/'production_20261218_075340/public-full.jsonl').open() as f:
        public = {r['dataset']:r for r in map(json.loads,f) if 'dataset' in r}
    def matching(df, name):
        return df[(df.dataset_id == name) & (df.method == 'legacy_comparable') & (df.scale == 'native_visium')]
    results = []
    for row in current.itertuples():
        if row.species != 'human' or row.scale != 'native_visium' or row.method == 'legacy_comparable':
            continue
        subset = matching(candidates,row.dataset_id)
        check(len(subset) == 1 and int(subset.selected.iloc[0]) == 0, row.dataset_id)
        result = evaluate(root, selection, row, subset.iloc[0], matching(lineages,row.dataset_id),
                          public[row.dataset_id])
        results.append(result)
    check(len(results) == 53, 'Candidate coverage changed')
    with output.open('x') as f:
        json.dump(results, f, separators=(',',':'), allow_nan=False)
    print(len(results), 'native human Visium maps checked')


if __name__ == '__main__':
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument('root',type=Path)
    args.add_argument('output',type=Path)
    opts = args.parse_args()
    main(opts.root,opts.output)
