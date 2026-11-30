#!/usr/bin/env python3
"""Check native peak annotations against a running loopback service, including paging and boundary cases."""
import argparse
from collections import Counter
import csv
import gzip
import json
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode, urlsplit
from urllib.request import urlopen

from annotation_api import FLAGS, PATH, registry


def request(origin, **params):
    with urlopen(origin + PATH + '?' + urlencode(params), timeout=10) as response:
        return json.load(response)


def projected(row):
    has_gene = row['nearest_gene_available'] == 'True'
    return {'peakId': row['peak_id'], 'chrom': row['chrom'], 'start': int(row['start']), 'end': int(row['end']),
            'summit': int(row['summit']) if row['summit'] and int(row['summit']) >= 0 else None,
            'gene': row['nearest_gene'] if has_gene else None, 'geneId': row['nearest_gene_ensembl_id'] if has_gene else None,
            'strand': row['nearest_gene_strand'] if has_gene else None,
            'distance': int(row['signed_distance_to_tss']) if has_gene else None,
            'category': ', '.join(label for key, label in FLAGS if row[key] == 'True') or None}


def compare(origin, exp, assembly, chrom, start, end, source_rows, q=''):
    expected = [projected(row) for row in source_rows if row['chrom'] == chrom and
                int(row['start']) < end and int(row['end']) > start and
                (not q or any(q.casefold() in row[k].casefold() for k in ('peak_id', 'nearest_gene', 'nearest_gene_ensembl_id')))]
    offset = 0
    actual = []
    while offset is not None:
        result = request(origin, experiment=exp, chrom=chrom, start=start, end=end, q=q, offset=offset)
        assert result['experiment'] == exp and result['assembly'] == assembly and result['offset'] == offset
        assert result['total'] == len(expected)
        actual.extend([{k: v for k, v in row.items() if k != 'name'} for row in result['rows']])
        offset = result['next_offset']
        assert offset in (None, len(actual))
    assert actual == expected, (exp, chrom, start, end)
    return len(actual)


def all_rows(path):
    with gzip.open(path, 'rt') as fh:
        return list(csv.DictReader(fh, delimiter='\t'))


def verify(origin, release):
    records = registry(release)
    for exp, record in records.items():
        with gzip.open(release / record['path'], 'rt') as fh:
            reader = csv.DictReader(fh, delimiter='\t')
            first = next(reader)
            chrom, start = first['chrom'], int(first['start'])
            # Native peak files are ordered by chrom/start; retain all ties at the first base.
            prefix = [first]
            for row in reader:
                if row['chrom'] != chrom or int(row['start']) > start:
                    break
                prefix.append(row)
        compare(origin, exp, record['assembly'], chrom, start, start + 1, prefix)

    exp = next(k for k in records if 'GSE111009' in k and 'H3K27ac' in k)
    record = records[exp]
    rows = all_rows(release / record['path'])
    bins = Counter((r['chrom'], int(r['start']) // 500000) for r in rows)
    (chrom, bucket), _ = bins.most_common(1)[0]
    start = bucket * 500000
    count = compare(origin, exp, record['assembly'], chrom, start, start + 500000, rows)
    assert count > 80
    seen = set()
    checks = {}
    for row in rows:
        coords = (row['chrom'], int(row['start']), int(row['end']))
        if coords in seen and 'duplicate' not in checks:
            checks['duplicate'] = row
        if row['nearest_gene_available'] == 'False' and 'missing' not in checks:
            checks['missing'] = row
        if row['nearest_gene_strand'] == '-' and 'negative' not in checks:
            checks['negative'] = row
        if len(checks) == 3:
            break
        seen.add(coords)
    assert checks.keys() == {'duplicate', 'missing', 'negative'}
    for name, row in checks.items():
        chrom, lo, hi = row['chrom'], int(row['start']), int(row['end'])
        compare(origin, exp, record['assembly'], chrom, lo, lo + 1, rows)
        compare(origin, exp, record['assembly'], chrom, hi, hi + 1, rows)
        term = row['peak_id'] if name == 'missing' else row['nearest_gene']
        compare(origin, exp, record['assembly'], chrom, lo, hi, rows, term)
    for bad in [{'chrom': 'chr1', 'start': 0, 'end': 500001},
                {'chrom': 'chr_not_in_GRCh38', 'start': 0, 'end': 1},
                {'chrom': 'chr1', 'start': 248956421, 'end': 248956423}]:
        try:
            request(origin, experiment=exp, **bad)
        except HTTPError as err:
            assert err.code == 400
        else:
            raise AssertionError(f'Invalid interval accepted: {bad}')
    print(f'{len(records)} native first-base queries matched; {count}-row pagination, duplicate spans, null genes, '
          'strand/distance, search and half-open boundaries passed.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('release', type=Path)
    parser.add_argument('--origin', default='http://127.0.0.1:8793')
    args = parser.parse_args()
    if urlsplit(args.origin).hostname != '127.0.0.1':
        parser.error('Run the verification on loopback')
    verify(args.origin, args.release)
