"""Independent read-only checks for ST same-axis composition outputs.

No import or execution of the graph builder. Only the chosen K is replayed,
with the archived split seeds. Neither weights nor labels are refitted.
"""
import argparse
import collections
import hashlib
import json
from pathlib import Path
import re
import traceback

import numpy as np
import pandas as pd
from scipy import sparse
from sklearn.cluster import KMeans
from sklearn.metrics import adjusted_rand_score, silhouette_score


def test(ok, msg):
    if not ok:
        raise ValueError(msg)


def sha(path):
    h = hashlib.sha256()
    with path.open('rb') as f:
        for part in iter(lambda: f.read(1 << 20), b''):
            h.update(part)
    return h.hexdigest()


def read(path):
    return pd.read_csv(path, sep='\t', keep_default_na=False, na_values=[''],
                       dtype={'obs_id': str, 'native_id': str, 'source_feature_id': str, 'feature': str})


def weights(base, row, data):
    """Use original fitted columns and source masks. Verify all reporting units."""
    path = base / row.source_path
    test(sha(path) == row.source_sha256, 'changed model output')
    raw = read(path)
    fields = json.loads(row.weight_columns)
    names = json.loads(row.valid_features)
    test(len(names) == len(set(names)) == row.n_valid and set(names) <= set(fields), 'lineage set')
    keep = data.supported.eq(1)
    test(len(data) == row.rows and keep.sum() == row.supported and
         data.label.ne('unresolved').sum() == row.resolved, 'weight denominator')
    test(data.loc[~keep, fields].isna().all().all(), 'unsupported weights were not masked')
    if row.method == 'none':
        test(not keep.any() and not names and not row.resolved, 'unsupported fit admitted')
        return
    ids = data.index[keep]
    if row.method == 'ganier_cell2location':
        match = raw.set_index('author_barcode', verify_integrity=True)
        columns = ['c2l_' + f for f in fields]
    elif row.method == 'cell2location_prior10':
        included = raw.loc[(raw.in_v20 == 1) & (raw.mask_eligible == 1)]
        match = included.pivot(index='obs_id', columns='cell_type', values='q50')
        columns = fields
    else:
        pool = row.scale == 'connected_visium_pool'
        raw = raw.set_index('pool_id' if pool else 'obs_id', verify_integrity=True)
        match = raw[raw['supported' if pool else 'weight_supported'] == 1]
        columns = ['RNA_' + f for f in fields]
    test(set(ids) == set(match.index), 'source support IDs')
    source = match.loc[ids, columns].to_numpy(float)
    test(np.isfinite(source).all() and np.min(source) >= 0 and
         np.allclose(source, data.loc[ids, fields].to_numpy(float), rtol=1e-10, atol=1e-14),
         'source weights changed')


def position(selection, row, native, data):
    if not row.native_membership_path:
        test(data.index.equals(native.index), 'raw ID order')
        test(np.allclose(native[['x', 'y']], data[['x','y']], atol=1e-6), 'native coordinates')
        return None
    mp = selection / row.native_membership_path
    test(sha(mp) == row.membership_sha256, 'membership checksum')
    groups = read(mp).set_index('native_id', verify_integrity=True).obs_id
    test(set(groups.index) == set(native.index) and set(groups.dropna()) == set(data.index), 'membership mask')
    if row.scale == 'grid32um':
        for barcode, label in groups.items():
            x, y = map(int, re.fullmatch(r's_008um_(\d+)_(\d+)-1', barcode).groups())
            test(label == 'grid32_%d_%d' % (x // 4, y // 4), '8 to 32 micron membership')
    else:
        test(groups.value_counts().isin([3,4]).all(), 'pool membership count')
    centers = native[['x','y']].groupby(groups).mean().loc[data.index]
    test(np.allclose(centers, data[['x','y']], rtol=1e-9, atol=1e-6), 'unit centroid')
    return groups.dropna().to_dict()


def graph(directory, obs, scale, members, out, rec):
    axis = obs.index.tolist()
    positions = {s:i for i,s in enumerate(axis)}
    expected = set()
    if scale == 'grid32um':
        grid = {tuple(map(int, v.split('_')[1:])):i for i,v in enumerate(axis)}
        for (x,y), i in grid.items():
            for neighbor in ((x-1,y), (x,y-1)):
                if neighbor in grid:
                    expected.add(tuple(sorted((i,grid[neighbor]))))
    else:
        native = read(directory / 'observations.tsv.gz')
        test(native.obs_id.is_unique, 'ambiguous native graph')
        lookup = [positions.get(members.get(s) if members is not None else s) for s in native.obs_id]
        test(set(lookup) - {None} == set(range(len(axis))), 'native graph unit coverage')
        with np.load(directory / 'graph.npz') as g:
            for x,y in zip(g['u'], g['v']):
                i,j = lookup[x],lookup[y]
                if i is not None and j is not None and i != j:
                    expected.add((min(i,j),max(i,j)))
    with np.load(out/'graph.npz') as g:
        u,v = g['u'],g['v']
    test(len(u) == len(v) == len(expected) == rec['edges'], 'edge count')
    test(expected == set(zip(np.minimum(u,v),np.maximum(u,v))), 'edge identity')
    degree = np.bincount(np.r_[u,v], minlength=len(axis))
    test(np.count_nonzero(degree) == rec['endpoints'], 'edge endpoint count')
    return np.array(sorted(expected), dtype=int).reshape(-1,2).T, degree


def pearson(matrix, pairs, names, out, rec):
    """Weighted endpoint correlation via corrcoef on both edge orientations."""
    u,v = pairs
    n = len(names)
    if len(u) < 10:
        test(not rec['neighborhood'] and not (out / 'neighborhood.tsv.gz').exists(), 'insufficient pairs')
        return 0
    X = np.concatenate((matrix[u],matrix[v]), axis=0)
    Y = np.roll(X, len(u), axis=0)
    with np.errstate(divide='ignore',invalid='ignore'):
        r = np.corrcoef(X, Y, rowvar=False)[:n,n:]
    fixed = np.ptp(X, axis=0) == 0
    r[fixed,:] = np.nan
    r[:,fixed] = np.nan
    test(rec['neighborhood'] == bool(np.isfinite(r).any()), 'correlation eligibility')
    if not rec['neighborhood']:
        return 0
    rows = read(out / 'neighborhood.tsv.gz')
    test(rows.undirected_edges.eq(len(u)).all(), 'Pearson denominator')
    want = [(a,b) for i,a in enumerate(names) for b in names[i:]]
    test(list(zip(rows.lineage_a,rows.lineage_b)) == want, 'lineage pairs')
    actual = rows.edge_end_pearson_r.to_numpy(float)
    test(np.allclose(actual, r[np.triu_indices(n)], equal_nan=True, rtol=1e-7, atol=2e-9), 'edge Pearson')
    return int(np.isfinite(actual).sum())


def profiles(row, values, members, computed, root, out, rec):
    """Validate every gradient using only complete, single-bin reporting units."""
    key = row.dataset_key
    axis = computed/'isodepth/objects'/key/'axis.tsv.gz'
    blocks = root.parent/'st_issue_resolution_20261201_01/spatial/objects'/key/'component_axes'
    paths = [(axis, 'main')] + [(p,p.parent.name) for p in blocks.glob('block_*/axis.tsv.gz')]
    actual = set(out.glob('profile_*.tsv.gz'))
    buckets = collections.defaultdict(list)
    for unit,group in (members or {}).items():
        buckets[group].append(unit)
    hits = 0
    labels = list(values.columns)
    for source, name in paths:
        if not source.is_file():
            continue
        a = read(source)
        if 'bin_index' not in a:
            continue
        bins = a.set_index('obs_id', verify_integrity=True).bin_index.to_dict()
        eligible = collections.defaultdict(list)
        for u in values.index:
            keys = {bins.get(x) for x in buckets.get(u,[u])}
            if len(keys) == 1 and None not in keys:
                eligible[int(next(iter(keys)))].append(u)
        path = out / ('profile_' + name + '.tsv.gz')
        valid = {i:g for i,g in eligible.items() if len(g) >= 5}
        if not valid:
            continue
        test(path in actual, 'missing profile ' + name)
        actual.remove(path)
        profile = read(path)
        test(len(profile) == len(valid)*len(labels), 'profile dimension')
        for i, units in valid.items():
            bin_rows = profile[profile.bin_index == i].set_index('cell_type', verify_integrity=True)
            test(bin_rows.denominator_n.eq(len(units)).all(), 'profile denominator')
            test(np.allclose(bin_rows.loc[labels,'value'], values.loc[units].mean(), rtol=2e-8, atol=1e-10),
                 'profile mean')
        hits += len(profile)
    test(not actual, 'extraneous profiles')
    return hits


def replay_niche(matrix, pairs, degree, names, obs, out, row, rec):
    centers = np.flatnonzero(degree >= 2)
    if rec['edges'] >= 10:
        test(len(centers) == rec['centers'], 'niche center count')
    if 'k' not in rec:
        test(rec['niches'] == 0 and rec['niche_reason'] and rec['markers'] == 0, 'undefined niche')
        return None
    k = rec['k']
    u,v = pairs
    x = matrix / matrix.sum(1, keepdims=True) if row.kind == 'abundance' else matrix
    neighbors = [[] for _ in range(len(obs))]
    for i,j in zip(u,v):
        neighbors[i].append(j)
        neighbors[j].append(i)
    # Use independently reconstructed neighbor lists in barcode order.
    mean = np.array([x[sorted(neighbors[i])].sum(0) + x[i] for i in centers]) / (1 + degree[centers,None])
    z = np.sqrt(mean)
    rng = np.random.default_rng(int(row.dataset_key[:8],16))
    pilot = z[rng.choice(len(z), size=min(800,len(z)), replace=False)]
    fitted = KMeans(n_clusters=k, n_init=5, random_state=k+842).fit(pilot)
    label = fitted.predict(z)
    score = silhouette_score(pilot,fitted.labels_)
    halves = np.array_split(pilot,2)
    half_calls = [KMeans(n_clusters=k,n_init=5,random_state=s).fit(t).predict(z)
                  for t,s in zip(halves,(831,832))]
    stability = adjusted_rand_score(*half_calls)
    dense = np.full(len(obs), -1)
    dense[centers] = label
    supported = (dense[u] >= 0) & (dense[v] >= 0)
    a,b = dense[u[supported]],dense[v[supported]]
    same = (a == b).mean()
    null = (np.bincount(np.r_[a,b])**2).sum() / (2*len(a))**2
    test(np.allclose([score,stability,same,null],[rec['silhouette'],rec['split_half_ari'],rec['edge_same_rate'],
                                             rec['marginal_same_rate']], rtol=1e-6, atol=1e-7), 'niche metrics')
    approved = (score > 0 and stability >= .55 and same >= null+.03 and len(set(label)) == k)
    test(approved == bool(rec['niches']), 'niche eligibility')
    if not approved:
        test(rec['niche_reason'] and rec['markers'] == 0, 'failed niche')
        return None
    niches = read(out/'niche_assignments.tsv.gz')
    test(len(niches) == rec['niches'] and np.array_equal(centers,niches.row_index)
         and np.array_equal(niches.obs_id,obs.index[centers]), 'niche barcodes')
    test(np.array_equal(niches.n_neighbors, degree[centers]), 'partner count')
    test(np.array_equal(niches.niche, label+1), 'niche assignments')
    means = read(out/'niche_composition.tsv.gz')
    metric = 'mean_signal_index' if row.kind == 'abundance' else 'mean_RNA_fraction'
    test(len(means) == k * len(names), 'niche matrix dimensions')
    for i in range(k):
        cohort = means[means.niche == i+1].set_index('lineage',verify_integrity=True)
        exact = x[centers[label == i]]
        test(cohort.observations.eq(len(exact)).all(), 'niche denominator')
        test(np.allclose(cohort.loc[names, metric],exact.mean(0),rtol=1e-8,atol=1e-10), 'niche composition')
    return niches


def marker_audit(out, rec, niches, functional, native, members):
    """Read original sparse counts and independently recompute contrasts, all released rows."""
    groups = niches.set_index('obs_id',verify_integrity=True).niche.to_dict()
    mapping = np.array([groups.get(members.get(s) if members else s,0) for s in native.index])
    test(set(mapping)-{0} == set(groups.values()), 'marker native membership')
    features = read(functional/'features.tsv.gz').fillna('')
    path = functional/'expression_counts_csc.npz'
    counts = sparse.load_npz(path).tocsr()
    test(counts.shape == (len(native),len(features)), 'marker matrix dimension')
    sum_by_group = np.array([np.asarray(counts[mapping == i].sum(axis=0,dtype=np.float64)).ravel()
                             for i in range(1, rec['k']+1)])
    selected = read(out/'niche_marker_preview.tsv.gz').fillna('') if rec['markers'] else pd.DataFrame()
    test(rec['markers'] == len(selected), 'marker rows')
    checked = 0
    for i, hit in enumerate(sum_by_group):
        n = int(niches.niche.eq(i+1).sum())
        rest = len(niches)-n
        other = sum_by_group.sum(0) - hit
        if min(n,rest) < 10 or min(hit.sum(),other.sum()) <= 0:
            continue
        a,b = hit*1e4/hit.sum(),other*1e4/other.sum()
        change = np.log2(1+a)-np.log2(1+b)
        eligible = np.flatnonzero((change > 0) & (hit >= 3))
        ix = eligible[np.argsort(-change[eligible],kind='stable')[:25]]
        if not len(ix):
            continue
        m = selected[selected.niche == i+1]
        test(len(m) == len(ix) and np.array_equal(m.feature,features.source_feature_id.iloc[ix]) and
             np.array_equal(m.symbol,features.symbol.iloc[ix]), 'marker rank/features')
        test(m.selected_observations.eq(n).all() and m.other_observations.eq(rest).all(), 'marker denominator')
        test(np.allclose(m[['selected_cp10k','other_cp10k','difference_log2_1p_cp10k']],
                         np.column_stack((a[ix],b[ix],change[ix])), rtol=1e-7,atol=1e-9), 'marker values')
        checked += len(ix)
    test(checked == len(selected), 'marker eligibility')
    return int((mapping > 0).sum())


def audit(root, row):
    selection = root / 'selection'
    out = root / 'graphs' / row.dataset_key
    calc = root.parent / 'st_analysis_compute_20261201_01'
    functional = calc / 'functional/objects' / row.dataset_key
    rec = json.loads((out / 'receipt.json').read_text())
    source = selection / row.path
    test(rec['dataset'] == row.dataset_id and rec['scale'] == row.scale and rec['method'] == row.method,
         'object metadata')
    test(rec['source'] == row.sha256 == sha(source) and rec['script'] == sha(root/'communities.py'),
         'graph provenance')
    test(set(rec['files']) == {p.name for p in out.iterdir() if p.name != 'receipt.json'}, 'file inventory')
    for name, digest in rec['files'].items():
        test(sha(out/name) == digest, 'checksum ' + name)
    data = read(source).set_index('obs_id', verify_integrity=True)
    weights(root.parent, row, data)
    native = read(functional/'observations.tsv.gz').set_index('obs_id',verify_integrity=True)
    test(len(native) == row.native_rows, 'native unit count')
    members = position(selection,row,native,data)
    obs = data[data.supported.eq(1)]
    names = json.loads(row.valid_features)
    test(len(obs) == rec['supported'] and names == rec['names'], 'graph mask')
    result = {k:rec[k] for k in ['dataset','scale','method','supported','edges','endpoints',
                                 'neighborhood','niches','markers','niche_reason']}
    result.update(key=row.dataset_key, axis_sha256=sha(source), graph_receipt=sha(out/'receipt.json'),
                  native=len(native), assigned=int(row.resolved), units=len(data), pearson_pairs=0,
                  weight_values=int(len(obs)*len(json.loads(row.weight_columns))),
                  profile_rows=0, markers_native=0, marker_matrix='', replay=False)
    if not len(obs):
        test(not rec['files'] and not rec['edges'] and not rec['niches'] and not rec['neighborhood'], 'unsupported graph')
        return result
    actual = read(out/'observations.tsv.gz')
    test(np.array_equal(obs.index,actual.obs_id) and np.array_equal(obs.label,actual.label) and
         np.allclose(obs[['x','y']],actual[['x','y']],rtol=1e-8,atol=1e-6), 'graph labels or barcode order')
    matrix = obs[names].to_numpy(float)
    pairs, degree = graph(calc/'communities/samples'/row.dataset_key,obs,row.scale,members,out,rec)
    result['pearson_pairs'] = pearson(matrix,pairs,names,out,rec)
    result['profile_rows'] = profiles(row,obs[names],members,calc,root,out,rec)
    niches = replay_niche(matrix,pairs,degree,names,obs,out,row,rec)
    result['replay'] = 'k' in rec
    if niches is not None:
        result['markers_native'] = marker_audit(out,rec,niches,functional,native,members)
        result['marker_matrix'] = sha(functional/'expression_counts_csc.npz')
    else:
        test(not list(out.glob('niche*')), 'unsupported niche published')
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('root',type=Path)
    parser.add_argument('output',type=Path)
    parser.add_argument('part',type=int)
    parser.add_argument('parts',type=int)
    args = parser.parse_args()
    entries = read(args.root/'selection/index.tsv').fillna('')
    test(len(entries) == 203 and entries.dataset_key.is_unique and entries.dataset_id.is_unique, 'input set')
    test(0 <= args.part < args.parts, 'job index')
    expected = set(entries.dataset_key)
    test(expected == {p.name for p in (args.root / 'graphs').iterdir() if p.is_dir()}, 'incomplete graph inventory')
    failures = 0
    args.output.mkdir(exist_ok=True, parents=True)
    with (args.output/('part-%02d.jsonl'%args.part)).open('x') as out:
        for row in list(entries.itertuples())[args.part::args.parts]:
            try:
                data = dict(**audit(args.root,row), ok=True)
            except Exception as e:
                traceback.print_exc()
                data = dict(dataset=row.dataset_id,key=row.dataset_key,ok=False,reason=str(e))
                failures += 1
            print(json.dumps(data,sort_keys=True),file=out,flush=True)
            print(row.dataset_id, data.get('reason','PASS'),flush=True)
    test(not failures, '%d unsuccessful objects'%failures)
