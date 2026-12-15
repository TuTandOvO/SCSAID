"""Rebuild whole-library counts from public GSE312129 ATAC interval pages."""
import argparse
import hashlib
import json
import math
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

PANEL = '271e16f35c0047279682c4cc6d02562e0c428936e2ef6f4eb0b1f48b59ba1ac6'
REPORT = 'e7132fc896f827fa9875ae6d6797cac9d9cf3c08a58e631a351d08c1c529dd28'
SOURCES = '4106124991a37d23e8035877da28cc4edea10d9410e6ff408d01ec313b174a1b'
API = 'https://skin-multisaid.com/api/review/atac/interval?'


def check(ok, why):
    if not ok:
        raise ValueError(why)


def pinned(path, sha):
    raw = path.read_bytes()
    check(hashlib.sha256(raw).hexdigest() == sha, 'Unexpected input '+path.name)
    return json.loads(raw)


def interval(rows):
    chrom, = {r['chr'] for r in rows}
    return chrom, min(r['start'] for r in rows), max(r['end'] for r in rows)


def pages(path, rows, pair):
    if not path.exists():
        chrom, start, end = interval(rows)
        results, offset = [], 0
        while offset is not None:
            params = dict(chrom=chrom, start=start, end=end, offset=offset,
                          library=pair[0], compare=pair[1])
            with urlopen(API+urlencode(params), timeout=60) as response:
                page = json.load(response)
            results.append(page)
            following = page['next_offset']
            check(following is None or following == offset+80 < 500, 'Invalid offset')
            offset = following
        with path.open('x') as out:
            json.dump(results, out, separators=(',', ':'))
    return json.loads(path.read_text())


def extract(results, targets, samples):
    region = interval(targets)
    expected = {r['region']: (r['start'], r['end']) for r in targets}
    observed, offset = {}, 0
    for page in results:
        check(offset is not None and (page['chrom'], page['start0'], page['end0']) == region and
              page['assembly'] == 'GRCh38' and page['offset'] == offset and
              len(page['libraries']) == len(samples) == 2 and 0 < len(page['rows']) <= 80, 'Page mismatch')
        for entry, sample in zip(page['libraries'], samples):
            check(entry['study'] == 'GSE312129' and entry['accession'] == sample['id'] and
                  entry['nuclei'] == sample['nuclei'] and entry['ccre_insertions'] == sample['total'],
                  'Invalid library or denominator')
        for row in page['rows']:
            name = row['element']
            check(name not in observed and expected.get(name) == (row['start0'], row['end0']) and
                  len(row['insertions']) == len(row['per_million_ccre_insertions']) == 2, 'Invalid element')
            for count, rate, sample in zip(row['insertions'], row['per_million_ccre_insertions'], samples):
                check(type(count) is int and 0 <= count <= sample['total'] and
                      math.isclose(rate, count * 1e6 / sample['total'], rel_tol=0, abs_tol=0.00000051),
                      'Invalid count or normalized rate')
            observed[name] = row['insertions']
        offset += len(page['rows'])
        check(page['next_offset'] is None or page['next_offset'] == offset, 'Invalid continuation')
        offset = page['next_offset']
    check(offset is None and observed.keys() == expected.keys(), 'Missing elements or pages')
    return observed


def build(panel, inventory, sources, cache):
    rows = panel['rows']
    inputs = {r['sample']: r for r in inventory['libraries'] if r['study'] == 'GSE312129'}
    libs = []
    for src in sorted(sources['libraries'], key=lambda x: x['catalog_sample']):
        name = src['catalog_sample']
        data = inputs[name]
        libs.append(dict(id=name, label=src['source_specimen'], nuclei=data['cells'],
                         total=data['assigned_ccre_insertions']))
    check(len(inputs) == len(libs) == 14 and len(set(s['id'] for s in libs)) == 14 and
          sum(s['nuclei'] for s in libs) == 56853 and len(panel['genes']) == 8, 'Unexpected cohort')
    counts = {r['region']: [] for r in rows}
    for i in range(0, 14, 2):
        pair = libs[i:i+2]
        for gene in panel['genes']:
            targets = [r for r in rows if r['gene'] == gene]
            path = cache/(pair[0]['id']+'-'+gene+'.json')
            result = extract(pages(path, targets, [s['id'] for s in pair]), targets, pair)
            for name, values in result.items():
                counts[name].extend(values)
    check(len(counts) == len(rows) == 637 and all(len(c) == 14 for c in counts.values()), 'Incomplete panel')
    return dict(study='GSE312129', assembly='GRCh38', scope='whole_library', panel=panel['version'],
                libraries=libs, counts=counts)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ['panel', 'inventory', 'sources', 'cache', 'output']:
        parser.add_argument(key, type=Path)
    args = parser.parse_args()
    args.cache.mkdir(exist_ok=True)
    result = build(pinned(args.panel, PANEL), pinned(args.inventory, REPORT),
                   pinned(args.sources, SOURCES), args.cache)
    payload = (json.dumps(result, separators=(',', ':'), sort_keys=True)+'\n').encode()
    with args.output.open('xb') as out:
        out.write(payload)
    print('Verified 8,918 public counts and rates', hashlib.sha256(payload).hexdigest())


if __name__ == '__main__':
    main()
