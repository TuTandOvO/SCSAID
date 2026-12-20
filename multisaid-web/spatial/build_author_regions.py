"""Build study-specific author regions from S3, reviewed spot labels and public maps."""
import argparse
import csv
from collections import defaultdict
from hashlib import sha256
import json
from pathlib import Path
import re
import sys
from xml.etree import ElementTree as ET
import zipfile

HERE = Path(__file__).resolve().parent
OUTPUT = HERE.parent / 'shared_web/assets/spatial-author-regions.js'
SOURCE = 'e5450f3513e1f619e6c8ae00fda976657bb5434842e532db1ee358a7f0c1e2e9'

# Verified section lookups retain the authors' vocabulary and the original
# ordering of each map. The fingerprints cover the complete source files.
LOOKUPS = {
    'GSE206391': 'e7168e602fa15cf06223499e83fa6d732a98bc71c075012431a8dc8ef67c865b',
    'GSE241124': '3f73c2317ab810c71192c343f8e15f7cb07f3e536fe80263d58d55a21d9ab065',
}


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def encode(values):
    return json.dumps(values, separators=(',', ':'), ensure_ascii=False, allow_nan=False)


def fingerprint(values):
    return sha256(encode(values).encode()).hexdigest()


def regions(workbook, *, merged_keys=False):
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
            spots[sample][match[1]] = key if merged_keys else code
    require(len(spots) == 30 and sum(map(len, spots.values())) == 16424, 'Incomplete study')
    require(set(clusters) == set(range(17)), 'Changed region codes')
    return spots, [clusters[i] for i in range(17)]


def positions(dataset, source, axis, size):
    require(source['dataset'] == dataset and source['kind'] == 'points' and
            source['public_admission'] == source['access'] == 'public', 'Check release ' + dataset)
    ids, x, y = source['ids'], source['x'], source['y']
    if dataset.startswith('human:GSE206391:'):
        barcode, unit = r'[ACGT]{16}', 'source_pixel_coordinates'
    else:
        barcode, unit = r'[ACGT]{16}-1', 'full-resolution image pixels'
    require(len(ids) == len(set(ids)) == len(x) == len(y) == size and
            all(re.fullmatch(barcode, v) for v in ids), 'Check positions ' + dataset)
    require(fingerprint(ids) == source['axis_key'] == axis, 'Reordered axis ' + dataset)
    require(source['unit'] == unit and all(type(v) in (int, float) and v == int(v) for v in x + y),
            'Invalid pixels ' + dataset)
    # Match the browser's JSON representation of integer-valued coordinates.
    return ids, list(map(int, x)), list(map(int, y))


def section(row, source, spots, labels):
    dataset, gsm, sample = row['dataset'], row['gsm'], row['sample']
    require(re.fullmatch(r'human:GSE202011:[\w.-]+', dataset) and re.fullmatch(r'GSM\d+', gsm)
            and re.fullmatch(r'\w+', sample), 'Invalid sample name')
    ids, x, y = positions(dataset, source, row['axis'], int(row['spots']))
    require(fingerprint([ids, x, y]) == row['locations'], 'Changed geometry ' + dataset)
    codes = spots[sample]
    # ST_15_NL has 639 of the 662 source spots. Keep only exact public IDs.
    require(len(codes) == int(row['s3_total']) and 0 < len(codes.keys() & set(ids)) == int(row['labeled']),
            'S3 mismatch ' + dataset)
    require(len(codes) - int(row['labeled']) == (4 if gsm == 'GSM6086622' else 0), 'Check subset')
    packed = ''.join(chr(65 + codes[key]) if key in codes else '.' for key in ids)
    check = fingerprint([dataset, ids, x, y, gsm, sample, labels, packed])
    return dict(axis=source['axis_key'], sample=sample, gsm=gsm, codes=packed, check=check)


def read_map(maps, dataset):
    path = maps / (dataset.replace(':', '_') + '-overview-map.json')
    return json.loads(path.read_bytes())


def verified_studies(maps):
    studies = {}
    for study, digest in LOOKUPS.items():
        raw = (HERE / f'author_sections_{study}.json').read_bytes()
        require(sha256(raw).hexdigest() == digest, 'Check reviewed labels for ' + study)
        data = json.loads(raw)
        labels = data['labels']
        valid = {chr(65 + i) for i in range(len(labels))}
        for dataset, row in data['sections'].items():
            codes = row['codes']
            require(dataset.startswith(f'human:{study}:') and set(codes) <= valid | {'.'},
                    'Wrong study or label index ' + dataset)
            if maps is not None:
                source = read_map(maps, dataset)
                ids, x, y = positions(dataset, source, row['axis'], len(codes))
                check = fingerprint([dataset, ids, x, y, row['gsm'], row['sample'], labels, codes])
                require(check == row['check'], 'Changed source or map ' + dataset)
        studies[study] = data
    return studies


def build(workbook, maps, additional_maps=None):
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
        sections[key] = section(row, read_map(maps, key), spots, labels)
    # Also accept the original 25-map S3 snapshot. As soon as any additional
    # map is supplied, require the complete set across both new studies.
    if additional_maps is None:
        if any(any(maps.glob(f'human_{study}_*-overview-map.json')) for study in LOOKUPS):
            additional_maps = maps
        else:
            print('Using pinned GSE206391 and GSE241124 labels without additional maps.', file=sys.stderr)
    data = encode(dict(labels=labels, sections=sections, studies=verified_studies(additional_maps)))
    return ('/* Generated by spatial/build_author_regions.py. See spatial/AUTHOR_REGIONS.md for sources.\n'
            '   GSE206391 layers adapted from Schäbitz et al. (2022), doi:10.1038/s41467-022-35319-w,\n'
            '   https://creativecommons.org/licenses/by/4.0/ (matched, subset and encoded). */\n'
            'window.STAuthorRegionData = Object.freeze(' + data + ');\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('workbook', type=Path)
    parser.add_argument('maps', type=Path)
    parser.add_argument('--additional-maps', type=Path, help='Check all GSE206391 and GSE241124 maps here')
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    content = build(args.workbook, args.maps, args.additional_maps)
    if args.check:
        require(content.encode() == OUTPUT.read_bytes(), 'Rebuild author regions')
    else:
        OUTPUT.write_text(content, encoding='utf-8')
