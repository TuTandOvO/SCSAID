"""Bind private release checks to the public map service, writing only display images and a small index.

The public/ directory holds unmodified responses from the spatial analysis endpoint
for view=overview-map and (where provided) svg-map, named DATASET-VIEW.json
with colons in dataset IDs replaced by underscores. Add one or more
--additional INPUT PUBLIC pairs for microscopy checks. Public map files can
also be gzip-compressed. --audit writes private source and geometry receipts.
"""
import argparse
import csv
import gzip
import math
import hashlib
import json
from pathlib import Path

from spatial_tissue_sources import tissue_source


def require(condition, message):
    if not condition:
        raise ValueError(message)


def coordinates(axis):
    n = len(axis['ids'])
    require(n and len(axis['x']) == len(axis['y']) == n, 'bad coordinate lengths')
    d = dict(zip(axis['ids'], zip(axis['x'], axis['y'])))
    require(len(d) == n, 'ambiguous identifiers')
    return d


def verify(src, folder, public, dest):
    ds = src['dataset']
    key = ds.replace(':', '_')
    path = public/(key+'-overview-map.json')
    if path.exists():
        native = json.loads(path.read_bytes())
    else:
        with gzip.open(str(path)+'.gz') as f:
            native = json.load(f)
    require(native['dataset'] == ds and native['public_admission'] == 'public', 'not public')
    obs = coordinates(src)
    current = coordinates(native)
    require(obs.keys() == current.keys(), 'observation IDs differ')
    error = max(abs(x-y) for k in obs for x,y in zip(obs[k],current[k]))
    require(error <= .01, f'coordinate error {error}')
    w, h, scale = src['width'], src['height'], src['scale']
    sy = src.get('scaleY',scale)
    tx,ty = src.get('offsetX',0),src.get('offsetY',0)
    require(all(math.isfinite(v) for v in (scale,sy,tx,ty)) and min(scale,sy,w,h)>0, 'invalid transform')
    axes = set()
    def check(axis):
        require(axis['axis_key'] and all(0 <= x*scale+tx < w and 0 <= y*sy+ty < h
                for x,y in coordinates(axis).values()), 'out of bounds')
        axes.add(axis['axis_key'])
    check(native)
    for layer in native['layers'].values():
        a = layer.get('axis')
        if a and a.get('unit') == native['unit']:
            check(a)
    historical = public/(key+'-svg-map.json')
    packed = Path(str(historical)+'.gz')
    if historical.exists() or packed.exists():
        if historical.exists():
            a = json.loads(historical.read_bytes())
        else:
            with gzip.open(packed) as f:
                a = json.load(f)
        # The historical ranking uses a distinct filter. Verify each
        # barcode with full-precision source coordinates before binding.
        orig = coordinates(src.get('positions', src))
        require(a['dataset']==ds and a['public_admission']=='public' and
                all(k in orig and max(abs(v-w) for v,w in zip(orig[k],xy))<=.01
                    for k,xy in coordinates(a).items()), 'historical map mismatch')
        check(a)
    record = {k:src[k] for k in ('width','height','stain','method','scale')}
    record.update({k:src[k] for k in ('scaleY','offsetX','offsetY') if k in src})
    if ds.startswith('human:S-BIAD2376:') and src['stain']=='Cell outlines':
        regions = {'D077_SKIN_NS_S11_R01':4, 'D077_SKIN_NS_S07_R02':5}
        number = regions[ds.split(':')[2]]
        acquisition = '202405111530_D077--6-12--05112024_VMSC02301'
        require(src['region']==f'{acquisition}_region_{number}' and
                src['source']==f'nsatlas/merfish/{acquisition}/region_{number}/baysor_micron_space.parquet',
                'MERFISH segmentation region mismatch')
    elif ds.startswith('human:S-BIAD2376:'):
        archive = src['archive']
        matrix = archive['matrix']
        step = archive['step']
        require(src['region']==archive['sample'] and src['source']==archive['source'] and
                (scale,sy,tx,ty)==(matrix[0][0]/step,matrix[1][1]/step,matrix[0][2]/step,matrix[1][2]/step),
                'archive transform mismatch')
        record['microns'] = round(1/scale,1)
    record['axes'] = sorted(axes)
    image = (folder/(src['key']+'.webp')).read_bytes()
    file = hashlib.sha256(image).hexdigest()
    require(file == src['preview'] and image[:4] == b'RIFF' and image[8:12] == b'WEBP', 'incorrect image')
    slide = public/(key+'-slide.json')
    if slide.exists():
        require(scale==sy and tx==ty==0,'different legacy transform')
        legacy = json.loads(slide.read_bytes())
        meta = legacy['slide']
        require((meta['image_width'],meta['image_height']) == (w,h), 'different image dimensions')
        require(all(abs(spot[k] - obs[spot['barcode']][i]*scale) <= .01
                    for spot in legacy['spots'] for i,k in enumerate(('x','y'))), 'different legacy transform')
        record.update(diameter=meta['spot_diameter'], stain='H&E')
    if 'gsm' in src:
        require(src['gsm'].startswith('GSM') and src['gsm'][3:].isdigit() and
                src['source'].startswith(src['gsm']+'_'), 'source sample mismatch')
        record['gsm'] = src['gsm']
    if 'coordinate_basis' in src:
        record['basis'] = src['coordinate_basis']
    record['file'] = file
    (dest/(file+'.webp')).write_bytes(image)
    return record


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for opt in ['input','public','dest','index']:
        parser.add_argument(opt,type=Path)
    parser.add_argument('--additional',type=Path,nargs=2,action='append',default=[])
    parser.add_argument('--audit',type=Path)
    args = parser.parse_args()
    args.dest.mkdir(parents=True,exist_ok=True)
    result = {}
    audit = []
    for folder,public in [(args.input,args.public),*args.additional]:
        for path in sorted(folder.glob('*.json.gz')):
            with gzip.open(path) as f:
                src = json.load(f)
            ds = src['dataset']
            require(ds not in result, 'duplicate record '+ds)
            record = verify(src, folder, public, args.dest)
            result[ds] = record
            citation = tissue_source(ds,record)
            audit.append(dict(dataset=ds,stain=record['stain'],method=record['method'],
                              citation=citation,source=src.get('source',''),
                              sha256=src['original'],preview=record['file'],axes=len(record['axes']),
                              observations=len(src['ids']),scale=src['scale'],width=src['width'],height=src['height'],
                              scaleY=src.get('scaleY',src['scale']),offsetX=src.get('offsetX',0),
                              offsetY=src.get('offsetY',0),region=src.get('region','')))
    if args.audit:
        with args.audit.open('w',newline='') as f:
            writer = csv.DictWriter(f,fieldnames=list(audit[0]),delimiter='\t')
            writer.writeheader()
            writer.writerows(audit)
    print('Eligible:',len(result),'Axes:',sum(len(r['axes']) for r in result.values()))
    require(result, 'no registered images')
    args.index.write_text('// Generated by tools/build_spatial_tissue.py from verified public axes.\n'
        'window.STTissueIndex = Object.freeze(' + json.dumps(result,sort_keys=True,separators=(',',':')) + ');\n')
