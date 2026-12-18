"""Read verified thumbnail samples from S-BIAD2376 without downloading full slides.

Archive license CC BY 4.0. Supply the archived BioStudies file listing (items
of the paginated /studies/S-BIAD2376/files endpoint) and the region identities
exported by export_spatial_microscopy.py. Keep checks private. No identity,
transform or center coordinates are inferred from the appearance of the image.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import io
import json
import math
from pathlib import Path
import re
import struct
import time

import numpy as np
import urllib3


BASE = 'https://ftp.ebi.ac.uk/biostudies/fire/S-BIAD/376/S-BIAD2376/Files/'
TIMEOUT = urllib3.Timeout(connect=15, read=90)
CLIENT = urllib3.PoolManager(timeout=TIMEOUT, maxsize=4, block=True, retries=False)


def require(valid, message):
    if not valid:
        raise ValueError(message)


def read(url, spans=None, total=None, etag=None):
    headers = {'Accept-Encoding':'identity'}
    limit = 2048
    if spans:
        headers['Range'] = 'bytes='+','.join(f'{a}-{b}' for a,b in spans)
        limit += sum(b-a+1+512 for a,b in spans)
    if etag:
        headers['If-Match'] = etag
    for attempt in range(4):
        try:
            response = CLIENT.request('GET',url,headers=headers,preload_content=False,redirect=False)
            try:
                require(response.status == (206 if spans else 200), (response.status, url))
                actual = response.headers.get('ETag')
                require(not etag or actual == etag, 'changed reference')
                data = response.read(limit+1)
                require(0 < len(data) <= limit, 'unexpected payload size')
                if not spans:
                    return data
                if len(spans)==1:
                    a,b = spans[0]
                    require(response.headers.get('Content-Range') == f'bytes {a}-{b}/{total}' and
                            len(data)==b-a+1, 'invalid source range')
                    return [data], actual
                boundary = response.headers['Content-Type'].split('boundary=')[-1].strip('"')
                parts = data.split(b'--'+boundary.encode())
                require(len(parts)==len(spans)+2 and parts[-1].startswith(b'--'), 'partial source')
                blocks = []
                for part,(a,b) in zip(parts[1:-1],spans):
                    header, body = part.split(b'\r\n\r\n',1)
                    require(f'content-range: bytes {a}-{b}/{total}'.encode() in header.lower().splitlines()
                            and len(body)==b-a+3 and body.endswith(b'\r\n'), 'invalid source strip')
                    blocks.append(body[:-2])
                return blocks, actual
            finally:
                if not response.closed:
                    response.close()
                response.release_conn()
        except (OSError, ValueError, urllib3.exceptions.HTTPError):
            if attempt==3:
                raise
            time.sleep(1+3*attempt)


def geometry(data,total):
    # Only the single-strip, uncompressed unsigned 16-bit format used by
    # this archive is supported. Reject other axes and storage layouts.
    require(data[:4] in (b'II+\x00',b'II*\x00'), 'unknown byte order')
    big = data[2]==43
    pointer, number, entry = ('Q','Q','HHQQ') if big else ('I','H','HHII')
    start, = struct.unpack_from('<'+pointer, data, 8 if big else 4)
    n, = struct.unpack_from('<'+number, data, start)
    start += struct.calcsize('<'+number)
    tags = {}
    for _ in range(n):
        tag, kind, count, val = struct.unpack_from('<'+entry, data, start)
        if count == 1 and kind in (3,4,16):
            tags[tag] = val
        start += struct.calcsize('<'+entry)
    require(struct.unpack_from('<'+pointer,data,start)[0]==0, 'unexpected additional image')
    w,h = tags[256],tags[257]
    require((tags[258],tags[259],tags[262],tags[277],tags[278],tags.get(274,1),tags.get(339,1))==
            (16,1,1,1,h,1,1) and tags[279]==2*w*h and tags[273]+tags[279]==total, 'unsupported TIFF layout')
    return w,h,tags[273]


def load(dest, record, transform, target):
    folder = dest/record['Sample_ID']
    folder.mkdir(exist_ok=True)
    require(Path(transform['path']).parent == Path(record['path']).parent, 'region mismatch')
    url = BASE+record['path']
    total = record['Size']
    payload, etag = read(url, [(0,4095)], total)
    require(etag and not etag.startswith('W/'), 'missing source revision')
    w,h,offset = geometry(payload[0], total)
    csv = read(BASE+transform['path'])
    matrix = np.loadtxt(io.BytesIO(csv))
    require(len(csv)==transform['Size'] and matrix.shape==(3,3) and np.isfinite(matrix).all()
            and np.array_equal(matrix[2],[0,0,1]) and matrix[0,1]==matrix[1,0]==0
            and all(9 < x < 10 for x in matrix.diagonal()[:2]), 'unknown transform')
    step = math.ceil(max(w,h)/target)
    receipt = dict(source=record['path'], size=total, revision=etag, width=w,height=h,
                   offset=offset, matrix=matrix.tolist(),sample=record['Sample_ID'], step=step,
                   transform_sha256=hashlib.sha256(csv).hexdigest())
    ref = folder/'reference.json'
    if ref.exists():
        require(json.loads(ref.read_text())==receipt, 'different mosaic')
    else:
        ref.write_text(json.dumps(receipt))
    return folder,receipt


def fetch(folder, receipt):
    # Fixed, centered scan lines on the native pixel grid. Mean adjacent
    # detector samples along each line. This is only a thumbnail.
    w,h,step,offset=[receipt[k] for k in ('width','height','step','offset')]
    lines = list(range(step//2,h,step))
    start = list(range(0,w,step))
    denominator = np.diff(start+[w])
    strips = []
    for i in range(0,len(lines),80):
        target = folder/(str(i)+'.npy')
        if not target.exists():
            spans = [(offset+2*w*y, offset+2*w*(y+1)-1) for y in lines[i:i+80]]
            blocks,_ = read(BASE+receipt['source'],spans,receipt['size'],receipt['revision'])
            values = np.frombuffer(b''.join(blocks),dtype='<u2').reshape(len(spans),w)
            pixels = np.add.reduceat(values, start, axis=1, dtype='float64')/denominator
            require(np.isfinite(pixels).all(), 'invalid raster')
            np.save(target, pixels.astype('float32'))
        strips.append(np.load(target, allow_pickle=False))
    array = np.vstack(strips)
    require(array.shape==(len(lines),len(start)) and array.max()>array.min(), 'invalid reference')
    dest = folder/'mosaic.npy'
    np.save(dest, array)
    return array.shape


def run(args):
    records = json.loads(args.catalog.read_text())
    samples = {json.loads(line)[1][0] for line in args.regions.read_text().splitlines()}
    images = {r['Sample_ID']:r for r in records if r.get('Target')=='DAPI'}
    matrices = {r['Sample_ID']:r for r in records if r.get('Name')=='micron_to_mosaic_pixel_transform.csv'}
    require(len(images)==len(matrices)==114 and set(images)==set(matrices), 'ambiguous sources')
    require(len(samples)==114, 'region index')
    args.dest.mkdir(exist_ok=True)
    for name in sorted(samples-images.keys()):
        print('missing region', name, flush=True)
    def process(name):
        try:
            image = images[name]
            require(re.fullmatch(r'nsatlas/merfish/[\w-]+/region_\d+/images/mosaic_DAPI_z\d+\.tif',image['path'])
                    and image['path'].split('/')[2]+'_'+image['path'].split('/')[3]==name, 'invalid image ID')
            folder, receipt = load(args.dest,image,matrices[name],args.side)
            size = '-' if args.headers else fetch(folder,receipt)
            print('ok',name,size,flush=True)
        except Exception as ex:
            print('failed',name,str(ex),flush=True)
    with ThreadPoolExecutor(max_workers=4) as pool:
        order = sorted(samples&images.keys(),key=lambda name:(images[name]['Size'],name))
        if args.selected:
            selected = set(args.selected.read_text().splitlines())
            require(selected <= samples & images.keys(), 'unmatched selection')
            order = [name for name in order if name in selected]
        list(pool.map(process,order))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('catalog',type=Path)
    parser.add_argument('regions',type=Path)
    parser.add_argument('dest',type=Path)
    parser.add_argument('--side',type=int,default=384)
    parser.add_argument('--headers',action='store_true')
    parser.add_argument('--selected',type=Path,help='File of matched archive region IDs, one per line')
    run(parser.parse_args())
