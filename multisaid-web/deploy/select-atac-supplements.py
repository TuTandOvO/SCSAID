"""Select supplementary science tables and alternate ATAC result objects from the frozen release."""
import csv
import hashlib
import json
import sys
from pathlib import Path

seal = '2bf0fd35c27e25900a5dde78c1ea2cf4e0e1b4fe69ab312ac88583c3f806c2d2'
def selection(archive):
    checksum = archive / 'SHA256SUMS'
    if hashlib.sha256(checksum.read_bytes()).hexdigest() != seal:
        raise ValueError('Invalid source seal')
    index = list(csv.DictReader((archive/'atac/index.tsv').open(), delimiter='\t'))
    primary = {r['id'] for r in index if r['scope'] == 'V8' and r['preferred'] == '1'}
    preferred_dirs = {Path(r['directory']).name for r in index if r['id'] in primary}
    out = {}
    for line in checksum.read_text().splitlines():
        digest, name = line.split(None,1)
        name = name.removeprefix('./')
        p = Path(name)
        parts = p.parts
        tab = name.endswith(('.tsv','.tsv.gz'))
        keep = False
        if parts[0] == 'atac' and tab:
            keep = len(parts)==2 or parts[1] in ('recall','meta','samples')
            if parts[1]=='samples' and parts[2] in preferred_dirs and p.name in ('gene_index.tsv.gz','peaks.tsv.gz','final_cells.tsv.gz','library_umap.tsv.gz','display.tsv.gz'):
                keep=False
        elif parts[0]=='atac' and parts[1]=='samples' and parts[2] not in preferred_dirs:
            keep=p.name in ('markers.h5','query.h5')
        elif name.startswith('atac/recall/') and name.endswith('.narrowPeak.gz'):
            keep=True
        elif parts[0]=='atac_da' and tab:
            keep=p.name!='heatmap_logCPM.tsv' and not name.endswith('.heatmap.tsv')
        elif name.startswith('enrich/ATAC/') and tab:
            keep=True
        elif name.startswith(('tss/ATAC/','tss/wide/ATAC/','tss/demo3kb/ATAC/')) and name.endswith(('.curve.tsv','.h5')):
            keep=not (name.startswith('tss/demo3kb/ATAC/') and p.name.split('.')[0] in primary)
        elif name in ('tss/ATAC.tsv','review/ATAC_preferred_index.tsv'):
            keep=True
        if keep:
            out[name]=digest
    return out
if __name__=='__main__':
    archive=Path(sys.argv[1]).expanduser()
    out=selection(archive)
    Path('supplement-sources.json').write_text(json.dumps(out,sort_keys=True))
    Path('supplement.files').write_text(''.join(k+'\n' for k in out))
    Path('missing.files').write_text(''.join(k+'\n' for k in out if not (archive/k).is_file()))
    print('All',len(out),'missing',len(Path('missing.files').read_text().splitlines()))
