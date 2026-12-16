"""Build public plot summaries from the reviewed ST ledger and signed release files.

Run with ROOT MATRIX_TSV SHA256SUMS OUT_DIR. Only the aggregate domains.json
belongs in the serving release. No observation identifiers are exported.
"""
import csv
import gzip
import hashlib
import json
from collections import defaultdict
from pathlib import Path
import re
import sys

import numpy as np


VERSION = 'domains-20261216-v1'
MISSING = {'', 'NA', 'nan', 'None', 'NaN'}


def encode(value):
    return json.dumps(value, separators=(',', ':'), allow_nan=False).encode()


def read(path):
    with (gzip.open if path.suffix == '.gz' else open)(path, 'rt', encoding='utf-8') as stream:
        yield from csv.DictReader(stream, delimiter='\t')


def obs(row):
    return row.get('obs_id') or row['cell_id']


def group(row):
    return row.get('domain', row.get('internal_domain', ''))


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def supplemental_rows(dataset, folder, checked, axis, features, missing):
    """Recover points in the original domain cohort outside the expression-browser mask.

    The supplemental CSR columns follow gene_summary order. They are NOT the
    original CSC column indices. Only match columns through the verified map.
    """
    alignment = json.loads(checked(folder / 'roi_index_alignment.json').read_bytes())
    def digest(values):
        return hashlib.sha256(chr(0).join(values).encode()).hexdigest()
    require(alignment['dataset_id'] == dataset
            and alignment['observation_index_axis_sha256'] == digest(axis)
            and alignment['source_feature_id_axis_sha256'] == digest(features),
            'Domain and expression axes disagree')
    extra = [obs(r) for r in read(checked(folder / 'roi_missing_observations.tsv.gz'))]
    require(len(extra) == len(missing) == alignment['added_from_release_rows']
            and set(extra) == missing, 'Unexpected supplemental observations')
    cols = [int(r['source_var_row']) for r in read(checked(folder / 'gene_summary.tsv.gz'))]
    lookup = {source: i for i, source in enumerate(cols)}
    require(len(lookup) == len(cols) == alignment['roi_feature_count']
            and min(cols) >= 0 and max(cols) < len(features), 'Invalid supplemental feature axis')
    with np.load(checked(folder / 'roi_missing_counts_csr.npz'), allow_pickle=False) as z:
        require(bytes(z['format']) == b'csr' and tuple(z['shape']) == (len(extra), len(cols)),
                'Invalid supplemental shape')
        ptr, idx, data = z['indptr'], z['indices'], z['data']
        require(len(ptr) == len(extra)+1 and ptr[0] == 0 and ptr[-1] == len(data) == len(idx)
                and np.all(ptr[1:] >= ptr[:-1]) and np.isfinite(data).all() and np.all(data >= 0)
                and np.all(idx >= 0) and np.all(idx < len(cols)), 'Invalid supplemental counts')
    row = np.repeat(np.arange(len(extra)), np.diff(ptr))
    depth = np.bincount(row, weights=data, minlength=len(extra))
    require(np.all(depth > 0), 'Invalid supplemental depth')

    def counts(column):
        take = idx == lookup[column]
        return np.bincount(row[take], weights=data[take], minlength=len(extra))

    return extra, depth, counts


def summarize(dataset, files, checked):
    matrix = checked(files['Spatial Expression'])
    folder = matrix.parent
    host = matrix.name == 'host_counts.npz'
    skin = dataset.split(':')[1] == 'GSE314158'
    symbols = 'features.tsv' if host else 'targets.tsv.gz' if skin else 'features.tsv.gz'
    depth = 'matrix_host_transcripts' if host else 'target_umi' if skin else 'raw_library_size'
    coordinates = checked(files['Region Explorer'])
    labels = checked(files['Spatial Domains'])
    ids = [obs(r) for r in read(coordinates)]
    require(len(set(ids)) == len(ids) and all(ids), 'Ambiguous map identifiers')
    assigned = {}
    for row in read(labels):
        name = obs(row)
        require(name not in assigned, 'Ambiguous domain identifier')
        assigned[name] = group(row)
    domain = sorted(set(assigned.values()) - MISSING,
                    key=lambda s: re.sub(r'\d+', lambda part: part[0].zfill(10), s))
    ranks = {k: [] for k in domain}
    for row in read(checked(files['Cluster Markers'])):
        gene = row.get('gene') or row.get('gene_name') or row['gene_id']
        order = int(row['rank']) if 'rank' in row else -float(row['log2_ratio_mean_CP10k_plus1'])
        ranks[group(row)].append((order, gene))
    top = [[g for _, g in sorted(ranks[k], key=lambda pair: pair[0])[:5]] for k in domain]
    names = list(dict.fromkeys(g for genes in top for g in genes))
    require(domain and names and all(names), 'Missing marker ranking')
    # A gene must resolve to one measured column. Match the same aliases as overview-gene.
    aliases = defaultdict(set)
    features = []
    for j, row in enumerate(read(checked(folder / symbols))):
        features.append(row.get("source_feature_id"))
        for key in ('gene', 'symbol', 'source_feature_id', 'identifier'):
            if row.get(key, '') not in MISSING:
                aliases[row[key].casefold()].add(j)
    columns = len(features)
    axis, library = [], []
    for row in read(checked(folder / 'observations.tsv.gz')):
        axis.append(obs(row))
        library.append(float(row[depth]))
    require(len(set(axis)) == len(axis) and set(axis) <= set(ids), 'Ambiguous expression axis')
    library = np.array(library)
    height = len(axis)
    missing = set(ids).difference(axis)
    delta = None
    if missing:
        extra, more, delta = supplemental_rows(dataset, labels.parent, checked, axis, features, missing)
        axis.extend(extra)
        library = np.concatenate((library, more))
    code = {label: i for i, label in enumerate(domain)}
    groups = np.array([code.get(assigned.get(name), -1) for name in axis])
    mapped = np.array([code.get(assigned.get(name), -1) for name in ids])
    totals = np.bincount(mapped[mapped >= 0], minlength=len(domain))
    keep = (groups >= 0) & (library > 0) & np.isfinite(library)
    n = np.bincount(groups[keep], minlength=len(domain))
    require(np.array_equal(n, totals), 'Inconsistent domain sizes')
    # Use zero only for implicit zeros inside a verified CSC column. A missing
    # measurement is never inferred from a missing row of the marker ranking.
    mean = [[None] * len(names) for _ in domain]
    detected = [[None] * len(names) for _ in domain]
    issues = []
    with np.load(matrix, allow_pickle=False) as z:
        require(bytes(z['format']) == b'csc' and tuple(z['shape']) == (height, columns), 'CSC shape')
        ptr, index, data = z['indptr'], z['indices'], z['data']
        require(len(ptr) == columns+1 and ptr[0] == 0 and ptr[-1] == len(data) == len(index)
                and np.all(ptr[1:] >= ptr[:-1]) and np.isfinite(data).all()
                and np.all(data >= 0), 'Invalid counts')
        require(np.array_equal(np.bincount(index, weights=data, minlength=height), library[:height]),
                'Library totals disagree with counts')
        for i, gene in enumerate(names):
            matches = aliases[gene.casefold()]
            if len(matches) != 1:
                issues.append((gene, len(matches)))
                continue
            j, = matches
            sl = slice(ptr[j], ptr[j+1])
            counts = np.bincount(index[sl], weights=data[sl], minlength=height)
            if delta:
                counts = np.concatenate((counts, delta(j)))
            counts = counts[keep]
            values = counts * 10000 / library[keep]
            if not host:
                values = np.log1p(values)
            sums = np.bincount(groups[keep], weights=values, minlength=len(domain))
            hits = np.bincount(groups[keep][counts > 0], minlength=len(domain))
            for d in range(len(domain)):
                if n[d]:
                    mean[d][i] = float(sums[d] / n[d])
                    detected[d][i] = int(hits[d])
    return dict(dataset=dataset, version=VERSION, axis_key=hashlib.sha256(encode(ids)).hexdigest(),
                domains=domain, genes=names, top=top, scale='CP10k' if host else 'log1p(CP10k)',
                n=n.tolist(), assigned=totals.tolist(), mean=mean, detected=detected), issues


def main(root, ledger, manifest, out):
    root = root.resolve()
    digests = {name: h for h, name in (line.split('  ', 1) for line in manifest.read_text().splitlines())}
    used = {}

    def checked(path):
        name = str(path.resolve().relative_to(root))
        if name not in used:
            actual = hashlib.sha256(path.read_bytes()).hexdigest()
            require(digests[name] == actual, 'Source checksum mismatch: ' + name)
            used[name] = actual
        return path

    paths = defaultdict(dict)
    for row in read(ledger):
        if row['usable'] == '1':
            paths[row['dataset']][row['feature']] = root / row['path']
    result = {}
    for key, files in paths.items():
        if 'Cluster Markers' not in files:
            continue
        try:
            result[key], issues = summarize(key, files, checked)
        except Exception as exc:
            raise RuntimeError(key) from exc
        if issues:
            print('Unresolved', key, issues)
        if len(result) % 25 == 0:
            print('Summarized', len(result), flush=True)
    require(len(result) == 398, 'Incomplete reviewed release')
    out.mkdir(parents=True, exist_ok=True)
    (out / 'inputs.sha256').write_text(''.join(f'{h}  {k}\n' for k, h in sorted(used.items())))
    data = encode(dict(version=VERSION, datasets=result))
    (out / 'domains.json').write_bytes(data)
    print(len(result), len(data), hashlib.sha256(data).hexdigest())


if __name__ == '__main__':
    main(*map(Path, sys.argv[1:]))
