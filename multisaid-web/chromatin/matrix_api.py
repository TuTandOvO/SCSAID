"""Read-only full-matrix API for the checksum-pinned ChIP/CUT analysis release.

Install duckdb==1.4.3 and run: python matrix_api.py ANALYSIS_RESULTS_DIRECTORY
The directory must contain output_manifest.tsv, tables/{experiments,group_samples}.tsv,
matrices/*.parquet and gene_matrices/*.parquet from analysis_results_20261008.
Only columns belonging to the chosen experiment and at most 50 rows are served.
"""
import argparse
import csv
from hashlib import sha256
import json
import logging
from pathlib import Path
import re
from urllib.parse import parse_qs
from wsgiref.simple_server import make_server

import duckdb

PIN = '25c052ceb41c136eb2a3ed388b80d10b870142b408a12f510887fc23f1fe8006'
PATH = '/api/chromatin/matrix'
PAGE = 50
REGION_AXIS = ('region_id', 'chrom', 'start', 'end')
GENE_AXIS = ('gene_ensembl_id', 'gene_symbol', 'chrom', 'gene_start', 'gene_end', 'gene_strand')


def rows(path):
    with path.open(encoding='utf-8', newline='') as handle:
        return list(csv.DictReader(handle, delimiter='\t'))


def file_hash(path):
    with path.open('rb') as handle:
        digest = sha256()
        for block in iter(lambda: handle.read(1 << 20), b''):
            digest.update(block)
        return digest.hexdigest()


def identifier(name):
    return '"' + name.replace('"', '""') + '"'


class RequestError(Exception):
    def __init__(self, message, status='400 Bad Request'):
        super().__init__(message)
        self.status = status


def parse(raw):
    if len(raw) > 2000:
        raise RequestError('Query is too long.')
    try:
        pairs = parse_qs(raw, keep_blank_values=True, strict_parsing=True, max_num_fields=7, errors='strict')
    except (ValueError, UnicodeError) as exc:
        raise RequestError('Invalid query.') from exc
    if set(pairs) - {'experiment', 'kind', 'offset', 'q', 'chrom', 'start', 'end'} or any(len(v)!=1 for v in pairs.values()):
        raise RequestError('Unexpected or repeated parameter.')
    args = {k: v[0] for k, v in pairs.items()}
    if not args.get('experiment') or args.get('kind') not in {'regions','genes'}:
        raise RequestError('Provide an experiment and either regions or genes.')
    if not re.fullmatch(r'[0-9]{1,9}', args.get('offset','0')):
        raise RequestError('Invalid matrix offset.')
    interval = {'chrom','start','end'} & set(args)
    if interval:
        if interval != {'chrom','start','end'} or not re.fullmatch(r'[A-Za-z0-9_.-]{1,100}', args['chrom']):
            raise RequestError('Provide chrom, start and end together.')
        if not all(re.fullmatch(r'[0-9]{1,10}', args[k]) for k in ('start','end')):
            raise RequestError('Invalid interval.')
        if not 0 <= int(args['start']) < int(args['end']) <= 2_147_483_647:
            raise RequestError('Invalid half-open interval.')
    if 'q' in args and (args['kind'] != 'genes' or not 1 <= len(args['q'].strip()) <= 128 or
                        any(ord(c) < 32 for c in args['q'])):
        raise RequestError('Use a gene symbol or Ensembl ID of 1–128 characters.')
    return args


class Matrices:
    def __init__(self, root):
        self.root = root.resolve(strict=True)
        manifest = self.root / 'output_manifest.tsv'
        if file_hash(manifest) != PIN:
            raise ValueError('Unrecognized analysis release manifest')
        known = {r['path']:r for r in rows(manifest)}

        def verified(rel):
            p = self.root / rel
            if p.stat().st_size != int(known[rel]['bytes']) or file_hash(p) != known[rel]['sha256']:
                raise ValueError(f'Release verification failed for {rel}')
            return p

        groups = {}
        experiments = {r['experiment_id']: r for r in rows(verified('tables/experiments.tsv'))}
        self.experiments = {}
        for lib in rows(verified('tables/group_samples.tsv')):
            group, key, gsm = lib['group_id'], lib['experiment_id'], lib['gsm']
            if not re.fullmatch(r'GROUP__[A-Za-z0-9_]+', group) or not re.fullmatch(r'GSM\d+', gsm):
                raise ValueError('Unexpected experiment or library identifier')
            e = experiments[key]
            if lib['target'] != e['target'] or lib['assembly'] != e['assembly'] or lib['gse'] != e['gse']:
                raise ValueError(f'Library identity mismatch for {gsm}')
            rec = self.experiments.setdefault(key, {'group':group, 'samples':{}})
            if rec['group'] != group or gsm in rec['samples']:
                raise ValueError(f'Duplicate matrix association: {gsm}')
            rec['samples'][gsm] = lib['count_unit']
            batch = groups.setdefault(group, {'samples':set(), 'experiments':set()})
            batch['samples'].add(gsm)
            batch['experiments'].add(key)
        if len(experiments) != 324 or len(groups) != 30 or set(self.experiments) != set(experiments):
            raise ValueError('Incomplete experiment catalog')
        for key, doc in experiments.items():
            if set(doc['gsms'].split(',')) != set(self.experiments[key]['samples']):
                raise ValueError(f'Matrix libraries disagree with source experiment {key}')
        self.db = duckdb.connect(':memory:', config={'threads':1,'memory_limit':'320MB'})
        self.files = {}
        self.totals = {}
        for group, units in groups.items():
            rg = ('matrices', ('counts','normalized'), REGION_AXIS, units['samples'])
            gn = ('gene_matrices', ('promoter_peak_signal','distance_weighted_peak_score'), GENE_AXIS, units['experiments'])
            for kind,(folder,kinds,axis,measures) in (('regions',rg),('genes',gn)):
                pair = []
                sizes = []
                for typ in kinds:
                    p = verified(f'{folder}/{group}.{typ}.parquet')
                    schema = self.db.execute('DESCRIBE SELECT * FROM read_parquet(?)', [str(p)]).fetchall()
                    columns = {field[0] for field in schema}
                    expect = set(axis) | measures
                    if kind == 'genes':
                        expect.add('gene_type')
                    if columns != expect:
                        raise ValueError(f'Matrix axes disagree with catalog: {p.name}')
                    pair.append(str(p))
                    sizes.append(self.db.execute('SELECT count(*) FROM read_parquet(?)', [str(p)]).fetchone()[0])
                if sizes[0] != sizes[1] or sizes[0] == 0:
                    raise ValueError(f'Incomplete paired matrix: {group}')
                self.files[(group,kind)] = pair
                self.totals[(group,kind)] = sizes[0]

    def query(self, args):
        key, kind, offset = args['experiment'], args['kind'], int(args.get('offset',0))
        if key not in self.experiments:
            raise RequestError('Unknown experiment.', '404 Not Found')
        rec = self.experiments[key]
        pair = self.files[(rec['group'],kind)]
        samples = sorted(rec['samples'])
        is_gene = kind == 'genes'
        axis = GENE_AXIS if is_gene else REGION_AXIS
        measures = [key] if is_gene else samples
        predicates, params = [], []
        if 'chrom' in args:
            lo, hi = ('gene_start','gene_end') if is_gene else ('start','end')
            predicates.extend(['chrom = ?', f'{identifier(lo)} < ?', f'{identifier(hi)} > ?'])
            params.extend([args['chrom'], int(args['end']), int(args['start'])])
        if 'q' in args:
            predicates.append('(lower(gene_symbol) = lower(?) OR lower(gene_ensembl_id) = lower(?))')
            params.extend([args['q'].strip()] * 2)
        where = ' WHERE ' + ' AND '.join(predicates) if predicates else ''
        if where:
            total = self.db.execute('SELECT count(*) FROM read_parquet(?)' + where, [pair[0],*params]).fetchone()[0]
        else:
            total = self.totals[(rec['group'],kind)]
        projection = ','.join(identifier(x) for x in (*axis,*measures))
        sql = f'SELECT {projection} FROM read_parquet(?)' + where + ' LIMIT ? OFFSET ?'
        batches = [self.db.execute(sql, [p,*params,PAGE,offset]).fetchall() for p in pair]
        if len(batches[0]) != len(batches[1]) or len(batches[0]) != min(PAGE,max(total-offset,0)):
            raise RuntimeError('Paired matrix pages differ')
        n = len(axis)
        results = []
        for a,b in zip(*batches):
            if a[:n] != b[:n]:
                raise RuntimeError('Paired matrix coordinates differ')
            results.append([*a[:n], *(v for pair_values in zip(a[n:],b[n:]) for v in pair_values)])
        if is_gene:
            columns = ['Ensembl ID','Symbol','Chrom','Start','End','Strand','Promoter peak signal','Distance-weighted peak score']
            units = 'Maximum promoter peak signal and within-experiment distance-weighted peak score.'
        else:
            columns = ['Region','Chrom','Start','End', *(x for s in samples for x in (s+' counts',s+' CPM'))]
            units = ', '.join(s+': '+rec['samples'][s] for s in samples)+'; CPM per million usable reads or fragments.'
        return {'experiment':key,'kind':kind,'offset':offset,'limit':PAGE,'total':total,
                'next_offset':offset+len(results) if offset+len(results)<total else None,
                'samples':samples,'columns':columns,'units':units,'rows':results}


def application(matrices):
    def serve(env, response):
        method = env.get('REQUEST_METHOD')
        try:
            if env.get('PATH_INFO') != PATH:
                raise RequestError('Unknown resource.', '404 Not Found')
            if method not in {'GET','HEAD'}:
                raise RequestError('This endpoint is read-only.', '405 Method Not Allowed')
            content = matrices.query(parse(env.get('QUERY_STRING','')))
            status = '200 OK'
        except RequestError as exc:
            content, status = {'error':str(exc)}, exc.status
        except (duckdb.Error, RuntimeError):
            logging.exception('Verified matrix query failed')
            content,status = {'error':'The requested matrix is temporarily unavailable.'},'503 Service Unavailable'
        body = json.dumps(content, separators=(',',':'), allow_nan=False).encode()
        headers = [('Content-Type','application/json; charset=utf-8'),('Content-Length',str(len(body))),
                   ('Cache-Control','no-store'),('X-Content-Type-Options','nosniff')]
        if status.startswith('405'):
            headers.append(('Allow','GET, HEAD'))
        response(status, headers)
        return [] if method == 'HEAD' else [body]
    return serve


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('root',type=Path)
    cli.add_argument('--port',type=int,default=8792)
    args = cli.parse_args()
    mats = Matrices(args.root)
    with make_server('127.0.0.1',args.port,application(mats)) as server:
        print(f'Verified all {len(mats.files)*2} matrices. Listening on 127.0.0.1:{args.port}', flush=True)
        server.serve_forever()
