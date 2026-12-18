"""Calibrate a separate, categorical scSAID signal map on the processing host.

Only summary diagnostics and qualified public-axis codes may be exported.
Original cell assignments, fitted weights and 32 µm composition grids remain
unchanged. Never carry over provisional classifications from earlier runs.
"""
import argparse
import base64
from collections import Counter
import csv
from functools import lru_cache
import gzip
from hashlib import sha256
import json
import math
from pathlib import Path
import traceback

import numpy as np
from scipy import sparse

from annotation import crosswalk, L1
from physical_qc import atlas, REVIEW, digest, read, require
from reference_challenge import HOLDOUT
from transfer import read_calls, source_labels

COMPOSITION = 'st_composition_20261218_01'
PROJECT = 'st_persistence_20261203_01/project'
CODE = {name:i+1 for i,name in enumerate(L1)}
# The Stereo-seq influence check identified Gm42418 as a single-gene
# confounder. Exclude it for every species/platform before marker selection.
EXCLUDED = ('MT-','MT.','RPL','RPS','HBA','HBB','MALAT1','XIST','GM42418')


def lower(correct, n):
    """Lower end of the two-sided 95% Wilson score interval."""
    if not n:
        return 0.
    z, p = 1.96, correct/n
    return (p + z*z/(2*n) - z*math.sqrt((p*(1-p)+z*z/(4*n))/n))/(1+z*z/n)


def symbols(names):
    keys = {}
    for i, raw in enumerate(names):
        name = str(raw).strip().upper()
        if name and not name.startswith(EXCLUDED):
            keys[name] = i if name not in keys else None
    return {k:i for k,i in keys.items() if i is not None}


def signatures(ref, study, species, names):
    """Select markers before looking at target expression or challenge cells."""
    forbidden = set(HOLDOUT[species])|{study}
    usable = ~np.isin(ref['study'],list(forbidden))
    reference, target = symbols(ref['symbols']), symbols(names)
    genes = sorted(reference.keys() & target.keys())
    cols = [reference[g] for g in genes]
    training, labels = [], []
    for name in L1:
        points = ref['profiles'][usable & (ref['labels']==name)]
        if len(points)>=3:
            labels.append(name)
            training.append(points[:,cols].astype(float))
    if len(labels)<3 or len(genes)<20:
        return [],[],[],[],[]
    typical = np.stack([np.median(y,axis=0) for y in training])
    fit, test, classes = [], [], []
    for i,name in enumerate(labels):
        # The median represents a typical study rather than a deeply sampled donor.
        other = np.delete(typical,i,axis=0)
        top = other.max(axis=0)
        fc = np.log2((typical[i]+1e-6)/(top+1e-6))
        diversity = np.log2((typical[i]+1e-6)/(other.mean(axis=0)+1e-6))
        hits = np.flatnonzero((fc>=.7)&(diversity>=1.5)&(typical[i]>=2e-5))
        ranks = np.argsort(-(np.minimum(fc[hits],5)*np.sqrt(typical[i,hits])),kind='stable')
        selected = hits[ranks[:27]]
        # Reserve every third marker, including a high-ranked one. None of
        # these held-out genes enters scores or the individual label decision.
        if len(selected)<4:
            continue
        discovery = [genes[j] for z,j in enumerate(selected) if z%3!=2]
        withheld = [genes[j] for z,j in enumerate(selected) if z%3==2]
        fit.append(discovery)
        test.append(withheld)
        classes.append(name)
    return classes,fit,test,reference,target


def classify(matrix, groups):
    """Dominant signal needs two distinct markers and a leave-top-marker lead."""
    n = matrix.shape[0]
    scores, n_hits, minus_best = [], [], []
    for group in groups:
        data = matrix[:,group].toarray()
        # Saturating response limits single transcript/gene leverage. Normalise
        # by panel size to avoid favouring classes with many available markers.
        x = np.sqrt(np.minimum(data,4.))
        cap = math.sqrt(len(group))
        total = x.sum(axis=1)
        scores.append(total/cap)
        minus_best.append((total-x.max(axis=1))/cap)
        n_hits.append((data>=.5).sum(axis=1))
    score = np.column_stack(scores)
    hits = np.column_stack(n_hits)
    lead = score.argmax(axis=1)
    best = score[np.arange(n),lead]
    next_best = np.partition(score,-2,axis=1)[:,-2]
    called = (hits[np.arange(n),lead]>=2) & (best>=1.8*next_best)
    called &= np.column_stack(minus_best)[np.arange(n),lead] > next_best
    return np.where(called,lead,-1)


def calibration(actual, classes, fit, names, studies):
    """Independent held-out study cell labels on the exact target panel."""
    calls = classify(actual,fit)
    result = {}
    for i, name in enumerate(classes):
        correct = (calls==i)&(names==name)
        hits, total = int(correct.sum()),int((calls==i).sum())
        spread = len(set(studies[correct]))
        result[name] = dict(correct=hits, n=total, studies=spread,
                            calibrated=total>=30 and lower(hits,total)>=.8 and spread>=2)
    return result


def spatial_support(candidate, withheld, depth):
    """Compare held-out marker signal against depth-matched other observations.

    Detection-only enrichment saturates on high-depth Visium arrays. Log CP10K
    captures quantitative contrast without giving excessive leverage to a few
    counts. The standardized difference is a screen, not a p-value. Nearby
    spatial units cannot be counted as independent biological replicates.
    """
    observed, expected, variance, events, positive_genes = 0.,0.,0.,0,0
    quantiles = np.unique(np.percentile(depth,np.arange(10,100,10)))
    groups = np.searchsorted(quantiles,depth)
    matched = []
    for k in range(len(quantiles)+1):
        mask = groups==k
        n, m = int((mask&candidate).sum()),int(mask.sum())
        if min(n,m-n)>=3:
            matched.append((mask,n,m))
    for j in range(withheld.shape[1]):
        counts = np.asarray(withheld[:,j].toarray()).ravel()
        signal = np.log1p(1e4*counts/np.maximum(depth,1.))
        measured, mean, var = 0.,0.,0.
        for mask,n,m in matched:
            # Weight strata by harmonic sample size. Under random labelling
            # within a stratum, the finite-population variance is known.
            inside = signal[mask&candidate]
            outside = signal[mask&~candidate]
            weight = n*(m-n)/m
            measured += float(inside.mean())*weight
            mean += float(outside.mean())*weight
            var += float(signal[mask].var(ddof=1))*weight
            events += int(np.count_nonzero(inside))
        if measured>0 and measured>=1.25*mean:
            positive_genes += 1
        observed += measured
        expected += mean
        variance += var
    # Bound the variance of the sum even for correlated marker genes.
    index = (observed-expected)/math.sqrt(max(variance*withheld.shape[1],1e-9))
    ratio = observed/max(expected,1e-9)
    return dict(hits=events,markers=positive_genes,ratio=round(ratio,4),score=round(index,4),
                supported=events>=10 and positive_genes>=min(2,withheld.shape[1]) and ratio>=1.3 and index>=4.5)


def validate(lineage, active, support, corroboration):
    if not support['calibrated']:
        return 'challenge'
    if int(active.sum())<20:
        return 'few'
    if not support['supported']:
        return 'markers'
    if corroboration:
        agree, total = corroboration
        if total<20 or lower(agree,total)<.75:
            return 'discordance'
    return 'accepted'


@lru_cache(maxsize=2)
def validation(path, species):
    with np.load(path/(species+'.npz'),allow_pickle=False) as f:
        require(set(f['study'])==set(HOLDOUT[species]), 'Wrong validation split')
        matrix = sparse.csc_matrix(sparse.csr_matrix(
            (f['data'],f['indices'],f['indptr']),shape=tuple(f['shape'])))
        return matrix, f['label'], f['study'], f['symbols']


def positions(root, meta, ids, receipt):
    path = root/PROJECT/meta['current_coordinate_file'].split('/project/',1)[1]
    with gzip.open(path,'rt') as f:
        public_ids = [r['obs_id'] for r in csv.DictReader(f,delimiter='\t')]
    def check(values):
        return sha256('\n'.join(values).encode()).hexdigest()==receipt['map_sequence_sha256']
    # Accept a row order only after exact verification against the live map.
    for sequence in (public_ids, ids, sorted(public_ids), sorted(ids)):
        if len(sequence)==receipt['map'] and check(sequence):
            order = {name:i for i,name in enumerate(sequence)}
            require(len(order)==len(sequence) and set(ids)<=order.keys(), 'Map membership')
            return np.fromiter((order[i] for i in ids),np.int64)
    raise ValueError('Map order differs from public receipt')


def original(root, meta, annotations, selected, ids):
    dataset, study = meta['dataset_id'],meta['study']
    if dataset in selected:
        choice = selected[dataset]
        path = root/COMPOSITION/'selection'/choice['path']
        require(digest(path)==choice['sha256'],'Composition checksum')
        values = read_calls(path,'label')
    elif study in ('GSE295061','GSE320484'):
        path = root/COMPOSITION/'cells/data'/meta['dataset_key']/'scsaid_labels.tsv.gz'
        values = read_calls(path,'scsaid_level_1')
    elif annotations[dataset]['method'].startswith('broad scSAID'):
        row = annotations[dataset]
        path = root/PROJECT/row['path_from_project']
        require(digest(path)==row['sha256'],'Label checksum')
        values = read_calls(path,'broad_reference_label')
    else:
        values = source_labels(root,meta,annotations,selected,digest)
    # Archived Xenium and manual Stereo-seq ROI exports omit unassigned rows.
    # Keep these blank only for known subsets. Verify public frequencies.
    require(values and (study in ('GSE301280','GSE312932','GSE308952') or set(ids)<=values.keys()),
            'Missing current source join')
    raw = [values.get(i,'') for i in ids]
    missing = {'','NA','NaN','nan','Unassigned','Unknown','unresolved','Unresolved'}
    labels, lineage = crosswalk(root/'scsaid_annotation_20261117/taxonomy.tsv',[(study,set(raw)-missing)])
    return np.array([CODE.get(lineage.get(labels.get(study,{}).get(s)),0) for s in raw],dtype=np.uint8),Counter(raw)


def inputs(root, feature, meta, receipt):
    study = meta['study']
    path = root/PROJECT/feature['path_from_project']
    require(feature['sha256']==digest(path),'Matrix changed')
    points = path.parent/'observations.tsv.gz'
    symbols_path = path.parent/{'GSE289263':'features.tsv','GSE314158':'targets.tsv.gz'}.get(study,'features.tsv.gz')
    ids = [r.get('obs_id',r.get('cell_id')) for r in read(points)]
    genes = read(symbols_path)
    matrix = sparse.load_npz(path)
    matrix.eliminate_zeros()
    require(matrix.shape==(len(ids),len(genes)) and len(set(ids))==len(ids)==receipt['expression'],'Expression axis')
    require(np.isfinite(matrix.data).all() and matrix.data.min()>=0,'Raw counts')
    selected = [i for i,r in enumerate(genes) if r.get('usable_symbol_and_panel','1')=='1']
    names = [genes[i].get('symbol',genes[i].get('gene')) for i in selected]
    return matrix.tocsc()[:,selected], names, ids, [feature['sha256'],digest(points),digest(symbols_path)]


def process(root, meta, features, annotations, selected, receipt, challenge):
    name, study, species = meta['dataset_id'],meta['study'],meta['species']
    result = dict(dataset=name,units=receipt['map'],expression=receipt['expression'])
    require(receipt['ok'] and receipt['dataset']==name,'Release verification')
    if not receipt['expression']:
        require(meta['unit']=='ROI/AOI','Unexpected area')
        return dict(result,status='area')
    matrix, genes, ids, hashes = inputs(root,features[name],meta,receipt)
    result['hashes'] = hashes
    ref = atlas(root,species)
    cells, gold, studies, symbols = validation(challenge,species)
    require(np.array_equal(ref['symbols'],symbols) and study not in studies,'Reference challenge leakage')
    classes, fit, check, reference, target = signatures(ref,study,species,genes)
    result['usable_classes'] = classes
    if len(classes)<3:
        return dict(result,status='panel')
    columns = lambda groups, mapping: [[mapping[g] for g in group] for group in groups]
    support = calibration(cells,classes,columns(fit,reference),gold,studies)
    result['challenge'] = support
    if not any(r['calibrated'] for r in support.values()):
        return dict(result,status='challenge')
    if meta['platform']=='Visium HD' or selected.get(name,{}).get('scale')=='connected_visium_pool':
        # Preserve registration of pooled composition axes.
        return dict(result,status='pooled')
    axis = positions(root,meta,ids,receipt)
    raw, frequencies = original(root,meta,annotations,selected,ids)
    result['source'] = frequencies
    groups = columns(fit,target)
    holdout = columns(check,target)
    labels = classify(matrix,groups)
    depth = matrix.sum(axis=1).A1
    codes = np.zeros(receipt['map'],dtype=np.uint8)
    total = int((raw>0).sum())
    report = {}
    for i, cls in enumerate(classes):
        active = labels==i
        hit = int(active.sum())
        support_i = dict(support[cls],candidates=hit,fit=len(groups[i]),withheld=len(holdout[i]))
        if hit>=20 and support_i['calibrated']:
            support_i.update(spatial_support(active,matrix[:,holdout[i]],depth))
        agree = int((active&(raw==CODE[cls])).sum())
        compared = int((active&(raw>0)).sum())
        corroboration = (agree,compared) if total>0 else None
        reason = validate(cls, active, support_i, corroboration)
        report[cls] = dict(support_i,matched=agree,compared=compared,reason=reason)
        if reason=='accepted':
            # With annotations, never treat an unassigned or conflicting source
            # label as independently confirmed. Blank sources remain blank.
            keep = active & (raw==CODE[cls]) if total else active
            codes[axis[keep]] = CODE[cls]
    result['lineages'] = report
    if codes.any():
        # Two cells per byte, low nibble first, 0 for no call. Never output
        # provisional leaders, reference cells or raw observation identifiers.
        packed = np.pad(codes,(0,len(codes)%2))
        payload = (packed[::2] | (packed[1::2]<<4)).tobytes()
        result.update(status='concordant' if total else 'signature', counts=Counter(int(x) for x in codes),
                      packed=base64.b64encode(payload).decode('ascii'))
    else:
        priority = ['challenge','few','markers','discordance']
        result['status'] = max((r['reason'] for r in report.values()),key=priority.index)
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('root',type=Path)
    parser.add_argument('challenge',type=Path)
    parser.add_argument('output',type=Path)
    parser.add_argument('--part',type=int,default=1)
    parser.add_argument('--parts',type=int,default=1)
    parser.add_argument('--study')
    opts = parser.parse_args()
    index = opts.root / REVIEW / 'index'
    meta = {r['dataset_id']:r for r in read(index/'dataset_metadata.tsv')}
    source = read(index/'feature_index.tsv')
    features = {r['dataset_id']:r for r in source if r['feature']=='Spatial Expression'}
    annotations = {r['dataset_id']:r for r in source if r['feature']=='Cell-type Mapping'}
    selected = {r['dataset_id']:r for r in read(opts.root/COMPOSITION/'selection/index.tsv')}
    with (opts.root/COMPOSITION/'production_20261218_075340/public-full.jsonl').open() as f:
        receipts = {r['dataset']:r for r in map(json.loads,f) if 'dataset' in r}
    require(len(meta)==406 and meta.keys()==receipts.keys()==features.keys()==annotations.keys(),'Dataset coverage')
    opts.output.mkdir(parents=True,exist_ok=True)
    failed = 0
    for name in sorted(meta)[opts.part-1::opts.parts]:
        row = meta[name]
        if opts.study and opts.study!=row['study']:
            continue
        try:
            result = process(opts.root,row,features,annotations,selected,receipts[name],opts.challenge)
            (opts.output/(row['dataset_key']+'.json')).write_text(json.dumps(result,allow_nan=False)+'\n')
            print(name,result['status'],flush=True)
        except Exception:
            failed += 1
            print(name,'FAILED',flush=True)
            traceback.print_exc()
    require(not failed, f'Failed datasets {failed}')


if __name__=='__main__':
    main()
