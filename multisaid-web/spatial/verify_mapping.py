"""Read back every public layer and verify every displayed reference agreement.

With --standalone, emit a self-contained read-only verifier for streaming to
the active public host over SSH. No production files are created.
"""
import argparse
import base64
import hashlib
import http.client
import inspect
import json
from pathlib import Path
import socket
import subprocess
import time
from urllib.parse import urlencode

from audit_public_labels import fetch


def verify(sock, payload):
    data, ids, names = payload
    records = data['records']
    if len(records)!=406 or ids.keys()!=records.keys():
        raise ValueError('Roster differs')
    for name, row in records.items():
        live = fetch(sock,name,'overview-map')
        count = len(live['ids'])
        if count!=ids[name] or len(set(live['ids']))!=count:
            raise ValueError('Released identifiers changed '+name)
        if not row.get('packed'):
            print(json.dumps(dict(dataset=name,status=row['status'])),flush=True)
            continue
        if (live['axis_key']!=row['axis'] or live['kind']!='points' or
                (live.get('composition') or {}).get('matrix_sha256')!=row.get('composition')):
            raise ValueError('Released version changed '+name)
        layer = live['layers']['cell']
        if layer.get('axis') or len(layer['codes'])!=count:
            raise ValueError('Annotation axis changed '+name)
        lookup = names[name.split(':')[1]]
        totals = [0]*len(data['classes'])
        bits = base64.b64decode(row['packed'],validate=True)
        values = bytearray(count)
        for i, code in enumerate(layer['codes']):
            if row['status']=='signature':
                if code!=-1 and layer['labels'][code] not in ('Unknown','Unresolved','unresolved'):
                    raise ValueError('Previously unassigned source is now assigned '+name)
                index = (bits[i//2] >> (4*(i%2))) & 15
                if not index:
                    continue
            else:
                if not (bits[i//8] & (1<<(i%8))):
                    continue
                if code<0:
                    raise ValueError('No supporting source label '+name)
                label = lookup[layer['labels'][code]]
                index = 1+data['classes'].index(data['lineage'][label])
            totals[index-1] += 1
            values[i] = index
        if totals!=row['counts']:
            raise ValueError('Lineage totals changed '+name)
        # Verify the position-by-position result separately on the build host.
        print(json.dumps(dict(dataset=name,status=row['status'],shown=sum(totals),
                              checksum=hashlib.sha256(values).hexdigest())),flush=True)
        time.sleep(.10)


if __name__=='__main__':
    p = argparse.ArgumentParser()
    p.add_argument('socket')
    p.add_argument('--standalone',action='store_true')
    args = p.parse_args()
    payload = json.loads(subprocess.check_output(['node','-e',"""
      global.window={};
      require('./spatial-scope-metadata.js');
      require('./spatial-qc-metadata.js');
      require('./spatial-reference-data.js');
      const ids = Object.fromEntries(Object.entries(window.STScopeData).map(([k,v])=>[k,v.map]));
      process.stdout.write(JSON.stringify([window.STReferenceData,ids,window.STQuality.names]));
    """],cwd=Path(__file__).resolve().parents[1]/'shared_web/assets'))
    if args.standalone:
        print('import base64, hashlib, http.client, json, socket, time')
        print('from urllib.parse import urlencode')
        print(inspect.getsource(fetch))
        print(inspect.getsource(verify))
        print('verify('+repr(args.socket)+',json.loads('+repr(json.dumps(payload))+'))')
    else:
        verify(args.socket,payload)
