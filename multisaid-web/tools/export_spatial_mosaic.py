"""Bind BioImage Archive thumbnails to exact released MERFISH axes.

Inputs are the private results of export_spatial_image_axes.py and
sample_spatial_mosaic.py. This does not confer public admission. Run
build_spatial_tissue.py against independently obtained public map responses.
"""
import argparse
import gzip
import hashlib
import json
import re
from pathlib import Path

import numpy as np
from PIL import Image


def require(condition, message):
    if not condition:
        raise ValueError(message)


def export(axis, folder, out):
    region = axis['region']
    ds = axis['dataset']
    key = axis['key']
    require(ds.startswith('human:S-BIAD2376:') and
            key == hashlib.sha256(ds.encode()).hexdigest()[:20], 'region identity')
    ref = json.loads((folder/'reference.json').read_text())
    path = ref['source']
    require(ref['sample']==region==folder.name and
            re.fullmatch(r'nsatlas/merfish/[\w-]+/region_\d+/images/mosaic_DAPI_z\d+\.tif',path)
            and '_'.join(path.split('/')[2:4])==region, 'wrong mosaic')
    matrix = np.array(ref['matrix'])
    require(matrix.shape==(3,3) and np.isfinite(matrix).all() and
            np.array_equal(matrix[2],[0,0,1]) and matrix[0,1]==matrix[1,0]==0
            and all(9 < val < 10 for val in matrix.diagonal()[:2]), 'unknown calibration')
    w,h,step = [ref[name] for name in ('width','height','step')]
    require(step>0 and w*h*2+ref['offset']==ref['size'], 'inconsistent mosaic')
    rows = list(range(step//2,h,step))
    raster = np.load(folder/'mosaic.npy',allow_pickle=False)
    require(raster.shape==(len(rows),len(range(0,w,step))) and np.isfinite(raster).all() and
            raster.min()>=0 and raster.max()<=65535, 'incomplete thumbnail')
    for i in range(0,len(rows),80):
        block = np.load(folder/(str(i)+'.npy'),allow_pickle=False)
        require(np.array_equal(block,raster[i:i+80]),'changed source strip')
    # Rendered point centers have subpixel precision. The origin is measured
    # in the source image's pixel frame, not relative to a cell bounding box.
    centers = np.column_stack([axis['x'],axis['y']])
    pos = centers*matrix.diagonal()[:2]+matrix[:2,2]
    require(np.all(pos>=0) and np.all(pos<(w,h)), 'outside archive')
    x,y = np.floor(pos/step).astype(int).T
    require(np.all(x<raster.shape[1]) and np.all(y<raster.shape[0]),'outside sampled scan lines')
    # Check independent nuclear enrichment against four translated controls.
    # Reject a weak or reversed image rather than adjusting its registration.
    signal = float(np.mean(raster[y,x]))
    controls = [float(np.mean(np.roll(raster,(dy,dx),axis=(0,1))[y,x]))
                for dx,dy in [(21,19),(-19,21),(-21,-19),(19,-21)]]
    require(signal > np.mean(controls) > 0, 'review nuclear alignment')
    low,high = np.percentile(raster,[.1,99.975])
    require(high > low, 'blank thumbnail')
    pixels = np.rint(255*np.clip((raster-low)/(high-low),0,1)).astype(np.uint8)
    image = Image.fromarray(pixels)
    dest = out/(key+'.webp')
    image.save(dest,'WEBP',lossless=True,method=4)
    with Image.open(dest) as check:
        require(np.array_equal(pixels,np.array(check.convert('L'))), 'changed display values')
    receipt = dict(axis, source=path, width=image.width, height=image.height, stain='DAPI',
                   method='MERFISH DAPI thumbnail', original=hashlib.sha256(raster.tobytes()).hexdigest(),
                   preview=hashlib.sha256(dest.read_bytes()).hexdigest(),
                   scale=float(matrix[0,0]/step),scaleY=float(matrix[1,1]/step),
                   offsetX=float(matrix[0,2]/step),offsetY=float(matrix[1,2]/step),
                   archive=ref,display_window=[float(low),float(high)],
                   signal=signal,control=controls)
    with gzip.open(out/(key+'.json.gz'),'wt',compresslevel=2) as f:
        json.dump(receipt,f,separators=(',',':'),allow_nan=False)
    return signal/np.mean(controls)


def main(opts):
    opts.dest.mkdir(exist_ok=True)
    regions = set()
    for p in sorted(opts.axes.glob('*.json.gz')):
        with gzip.open(p) as f:
            record = json.load(f)
        if 'region' not in record:
            continue
        region = record['region']
        require(region not in regions, 'duplicate region')
        regions.add(region)
        folder = opts.mosaics/region
        if not (folder/'mosaic.npy').exists():
            print('unavailable',record['dataset'])
            continue
        try:
            enrichment = export(record,folder,opts.dest)
            print('verified',record['dataset'],round(enrichment,3))
        except ValueError as e:
            print('excluded',record['dataset'],str(e))
    require(len(regions)==114,'missing region identities')


if __name__=='__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('axes','mosaics','dest'):
        parser.add_argument(name,type=Path)
    main(parser.parse_args())
