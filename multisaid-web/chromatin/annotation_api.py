#!/usr/bin/env python3
"""Build and serve an indexed, read-only projection of the native ChIP/CUT annotation TSVs."""
import argparse
from concurrent.futures import ProcessPoolExecutor
import csv
import gzip
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import sqlite3
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs, urlsplit
import zlib

CATALOG_SHA = '0dfdbd87b1ff268257b07a246cdabb3ddbf8e9525af49d288b8924c7e4625dc2'
PATH = '/api/chromatin/annotations'
CHROMOSOMES = json.loads(Path(__file__).with_name('reference_sizes.json').read_text())['chromosomes']
PAGE_SIZE = 80
MAX_SPAN = 500000
FLAGS = [('promoter_overlap', 'Promoter'), ('exon', 'Exon'), ('intron', 'Intron'),
         ('five_prime_UTR', '5′ UTR'), ('three_prime_UTR', '3′ UTR'), ('intergenic', 'Intergenic')]
EVIDENCE = Path(__file__).resolve().parents[1] / 'assets' / 'chip-evidence'


def digest(path):
    h = sha256()
    with path.open('rb') as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def registry(root):
    catalog = root / 'catalog/files.tsv.gz'
    if digest(catalog) != CATALOG_SHA:
        raise ValueError('Unexpected release catalog SHA-256')
    records = {}
    with gzip.open(catalog, 'rt') as f:
        for row in csv.DictReader(f, delimiter='\t'):
            path = row['stored_relative_path']
            if path.startswith('data/annotations/peaks/') and path.endswith('.annotated.tsv.gz'):
                exp = row['experiment']
                if (not re.fullmatch(r'EXP__[\w.-]+', exp) or exp in records or
                        path != f'data/annotations/peaks/{exp}.annotated.tsv.gz'):
                    raise ValueError('Invalid annotation catalog identity')
                records[exp] = {'experiment': exp, 'assembly': row['assembly'], 'sha256': row['stored_sha256'],
                                'size': int(row['stored_size']), 'path': path}
    if len(records) != 324:
        raise ValueError('Incomplete native annotation catalog')
    return records


def add_block(db, chrom, first, high, lines):
    db.execute('INSERT INTO block VALUES(?,?,?,?)',
               (chrom, first, high, zlib.compress(b'\n'.join(lines), 1)))


def build_one(args):
    root, out, rec, annotation = args
    key = rec['experiment']
    source = root / rec['path']
    if source.stat().st_size != rec['size'] or digest(source) != rec['sha256']:
        raise ValueError(f'Native annotation size or digest mismatch: {key}')
    dst = out / (key + '.sqlite3')
    db = sqlite3.connect(dst)
    try:
        db.execute('PRAGMA journal_mode=OFF')
        db.execute('PRAGMA synchronous=OFF')
        db.execute('CREATE TABLE block (chrom TEXT, first_start INTEGER, max_end INTEGER, payload BLOB)')
        n = missing = 0
        prefix = key.encode() + b'_'
        fields = ('experiment_id', 'chrom', 'start', 'end', 'peak_id', 'summit', 'nearest_gene_available',
                  'nearest_gene', 'nearest_gene_ensembl_id', 'nearest_gene_strand', 'signed_distance_to_tss')
        with gzip.open(source, 'rb') as f:
            header = f.readline().rstrip(b'\r\n').decode().split('\t')
            positions = [header.index(k) for k in fields]
            flags = [header.index(k) for k, _ in FLAGS]
            chrom = b''
            lines = []
            first = high = 0
            for raw in f:
                values = raw.rstrip(b'\r\n').split(b'\t')
                eid, contig, left, right, pid, summit, has_gene, gene, gene_id, strand, distance = (
                    values[i] for i in positions)
                lo, hi = int(left), int(right)
                if eid != prefix[:-1] or not pid.startswith(prefix) or lo < 0 or hi <= lo:
                    raise ValueError(f'Invalid native row {n+1} in {key}')
                if not lines or contig != chrom or len(lines) == 512:
                    if lines:
                        add_block(db, chrom.decode(), first, high, lines)
                    chrom, first, high, lines = contig, lo, hi, []
                first = min(first, lo)
                high = max(high, hi)
                mask = sum(1 << j for j, idx in enumerate(flags) if values[idx] == b'True')
                if has_gene == b'False':
                    gene = gene_id = strand = distance = b''
                    missing += 1
                elif has_gene != b'True':
                    raise ValueError(f'Invalid gene availability in {key}')
                lines.append(b'\t'.join((left, right, pid[len(prefix):], summit, gene, gene_id, strand,
                                         distance, str(mask).encode())))
                n += 1
        if lines:
            add_block(db, chrom.decode(), first, high, lines)
        if (n, missing) != (annotation['peakCount'], annotation['missingNearestGene']):
            raise ValueError(f'Peak or missing-gene totals disagree in {key}')
        db.execute('CREATE INDEX pos ON block (chrom,first_start)')
        db.commit()
    finally:
        db.close()
    return key, {**rec, 'rows': n, 'missingNearestGene': missing, 'indexSHA': digest(dst)}


def build(root, out, workers):
    records = registry(root)
    counts = {}
    for f in sorted(EVIDENCE.glob('GSE*.json')):
        for key, info in json.loads(f.read_text())['experiments'].items():
            if key in counts or info['annotation']['sha256'] != records[key]['sha256']:
                raise ValueError('Annotation summary does not match release catalog')
            counts[key] = info['annotation']
    if records.keys() != counts.keys():
        raise ValueError('Experiment count manifest does not match release')
    if out.exists():
        serve_registry(root, out)
        print(f'{out} already contains the verified release')
        return
    out.parent.mkdir(parents=True, exist_ok=True)
    # Publish all 324 projections and their manifest together. A concurrent writer
    # cannot replace an existing nonempty release directory.
    with TemporaryDirectory(dir=out.parent, prefix='annotations-build-') as temp:
        staged = Path(temp) / 'index'
        staged.mkdir(mode=0o700)
        jobs = [(root, staged, rec, counts[key]) for key, rec in records.items()]
        with ProcessPoolExecutor(max_workers=workers) as pool:
            completed = dict(pool.map(build_one, jobs))
        manifest = {'sourceCatalogSHA': CATALOG_SHA, 'experiments': completed, 'version': 1}
        (staged / 'manifest.json').write_text(json.dumps(manifest, sort_keys=True, separators=(',', ':')))
        os.rename(staged, out)
    print(f'{len(completed)} native experiment hashes verified; {sum(x["rows"] for x in completed.values()):,} indexed rows.')


def serve_registry(root, out):
    records = registry(root)
    manifest = json.loads((out / 'manifest.json').read_text())
    entries = manifest['experiments']
    if manifest.get('version') != 1 or manifest.get('sourceCatalogSHA') != CATALOG_SHA or entries.keys() != records.keys():
        raise ValueError('Index manifest disagrees with native catalog')
    for key, rec in records.items():
        m = entries[key]
        if any(m[k] != v for k, v in rec.items()) or digest(out / (key + '.sqlite3')) != m['indexSHA']:
            raise ValueError(f'Index verification failed: {key}')
    return entries


def query(entries, out, params):
    required = {'experiment', 'chrom', 'start', 'end'}
    if not required <= params.keys() or set(params) - required - {'q', 'offset'} or any(len(v) != 1 for v in params.values()):
        raise ValueError('Specify one experiment, chromosome, start and end')
    values = {key: value[0] for key, value in params.items()}
    key, chrom = values['experiment'], values['chrom']
    if key not in entries:
        raise KeyError('Unknown experiment')
    if not re.fullmatch(r'[a-zA-Z0-9_.-]{1,100}', chrom):
        raise ValueError('Invalid chromosome')
    def integer(s):
        if not re.fullmatch(r'[0-9]{1,10}', s):
            raise ValueError('Invalid coordinate or offset')
        return int(s)
    left, right = integer(values['start']), integer(values['end'])
    offset = integer(values.get('offset', '0'))
    term = values.get('q', '').strip()
    if not 0 < right - left <= MAX_SPAN or right > 2**31 - 1 or len(term) > 180 or (term and not term.isprintable()):
        raise ValueError('Use a half-open interval of at most 500,000 bp and a valid search term')
    assembly = entries[key]['assembly']
    limit = CHROMOSOMES[assembly].get(chrom)
    if limit is None or right > limit:
        raise ValueError('Coordinates fall outside the experiment reference assembly')
    needle = term.casefold()
    found = 0
    rows = []
    db = sqlite3.connect((out / (key + '.sqlite3')).as_uri() + '?immutable=1&mode=ro', uri=True)
    try:
        blocks = db.execute('SELECT payload FROM block WHERE chrom=? AND first_start<? AND max_end>? ORDER BY rowid',
                            (chrom, right, left))
        for (payload,) in blocks:
            for line in zlib.decompress(payload).decode().splitlines():
                start, end, name, summit, gene, gene_id, strand, distance, mask = line.split('\t')
                lo, hi = int(start), int(end)
                if lo >= right or hi <= left:
                    continue
                pid = key + '_' + name
                if needle and not any(needle in v.casefold() for v in (pid, gene, gene_id)):
                    continue
                if offset <= found < offset + PAGE_SIZE:
                    rows.append({'peakId': pid, 'name': name, 'chrom': chrom, 'start': lo, 'end': hi,
                                 'summit': int(summit) if summit and int(summit) >= 0 else None,
                                 'gene': gene or None, 'geneId': gene_id or None, 'strand': strand or None,
                                 'distance': int(distance) if distance else None,
                                 'category': ', '.join(label for i, (_, label) in enumerate(FLAGS) if int(mask) & (1 << i)) or None})
                found += 1
    finally:
        db.close()
    return {'experiment': key, 'assembly': entries[key]['assembly'], 'chrom': chrom, 'start': left, 'end': right,
            'offset': offset, 'total': found, 'next_offset': offset + PAGE_SIZE if offset + PAGE_SIZE < found else None,
            'rows': rows}


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        path = urlsplit(self.path)
        if path.path != PATH:
            self.send_error(404)
            return
        try:
            data = query(self.server.experiments, self.server.index_dir,
                         parse_qs(path.query, keep_blank_values=True, strict_parsing=True, max_num_fields=6))
            code = 200
        except (ValueError, KeyError) as e:
            data = {'error': str(e)}
            code = 404 if isinstance(e, KeyError) else 400
        except (OSError, sqlite3.Error, zlib.error):
            data, code = {'error': 'Annotation index unavailable'}, 503
        body = json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.end_headers()
        self.wfile.write(body)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['build', 'serve'])
    parser.add_argument('release', type=Path)
    parser.add_argument('index', type=Path)
    parser.add_argument('--workers', type=int, default=4)
    parser.add_argument('--port', type=int, default=8793)
    args = parser.parse_args()
    root, destination = args.release.resolve(), args.index.resolve()
    if args.action == 'build':
        build(root, destination, args.workers)
    else:
        entries = serve_registry(root, destination)
        server = ThreadingHTTPServer(('127.0.0.1', args.port), Handler)
        server.index_dir, server.experiments = destination, entries
        print(f'{len(entries)} verified annotation indexes serving at http://127.0.0.1:{args.port}', flush=True)
        server.serve_forever()


if __name__ == '__main__':
    main()
