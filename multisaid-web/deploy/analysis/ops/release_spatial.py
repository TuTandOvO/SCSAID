"""Read the reviewed, identifier-scoped ST differential supplement.

The immutable release contains only aggregate statistics and public sample
designs. Original table identifiers and semantics are preserved.
"""
from functools import lru_cache
import gzip
import hashlib
import json
import math
from pathlib import Path

REVISION = 'st_de_20261215_01'
BASE = 'st_scientific_review_20261202_01'


@lru_cache(maxsize=1)
def archive():
    with gzip.open(Path(__file__).with_name('st-de.json.gz'), 'rt') as f:
        doc = json.load(f)
    if doc['version'] != REVISION or doc['base'] != BASE:
        raise RuntimeError('Unexpected ST supplement')
    return doc


def number(text):
    try:
        x = float(text)
        return x if math.isfinite(x) else None
    except (TypeError, ValueError):
        return None


def table(q, data):
    dataset, key = q['dataset'], q['id']
    if key not in data['records'][dataset]['tables']:
        raise KeyError('Comparison outside sample')
    info = data['tables'][key]
    cols, rows = info['columns'], info['rows']
    offset, limit = int(q.get('offset', '0')), int(q.get('limit', '20'))
    if not (0 <= offset <= 100000000 and 1 <= limit <= 2500):
        raise ValueError('Page out of range')
    effect = next((c for c in ('logFC', 'difference_log2CPM') if c in cols), '')
    fdr = 'FDR' if 'FDR' in cols else ''
    sort = q.get('sort') or fdr
    direction = q.get('direction', '')
    if (sort and sort not in cols) or direction not in ('', 'up', 'down', 'all'):
        raise ValueError('Unknown column or direction')
    filters = {k[2:]: v for k, v in q.items() if k.startswith('f_') and v}
    facets = {k: sorted({r[cols.index(k)] for r in rows if r[cols.index(k)]})
              for k in ('group', 'donor', 'site', 'condition') if k in cols}
    if filters.keys() - facets.keys():
        raise ValueError('Unknown filter')
    term = q.get('q', '').strip().casefold()
    cutoff, size = number(q.get('fdr')), number(q.get('effect'))
    if any(q.get(k) and number(q[k]) is None for k in ('fdr', 'effect')):
        raise ValueError('Invalid threshold')
    selected = []
    for r in rows:
        if term and not any(term in v.casefold() for v in r):
            continue
        if any(r[cols.index(k)] != value for k, value in filters.items()):
            continue
        if fdr and cutoff is not None and float(r[cols.index(fdr)]) > cutoff:
            continue
        if effect:
            v = float(r[cols.index(effect)])
            if abs(v) < (size or 0) or (direction == 'up' and v <= 0) or (direction == 'down' and v >= 0):
                continue
        selected.append(r)
    if sort:
        i = cols.index(sort)
        def sort_key(r):
            n = number(r[i])
            return (n is None, r[i].casefold() if n is None else n)
        selected.sort(key=sort_key, reverse=q.get('descending') == '1')
    stride = max(1, math.ceil(len(selected) / 4999))
    chart = selected[::stride] if q.get('plot', '1') == '1' else []
    return dict(version=BASE, comparison_revision=REVISION, public_admission='HOLD',
                dataset=dataset, id=key, columns=cols, rows=selected[offset:offset+limit],
                projection=cols, chart=chart, stride=stride, count=len(selected),
                examined=len(rows), testedFdr=len(rows) if fdr else 0,
                offset=offset, fdr=fdr, effect=effect, sort=sort, facets=facets)


def comparisons(q, fetch):
    if q['view'] == 'review-table' and q.get('id', '').startswith('de15-'):
        return table(q, archive())
    result = fetch(q)
    if q['view'] != 'review-index' or result.get('version') != BASE:
        return result
    data = archive()
    result['comparison_revision'] = REVISION
    if not q.get('dataset'):
        for sample in result['samples']:
            item = data['records'].get(sample['id'])
            if item:
                sample['differential_scope'] = item['scope']
                if item['tables'] and 'DEG' not in sample['available']:
                    sample['available'].append('DEG')
        return result
    if result['dataset'] != q['dataset']:
        raise ValueError('Dataset mismatch')
    item = data['records'].get(result['dataset'])
    if not item:
        return result
    deg = next(s for s in result['features'] if s['feature'] == 'DEG')
    deg.update(archived_status=deg['status'], comparison_scope=item['scope'],
               design_review=item['reason'])
    if item['tables']:
        if deg['has_usable_result'] != '1':
            deg.update(status=item['scope'], method=item['method'], limitations=item['reason'],
                       has_usable_result='1', feature_version=REVISION,
                       result_detail=item['label'])
        for key in item['tables']:
            result['options'].append(data['tables'][key]['option'])
    return result


SCOPE = 'st-scope-20261218-v1'


@lru_cache(maxsize=1)
def coverage():
    with gzip.open(Path(__file__).with_name('st-scope.json.gz'), 'rt') as f:
        doc = json.load(f)
    if doc['revision'] != SCOPE or len(doc['records']) != 406:
        raise RuntimeError('Unexpected coverage reference')
    return doc


@lru_cache(maxsize=2)
def svg_axis(dataset):
    record = coverage()['records'].get(dataset)
    if not record or not record['historical']:
        raise ValueError('No separate SVG mask')
    key = hashlib.sha256(dataset.encode()).hexdigest()[:20]
    path = Path(__file__).with_name('svg') / (key + '.json.gz')
    packed = path.read_bytes()
    if hashlib.sha256(packed).hexdigest() != record['digest']:
        raise RuntimeError('SVG archive mismatch')
    obj = json.loads(gzip.decompress(packed))
    n = record['counts']['svg']
    if (obj['dataset'] != dataset or len(set(obj['ids'])) != n or
            any(len(obj[k]) != n for k in ('ids', 'x', 'y'))):
        raise RuntimeError('Invalid SVG axis')
    ids = json.dumps(obj['ids'], ensure_ascii=False, separators=(',', ':')).encode()
    obj['axis_key'] = hashlib.sha256(ids).hexdigest()
    return obj


def svg(q):
    want_map = q['view'] == 'svg-map'
    keys = {'view', 'dataset'} if want_map else {'view', 'dataset', 'target'}
    if set(q) != keys or not q['dataset']:
        raise ValueError('Unexpected SVG query')
    obj = svg_axis(q['dataset'])
    result = dict(version=BASE, public_admission='HOLD', scope_revision=SCOPE,
                  dataset=q['dataset'], axis_key=obj['axis_key'],
                  scale='log1p counts per 10,000, using the SVG gene filter')
    if want_map:
        result.update(ids=obj['ids'], x=obj['x'], y=obj['y'])
    else:
        row = obj['values'].get(q['target'])
        if not row or len(row) != len(obj['ids']):
            raise ValueError('Missing SVG gene')
        result.update(target=q['target'], values=row)
    return result


def scoped_query(q, fetch):
    view = q['view']
    if view in {'svg-map', 'svg-gene'}:
        return svg(q)
    result = comparisons(q, fetch)
    if view not in {'review-index', 'review-metadata'} or result.get('version') != BASE:
        return result
    doc = coverage()
    result['scope_revision'] = SCOPE
    if not q.get('dataset') or view == 'review-metadata':
        key, name = ('datasets', 'dataset_id') if view == 'review-metadata' else ('samples', 'id')
        for sample in result[key]:
            s = doc['records'][sample[name]]['counts']
            sample.update(map_observations=s['map'], expression_observations=s['expression'],
                          analyzed_observations=s['map'] if s['expression'] is None else s['expression'])
        return result
    row = doc['records'][result['dataset']]
    result['scope_counts'] = row['counts']
    for f in result['features']:
        available = f['has_usable_result'] == '1'
        name = f['feature']
        if name == 'DEG':
            f['analysis_denominator'] = 'Independent biological units per comparison. See the selected design.' if available else ''
        else:
            f['analysis_denominator'] = row['notes'][name] if available else ''
    for opt in result['options']:
        if opt['feature'] == 'DEG' and opt['title'] in doc['models']:
            opt.update(doc['models'][opt['title']])
    return result


def query(q, fetch):
    import release_composition
    return release_composition.query(q, lambda p: scoped_query(p, fetch), BASE)
