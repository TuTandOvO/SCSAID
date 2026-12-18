"""Select whole-study holdouts from the fixed scSAID atlas, on mgt02 only.

No cell identifiers leave the atlas. This local challenge matrix must NEVER
be deployed. Keep the same inclusion rules and gene axis as build_reference.py
of st_analysis_compute_20261201_01, with study-separated validation.
"""
import argparse
from collections import Counter
import csv
import json
from pathlib import Path

import numpy as np

from annotation import TAXONOMY
from physical_qc import BASE, atlas, digest, require

HOLDOUT = {
    'human': ('GSE132802','GSE151177','GSE212447','GSE237754','GSE248121','HRA000166'),
    'mouse': ('CRA004660','CRA006512','GSE122043','GSE261227','GSE261766','GSE269455','GSE272509')
}


def build(root, target, species):
    import h5py
    from anndata.io import sparse_dataset
    from scipy import sparse
    frozen = atlas(root,species)
    recipe = json.loads((root/BASE/'reference'/(species+'.json')).read_text())
    terms = root/'scsaid_annotation_20261117/taxonomy.tsv'
    require(digest(terms)==TAXONOMY, 'Vocabulary changed')
    with terms.open() as f:
        levels = {r['legacy_label']:r['level_1'] for r in csv.DictReader(f,delimiter='\t')}

    def column(field):
        if isinstance(field,h5py.Group):
            return np.append(field['categories'].asstr()[:],'')[field['codes'][:]]
        return field.asstr()[:] if field.dtype.kind in 'OSU' else field[:]

    with h5py.File(recipe['source'],'r') as handle:
        obs, var = handle['obs'], handle['var']
        values = sparse_dataset(handle['X'])
        require(recipe['matrix']==handle['uns/X_representation'][()].decode(), 'Reference scale')
        require(np.array_equal(column(var[var.attrs['_index']]),frozen['genes']), 'Feature IDs')
        require(np.array_equal(column(var['gene_symbol']),frozen['symbols']), 'Gene symbols')
        keep = np.ones(values.shape[0],bool)
        for key, state in (('atlas_qc_keep',True),('in_atlas_scope',True),
                           ('prior_identity_hold',False),('severe_immune_anchor_loss',False)):
            keep &= column(obs[key]).astype(bool)==state
        studies = column(obs['GSE'])
        fine, gross = column(obs['Fine_Map']), column(obs['Gross_Map'])
        keep &= np.isin(studies,HOLDOUT[species])
        labels = np.array([levels.get(f) or levels.get(g) or '' for f,g in zip(fine,gross)])
        picked = np.zeros(len(labels),bool)
        rng = np.random.default_rng(61219)
        for study, label in zip(frozen['study'],frozen['labels']):
            if study not in HOLDOUT[species]:
                continue
            which = np.flatnonzero(keep & (studies==study)&(labels==label))
            require(len(which)>=30,'Reference stratum')
            picked[rng.choice(which,min(len(which),180),replace=False)] = True
        chunks = []
        for start in range(0,len(labels),4096):
            mask = picked[start:start+4096]
            if mask.any():
                chunks.append(values[start:start+4096][mask].tocsr())
        counts = sparse.vstack(chunks,format='csr')
        require(counts.shape==(int(picked.sum()),len(frozen['genes'])) and
                np.all(np.isfinite(counts.data)) and counts.data.min()>=0, 'Validation counts')
        require(set(studies[picked])==set(HOLDOUT[species]), 'Missing validation study')
        print(species,counts.shape,Counter(labels[picked]),flush=True)
        np.savez_compressed(target/(species+'.npz'), data=counts.data, indices=counts.indices,
                            indptr=counts.indptr,shape=counts.shape,study=studies[picked].astype(str),
                            label=labels[picked],symbols=frozen['symbols'])


if __name__=='__main__':
    p = argparse.ArgumentParser()
    p.add_argument('root',type=Path)
    p.add_argument('target',type=Path)
    opts = p.parse_args()
    opts.target.mkdir(parents=True,exist_ok=True)
    for species in HOLDOUT:
        build(opts.root, opts.target, species)
