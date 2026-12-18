"""Prepare a bounded public query overlay for the reviewed ST dataset IDs only."""
import argparse
from collections import Counter
import csv
import gzip
from hashlib import sha256
import json
from pathlib import Path

REVISION = 'st-composition-20261218-v1'
MAPPING = 'Cell-type Mapping'
NICHE = 'Niche Discovery'
NEIGHBOR = 'Neighborhood Enrichment'
DECONV = 'Deconvolution'
CCI = 'Spatial CCI'
GRAD = 'Spatial Gradients'


def check(ok, msg):
    if not ok:
        raise ValueError(msg)


def digest(p):
    return sha256(p.read_bytes()).hexdigest()


def load(p):
    with gzip.open(p, 'rt') as stream:
        return list(csv.reader(stream, delimiter='\t'))


def pack(p, data):
    payload = json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(',', ':')).encode()
    check(b'/gpfsdata/' not in payload and b'/Users/' not in payload, 'Private path in release')
    p.write_bytes(gzip.compress(payload, compresslevel=5, mtime=0))


def read_visium(root, item):
    src = root/'selection'/item['path']
    check(digest(src) == item['sha256'], src)
    directory = root/'graphs'/item['dataset_key']
    report = json.loads((directory/'receipt.json').read_bytes())
    check(report['dataset'] == item['dataset_id'] and report['source'] == item['sha256'], 'Graph lineage')
    for name, value in report['files'].items():
        check(digest(directory/name) == value, name)
    values = load(src)
    header = values[0]
    columns = json.loads(item['valid_features'])
    positions = [header.index(x) for x in columns]
    n = Counter()
    if item['native_membership_path']:
        membership = root/'selection'/item['native_membership_path']
        check(digest(membership) == item['membership_sha256'], 'Membership')
        n.update(r[1] for r in load(membership)[1:] if r[1])
    mapping = [header[:8]]
    weights = [['obs_id','x','y','native_members']+columns]
    for r in values[1:]:
        mapping.append(r[:8])
        if r[3] == '1':
            check(not n or n[r[0]] > 0, 'No support membership')
            weights.append([r[0],float(r[1]),float(r[2]),n[r[0]] if n else 1]+[float(r[i]) for i in positions])
    check(len(weights)-1 == int(item['supported']), 'Invalid supported row count')
    info = {k:item[k] for k in ('method','kind','scale','unit','coordinate_units','reason')}
    info.update({k:int(item[k]) for k in ('source_rows','rows','supported','resolved','mixed','uncertain','unvalidated_leader')})
    info.update(valid_features=columns, matrix_sha256=item['sha256'], revision=REVISION,
                niche_count=report['niches'], edges=report['edges'], endpoints=report['endpoints'],
                eligible=report['supported'], niche_reason=report['niche_reason'],
                graph_rule=report.get('rule',''), validation={k:report[k] for k in
                ('silhouette','split_half_ari','edge_same_rate','marginal_same_rate','k','centers') if k in report})
    return directory, info, {'mapping':mapping, 'weights':weights}


def read_cells(directory):
    report = json.loads((directory/'receipt.json').read_bytes())
    p = directory/'scsaid_labels.tsv.gz'
    labels = load(p)
    check(len(labels)-1 == report['native'], 'Cell axis')
    check(sum(r[4]!='unresolved' for r in labels[1:]) == report['mapped'], 'Resolved cells')
    info = dict(method='corrected_centroids',kind='cell',scale='native_cell',unit='cell',
                revision=REVISION,rows=report['native'],supported=report['mapped'],
                resolved=report['mapped'],valid_features=[], matrix_sha256=digest(p),
                reason='Same-species scSAID reference centroids with verified cell identifiers. '
                       'Panel cosine and separation thresholds retain unresolved cells.',
                niche_count=report['niche'], edges=report['edges'], endpoints=report['endpoints'],
                eligible=report['mapped'], niche_reason='', validation={},
                graph_rule='Within-sample graph restricted to resolved cell labels')
    return report['dataset'], info, {'mapping':labels}


def build(base, root, destination):
    records = {}
    folder = destination/'composition'
    folder.mkdir(exist_ok=True, parents=True)
    with (root/'selection/index.tsv').open() as stream:
        inventory = {r['dataset_key']:r for r in csv.DictReader(stream, delimiter='\t')}
    with (root/'gradients/index.tsv').open() as stream:
        distances = {r['dataset_key']:r for r in csv.DictReader(stream, delimiter='\t')}
    check(len(distances)==38, 'Incomplete distance profiles')
    other = {p.parent.name:p.parent for p in (base/'check/data').glob('*/scsaid_labels.tsv.gz')}
    check(len(inventory)==203 and len(other)==6 and not inventory.keys() & other.keys(), 'Incomplete audit')
    for key in sorted(inventory.keys() | other.keys()):
        cell = key in other
        if cell:
            directory = other[key]
            dataset, info, tables = read_cells(directory)
        else:
            directory, info, tables = read_visium(root, inventory[key])
            dataset = inventory[key]['dataset_id']
        check(sha256(dataset.encode()).hexdigest()[:20]==key, 'Dataset key')
        catalog = json.loads((base/'q/cat'/(key+'.json')).read_bytes())
        check(catalog['dataset']==dataset and catalog['version']=='st_scientific_review_20261202_01', 'Catalog')
        check(len({r[0] for r in tables['mapping'][1:]}) == info['rows'], 'Duplicate observation ID')
        if info['scale'].startswith('native'):
            check(catalog['scope_counts']['map']==info['rows'], 'Native size')
        if info['niche_count']:
            z = load(directory/'niche_assignments.tsv.gz')
            if cell:
                observations = load(directory/'observations.tsv.gz')[1:]
                z = [['obs_id']+z[0]] + [[observations[int(r[0])][0]]+r for r in z[1:]]
            check(len(z)-1 == info['niche_count'] and z[0][0]=='obs_id', 'Niche axis')
            tables['niche'] = z
            tables['summary'] = load(directory/'niche_composition.tsv.gz')
            if (directory/'niche_marker_preview.tsv.gz').is_file():
                tables['markers'] = load(directory/'niche_marker_preview.tsv.gz')
        for field, filename in [('pairs','neighborhood'), ('lr','cci'), ('tested','lr_tested')]:
            p = directory/(filename+'.tsv.gz')
            if p.exists():
                tables[field] = load(p)
        if cell:
            check({'pairs','lr','tested'}<=tables.keys(), 'Cell records missing')
        # Map existing numeric IDs only inside the verified option index. Block retired IDs.
        routes, opts, extra = {}, {}, []
        gradient = distances.get(key)
        axis_kind = catalog['scope_counts']['gradientType']
        if gradient:
            check(gradient['weight_sha256']==info['matrix_sha256'], 'Mismatched gradient matrix')
            info['gradient_note'] = gradient['note']
            if gradient['path']:
                gpath = root/'gradients'/gradient['path']
                check(digest(gpath)==gradient['sha256'], 'Gradient hash')
                tables['distance'] = load(gpath)
                if axis_kind == 'author_AnnoType':
                    routes['composition-distance'] = 'distance'
                    extra.append(dict(id='composition-distance',feature=GRAD,title='Composition',
                                      status='reviewed_composition',target='',note=gradient['note']))
        for o in catalog['options']:
            feature, title, oid = o['feature'],o['title'],o['id']
            opts[oid] = [feature,title]
            table = None
            if feature == MAPPING:
                table = 'mapping'
            elif feature == DECONV and not cell:
                table = 'weights'
            elif feature == NICHE:
                table = {'Niche Discovery':'niche','Composition':'summary','Niche markers':'markers',
                         'Markers':'markers'}.get(title,'')
            elif feature == NEIGHBOR:
                table = 'pairs'
            elif feature == CCI and cell:
                table = {'Spatial CCI':'lr','Tested pairs':'tested'}[title]
            elif feature == GRAD and title=='Composition':
                check(gradient is not None, 'Unexpected distance axis')
                table = 'distance'
            elif feature == GRAD and (title=='Cell types' or title.endswith(' · Cell types')):
                block = title.split(' · ')[0] if title.startswith('block_') else 'main'
                check(axis_kind==('isodepth' if block=='main' else 'component_axes'), 'Gradient block mismatch')
                table = 'profile_'+block
                path = directory/('celltype_gradient.tsv.gz' if cell else table+'.tsv.gz')
                if path.exists():
                    tables[table] = load(path)
                else:
                    info['gradient_note'] = 'No eligible composition bin on this axis. Gene profiles remain available.'
            if table is not None:
                routes[oid] = table if table and len(tables.get(table,[]))>1 else ''
        check(len(opts)==len(catalog['options']), 'Nonunique options')
        check('mapping' in routes.values() and ('niche' in routes.values())==bool(info['niche_count']), dataset)
        check(('pairs' in routes.values())==('pairs' in tables), dataset)
        path = folder/(key+'.json.gz')
        pack(path, dict(dataset=dataset,revision=REVISION,tables=tables))
        records[dataset] = dict(key=key,digest=digest(path),info=info,routes=routes,options=opts,extra=extra)
    pack(destination/'st-composition.json.gz', dict(revision=REVISION, records=records))
    print(len(records), Counter(r['info']['method'] for r in records.values()))


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('audit',type=Path)
    ap.add_argument('destination',type=Path)
    args = ap.parse_args()
    build(args.audit, args.audit/'hpc', args.destination)
