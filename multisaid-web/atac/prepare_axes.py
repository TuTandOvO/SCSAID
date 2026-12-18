"""Recreate the 11 pinned ATAC axes from the public table release."""
import argparse
import csv
import gzip
import hashlib
import json
from pathlib import Path
from urllib.request import urlopen

BASE = 'https://skin-multisaid.com/data/20261204-atac-downstream-v1/'
PINS = json.loads(Path(__file__).with_name('axis_hashes.json').read_text())


def fetch(root, gsm, meta, key, name):
    prefix = 'libraries/' if meta['scope'] == 'recalled_exploratory' else 'supplement/atac/samples/'
    file = root / f'{gsm}_{key}.tsv.gz'
    if file.exists():
        body = file.read_bytes()
    else:
        with urlopen(BASE+prefix+gsm+'/'+name+'.tsv.gz',timeout=240) as response:
            body = response.read()
    if hashlib.sha256(body).hexdigest() != meta[key]:
        raise ValueError('Published table changed for '+gsm+' '+key)
    if not file.exists():
        file.write_bytes(body)
    return file


def prepare(root):
    root.mkdir(parents=True, exist_ok=True)
    for gsm, meta in PINS.items():
        cells = fetch(root, gsm, meta, 'cells', 'final_cells')
        peaks = fetch(root, gsm, meta, 'peaks', 'peaks')
        if meta['scope'] == 'recalled_exploratory':
            with gzip.open(cells,'rt') as f, (root/(gsm+'.ids')).open('w') as out:
                for row in csv.DictReader(f, delimiter='\t'):
                    sample, barcode = row['cell_id'].split('::')
                    if not sample.startswith(gsm+'_'):
                        raise ValueError('Unexpected source library')
                    print(barcode, int(row['peak_depth']), file=out)
            with gzip.open(peaks,'rt') as f, (root/(gsm+'.bed')).open('w') as out:
                for row in csv.DictReader(f, delimiter='\t'):
                    print(row['chrom'], int(row['start']), int(row['end']), file=out)
        print('Verified public axes', gsm)


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('out', type=Path)
    prepare(cli.parse_args().out)
