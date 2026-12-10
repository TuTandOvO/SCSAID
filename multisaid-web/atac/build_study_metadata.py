"""Match frozen multiSAID records to depositor-provided GEO sample and series metadata."""
import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
from pathlib import Path
import re
from time import sleep
from urllib.error import URLError
from urllib.request import Request, urlopen

GEO = 'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc='
RELEASES = {'atac': 'unified_release_20261123_v8', 'wgbs': 'strict_release_20261120'}


def retrieve(url):
    for delay in (1, 2, 4, 8):
        try:
            with urlopen(Request(url, headers={'User-Agent': 'multiSAID-GEO-metadata/1.0'}), timeout=25) as response:
                return response.read()
        except (URLError, TimeoutError):
            if delay == 8:
                raise
            sleep(delay)


def geo_record(accession, cache):
    path = cache / (accession + '.soft')
    raw = path.read_bytes() if path.is_file() else retrieve(GEO + accession + '&targ=self&form=text&view=quick')
    fields = defaultdict(list)
    for line in raw.decode('utf-8-sig').splitlines():
        key, sep, value = line.partition(' = ')
        if sep:
            fields[key].append(value.strip())
    series = accession.startswith('GSE')
    if fields['^SERIES' if series else '^SAMPLE'] != [accession]:
        raise ValueError('Unexpected GEO accession in response for ' + accession)
    if not path.exists():
        path.write_bytes(raw)
    return fields, sha256(raw).hexdigest()


def source_value(characteristics, keys):
    values = []
    for raw in characteristics:
        key, sep, value = raw.partition(':')
        if sep and key.strip().casefold() in keys and value.strip() not in values:
            values.append(value.strip())
    return ' / '.join(values) or None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    parser.add_argument('cache', type=Path)
    parser.add_argument('--assay', choices=RELEASES, default='atac')
    args = parser.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    rows = []
    offset = 0
    while offset is not None:
        data = json.loads(retrieve(f'https://skin-multisaid.com/api/inventory/{args.assay}/datasets?offset={offset}'))
        rows.extend(data['rows'])
        offset = data['next_offset']
    if not (len({r['id'] for r in rows}) == len(rows) == data['total']):
        raise ValueError('Incomplete or duplicate inventory records')
    samples = {r['id']: re.match(r'^(GSM[0-9]+)(?:_|$)',r['sample']) for r in rows}
    studies = sorted({r['study'] for r in rows})
    accessions = studies + sorted({m[1] for m in samples.values() if m})
    with ThreadPoolExecutor(max_workers=2) as workers:
        soft = dict(zip(accessions, workers.map(lambda acc: geo_record(acc,args.cache), accessions)))
    metadata = {'release':RELEASES[args.assay],'studies':{},'samples':{}}
    for acc in studies:
        f, digest = soft[acc]
        title, = f['!Series_title']
        metadata['studies'][acc] = {'title':title, 'design':' '.join(f['!Series_overall_design']),
            'summary':' '.join(f['!Series_summary']), 'pmids':sorted(set(f['!Series_pubmed_id'])),
            'url':GEO+acc, 'softSha256':digest}
    for r in rows:
        match = samples[r['id']]
        if not match:
            metadata['samples'][r['id']] = None
            continue
        gsm = match[1]
        f,digest = soft[gsm]
        if gsm not in soft[r['study']][0]['!Series_sample_id'] and r['study'] not in f['!Sample_series_id']:
            raise ValueError('Unverified study/sample association for '+gsm)
        chars = f['!Sample_characteristics_ch1']
        title, = f['!Sample_title']
        tissue_keys = {'tissue','tissue type','tissue source','organ'}
        if args.assay == 'wgbs':
            tissue_keys.add('tissue_type')
        metadata['samples'][r['id']] = {'gsm':gsm,'title':title,'source':' / '.join(f['!Sample_source_name_ch1']),
            'tissue':source_value(chars,tissue_keys),
            'condition':source_value(chars,{'condition','disease','disease state','treatment','disease status'}),
            'characteristics':chars,'url':GEO+gsm,'softSha256':digest}
    args.output.write_text(json.dumps(metadata,ensure_ascii=False,indent=2)+'\n')
    print(len(studies),'GEO series;',sum(s is not None for s in metadata['samples'].values()),
          'verified GSM records /',len(rows),'inventory records')


if __name__ == '__main__':
    main()
