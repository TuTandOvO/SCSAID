"""One verified matrix per dataset. Historical label fields never reach the public renderer."""
import gzip
import hashlib
import json
from functools import lru_cache
from pathlib import Path

REVISION = 'st-composition-20261218-v1'
ROOT = Path(__file__).resolve().parent
MAP, DECONV = 'Cell-type Mapping', 'Deconvolution'
NICHE, NEIGHBOR, CCI = 'Niche Discovery', 'Neighborhood Enrichment', 'Spatial CCI'
SCALES = {'native_cell':'cells', 'native_visium':'spots', 'grid32um':'32 µm grids',
          'connected_visium_pool':'adjacent spot pools'}
SIGNAL = {'cell2location_prior10':'Project cell2location posterior median (q50)',
          'ganier_cell2location':'Author cell2location marginal fifth percentile (q05)',
          'legacy_comparable':'Study-balanced NNLS relative RNA contribution',
          'candidate':'Robust NNLS relative RNA contribution',
          'none':'No validated composition model',
          'corrected_centroids':'Corrected scSAID centroid matching'}


@lru_cache(maxsize=1)
def registry():
    with gzip.open(ROOT/'st-composition.json.gz','rt') as stream:
        data = json.load(stream)
    if data['revision'] != REVISION or len(data['records']) != 209:
        raise ValueError('Composition release mismatch')
    return data['records']


@lru_cache(maxsize=2)
def tables(dataset):
    meta = registry()[dataset]
    key = hashlib.sha256(dataset.encode()).hexdigest()[:20]
    blob = (ROOT/'composition'/(key+'.json.gz')).read_bytes()
    if meta['key'] != key or hashlib.sha256(blob).hexdigest() != meta['digest']:
        raise ValueError('Composition digest mismatch')
    obj = json.loads(gzip.decompress(blob))
    if obj['dataset'] != dataset or obj['revision'] != REVISION:
        raise ValueError('Composition sample mismatch')
    return obj['tables']


def status(info):
    return {MAP:True, NICHE:bool(info['niche_count']), NEIGHBOR:bool(info['edges'] >= 10 and info['supported']),
            **({CCI:True} if info['kind']=='cell' else {DECONV:bool(info['supported'])})}


def coverage(info):
    n, m = info['rows'], info['supported']
    unit = SCALES[info['scale']]
    signal = SIGNAL[info['method']]
    edges = f"{info['eligible']:,} eligible {unit}, {info['endpoints']:,} with neighbors and {info['edges']:,} undirected edges."
    counts = f"{m:,} of {n:,} {unit} supported."
    if info.get('source_rows',n) != n:
        counts += f" Source fit used {info['source_rows']:,} {unit} before matching to this map."
    notes = {MAP:f"{info['resolved']:,} of {n:,} {unit} assigned. {n-info['resolved']:,} unresolved.",
             NICHE:f"{info['niche_count']:,} {unit} assigned to local niches. {signal}.",
             NEIGHBOR:edges}
    if info['kind']=='cell':
        notes[CCI] = edges+' Directed ligand–receptor co-detection is exploratory.'
    else:
        notes[DECONV] = counts+' '+signal+'.'
    return notes


def update_index(response, meta):
    info = meta['info']
    cell = info['kind']=='cell'
    signal = SIGNAL[info['method']]
    notes = coverage(info)
    response.update(composition=info,composition_revision=REVISION)
    current = {o['id']:[o['feature'],o['title']] for o in response['options']}
    if current != meta['options']:
        raise ValueError('Underlying ST option identifiers have changed')
    result = []
    for opt in response['options']:
        route = meta['routes'].get(opt['id'])
        if route == '':
            continue
        if route:
            opt.update(note=signal,composition_revision=REVISION)
            if route == 'weights':
                opt.update(title='Deconvolution')
            if route in ('summary','markers','mapping','niche','lr','pairs','weights','tested'):
                opt.update(status='reviewed_composition')
        result.append(opt)
    result.extend(meta.get('extra',[]))
    response['options'] = result
    available = status(info)
    methods = {MAP: signal, DECONV: signal,
               NEIGHBOR: 'Within-sample label permutations on the corrected cell graph' if cell else
               'Pearson correlation across the two orientations of supported edges. '+signal,
               NICHE: 'Local composition of corrected cell labels' if cell else
               'One-ring mean composition, square-root transformation and within-section K-means. '+signal,
               CCI: 'Directed neighbor co-detection using the corrected cell graph'}
    caution = 'Exploratory reference prediction. Unresolved cells remain unassigned.' if cell else (
        'Relative RNA contributions on shared genes are not cell fractions.' if info['kind']=='rna' else
        'Dominance uses a relative signal index. Marginal posterior summaries do not define a joint posterior or measured proportions.')
    for feature in response['features']:
        name = feature['feature']
        if name not in available:
            continue
        usable = available[name]
        limit = caution
        if name == NICHE:
            limit = info['niche_reason'] or ('Local, descriptive groups. Marker rankings compare pooled expression within this section. '+caution)
        if name == NEIGHBOR:
            limit = info['graph_rule']+'. '+('Null scores describe label shuffling.' if cell else
                    'Associations are descriptive, without a test for enrichment or direct contact.')
        if name == CCI:
            limit = 'Candidate interactions, without causal or physical-contact inference.'
        if not info['supported']:
            limit = info['reason']
        feature.update(method=methods[name], limitations=limit, analysis_denominator=notes[name] if usable else '',
                       result_detail=info['reason'],feature_version=REVISION,
                       observation_unit={'native_cell':'cell','native_visium':'spot',
                                         'grid32um':'32 µm grid','connected_visium_pool':'spot pool'}[info['scale']],
                       has_usable_result='1' if usable else '0', within_file_selector='')
        feature['status'] = ('unresolved' if name==MAP and not info['resolved'] else 'reviewed_composition') if usable else 'insufficient_support'
    counts = dict(response['scope_counts'])
    counts.update(cell=info['rows'], cellSource=info.get('source_rows',info['rows']), cellEligible=info['rows'],
                  named=info['resolved'], lowConfidence=None, lowNamed=None,
                  unresolved=info['rows']-info['resolved'], unknown=0, nb=info['eligible'],
                  nbEdges=info['edges'], nbEndpoints=info['endpoints'],
                  niche=info['niche_count'], nicheMap=info['niche_count'])
    if cell:
        counts.update(cci=info['supported'], cciEdges=info['edges'], cciEndpoints=info['endpoints'])
    else:
        counts.update(abundance=info['supported'], abundanceSource=info['source_rows'], abundanceStatus=info['method'],
                      abundanceNative=info['supported'] if info['scale']=='native_visium' else None,
                      cellUnit='native' if info['scale']=='native_visium' else info['scale'],
                      abundanceUnit=info['scale'])
    response['scope_counts']=counts


def layer(ordered, title, axis=None):
    codes, idx = [], {}
    for value in ordered:
        codes.append(idx.setdefault(value,len(idx)) if value else -1)
    out = dict(title=title,labels=list(idx),codes=codes)
    if axis:
        out.update(axis=axis)
    return out


def update_map(response, meta):
    info = meta['info']
    table = tables(response['dataset'])
    cell = info['kind']=='cell'
    values = table['mapping'][1:]
    mapping = {r[0]:r for r in values}
    ids = response['ids']
    if len(mapping)!=len(values) or len(set(ids))!=len(ids):
        raise ValueError('Ambiguous map axis')
    axis = None
    if info['scale'] in ('connected_visium_pool','grid32um'):
        ids = list(mapping)
        axis = dict(ids=ids,x=[float(r[1]) for r in values], y=[float(r[2]) for r in values],
                    fov=['']*len(ids),unit=info['coordinate_units'],
                    axis_key=hashlib.sha256(json.dumps(ids,ensure_ascii=False,separators=(',',':')).encode()).hexdigest())
    elif mapping.keys()!=set(ids):
        raise ValueError('Composition IDs differ from the registered native axis')
    labels, notes = response['layers'], response['notes']
    for name in ('cell','fine','niche'):
        labels.pop(name,None)
        notes.pop(name,None)
    title = 'Cell type' if cell else ('Dominant RNA signal' if info['kind']=='rna' else 'Dominant abundance signal')
    labels['cell'] = layer((mapping[i][4] for i in ids),title,axis)
    notes['cell'] = SIGNAL[info['method']]+'. '+info['reason']
    if cell and any(r[7] not in ('','unresolved') for r in values):
        labels['fine'] = layer((mapping[i][7] for i in ids),'Reference subtype')
        notes['fine'] = 'Corrected reference. Subtypes are restricted to the matched parent and remain exploratory.'
    if info['niche_count']:
        groups = {r[0]:r[2] for r in table['niche'][1:]}
        if len(groups)!=info['niche_count'] or not groups.keys() <= mapping.keys():
            raise ValueError('Niche identifiers differ')
        labels['niche'] = layer((groups.get(i) for i in ids),'Niche',axis)
        notes['niche'] = 'Within-section local profiles from '+SIGNAL[info['method']]+'.'
    response.update(composition=info,composition_revision=REVISION)


def selected(q, meta, base):
    dataset, info = q['dataset'], meta['info']
    data = tables(dataset)
    if set(q)!={'view','dataset'} or 'weights' not in data or not info['supported']:
        raise ValueError('No supported mixture')
    cols, *values = data['weights']
    source = dict(lineages=cols[4:],fields=cols[4:],rows=values,scale=info['scale'],
                  unit=info['unit'],method=info['method'],coordinates=info['coordinate_units'],
                  valueUnit=SIGNAL[info['method']])
    return dict(dataset=dataset,version=base,public_admission='HOLD',composition_revision=REVISION,
                mode='preferred',sources=[source],composition=info)


def page(q, key, base):
    if not key:
        raise ValueError('Retired table')
    data = tables(q['dataset'])[key]
    cols, values = data[0], data[1:]
    offset, limit = int(q.get('offset',0)), int(q.get('limit',20))
    if offset<0 or offset>100000000 or not 1<=limit<=2500:
        raise ValueError('Page out of range')
    term = q.get('q','').strip().casefold()
    filters = [(cols.index(k[2:]),v) for k,v in q.items() if k.startswith('f_') and v]
    if term or filters:
        values=[r for r in values if (not term or any(term in str(v).casefold() for v in r))
                and all(str(r[j])==v for j,v in filters)]
    if q.get('sort'):
        j = cols.index(q['sort'])
        def order(row):
            try:
                return 0,float(row[j])
            except (TypeError,ValueError):
                return 1,str(row[j]).casefold()
        values.sort(key=order,reverse=q.get('descending')=='1')
    step = max(1,(len(values)+4998)//4999)
    return dict(dataset=q['dataset'],version=base,id=q['id'],composition_revision=REVISION,public_admission='HOLD',
                columns=cols,projection=cols,rows=values[offset:offset+limit],count=len(values),
                chart=values[::step] if q.get('plot','1')=='1' else [],examined=len(data)-1,
                offset=offset,stride=step,facets={},effect='',fdr='',sort=q.get('sort',''),testedFdr=0)


def clean_table(data):
    # Some native ROI archives include retired centroid columns alongside valid domains.
    for key, rows in [('columns','rows'),('projection','chart')]:
        cols = data.get(key,[])
        keep = [i for i,name in enumerate(cols) if not name.lower().startswith('scsaid_')]
        if len(keep)!=len(cols):
            data[key] = [cols[i] for i in keep]
            data[rows] = [[r[i] for i in keep] for r in data.get(rows,[])]
    if isinstance(data.get('facets'),dict):
        data['facets'] = {k:v for k,v in data['facets'].items() if not k.lower().startswith('scsaid_')}


def query(q, fetch, base):
    view, dataset = q['view'], q.get('dataset')
    if view not in ('review-index','overview-map','overview-index','review-table','composition'):
        return fetch(q)
    if not dataset and view not in ('review-index','overview-index'):
        if view=='overview-map':
            return fetch(q)
        raise ValueError('Missing dataset')
    records = registry()
    meta = records.get(dataset)
    if view=='composition':
        if meta is None:
            raise ValueError('Not a mixed assay')
        return selected(q,meta,base)
    if view=='review-table':
        key = q.get('id','')
        if any('scsaid_' in s.casefold() for pair in q.items() for s in pair):
            raise ValueError('Retired field')
        if meta and not key.startswith('de15-'):
            if key in meta['routes']:
                return page(q,meta['routes'][key],base)
            if key not in meta['options']:
                raise ValueError('Unexpected table')
    response = fetch(q)
    if response.get('version')!=base:
        return response
    if view=='review-table':
        clean_table(response)
    if view=='overview-index':
        for entry in response['objects']:
            rec = records.get(entry['dataset'])
            if rec:
                info = rec['info']
                layers = entry['layers']
                layers.pop('fine', None)
                layers.pop('niche', None)
                layers['cell'] = info['rows']
                if info['kind']=='cell':
                    layers['fine'] = info['rows']
                if info['niche_count']:
                    layers['niche'] = info['niche_count']
    elif view=='review-index' and not dataset:
        for sample in response['samples']:
            if sample['id'] in records:
                for name, ok in status(records[sample['id']]['info']).items():
                    if not ok and name in sample['available']:
                        sample['available'].remove(name)
                    if ok and name not in sample['available']:
                        sample['available'].append(name)
    elif meta and view in ('overview-map','review-index'):
        if response['dataset'] != dataset:
            raise ValueError('Unexpected sample')
        (update_map if view=='overview-map' else update_index)(response,meta)
    return response
