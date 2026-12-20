"""Build donor-level S-BIAD2376 references, never an overlay or an ROI.

Pass the archive /files?offset=0&limit=19 JSON (or all pages as an array) and
a scratch directory outside the release tree. Add --fetch to retrieve missing
ranges. Inspect the candidates/ images for labels, annotations and identifiers.
For publication pass --reviewed with a JSON object mapping each approved
filename to its candidate WebP SHA-256. Only exact matches are staged under
assets/st-adjacent/. Copy the printed slide table into spatial-adjacent.js.

Source: https://doi.org/10.6019/S-BIAD2376 (Restrepo and Ji, CC BY 4.0).
NDPI SourceLens values: https://openslide.org/formats/hamamatsu/
"""
import argparse
import hashlib
from http.client import HTTPSConnection, HTTPException
import json
from pathlib import Path
import re
import struct
import subprocess
import sys

from PIL import Image


BASE = '/biostudies/fire/S-BIAD/376/S-BIAD2376/Files/nsatlas/histology/'
SINGLE = re.compile(r'(D\d{3})(?:_\d+-\d+)?\.ndpi')

# A grouped scan can list one donor and still contain several tissue pieces.
# Approve the archive tuple as a whole. Never assign pieces by file name.
GROUPED = {
    'D041-D043_mohs.ndpi': (['D042'], 324924026),
    'D048-D142_panniculectomy.ndpi': (['D048', 'D084', 'D086', 'D119', 'D141', 'D142'], 184400596),
    'D134-D143-D173_mohs.ndpi': (['D134', 'D143', 'D173'], 267358412),
}


def require(ok, field):
    if not ok:
        raise ValueError(field)


def slides(metadata):
    records = metadata['items'] if isinstance(metadata, dict) else metadata
    items = {}
    for row in records:
        if row.get('Type') != 'H&E':
            continue
        name = row['Name']
        donors = row['DonorIDs'].strip('"').split(',')
        require(row['file_owner'] == 'S-BIAD2376' and name not in items and
                re.fullmatch(r'[a-zA-Z0-9_-]+\.ndpi', name) and
                row['path'] == 'nsatlas/histology/' + name, 'slide path')
        require(all(re.fullmatch('D[0-9]{3}', d) for d in donors) and
                len(set(donors)) == len(donors), 'donor list')
        if match := SINGLE.fullmatch(name):
            require([match[1]] == donors, 'donor identity')
        else:
            require(GROUPED.get(name) == (donors, int(row['Size'])), 'grouped slide identity')
        items[name] = (donors, int(row['Size']))
    require(len(items) == 19, 'incomplete histology manifest')
    require(set(GROUPED) <= items.keys(), 'incomplete group list')
    return items


class Slide:
    def __init__(self, name, size, directory, client):
        self.name, self.size, self.root, self.client = name, size, directory, client

    def part(self, label, offset, length):
        require(0 <= offset < offset + length <= self.size and length <= 2_000_000, 'range')
        path = self.root / (self.name + '.' + label)
        if path.exists() and path.stat().st_size == length:
            return path.read_bytes()
        if self.client is None:
            raise FileNotFoundError(label)
        span = f'{offset}-{offset+length-1}'
        self.client.request('GET', BASE+self.name, headers={'Range': 'bytes='+span})
        reply = self.client.getresponse()
        require(reply.status == 206 and reply.getheader('Content-Range') ==
                f'bytes {span}/{self.size}' and reply.length == length, 'partial response')
        buf = reply.read(length)
        require(len(buf) == length, 'truncated result')
        path.write_bytes(buf)
        return buf

    def directory(self, index, pos):
        key = f'ifd{index}'
        n, = struct.unpack('<H', self.part(key+'n', pos, 2))
        require(8 <= n <= 100, 'TIFF entries')
        buf = self.part(key, pos+2, 12*n+4)
        tags = {t: v for t, _, count, v in struct.iter_unpack('<HHII', buf[:-4]) if count == 1}
        tags[65421] = struct.unpack('<f', struct.pack('<I', tags[65421]))[0]
        return tags, struct.unpack('<I', buf[-4:])[0]

    def thumbnail(self):
        magic, pos = struct.unpack('<4sI', self.part('header', 0, 8))
        require(magic == b'II*\0' and self.size < 2**32, 'unsupported TIFF')
        # Only read directory entries, never their comment or label fields.
        # Require a small positive-magnification level before the macro.
        for i in range(5):
            tags, following = self.directory(i, pos)
            if tags[65421] < 0:
                require(tags[65421] == -1 and i >= 2, 'missing macro boundary')
                break
            require(tags[65421] > 0 and following > pos, 'invalid level')
            small, end, pos = tags, pos, following
        else:
            raise ValueError('unexpected pyramid')
        w, h, start, count = (small[k] for k in (256, 257, 273, 279))
        require(small[65421] in (0.3125, 1.25) and small[65424] == 0 and 0 < w <= 5600 and
                0 < h <= 3500 and small[259] == 7 and small[262] == 6 and
                small[277] == 3 and small[278] == h and
                self.size*.95 < start < start+count <= end, 'not a tissue thumbnail')
        jpg = self.part('thumb.jpg', start, count)
        require(jpg.startswith(b'\xff\xd8') and jpg.endswith(b'\xff\xd9'), 'incomplete JPEG')
        path = self.root / (self.name + '.thumb.jpg')
        with Image.open(path) as image:
            require(image.size == (w, h) and image.mode == 'RGB', 'unexpected JPEG geometry')
            image.load()
        dims = ['720','0'] if w >= h else ['0','720']
        # No source EXIF, XMP, comments, profiles or label images.
        data = subprocess.check_output(['cwebp', '-quiet', '-metadata', 'none', '-resize',
                                        *dims, '-m', '6', '-q', '86', str(path), '-o', '-'])
        require(data[:4] == b'RIFF' and data[8:16] == b'WEBPVP8 ', 'unexpected WebP')
        return data


def main(args):
    approved = json.loads(args.reviewed.read_text()) if args.reviewed else {}
    records = slides(json.loads(args.manifest.read_text()))
    dest = args.root / 'assets' / 'st-adjacent'
    candidates = args.root / 'candidates'
    candidates.mkdir(exist_ok=True, parents=True)
    client = HTTPSConnection('ftp.ebi.ac.uk', timeout=35) if args.fetch else None
    verified = set()
    for name, (donors, size) in records.items():
        entry = [name, size, donors]
        if SINGLE.fullmatch(name) or name in GROUPED:
            try:
                output = Slide(name, size, args.root, client).thumbnail()
                sha = hashlib.sha256(output).hexdigest()
                (candidates / (name + '.webp')).write_bytes(output)
                if approved.get(name) == sha:
                    dest.mkdir(exist_ok=True, parents=True)
                    (dest / (sha + '.webp')).write_bytes(output)
                    entry.append(sha)
                    verified.add(name)
            except (OSError, HTTPException, ValueError, KeyError, subprocess.CalledProcessError) as exc:
                if client:
                    client.close()
                print(name, 'links only', str(exc), file=sys.stderr)
        print('    ' + json.dumps(entry) + ',')
    if client:
        client.close()
    require(verified == set(approved), 'absent or changed reviewed image')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('manifest', type=Path)
    parser.add_argument('root', type=Path)
    parser.add_argument('--fetch', action='store_true')
    parser.add_argument('--reviewed', type=Path)
    main(parser.parse_args())
