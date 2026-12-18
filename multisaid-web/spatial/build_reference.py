"""Publish only checked scSAID broad-marker layers on matching public axes.

Use the public label audit plus independent production and processing checksums.
Never send reference matrices, training diagnostics, provisional assignments,
study paths or observation IDs to the browser.
"""
import argparse
import base64
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import subprocess

from annotation import L1, crosswalk
from build_quality import ASSETS, receipts, require, rows

PUBLIC = ASSETS/'spatial-reference-data.js'
DIRECT = {'legacy_comparable','candidate_mouse','corrected_centroids','broad'}
STATUSES = {'area','panel','challenge','pooled','markers','few','discordance','concordant','signature'}


def verify_source(record, audit, axis):
    expected, found = Counter(audit['counts']), Counter(record['source'])
    # The public MERFISH layer includes tissue doublets. They have no expression
    # measurements here and must never receive an agreement flag.
    if axis['doublets'] is not None:
        require(not (found-expected) and sum((expected-found).values())==axis['doublets'],record['dataset'])
    else:
        if axis['study']=='GSE314158':
            found[''] += found.pop('unresolved',0)
        if axis['study'] in ('GSE295061','GSE320484'):
            found['unresolved'] += found.pop('',0)
        require(expected==found,record['dataset']+' source counts differ')


def encode(record, audit, scope, quality, live=None):
    name, status = record['dataset'],record['status']
    require(status in STATUSES and record['expression']==scope['expression'] and record['units']==scope['map'],name)
    if live is not None:
        require(live['dataset']==name and live['status']==status,'Unexpected live status for '+name)
    out = dict(status=status)
    if status=='discordance':
        comparable = [v['compared'] for v in record['lineages'].values() if v['reason']=='discordance']
        if comparable and max(comparable)<20:
            out['limitedOverlap'] = True
    if status=='area':
        require(audit['kind']=='areas' and scope['expression'] is None,name)
        return out
    require(audit['kind']=='points' and audit['axis'] and scope['expression'],name)
    if status=='pooled':
        require(scope['map']!=quality['units'] and quality['method'] in DIRECT,name)
        return out
    if 'source' in record:
        verify_source(record,audit,scope)
    if status not in ('concordant','signature'):
        require('packed' not in record and 'counts' not in record,name)
        return out
    n = scope['map']
    require(quality['units']==n and scope['expression']<=n and len(audit['axis'])==64,name)
    require((status=='signature')==(quality['mapped']==0),name)
    raw = base64.b64decode(record['packed'],validate=True)
    require(len(raw)==(n+1)//2 and (n%2==0 or raw[-1]<16),name)
    values = bytearray(v for x in raw for v in (x&15,x>>4))[:n]
    if live is not None:
        require(sha256(values).hexdigest()==live['checksum'] and n-values.count(0)==live['shown'],
                name+' live label assignments changed')
    counts = Counter(values)
    require(max(counts)<=len(L1) and counts=={int(i):cnt for i,cnt in record['counts'].items()},name)
    accepted = {L1.index(t)+1:r for t,r in record['lineages'].items() if r['reason']=='accepted'}
    require(set(accepted)==set(counts)-{0} and accepted,name)
    for code, proof in accepted.items():
        require(proof['calibrated'] and proof['supported'] and proof['score']>=4.5 and
                proof['ratio']>=1.3 and proof['hits']>=10 and proof['studies']>=2 and
                proof['n']>=30 and proof['candidates']>=20 and proof['fit']>=2 and proof['withheld']>=1,name)
        expected = proof['matched'] if status=='concordant' else proof['candidates']
        require(counts[code]==expected and expected>=1,name)
    require(0<n-counts[0]<=scope['expression'],name)
    if status=='concordant':
        require(n-counts[0]<=quality['mapped'],name)
        # Only a bitmask is needed. The displayed name is independently
        # looked up from the source label already on the public map.
        mask = bytearray((n+7)//8)
        for i, value in enumerate(values):
            if value:
                mask[i//8] |= 1 << (i%8)
        raw = mask
    out.update(axis=audit['axis'],counts=[counts[i] for i in range(1,len(L1)+1)],
               packed=base64.b64encode(raw).decode('ascii'))
    if audit['digest']:
        out['composition'] = audit['digest']
    return out


def build(args):
    scope,quality = json.loads(subprocess.check_output(['node','-e',"""
      global.window={};
      require('./spatial-scope-metadata.js');
      require('./spatial-qc-metadata.js');
      process.stdout.write(JSON.stringify([window.STScopeData,window.STQuality.records]));
    """],cwd=ASSETS))
    maps,proof = receipts(args.labels),receipts(args.production)
    prod,hpc = receipts(args.origin),receipts(args.processing)
    result = rows(json.loads(p.read_text()) for p in args.results.glob('*.json'))
    require(len(maps)==406 and scope.keys()==maps.keys()==quality.keys()==result.keys()==proof.keys(),'Map roster')
    require(len(prod)==398 and prod==hpc and prod.keys()=={k for k,s in scope.items() if s['expression']},'Expression assets')
    live = receipts(args.live) if args.live else {}
    if args.live:
        require(live.keys()==maps.keys(),'Missing public map readback')
    _, lineage = crosswalk(args.taxonomy,[])
    records={}
    for name in sorted(scope):
        require(proof[name]['ok'] and maps[name]['digest']==proof[name].get('composition') and
                proof[name]['map']==scope[name]['map'] and proof[name]['expression']==scope[name]['expression'],name)
        if name in prod:
            require(prod[name]['hashes']==result[name]['hashes'],name+' assets changed')
        records[name] = encode(result[name],maps[name],scope[name],quality[name],live.get(name))
    return dict(classes=L1,lineage=lineage,records=records)


def main():
    p=argparse.ArgumentParser()
    for field in ('taxonomy','labels','production','origin','processing','results'):
        p.add_argument('--'+field,required=True,type=Path)
    p.add_argument('--check',action='store_true')
    p.add_argument('--live', type=Path,help='Verify a completed public readback from verify_mapping.py')
    args = p.parse_args()
    payload=build(args)
    records=payload.pop('records')
    def packed(x):
        return json.dumps(x,ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False)
    output=['// Generated by spatial/build_reference.py. Do not edit individual maps.',
            'window.STReferenceData = Object.freeze({']
    output.extend('  '+key+': '+packed(value)+',' for key,value in payload.items())
    output.append('  records: {')
    output.extend('    '+packed(name)+': '+packed(row)+',' for name,row in records.items())
    output.append('  }\n});\n')
    content='\n'.join(output)
    if args.check:
        require(PUBLIC.read_text()==content,'Reference layer metadata is stale')
    else:
        PUBLIC.write_text(content)
    print(Counter(r['status'] for r in records.values()))
    print('Supported native observations',sum(sum(r.get('counts',[])) for r in records.values()))


if __name__=='__main__':
    main()
