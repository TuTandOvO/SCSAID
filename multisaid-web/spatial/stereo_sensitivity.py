"""Private leave-one-feature-out diagnostic for the three Stereo-seq samples.

Run only alongside the matching transfer outputs. Recompute the basis, markers
and confidences after leaving out one gene. Results remain exploratory.
"""
import argparse
from collections import Counter
import json
from pathlib import Path
import numpy as np
from scipy import sparse
from physical_qc import REVIEW, digest, atlas, panel_audit, read, require
from transfer import predictions


def check(root, out, feature, meta):
    key = meta['dataset_key']
    path = root/'st_persistence_20261203_01/project'/feature['path_from_project']
    require(digest(path)==feature['sha256'], 'Expression digest')
    genes = read(path.parent/'features.tsv.gz')
    obs = read(path.parent/'observations.tsv.gz')
    rows = read(out/(key+'.predictions.tsv.gz'))
    require([r['obs_id'] for r in rows]==[r['obs_id'] for r in obs], 'Order mismatch')
    matrix = sparse.load_npz(path)
    matrix.eliminate_zeros()
    require(np.array_equal(matrix.getnnz(axis=0), [int(r['detected_observations']) for r in genes]),
            'Gene detection counts')
    indices = [i for i,r in enumerate(genes) if r['usable_symbol_and_panel']=='1']
    names = [genes[i]['symbol'] for i in indices]
    require(len(names)==len({s.upper() for s in names}), 'Symbol collision')
    matrix = matrix[:,indices].astype(np.int64)
    ref = atlas(root,meta['species'])
    target = 'Gm42418'
    j = names.index(target)
    endothelial = np.array([r['predicted']=='Endothelial' for r in rows])

    def compare(signals,basis,labels,holdout):
        column = labels.index('Endothelial')
        detection = signals[endothelial].sum(axis=0).A1
        terms = detection * basis[:,column]
        driver = terms.argmax()
        require((signals[:,driver] != matrix[:,j]).nnz == 0, 'Top driver changed')
        return dict(top_dot_share=float(terms[driver] / terms.sum()))

    def sensitivity(signals,basis,labels,holdout):
        calls = Counter()
        for row,(label,status,*_) in zip(rows,predictions(signals,basis,labels)):
            calls['n'] += 1
            if label=='Endothelial':
                calls['endothelial'] += 1
            if status!='called':
                continue
            calls['classified'] += 1
            if row['source_lineage']:
                calls['compared'] += 1
                calls['agreed'] += int(row['source_lineage']==label)
        require(calls['n']==len(rows),'Incomplete sensitivity run')
        return dict(sensitivity=calls)

    original = panel_audit(ref,meta['study'],names,matrix,compare)
    retained = [i for i in range(len(names)) if i!=j]
    skipped = panel_audit(ref,meta['study'],[names[i] for i in retained],matrix[:,retained],sensitivity)
    return dict(dataset=meta['dataset_id'], gene=target, baseline_endothelial=int(endothelial.sum()),
                top_dot_share=original['top_dot_share'], **skipped['sensitivity'])


if __name__=='__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('root',type=Path)
    parser.add_argument('out',type=Path)
    args = parser.parse_args()
    folder = args.root / REVIEW / 'index'
    feature = {row['dataset_id']:row for row in read(folder/'feature_index.tsv') if row['feature']=='Spatial Expression'}
    for meta in read(folder/'dataset_metadata.tsv'):
        if meta['platform']=='Stereo-seq':
            print(json.dumps(check(args.root,args.out,feature[meta['dataset_id']],meta)),flush=True)
