"""Resolve GSE302477 IgG controls against ENA and optionally check local FASTQ pairs."""
import argparse
import csv
import gzip
import hashlib
import json
from pathlib import Path
import re
from collections import defaultdict

from .chromhmm_fit import verify
from .chromhmm_peak_support import MARKS, POOLS, sample_metadata
from .chromhmm_wt1 import PINS, check

ENA = 'c49a7c2b5b2a29adf57c46896847916c85fc29f98f530ebfd5cb65a985963182'
PROJECT = 'PRJNA1291060'


def canonical(rows):
    data = sorted(rows, key=lambda r: r['run_accession'])
    return hashlib.sha256(json.dumps(data, sort_keys=True, separators=(',', ':')).encode('ascii')).hexdigest()


def one_field(lines, key, pattern):
    hits = [line[len(key):] for line in lines if line.startswith(key)]
    check(len(hits) == 1 and re.fullmatch(pattern, hits[0]), f'Unexpected {key} metadata')
    return hits[0]


def fastqs(row):
    run = row['run_accession']
    check(re.fullmatch(r'SRR345\d{5}', run), 'Unexpected run identifier')
    columns = [row['fastq_'+key].split(';') for key in ('ftp', 'bytes', 'md5')]
    check(all(len(c) == 2 for c in columns), 'Expected two mates')
    result = []
    for mate, (url, size, md5) in enumerate(zip(*columns), 1):
        name = f'{run}_{mate}.fastq.gz'
        check(url == f'ftp.sra.ebi.ac.uk/vol1/fastq/SRR345/0{run[-2:]}/{run}/{name}' and
              size.isdigit() and int(size) > 0 and re.fullmatch('[a-f0-9]{32}', md5), 'Invalid ENA file descriptor')
        result.append(dict(mate=mate, file=name, url='https://'+url, bytes=int(size), md5=md5))
    return result


def inventory(root, report):
    for name in ('GSE302477.soft.gz','manifest.json','GSE302477.json','catalog.json'):
        verify(root/name, PINS[name])
    with gzip.open(root/'GSE302477.soft.gz','rt') as f:
        geo = f.read()
    study = json.loads((root/'GSE302477.json').read_bytes())
    libraries = {lib['gsm']: lib for exp in study['experiments'].values() for lib in exp['libraries']}
    catalog = json.loads((root/'catalog.json').read_bytes())
    accessible = {gsm for exp in catalog['experiments'] for gsm in exp['replicates']}
    records = (root/'manifest.json').read_text()
    with report.open(encoding='utf8',newline='') as f:
        rows = list(csv.DictReader(f,delimiter='\t'))
    check(canonical(rows) == ENA, 'ENA contents changed')
    indexed = defaultdict(list)
    runs, files = set(), set()
    for row in rows:
        rid = row['run_accession']
        check(row['study_accession'] == PROJECT and row['scientific_name'] == 'Mus musculus' and
              row['library_layout'] == 'PAIRED' and row['library_strategy'] == 'OTHER' and
              not row['submitted_ftp'] and rid not in runs, 'Invalid or duplicate study run')
        runs.add(rid)
        mates = fastqs(row)
        for mate in mates:
            check(mate['md5'] not in files, 'Repeated FASTQ payload')
            files.add(mate['md5'])
        indexed[row['experiment_accession']].append(dict(
            run=rid, biosample=row['sample_accession'], srs=row['secondary_sample_accession'],
            records=int(row['read_count']), bases=int(row['base_count']), mates=mates))
    check(len(indexed)==15 and len(files)==120 and len(runs)==60, 'Incomplete ENA study')
    samples = []
    for i,pool in enumerate(POOLS):
        for j,mark in enumerate((*MARKS,'IgG')):
            position = 3*i+j
            gsm = f'GSM{9104763+position}'
            title = f'NKC{32+position}_{mark}_{pool}'
            treatment,mice = sample_metadata(geo,gsm,title,mark,pool)
            sample = geo.split(f'^SAMPLE = {gsm}\n')[1].split('\n^',1)[0].splitlines()
            bio = one_field(sample,'!Sample_relation = BioSample: https://www.ncbi.nlm.nih.gov/biosample/',r'SAMN\d+')
            srx = one_field(sample,'!Sample_relation = SRA: https://www.ncbi.nlm.nih.gov/sra?term=',r'SRX\d+')
            check('!Sample_data_processing = Library strategy: CUT&Run' in sample and
                  '!Sample_supplementary_file_1 = NONE' in sample, 'Unexpected sample processing or attachments')
            group = sorted(indexed.pop(srx,[]),key=lambda r:r['run'])
            check(len(group)==4 and {r['biosample'] for r in group}=={bio} and len({r['srs'] for r in group})==1
                  and all(r['records']>0 and r['bases']>0 for r in group), 'Run or BioSample mismatch')
            control = mark=='IgG'
            check(all(flag == (not control) for flag in (gsm in libraries,gsm in accessible,gsm in records)),
                  'Unexpected library coverage')
            samples.append(dict(gsm=gsm, label=pool, mark=mark, treatment=treatment, mice=mice, title=title,
                                biosample=bio, experiment=srx, runs=group, control=control,
                                bytes=sum(m['bytes'] for r in group for m in r['mates']),
                                ena_records=sum(r['records'] for r in group),
                                post_trim_bam_reads=None if control else libraries[gsm]['rawReads']))
    check(not indexed and len({s['biosample'] for s in samples})==15, 'Ambiguous library identities')
    return samples


def check_mates(left,right,run):
    count = bases = 0
    while True:
        a,b = left.readline(),right.readline()
        if not a and not b:
            break
        count += 1
        prefix = f'@{run}.{count} '.encode('ascii')
        check(a.startswith(prefix) and b.startswith(prefix) and a.endswith(b'/1\n') and b.endswith(b'/2\n')
              and a[:-3]==b[:-3], 'Mate identity or order mismatch')
        for source in (left,right):
            sequence,plus,quality = source.readline(),source.readline(),source.readline()
            check(plus==b'+\n' and len(sequence)>1 and len(sequence)==len(quality) and
                  sequence.endswith(b'\n') and quality.endswith(b'\n'), 'Truncated or invalid FASTQ record')
            bases += len(sequence)-1
    check(count>0, 'Empty run')
    return count,bases


def verify_run(folder,row):
    paths = []
    for item in row['mates']:
        path = folder/item['file']
        check(path.is_file() and path.stat().st_size==item['bytes'], 'FASTQ file size mismatch')
        checksum = hashlib.md5()
        with path.open('rb') as source:
            for chunk in iter(lambda:source.read(4*1024*1024),b''):
                checksum.update(chunk)
        check(checksum.hexdigest()==item['md5'], 'FASTQ MD5 mismatch')
        paths.append(path)
    with gzip.open(paths[0],'rb') as a,gzip.open(paths[1],'rb') as b:
        count,bases = check_mates(a,b,row['run'])
    check((count,bases)==(row['records'],row['bases']), 'ENA record or base total mismatch')
    return dict(run=row['run'],verified_pairs=count,bases=bases)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source',type=Path)
    parser.add_argument('ena',type=Path)
    parser.add_argument('output',type=Path)
    parser.add_argument('--control',choices=POOLS)
    parser.add_argument('--fastq',type=Path)
    args = parser.parse_args()
    check(bool(args.control)==bool(args.fastq),'Supply both control label and local FASTQ directory')
    samples = inventory(args.source,args.ena)
    controls = [s for s in samples if s['control']]
    result = dict(study='GSE302477',project=PROJECT,ena_sha256=ENA,geo_sha256=PINS['GSE302477.soft.gz'],
                  status='HOLD',release_eligible=False,matching_review_required=True,
                  samples=samples,verified_control=None,verified_runs=[])
    if args.control:
        sample, = [s for s in controls if s['label']==args.control]
        result['verified_runs'] = [verify_run(args.fastq,row) for row in sample['runs']]
        result['verified_control'] = sample['gsm']
    with args.output.open('x',encoding='utf8') as f:
        json.dump(result,f,indent=2)
        f.write('\n')
    print(len(controls),'IgG libraries,',sum(s['bytes'] for s in controls),'bytes,',
          len(result['verified_runs']),'complete FASTQ pairs of files checked')


if __name__ == '__main__':
    main()
