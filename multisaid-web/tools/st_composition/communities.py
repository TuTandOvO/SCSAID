"""Spatial summaries from the accepted same-resolution composition matrix.
No annotation fallback. Read original graphs and counts without altering them.
"""
import argparse
import csv
import hashlib
import json
from pathlib import Path

import numpy as np
import pandas as pd
from scipy import sparse
from sklearn.cluster import KMeans
from sklearn.metrics import adjusted_rand_score, silhouette_score


def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def read(p):
    return pd.read_csv(p, sep='\t', keep_default_na=False, dtype={'obs_id': str, 'native_id': str})


def save(p, name, df):
    df.to_csv(p / (name + '.tsv.gz'), sep='\t', index=False, float_format='%.10g',
              compression={'method': 'gzip', 'mtime': 0})


def edges(directory, obs, scale, members):
    if scale == 'grid32um':
        coords = [tuple(map(int, i.split('_')[1:])) for i in obs.index]
        lookup = {v: i for i, v in enumerate(coords)}
        assert len(lookup) == len(obs)
        pairs = [(i, lookup[t]) for i, (x, y) in enumerate(coords)
                 for t in [(x+1, y), (x, y+1)] if t in lookup]
        return np.array(pairs, dtype=int).reshape(-1, 2), '32 µm grid, shared sides'
    origin = read(directory / 'observations.tsv.gz').set_index('obs_id', verify_integrity=True)
    with np.load(directory / 'graph.npz') as g:
        u, v = g['u'], g['v']
    if members is None:
        pos = obs.index.get_indexer(origin.index)
        ok = pos >= 0
        assert ok.sum() == len(obs), (ok.sum(), len(obs))
        assert np.allclose(origin[['x', 'y']].values[ok], obs[['x','y']].values[pos[ok]],
                           rtol=1.1e-5, atol=.001)
        rule = 'Original tissue graph restricted to supported spot IDs'
    else:
        pos = obs.index.get_indexer(members.reindex(origin.index).fillna(''))
        assert len(np.unique(pos[pos >= 0])) == len(obs)
        rule = 'Distinct adjacent pools connected by a native spot edge'
    a, b = pos[u], pos[v]
    take = (a >= 0) & (b >= 0) & (a != b)
    return np.unique(np.sort(np.column_stack([a[take], b[take]]), axis=1), axis=0), rule


def clusters(w, u, v, seed, log):
    """No closure after feature filtering. Abundance profiles use a per-unit signal index."""
    n = len(w)
    graph = sparse.csr_matrix((np.ones(2*len(u)), (np.r_[u,v], np.r_[v,u])), shape=(n,n))
    deg = np.asarray(graph.sum(axis=1)).ravel()
    centers = np.flatnonzero(deg >= 2)
    log.update(centers=len(centers))
    if len(centers) < 60 or w.shape[1] < 2:
        log['niche_reason'] = 'Requires two supported features and 60 centers with at least two supported neighbors.'
        return
    z = np.sqrt(((graph @ w + w)/(deg[:, None]+1))[centers])
    if np.count_nonzero(z.std(axis=0) > 1e-6) < 2:
        log['niche_reason'] = 'Insufficient variation in supported features.'
        return
    rng = np.random.default_rng(seed)
    pilot = z[rng.choice(len(z), min(800, len(z)), replace=False)]
    models = []
    for k in range(2, 7):
        model = KMeans(n_clusters=k, n_init=5, random_state=k+842).fit(pilot)
        if np.bincount(model.labels_, minlength=k).min() < max(5, .02*len(pilot)):
            continue
        score = float(silhouette_score(pilot, model.labels_))
        if score > 0:
            models.append((score, k, model))
    if not models:
        log['niche_reason'] = 'No eligible partition had positive silhouette and adequate cluster sizes.'
        return
    score, k, model = max(models, key=lambda t: t[0])
    a, b = np.array_split(pilot, 2)
    ari = float(adjusted_rand_score(*[KMeans(n_clusters=k, n_init=5,
                random_state=831+j).fit(t).predict(z) for j,t in enumerate([a,b])]))
    labels = np.full(n, -1)
    labels[centers] = model.predict(z)
    keep = (labels[u] >= 0) & (labels[v] >= 0)
    if not keep.any():
        log['niche_reason'] = 'Eligible centers have no direct edges.'
        return
    a, b = labels[u[keep]], labels[v[keep]]
    observed = float(np.mean(a == b))
    expected = float(np.square(np.bincount(np.r_[a,b])/(len(a)*2)).sum())
    log.update(k=int(k), silhouette=score, split_half_ari=ari,
               edge_same_rate=observed, marginal_same_rate=expected)
    if ari < .55 or observed < expected+.03 or len(np.unique(labels[centers])) != k:
        log['niche_reason'] = 'The partition failed split-half stability or spatial coherence checks.'
        return
    return centers, labels[centers]+1, deg[centers].astype(int)


def markers(directory, out, selected, groups, members):
    """Aggregate UMI counts, using each native observation only once."""
    a = read(directory / 'observations.tsv.gz')
    genes = read(directory / 'features.tsv.gz')
    assert a.obs_id.is_unique
    unit = a.obs_id if members is None else members.reindex(a.obs_id).fillna('')
    positions = selected.get_indexer(unit)
    ok = positions >= 0
    assert len(np.unique(positions[ok])) == len(selected)
    if members is not None:
        assert int(ok.sum()) == int(members.isin(selected).sum())
    codes = groups[positions[ok]]
    k = int(groups.max())
    op = sparse.csr_matrix((np.ones(ok.sum()), (codes-1, np.flatnonzero(ok))), shape=(k, len(a)))
    source = directory/'expression_counts_csc.npz'
    matrix = sparse.load_npz(source)
    assert matrix.shape == (len(a), len(genes))
    sums = (op @ matrix).toarray()
    del matrix
    rows = []
    for i, target in enumerate(sums):
        other = sums.sum(axis=0)-target
        n = int((groups == i+1).sum())
        if min(n, len(groups)-n) < 10 or min(target.sum(), other.sum()) <= 0:
            continue
        x, y = target*1e4/target.sum(), other*1e4/other.sum()
        diff = np.log2(1+x)-np.log2(1+y)
        for j in np.argsort(-np.where(target >= 3, diff, -np.inf), kind='stable')[:25]:
            if target[j] >= 3 and diff[j] > 0:
                rows.append([i+1, 'mixed spatial units', genes.source_feature_id.iloc[j],
                             genes.symbol.iloc[j], diff[j], x[j], y[j], n, len(groups)-n])
    if rows:
        save(out, 'niche_marker_preview', pd.DataFrame(rows, columns=[
            'niche','cell_type_scope','feature','symbol','difference_log2_1p_cp10k',
            'selected_cp10k','other_cp10k','selected_observations','other_observations']))
    return len(rows)


def profiles(comp, spatial, out, coeff, metric, members):
    paths = [comp / 'axis.tsv.gz'] + sorted(spatial.glob('block_*/axis.tsv.gz'))
    for axis in paths:
        if not axis.exists():
            continue
        name = axis.parent.name if axis.parent.name.startswith('block_') else 'main'
        a = read(axis).set_index('obs_id', verify_integrity=True)
        if 'bin_index' not in a:
            continue
        if members is not None:
            # Use only pools fully represented on the same axis and in a single bin.
            t = members.to_frame('unit').join(a[['bin_index']]).groupby('unit').bin_index
            bins = t.first()[(t.count() == t.size()) & (t.nunique() == 1)]
        else:
            bins = a.bin_index
        grp = coeff.groupby(bins.reindex(coeff.index))
        table = grp.mean().stack().rename('value').rename_axis(['bin_index','cell_type']).reset_index()
        table['denominator_n'] = table.bin_index.map(grp.size())
        table['metric'] = metric
        table = table[table.denominator_n >= 5]
        if len(table):
            table.bin_index = table.bin_index.astype(int)
            save(out, 'profile_'+name, table)


def run(base, folder, row):
    key = row['dataset_key']
    computed = base/'st_analysis_compute_20261201_01'
    spatial = base/'st_issue_resolution_20261201_01/spatial/objects'/key
    selection = folder/'selection'
    out = folder/'graphs'/key
    out.mkdir(exist_ok=True, parents=True)
    src = selection/row['path']
    assert sha(src) == row['sha256']
    if (out/'receipt.json').exists():
        old = json.loads((out/'receipt.json').read_text())
        assert old['source'] == row['sha256'] and old['script'] == sha(Path(__file__))
        return
    names = json.loads(row['valid_features'])
    tab = read(src).set_index('obs_id', verify_integrity=True)
    data = tab[tab.supported == 1]
    assert len(data) == int(row['supported'])
    rec = dict(dataset=row['dataset_id'], source=row['sha256'], names=names,
               script=sha(Path(__file__)), scale=row['scale'], method=row['method'],
               supported=len(data), edges=0, endpoints=0, niches=0, markers=0,
               neighborhood=False, niche_reason='No supported composition profiles.')
    mem = None
    if row['native_membership_path']:
        path = selection/row['native_membership_path']
        assert sha(path) == row['membership_sha256']
        mem = read(path).set_index('native_id', verify_integrity=True).obs_id
    if len(data):
        f = data[names].astype(float)
        w = f.values
        assert names and np.isfinite(w).all() and np.min(w) >= 0
        metric = {'ganier_cell2location':'Mean of author q05 estimates per spot',
                  'cell2location_prior10':'Mean of project q50 estimates per spot'}.get(row['method'],
                  'Mean relative RNA contribution per supported spatial unit')
        profiles(computed/'isodepth/objects'/key, spatial/'component_axes', out, f, metric, mem)
        directory = computed/'communities/samples'/key
        pairs, rule = edges(directory, data, row['scale'], mem)
        u, v = pairs.T
        rec.update(rule=rule, edges=len(u), endpoints=len(np.unique(pairs)))
        np.savez_compressed(out/'graph.npz', u=u, v=v)
        save(out,'observations',data.reset_index()[['obs_id','x','y','label']])
        if len(pairs) >= 10:
            a, b = w[np.r_[u,v]], w[np.r_[v,u]]
            a, b = a-a.mean(0), b-b.mean(0)
            den = np.sqrt(np.square(a).sum(0)[:,None]*np.square(b).sum(0)[None,:])
            corr = np.divide(a.T@b, den, out=np.full_like(den, np.nan), where=den>0)
            rows = [[x,names[j],corr[i,j],len(u)] for i,x in enumerate(names) for j in range(i,len(names))]
            if np.isfinite(corr).any():
                save(out,'neighborhood',pd.DataFrame(rows, columns=[
                     'lineage_a','lineage_b','edge_end_pearson_r','undirected_edges']))
                rec.update(neighborhood=True)
            # For abundance only, use signal relative to the sum of fitted values as a profile index.
            # Never treat this denominator as the quantile of the total or as a cell proportion.
            if row['kind'] == 'abundance':
                assert (w.sum(1)>0).all()
                w = w/w.sum(1)[:,None]
            result = clusters(w, u, v, int(key[:8], 16), rec)
            if result is not None:
                centers, labels, degree = result
                selected = data.index[centers]
                save(out,'niche_assignments',pd.DataFrame(dict(obs_id=selected,row_index=centers,
                                                              niche=labels,n_neighbors=degree)))
                means = pd.DataFrame(w[centers],columns=names).groupby(labels)
                comp = means.mean().stack().rename('mean_signal_index' if row['kind']=='abundance'
                           else 'mean_RNA_fraction').rename_axis(['niche','lineage']).reset_index()
                comp['observations'] = comp.niche.map(means.size())
                save(out,'niche_composition',comp)
                count = markers(computed/'functional/objects'/key,out,selected,labels,mem)
                rec.update(niches=len(labels), markers=count, niche_reason='')
        else:
            rec.update(niche_reason='Fewer than ten supported adjacent pairs.')
    rec['files'] = {p.name:sha(p) for p in sorted(out.glob('*')) if p.suffix in {'.gz','.npz'}}
    (out/'receipt.json').write_text(json.dumps(rec,allow_nan=False,indent=2)+'\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('folder', type=Path)
    parser.add_argument('part', type=int)
    parser.add_argument('parts', type=int)
    args = parser.parse_args()
    assert 0 <= args.part < args.parts
    entries = list(csv.DictReader((args.folder/'selection/index.tsv').open(), delimiter='\t'))
    assert len(entries) == len({r['dataset_key'] for r in entries}) == 203
    failed = []
    for record in entries[args.part::args.parts]:
        try:
            run(args.folder.parent, args.folder, record)
        except Exception:
            import traceback
            traceback.print_exc()
            failed.append(record['dataset_id'])
    if failed:
        raise RuntimeError(failed)
    print('verified part',args.part)
