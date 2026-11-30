"""Build public ChIP/CUT catalog and study JSON from the validated release and analysis audit.

Usage: python build_web_evidence.py ANALYSIS_RESULTS_20261008 RELEASE_ROOT NEW_OUTPUT
The optional --peak-prefixes input is the stdout of read_peak_examples.py RELEASE_ROOT
when native annotation tables are retained on the processing server. RELEASE_ROOT must
still contain the release catalog, final BED Tabix indexes and assembly gene/TSS BEDs.
"""
import argparse
from collections import defaultdict
import csv
import gzip
from hashlib import sha256
from io import BytesIO
import json
import math
from pathlib import Path
import re
import struct
from tempfile import TemporaryDirectory

from read_peak_examples import collect

ANALYSIS_MANIFEST = '25c052ceb41c136eb2a3ed388b80d10b870142b408a12f510887fc23f1fe8006'
RELEASE_CATALOG = '0dfdbd87b1ff268257b07a246cdabb3ddbf8e9525af49d288b8924c7e4625dc2'
RANK_LIMIT = 25
SOURCE = {
    'analysis': 'analysis_results_20261008', 'release': 'chip-cut-v1.0.0-20260919',
    'analysisManifestSha256': ANALYSIS_MANIFEST, 'releaseCatalogSha256': RELEASE_CATALOG,
    'regionRankLimit': RANK_LIMIT, 'geneRankLimit': RANK_LIMIT, 'motifRankLimit': 10,
    'nativePeakExampleLimit': 12, 'coordinates': '0-based, half-open',
    'reference': {'GRCh38': 'GENCODE v50', 'GRCm38': 'GENCODE vM25'},
}


def require(check, context):
    if not check:
        raise ValueError(context)


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def table(path):
    open_file = gzip.open if path.suffix == '.gz' else open
    with open_file(path, 'rt', encoding='utf-8', newline='') as f:
        return list(csv.DictReader(f, delimiter='\t'))


def keyed(rows, field):
    index = {row[field]: row for row in rows}
    require(len(index) == len(rows), 'Duplicate ' + field)
    return index


def group_rows(rows, key):
    groups = defaultdict(list)
    for row in rows:
        groups[row[key]].append(row)
    return groups


def top(rows, limit):
    ordered = sorted(rows, key=lambda x: int(x['rank']))
    require([int(x['rank']) for x in ordered] == list(range(1, len(rows) + 1)), 'Invalid ranks')
    return ordered[:limit]


def chr_peaks(path):
    """Read mapped counts from the Tabix BAI-compatible metadata pseudo-bin."""
    data = BytesIO(gzip.decompress(path.read_bytes()))
    require(data.read(4) == b'TBI\x01', path)
    refs, _, _, _, _, _, _, size = struct.unpack('<8i', data.read(32))
    chroms = data.read(size).rstrip(b'\0').decode().split('\0')
    require(len(chroms) == refs, path)
    counts = {}
    for chrom in chroms:
        bins, = struct.unpack('<i', data.read(4))
        for _ in range(bins):
            bin_id, chunks = struct.unpack('<Ii', data.read(8))
            values = data.read(chunks * 16)
            if bin_id == 37450:
                _, _, mapped, unmapped = struct.unpack('<4Q', values)
                require(unmapped == 0, path)
                counts[chrom] = mapped
        intervals, = struct.unpack('<i', data.read(4))
        data.seek(intervals * 8, 1)
    require(len(chroms) == len(counts), path)
    return counts


def references(release, verify):
    genes = {}
    lookups = {}
    for ref, assembly in [('hg38', 'GRCh38'), ('mm10', 'GRCm38')]:
        annotation = f'data/reference/{ref}/annotation'
        verify(f'{annotation}/genes.bed.gz')
        verify(f'{annotation}/tss.bed.gz')
        positions = {}
        with gzip.open(release / annotation / 'tss.bed.gz', 'rt') as f:
            for line in f:
                chrom, a, b, identity, _, strand, *_ = line.split('\t')
                require(int(b) == int(a) + 1, 'TSS interval')
                positions[(chrom, identity, strand, int(a))] = True
        rows = ['id\tsymbol\tchrom\tstart\tend\tstrand\ttss0\n']
        with gzip.open(release / annotation / 'genes.bed.gz', 'rt') as f:
            for line in f:
                chrom, a, b, identity, symbol, strand, *_ = line.split('\t')
                tss = int(a) if strand == '+' else int(b) - 1
                require((chrom, identity, strand, tss) in positions, f'Unmatched reference TSS: {identity}')
                genes[(assembly, chrom, int(a), int(b), strand, identity)] = tss
                rows.append('\t'.join([identity, symbol, chrom, a, b, strand, str(tss)]) + '\n')
        lookups[assembly] = gzip.compress(''.join(rows).encode('utf-8'), mtime=0)
    return genes, lookups


def sample_groups(characteristics):
    """Take only explicit GEO specimen characteristics; keep missing condition/tissue null."""
    fields = {}
    for part in characteristics.split(' | '):
        key, _, value = part.partition(':')
        if value.strip():
            fields[key.strip().lower()] = value.strip()
    conditions = []
    for name in ['disease state', 'diagnosis', 'genotype', 'genotype/variation', 'knockdown',
                 'treatment', 'agent', 'condition']:
        value = fields.get(name)
        # Some submitters put an antibody or the IP protocol in their treatment/condition field.
        if value and not (name in {'treatment', 'condition'} and
                          re.search(r'^(IP|H[23][AK][0-9]|H2AK)|antibody', value, re.I)):
            conditions.append(f'{name}: {value}')
    return '; '.join(conditions) or None, fields.get('tissue')


def region_values(rows, library):
    results = []
    for r in top(rows, RANK_LIMIT):
        count, cpm = int(r['raw_count']), float(r['CPM'])
        start, end = int(r['start']), int(r['end'])
        require(0 <= start < end and end - start == int(r['width_bp']), 'Invalid region coordinates')
        require(math.isclose(cpm, 1e6 * count / library, rel_tol=1e-6, abs_tol=1e-8), 'CPM mismatch')
        results.append(dict(chrom=r['chrom'], start=start, end=end, rank=int(r['rank']), count=count, cpm=cpm))
    return results


def gene_values(rows, assembly, ref):
    results = []
    for r in top(rows, RANK_LIMIT):
        identity = r['gene_ensembl_id']
        chrom, start, end, strand = r['chrom'], int(r['gene_start']), int(r['gene_end']), r['gene_strand']
        results.append(dict(rank=int(r['rank']), id=identity, symbol=r['gene_symbol'], chrom=chrom,
                            start=start, end=end, strand=strand, tss0=ref[(assembly, chrom, start, end, strand, identity)],
                            type=r['gene_type'], promoterSignal=float(r['maximum_peak_signal_in_promoter']),
                            promoterPeaks=int(r['number_of_promoter_peaks']), distanceScore=float(r['distance_weighted_peak_score'])))
    return results


def save(path, data):
    path.write_text(json.dumps(data, separators=(',', ':'), allow_nan=False, ensure_ascii=False) + '\n')


def build(analysis, release, out, prefixes):
    manifest = analysis / 'output_manifest.tsv'
    catalog = release / 'catalog/files.tsv.gz'
    require(digest(manifest) == ANALYSIS_MANIFEST and digest(catalog) == RELEASE_CATALOG, 'Unknown source release')
    exported = keyed(table(manifest), 'path')
    stored = {r['stored_relative_path']: r for r in table(catalog)}

    def source(name):
        rel = f'tables/{name}'
        path = analysis / rel
        require(path.stat().st_size == int(exported[rel]['bytes']) and digest(path) == exported[rel]['sha256'], rel)
        return json.loads(path.read_text()) if name.endswith('.json') else table(path)

    def verify(rel):
        path = release / rel
        require(path.stat().st_size == int(stored[rel]['stored_size']) and digest(path) == stored[rel]['stored_sha256'], rel)
        return path

    examples = json.loads(prefixes.read_text()) if prefixes else collect(release)
    require(examples['catalogSha256'] == RELEASE_CATALOG, 'Native annotation source mismatch')
    ref, lookups = references(release, verify)
    exps = keyed(source('experiments.tsv'), 'experiment_id')
    ann = keyed(source('annotation_metadata.json'), 'experiment_id')
    gs = keyed(source('gene_summary_statistics.tsv'), 'experiment_id')
    qc = keyed(source('sample_qc.tsv'), 'gsm')
    libs = group_rows(source('group_samples.tsv'), 'experiment_id')
    groups = keyed(source('group_summary.tsv'), 'group_id')
    valid_matrices = keyed(source('matrix_validation.tsv'), 'group_id')
    regions = group_rows(source('top_regions.tsv.gz'), 'gsm')
    genes = group_rows(source('top_promoter_genes.tsv.gz'), 'experiment_id')
    motifs = group_rows(source('top_motifs.tsv'), 'experiment_id')
    statuses = keyed(source('motif_status.tsv'), 'experiment_id')
    require(len(exps) == 324 and len(qc) == 349 and set(qc) == set(regions), 'Incomplete retained sample coverage')
    require(all(set(mapping) == set(exps) for mapping in (ann, gs, libs, statuses, examples['records'])),
            'Incomplete per-experiment coverage')
    require(set(motifs) == {key for key, m in statuses.items() if m['status'] == 'COMPLETE'}, 'Motif status mismatch')
    records = defaultdict(dict)
    listing = {}
    for key, e in exps.items():
        study, assembly, target = e['gse'], e['assembly'], e['target']
        g = gs[key]
        group = groups[g['group_id']]
        require(valid_matrices[g['group_id']]['status'] == 'pass', f'Unvalidated matrix for {key}')
        ds = libs[key]
        require(sorted(x['gsm'] for x in ds) == sorted(e['gsms'].split(',')), key)
        libraries = []
        for x in sorted(ds, key=lambda x: x['gsm']):
            sample = x['gsm']
            q = qc[sample]
            require(q['genome'] == x['assembly'] == assembly and q['gse'] == x['gse'] == study and
                    q['experiment_id'] == key and q['target'] == x['target'] == target and x['group_id'] == group['group_id'], key)
            size = int(float(x['usable_library_size']))
            require(size == int(q['usable_fragments']) and size > 0, sample)
            condition, tissue = sample_groups(q['geo_characteristics'])
            libraries.append(dict(gsm=sample, title=q['geo_sample_title'], source=q['geo_source'],
                                  characteristics=q['geo_characteristics'], condition=condition, tissue=tissue,
                                  layout=q['layout'], countUnit=x['count_unit'], usableLibrarySize=size,
                                  rawReads=int(q['raw_reads']), finalReads=int(q['final_reads']),
                                  rawMappingPercent=float(q['raw_mapped_percent']), FRiP=float(q['FRiP']),
                                  warnings=q['warnings'] or None, regions=region_values(regions[sample], size)))
        anno = ann[key]
        nat = examples['records'][key]
        path = f'data/annotations/peaks/{key}.annotated.tsv.gz'
        count = int(e['final_peak_count'])
        require(nat['annotationSha256'] == stored[path]['stored_sha256'] and len(nat['rows']) == min(count, 12), key)
        by_chrom = chr_peaks(verify(f'data/peaks/final/{key}.bed.gz.tbi'))
        require(sum(by_chrom.values()) == anno['peak_count'] == count and anno['assembly'] == assembly, key)
        m = statuses[key]
        mrows = [dict(rank=int(r['rank']), id=r['motif_id'], tf=r['TF'], p=r['P_value'], q=r['adjusted_P_value'])
                 for r in top(motifs[key], 10)]
        gene_rows = gene_values(genes[key], assembly, ref)
        records[study][key] = dict(assembly=assembly, study=study, target=target, group=g['group_id'],
            regionCount=int(group['regions']), geneCount=int(g['genes']), promoterGeneCount=int(g['genes_with_promoter_peaks']),
            annotation=dict(peakCount=count, missingNearestGene=anno['peaks_without_nearest_gene'],
                            peakGeneLinks=anno['peak_gene_link_count'], sha256=nat['annotationSha256']),
            peakAnnotations=nat['rows'], chromosomePeaks=by_chrom, libraries=libraries, genes=gene_rows,
            motif=dict(status=m['status'], reason=m['reason'] or None, targets=int(float(m['target_regions'])) if m['target_regions'] else None,
                       background=int(float(m['background_regions'])) if m['background_regions'] else None, rows=mrows))
        listing[key] = dict(study=study, target=target, assembly=assembly, assay=e['assay'], species=e['species'],
                            conditions=sorted({l['condition'] for l in libraries if l['condition']}),
                            tissues=sorted({l['tissue'] for l in libraries if l['tissue']}),
                            samples=[l['gsm'] for l in libraries], titles=[l['title'] for l in libraries])
    require(len(records) == 45 and all(re.fullmatch(r'GSE\d+', k) for k in records), 'Unexpected study set')
    if out.exists():
        raise FileExistsError(out)
    with TemporaryDirectory(dir=out.parent) as tmp:
        temp = Path(tmp) / 'chip-evidence'
        temp.mkdir()
        for assembly, content in lookups.items():
            (temp / f'{assembly}-genes.tsv.gz').write_bytes(content)
        save(temp / 'catalog.json', {'source':SOURCE, 'experiments':listing})
        for study, rows in records.items():
            save(temp / f'{study}.json', {'source':SOURCE, 'study':study, 'experiments':rows})
        temp.rename(out)


if __name__ == '__main__':
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument('analysis', type=Path)
    args.add_argument('release', type=Path)
    args.add_argument('out', type=Path)
    args.add_argument('--peak-prefixes', type=Path)
    options = args.parse_args()
    build(options.analysis, options.release, options.out, options.peak_prefixes)
