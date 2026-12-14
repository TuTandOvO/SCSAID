"""Compile categorical sample facts only from independently public records.

Run from a separate cache of public source files (see docs/spatial-overview.md).
No review index, subject demographics, unpublished labels or measurements are inputs.
"""
import binascii
import csv
import io
import json
from pathlib import Path
import re
import struct
import sys
import xml.etree.ElementTree as ET
import zipfile
import zlib

def atlas():
    # The public authors' Zenodo archive is 109143761 bytes. Only the central
    # directory and first small supplementary table are required.
    info = zipfile.ZipFile(io.BytesIO(Path('zip.tail').read_bytes())).infolist()[1]
    assert info.filename.endswith('/Table_S1_SampleMetadata.xlsx')
    data = Path('zip.head').read_bytes()
    i = info.header_offset + 109143761 - 65536
    start = i + 30 + sum(struct.unpack_from('<HH', data, i+26))
    payload = zlib.decompress(data[start:start+info.compress_size], -15)
    assert binascii.crc32(payload) == info.CRC
    with zipfile.ZipFile(io.BytesIO(payload)) as book:
        strings = [''.join(v.itertext()) for v in ET.fromstring(book.read('xl/sharedStrings.xml'))]
        rows = []
        for r in ET.fromstring(book.read('xl/worksheets/sheet1.xml')).findall('.//{*}row'):
            fields = {}
            for c in r.findall('{*}c'):
                v = c.findtext('{*}v')
                if v:
                    fields[c.attrib['r'].rstrip('0123456789')] = strings[int(v)] if c.get('t')=='s' else v
            rows.append(fields)
    assert rows[0]['A']=='sample_barcode' and rows[0]['G']=='anatomic_site.detailed'
    assert 'MERFISH imaging in normal human skin' in Path('S-BIAD2376.json').read_text()
    return rows[1:]


def geo(study):
    records = {}
    for block in Path(study+'.txt').read_text(errors='replace').split('^SAMPLE = ')[1:]:
        accession = block.splitlines()[0].strip()
        row = {'files': []}
        for k, value in re.findall(r'^!Sample_([^ ]+) = (.*)$', block, re.M):
            if k in ('title','status','source_name_ch1','organism_ch1'):
                row[k] = value
            elif k.startswith('supplementary_file'):
                row['files'].append(value.rsplit('/',1)[-1])
            elif k == 'characteristics_ch1' and ': ' in value:
                field, v = value.split(': ',1)
                row[field.lower()] = v
        if row.get('status','').startswith('Public on '):
            records[accession] = row
    return records


def match(species, study, sample, records):
    # Series-level aggregates and short generic names cannot establish a
    # sample link. Match only a unique accession, explicit assay title or file.
    if sample in ('all', study, 'expanded', 'targeted_1k', 'CosMx_TMA2'):
        return []
    hits = []
    for gsm, row in records.items():
        if row.get('organism_ch1') != {'human':'Homo sapiens','mouse':'Mus musculus'}[species]:
            continue
        title = row['title']
        evidence = ''
        if sample == gsm or sample.startswith(gsm+'_'):
            evidence = 'GEO accession'
        elif study == 'GSE312129':
            if title.casefold() == ('Visium, '+sample).casefold():
                evidence = 'Visium sample title'
        elif study == 'GSE206391':
            token = sample.rsplit('_',1)[0]
            if token.startswith('P21093_'):
                token = token.split('_',1)[1]
            if '['+token+']' in title:
                evidence = 'Bracketed section identifier in GEO title'
        elif study == 'GSE202011':
            if any(f.startswith(gsm+'_'+sample+'_filtered_feature_bc_matrix.') for f in row['files']):
                evidence = 'Exact deposited matrix filename'
        elif title.casefold() == sample.casefold():
            evidence = 'Exact sample title'
        elif study == 'GSE278431' and title == sample+' Xenium':
            evidence = 'Xenium sample title'
        else:
            prefix = re.compile(r'^'+re.escape(gsm+'_'+sample)+r'(?:[._-]|$)',re.I)
            if any(prefix.match(f) for f in row['files']):
                evidence = 'Deposited sample filename'
        if evidence:
            hits.append((gsm, row, evidence))
    return hits


def fields(study, row):
    title = row['title']
    tissue = row.get('tissue','')
    condition = next((row[k] for k in ('disease','disease state','diagnosis','pathology') if row.get(k)), '')
    site = row.get('location','')
    if not tissue and 'skin' in row.get('source_name_ch1','').lower():
        tissue = row['source_name_ch1']
    if study in ('GSE312129','GSE312932') and re.search(r'\bSSc\d+\b',title,re.I):
        condition = 'Systemic sclerosis'
    if study == 'GSE144239' and tissue=='cSCC':
        condition, tissue = 'Cutaneous squamous cell carcinoma', 'Skin'
    if study == 'GSE173651' and tissue.lower()=='normal skin':
        condition, tissue = 'Normal skin', 'Skin'
    if study == 'GSE241124':
        stage = title.split('-')[-1]
        if stage == 'Skin':
            condition = 'Intact skin'
        elif re.fullmatch('Wound(1|7|30)',stage):
            condition = 'Wound day '+stage[5:]
    if study == 'GSE298774' and 'nevus and melanoma' in title.lower():
        condition = 'Nevus and melanoma on slide (local lesion unspecified)'
    if study == 'GSE306130':
        condition = {'SCC':'Cutaneous squamous cell carcinoma','BCC':'Basal cell carcinoma',
                     'SCC/BCC':'Mixed SCC and BCC'}.get(row.get('cell type'),'')
    if study == 'GSE166948':
        condition, tissue = tissue, 'Skin'
    if study == 'GSE178758' and title.startswith('POD '):
        condition = title.split(' [')[0]
    if study == 'GSE295061' and title in ('WT control','Utx-cKO'):
        condition = title
    if study == 'GSE286129':
        condition = row.get('developmental stage','')
    if study in ('GSE310658','GSE326639'):
        condition = row.get('treatment','')
    if study == 'GSE197023' and 'lesional' in tissue.lower():
        condition += ' | '+('non lesional' if 'non-lesional' in tissue.lower() else 'lesional')
        tissue = 'Skin'
    if study in ('GSE206391','GSE202011'):
        status = row.get('tissue type') or row.get('disease status')
        if status and condition:
            condition += ' | '+status
    if study == 'GSE278431' and 'wounded back skin' in tissue:
        tissue,condition='Back skin','Wounded skin, SD0'
    if study == 'GSE289263' and re.fullmatch(r'(?:non)?expanded mice(?: treated with Yoda1)? at time point [^,]+, repeats \d+',title):
        condition = title.split(',')[0]
    if study == 'GSE320484' and 'induced with tamoxifen' in row.get('treatment',''):
        condition = 'Tamoxifen induction' + (' and IMQ treatment' if 'treated with IMQ' in row['treatment'] else '')
    if study == 'GSE301486' and title == 'PSEK-1574 and Healthy Control Data':
        condition = 'PSEK-1574 and healthy control (mixed sample)'
    if study == 'GSE308952' and 'Day 4 following injury' in title:
        condition = 'Wound day 4'
    if study == 'GSE306162' and title == 'DPCP Visium HD D0-D3':
        # GEO Series overall_design: day 0 controls and days 1, 2, 3 in one block.
        condition = 'DPCP, days 0–3'
    if tissue.lower()=='skin':
        tissue='Skin'
    return condition,tissue,site


def compile_facts():
    records = {}
    atlas_rows = atlas()
    merfish_ids = {v.get('value') for f in json.loads(Path('bia-Files_merfish.json').read_bytes())
                   for v in f['attributes'] if v['name']=='Sample ID'}
    tables = {}
    output = {}
    for item in json.loads(Path('inventory.json').read_text())['datasets']:
        dataset = item['dataset_id']
        species,study,sample = dataset.split(':',2)
        if study.startswith('GSE'):
            if study not in records:
                records[study] = geo(study)
            hits = match(species,study,sample,records[study])
            if len(hits)!=1:
                print('Unmatched',dataset,len(hits),file=sys.stderr)
                continue
            accession,row,evidence = hits[0]
            condition,tissue,site = fields(study,row)
        elif study.startswith('E-MTAB-'):
            if study not in tables:
                with open(study+'.sdrf.txt',newline='') as fh:
                    tables[study]=list(csv.DictReader(fh,delimiter='\t'))
            hits={(r['Characteristics[disease]'],r['Characteristics[organism part]'],r.get('Characteristics[sampling site]',''))
                  for r in tables[study] if (r['Source Name']==sample or r['Derived Array Data File']==sample+'.tar.gz')
                  and r['Characteristics[organism]']=='Homo sapiens'}
            if len(hits)!=1:
                print('Unmatched',dataset,len(hits),file=sys.stderr)
                continue
            condition,tissue,site = hits.pop()
            accession,evidence=study,'ArrayExpress sample table, exact source name or processed filename'
        elif study=='S-BIAD2376':
            hits=[r for r in atlas_rows if r.get('A')==sample]
            if len(hits)!=1:
                print('Unmatched',dataset,len(hits),file=sys.stderr)
                continue
            assert hits[0]['X']+'_'+hits[0]['Y'] in merfish_ids
            condition,tissue,site='Normal skin','Skin',hits[0].get('G','')
            accession,evidence=study,'Author Table S1, exact sample barcode. Normal skin describes the specimen, not donor health.'
        else:
            continue
        if tissue or condition or site:
            if tissue == 'skin':
                tissue = 'Skin'
            if condition and condition[0].islower():
                condition = condition[0].upper()+condition[1:]
            output[dataset] = [accession,condition,tissue,site,evidence]
    return output


if __name__=='__main__':
    facts=compile_facts()
    print('/* Public sample annotations. Generated by ops/spatial_public_metadata.py. */')
    print('window.SpatialPublicMetadata = Object.freeze({')
    for key,value in sorted(facts.items()):
        print('    '+json.dumps(key)+': '+json.dumps(value)+',')
    print('});')
    print(len(facts),'public records',file=sys.stderr)
