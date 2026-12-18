"""Check registered microscopy in the ST project root. Keep all receipts private.

Run beside export_spatial_tissue.py with NumPy, Pillow, h5py, tifffile,
imagecodecs. Use compute nodes with temporary space for one TIFF. The output
requires exact public axis verification by build_spatial_tissue.py.
"""
import argparse
import gzip
import hashlib
import json
import math
from pathlib import Path
import tarfile
import tempfile
import xml.etree.ElementTree as ET
import zipfile

import h5py
import numpy as np
from PIL import Image
import tifffile

from export_spatial_tissue import CATALOG, checksum, rows, verify

INVENTORY = Path('st_analysis_compute_20261201_01/dataset_inventory.tsv')


def fill(source, out):
    digest = hashlib.sha256()
    for block in iter(lambda: source.read(2**20), b''):
        digest.update(block)
        out.write(block)
    out.seek(0)
    return digest.hexdigest()


def unpack(folder, study, sample, gsm, out):
    base = Path(study)/gsm
    if study == 'GSE306130':
        path = base/f'{gsm}_{sample}.zip'
        with zipfile.ZipFile(path) as z:
            name, = [s for s in z.namelist() if s.endswith('_morphology.ome.tif') and
                     not s.startswith('__MACOSX/') and Path(s).name == sample+'_morphology.ome.tif']
            with z.open(name) as data:
                return path.name, name, fill(data, out)
    if study == 'GSE286129':
        path = base/f'{gsm}_{sample}.tar.gz'
        with tarfile.open(path, mode='r|gz') as t:
            for member in t:
                if member.isfile() and member.name == f'{sample}/outs/morphology.ome.tif':
                    with t.extractfile(member) as data:
                        return path.name, member.name, fill(data, out)
        raise ValueError('missing author output')
    if study in ('GSE295061','GSE320484','GSE333479'):
        base = folder
    suffix = {'GSE310658':'morphology_focus.ome.tif.gz',
              'GSE312932':'morphology_focus_0000.ome.tif.gz',
              'GSE333479':'regist.tif.gz'}.get(study, 'morphology.ome.tif.gz')
    path, = base.glob(f'{gsm}_*_{suffix}')
    stem = path.name[:-len(suffix)-1]
    verify(sample in (gsm,stem,stem[len(gsm)+1:]), 'ambiguous sample')
    with gzip.open(path) as data:
        return path.name, '', fill(data, out)


def xenium(tif, filename, xy):
    # Use only this file's actual image planes, never a referenced sibling.

    verify(tif.pages[0].description,'missing OME metadata')
    root = ET.fromstring(tif.pages[0].description)
    pixels = root.find('./{*}Image/{*}Pixels')
    verify(root.find('.//{*}Microscope').get('Model') == 'Xenium', 'instrument')
    pixel = float(pixels.get('PhysicalSizeX'))
    verify(math.isclose(pixel, .2125, rel_tol=1e-5) and
           math.isclose(pixel, float(pixels.get('PhysicalSizeY')), rel_tol=1e-8) and
           all(pixels.get('PhysicalSize'+dim+'Unit', '\u00b5m') == '\u00b5m' for dim in 'XY'), 'pixel size')
    h, w = [int(pixels.get('Size'+dim)) for dim in 'YX']
    z = int(pixels.get('SizeZ'))
    verify(len(tif.pages) == z and all(p.shape == (h,w) for p in tif.pages), 'image geometry')
    channel = pixels.find('{*}Channel').get('Name', '')
    verify('dapi' in channel.lower(), 'wrong channel '+channel)
    verify(int(pixels.get('SizeC')) == 1 or filename.endswith('morphology_focus_0000.ome.tif.gz'), 'channels')
    level = max(0, math.ceil(math.log2(max(h,w)/2600)))
    factor = 2**level
    # 10x pyramid levels truncate partial right/bottom blocks. Use a
    # finer source and area averaging if a center is in a truncated block.
    native = level
    while native > 0 and np.any(xy.max(0)/(pixel*2**native) >= (w//2**native,h//2**native)):
        native -= 1
    verify(native > 0 and np.all(xy.min(0)>=0) and
           np.all(xy.max(0)/(pixel*2**native) < (w//2**native,h//2**native)), 'outside native frame')
    def complete(page, level):
        expected = h//2**level,w//2**level
        return (page.shape == expected and page.dtype == 'uint16' and
                page.is_tiled and len(page.dataoffsets)==len(page.databytecounts)==
                math.ceil(page.imagelength/page.tilelength)*math.ceil(page.imagewidth/page.tilewidth)
                and all(size > 0 and 0 < start < start+size <= tif.filehandle.size
                        for start,size in zip(page.dataoffsets,page.databytecounts)))

    target = h//2**native,w//2**native
    raster = np.zeros(target,dtype=np.uint16)
    for p in tif.pages:
        page = p.pages[native-1]
        verify(complete(page,native),'incomplete pyramid')
        for tile,location,_ in page.segments(maxworkers=1):
            verify(tile is not None, 'missing tile')
            _,_,y,x,_ = location
            roi = raster[y:y+page.tilelength,x:x+page.tilewidth]
            np.maximum(roi,tile[0,:roi.shape[0],:roi.shape[1],0],out=roi)
    if native != level:
        width = 2**(level-native)
        columns = np.arange(0,target[1],width)
        denominator = np.diff(np.append(columns,target[1]))
        result = []
        for y in range(0,target[0],width):
            band = raster[y:y+width]
            values = np.add.reduceat(band.sum(axis=0),columns)/denominator/len(band)
            result.append(np.rint(values).astype('uint16'))
        raster = np.vstack(result)
    method = 'Xenium DAPI maximum projection' if z>1 else 'Xenium DAPI focus plane'
    return raster, 1/(pixel*factor), method, dict(planes=z,level=level,source_level=native,pixel=pixel,dimensions=[w,h])


def stereo(tif, filename, xy):
    # Unmodified SAW exported coordinates are already in the registered
    # image frame. The GEF offsets are chip bounds, not a second shift.
    samples = {'GSM9765778_1AEAAE6D1_ssDNA_regist.tif.gz':('1AEAAE6D1','ssDNA'),
               'GSM9765777_1ADJCF2E1_HE_regist.tif.gz':('1ADJCF2E1','H&E')}
    verify(filename in samples, 'unverified Stereo-seq slide')
    chip,stain = samples[filename]
    gsm = filename.split('_')[0]
    path = Path('mouse_expansion_20261117/source/GSE333479')/gsm
    gef = path/f'{gsm}_{chip}_Transcriptomics.adjusted.cellbin.gef'
    with h5py.File(gef) as f:
        cells = f['cellBin/cell'][:]
        verify(np.array_equal(np.column_stack((cells['x'],cells['y'])),xy), 'cell-bin alignment')
        w,h = (int(f.attrs['max'+dim][0])-int(f.attrs['offset'+dim][0])+1 for dim in 'XY')
    bright = stain=='H&E'
    expected = ((h,w,3),'uint16') if bright else ((h,w),'uint8')
    verify(len(tif.pages)==1 and (tif.pages[0].shape,tif.pages[0].dtype.name)==expected,'slide extent')
    raw = tif.pages[0].asarray(maxworkers=1,out='memmap')
    x,y = xy.astype(int).T
    verify(np.all((xy>=0)&(xy<(w,h))), 'tissue bounds')
    # Independent contrast checks, without fitting shifts to the image.
    # In H&E, hematoxylin absorbs green light. ssDNA fluorescence is bright.
    def nuclear(u,v):
        values = raw[v,u]
        return 65535-values[:,1].mean() if bright else values.mean()
    ratios = []
    for values in (x,y):
        for keep in (values<=np.median(values),values>np.median(values)):
            u,v=x[keep],y[keep]
            signal=nuclear(u,v)
            background=(nuclear(u+114,v+91)+nuclear(u-114,v-91))/2
            verify(background>0 and signal>background*(1.05 if bright else 2),
                   f'no independent alignment support {signal} {background}')
            ratios.append(float(signal/background))
    step=math.ceil(max(w,h)/2600)
    if bright:
        # Average independent R/G/B samples at native 16-bit precision. The
        # last partial blocks use the actual pixel count. No colour remapping.
        columns = np.arange(0,w,step)
        weights = np.diff(np.append(columns,w))[:,None]
        rows = []
        for y in range(0,h,step):
            band = raw[y:y+step]
            rgb = np.add.reduceat(band.sum(axis=0),columns,axis=0)/weights/len(band)
            rows.append(np.rint(rgb/257).astype('uint8'))
        plane = np.stack(rows)
    else:
        plane = np.asarray(Image.fromarray(raw).reduce(step))
    return plane, 1/step, 'Stereo-seq registered '+stain, dict(dimensions=[w,h],step=step,
        signal_to_background=ratios,cellbin=checksum(gef)), stain


def render(raster):
    if raster.ndim == 3:
        return Image.fromarray(raster), [0,65535]
    # One monotone, linear window for the entire source plane. No synthetic colour.
    low, high = np.percentile(raster, [.1,99.975])
    verify(high > low, 'empty reference')
    display = np.clip((raster.astype('float32')-low)*(255/(high-low)),0,255)
    return Image.fromarray(np.rint(display).astype('uint8')), [float(low),float(high)]


def export(r, info, folder, source):
    ds = info['dataset_id']
    study, sample = r['study'], r['sample']
    gsm = info['source_sample_accessions'] or sample.split('_')[0]
    verify(gsm.startswith('GSM') and gsm[3:].isdigit(), 'missing accession')
    key = hashlib.sha256(ds.encode()).hexdigest()[:20]
    verify(ds == ':'.join([r['species'],study,sample]) and
           info['object_path'] == r['object'] and checksum(r['object']) == r['sha256'], 'identity')
    with h5py.File(r['object']) as f:
        ids = f['obs'][f['obs'].attrs['_index']].asstr()[:].tolist()
        xy = f['obsm/spatial'][:].astype('float64')
    verify(xy.shape == (len(ids),2) and len(ids) == len(set(ids)) == int(r['observations']), 'invalid axis')
    if study=='GSE289263':
        # The revised host-only centroids supersede this study's tiny frozen
        # gene-QC subset. Require the exact recovered, released point axis.
        with gzip.open(folder.parent/'axes'/(key+'.json.gz')) as f:
            axis = json.load(f)
        verify(axis['dataset']==ds and axis['coordinate_basis']=='Released transcript centroids', 'wrong recovered axis')
        ids = axis['ids']
        xy = np.column_stack([axis['x'],axis['y']])
    with tempfile.TemporaryFile(dir='/tmp') as out:
        filename, member, digest = unpack(source, study, sample, gsm, out)
        with tifffile.TiffFile(out, name='source.tif', is_ome=False) as tif:
            if study == 'GSE333479':
                raster, scale, method, details, stain = stereo(tif, filename, xy)
            else:
                raster, scale, method, details = xenium(tif, filename, xy)
                stain = 'DAPI'
    image, limits = render(raster)
    width, height = image.size
    verify(np.all((xy*scale >= 0) & (xy*scale < (width,height))), 'outside '+str((xy.min(0),xy.max(0),scale,width,height)))
    dest = folder/(key+'.webp')
    image.save(dest, 'WEBP', lossless=True, method=4)
    with Image.open(dest) as check:
        verify(np.array_equal(np.array(image),np.array(check.convert(image.mode))), 'signal changed')
    entry = dict(dataset=ds, scale=scale, width=width, height=height, stain=stain, method=method,
                 original=digest, preview=checksum(dest), key=key, ids=ids,
                 x=xy[:,0].tolist(), y=xy[:,1].tolist(), gsm=gsm, source=filename, member=member,
                 image_parameters=details, display_window=limits)
    if study=='GSE289263':
        entry['coordinate_basis'] = axis['coordinate_basis']
    with gzip.open(folder/(key+'.json.gz'),'wt', compresslevel=2) as dest:
        json.dump(entry,dest,allow_nan=False,separators=(',',':'))
    print('ok',ds,image.size,method,limits,flush=True)


def main(folder, source, studies):
    folder.mkdir(exist_ok=True)
    index = {r['dataset_id']:r for r in rows(INVENTORY)}
    for path in sorted(CATALOG.glob('*_manifest.tsv')):
        for r in rows(path):
            if r['study'] not in studies:
                continue
            ds = ':'.join([r['species'],r['study'],r['sample']])
            try:
                key = hashlib.sha256(ds.encode()).hexdigest()[:20]
                if (folder/(key+'.json.gz')).exists():
                    print('already extracted', ds, flush=True)
                    continue
                export(r, index[ds], folder, source)
            except Exception as error:
                print('excluded', ds, str(error), flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('out', type=Path)
    parser.add_argument('source', type=Path)
    parser.add_argument('studies', nargs='+')
    options = parser.parse_args()
    main(options.out, options.source, options.studies)
