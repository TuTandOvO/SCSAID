"""Reproduce the optional GSE202011 author regions from Data File S3 and public maps."""
import argparse
import csv
from collections import defaultdict
from hashlib import sha256
import json
from pathlib import Path
import re
from xml.etree import ElementTree as ET
import zipfile

HERE = Path(__file__).resolve().parent
OUTPUT = HERE.parent / 'shared_web/assets/spatial-author-regions.js'
SOURCE = 'e5450f3513e1f619e6c8ae00fda976657bb5434842e532db1ee358a7f0c1e2e9'


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def encode(values):
    return json.dumps(values, separators=(',', ':'), ensure_ascii=False, allow_nan=False)


def fingerprint(values):
    return sha256(encode(values).encode()).hexdigest()


def regions(workbook):
    require(sha256(workbook.read_bytes()).hexdigest() == SOURCE, 'Check Data File S3')
    clusters = {}
    spots = defaultdict(dict)
    with zipfile.ZipFile(workbook) as book:
        sheets = ET.fromstring(book.read('xl/workbook.xml')).findall('.//{*}sheet')
        require(sheets[1].get('name') == 'FIGURE 3 - ST META-DATA', 'Unexpected worksheet')
        shared = ET.fromstring(book.read('xl/sharedStrings.xml'))
        strings = [''.join(x.itertext()) for x in shared.findall('{*}si')]
        sheet = ET.fromstring(book.read('xl/worksheets/sheet2.xml'))
        for number, row in enumerate(sheet.findall('.//{*}row')):
            cells = {}
            for c in row.findall('{*}c'):
                col = c.get('r').rstrip('0123456789')
                if col in ('A', 'D', 'M', 'O'):
                    v = c.findtext('{*}v')
                    cells[col] = strings[int(v)] if c.get('t') == 's' else v
            key, sample, cluster, name = [cells[col] for col in 'ADMO']
            if not number:
                require([key, sample, cluster, name] ==
                        ['Barcode', 'sample.id', 'seurat_clusters', 'Spatial.regions'], 'Check S3 columns')
                continue
            # Preserve the capture suffix. The authors' merge suffix applies
            # only within this sample and never identifies another section.
            match = re.fullmatch(r'([ACGT]{16}-1)(?:_\d+)+', key)
            require(match and match[1] not in spots[sample], 'Ambiguous spot for ' + sample)
            code = int(cluster)
            require(name.startswith(str(code) + ' ') and clusters.setdefault(code, name) == name,
                    'Inconsistent region name')
            spots[sample][match[1]] = code
    require(len(spots) == 30 and sum(map(len, spots.values())) == 16424, 'Incomplete study')
    require(set(clusters) == set(range(17)), 'Changed region codes')
    return spots, [clusters[i] for i in range(17)]


def section(row, source, spots, labels):
    dataset, gsm, sample = row['dataset'], row['gsm'], row['sample']
    require(re.fullmatch(r'human:GSE202011:[\w.-]+', dataset) and re.fullmatch(r'GSM\d+', gsm)
            and re.fullmatch(r'\w+', sample), 'Invalid sample name')
    require(source['dataset'] == dataset and source['kind'] == 'points' and
            source['public_admission'] == source['access'] == 'public', 'Check release ' + dataset)
    ids, x, y = source['ids'], source['x'], source['y']
    require(len(ids) == len(set(ids)) == len(x) == len(y) == int(row['spots']) and
            all(re.fullmatch(r'[ACGT]{16}-1', v) for v in ids), 'Check positions ' + dataset)
    require(fingerprint(ids) == source['axis_key'] == row['axis'], 'Reordered axis ' + dataset)
    require(source['unit'] == 'full-resolution image pixels' and
            all(type(v) in (int, float) and v == int(v) for v in x + y), 'Invalid pixels')
    x, y = list(map(int, x)), list(map(int, y))
    require(fingerprint([ids, x, y]) == row['locations'], 'Changed geometry ' + dataset)
    codes = spots[sample]
    # ST_15_NL has 639 of the 662 source spots. Keep only exact public IDs.
    require(len(codes) == int(row['s3_total']) and 0 < len(codes.keys() & set(ids)) == int(row['labeled']),
            'S3 mismatch ' + dataset)
    require(len(codes) - int(row['labeled']) == (4 if gsm == 'GSM6086622' else 0), 'Check subset')
    packed = ''.join(chr(65 + codes[key]) if key in codes else '.' for key in ids)
    check = fingerprint([dataset, ids, x, y, gsm, sample, labels, packed])
    return dict(axis=source['axis_key'], sample=sample, gsm=gsm, codes=packed, check=check)


def build(workbook, maps):
    spots, labels = regions(workbook)
    path = HERE / 'author_sections.csv'
    require(sha256(path.read_bytes()).hexdigest() ==
            'd649f2678118ba0ca2f1227fb7cabef23f747bd645b6bc3abdc49035aa786d26', 'Check section crosswalk')
    with path.open(newline='') as f:
        rows = list(csv.DictReader(f))
    for col in ('dataset', 'gsm', 'sample', 'axis', 'locations'):
        require(len({row[col] for row in rows}) == len(rows) > 0, 'Invalid crosswalk ' + col)
    sections = {}
    for row in rows:
        key = row['dataset']
        path = maps / (key.replace(':', '_') + '-overview-map.json')
        sections[key] = section(row, json.loads(path.read_bytes()), spots, labels)
    data = encode(dict(labels=labels, sections=sections))
    return ('/* GSE202011 Data File S3. Generated by spatial/build_author_regions.py. */\n'
            'window.STAuthorRegionData = Object.freeze(' + data + ');\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('workbook', type=Path)
    parser.add_argument('maps', type=Path)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    content = build(args.workbook, args.maps)
    if args.check:
        require(content.encode() == OUTPUT.read_bytes(), 'Rebuild author regions')
    else:
        OUTPUT.write_text(content, encoding='utf-8')
