"""Repeat the Chen et al. Figure 6D/E H3K27ac promoter spot checks on the release server.

Usage: python check_GSE212824.py RELEASE_ROOT /path/to/tabix
Requires pyBigWig. All coordinates in JSON are zero-based, half-open.
"""
import csv
import gzip
import json
from pathlib import Path
import subprocess
import sys

import pyBigWig


def measure(release, tabix):
    with gzip.open(release / 'catalog/files.tsv.gz', 'rt') as handle:
        catalog = list(csv.DictReader(handle, delimiter='\t'))
    library_ids = {'WT': 'GSM6553062', 'Tet2/3 DKO': 'GSM6553050'}
    target = 'H3K27ac'
    sample_meta = {'WT': 'Wild_type_hair', 'Tet2/3 DKO': 'Tet2_3_DKO_hai'}
    loci = {'Krt28': 'Fig. 6D', 'Krt14': 'Fig. 6E'}
    sites = []
    ref = 'data/reference/mm10/annotation/tss.bed.gz'
    with gzip.open(release / ref, 'rt') as f:
        for line in f:
            chrom, a, b, ens, symbol, strand, *_ = line.rstrip().split('\t')
            if symbol in loci:
                sites.append((symbol, chrom, int(a), strand, ens))
    assert len(sites) == len(loci)
    rows = []
    for condition, gsm in library_ids.items():
        tracks = [v for v in catalog if v['stored_relative_path'].endswith('/' + gsm + '.CPM.bw')]
        peaks = [v for v in catalog if v['stored_relative_path'].startswith('data/peaks/final/')
                 and v['stored_relative_path'].endswith('.bed.gz') and 'GSE212824' in v['experiment']
                 and '__CUTTAG__' + target + '__' in v['experiment'] and sample_meta[condition] in v['experiment']]
        assert len(tracks) == len(peaks) == 1
        signal, index = tracks[0], peaks[0]
        assert signal['assembly'] == index['assembly'] == 'GRCm38'
        assert (release / signal['stored_relative_path']).stat().st_size == int(signal['stored_size'])
        values = []
        with pyBigWig.open(str(release / signal['stored_relative_path'])) as track:
            for symbol, chrom, tss, strand, ensembl in sites:
                lo, hi = tss - 500, tss + 501
                intervals = track.intervals(chrom, lo, hi) or []
                widths = [min(hi, stop) - max(lo, start) for start, stop, value in intervals]
                weighted_sum = sum(width * val for width, (_, _, val) in zip(widths, intervals))
                tabix_region = f'{chrom}:{lo+1}-{hi}'
                result = subprocess.check_output([tabix, str(release / index['stored_relative_path']),
                                                  tabix_region], universal_newlines=True)
                spans = [line.split('\t')[:3] for line in result.splitlines()]
                assert all(c == chrom and int(a) < hi and int(b) > lo for c, a, b in spans)
                values.append({'figure':loci[symbol], 'gene':symbol,'ensembl':ensembl,
                               'chrom':chrom,'start':lo,'end':hi,'tss0':tss,'strand':strand,
                               'bases':hi-lo,'coveredBp':sum(widths),
                               'meanCpmAcrossWindowMissingAsZero':weighted_sum/(hi-lo),
                               'meanCpmOnRecordedBases':weighted_sum/sum(widths) if widths else None,
                               'maxCpm':max((v for _, _, v in intervals),default=None),
                               'peakIntervals':[[int(a),int(b)] for _,a,b in spans]})
        rows.append({'condition':condition,'gsm':gsm,'experiment':index['experiment'],'target':target,
                     'signalFile':signal['stored_relative_path'],'bigWigCatalogSha256':signal['stored_sha256'],
                     'peakFile':index['stored_relative_path'],'peakCatalogSha256':index['stored_sha256'],'measurements':values})
    return {'study':'GSE212824','paper':'https://doi.org/10.1126/sciadv.abo7605',
            'figure':'https://pmc.ncbi.nlm.nih.gov/articles/PMC9833667/figure/F6/',
            'release':'chip-cut-v1.0.0-20260919','assembly':'GRCm38','annotation':'GENCODE vM25',
            'tssFile':ref,'unit':'CPM','window':'1,001 bases centered on the archived gene TSS',
            'tissue':'P4.5 mouse hair matrix keratinocytes','libraryCountPerCondition':1,'libraries':rows}


if __name__ == '__main__':
    print(json.dumps(measure(Path(sys.argv[1]),sys.argv[2]),indent=2))
