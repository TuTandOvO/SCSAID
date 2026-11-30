"""Join historical per-study ATAC embeddings to retained v8 nuclei by source library and raw barcode.

Run with h5py/numpy: python embedding_release.py MULTISAID_PROCESSING_ROOT NEW_OUTPUT_DIR.
No embedding or cell-type assignment is fitted by this exporter.
"""
import argparse
from collections import Counter
import csv
import gzip
import hashlib
import json
from pathlib import Path
import re

import h5py
import numpy as np

RELEASE = 'cjh/ATAC/unified_release_20261123_v8'
ATLAS = 'ATAC/atlas_20260920/lsi'
PAIRED = 'cjh/ATAC/GSE312129_scsaid_paired_annotation_20261124_v1'
MANIFEST_SHA = 'f0bf1528fa299ba60a345ffe6ca4d96420c899bc822c55a2fda24b611ba4e709'
ANNOTATION_SHA = '39d7bda36079d43ed382a908962cbad317f010481d925234710b0e98ae454968'
PAIR_SHA = '0364505e25314c60d14e20543aae10ed7834ace7df8861567a747bceace79676'
LABEL_SOURCE = 'Paired RNA, scSAID Gross_Map / Fine_Map (candidate)'
NO_EMBEDDING = 'No study embedding in the checked historical ATAC atlas.'


def checksum(path):
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def write(path, data):
    with path.open('x', encoding='utf8') as stream:
        json.dump(data, stream, ensure_ascii=False, separators=(',', ':'), allow_nan=False)
        stream.write('\n')


def pinned_json(path, expected):
    if checksum(path) != expected:
        raise ValueError(f'Unexpected release digest: {path}')
    return json.loads(path.read_text())


def strings(node):
    if isinstance(node, h5py.Dataset):
        return node.asstr()[:].tolist()
    categories = node['categories'].asstr()[:]
    codes = node['codes'][:]
    if np.any((codes < 0) | (codes >= len(categories))):
        raise ValueError('Missing or invalid categorical identity')
    return categories[codes].tolist()


def study_atlas(root, study):
    directory = root / ATLAS / study
    if not (directory / 'embedding.h5ad').exists():
        return None
    with h5py.File(directory / 'embedding.h5ad', 'r') as h:
        ids = strings(h['obs/observation_id'])
        aliases = strings(h['obs/assay_sample_id'])
        xy = h['obsm/X_umap'][:]
    if len(set(ids)) != len(ids) or xy.shape != (len(ids), 2) or not np.isfinite(xy).all():
        raise ValueError(f'{study}: malformed or ambiguous original coordinates')
    summary = json.loads((directory / 'summary.json').read_text())
    if summary['accession'] != study or summary['qc_pass_cells'] != len(ids) or len(ids) != len(aliases):
        raise ValueError(f'{study}: atlas axes disagree')
    by_library = {}
    for cell_id, alias, coords in zip(ids, aliases, xy):
        namespace, barcode = cell_id.split('::')
        if namespace != f'ATAC_{study}_{alias}' or not barcode:
            raise ValueError(f'{study}: unexpected cell identifier')
        by_library.setdefault(alias, {})[barcode] = coords.tolist()
    upstream = root / 'shared/multi_model_preprocess/harmonized/atac_ccre' / study / 'ccre_counts.h5ad'
    if not summary['source'].endswith('/atac_ccre/' + study + '/ccre_counts.h5ad'):
        raise ValueError(f'{study}: historical LSI source disagrees with projection metadata')
    with h5py.File(upstream, 'r') as h:
        projection = h['uns/skindb_ccre_projection']
        space = {k:projection[k].asstr()[()] for k in ('accession','source_build','target_build','ccre_registry_sha256')}
        if space.pop('accession') != study:
            raise ValueError(f'{study}: unexpected historical source')
    space.update(method='Study-specific UMAP of historical projected cCRE LSI',
                 selectedFeatures=summary['selected_projected_ccres'],
                 lsiComponents=summary['retained_lsi_components_1based'])
    return by_library, checksum(directory / 'embedding.h5ad'), space


def original_library(root, study, gsm, aliases):
    # Deposited file names contain GSM, exact original assay ID (including case)
    # and a known matrix suffix. Excludes substring / barcode-overlap guessing.
    names = {p.name for p in (root / 'ATAC' / study / gsm).iterdir()}
    suffixes = ('_matrix.mtx.gz', '_filtered_feature_bc_matrix.h5', '_filtered_peak_bc_matrix.h5')
    matches = [(alias, f'{gsm}_{alias}{suffix}') for alias in aliases for suffix in suffixes
               if f'{gsm}_{alias}{suffix}' in names]
    if len(matches) != 1:
        raise ValueError(f'{gsm}: deposited library identity absent or ambiguous: {matches}')
    return matches[0]


def paired_sources(root):
    report = pinned_json(root / PAIRED / 'annotations/annotation_report.json', ANNOTATION_SHA)
    pair = pinned_json(root / PAIRED / 'paired_expression/summary.json', PAIR_SHA)
    if (report['study'] != 'GSE312129' or report['native_hierarchy'] != ['Gross_Map', 'Fine_Map']
            or report['admission'] != 'evidence_only' or report['paired_expression_sha256'] != PAIR_SHA
            or pair['atac_manifest_sha256'] != MANIFEST_SHA):
        raise ValueError('Unexpected scSAID hierarchy or paired ATAC release')
    return {r['sample']: r for r in report['libraries']}, {r['sample']: r for r in pair['libraries']}


def paired_labels(root, gsm, deposited, labels, pair):
    if Path(pair['source_multiome_path']).name != deposited:
        raise ValueError(f'{gsm}: pairing and deposited ATAC library disagree')
    source = root / PAIRED / 'annotations' / (gsm + '.labels.tsv.gz')
    if source.name != labels['output_filename'] or checksum(source) != labels['output_sha256']:
        raise ValueError(f'{gsm}: unexpected paired labels file')
    result = {}
    with gzip.open(source, 'rt') as stream:
        for row in csv.DictReader(stream, delimiter='\t'):
            key = row['barcode_id']
            if key in result or not key.startswith(gsm + '::'):
                raise ValueError(f'{gsm}: ambiguous paired RNA barcode')
            # Preserve explicitly unresolved cells; do not propagate a label across
            # a missing or rejected parent or infer a fine label from a coarse call.
            gross = row['Gross_Map'] if row['gross_review'] == 'candidate' else None
            fine = row['Fine_Map'] if gross and row['fine_review'] == 'candidate' else None
            if (gross == 'Unresolved' or fine == 'Unresolved'
                    or (gross is None) != (row['Gross_Map'] == 'Unresolved')
                    or (fine is None) != (row['Fine_Map'] == 'Unresolved')):
                raise ValueError(f'{gsm}: inconsistent hierarchy gate')
            result[key] = (gross, fine)
    if len(result) != labels['rows']:
        raise ValueError(f'{gsm}: paired label count disagrees with source report')
    return result


def export(root, out):
    manifest = root / RELEASE / 'manifest.tsv'
    if checksum(manifest) != MANIFEST_SHA:
        raise ValueError('Unexpected v8 release manifest')
    with manifest.open() as stream:
        rows = list(csv.DictReader(stream, delimiter='\t'))
    annotations, paired = paired_sources(root)
    samples = {}
    used_aliases = set()
    legacy = {s:study_atlas(root, s) for s in sorted({r['gse'] for r in rows})}
    out.mkdir(exist_ok=False)
    for row in rows:
        study, sample = row['gse'], row['sample']
        key = ':'.join((row['species'], study, sample))
        with h5py.File(row['canonical_object'], 'r') as h:
            obs = h['obs']
            obs_id = obs[obs.attrs['_index']]
            if row['status'] != 'PASS' or len(h.get('obsm', {})) or key in samples:
                raise ValueError(f'{key}: unexpected release or native coordinates')
            entry = dict(study=study, sample=sample, retained=len(obs_id), matched=0, shown=0,
                         file=None, reason=NO_EMBEDDING, labelSource=None)
            samples[key] = entry
            if legacy[study] is None:
                continue
            gsm = re.match(r'^(GSM\d+)(?:_|$)', sample).group(1)
            ids = strings(obs_id)
            barcodes = strings(obs['source_barcode'])
            if (set(strings(obs['sample_id'])) != {gsm} or len(set(ids)) != len(ids)
                    or ids != [gsm + '::' + bc for bc in barcodes]):
                raise ValueError(f'{sample}: retained library and source cell identities disagree')
        atlas, atlas_sha, space = legacy[study]
        alias, deposited = original_library(root, study, gsm, atlas)
        if (study, alias) in used_aliases:
            raise ValueError(f'{study}: library alias is ambiguous: {alias}')
        used_aliases.add((study, alias))
        labels = {}
        if study == 'GSE312129':
            labels = paired_labels(root, gsm, deposited, annotations[gsm], paired[gsm])
            if not labels.keys() <= set(ids):
                raise ValueError(f'{gsm}: paired labels are not a subset of retained ATAC nuclei')
            entry['labelSource'] = LABEL_SOURCE
        coordinates = atlas[alias]
        points = [[bc, *coordinates[bc], *labels.get(gsm+'::'+bc,(None,None))]
                  for bc in barcodes if bc in coordinates]
        entry.update(matched=len(points), shown=len(points), legacyLibraryCells=len(coordinates),
                     libraryAlias=alias, file=gsm+'.json' if points else None,
                     reason=None if points else 'No exact retained barcode matches this historical library.')
        if points:
            source = dict(embeddingSpace=space, atlas=ATLAS+'/'+study+'/embedding.h5ad', embeddingSha256=atlas_sha,
                          release=RELEASE, matrixSha256=row['source_sha256'],
                          librarySource='ATAC/'+study+'/'+gsm+'/'+deposited,
                          scope='Retained nuclei in original study-specific coordinates. Exploratory eligibility: HOLD.')
            if labels:
                source.update(labelFile='annotations/'+gsm+'.labels.tsv.gz',
                              labelRelease=PAIRED, labelSha256=annotations[gsm]['output_sha256'])
            payload = dict(entry, study=study, axes=['UMAP 1','UMAP 2'], columns=['barcode','x','y','gross','fine'],
                           source=source, points=points)
            write(out/entry['file'], payload)
            entry['sha256'] = checksum(out/entry['file'])
    write(out/'index.json', dict(version=1, release='unified_release_20261123_v8',
                                manifestSha256=MANIFEST_SHA, atlas='atlas_20260920', samples=samples))
    print('v8 libraries',len(samples),'with points',sum(bool(r['matched']) for r in samples.values()),
          'matched retained nuclei',sum(r['matched'] for r in samples.values()))
    print('matched by study',dict(Counter({s:sum(e['matched'] for e in samples.values() if e['study']==s)
                                           for s in sorted(legacy) if legacy[s] is not None})))


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('processing_root',type=Path)
    p.add_argument('new_output_dir',type=Path)
    args = p.parse_args()
    export(args.processing_root.resolve(), args.new_output_dir)
