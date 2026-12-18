"""Validate supplementary and re-called peaks against public ATAC result axes.

Inputs are the exact tables from the public release, frozen ATAC objects and
for GSE308361 an independent fragment recount from recalled_counts.cpp.
Only the verified counts, regions, coordinates and public candidate labels
leave the processing host. Original cell identifiers stay on the host.
"""
import argparse
import csv
import gzip
import json
from pathlib import Path

import h5py
import numpy as np
from scipy import sparse

from recovered_projection import counts, digest, export, names, require

BASE = Path(__file__).resolve().parent
INDEX = json.loads((BASE / 'axis_hashes.json').read_text())
RELEASE = 'unified_release_20261123_v8'
MANIFEST = 'f0bf1528fa299ba60a345ffe6ca4d96420c899bc822c55a2fda24b611ba4e709'
OBJECTS = {
    'GSM7108145':'a3bdebb13261d09d72b4d24cacc7272a72b9916792590de89634f28291e163e9',
    'GSM7761852':'7b05b9dcb5bbd2ec0d2d03b36b9a6600f411c1a941f9852902906088f349c107',
    'GSM8515688':'ac10c045a6cef51472ab9c438d36460ccdfa5b236cf1c98eb0dc7689658f195b',
    'GSM8515689':'3873cd3bb24c4137dae16dff39bca4f52494263cfe3cd8f40a0593cc9128a465',
    'GSM8515691':'f32c2b9ad683549feb12a7025b893b0a28300e8fd8bd69476f3729d17ab790b1',
    'GSM8515692':'3a4abb78adfa7b7020849d85f490ec335289a965da5db4be7ed23fa93bf9db37',
    'GSM8515693':'5e149da7fdadb15249d7c072e46f2650b894d4f64ef23dd7e8ad4aada736ef40',
}


def records(axis, gsm, key):
    file = axis / (gsm+'_'+key+'.tsv.gz')
    require(digest(file) == INDEX[gsm][key], 'Published table mismatch')
    with gzip.open(file, 'rt') as stream:
        yield from csv.DictReader(stream, delimiter='\t')


def published(axis, gsm):
    cells = list(records(axis, gsm, 'cells'))
    ids = [r['cell_id'] for r in cells]
    require(len(set(ids)) == len(ids) and all(i.startswith(gsm) and '::' in i for i in ids),
            'Cell identifier mismatch')
    peaks = []
    for j, p in enumerate(records(axis, gsm, 'peaks')):
        require(int(p['peak_row']) == j and 0 <= int(p['start']) < int(p['end']), 'Invalid peak axis')
        peaks.append(f"{p['chrom']}:{p['start']}-{p['end']}")
    require(len(peaks) == len(set(peaks)), 'Repeated peak')
    return cells, ids, peaks


def supplement(root, gsm, ids, peaks):
    study = INDEX[gsm]['study']
    file, = (root / 'held_recovery_20261121').glob('**/singlets/'+study+'/'+gsm+'*/receipt.json')
    r = json.loads(file.read_text())
    path = Path(r['release_object'])
    require(r['status'] == 'PASS' and path.parent == file.parent and
            digest(path) == r['sha256'] == OBJECTS[gsm] and r['cells_after'] == len(ids), 'Object mismatch')
    qc = json.loads((file.parents[3] / 'fragment_qc_result.json').read_text())
    require(qc['matched_barcodes'] == qc['matrix_barcodes'] == r['cells_before'], 'Barcode mismatch')
    with h5py.File(path) as h:
        obs = names(h, 'obs')
        require(names(h, 'var') == peaks and len(obs) == len(ids) and set(obs) == set(ids), 'Native axis mismatch')
        x = counts(h)
        if obs != ids:
            positions = {s:i for i,s in enumerate(obs)}
            x = x[[positions[s] for s in ids]]
        return x, {'sha256':OBJECTS[gsm], 'method':'native'}


def recalled(root, axis, gsm, ids, peaks):
    manifest = root / RELEASE / 'manifest.tsv'
    require(digest(manifest) == MANIFEST, 'Unexpected frozen manifest')
    with manifest.open() as stream:
        r, = [r for r in csv.DictReader(stream,delimiter='\t') if r['sample'].split('_')[0] == gsm]
    path = Path(r['release_object'])
    require(digest(path) == r['source_sha256'] and r['gse'] == INDEX[gsm]['study'], 'V8 object mismatch')
    with h5py.File(path) as h:
        obs = names(h,'obs')
        require(len(obs) == len(ids) and set(obs) == set(ids), 'Cell set mismatch')
        require(names(h,'var') != peaks, 'A re-called peak axis was expected')
    require((axis / (gsm+'.ids')).read_text().splitlines() ==
            [r['cell_id'].split('::')[1]+' '+r['peak_depth'] for r in records(axis, gsm, 'cells')],
            'Recount row order mismatch')
    require((axis / (gsm+'.bed')).read_text().splitlines() ==
            [f"{r['chrom']} {r['start']} {r['end']}" for r in records(axis,gsm,'peaks')],
            'Recount column order mismatch')
    method = (axis / (gsm+'.method')).read_text().strip()
    require(method in ('overlap','endpoints','one_or_both_ends','midpoint'), 'Unknown method')
    matrix = np.fromfile(axis/(gsm+'.u16'),dtype='<u2').reshape(len(ids),len(peaks))
    fragments, = (root.parents[1]/'ATAC'/r['gse']/gsm).glob('*_fragments.tsv.gz')
    return sparse.csr_matrix(matrix), {'sha256':digest(fragments),'method':method,
                                       'fragments':fragments.name,'retainedObject':r['source_sha256']}


def project(root, axis, gsm, out):
    cells, ids, peaks = published(axis, gsm)
    meta = INDEX[gsm]
    if gsm in OBJECTS:
        x, source = supplement(root, gsm, ids, peaks)
    else:
        x, source = recalled(root, axis, gsm, ids, peaks)
    require(x.shape == (len(ids), len(peaks)) and 0 < x.data.min() <= x.data.max() < 65536, 'Invalid matrix')
    depth = [int(r['peak_depth']) for r in cells]
    require(np.array_equal(x.sum(axis=1).A1, depth), 'Per-cell depth mismatch')
    coords = [[i,float(c['UMAP1']),float(c['UMAP2']),int(c['cluster']),c['preferred_label']]
              for i,c in enumerate(cells)]
    require(all(np.isfinite(row[1:3]).all() for row in coords), 'Unmapped cell')
    report = dict(library=gsm,study=meta['study'],assembly=meta['assembly'],scope=meta['scope'],
                  originals={'peaks':meta['peaks'],'cells':meta['cells']}, **source,
                  cells=len(ids),projected=len(coords),peaks=len(peaks),nonzero=x.nnz,total=int(x.sum()))
    export(x, peaks, report, coords, out, step=1024)


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('root',type=Path)
    cli.add_argument('axis',type=Path)
    cli.add_argument('library',choices=INDEX)
    cli.add_argument('out',type=Path)
    args = cli.parse_args()
    project(args.root.resolve(),args.axis.resolve(),args.library,args.out.resolve())
