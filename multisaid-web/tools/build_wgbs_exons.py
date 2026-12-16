"""Build a compact read-only gene exon-union index from the matching GENCODE BED.

Rows follow the exact ordering of the public chip-evidence gene reference.
The first field is the row index, the second is a comma-delimited sequence of
gap,length pairs, starting at the gene's BED start. All coordinates are 0-based,
end-exclusive. Check both the decoded index and the source digest before release.
"""
import argparse
import gzip
import hashlib
import json
from pathlib import Path


def sha(data):
    return hashlib.sha256(data).hexdigest()


def build(reference, annotation, out):
    meta = json.loads(gzip.decompress((annotation / 'annotation_reference.json.gz').read_bytes()))
    raw = gzip.decompress(reference.read_bytes())
    header, *genes = raw.decode().splitlines()
    if header != 'id\tsymbol\tchrom\tstart\tend\tstrand\ttss0':
        raise ValueError('Unexpected reference columns')
    coords = {}
    for line in genes:
        identity, symbol, chrom, start, end, strand, tss = line.split('\t')
        start, end, tss = int(start), int(end), int(tss)
        if identity in coords or tss != (start if strand == '+' else end-1):
            raise ValueError('Inconsistent TSS or duplicate ID ' + identity)
        coords[identity] = (symbol, chrom, start, end, strand, [])
    source = (annotation / 'exons.bed.gz').read_bytes()
    total = 0
    for line in gzip.decompress(source).decode().splitlines():
        chrom, start, end, gene, symbol, strand, *_ = line.split('\t')
        start, end = int(start), int(end)
        sym, chrom0, s, e, d, exons = coords[gene]
        if ((sym, chrom0, d) != (symbol, chrom, strand) or not s <= start < end <= e
                or exons and exons[-1][1] >= start):
            raise ValueError('Incompatible exon ' + line)
        exons.append((start, end))
        total += 1
    if (len(coords), total) != (meta['genes'], meta['exons']):
        raise ValueError('Incomplete source')
    output = [f"#wgbs-exons-v1\t{meta['assembly']}\t{meta['annotation_release']}\t{sha(raw)}\t{total}\n"]
    for index, (identity, (_, _, s, e, _, exons)) in enumerate(coords.items()):
        if not exons or exons[0][0] != s or exons[-1][1] != e:
            raise ValueError('Inconsistent gene boundaries ' + identity)
        seq, cursor = [], s
        for a, b in exons:
            seq.extend([str(a - cursor), str(b - a)])
            cursor = b
        output.append(str(index) + '\t' + ','.join(seq) + '\n')
    unpacked = ''.join(output).encode('ascii')
    packed = gzip.compress(unpacked, compresslevel=9, mtime=0)
    for index, row in enumerate(gzip.decompress(packed).decode().splitlines()[1:]):
        i, pairs = row.split('\t')
        identity = genes[index].split('\t')[0]
        _, _, cursor, _, _, exons = coords[identity]
        decoded = []
        nums = iter(map(int, pairs.split(',')))
        for gap, length in zip(nums, nums, strict=True):
            cursor += gap
            decoded.append((cursor, cursor+length))
            cursor += length
        if i != str(index) or decoded != exons:
            raise ValueError('Round-trip mismatch ' + identity)
    out.write_bytes(packed)
    print(json.dumps(dict(assembly=meta['assembly'], version=meta['annotation_release'], genes=len(genes),
                          segments=total, reference_sha256=sha(raw), source_sha256=sha(source),
                          decoded_sha256=sha(unpacked), bytes=len(packed), sha256=sha(packed))))


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('reference', type=Path, help='Public assembly-genes.tsv.gz')
    p.add_argument('annotation', type=Path, help='Matching annotation directory')
    p.add_argument('out', type=Path)
    args = p.parse_args()
    build(args.reference, args.annotation, args.out)
