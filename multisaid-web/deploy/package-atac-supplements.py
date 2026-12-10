"""Package checksum-pinned scientific supplements alongside the ATAC query releases."""
import argparse
import csv
import gzip
import hashlib
import json
import os
from pathlib import Path
import re

# External storage paths in metadata become portable logical source identifiers.
storage = re.compile(rb'/(?:gpfsdata|Users|srv|home|storage|mnt)/[^\t\n\r "\'<>;,]+')

def portable(match):
    path = match.group()
    if b'/multiSAID/' in path:
        return path.rsplit(b'/multiSAID/', 1)[1]
    return path.rsplit(b'/', 1)[-1]

def digest(file):
    with file.open('rb') as reader:
        sha = hashlib.sha256()
        for chunk in iter(lambda: reader.read(4 << 20), b''):
            sha.update(chunk)
        return sha.hexdigest()

def write(src, dest, sha):
    if not sha or digest(src) != sha:
        raise ValueError(f'Source checksum mismatch: {src}')
    dest.parent.mkdir(parents=True, exist_ok=True)
    if src.suffix == '.tsv':
        with src.open('rb') as reader, dest.open('xb') as target:
            with gzip.GzipFile(filename='', mode='wb', fileobj=target, mtime=0, compresslevel=3) as writer:
                for line in reader:
                    writer.write(storage.sub(portable,line) if b'/' in line else line)
    else:
        os.link(src,dest)

def local_results(path):
    return {name: val for line in (path/'SHA256SUMS').read_text().splitlines()
            for val,name in [line.split(None,1)] if name.endswith(('.tsv','.tsv.gz'))
            and name not in {'inputs.tsv','FILES.tsv','job_plan.tsv'} and (len(Path(name).parts)==1 or name.startswith('source/paper_'))}

def build(args):
    rows = list(csv.DictReader((args.archive/'atac/index.tsv').open(), delimiter='\t'))
    libs={Path(row['directory']).name: row for row in rows}
    files=[]
    def emit(src, logical, sha, family, evidence, **metadata):
        relative='supplement/'+logical+('.gz' if src.suffix=='.tsv' else '')
        write(src,args.package/relative,sha)
        files.append(dict(id='supplement/'+logical,path=relative,source_sha256=sha,
                          family=family,evidence=evidence,scientific_status='HOLD',**metadata))
    selection=json.loads(args.sources.read_text())
    for logical,sha in selection.items():
        part=Path(logical).parts
        src=args.archive/logical
        if not src.is_file():
            src=args.fetched/logical
        evidence='source_diagnostic'
        meta={}
        if logical.startswith('atac/samples/'):
            lib=part[2]; r=libs.get(lib)
            meta['library']=lib.removesuffix('_recall')
            if r:
                meta.update(study=r['study'], version=r['version'], branch=r['scope'])
                evidence='exploratory' if r['scope']=='V8' else 'extra_candidate'
            else:
                evidence='historical_comparison'
        elif logical.startswith('atac_da/results/'):
            meta.update(contrast=part[2],study=part[2].split('_')[0])
            evidence='sensitivity_only' if 'sensitivity' in src.name or 'influence' in src.name else 'exploratory'
        elif part[0]=='tss' and len(part)>2:
            lib=src.name.split('.')[0]
            r=next((r for r in rows if r['id']==lib),None)
            if r: meta.update(library=lib,study=r['study'],branch=r['scope'])
            evidence='extra_candidate' if r and r['scope']=='extra' else 'technical_profile'
        elif part[0]=='enrich':
            evidence='exploratory'
        emit(src,logical,sha,'supplement_'+part[0],evidence,**meta)
    for run in args.science_run:
        for name,sha in sorted(local_results(run).items()):
            emit(run/name,'GSE312129/'+run.name+'/'+name,sha,'donor_validation',
                 'sensitivity_only' if 'influence' in run.name else 'exploratory',study='GSE312129')
    args.inventory.write_text(json.dumps(files,indent=1)+'\n')
    print('Prepared and verified',len(files),'supplemental scientific result files',flush=True)

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    for key in ('archive','fetched','sources','package','inventory'):
        p.add_argument('--'+key,required=True,type=Path)
    p.add_argument('--science-run',type=Path,action='append',default=[])
    build(p.parse_args())
