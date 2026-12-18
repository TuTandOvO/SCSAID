"""Recheck released expression objects on a consistent 50 µm grid when justified.

No interpolation or splitting of native observations. The spatial mask and
native feature assignments of the source are never overwritten. Run on the
processing host only, with the frozen ST archive available.
"""
import argparse
import csv
from functools import lru_cache
import gzip
from hashlib import sha256
import json
from pathlib import Path
import re
import traceback

import numpy as np
from scipy import sparse
from scipy.optimize import nnls

REF = dict(human='4a058f12265cb38d53d403f9c13a2810ff673e01e4e3cac275287105fc99f2e6',
           mouse='ac5a5e23513feeff6fe0cf20c98b0100f44fe242c6fae2f09bb0ef73369a3b88')
BASE = 'st_analysis_compute_20261201_01'
REVIEW = 'st_scientific_review_20261202_01'
SIDE = 50


def require(valid, reason):
    if not valid:
        raise ValueError(reason)


def read(path):
    with (gzip.open if path.suffix == '.gz' else open)(path, 'rt', encoding='utf-8-sig') as f:
        return list(csv.DictReader(f, delimiter='\t'))


def digest(path):
    h = sha256()
    with path.open('rb') as f:
        for b in iter(lambda: f.read(2**20), b''):
            h.update(b)
    return h.hexdigest()


# Fixed inputs from the deposited studies. See SPATIAL_QC.md for the unit proofs.
MERFISH_ARCHIVE = '3ec024bc1bdce54ab71c9cbc721999b14519c9984e13864c917682b8fe1c0883'
MERFISH_METHOD = '58554db429a90a355803938597ac7d6d76845704a4f1857088526c50f4c81170'
COSMX_ORIGINS = '490307b8f806d0ea4a1913059a17a85d64bdfaf3b1e01279bc889559166ad97d'
COSMX_CELLS = '2fb6661b229179267be7d21081cf899120860138b036e5af5f38955540c4d299'
COSMX_UM_PER_PX = 0.120280945


@lru_cache(maxsize=1)
def merfish_source(root):
    """Index published centroids by sample and cell, retaining original precision."""
    import h5py
    data = root / '_recovery_20260929/input/ST/S-BIAD2376/merfish.integrated_annotated.h5ad'
    method = root / 'st_literature_corrections_20261201_01/merfish/sources/tissue_compartment_areas.ipynb'
    require(digest(method)==MERFISH_METHOD and digest(data)==MERFISH_ARCHIVE, 'MERFISH source mismatch')
    # The notebook computes areas from center_x and center_y, dividing by
    # 10**6 to obtain mm². Check that obsm/spatial preserves these µm values.
    with h5py.File(data) as source:
        obs = source['obs']
        ids = obs[obs.attrs['_index']].asstr()[:]
        codes = obs['sample_barcode/codes'][:]
        samples = obs['sample_barcode/categories'].asstr()[:]
        xy = np.column_stack((obs['center_x'][:],obs['center_y'][:]))
        require(np.array_equal(xy,source['obsm/spatial'][:]) and np.isfinite(xy).all()
                and len(set(ids)) == len(xy) == len(codes)
                and set(codes) == set(range(len(samples))) and len(set(samples)) == 114,
                'MERFISH centroid axes')
    return ids, xy, codes, samples


def merfish_um(root, sample, observations):
    ids, xy, codes, samples = merfish_source(root)
    rows = np.flatnonzero(codes == list(samples).index(sample))
    lookup = {ids[i]:i for i in rows}
    points = xy[[lookup[r['obs_id']] for r in observations]]
    require(np.array_equal(points, coordinates(observations)), 'MERFISH released coordinates')
    return points


def validate_cosmx(rows, fovs, observations):
    """Cross-check global pixel centres, area calibration and stage origins."""
    scale = COSMX_UM_PER_PX
    origins = {}
    for f in fovs:
        px = tuple(int(f[a+'_global_px']) for a in 'xy')
        um = tuple(float(f[a+'_global_mm'])*1000 for a in 'xy')
        require(f['FOV'] not in origins and all(abs(p*scale-u) <= scale/2 for p,u in zip(px,um)),
                'CosMx field origin')
        origins[f['FOV']] = px
    centres = {}
    for r in rows:
        field = r['fov']
        key = field + ':' + r['cell_ID']
        x,y = origins[field]
        global_xy = int(r['CenterX_global_px']),int(r['CenterY_global_px'])
        reconstructed = x+int(r['CenterX_local_px']), y-int(r['CenterY_local_px'])
        require(key not in centres and global_xy==reconstructed, 'CosMx local/global centre mismatch')
        # The ratio of Area.um2 to Area (pixels²) is the squared linear scale.
        area = float(r['Area'])
        require(area>0 and abs(area*scale**2-float(r['Area.um2']))<1e-8, 'CosMx cell area')
        centres[key] = (global_xy, r['qcCellsPassed']=='TRUE')
    for r in observations:
        px, passed = centres[r['obs_id']]
        require(passed and r['tissue']=='skin' and r['obs_id'].split(':')[0]==r['fov'] and
                px==(float(r['x']),float(r['y'])), 'CosMx skin or centre mismatch')
    return coordinates(observations) * scale


def cosmx_um(root, observations):
    folder = root / 'GSE314158/_series'
    fovs, = folder.glob('*_fov_positions_file.csv.gz')
    cells, = folder.glob('*_metadata_file.csv.gz')
    require(digest(fovs)==COSMX_ORIGINS and digest(cells)==COSMX_CELLS, 'CosMx source mismatch')
    require(len(observations)==42581 and len({r['fov'] for r in observations})==116, 'CosMx field mask')
    with gzip.open(cells,'rt') as stream, gzip.open(fovs,'rt') as fields:
        return validate_cosmx(csv.DictReader(stream), csv.DictReader(fields), observations)


def coordinates(observations):
    xy = np.array([[r.get('x',r.get('x_um')),r.get('y',r.get('y_um'))] for r in observations],dtype=float)
    require(np.isfinite(xy).all(), 'Non-finite coordinates')
    return xy


def geometry(meta, observations, root=None):
    p = meta['platform']
    u = meta['coordinate_unit']
    if p.startswith('GeoMx'):
        return 'area', None
    if p == 'Visium':
        return 'spot', None
    if p == 'MERFISH':
        require(root and meta['study']=='S-BIAD2376', 'Unverified MERFISH archive')
        return 'merfish', merfish_um(root, meta['sample'], observations)
    if p == 'CosMx SMI 6K':
        require(root and meta['study']=='GSE314158' and u=='source_global_pixels', 'Unverified CosMx archive')
        return 'cosmx', cosmx_um(root, observations)
    if p == 'Visium HD':
        require(meta['nominal_bin_side_um'] == '8' and float(meta['microns_per_fullres_pixel']) > 0,
                'Undocumented HD grid size')
        ij = []
        for r in observations:
            m = re.fullmatch(r's_008um_(\d+)_(\d+)-\d+', r['obs_id'])
            require(m, 'Invalid HD index')
            ij.append((int(m.group(2)), int(m.group(1))))
        require(len(set(ij)) == len(ij), 'Overlapping HD indices')
        return 'bin8', (np.asarray(ij, dtype=np.float64) + .5) * 8
    if p == 'Stereo-seq':
        require('1 step = 0.5 µm' in u, 'Unverified Stereo-seq units')
        factor = .5
    else:
        require(p in ('Xenium','10x Xenium') and u in ('micron','µm','Xenium centroid coordinates (micrometers)'),
                'Unverified coordinates')
        factor = 1.
    return ('step' if factor == .5 else 'micron'), coordinates(observations) * factor


def aggregate(counts, xy, side=SIDE):
    """Assign each observed center to one half-open square, anchored at (0,0)."""
    require(np.isfinite(xy).all() and xy.shape == (counts.shape[0],2) and side > 0, 'Grid shape')
    positions = np.floor(xy / side).astype(np.int64)
    bins, membership, members = np.unique(positions,axis=0,return_inverse=True,return_counts=True)
    membership = membership.ravel()
    mask = sparse.csr_matrix((np.ones(len(xy),dtype=np.int64),(membership,np.arange(len(xy)))),
                             shape=(len(bins),len(xy)))
    grouped = (mask @ counts).tocsr()
    grouped.eliminate_zeros()
    require(members.sum() == len(xy) and np.all(mask.sum(axis=0) == 1), 'Membership')
    require(np.array_equal(np.asarray(grouped.sum(axis=0)), np.asarray(counts.sum(axis=0))), 'Count conservation')
    # Independent set unions ignore transcript multiplicity and marginal counts.
    axis = counts.tocsr()
    for i in np.unique(np.linspace(0,len(bins)-1,min(len(bins),8),dtype=int)):
        subset = np.flatnonzero(membership == i)
        genes = set()
        for j in subset:
            genes.update(axis.indices[axis.indptr[j]:axis.indptr[j+1]])
        require(genes == set(grouped.indices[grouped.indptr[i]:grouped.indptr[i+1]]), 'Gene union')
    return grouped, bins, members


def metrics(matrix):
    genes = np.asarray(matrix.getnnz(axis=1)).ravel()
    total = np.asarray(matrix.sum(axis=1)).ravel()
    return summarize(np.column_stack((genes,total)))


def summarize(values):
    q1, q50, q99 = np.percentile(values,[1,50,99],axis=0)
    flags = np.any((values < q1) | (values > q99),axis=1)
    return dict(n=len(values), genes=float(q50[0]), counts=float(q50[1]),
                gene_limits=[float(q1[0]),float(q99[0])], count_limits=[float(q1[1]),float(q99[1])],
                flagged=int(flags.sum())), values, flags


@lru_cache(maxsize=2)
def atlas(root, species):
    path = root / BASE / 'reference' / (species + '.npz')
    require(digest(path)==REF[species], 'Reference digest')
    with np.load(path,allow_pickle=False) as data:
        ref = {k: data[k] for k in ('profiles','labels','study','symbols','genes')}
    require(len(ref['study']) == len(ref['labels']) == len(ref['profiles']) and
            len(ref['symbols']) == len(ref['genes']) == ref['profiles'].shape[1] and
            np.allclose(ref['profiles'].sum(axis=1),1), 'Reference axes')
    return ref


def panel_audit(ref, study, names, matrix, audit=None):
    # Test scSAID reference discrimination before interpreting any panel.
    # This is a diagnostic, not a biological validation of individual labels.
    query = {name.upper():i for i,name in enumerate(names)}
    shared = {}
    for i,name in enumerate(ref['symbols']):
        symbol = str(name).strip().upper()
        if symbol not in query or symbol.startswith(('MT-','MT.','RPL','RPS','HBA','HBB','MALAT1','XIST')):
            continue
        shared[symbol] = i if symbol not in shared else None
    keys = sorted(k for k,v in shared.items() if v is not None)
    response = dict(shared=len(keys),reference='scSAID',held_out=study)
    groups = {}
    for label in sorted(set(ref['labels'])):
        idx = np.flatnonzero((ref['labels']==label)&(ref['study']!=study))
        if len(idx) >= 2:
            groups[str(label)] = sorted(idx,key=lambda j:ref['study'][j])
    if len(keys)<20 or len(groups)<3:
        return dict(response,screen='coverage')
    idx = [shared[k] for k in keys]
    train = np.array([ref['profiles'][r[:-1]].mean(axis=0)[idx] for r in groups.values()])
    test = np.array([ref['profiles'][r[-1],idx] for r in groups.values()])
    markers = set()
    for j,g in enumerate(train):
        other = np.delete(train,j,axis=0).mean(axis=0)
        fc = np.log2((g+1e-7)/(other+1e-7))
        pick = np.flatnonzero((fc>.6)&(g>2e-5))
        if len(pick)<2:
            return dict(response,screen='markers',shortage=list(groups)[j])
        markers.update(pick[np.argsort(-(fc[pick]*np.sqrt(g[pick])),kind='stable')[:40]])
    markers = sorted(markers)
    if len(markers)<15:
        return dict(response,screen='markers')
    def norm(x):
        return x / np.maximum(x.sum(axis=1,keepdims=True),1e-14)
    signature = norm(train[:,markers].astype(float)).T
    if np.linalg.cond(signature)>75:
        return dict(response,screen='collinear')
    holdout = norm(test[:,markers].astype(float))
    matched = norm(np.array([nnls(signature,y)[0] for y in holdout]))
    purity = float(np.mean(matched.argmax(axis=1)==np.arange(len(groups))))
    # Count detected markers on each native observation.
    cols = [query[keys[i]] for i in markers]
    signals = matrix[:,cols].tocsr()
    detected = np.diff(signals.indptr)
    if audit and purity>=.5:
        response.update(audit(signals, signature, list(groups), holdout))
    return dict(response,screen='panel' if purity>=.5 else 'holdout',markers=len(markers),
                pure_lineages=int(round(purity *len(groups))),lineages=len(groups),
                three_markers=int(np.sum(detected>=3)),eight_markers=int(np.sum(detected>=8)))


def save_native(out, key, ids, values, flags):
    with gzip.open(out/(key+'.tsv.gz'),'wt') as stream:
        writer = csv.writer(stream,delimiter='\t',lineterminator='\n')
        writer.writerow(['obs_id','targets','signal','tail_flag'])
        writer.writerows((name,v[0],v[1],int(f)) for name,v,f in zip(ids,values,flags))


def process(root,meta,feature,manifest,axis,out,sources=None):
    dataset, key = meta['dataset_id'], meta['dataset_key']
    result = dict(dataset=dataset,platform=meta['platform'],qc=meta['inventory_QC'],expression=axis['expression'])
    matrix_file = root/'st_persistence_20261203_01/project'/feature['path_from_project']
    folder = matrix_file.parent
    require(digest(matrix_file)==feature['sha256'], 'Expression digest')
    if axis['expression'] is None:
        from physical_geomx import measurements
        require(meta['unit']=='ROI/AOI' and meta['platform'].startswith('GeoMx'), 'Missing expression axis')
        scale, evidence, ids, values = measurements(root,meta,matrix_file,axis)
        result.update(scale=scale,screen='area',**evidence)
        result['native'], _, flags = summarize(values)
        save_native(out,key,ids,values,flags)
        return result
    result['sha256'] = feature['sha256']
    study = meta['study']
    if study=='GSE289263':
        feature_file = folder/'features.tsv'
    elif study=='GSE314158':
        feature_file = folder/'targets.tsv.gz'
    else:
        feature_file = folder/'features.tsv.gz'
    points = folder/'observations.tsv.gz'
    if study not in ('GSE289263','GSE314158'):
        for path in (points,feature_file):
            require(digest(path)==manifest[dataset,path.name],'Inputs differ from the certified release')
    rows = read(points)
    genes = read(feature_file)
    counts = sparse.load_npz(matrix_file)
    counts.eliminate_zeros()
    ids = [r.get('obs_id',r.get('cell_id')) for r in rows]
    require(len(rows)==len(set(ids))==axis['expression'] and all(ids), 'Observation axis')
    require(counts.shape==(len(rows),len(genes)) and counts.has_canonical_format, 'Feature axis')
    require(np.all(np.isfinite(counts.data)) and np.all(counts.data>=0) and np.all(counts.data==np.rint(counts.data)), 'Not counts')
    totals = np.asarray(counts.sum(axis=1)).ravel()
    lib = 'matrix_host_transcripts' if study=='GSE289263' else 'target_umi' if study=='GSE314158' else 'raw_library_size'
    require(np.array_equal(totals,np.array([float(r[lib]) for r in rows])), 'Count axis')
    selected = [i for i,r in enumerate(genes) if r.get('usable_symbol_and_panel','1')=='1']
    names = [genes[i].get('symbol',genes[i].get('gene')) for i in selected]
    require(all(names) and len(set(names))==len(selected),'Gene symbols')
    matrix = counts[:,selected].astype(np.int64)
    result['features'] = len(names)
    audit = None
    if sources:
        from functools import partial
        from transfer import transfer
        audit = partial(transfer,root,meta,ids,out,*sources,digest)
    result.update(panel_audit(atlas(root,meta['species']),study,names,matrix,audit))
    scale,xy = geometry(meta,rows,root)
    result['scale'] = scale
    result['native'],values,flags = metrics(matrix)
    if xy is None:
        require(scale=='spot' and meta['unit']=='spot', 'Invalid spot')
        save_native(out,key,ids,values,flags)
    else:
        grouped,bins,members = aggregate(matrix,xy)
        result['grid'],values,flags = metrics(grouped)
        result['grid']['multi'] = int(np.sum(members>1))
        with gzip.open(out/(key+'.tsv.gz'),'wt') as f:
            writer = csv.writer(f,delimiter='\t',lineterminator='\n')
            writer.writerow(['ix','iy','observations','genes','counts','tail_flag'])
            writer.writerows(np.column_stack((bins,members,values,flags)))
    return result


def main():
    p = argparse.ArgumentParser()
    p.add_argument('root',type=Path)
    p.add_argument('scope',type=Path)
    p.add_argument('out',type=Path)
    p.add_argument('--part',type=int,default=1)
    p.add_argument('--parts',type=int,default=1)
    p.add_argument('--dataset')
    p.add_argument('--transfer',action='store_true')
    a = p.parse_args()
    scope = json.loads(a.scope.read_text())
    meta = {r['dataset_id']:r for r in read(a.root/REVIEW/'index/dataset_metadata.tsv')}
    feat = {r['dataset_id']:r for r in read(a.root/REVIEW/'index/feature_index.tsv') if r['feature']=='Spatial Expression'}
    manifest = {(r['dataset_id'],r['asset']):r['sha256'] for r in read(a.root/BASE/'functional/functional_manifest.tsv')}
    require(len(meta)==406 and meta.keys()==scope.keys()==feat.keys(), 'Roster')
    sources = None
    if a.transfer:
        annotations = {r['dataset_id']:r for r in read(a.root/REVIEW/'index/feature_index.tsv') if r['feature']=='Cell-type Mapping'}
        selected = {r['dataset_id']:r for r in read(a.root/'st_composition_20261218_01/selection/index.tsv')}
        sources = annotations,selected
    a.out.mkdir(parents=True,exist_ok=True)
    errors = 0
    for name in sorted(meta)[a.part-1::a.parts]:
        if a.dataset and name!=a.dataset:
            continue
        key = meta[name]['dataset_key']
        try:
            obj = process(a.root,meta[name],feat[name],manifest,scope[name],a.out,sources)
            (a.out/(key+'.json')).write_text(json.dumps(obj,ensure_ascii=False,allow_nan=False)+'\n')
            print(name,obj['scale'],obj['screen'],flush=True)
        except Exception:
            traceback.print_exc()
            print(name,'FAILED',flush=True)
            errors += 1
    if errors:
        raise SystemExit(f'Failed datasets: {errors}')


if __name__=='__main__':
    main()
