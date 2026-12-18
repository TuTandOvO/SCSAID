"""Offline public-contract regression with captured metadata and real native coordinates."""
import argparse
import csv
import gzip
from hashlib import sha256
import json
from pathlib import Path
import sys


def run(root, stage, audit):
    sys.path.insert(0, str(stage.resolve()))
    import release_composition as c
    import release_spatial as spatial
    meta = {a['dataset']:a for a in (json.loads(f.read_bytes()) for f in (root/'q/cat').glob('*.json'))}
    archive = {a['id']:a for a in map(json.loads, (audit/'site.jsonl').open())}
    assert len(meta)==406 and meta.keys()==archive.keys()
    registry = c.registry()
    assert len(registry)==209
    overview = json.loads(next((root/'q').glob('*overview-index.json')).read_bytes())
    old = {r['dataset']:r for r in overview['objects']}
    assert old.keys()==meta.keys()
    samples = []
    for d, a in meta.items():
        row = dict(dataset=d,passed=False)
        if d not in registry:
            assert a['scope_counts']==spatial.coverage()['records'][d]['counts']
            assert all(t['feature']!='Cell-type Mapping' or 'scSAID reference label transfer' not in t['method']
                       for t in a['features'])
            row.update(change='unchanged',passed=True)
        else:
            entry = registry[d]
            info = entry['info']
            key = entry['key']
            before = a['scope_counts']
            assert before==spatial.coverage()['records'][d]['counts']
            c.update_index(a,entry)
            assert len(a['features'])==18
            for field in ('svg','svgOverlap','expression','domain','map','rank','pathway'):
                assert before[field]==a['scope_counts'][field]
            counts = a['scope_counts']
            assert counts['named']==info['resolved'] and counts['named']+counts['unresolved']==counts['cell']
            assert counts['lowConfidence'] is None and counts['lowNamed'] is None
            if info['kind']!='cell':
                assert counts['abundanceSource']==info['source_rows'] and counts['abundanceStatus']==info['method']
                if d == 'human:GSE312129:SSC1':
                    assert (counts['cell'],counts['abundanceSource'],counts['abundance'],counts['named'])==(737,678,495,279)
            b = c.tables(d)
            mapping = b['mapping'][1:]
            paired = {r[0]:r[4] for r in mapping}
            assert len(paired)==info['rows'] and sum(x!='unresolved' for x in paired.values())==info['resolved']
            pooled = info['scale'] in ('grid32um','connected_visium_pool')
            if pooled:
                with gzip.open(root/'hpc/native'/key/'observations.tsv.gz','rt') as stream:
                    axis = [r[:3] for r in csv.reader(stream,delimiter='\t')][1:]
            else:
                axis = mapping
            ids = [r[0] for r in axis]
            assert len(set(ids))==len(ids)==before['map']
            assert sha256('\n'.join(sorted(ids)).encode()).hexdigest()==archive[d]['idh'], d
            # Deliberately reverse the native ID order to detect positional joins.
            response = dict(dataset=d,ids=ids[::-1],x=[float(r[1]) for r in reversed(axis)],
                            y=[float(r[2]) for r in reversed(axis)],layers={'fine':{}},notes={})
            c.update_map(response,entry)
            grid = response['layers']['cell']
            assert bool(grid.get('axis')) == pooled
            target = grid.get('axis',response)['ids']
            assert all(paired[i]==grid['labels'][j] for i,j in zip(target,grid['codes'],strict=True))
            assert ('niche' in response['layers']) == bool(info['niche_count'])
            assert ('niche' in b)==bool(info['niche_count'])
            if 'niche' in b:
                assignments = {r[0]:r[2] for r in b['niche'][1:]}
                layer=response['layers']['niche']
                assert all(assigned==assignments.get(i) for i,assigned in zip(target,
                    (layer['labels'][j] if j>=0 else None for j in layer['codes']),strict=True))
            if info['kind']!='cell':
                assert 'fine' not in response['layers']
                supported={r[0] for r in mapping if r[3]=='1'}
                assert len(supported)==info['supported']
                if supported:
                    payload=c.selected(dict(view='composition',dataset=d),entry,spatial.BASE)
                    weights=payload['sources'][0]
                    assert weights['lineages']==info['valid_features']
                    assert {r[0] for r in weights['rows']}==supported
                    if 'niche' in b:
                        assert set(assignments)<=supported
            opts = {o['id'] for o in a['options']}
            for oid, route in entry['routes'].items():
                q = dict(dataset=d,id=oid,view='review-table',limit='3')
                if not route:
                    assert oid not in opts
                    try:
                        c.query(q,None,spatial.BASE)
                    except ValueError:
                        continue
                    raise AssertionError('Superseded table returned')
                assert oid in opts
                ans=c.query(q,None,spatial.BASE)
                assert ans['count']==len(b[route])-1 and 0<len(ans['rows'])<=3
            row.update(change=info['method'],scale=info['scale'],rows=info['rows'],supported=info['supported'],
                       resolved=info['resolved'],niche=info['niche_count'],edges=info['edges'],
                       matrix_sha256=info['matrix_sha256'],passed=True)
        samples.append(row)
        print(json.dumps(row,ensure_ascii=False),flush=True)
    print(json.dumps(dict(total=len(samples),passed=sum(z['passed'] for z in samples),changed=len(registry))))


if __name__ == '__main__':
    p=argparse.ArgumentParser()
    for name in ('root','stage','audit'):
        p.add_argument(name,type=Path)
    a=p.parse_args()
    run(a.root,a.stage,a.audit)
