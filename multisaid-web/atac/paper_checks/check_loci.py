"""Compare the three papers' skin ATAC loci to all retained libraries in each study."""
import argparse
import csv
import gzip
import json
from pathlib import Path
from time import sleep
from urllib.parse import urlencode
from urllib.request import urlopen

REF = Path(__file__).resolve().parents[2] / 'assets/chip-evidence/GRCm38-genes.tsv.gz'
DATA = {
    'GSE140203': {'paper':'https://pmc.ncbi.nlm.nih.gov/articles/PMC7669735/', 'figure':'4D–E',
                  'genes':['Wnt3']},
    'GSE178758': {'paper':'https://pmc.ncbi.nlm.nih.gov/articles/PMC8521719/', 'figure':'2G and supplement',
                  'genes':['Col1a1','Acta2','Pdgfra']},
    'GSE201213': {'paper':'https://doi.org/10.1038/s41597-022-01839-9', 'figure':'7A, 7C, 7D',
                  'regions':[('Col1a1','chr11',94912196,94914313),('Krt14','chr11',100218634,100219710),
                             ('Krt14','chr11',100221566,100222419),('Krt14','chr11',100199847,100210887),
                             ('Krt15','chr11',100127801,100129561)]}
}


def get(origin, action, **params):
    url = origin + '/api/inventory/atac/' + action + '?' + urlencode(params)
    with urlopen(url, timeout=20) as r:
        result = json.load(r)
    sleep(0.1)
    return result


def run(origin):
    library_rows = []
    offset = 0
    while offset is not None:
        result = get(origin,'datasets',offset=offset)
        library_rows.extend(result['rows'])
        offset = result['next_offset']
    with gzip.open(REF, 'rt') as f:
        references = list(csv.DictReader(f, delimiter='\t'))
    output = {}
    for study, spec in DATA.items():
        windows = list(spec.get('regions',[]))
        for gene in spec.get('genes',[]):
            ref, = (row for row in references if row['symbol']==gene)
            tss = int(ref['tss0'])
            windows.append((gene,ref['chrom'],tss-1000,tss+1001))
        libraries = [r for r in library_rows if r['study']==study]
        if not libraries:
            raise ValueError('Missing study '+study)
        measured = []
        for r in libraries:
            assert r['reference']=='GRCm38'
            detail = get(origin,'detail', dataset=r['id'])
            metrics=detail['metrics']
            library = {'id':r['id'],'sample':r['sample'],'retained':metrics['Retained nuclei'],
                       'nucleiBeforeQC':metrics.get('Nuclei before QC'),'sha256':metrics['Source SHA-256'],'windows':[]}
            for gene,chrom,start,end in windows:
                # For printed ranges, ignore the first boundary base so a hit cannot depend
                # on whether the authors printed the start as BED or one-based inclusive.
                offset = 0
                rows = []
                while offset is not None:
                    data = get(origin,'query',dataset=r['id'],tool='peaks',chrom=chrom,start=start,end=end,offset=offset)
                    assert data['columns']==['Chromosome','Start','End','Nuclei with signal','Total stored signal']
                    rows.extend(data['rows'])
                    offset = data['next_offset']
                for c,a,b,n,total in rows:
                    assert c==chrom and a<end and b>start and 0<=n<=library['retained'] and total>=n
                library['windows'].append({'gene':gene,'chrom':chrom,'start':start,'end':end,'nativePeaks':rows})
            measured.append(library)
        output[study]={'paper':spec['paper'],'figure':spec['figure'],'assembly':'GRCm38',
                       'windowSource':'paper peak intervals, interior overlap' if 'regions' in spec else 'GENCODE vM25 TSS ±1 kb',
                       'libraries':measured}
    return output


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('origin', default='http://127.0.0.1:8794', nargs='?')
    args=parser.parse_args()
    print(json.dumps(run(args.origin.rstrip('/')),ensure_ascii=False,indent=2))
