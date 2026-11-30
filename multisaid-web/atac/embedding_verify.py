"""Read back emitted ATAC coordinates against v8 cell IDs, atlas observation tables, and source arrays."""
from collections import Counter
import csv
import gzip
from hashlib import sha256
import json
from pathlib import Path
import sys

import h5py
import numpy as np


def verify(root, out):
    index = json.loads((out/'index.json').read_text())
    manifest = root / 'cjh/ATAC/unified_release_20261123_v8/manifest.tsv'
    assert sha256(manifest.read_bytes()).hexdigest() == index['manifestSha256']
    with manifest.open() as stream:
        records = list(csv.DictReader(stream, delimiter='\t'))
    check = {':'.join((r['species'],r['gse'],r['sample'])):r for r in records}
    assert check.keys() == index['samples'].keys()
    studies = {r['gse'] for r in records}
    files = set()
    n_points = n_gross = n_fine = 0
    summary = Counter()
    for study in sorted(studies):
        original = root / 'ATAC/atlas_20260920/lsi' / study
        cells = []
        if (original/'embedding.h5ad').exists():
            with gzip.open(original/'observations.tsv.gz','rt') as stream:
                cells = [(r['assay_sample_id'],r['observation_id']) for r in csv.DictReader(stream,delimiter='\t')]
            with h5py.File(original/'embedding.h5ad','r') as h:
                assert [c for _,c in cells] == h['obs/observation_id'].asstr()[:].tolist()
                xy = h['obsm/X_umap'][:]
        for key,rec in check.items():
            if rec['gse'] != study:
                continue
            entry = index['samples'][key]
            with h5py.File(rec['canonical_object'],'r') as current:
                obs = current['obs']
                assert len(obs[obs.attrs['_index']]) == entry['retained']
                if not cells:
                    assert entry['matched'] == entry['shown'] == 0 and entry['file'] is None
                    continue
                ids = obs[obs.attrs['_index']].asstr()[:].tolist()
            alias = entry['libraryAlias']
            gsm = rec['sample'].split('_')[0]
            # Reconstruct full retained IDs from independently archived observation IDs.
            retained = set(ids)
            common = {cell.split('::')[1]:i for i,(lib,cell) in enumerate(cells)
                      if lib == alias and gsm+'::'+cell.split('::')[1] in retained}
            assert len(common) == entry['matched'] == entry['shown']
            if not common:
                assert entry['file'] is None
                continue
            src = out / entry['file']
            files.add(src.name)
            assert sha256(src.read_bytes()).hexdigest() == entry['sha256']
            data = json.loads(src.read_text())
            pts = data['points']
            assert len(pts) == len(common) and {p[0] for p in pts} == common.keys()
            direct = xy[[common[p[0]] for p in pts]].astype('float64')
            assert np.array_equal(np.array([p[1:3] for p in pts]),direct)
            labels = {}
            if study == 'GSE312129':
                path = root / 'cjh/ATAC/GSE312129_scsaid_paired_annotation_20261124_v1/annotations' / (gsm+'.labels.tsv.gz')
                with gzip.open(path,'rt') as f:
                    for row in csv.DictReader(f,delimiter='\t'):
                        labels[row['barcode_id']] = [None if row[k]=='Unresolved' else row[k] for k in ('Gross_Map','Fine_Map')]
            for bc,x,y,g,f in pts:
                assert [g,f] == labels.get(gsm+'::'+bc, [None,None])
                n_gross += g is not None
                n_fine += f is not None
            n_points += len(pts)
            summary[study] += len(pts)
    assert sorted(p.name for p in out.glob('*.json')) == sorted(files | {'index.json'})
    print(f'Validated {len(check)} release libraries, {len(files)} coordinate files and {n_points} exact source-coordinate pairs.')
    print(f'{n_gross} gross and {n_fine} fine paired RNA candidate assignments at matched nuclei.')
    print(dict(summary))


if __name__ == '__main__':
    verify(Path(sys.argv[1]),Path(sys.argv[2]))
