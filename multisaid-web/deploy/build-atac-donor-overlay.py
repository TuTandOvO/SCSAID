"""Apply the reviewed ATAC frontend edits to a verified snapshot of the running site."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile

web = Path(__file__).resolve().parents[1]
repo = web.parent
sys.path.insert(0, str(web))
from build_site import atac_result_instructions, downstream_entry

def only(source, old, new):
    if source.count(old) != 1:
        raise ValueError('Missing or ambiguous insertion context: ' + old)
    return source.replace(old,new)

def digest(data):
    return hashlib.sha256(data).hexdigest()

def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--base', required=True, help='Original version in Git before public detail edits')
    p.add_argument('--run', type=Path, required=True, help='Directory containing the verified live-site baseline')
    p.add_argument('--output', type=Path)
    args = p.parse_args()
    run = args.run.resolve()
    output = args.output or run/'payload'
    inputs = {}
    for line in (run/'baseline-web.sha256').read_text().splitlines():
        sha, rel = line.split()
        raw = (run/'baseline-web'/rel).read_bytes()
        if digest(raw) != sha:
            raise ValueError('Baseline mismatch: ' + rel)
        inputs[rel] = raw
    results = {}
    assets = ['downstream.js','downstream.css','atac-samples.js','atac-analysis.js']
    for asset in assets:
        rel = 'assets/'+asset
        old = subprocess.check_output(['git','-C',str(repo),'show',f'{args.base}:multisaid-web/{rel}'])
        # Production wraps these functions in its loading controller and uses different indentation.
        rewrites = {'atac-samples.js': ("'Public visualization · '", "'Archived visualization QC · '"),
                    'atac-analysis.js': ("['Public visualization',gate]", "['Archived visualization QC',gate]")}
        if asset in rewrites:
            before, after = rewrites[asset]
            if only(old.decode(),before,after).encode() != (web/rel).read_bytes():
                raise ValueError('Native script contains additional source changes: '+asset)
            results[rel] = only(inputs[rel].decode(),before,after).encode()
            continue
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)/'base'
            base.write_bytes(old)
            results[rel] = subprocess.check_output(['git','merge-file','-p',str(run/'baseline-web'/rel),
                                                     str(base),str(web/rel)])
    rel = 'assays/accessibility/index.html'
    html = only(inputs[rel].decode(),'<div data-downstream-module="ATAC" data-exposure="aggregate" hidden></div>',
                downstream_entry(True,'ATAC',True))
    for asset in assets:
        pattern = r'/assets/'+re.escape(asset)+r'\?v=[^"]+'
        url = '/assets/'+asset+'?v='+digest(results['assets/'+asset])[:12]
        html, count = re.subn(pattern,url,html)
        if count != 1:
            raise ValueError('Unexpected HTML asset count: '+asset)
    results[rel] = html.encode()
    rel='releases/index.html'
    current=inputs[rel].decode()
    current=only(current,'<p>ATAC-seq, spatial transcriptomics, WGBS and microRNA', '<p>Spatial transcriptomics, WGBS and microRNA')
    anchor='<div class="workflow" id="cell-annotations">'
    css='<link rel="stylesheet" href="/assets/downstream.css?v='+digest(results['assets/downstream.css'])[:12]+'">'
    current=only(current,'</head>','    '+css+'\n</head>')
    current=only(current,anchor,atac_result_instructions()+'\n        '+anchor)
    results[rel]=current.encode()
    for rel, body in results.items():
        target=output/rel
        target.parent.mkdir(parents=True,exist_ok=True)
        target.write_bytes(body)
    print(json.dumps({k:digest(v) for k,v in results.items()},indent=2,sort_keys=True))

if __name__ == '__main__':
    main()
