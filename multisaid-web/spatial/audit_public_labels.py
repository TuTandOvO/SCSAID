"""Read the publicly admitted maps serially and summarize cell-label support.

Run over the release host's read-only analysis socket. The receipt contains
public IDs and aggregated label frequencies, never observation IDs.
"""
import argparse
from collections import Counter
import hashlib
import http.client
import json
from pathlib import Path
import re
import socket
import time
from urllib.parse import urlencode


def fetch(sock, dataset, view):
    path = '/api/review/spatial/analysis?' + urlencode(dict(dataset=dataset,view=view))
    with socket.socket(socket.AF_UNIX) as s:
        s.settimeout(90)
        s.connect(sock)
        s.sendall(('GET ' + path + ' HTTP/1.0\r\nHost: localhost\r\nAccept: application/json\r\n\r\n').encode('ascii'))
        with http.client.HTTPResponse(s) as reply:
            reply.begin()
            if reply.status != 200:
                raise ValueError((dataset, view, reply.status))
            data = json.loads(reply.read(128 << 20))
    if data.get('dataset') != dataset or data.get('access') != 'public' or data.get('public_admission') != 'public':
        raise ValueError('Published map identity or admission mismatch')
    return data


def main():
    p = argparse.ArgumentParser()
    p.add_argument('socket')
    p.add_argument('scope',type=Path)
    args = p.parse_args()
    names = re.findall(r'^    \["((?:human|mouse):[^"]+)",',args.scope.read_text(),flags=re.M)
    if len(set(names)) != 406 or len(names) != 406:
        raise ValueError('Wrong public collection')
    for name in names:
        a = fetch(args.socket,name,'overview-map')
        layer = a.get('layers',{}).get('cell',{})
        model = a.get('composition') or {}
        labels = layer.get('labels',[])
        codes = layer.get('codes',[])
        axis = layer.get('axis') or a
        if codes and (len(axis['ids']) != len(codes) or len(set(axis['ids'])) != len(codes)
                      or min(codes) < -1 or max(codes) >= len(labels)):
            raise ValueError('Invalid annotation axis on '+name)
        counts = Counter(labels[i] if i >= 0 else '' for i in codes)
        print(json.dumps(dict(dataset=name,axis=a.get('axis_key'),revision=a.get('composition_revision'),
                              digest=model.get('matrix_sha256'),method=model.get('method'),
                              counts=counts,labels=labels,notes=a.get('notes',{}).get('cell'),
                              kind=a.get('kind'),units=a.get('unit')),ensure_ascii=True),flush=True)
        time.sleep(.12)


if __name__ == '__main__':
    main()
