"""Write private map checks for the released images with revised cell filters.

Run in the ST processing root. The map subset and its source region must be
checked separately from the frozen normalization object, which may include
non-tissue cells, or predate the current recovered observation set.
"""
import argparse
import csv
import gzip
import hashlib
import json
from pathlib import Path

import h5py
import numpy as np

from export_spatial_tissue import CATALOG, checksum, verify, rows

INDEX = Path('st_scientific_review_20261202_01/index/dataset_metadata.tsv')
PUBLIC = Path('st_composition_20261218_01/production_20261218_075340/public-full.jsonl')


def axis(row, meta, receipt):
    name = meta['dataset_id']
    path = Path(meta['current_coordinate_file'])
    verify(path.name == 'region_points.tsv.gz' and path.parent.name == meta['dataset_key'] and
           name == ':'.join([row['species'],row['study'],row['sample']]), 'coordinate identity')
    with gzip.open(path,'rt') as f:
        points = list(csv.DictReader(f,delimiter='\t'))
    ids = [p['obs_id'] for p in points]
    xy = np.array([[p['x'],p['y']] for p in points],dtype='float64')
    verify(receipt['ok'] and len(ids)==len(set(ids))==receipt['map'] and np.isfinite(xy).all() and
           hashlib.sha256('\n'.join(ids).encode()).hexdigest()==receipt['map_sequence_sha256'], 'public membership')
    result = dict(dataset=name,ids=ids,x=xy[:,0].tolist(),y=xy[:,1].tolist(),
                  coordinates=checksum(path),key=meta['dataset_key'])
    if row['study']=='GSE289263':
        review = json.loads((path.parent/'axis.json').read_text())
        verify(review['dataset_id']==name and review['axis_version']=='GEO_host_Q20_internal_v1'
               and review['internal_cells']==len(ids), 'recovered set')
        result['coordinate_basis'] = 'Released transcript centroids'
    else:
        verify(checksum(row['object'])==row['sha256'], 'source object')
        with h5py.File(row['object']) as f:
            obs = f['obs']
            original = obs[obs.attrs['_index']].asstr()[:]
            lookup = {v:i for i,v in enumerate(original)}
            verify(len(lookup)==len(original), 'duplicate IDs')
            take = [lookup[k] for k in ids]
            centers = np.column_stack([obs[k][:] for k in ('center_x','center_y')])
            verify(np.array_equal(f['obsm/spatial'][:],centers) and
                   np.abs(centers[take]-xy).max()<=.01, 'released centers')
            sm = obs['sample_id']
            sample_ids = sm.asstr()[:] if isinstance(sm,h5py.Dataset) else sm['categories'].asstr()[:][sm['codes'][:]]
            result['region'], = set(sample_ids[take].tolist())
    return result


def main(out):
    out.mkdir(exist_ok=True)
    current = {r['dataset_id']:r for r in rows(INDEX)}
    receipts = {r['dataset']:r for r in map(json.loads,PUBLIC.read_text().splitlines()) if 'dataset' in r}
    matched = []
    for file in sorted(CATALOG.glob('*_manifest.tsv')):
        for row in rows(file):
            if row['study'] not in ('S-BIAD2376','GSE289263'):
                continue
            name = ':'.join([row['species'],row['study'],row['sample']])
            try:
                src = axis(row,current[name],receipts[name])
                with gzip.open(out/(src['key']+'.json.gz'),'wt',compresslevel=2) as f:
                    json.dump(src,f,separators=(',',':'),allow_nan=False)
                if 'region' in src:
                    matched.append([row['sample'],[src['region']]])
            except Exception as exc:
                print('excluded',name,str(exc),flush=True)
    with (out/'regions.jsonl').open('w') as dest:
        for record in sorted(matched):
            print(json.dumps(record),file=dest)
    print('Checked regions',len(matched))


if __name__=='__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('out',type=Path)
    main(parser.parse_args().out)
