"""Offline specimen annotation layer. Read the immutable release, never edit its records."""
import argparse
from collections import Counter
from hashlib import sha256
import csv
import io
import json
from pathlib import Path
import re

if __package__:
    from . import accessibility, histone
    from .import_release import HERE, ASSETS, check, read, specimen_digest
else:
    import accessibility, histone
    from import_release import HERE, ASSETS, check, read, specimen_digest

FIELDS = ('condition', 'tissue', 'disease', 'treatment', 'genotype', 'stage', 'site',
          'composition', 'assay', 'identity', 'mark')
ASSAYS = {'CHIP': 'ChIP-seq', 'CUTRUN': 'CUT&RUN', 'CUTTAG': 'CUT&Tag'}
NR = 'Not reported'
GEO = 'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc='
GSE226425_CONFLICTS = frozenset(f'GSM{i}' for i in range(7074762, 7074767))
GSE226425_MARK_NOTE = 'Unresolved (GEO title H3K4me3, antibody anti-H3K27me3, Invitrogen MA5-11198)'
REASONS = {
    'disease': 'No explicit diagnosis or validated control status. An experimental arm alone is insufficient.',
    'genotype': 'No verified genotype. Strain, perturbation and disease labels alone are insufficient.',
    'treatment': 'No unambiguous intervention or untreated status for this specimen.',
    'stage': 'No developmental stage assigned to this sample. Collection time alone is insufficient.',
    'site': 'The available specimen records do not resolve an anatomical site.',
    'composition': 'No separately curated cell mixture, pool size or paired-library information.',
    'tissue': 'No tissue of origin supported for this specimen.',
    'condition': 'No unambiguous experimental state for this specimen.',
}


def histone_row(key, meta, library, release):
    gsm = library['gsm']
    entry = release['libraries'][gsm]
    check(entry['dataset'] == key, gsm)
    row = dict(gsm=gsm, gse=meta['study'], assay=meta['assay'], species=meta['species'],
               target=meta['target'], geo_sample_title=library['title'], replicate=entry['replicate'],
               geo_source=library['source'], geo_characteristics=library['characteristics'])
    check(specimen_digest(row) == entry['specimen_sha256'], gsm + ' / specimen digest')
    for field in ('geo_treatment_protocol', 'geo_growth_protocol', 'geo_extract_protocol', 'geo_description'):
        row[field] = release['protocols'][entry[field]] if field in entry else ''
        if field in entry:
            check(sha256(row[field].encode()).hexdigest() == entry[field], gsm + ' ' + field)
    return row


def show(value):
    return (' · '.join(value) if isinstance(value, list) else value) or NR


def distinct(values):
    return list(dict.fromkeys(v for v in values if v))


def annotate(audit, key, info, original, changes, gsm=None):
    """Preserve the previous displayed value and cite the evidence even when unchanged."""
    atac = gsm is None
    members = info['members'] if atac else [gsm]
    check(changes.keys() <= set(FIELDS), key + ' unexpected field')
    result = {}
    for field in FIELDS:
        if atac and field == 'mark':
            continue
        old = original.get(field)
        default = (old, 2, 'Frozen inventory or submitted specimen title') if old else (
            None, 4, REASONS.get(field, 'Insufficient sample-level evidence.'))
        value, category, basis = changes.get(field, default)
        check(category in (1, 2, 3, 4) and bool(value) == (category != 4) and basis, key + '/' + field)
        result[field] = value
        pmids = sorted(set(re.findall(r'PMID (\d+)', basis)))
        source = 'Literature' if pmids else ('HPC + cached GEO' if atac else 'HPC')
        if not value:
            source = 'Unresolved'
        elif old == value:
            source = 'Release'
        refs = [GEO + acc for acc in [info['study'], *members]]
        refs.extend('https://pubmed.ncbi.nlm.nih.gov/' + pmid + '/' for pmid in pmids)
        action = 'unchanged' if old == value else 'filled' if not old else 'revised' if value else 'withheld'
        audit.append(dict(module='ATAC' if atac else 'Histone', dataset=key, study=info['study'],
                          gsm='|'.join(members), species=info['species'], field=field,
                          previous=show(old), standardized=show(value), action=action,
                          category=category, source=source, references=' '.join(refs),
                          evidence=basis, status='unresolved' if not value else 'metadata-supported'))
    return result


def atac_rows(release, audit, before):
    data = read(ASSETS / 'atac-studies.json')
    check(data['release'] == 'unified_release_20261123_v8', 'ATAC release')
    check(data['samples'].keys() == release['atac'].keys(), 'ATAC IDs')
    out = {}
    crosswalk = read(HERE / 'atac_members.json')
    seen = set()
    for key, raw in data['samples'].items():
        meta = release['atac'][key]
        members = accessibility.members(key, raw)
        check(not seen.intersection(members) and members, key)
        seen.update(members)
        study = meta['study']
        check(key.split(':')[:2] == [meta['species'], study], key)
        if raw:
            check(raw['gsm'] == meta['matrix'].split('_')[0], key)
            check(raw['softSha256'] == meta['geo_sha256'], key)
        item = dict(study=study, species=meta['species'], members=members, matrix=meta['matrix'])
        changes = accessibility.curate(key, raw, data['studies'][study])
        original = dict(condition=(raw or {}).get('condition'), tissue=(raw or {}).get('tissue'),
                        assay=meta['assay'], identity=raw['title'] if raw else meta['matrix'])
        if meta['paired']:
            check(members == [meta['matrix'], meta['paired']], key)
            pair = crosswalk[study]['pairs'][raw['gsm']]
            original['condition'] = 'Healthy control' if pair['library'].startswith('HC') else 'Systemic sclerosis'
            changes['identity'] = (pair['title'], 2, changes['composition'][2])
        before['ATAC'][key] = original
        item.update(annotate(audit, key, item, original, changes))
        out[key] = item
    return out


def histone_rows(release, audit, before):
    catalog = read(ASSETS / 'chip-evidence/catalog.json')
    studies = read(ASSETS / 'chip-study-publications.json')
    check(catalog['source']['release'] == studies['archive'] == 'chip-cut-v1.0.0-20260919', 'ChIP release')
    out, loaded, seen = {}, {}, set()
    for key, meta in catalog['experiments'].items():
        study = meta['study']
        if study not in loaded:
            loaded[study] = read(ASSETS / 'chip-evidence' / (study + '.json'))
        entry = loaded[study]['experiments'][key]
        check(entry['study'] == study and entry['target'] == meta['target'], key)
        check([x['gsm'] for x in entry['libraries']] == meta['samples'], key)
        libraries = {}
        item = dict(study=study, species=meta['species'], target=meta['target'], members=meta['samples'])
        for lib in entry['libraries']:
            gsm = lib['gsm']
            check(gsm not in seen, gsm)
            seen.add(gsm)
            raw = histone_row(key, meta, lib, release)
            original = dict(condition=lib['condition'], tissue=lib['tissue'], assay=ASSAYS[meta['assay']],
                            identity=lib['title'], mark=meta['target'])
            before['GSM'][gsm] = original
            changes = histone.curate(study, gsm, raw, studies['studies'][study])
            libraries[gsm] = annotate(audit, key, item, original, changes, gsm)
            if gsm in GSE226425_CONFLICTS:
                check(study == 'GSE226425' and meta['target'] == 'H3K4me3' and
                      libraries[gsm]['mark'] is None and raw['geo_sample_title'].startswith('H3K4me3 ') and
                      'chip antibody: anti-H3K27me3' in raw['geo_characteristics'] and
                      'H3K27me3 (Invitrogen, Cat# MA5-11198)' in raw['geo_extract_protocol'],
                      gsm + ' / review the conflicting histone mark before exporting')
            libraries[gsm]['replicate'] = raw['replicate']
            libraries[gsm]['source'] = lib['source']
        check(libraries, key)
        before['Histone'][key] = dict(condition=meta['conditions'], tissue=meta['tissues'],
                                     assay=ASSAYS[meta['assay']], identity=meta['titles'], mark=meta['target'])
        # Never propagate one replicate's state to an unannotated sibling.
        for field in FIELDS:
            values = [x[field] for x in libraries.values()]
            if field in ('condition', 'tissue'):
                item[field] = distinct(values)
                if item[field] and not all(values):
                    item[field].append(NR)
            else:
                item[field] = ' / '.join(distinct(values)) if all(values) else None
        item['libraries'] = libraries
        out[key] = item
    check(seen == release['libraries'].keys(), 'library membership')
    check(GSE226425_CONFLICTS <= seen, 'GSE226425 conflict membership')
    return out


def tsv(rows):
    buffer = io.StringIO()
    writer = csv.DictWriter(buffer, delimiter='\t', fieldnames=list(rows[0]), lineterminator='\n')
    writer.writeheader()
    writer.writerows(rows)
    return buffer.getvalue()


def compile_metadata():
    release = read(HERE / 'release.json')
    audit, export = [], []
    before = {key: {} for key in ('ATAC','Histone','GSM')}
    data = dict(atac=atac_rows(release, audit, before),
                chromatin=histone_rows(release, audit, before))
    for module, records in data.items():
        for key, item in records.items():
            for member, row in item.get('libraries', {'|'.join(item['members']): item}).items():
                fields = {f: show(row[f]) if f in row else '' for f in FIELDS}
                # The TSV explains the conflict. The JSON mark must remain null
                # so the comparison selector cannot treat the note as a target.
                if module == 'chromatin' and member in GSE226425_CONFLICTS:
                    fields['mark'] = GSE226425_MARK_NOTE
                export.append(dict(module=module, dataset=key, study=item['study'], species=item['species'],
                                   gsm=member, matrix=item.get('matrix',''), replicate=NR if row.get('replicate') == 'not_reported' else row.get('replicate',''),
                                   **fields,
                                   archived_target=item.get('target',''),
                                   dataset_condition=show(item['condition']), dataset_tissue=show(item['tissue'])))
    after = dict(ATAC=data['atac'], Histone=data['chromatin'],
                 GSM={s: r for item in data['chromatin'].values() for s, r in item['libraries'].items()})
    stats = []
    for level, records in after.items():
        for field in FIELDS:
            if level == 'ATAC' and field == 'mark':
                continue
            old = sum(not r.get(field) for r in before[level].values())
            new = sum(not r[field] for r in records.values())
            n = len(records)
            stats.append(dict(level=level, field=field, count=n, before_missing=old,
                              before_pct=f'{old/n:.2%}', after_missing=new, after_pct=f'{new/n:.2%}'))
    return data, export, audit, stats


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='Verify reproducibility without writing files.')
    args = parser.parse_args()
    data, export, audit, stats = compile_metadata()
    files = {
        ASSETS / 'epigenomics-metadata-json.txt': json.dumps(data, ensure_ascii=False, indent=2) + '\n',
        ASSETS / 'epigenomics-metadata-tsv.txt': tsv(export),
        HERE / 'field-audit.tsv': tsv(audit),
        HERE / 'completeness.tsv': tsv(stats),
    }
    for path, contents in files.items():
        if args.check:
            check(path.read_bytes() == contents.encode(), path.name)
        else:
            path.write_bytes(contents.encode())
    print(tsv(stats))
    for name in ('ATAC', 'Histone'):
        print(name, Counter((r['action'], r['source']) for r in audit if r['module'] == name))


if __name__ == '__main__':
    main()
