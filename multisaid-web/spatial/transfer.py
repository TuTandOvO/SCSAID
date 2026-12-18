"""Private, held-out technical scSAID transfer audit for the released ST axes.

Predictions are never used to replace reviewed annotations automatically.
The caller supplies the validated reference basis and a hashed source matrix.
"""
from collections import Counter
import csv
import gzip
import json
import numpy as np
from scipy.optimize import nnls

from annotation import crosswalk


def norm(x):
    return x / np.maximum(x.sum(axis=1, keepdims=True), 1e-14)


def coefficients(x, basis):
    """Batched projected least squares with KKT check and exact fallback."""
    gram = basis.T @ basis
    right = x @ basis
    values = np.maximum(0, right @ np.linalg.pinv(gram))
    z, t = values, 1.
    step = 1. / np.linalg.eigvalsh(gram)[-1]
    for _ in range(90):
        updated = np.maximum(0, z - step * (z @ gram - right))
        t2 = (1 + np.sqrt(1 + 4*t*t)) / 2
        z = updated + (t-1)/t2 * (updated-values)
        t, values = t2, updated
    gradient = values @ gram - right
    err = np.where(values > 1e-8, gradient, np.minimum(gradient, 0))
    bad = np.abs(err).max(axis=1) > np.maximum(1e-9, np.abs(right).max(axis=1)*2e-5)
    for i in np.flatnonzero(bad):
        values[i] = nnls(basis, x[i])[0]
    return values


def predictions(matrix, basis, names):
    for start in range(0, matrix.shape[0], 2048):
        panel = matrix[start:start+2048].toarray()
        observed = norm(panel.astype(float))
        fit = coefficients(observed, basis)
        pred = fit @ basis.T
        similarity = (pred*observed).sum(axis=1) / np.maximum(
            np.linalg.norm(pred, axis=1) * np.linalg.norm(observed, axis=1), 1e-14)
        shares = norm(fit)
        order = np.argsort(-shares,axis=1)
        ordered = np.take_along_axis(shares,order,axis=1)
        for i, detected in enumerate(np.count_nonzero(panel,axis=1)):
            primary, second = ordered[i,:2]
            reason = 'called'
            if detected < 3:
                reason = 'few_markers'
            elif similarity[i] < .65:
                reason = 'weak_fit'
            elif primary < .60 or primary-second < .15:
                reason = 'ambiguous'
            leader = names[order[i,0]] if reason=='called' else 'unresolved'
            yield leader, reason, float(similarity[i]), float(primary)


def read_calls(path, column):
    calls = {}
    with gzip.open(path,'rt') as f:
        for r in csv.DictReader(f, delimiter='\t'):
            ident = r.get('obs_id', r.get('cell_id'))
            if not ident or ident in calls:
                raise ValueError('Missing or repeated label identifier')
            calls[ident] = r[column]
    return calls


def source_labels(root, meta, annotations, selected, digest):
    # Study-specific human and mouse author labels, joined by ID only.
    dataset = meta['dataset_id']
    study = meta['study']
    if study in ('E-MTAB-13084', 'GSE312129'):
        r = selected[dataset]
        path = root/'st_composition_20261218_01/selection'/r['path']
        column = 'label'
    else:
        columns = {'S-BIAD2376':'cell_type_broad', 'GSE308952':'label', 'GSE333479':'label',
                   'GSE301280':'reference_top_label', 'GSE312932':'Gross_Map',
                   'GSE314158':'marker_group', 'GSE289263':'label'}
        if study not in columns:
            return {}
        r = annotations[dataset]
        path = root/'st_persistence_20261203_01/project'/r['path_from_project']
        column = columns[study]
    if digest(path)!=r['sha256']:
        raise ValueError('Label checksum mismatch for ' + dataset)
    return read_calls(path, column)


def transfer(root, meta, samples, out, annotations, selected, digest, x, basis, names, holdout):
    rng = np.random.default_rng(61201)
    mixed = rng.dirichlet(np.ones(len(names)),128)
    mae = float(np.abs(norm(coefficients(mixed @ holdout, basis)) - mixed).mean())
    if mae>.20:
        return dict(transfer='mixture',mae=mae)
    source = source_labels(root, meta, annotations, selected, digest)
    # Compare broad lineages only. Source-specific omissions and unsupported
    # names are recorded separately from failures of the independent fit.
    study = meta['study']
    raw = [source.get(i,'') for i in samples]
    missing = {'', 'NA', 'NaN','nan', 'Unassigned', 'Unknown', 'unresolved', 'Unresolved'}
    lookup, lineages = crosswalk(root/'scsaid_annotation_20261117/taxonomy.tsv',[(study,set(raw)-missing)])
    outcome, support, confusion, original = Counter(), Counter(), Counter(), Counter(raw)
    path = out/(meta['dataset_key']+'.predictions.tsv.gz')
    with gzip.open(path,'wt') as f:
        writer = csv.writer(f,delimiter='\t',lineterminator='\n')
        writer.writerow(['obs_id','predicted','status','cosine','top_share','source_lineage'])
        for i,(leader,status,score,fraction) in enumerate(predictions(x,basis,names)):
            support[status] += 1
            reference = lineages.get(lookup.get(study,{}).get(raw[i]))
            if not reference:
                outcome['without_reference'] += 1
            elif status=='called':
                outcome['concordant' if leader==reference else 'discordant'] += 1
                confusion[reference+'/'+leader] += 1
            else:
                outcome['indeterminate'] += 1
            writer.writerow([samples[i],leader,status,format(score,'.6g'),format(fraction,'.6g'),reference or ''])
    if sum(support.values())!=len(samples):
        raise ValueError('Prediction axis mismatch')
    return dict(transfer='screened',mae=mae,reason=support,agreement=outcome,confusion=confusion,
                source=original if source else {})
