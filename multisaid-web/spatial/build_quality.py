"""Assemble the public map vocabulary and aggregate QC from verified receipts.

No graph or count matrix, donor identifiers, source paths, internal findings
or provisional predictions may be embedded into the website.
"""
import argparse
from collections import Counter
import json
from pathlib import Path
import re
import subprocess

from annotation import ALIASES, crosswalk, UNMAPPED

ASSETS = Path(__file__).resolve().parents[1]/'shared_web/assets'
PUBLIC = ASSETS/'spatial-qc-metadata.js'
SCALES = {
    'area':'GeoMx reports areas without point coordinates. Physical grid QC is unavailable.',
    'spot':'Visium capture spots span about 55 µm and cannot be split into 50 µm squares. QC uses whole spots.',
    'uncalibrated':'The source coordinate scale in micrometres is unverified. QC uses native cells.',
    'bin8':'8 µm Visium HD bins grouped by centre. Composition uses a separate 32 µm grid.',
    'micron':'Xenium cells grouped by centroid.',
    'step':'Stereo-seq cell bins grouped by centroid at 0.5 µm per chip step.'
}
METHODS = {
    'area':'No point-level annotation is available for these GeoMx areas.',
    'none':'All units remain unresolved. No lineage passed both reference and spatial marker checks.',
    'legacy_comparable':'Study-balanced scSAID estimates of relative RNA contributions.',
    'candidate_mouse':'Robust mouse scSAID estimates of relative RNA contributions.',
    'candidate_human':'Robust human skin reference estimates. Only the displayed names use scSAID.',
    'ganier_cell2location':'Author cell2location estimates (q05). The map groups dominant source labels.',
    'cell2location_prior10':'Project cell2location posterior medians (q50). The map groups dominant source labels.',
    'corrected_centroids':'Broad lineages from corrected scSAID centroid matching.',
    'merfish':'Author MERFISH labels grouped by name. No independent cell-level validation.',
    'broad':'Broad scSAID transfer with fit and dominance checks.',
    'archived':'Historical reference projection. The source labels are provisional.',
    'xenium':'Panel-calibrated Xenium reference labels. Assignments are provisional.',
    'host':'Independent skin reference on recovered host transcripts. Assignment bias is possible.',
    'cosmx':'Marker groups requiring two distinct genes and a twofold lead over the next group.',
    'stereo_six':'Dominant author cell2location signal across six categories.',
    'stereo_manual':'Author annotations cover only selected nerve-bundle regions.'
}
ORIGINS = {
    'author neighborhood, CellCharter k=10 and author cell annotations':'merfish',
    'broad scSAID lineage transfer with fit and dominance thresholds':'broad',
    'archived project reference projection; historical cohort':'archived',
    'panel-calibrated Xenium reference mapping':'xenium',
    'independent skin reference rescue; original host graph':'host',
    'author cell2location maximum of six values':'stereo_six',
    'author manual_anno matched by exact centroid':'stereo_manual',
    '2+ distinct marker genes; 2x margin over next marker panel; no NFKBIZ in panels.':'cosmx',
}


def require(test, name):
    if not test:
        raise ValueError(name)


def rows(data):
    out = {}
    for record in data:
        name = record['dataset']
        require(name not in out, 'Duplicate receipt for ' + name)
        out[name] = record
    return out


def receipts(path):
    with path.open() as f:
        return rows(r for r in map(json.loads, f) if 'dataset' in r)


def build(args):
    scope = json.loads(subprocess.check_output(['node','-e',
        "global.window={};require('./spatial-scope-metadata.js');process.stdout.write(JSON.stringify(window.STScopeData))"],
        cwd=ASSETS))
    labels = receipts(args.labels)
    production = receipts(args.production)
    qc = rows(json.loads(p.read_text()) for p in args.qc.glob('*.json'))
    origin, processing = receipts(args.origin), receipts(args.processing)
    measured = {name for name, s in scope.items() if s['expression'] is not None}
    require(len(scope)==406 and labels.keys()==production.keys()==qc.keys()==scope.keys(), 'Public roster')
    require(len(measured)==398 and origin==processing and origin.keys()==measured, 'Origin and processing files differ')
    review = [(scope[k]['study'], row['labels']) for k,row in labels.items()]
    # Include the ten supported author composition columns that never dominate.
    review.append(('E-MTAB-13084',ALIASES['E-MTAB-13084']))
    names, lineage = crosswalk(args.taxonomy, review)
    records = {}
    for key, s in sorted(scope.items()):
        row, q, verified = labels[key], qc[key], production[key]
        study = s['study']
        require(verified['ok'] and row['digest']==verified.get('composition') and
                s['expression']==q['expression']==verified['expression'] and s['map']==verified['map'] and
                s['platform']==q['platform'] and q['scale'] in SCALES, key)
        counts = row['counts']
        method = row['method']
        grid = None
        if key in measured:
            hashes = origin[key]['hashes']
            require(len(hashes)==3 and all(re.fullmatch(r'[a-f0-9]{64}',h) for h in hashes)
                    and hashes[0]==q['sha256'] and row['kind']=='points' and row['axis']
                    and set(counts)-{''} <= set(row['labels']) and counts, key)
            if method:
                require(row['revision']=='st-composition-20261218-v1' and row['digest'], key)
                if method=='candidate':
                    method += '_' + key.split(':')[0]
            else:
                method = ORIGINS[row['notes']]
            if q['scale'] in ('micron','step','bin8'):
                g = q['grid']
                require(0<=g['flagged']<=g['n']<=q['expression'] and g['n']>0, key)
                grid = [g[k] for k in ('n','genes','counts','flagged')]
            else:
                require('grid' not in q, key)
        else:
            require(row['kind']=='areas' and not counts and q['scale']=='area', key)
            method = 'area'
        require(method in METHODS, key)
        totals = Counter()
        unmapped = []
        for raw, count in counts.items():
            target = names[study][raw] if raw else ''
            if target=='Unmapped':
                unmapped.append(raw)
            elif target in lineage:
                totals['mapped'] += count
            else:
                totals['unresolved'] += count
        output = dict(method=method,scale=q['scale'],mapped=totals['mapped'],units=sum(counts.values()),
                      unresolved=totals['unresolved'])
        if grid:
            output.update(grid=grid)
        if unmapped:
            output.update(unmapped=sorted(unmapped))
        records[key] = output
    return dict(names=names,unmapped=UNMAPPED,methods=METHODS,scales=SCALES,records=records)


def main():
    parser = argparse.ArgumentParser()
    for name in ('taxonomy','labels','production','origin','processing','qc'):
        parser.add_argument('--'+name, required=True,type=Path)
    parser.add_argument('--check',action='store_true')
    opts = parser.parse_args()
    source = build(opts)
    def packed(value):
        return json.dumps(value,allow_nan=False,sort_keys=True,ensure_ascii=False,separators=(',',':'))
    lines = ['// Generated by spatial/build_quality.py from the verified public collection.',
             'window.STQuality = Object.freeze({']
    records = source.pop('records')
    lines += ['  '+name+': '+packed(obj)+',' for name,obj in source.items()]
    lines.append('  records: {')
    lines.extend('    '+packed(name)+': '+packed(row)+',' for name,row in records.items())
    lines.append('  }\n});\n')
    text = '\n'.join(lines)
    if opts.check:
        require(PUBLIC.read_text()==text, 'Public QC metadata is out of date')
    else:
        PUBLIC.write_text(text)
    print(Counter(r['method'] for r in records.values()))
    print('Units, mapped, unresolved',*(sum(r[k] for r in records.values()) for k in ('units','mapped','unresolved')))


if __name__=='__main__':
    main()
