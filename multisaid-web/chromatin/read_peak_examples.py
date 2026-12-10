"""Read the first 12 annotated peaks and their corresponding native BED rows per experiment.

Run at the root of chip-cut-v1.0.0-20260919. Stdout is a bounded JSON handoff
for build_web_evidence.py; no archive files are modified. Only gzip prefixes
are read. The frozen release manifest provides the original whole-file digests.
"""
import csv
import gzip
from hashlib import sha256
import itertools
import json
from pathlib import Path
import sys


def collect(root):
    registry = root / 'catalog/files.tsv.gz'
    with gzip.open(registry, 'rt') as handle:
        files = list(csv.DictReader(handle, delimiter='\t'))
    native = {row['experiment']: row for row in files
              if row['stored_relative_path'].startswith('data/peaks/final/')
              and row['stored_relative_path'].endswith('.bed.gz')}
    records = {}
    for row in files:
        name = row['stored_relative_path']
        if not (name.startswith('data/annotations/peaks/') and name.endswith('.annotated.tsv.gz')):
            continue
        key = row['experiment']
        bed = native[key]
        for entry in [row, bed]:
            if (root / entry['stored_relative_path']).stat().st_size != int(entry['stored_size']):
                raise ValueError('Archive size mismatch for ' + entry['stored_relative_path'])
        with gzip.open(root / name, 'rt') as a, gzip.open(root / bed['stored_relative_path'], 'rt') as b:
            rows = []
            reader = csv.DictReader(a, delimiter='\t')
            for record, line in itertools.zip_longest(itertools.islice(reader, 12), itertools.islice(b, 12)):
                span = line.rstrip().split('\t')[:3]
                if record['experiment_id'] != key or span != [record['chrom'], record['start'], record['end']]:
                    raise ValueError('Peak coordinate identity mismatch: ' + key)
                present = record['nearest_gene_available'] == 'True'
                flags = [('promoter_overlap', 'Promoter'), ('exon', 'Exon'), ('intron', 'Intron'),
                         ('five_prime_UTR', "5′ UTR"), ('three_prime_UTR', "3′ UTR"), ('intergenic', 'Intergenic')]
                rows.append(dict(chrom=span[0], start=int(span[1]), end=int(span[2]),
                                 gene=record['nearest_gene'] if present else None,
                                 geneId=record['nearest_gene_ensembl_id'] if present else None,
                                 strand=record['nearest_gene_strand'] if present else None,
                                 distance=int(record['signed_distance_to_tss']) if present else None,
                                 category=', '.join(label for col, label in flags if record[col] == 'True') or None))
        records[key] = {'rows': rows, 'annotationSha256': row['stored_sha256']}
    if set(records) != set(native):
        raise ValueError('Incomplete peak annotation collection')
    return {'catalogSha256': sha256(registry.read_bytes()).hexdigest(), 'records': records}


if __name__ == '__main__':
    json.dump(collect(Path(sys.argv[1])), sys.stdout, separators=(',', ':'))
