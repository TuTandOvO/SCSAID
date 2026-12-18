"""Repair 20261117 centroid construction, retaining original taxonomy and seed.

All grouping happens on original source row numbers. The old filtered-offset
selection is replayed only for the audit, never for reference construction.
"""
import argparse
import csv
import gzip
import hashlib
import json
from pathlib import Path
import anndata as ad
import numpy as np
import pandas as pd
from scipy import sparse

LEVELS = ('level_1', 'level_2', 'level_3')
GROSS = {
    'Immune': 'Immune', 'Keratinocyte': 'Epithelial', 'Fibroblast': 'Mesenchymal',
    'Endothelial': 'Endothelial', 'Melanocyte': 'Melanocytic', 'Neural': 'Neural',
    'Erythroid': 'Erythroid', 'Smooth Muscle Cell': 'Mesenchymal',
    'Skeletal Muscle Cell': 'Mesenchymal', 'Hair Follicle Progenitor': 'Epithelial',
}
FROZEN = {
    'taxonomy.tsv': 'bb3be919b5263c1ffa8b4b17526dc16514e67d7261cd9813b74ccd87a6da5db1',
    'human.npz': '6fcc0c57727b2b7f924db0ad7d70622a10b3316733ecec910c85fa819ad8563c',
    'mouse.npz': '1d2e2e11a31bcf3bf5e6d587ca39d25e45112b97b3afee50a9b4c716340e82fc',
}


def check(value, msg):
    if not value:
        raise ValueError(msg)


def sha256(path):
    h = hashlib.sha256()
    with path.open('rb') as f:
        for chunk in iter(lambda: f.read(4 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def normalized(matrix, rows):
    x = matrix[rows, :]
    if sparse.issparse(x):
        x = x.toarray()
    x = np.asarray(x, dtype=np.float32)
    check(np.isfinite(x).all() and x.min() >= 0, 'Invalid reference input')
    return np.log1p(x / np.maximum(x.sum(1, keepdims=True), 1.0) * 1e4)


def build(atlas, source, species, out):
    path = atlas / species / 'joint_input.h5ad'
    metadata = path.with_name('cell_metadata.csv.gz')
    taxonomy = source / 'taxonomy.tsv'
    prior = source / 'reference' / (species + '.npz')
    digests = {p.name: sha256(p) for p in (metadata, taxonomy, prior, path)}
    for p in (taxonomy, prior):
        check(digests[p.name] == FROZEN[p.name], 'Wrong frozen source')
    # The historical project NPZ stores gene names as a NumPy object array.
    # It is opened only after checking its pinned digest.
    old = np.load(prior, allow_pickle=True)
    obj = ad.read_h5ad(path, backed='r')
    cols = ['cell_id', 'species', 'Fine_Map', 'Gross_Map', 'annotation_status', 'atlas_qc_keep']
    meta = pd.read_csv(metadata, usecols=cols, dtype=str, keep_default_na=False)
    check(meta.species.eq(species).all(), 'Species mismatch')
    check(meta.cell_id.is_unique and meta.cell_id.ne('').all(), 'Missing/duplicate source identifiers')
    ids = obj.obs_names.to_numpy(dtype=str)
    check(np.array_equal(ids, meta.cell_id.to_numpy()), 'Source observation order differs')
    genes = obj.var_names.to_numpy(dtype=str)
    check(len(set(genes)) == 4000 and np.array_equal(genes, old['genes'].astype(str)), 'Gene mismatch')
    tax = pd.read_csv(taxonomy, sep='\t', dtype=str, keep_default_na=False).set_index('legacy_label')
    check(tax.index.is_unique, 'Ambiguous taxonomy')
    for level in LEVELS:
        meta[level] = meta.Fine_Map.map(tax[level]).fillna('')
    meta['level_1'] = meta.level_1.where(meta.level_1.ne(''), meta.Gross_Map.map(GROSS).fillna(''))
    meta['level_3'] = meta.level_3.where(meta.level_3.ne(meta.level_2), '')
    keep = meta.annotation_status.eq('original_manual') & meta.atlas_qc_keep.str.lower().isin(['true','1'])
    source_rows = np.flatnonzero(keep)
    data = {'genes': genes}
    receipt = dict(species=species, atlas_n=len(ids), checked_ids=len(meta),
                   n_reference_cells=len(source_rows), genes=len(genes), input_sha256=digests,
                   seed=20261117, cap=600, levels={}, selected={}, historical_row_errors={},
                   historical_wrong_labels={}, historical_changed_centroids={})
    for name, axis in [('cell', ids), ('gene', genes)]:
        receipt[name+'_axis_sha256'] = hashlib.sha256('\n'.join(axis).encode()).hexdigest()
    matrix = obj.X
    if hasattr(matrix, 'to_memory'):
        matrix = matrix.to_memory()
    rng = np.random.default_rng(20261117)
    rows_out = []
    audit = []
    for depth, level in enumerate(LEVELS, 1):
        keys = list(LEVELS[:depth])
        eligible = keep & meta[level].ne('')
        group_frame = meta.loc[eligible, keys]
        check(group_frame.ne('').all().all(), 'Missing ancestor')
        # groups contains *index labels*, not positions relative to group_frame.
        # This is the untouched RangeIndex of the full source matrix.
        groups = group_frame.groupby(keys, sort=True, observed=True).groups
        labs, centroids, sizes = [], [], []
        for group, members in groups.items():
            key = group if isinstance(group, tuple) else (group,)
            expected = ' / '.join(key)
            original = members.to_numpy(dtype=np.int64)
            picked = rng.choice(original, 600, replace=False) if len(original) > 600 else original
            check(len(np.unique(picked)) == len(picked), 'Duplicate sampled row')
            # Independent lookup by cell identifier detects a row-shift at any level.
            seen = meta.iloc[picked]
            check(np.array_equal(ids[picked], seen.cell_id) and keep.iloc[picked].all(), 'ID/QC mismatch')
            check(np.all(seen[keys].to_numpy() == np.asarray(key)), 'Mislabeled group')
            old_rows = source_rows[group_frame.index.get_indexer(picked)]
            incorrect = np.any(meta.iloc[old_rows][keys].to_numpy() != np.asarray(key), axis=1)
            j = len(labs)
            check(old[level+'_labels'][j] == expected and old[level+'_counts'][j] == len(picked), 'Old label/count mismatch')
            original_mean = normalized(matrix, old_rows).mean(axis=0)
            archived = old[level+'_centroids'][j]
            delta = float(np.max(np.abs(original_mean - archived)))
            check(delta <= 2e-5, f'Legacy replay mismatch {level} {expected}: {delta}')
            centroid = normalized(matrix, picked).mean(axis=0)
            # Re-read selected rows sorted by original ID position, in float64.
            audit_mean = normalized(matrix, np.sort(picked)).mean(0, dtype=np.float64)
            err = float(np.max(np.abs(centroid-audit_mean)))
            check(err < 3e-5 and np.linalg.norm(centroid) > 0, 'Invalid new centroid')
            delta_new = float(np.max(np.abs(centroid-archived)))
            rows_out.extend((level, expected, int(i), ids[i]) for i in picked)
            audit.append((level, expected, len(original), len(picked), int((old_rows!=picked).sum()),
                          int(incorrect.sum()), delta, delta_new, err))
            centroids.append(centroid)
            labs.append(expected)
            sizes.append(len(picked))
        high = [r for r in audit if r[0]==level]
        receipt['levels'][level] = len(labs)
        receipt['selected'][level] = sum(sizes)
        receipt['historical_row_errors'][level] = sum(r[4] for r in high)
        receipt['historical_wrong_labels'][level] = sum(r[5] for r in high)
        receipt['historical_changed_centroids'][level] = sum(r[7] > 2e-5 for r in high)
        check(len(labs)==len(old[level+'_labels']), 'Missing reference labels')
        data[level+'_labels'] = np.asarray(labs, dtype=str)
        data[level+'_counts'] = np.asarray(sizes, dtype=np.int32)
        data[level+'_centroids'] = np.stack(centroids)
        print(level,receipt['levels'][level],receipt['selected'][level],flush=True)
    obj.file.close()
    old.close()
    dst = out/(species+'.npz')
    out.mkdir(parents=True,exist_ok=True)
    with dst.open('xb') as handle:
        np.savez_compressed(handle, **data)
    with np.load(dst,allow_pickle=False) as f:
        check(all(np.array_equal(f[k], v) for k,v in data.items()), 'NPZ readback mismatch')
    with gzip.open(out/(species+'.selected.tsv.gz'), 'xt') as handle:
        w = csv.writer(handle, delimiter='\t')
        w.writerow(['level','label','source_row_zero_based','cell_id'])
        w.writerows(rows_out)
    with (out/(species+'.audit.tsv')).open('x') as handle:
        w = csv.writer(handle, delimiter='\t')
        w.writerow(['level','label','pool_size','n','legacy_wrong_row','legacy_wrong_label',
                    'legacy_max_abs_replay_error','new_vs_legacy_max_abs','new_max_abs_float64_error'])
        w.writerows(audit)
    receipt.update(status='PASS',output_sha256=sha256(dst))
    with dst.with_suffix('.json').open('x') as f:
        json.dump(receipt,f,indent=2)
        f.write('\n')
    print(receipt,flush=True)


if __name__=='__main__':
    cli = argparse.ArgumentParser()
    cli.add_argument('--atlas',required=True,type=Path)
    cli.add_argument('--source',required=True,type=Path)
    cli.add_argument('--out',required=True,type=Path)
    cli.add_argument('--species',choices=['human','mouse'],required=True)
    build(**vars(cli.parse_args()))
