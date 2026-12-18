"""Extract registration data for UI review from the frozen strict catalog.

Run in the project ST root on the data server. Results are private until checked
against the current public observation axes by build_spatial_tissue.py.
"""
import argparse
import csv
import gzip
import hashlib
import io
import json
from pathlib import Path

import h5py
import numpy as np
from PIL import Image

CATALOG = Path('strict_catalog_20261123_v20')


def read_json(p):
    p = Path(p)
    return json.load(gzip.open(p) if p.suffix == '.gz' else p.open())


def verify(value, message):
    if not value:
        raise ValueError(message)


def checksum(path):
    with Path(path).open('rb') as f:
        h = hashlib.sha256()
        for block in iter(lambda: f.read(2**20), b''):
            h.update(block)
        return h.hexdigest()


def checked(entry):
    path = Path(entry['path'])
    verify(checksum(path) == entry['sha256'], 'changed source '+path.name)
    return path


def rows(p):
    with Path(p).open(newline='') as fh:
        yield from csv.DictReader(fh, delimiter='\t')


def registration(r, decisions, f):
    study, sample = r['study'], r['sample']
    attrs = r['qc_manifest']
    if attrs.endswith('.tsv'):
        d = decisions[study, sample]
        verify(d['release_decision'] == 'ACCEPT' and d['histology_status'] == 'PASS', 'unreleased')
        evidence = Path(d['histology_resource'])
        if study == 'GSE206391':
            verify(d['HE_status'] == 'TECHNICAL_AND_USER_VISUAL_PASS', 'missing visual review')
            values = dict(read_json(evidence/'scalefactors.json'))
            return evidence/'HE_hires.png', values['tissue_hires_scalef'], 'H&E', 'Author registration'
        reg = read_json(evidence)
        verify(reg['status'] == 'source_bundle_verified' and reg['barcode_match'] == int(r['observations']),
               'registration or barcode mismatch')
        return Path(reg['image']), reg['scale'], 'Histology', 'Author registration'
    d = read_json(attrs)
    verify(d['status'] == 'PASS_RELEASE_CANDIDATE' and d.get('object', d.get('normalized_object'))['sha256'] == r['sha256'] and
           (d['study'],d['sample']) == (study,sample), 'review identity')
    if 'registration_files' in d:
        reg = d['image_registration']
        image = checked(d['registration_files']['image'])
        verify(Path(reg['image']) == image and reg['tissue_observations'] == int(r['observations']), 'mask size')
        return image, reg['hires_scale'], 'Histology', 'Author registration'
    image = checked(d['image'])
    if 'image_fit' in d:
        fit = read_json(checked(d['image_fit']))
        field = f['uns/multisaid_spatial_tissue_subset/coordinate_system'][()].decode()
        verify('Pixels of the deposited histology image' in field and
               Path(fit['image']).name == image.name, 'unverified image landmarks')
        if fit.get('registration_method') == 'published_author_overlay':
            verify(checksum(fit['geometry_proof']) == fit['geometry_proof_sha256'], 'unverified overlay')
            return image, 1., 'Histology', 'Published overlay calibration'
        data = gzip.open(image).read() if image.suffix == '.gz' else image.read_bytes()
        verify(fit['image_sha256'] == hashlib.sha256(data).hexdigest(), 'inconsistent image')
        return image, 1., 'Histology', 'Fiducial calibration'
    if r['platform'] == 'Visium HD':
        scales = read_json(checked(d['inputs']['scales']))
        verify('hires' in image.name, 'image scale')
        return image, scales['tissue_hires_scalef'], 'H&E' if 'H&E' in d['note'] else 'Histology', 'Author registration'
    receipt = f['uns/multisaid_spatial_tissue_subset/mask_receipt'][()].decode()
    reg = read_json(receipt)['registration']
    verify(Path(reg['image']) == image, 'mask differs')
    return image, reg['hires_scale'], 'H&E' if 'H&E' in d.get('scope','') else 'Histology', 'Author registration'


def export(r, decisions, folder):
    name = ':'.join([r['species'],r['study'],r['sample']])
    key = hashlib.sha256(name.encode()).hexdigest()[:20]
    verify(checksum(r['object']) == r['sha256'], 'object checksum')
    with h5py.File(r['object']) as f:
        image, scale, stain, method = registration(r, decisions, f)
        ids = f['obs'][f['obs'].attrs['_index']].asstr()[:].tolist()
        xy = f['obsm/spatial'][:].astype('float64')
        if len(ids) != int(r['observations']):
            mask = f['obs/norm_in_tissue'][:].astype(bool)
            verify(np.array_equal(mask, f['obs/qc_in_tissue'][:].astype(bool)), 'conflicting tissue masks')
            xy = xy[mask]
            ids = [ident for ident,keep in zip(ids,mask) if keep]
    verify(xy.shape == (len(ids),2) and len(ids) == len(set(ids)) == int(r['observations']), 'invalid axis')
    verify(0 < scale <= 1, 'invalid scale')
    data = gzip.open(image).read() if image.suffix == '.gz' else image.read_bytes()
    with Image.open(io.BytesIO(data)) as im:
        w,h = im.size
        verify(im.format == 'PNG' and im.mode in ('RGB','RGBA','L','P'), 'image format')
        verify(np.all((xy*scale >= 0) & (xy*scale < (w,h))), 'centers outside image')
        # Preserve native image dimensions. Only the display codec changes.
        im.save(folder/(key+'.webp'), 'WEBP', quality=92, method=4)
    entry = dict(dataset=name,scale=scale,width=w,height=h,stain=stain,method=method,
                 original=hashlib.sha256(data).hexdigest(),preview=checksum(folder/(key+'.webp')),
                 key=key,ids=ids,x=xy[:,0].tolist(),y=xy[:,1].tolist())
    if r['study'] == 'GSE312129':
        pos = decisions[r['study'],r['sample']]['histology_resource'].split(';')[1]
        with gzip.open(pos,'rt') as src:
            spots = list(csv.DictReader(src))
        entry['positions'] = dict(ids=[a['barcode'] for a in spots],
                                  x=[float(a['pxl_col_in_fullres']) for a in spots],
                                  y=[float(a['pxl_row_in_fullres']) for a in spots])
    with gzip.open(folder/(key+'.json.gz'),'wt') as dest:
        json.dump(entry,dest,allow_nan=False,separators=(',',':'))


def main(folder):
    folder.mkdir(exist_ok=True)
    decisions = {(r['accession'],r['sample']): r for r in rows('strict_release_20261115/release_decisions.tsv')}
    for path in sorted(CATALOG.glob('*_manifest.tsv')):
        for r in rows(path):
            if not r['platform'].startswith('Visium'):
                continue
            name = ':'.join([r['species'],r['study'],r['sample']])
            try:
                export(r, decisions, folder)
                print('ok',name,flush=True)
            except Exception as e:
                print('excluded',name,str(e),flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('out',type=Path)
    main(parser.parse_args().out)
