"""Extract public metadata only after matching the live inventory, manifests and source records.

Run on a workstation with read-only copies of the release tables and the LSF
inspection outputs. No sample paths, cell barcodes or read files are exported.
"""
import argparse
import csv
from hashlib import sha256
import json
from pathlib import Path
from urllib.parse import unquote

HERE = Path(__file__).resolve().parent
ASSETS = HERE.parent / 'assets'
ORGANISM = {'human': 'Homo sapiens', 'mouse': 'Mus musculus'}


def read(path):
    return json.loads(path.read_text(encoding='utf-8'))


def table(path):
    with path.open(encoding='utf-8-sig') as stream:
        return list(csv.DictReader(stream, delimiter='\t'))


def index(items, key):
    data = {r[key]: r for r in items}
    if len(items) != len(data):
        raise ValueError(f'Duplicate {key}')
    return data


def check(ok, label):
    if not ok:
        raise ValueError('Release mismatch: ' + label)


def atac(args):
    rows = index(read(args.live / 'atac/inventory.json'), 'id')
    samples = read(ASSETS / 'atac-studies.json')['samples']
    v8 = index(table(args.manifest), 'sample')
    history = index([r for r in table(args.history) if r['scope'] == 'V8'], 'sample')
    obs = read(args.obs)
    donors = index(table(args.donors), 'gex_gsm')
    metadata = {(x['GSE ID'], x['GSM ID']): x for x in table(args.atac_table)}
    check(rows.keys() == samples.keys() and len(rows) == len(v8), 'ATAC inventory')
    check(obs.keys() == v8.keys() == history.keys(), 'V8 membership')
    out = {}
    for key, item in rows.items():
        name, study, species = (item[k] for k in ('sample','study','species'))
        row, h, annotated = v8[name], history[name], obs[name]
        check(unquote(key) == ':'.join((species, study, name)), key)
        check(study == row['gse'] == h['gse'] == annotated['gse'] and species == row['species'], key)
        check(row['source_sha256'] == h['source_sha256'] == annotated['sha256_by_manifest'], key)
        check(row['status'] == 'PASS' and row['canonical_object'] == h['canonical_object'], key)
        fields = annotated['obs_values']
        ids = fields.get('sample_id') or fields.get('sample')
        check(ids in ([name], [name.split('_')[0]]), 'obs ' + name)
        gsm = (samples[key] or {}).get('gsm')
        if gsm:
            check((study, gsm) in metadata and metadata[study, gsm]['Species'] == ORGANISM[species], key)
            check(name.split('_')[0] == gsm, key)
        if study == 'GSE312129':
            check(gsm in donors, key)
        out[key] = dict(study=study, species=species, assay=item['platform'], matrix=name,
                        paired=donors[gsm]['atac_gsm'] if gsm in donors else None,
                        geo_sha256=samples[key]['softSha256'] if gsm else None)
    return out


def chromatin(args):
    live = index(read(args.live / 'chromatin/inventory.json'), 'id')
    exps = index(table(args.experiments), 'experiment_id')
    samples = index(table(args.samples), 'gsm')
    catalog = read(ASSETS / 'chip-evidence/catalog.json')['experiments']
    check(exps.keys() == live.keys() == catalog.keys(), 'experiment IDs')
    soft, growth = read(args.soft), read(args.growth)
    check(soft.keys() == samples.keys() and growth.keys() <= samples.keys(), 'SOFT coverage')
    out, protocols = {}, {}
    for key, exp in exps.items():
        meta = catalog[key]
        check(all(exp[k] == meta[k] for k in ('target','species','assay','assembly')), key)
        check(exp['gse'] == live[key]['study'] == meta['study'], key)
        ids = exp['gsms'].split(',')
        check(ids == meta['samples'] == live[key]['sample'].split(', '), key)
        check(len(ids) == int(exp['replicate_count']), key)
        for gsm in ids:
            row, geo = samples[gsm], soft[gsm]
            check(gsm not in out, 'Repeated library ' + gsm)
            check(all(row[k] == exp[k] for k in ('gse','species','assay','target','replicate_group')), gsm)
            check(geo['series'] == row['gse'] and geo['!Sample_organism_ch1'] == [ORGANISM[row['species']]], gsm)
            for field, tag in [('geo_sample_title','title'), ('geo_source','source_name_ch1'),
                               ('geo_characteristics','characteristics_ch1')]:
                check(' | '.join(geo.get('!Sample_' + tag, [])) == row[field], gsm + ' ' + field)
            row['geo_growth_protocol'] = growth.get(gsm, '')
            entry = dict(dataset=key, replicate=row['replicate'], family_sha256=geo['source_sha256'])
            # Match raw text at replay time, including the submitted title and source.
            entry['specimen_sha256'] = specimen_digest(row)
            for field in ('geo_treatment_protocol','geo_growth_protocol','geo_extract_protocol','geo_description'):
                value = row[field]
                if value:
                    digest = sha256(value.encode()).hexdigest()
                    protocols[digest] = value
                    entry[field] = digest
            out[gsm] = entry
    check(out.keys() == samples.keys(), 'unused samples')
    return out, protocols


def specimen_digest(row):
    fields = ('gse','gsm','species','assay','target','geo_sample_title','geo_source','geo_characteristics')
    return sha256(json.dumps([row[k] for k in fields], ensure_ascii=False).encode()).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    paths = ('manifest','history','donors','atac_table','experiments','samples','obs','soft','growth')
    for name in paths + ('live',):
        parser.add_argument('--' + name, type=Path, required=True)
    args = parser.parse_args()
    index_a = atac(args)
    index_c, protocols = chromatin(args)
    dataset = dict(atac=index_a, libraries=index_c, protocols=protocols,
                   sha256={k: sha256(getattr(args,k).read_bytes()).hexdigest() for k in paths})
    (HERE / 'release.json').write_text(json.dumps(dataset, indent=2, ensure_ascii=False, sort_keys=True) + '\n')


if __name__ == '__main__':
    main()
