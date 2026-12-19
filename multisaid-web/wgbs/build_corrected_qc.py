"""Reconcile the corrected 20261202 read cycles with archived WGBS decisions.

Inputs are the private QC receipts, the original read-end counts in assets/,
and independently retrieved public control records. Only aggregate evidence
leaves the analysis workspace. This program never updates a decision.
"""

import argparse
from collections import Counter, defaultdict
import csv
from hashlib import sha256
import gzip
import json
from math import isclose
from pathlib import Path
import re
import subprocess
import xml.etree.ElementTree as ET
from zipfile import ZipFile

VERSION = 'internal_downstream_20261202_02'
ARCHIVE_SHA = 'fb0c96d927677e7d296a4a15ed16fccde9c9b922be2b1b2b9e390953c6d847c6'
CONVERSION_SHA = '9d0c4d1d7371749810363c4d0eba0440f333c64c7dc095c724a01f9b4e131759'
ARCHIVED_QC = Path(__file__).resolve().parents[1] / 'assets/wgbs-qc.json'
ORIGINAL_SHA = '7de62fae48ef85e8fe54cb33cd72ab1f5c725a09945a11bc3f2ba05de809655d'
WGBS_ROWS_SHA = '97d4e0fb78dadac9ebc23c605adfe86f0d26cd694ac5a863fb5b5e2d2f9c4b8f'
# Canonical (GSM, SRR, filename, recorded MD5) rows from the paired study.
PAIRED_INPUTS_SHA = '36f47273030e21eb8ca379cc43ae0e39a208bf8a2ecfcfca671921d58968de2e'
SINGLE_INPUTS_SHA = 'a685f839cc942df4c006da09a23f3ba864c25eac7c003bb0ca6e106a0b57ca8a'
PROBE_TOOLS_SHA = '410630fba655593b724091d23257d94bbd88335b26fd66318b00da42e3e116d0'
MASKS = {'tail': (5, 20, 0), 'dorsal': (5, 20, 7), 'human': (0, 5, 0), 'SE': (0, 0, 0)}
ENCODE = 'https://www.encodeproject.org'
CONTROL = '78a78913d3585570fa28b7cec05e4fcf067c1aaa3740d37a377f2babda70618c'
MOUSE = {'GSE42836': ('PMC4095776', 99.4, 0.5), 'GSE231658': ('PMC13144388', 99.5, 1)}
PENDING = {
    'identity': {'protocol_reference_verified'},
    'technical': {'mbias_resolved', 'conversion_verified'},
    'measurement': {'coverage_characterized'},
    'signal': {'credible_target_signal', 'methylation_measurement_verified'},
}


def check(condition, message):
    if not condition:
        raise ValueError(message)


def digest(file):
    return sha256(file.read_bytes()).hexdigest()


def canonical_digest(data):
    return sha256(
        json.dumps(data, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()
    ).hexdigest()


def table(file):
    open_file = gzip.open if file.suffix == '.gz' else open
    with open_file(file, 'rt', encoding='utf-8-sig', newline='') as stream:
        yield from csv.DictReader(stream, delimiter='\t')


def indexed(items, *keys):
    out = {}
    for row in items:
        key = row[keys[0]] if len(keys) == 1 else tuple(row[k] for k in keys)
        check(key not in out, f'Duplicate {key}')
        out[key] = row
    return out


def close(actual, expected, key):
    check(isclose(actual, float(expected), rel_tol=0, abs_tol=1e-8), f'{key} {actual} != {expected}')


def fraction(counts):
    reads = sum(m + u for m, u in counts)
    check(reads > 0, 'Empty reference window')
    return 100 * sum(m for m, _ in counts) / reads, reads


def series(rows, length):
    # Old Bismark tables omit masked positions. New XM tables preserve zeroes.
    out = [[0, 0] for _ in range(length)]
    positions = set()
    for row in rows:
        i = int(row['cycle']) - 1
        check(0 <= i < length and i not in positions, 'Cycle mismatch')
        positions.add(i)
        out[i] = [int(row['m']), int(row['u'])]
        check(min(out[i]) >= 0, 'Negative count')
    observed = [i for i, pair in enumerate(out) if sum(pair)]
    check(observed and set(range(min(observed), max(observed) + 1)) <= positions, 'Missing interior cycle')
    return out


def ends(cycles, window):
    positions = [i for i, counts in enumerate(cycles) if sum(counts)]
    check(positions and 1 <= window[0] <= window[1] <= len(cycles), 'Insufficient cycles')
    first, last = min(positions), max(positions)
    check(last - first >= 29, 'Insufficient retained cycles')
    center, n_center = fraction(cycles[window[0] - 1 : window[1]])
    left, n_first = fraction(cycles[first : first + 5])
    right, n_last = fraction(cycles[last - 4 : last + 1])
    return dict(
        start=first + 1,
        end=last + 1,
        firstPP=left - center,
        lastPP=right - center,
        centerPct=center,
        centerCalls=n_center,
        firstCalls=n_first,
        lastCalls=n_last,
    )


def peak(result):
    return max(abs(result['firstPP']), abs(result['lastPP']))


def check_endpoints(cycles, row):
    v = ends(cycles, (31, 50))
    for field, source in [
        ('start', 'first_cycle'),
        ('end', 'last_cycle'),
        ('firstCalls', 'n_first'),
        ('lastCalls', 'n_last'),
        ('centerCalls', 'n_center'),
    ]:
        check(v[field] == int(row[source]), f'{field} count mismatch')
    close(v['firstPP'], row['first5_delta_pp'], '5-prime bias')
    close(v['lastPP'], row['last5_delta_pp'], '3-prime bias')
    close(v['centerPct'], row['center_pct'], 'center')
    check(int(peak(v) < 5) == int(row['passes_5pp']), 'Endpoint decision mismatch')
    return v


def corrected(cycles, endpoints, gsm, mate, previous, mask, metrics):
    key = (gsm, 'baseline', mate[1])
    original = series(cycles[key], len(previous))
    check(original == previous, f'Changed original cycles for {gsm} {mate}')
    check_endpoints(original, endpoints[key])
    original_review = ends(original, (15, 29))
    for side in ('first', 'last'):
        close(original_review[side + 'PP'], metrics[f'wgbs_{mate.lower()}_{side}5_signed_pp'], gsm)
    key = (gsm, 'masked', mate[1])
    retained = series(cycles[key], len(previous))
    left, right = (mask[0], 0) if mate == 'R1' else mask[1:]
    result = check_endpoints(retained, endpoints[key])
    check((result['start'], result['end']) == (left + 1, len(previous) - right), f'Mask limits {gsm} {mate}')
    for i, (new, old) in enumerate(zip(retained, original)):
        if i < left or i >= len(original) - right:
            check(new == [0, 0], 'Masked-out calls retained')
        elif right:
            # The 3-prime exclusion is applied to each individual read length.
            check(all(a <= b for a, b in zip(new, old)), 'Masked counts exceed baseline')
        else:
            check(new == old, 'Unmasked counts changed')
    # The original policy used cycles 15–29. With R2 trimmed by 20 bp this
    # fixed window overlaps the first retained bases. Test all three centers.
    result['fixed15to29PeakPP'] = peak(ends(retained, (15, 29)))
    result['retained15to29PeakPP'] = peak(ends(retained, (left + 15, left + 29)))
    worst = max(peak(result), result['fixed15to29PeakPP'], result['retained15to29PeakPP'])
    check(worst < 5, f'Residual endpoint bias {gsm} {mate}')
    check((peak(original_review) >= 5) == (mate == 'R2'), f'Original flag changed {gsm} {mate}')
    return retained, result


def confirmed_decision(gsm, decision, archive, record):
    check(decision['policy_version'] == '1.0.0' and decision['assay'] == 'wgbs', 'Changed policy')
    check(decision['original_qc_status'] == archive['archiveQC'] == 'PASS', gsm)
    check(
        decision['study'] == archive['study'] and decision['stratum']['assembly'] == record['assembly'], gsm
    )
    check(decision['stratum']['layout'] == ('SE' if record['tissue'] == 'SE' else 'PE'), gsm)
    check(set(decision['confirmed']) == {'processing_receipt', 'release_identity_linked'}, gsm)
    check(
        decision['harmonized_qc_status'] == 'HOLD' and decision['gates'] == dict.fromkeys(PENDING, 'HOLD'),
        gsm,
    )
    for gate, expected in PENDING.items():
        missing = {
            r['code']
            for r in decision['findings'][gate]
            if r['category'] == 'required_evidence' and r['status'] == 'HOLD'
        }
        check(missing == expected, f'Re-evaluate requirements for {gsm}')
    flags = [r['code'] for r in decision['findings']['technical'] if r['category'] == 'hard_gate']
    check(
        flags == archive['technicalFlags'] == ([] if record['tissue'] == 'SE' else ['UNRESOLVED_R2_MBIAS']),
        gsm,
    )
    uses = decision['analysis_eligibility']
    check(uses.keys() == archive['uses'].keys() and len(uses) == 6, gsm)
    check(
        all(
            not d['eligible']
            and d['status'] == archive['uses'][k] == 'HOLD'
            and 'credible_target_signal' in d['missing_evidence']
            for k, d in uses.items()
        ),
        gsm,
    )
    metrics = decision['metrics']
    leftover = metrics['deduplication_summary']['Total count of deduplicated leftover sequences']
    check(int(leftover.split()[0]) == int(record['pairs_or_reads']), f'Deduplicated depth {gsm}')
    return metrics


class Sources:
    """Read public evidence from an explicit cache. Network use requires --fetch."""

    def __init__(self, directory, fetch=False):
        self.directory, self.fetch = directory, fetch
        self.directory.mkdir(parents=True, exist_ok=True)

    def get(self, name, url):
        p = self.directory / name
        if not p.exists() and self.fetch:
            data = subprocess.check_output(['curl', '-qfsSL', '--retry', '2', '--max-time', '120', url])
            check(data, 'Empty source')
            p.write_bytes(data)
        return p

    def encode(self, path):
        check(
            re.fullmatch(
                r'/(files|replicates|gembs-alignment-quality-metrics|bismark-quality-metrics)/[A-Za-z0-9-]+/',
                path,
            ),
            'ENCODE path',
        )
        url = ENCODE + path + '?format=json'
        if path.startswith(('/files/', '/replicates/')):
            url += '&frame=object'
        v = json.loads(self.get(path.split('/')[2] + '.json', url).read_bytes())
        check(v['status'] == 'released' and v['@id'] == path, path)
        return v

    def paired_submissions(self, probes):
        """Verify which runs actually contain pre-alignment read archives."""
        ncbi = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/'
        search = self.get(
            'prs-list.json', ncbi + 'esearch.fcgi?db=sra&term=PRJNA967261&retmax=100&retmode=json'
        )
        ids = sorted(json.loads(search.read_bytes())['esearchresult']['idlist'])
        check(len(set(ids)) == 22 and all(i.isdigit() for i in ids), 'Check SRA project membership')
        xml = self.get('prs-runs.xml', ncbi + 'efetch.fcgi?db=sra&id=' + ','.join(ids) + '&retmode=xml')
        runs = list(ET.parse(xml).getroot().iter('RUN'))
        report = self.get(
            'ena-study.tsv',
            'https://www.ebi.ac.uk/ena/portal/api/filereport?accession=PRJNA967261&result=read_run'
            '&fields=run_accession,study_accession,secondary_study_accession,sample_accession,'
            'experiment_accession,read_count,base_count,instrument_model,library_layout,submitted_ftp,'
            'submitted_format,fastq_md5,first_public&format=tsv',
        )
        ena = indexed(table(report), 'run_accession')
        check(
            len(runs) == 22
            and {r.get('accession') for r in runs} == ena.keys() == {p['run'] for p in probes.values()},
            'Check ENA and SRA run accessions',
        )
        mouse = {f'chr{i}' for i in range(1, 20)} | {'chrX', 'chrY', 'chrM'}
        aligned_reads = 0
        for r in runs:
            accession = r.get('accession')
            gsm = r.get('alias').removesuffix('_r1')
            q, p = ena[accession], probes[gsm]
            check(p['run'] == accession and q['fastq_md5'].split(';') == p['raw_archive_recorded_md5'], gsm)
            check(
                r.find('EXPERIMENT_REF').get('accession') == q['experiment_accession']
                and q['library_layout'] == 'PAIRED'
                and q['study_accession'] == 'PRJNA967261',
                gsm,
            )
            check(r.get('total_spots') == q['read_count'] and r.get('total_bases') == q['base_count'], gsm)
            reads = 2 * int(q['read_count'])
            files = [
                f.get('filename') for f in r.findall('SRAFiles/SRAFile') if f.get('supertype') == 'Original'
            ]
            if p['tissue'] == 'dorsal':
                check(q['instrument_model'] == 'Illumina HiSeq 4000' and r.get('assembly') == 'mm10', gsm)
                check(len(files) == 1 and files[0].endswith('.bam'), gsm)
                check({x.get('name') for x in r.findall('AlignInfo/Alignment')} == mouse, gsm)
                stats = r.find('.//Table[@name="PRIMARY_ALIGNMENT"]/Statistics')
                check(int(stats.find('Rows').get('count')) == reads, gsm)
                check(stats.find('Elements').get('count') == q['base_count'], gsm)
                aligned_reads += reads
            else:
                check(q['instrument_model'] == 'Illumina NovaSeq X Plus' and not r.get('assembly'), gsm)
                check(len(files) == 2 and all(f.endswith('.fastq.gz') for f in files), gsm)
                check(int(q['base_count']) == 150 * reads, gsm)
        check(aligned_reads == 2970779664, 'Check dorsal alignment count')
        print('SRA and ENA agree on 22 runs. All 2,970,779,664 dorsal reads have mouse primary alignments.')

    def human(self, gsm, row):
        geo = self.get(
            gsm + '.txt',
            'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=' + gsm + '&targ=self&form=text&view=full',
        ).read_text()
        check('!Sample_geo_accession = ' + gsm in geo and '!Sample_series_id = ' + row['GSE'] in geo, gsm)
        (experiment,) = re.findall(r'encode accession: (ENCSR[A-Z0-9]+)', geo)
        (library,) = re.findall(r'encode accession: (ENCLB[A-Z0-9]+)', geo)
        source = row['primary_source']
        check(source.startswith(ENCODE + '/gembs-alignment-quality-metrics/'), 'Unexpected source')
        metric = self.encode(source[len(ENCODE) :])
        (alignment,) = metric['quality_metric_of']
        bam = self.encode(alignment)
        dataset = '/experiments/' + experiment + '/'
        check(bam['dataset'] == dataset and bam['assembly'] == 'GRCh38' and bam['file_format'] == 'bam', gsm)
        inputs = [self.encode(p) for p in bam['derived_from'] if p.startswith('/files/ENCFF')]
        reads = [r for r in inputs if r['file_format'] == 'fastq']
        check(
            len(reads) == 2
            and {r['paired_end'] for r in reads} == {'1', '2'}
            and all(r['dataset'] == dataset for r in reads)
            and {r['paired_with'] for r in reads} == {r['@id'] for r in reads},
            gsm,
        )
        check(sum(r['read_count'] for r in reads) == metric['sequenced_reads'], gsm)
        (replicate,) = {r['replicate'] for r in reads}
        rep = self.encode(replicate)
        check(rep['experiment'] == dataset and rep['library'] == '/libraries/' + library + '/', gsm)
        pct = 100 * metric['conversion_rate']
        count = metric['reads_under_conversion_control']
        check(count > 0 and 0 < pct <= 100 and f'{count} reads' in row['evidence_detail'], gsm)
        close(round(pct, 6), row['external_sample_control_pct'], gsm)
        check(
            row['external_evidence_scope'] == 'ENCODE_sample_specific_external'
            and not row['external_study_mean_pct'],
            gsm,
        )
        info = dict(
            scope='external_library',
            pct=round(pct, 6),
            controlReads=count,
            library=library,
            experiment=experiment,
            alignment=bam['accession'],
        )
        url = row['ENCODE_Bismark_source']
        if url:
            check(url.startswith(ENCODE + '/bismark-quality-metrics/'), gsm)
            data = self.encode(url[len(ENCODE) :])
            check(
                data['attachment']['download'].startswith(experiment + '_rep1_1_')
                and all(p.split('/')[2] in geo for p in data['quality_metric_of']),
                gsm,
            )
            percentages = {
                100 - float(data[f'lambda C methylated in {c} context'].removesuffix('%'))
                for c in ('CpG', 'CHG', 'CHH')
            }
            (value,) = percentages
            close(value, row['ENCODE_Bismark_100_minus_lambda_mC_pct_all_contexts'], gsm)
            info.update(bismarkPct=value, bismarkSource=url)
        return info

    def mouse(self, gsm, row):
        pmc, mean, spike = MOUSE[row['GSE']]
        check(row['external_evidence_scope'] == 'study_mean' and not row['external_sample_control_pct'], gsm)
        close(mean, row['external_study_mean_pct'], gsm)
        close(spike, row['author_lambda_spike_in_pct'], gsm)
        check(row['primary_source'] == 'https://pmc.ncbi.nlm.nih.gov/articles/' + pmc + '/', gsm)
        name = pmc + '-full.xml' if pmc == 'PMC4095776' else pmc + '.xml'
        paper = self.get(name, 'https://www.ebi.ac.uk/europepmc/webservices/rest/' + pmc + '/fullTextXML')
        text = ' '.join(ET.parse(paper).getroot().itertext()).lower()
        phrase = 'averaging 99.4%' if pmc == 'PMC4095776' else '99.5% on average'
        check('unmethylated lambda dna' in text and phrase in text, 'Check published study mean')
        if pmc == 'PMC13144388':
            ev = self.get(
                'DatasetEV1.xlsx',
                'https://pmc-oa-opendata.s3.amazonaws.com/PMC13144388.1/44320_2026_195_MOESM3_ESM.xlsx',
            )
            check(
                digest(ev) == '90177673df7cbf6aec837becf168aadc7951beead4245b04851d0b9e5f5ce16c',
                'Changed EV1',
            )
            with ZipFile(ev) as z:
                fields = ' '.join(ET.fromstring(z.read('xl/sharedStrings.xml')).itertext()).lower()
            check('average cpg depth' in fields and 'conversion' not in fields, 'Review EV1')
        info = dict(scope='study_mean', pct=mean)
        if row['HPC_lambda_prefix_pairs']:
            pairs, matches = int(row['HPC_lambda_prefix_pairs']), int(row['HPC_lambda_prefix_aligned_pairs'])
            check(pairs == 250000 and matches == 0, gsm)
            info.update(prefixPairs=pairs, prefixMatches=matches)
        return info


def check_tools(probe, gsm, script):
    check(probe['gsm'] == gsm and probe['probe_sha256'] == digest(Path(__file__).with_name(script)), gsm)
    check(probe['control_reference_sha256'] == CONTROL and probe['host_reference'] == 'mm10', gsm)
    check(canonical_digest(probe['executables_sha256']) == PROBE_TOOLS_SHA, 'Changed probe executables')
    check(probe['bismark_version'] == '0.25.1' and probe['cutadapt_version'] == '5.2', gsm)
    check(
        probe['raw_manifest_sha256'] == 'd0015d28b70c25c3b9b038692977a999da10c978c296239b31f138a4daf89dd4',
        gsm,
    )


def prefix_counts(probe, unit):
    """Use the observed C-to-T calls, separately from study and library estimates."""
    gsm = probe['gsm']
    n = probe['input_prefix_' + unit]
    matches = probe[unit + '_initially_aligned_to_control']
    check(0 <= matches <= n, gsm)
    info = {'prefix' + unit.title(): n, 'prefixMatches': matches}
    if not matches:
        check(
            probe['status'] == 'control_not_observed_in_prefix' and 'observed_conversion_pct' not in probe,
            gsm,
        )
        return info
    specific = probe['control_specific_' + unit]
    check(
        0 <= specific <= matches and matches == specific + probe[unit + '_removed_due_to_host_alignment'], gsm
    )
    info['prefixSpecific'] = specific
    if specific:
        check(probe['status'] == 'control_measured_in_prefix', gsm)
        counts = probe['counts_by_context']
        check(set(counts) == {'CpG', 'CHH', 'CHG'}, gsm)
        v = [[x['unmethylated'], x['methylated']] for x in counts.values()]
        check(all(type(n) is int and n >= 0 for pair in v for n in pair), gsm)
        rate, total = fraction(v)
        dedup = probe['control_specific_' + unit + '_after_dedup']
        check(total == probe['cytosine_calls'] and 0 < dedup <= specific, gsm)
        close(rate, probe['observed_conversion_pct'], gsm)
        info.update(prefixPct=round(rate, 6), prefixCalls=total, prefixDedup=dedup)
    else:
        check(
            probe['status'] == 'no_control_specific_' + unit + '_in_prefix'
            and 'observed_conversion_pct' not in probe,
            gsm,
        )
    return info


def check_prefix(probe, gsm, row, mask):
    check_tools(probe, gsm, 'probe_gse231658.py')
    check(probe['tissue'] == row['tissue'] and probe['input_prefix_pairs'] == 250000, gsm)
    check(probe['planned_mask'] == dict(zip(('r1_5prime', 'r2_5prime', 'r2_3prime'), mask)), gsm)
    if probe['status'] == 'control_measured_in_prefix':
        check(probe['mask'] == probe['planned_mask'], gsm)
    return prefix_counts(probe, 'pairs')


def check_single(probe):
    gsm = 'GSM1051162'
    check_tools(probe, gsm, 'probe_gsm1051162.py')
    check(probe['helper_sha256'] == digest(Path(__file__).with_name('probe_gse231658.py')), gsm)
    check(probe['mask'] == {'r1_5prime': 0}, gsm)
    runs = probe['runs']
    check(
        canonical_digest(sorted([r['run'], r['recorded_md5']] for r in runs)) == SINGLE_INPUTS_SHA,
        'Changed GSM1051162 runs',
    )
    prefixes = {r['input_prefix_sha256'] for r in runs}
    check(len(prefixes) == 15 and all(re.fullmatch('[0-9a-f]{64}', f) for f in prefixes), gsm)
    check(
        all(
            0 <= r.get('dedup', 0) <= r.get('specific', 0) <= r['matched'] <= r['reads'] == 250000
            for r in runs
        ),
        gsm,
    )
    info = prefix_counts(probe, 'reads')
    for name, key in [
        ('reads', 'prefixReads'),
        ('matched', 'prefixMatches'),
        ('specific', 'prefixSpecific'),
        ('dedup', 'prefixDedup'),
    ]:
        check(sum(r.get(name, 0) for r in runs) == info.get(key, 0), f'{gsm} {name}')
    return dict(info, prefixRuns=len(runs))


def check_inputs(probes):
    rows, prefixes = [], set()
    for gsm, probe in probes.items():
        run = probe['run']
        for mate, md5 in enumerate(probe['raw_archive_recorded_md5'], 1):
            rows.append([gsm, run, f'{run}_{mate}.fastq.gz', md5])
        files = probe['uncompressed_input_prefix_sha256']
        check(len(files) == 2 and all(re.fullmatch('[0-9a-f]{64}', f) for f in files), gsm)
        prefixes.update(files)
    check(len(prefixes) == 44, 'Duplicate FASTQ prefixes')
    check(canonical_digest(sorted(rows)) == PAIRED_INPUTS_SHA, 'Changed paired input manifest')


def verify_coverage(m, chrom):
    expected = {f'chr{i}' for i in range(1, 23 if m['assembly'] == 'hg38' else 20)} | {'chrX', 'chrY'}
    check({r['chrom'] for r in chrom} == expected and len(chrom) == len(expected), m['sample'])
    for col in chrom[0]:
        if col not in ('chrom', 'sample'):
            check(int(m[col]) == sum(int(r[col]) for r in chrom), col)
    retained = sum(int(m[k]) for k in ('m_all', 'u_all'))
    base = sum(int(m['baseline_' + k]) for k in ('m_all', 'u_all'))
    check(0 < retained <= base, m['sample'])
    close(retained / base, m['retained_fraction'], m['sample'])
    close(100 * int(m['m_all']) / retained, m['masked_pct'], m['sample'])
    if m['mode'] == 'xm':
        check(m['exact_unmasked_dyad_and_cycle_check'] == '1', m['sample'])
    return 100 * retained / base


def build(args):
    check(digest(args.archive / 'SHA256SUMS') == ARCHIVE_SHA, 'Wrong 20261202 archive')
    hashes = dict(
        reversed(line.split(None, 1)) for line in (args.archive / 'SHA256SUMS').read_text().splitlines()
    )
    qc = args.archive / 'counts/qc'
    for filename in ('manifest.tsv', 'cycles.tsv.gz', 'endpoint_bias.tsv', 'chromosomes.tsv'):
        check(digest(qc / filename) == hashes['counts/qc/' + filename], f'Wrong input {filename}')
    check(
        digest(ARCHIVED_QC) == ORIGINAL_SHA and digest(args.conversion) == CONVERSION_SHA,
        'Wrong library evidence',
    )
    evidence = indexed(table(args.conversion), 'GSM')
    original = json.loads(ARCHIVED_QC.read_bytes())
    manifest = indexed(table(qc / 'manifest.tsv'), 'sample')
    with args.decisions.open() as f:
        decisions = indexed((d for d in map(json.loads, f) if d['assay'] == 'wgbs'), 'sample')
    check(
        canonical_digest([decisions[k] for k in sorted(decisions)]) == WGBS_ROWS_SHA,
        'Harmonized WGBS decisions changed. Reassess the current release.',
    )
    check(
        len(manifest) == 26
        and manifest.keys() == decisions.keys() == evidence.keys() == original['samples'].keys(),
        'Different samples in the three releases',
    )
    check(
        Counter(r['mode'] for r in manifest.values()) == {'xm': 20, 'reuse': 5, 'baseline': 1},
        'Extraction mode',
    )
    cycles = defaultdict(list)
    for r in table(qc / 'cycles.tsv.gz'):
        cycles[r['sample'], r['stage'], r['mate']].append(r)
    endpoints = indexed(table(qc / 'endpoint_bias.tsv'), 'sample', 'stage', 'mate')
    expected = {
        (gsm, stage, mate[1])
        for gsm, r in original['samples'].items()
        for mate in r['countsByCycle']
        for stage in ('baseline', 'masked')
    }
    check(expected == endpoints.keys() == cycles.keys() and len(expected) == 102, 'Missing cycle table')
    chrom = defaultdict(list)
    for r in table(qc / 'chromosomes.tsv'):
        chrom[r['sample']].append(r)
    check(chrom.keys() == manifest.keys(), 'Unknown chromosome table')
    src = Sources(args.sources, args.fetch)
    probes = {}
    if args.probes:
        files = args.probes.glob('*/summary.json')
        probes = indexed((json.loads(p.read_bytes()) for p in files), 'gsm')
        check(
            probes.keys() == {gsm for gsm, r in manifest.items() if r['tissue'] in ('dorsal', 'tail')},
            'All 22 GSE231658 prefixes are required',
        )
        check_inputs(probes)
        src.paired_submissions(probes)
    samples = {}
    for gsm, m in sorted(manifest.items()):
        a, c = original['samples'][gsm], evidence[gsm]
        metrics = confirmed_decision(gsm, decisions[gsm], a, m)
        mask = tuple(int(m[col]) for col in ('r1_5', 'r2_5', 'r2_3'))
        check(mask == MASKS[m['tissue']] and m['masked_endpoint_pass'] == '1', gsm)
        retained = verify_coverage(m, chrom[gsm])
        totals, results = {}, {}
        for mate, previous in a['countsByCycle'].items():
            totals[mate], results[mate] = corrected(cycles, endpoints, gsm, mate, previous, mask, metrics)
        close(metrics['chh_conversion_proxy_pct'], c['archive_1_minus_CHH_proxy_pct'], gsm)
        check(c['GSE'] == a['study'] and c['archive_assembly'] == m['assembly'], gsm)
        method = src.human if m['assembly'] == 'hg38' else src.mouse
        control = method(gsm, c)
        control.update(source=c['primary_source'], proxyPct=metrics['chh_conversion_proxy_pct'])
        if gsm in probes:
            info = check_prefix(probes[gsm], gsm, m, mask)
            check(all(control.get(k, v) == v for k, v in info.items()), 'Changed previous prefix ' + gsm)
            control.update(info)
        if args.single and gsm == 'GSM1051162':
            control.update(check_single(json.loads(args.single.read_bytes())))
        # Source evidence and numerical tests only. The archive's gates and
        # scientific-use decisions have separate, attributed review semantics.
        technical = dict(
            processingReceipt=True,
            endpointScreen='PASS',
            externalLibraryControl=control['scope'] == 'external_library',
        )
        samples[gsm] = dict(
            study=a['study'],
            assembly=m['assembly'],
            mask=mask,
            technical=technical,
            retainedPct=round(retained, 6),
            dyads5x=int(m['dyads_5x']),
            ends=results,
            countsByCycle=totals,
            conversion=control,
        )
    profiles = [v for s in samples.values() for v in s['ends'].values()]
    print(
        f'26 libraries, 51 corrected read series, maximum residual {max(map(peak, profiles)):.6f} pp. '
        f'Fixed 15–29 {max(v["fixed15to29PeakPP"] for v in profiles):.6f} pp. '
        f'Retained 15–29 {max(v["retained15to29PeakPP"] for v in profiles):.6f} pp.'
    )
    print(
        'Conversion sources',
        dict(Counter(s['conversion']['scope'] for s in samples.values())),
        'libraries probed',
        sum('prefixMatches' in s['conversion'] for s in samples.values()),
        'prefixes with measurements',
        sum('prefixPct' in s['conversion'] for s in samples.values()),
    )
    return dict(
        version=VERSION,
        decisionSha256=original['decisionSha256'],
        harmonizedWgbsRowsSha256=WGBS_ROWS_SHA,
        samples=samples,
    )


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    for field in ('archive', 'decisions', 'conversion', 'sources', 'out'):
        p.add_argument('--' + field, required=True, type=Path)
    p.add_argument('--probes', type=Path, help='optional directory of 22 new prefix receipts')
    p.add_argument(
        '--single', type=Path, help='optional GSM1051162 receipt for the 15 pooled single-end runs'
    )
    p.add_argument('--fetch', action='store_true', help='retrieve missing public control references only')
    p.add_argument('--check', action='store_true', help='verify the current output without writing it')
    args = p.parse_args()
    output = json.dumps(build(args), separators=(',', ':'), sort_keys=True, allow_nan=False) + '\n'
    if args.out.suffix == '.js':
        check(args.probes and args.single, 'The public asset requires both mouse control screens')
        output = 'window.wgbsCorrectedQC=' + output.rstrip() + ';\n'
    if args.check:
        check(args.out.read_text() == output, 'Rebuild the corrected QC file')
    else:
        args.out.write_text(output)
