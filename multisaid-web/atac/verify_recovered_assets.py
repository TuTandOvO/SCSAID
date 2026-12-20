"""Read all emitted ATAC blocks and report the browser's first peak per query.

Example from multisaid-web:
python3 -B atac/verify_recovered_assets.py --genes assets/chip-evidence/GRCm38-genes.tsv.gz \
    "$OUT/assets/atac-recovered-v1/GSM8539201"
"""

import argparse
from array import array
import ast
import csv
import gzip
from hashlib import sha256
import json
import math
from pathlib import Path
import re
import sys


def require(ok, what):
    if not ok:
        raise ValueError(what)


def checked(file, digest):
    raw = gzip.decompress(file.read_bytes())
    require(sha256(raw).hexdigest() == digest, file.name)
    return raw


def little(raw, kind):
    v = array(kind)
    v.frombytes(raw)
    if sys.byteorder != 'little':
        v.byteswap()
    return v


def gene_rows(path, queries):
    with gzip.open(path, 'rt') as f:
        rows = list(csv.DictReader(f, delimiter='\t'))
    for query in queries:
        (row,) = [r for r in rows if r['symbol'].lower() == query.lower()]
        yield row


def audit(directory, pins, genes):
    gsm = directory.name
    manifest = (directory / 'manifest.json').read_bytes()
    m = json.loads(manifest)
    assembly = 'GRCh38' if pins[gsm][0] == 'GSE230842' else 'GRCm38'
    require(m['library'] == gsm and (m['study'], m['sha256']) == pins[gsm] and m['assembly'] == assembly, gsm)
    require(m['scope'] == 'recovered' and m['step'] == 2048 and 0 < m['projected'] <= m['cells'] < 65536, gsm)
    require(m['eligible'] == m['doublets'] + m['cells'] <= m['cellsBefore'] and 0.5 < m['trust15'] <= 1, gsm)
    require(len(m['blocks']) == math.ceil(m['peaks'] / m['step']), gsm)
    index = json.loads(checked(directory / 'index.json.gz', m['index']))
    keys = set(m) - {'index', 'blocks', 'step'}
    require({k: v for k, v in index.items() if k not in ('axis', 'coords')} == {k: m[k] for k in keys}, gsm)
    coords = index['coords']
    require(
        len(coords) == len({i for i, x, y in coords}) == m['projected']
        and all(0 <= i < m['cells'] and math.isfinite(x) and math.isfinite(y) for i, x, y in coords),
        gsm,
    )
    require(len(index['axis']) == len(set(index['axis'])) == m['peaks'], gsm)
    counts = []
    depth = [0] * m['cells']
    for block, digest in enumerate(m['blocks']):
        lo = block * m['step']
        n = min(m['peaks'] - lo, m['step'])
        data = checked(directory / f'{lo}.bin.gz', digest)
        base = 4 * (n + 1)
        ptr = little(data[:base], 'I')
        require(len(ptr) == n + 1 and ptr[0] == 0 and base + 4 * ptr[-1] == len(data), 'Block size')
        delta = little(data[base : base + 2 * ptr[-1]], 'H')
        values = little(data[base + 2 * ptr[-1] :], 'H')
        row = 0
        for start, stop in zip(ptr, ptr[1:]):
            require(start <= stop <= len(delta), 'Column pointer')
            counts.append(stop - start)
            prev = -1
            for i in range(start, stop):
                row = (row + delta[i]) % 65536
                require(prev < row < m['cells'] and values[i] > 0, 'Row order or counts')
                depth[row] += values[i]
                prev = row
    require(
        sum(depth) == m['total'] and sum(counts) == m['nonzero'] and len(counts) == m['peaks'],
        'Matrix totals',
    )
    require({i for i, n in enumerate(depth) if n} == {i for i, x, y in coords}, 'Plotted nuclei')
    digest = sha256(manifest).hexdigest()
    print(
        f"{gsm} manifest={digest} input={m['cellsBefore']} eligible={m['eligible']} doublets={m['doublets']} retained={m['cells']} projected={m['projected']} peaks={m['peaks']} blocks={len(m['blocks'])} total={m['total']}"
    )
    for gene in genes:
        overlaps = []
        for i, peak in enumerate(index['axis']):
            chrom, interval = peak.split(':')
            if chrom != gene['chrom']:
                continue
            start, end = map(int, interval.split('-'))
            if start >= int(gene['end']) + 2000 or end <= max(0, int(gene['start']) - 2000):
                continue
            overlaps.append((abs((start + end) // 2 - int(gene['tss0'])), start, i))
        if overlaps:
            _, _, i = min(overlaps)
            print(f"{gsm} {gene['symbol']} {index['axis'][i]} {counts[i]:,} / {m['cells']:,} nuclei")


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directories', nargs='+', type=Path)
    parser.add_argument('--genes', type=Path, required=True)
    parser.add_argument('--source', type=Path, default=Path(__file__).with_name('recovered_projection.py'))
    args = parser.parse_args()
    source = ast.parse(args.source.read_text())
    (pins,) = [
        ast.literal_eval(n.value)
        for n in source.body
        if isinstance(n, ast.Assign) and n.targets[0].id == 'PINS'
    ]
    reference = sha256(args.genes.read_bytes()).hexdigest()
    for directory in args.directories:
        human = pins[directory.name][0] == 'GSE230842'
        expected = ('40613e42bbddf18d73fc31ce5d287a8a99737bf16173a3a28db960942e3265fa' if human else
                    'be34f0e17335f46188d3d988dc277000a9f7f9767cd82126b9a5c90a78d86dd4')
        require(reference == expected, 'Use the pinned gene reference for the assembly being checked')
        genes = gene_rows(args.genes, ['COL1A2', 'VIM', 'KRT14', 'ACTB'])
        audit(directory, pins, genes)
