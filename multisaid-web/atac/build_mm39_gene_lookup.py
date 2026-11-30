"""Build gene search coordinates using the GENCODE M36 GTF pinned in GSE287431 QC.

Source: https://ftp.ebi.ac.uk/pub/databases/gencode/Gencode_mouse/release_M36/gencode.vM36.annotation.gtf.gz
Usage: python build_mm39_gene_lookup.py gencode.vM36.annotation.gtf.gz NEW_DIRECTORY
"""
import argparse
import gzip
from hashlib import sha256
from pathlib import Path
import re

SOURCE_SHA = '9bf166bf85bec4324159e959f143c744354a1559e2a9532a64aabfda20872d1e'
HEADER = 'id\tsymbol\tchrom\tstart\tend\tstrand\ttss0\n'


def build(source, out):
    if sha256(source.read_bytes()).hexdigest() != SOURCE_SHA:
        raise ValueError('Unexpected GENCODE M36 source checksum')
    genes = {}
    with gzip.open(source, 'rt') as source_stream:
        header = next(source_stream)
        if '(GRCm39), version M36 (Ensembl 113)' not in header:
            raise ValueError('Unexpected GTF assembly or release')
        for line in source_stream:
            if line.startswith('#'):
                continue
            chrom, _, kind, start, end, _, strand, _, attrs = line.rstrip('\n').split('\t')
            if kind != 'gene':
                continue
            attrib = dict(re.findall(r'(gene_id|gene_name) "([^"]+)";',attrs))
            gene_id = re.sub(r'\.\d+$','',attrib['gene_id'])
            symbol = attrib['gene_name']
            left, right = int(start)-1, int(end)
            if gene_id in genes or strand not in ('+','-') or not (0 <= left < right):
                raise ValueError(f'Ambiguous gene coordinates: {gene_id}')
            tss = left if strand == '+' else right-1
            genes[gene_id] = (gene_id,symbol,chrom,left,right,strand,tss)
    contents = HEADER + ''.join('\t'.join(map(str, row))+'\n'
                                for row in sorted(genes.values(),key=lambda x:(x[2],x[3],x[4],x[0])))
    out.mkdir()
    filename = out/'GRCm39-genes.tsv.gz'
    with filename.open('xb') as stream, gzip.GzipFile(fileobj=stream, filename='',mode='wb',mtime=0) as compressed:
        compressed.write(contents.encode('utf-8'))
    print(f'GRCm39 GENCODE M36 / Ensembl 113, {len(genes)} unique gene IDs.')
    print(sha256(filename.read_bytes()).hexdigest(), filename.name)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source',type=Path)
    parser.add_argument('new_directory',type=Path)
    a = parser.parse_args()
    build(a.source,a.new_directory)
