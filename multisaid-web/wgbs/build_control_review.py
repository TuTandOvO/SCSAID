"""Publish only reconciled aggregate counters from the retained WGBS control audits.

Usage: python3 wgbs/build_control_review.py REVIEW_DIRECTORY --batch SNAPSHOT --sha256 SHA [--check]
Use the output of the verified aggregate replay. --check never writes files.
"""
import argparse
import base64
import csv
import hashlib
import json
import re
from pathlib import Path

ASSETS = Path(__file__).resolve().parents[1] / 'shared_web/assets'
PINS = {
    'WGBS-sampled-controls.csv': '54d0f61842d48cdcbc72022ca21feee23ef71ba70d628ab63ef51b1a233fde15',
    'wgbs/review-v4/libraries.tsv': '09a76feb7decd16f364e355fe8acccf078fb230920fcdf6fb6705055130f41d6',
    'wgbs/review-v4/single-end-runs.tsv': '4e299a0106b910d9a11297be4da45057ee9294e9ad01d407718bab8a4510d2dc',
}
ASSET = ASSETS/'wgbs-control-review.js'
PREFIX = 'window.wgbsControlReview='
# GSE231658 array index, accession and pair count from the archived coverage/runs.tsv.
PAIRED = {
    'GSM8800284': (1, 'SRR32381959', 440201694),
    'GSM8800285': (2, 'SRR32381958', 331190657),
    'GSM8800286': (3, 'SRR32381957', 388933009),
    'GSM8800287': (4, 'SRR32381956', 421595657),
    'GSM8800288': (5, 'SRR32381955', 453820581),
    'GSM8800289': (6, 'SRR32381954', 310140431),
    'GSM8800290': (7, 'SRR32381953', 495135296),
    'GSM8800291': (8, 'SRR32381952', 531674875),
    'GSM8800292': (9, 'SRR32381951', 370458991),
    'GSM8800293': (10, 'SRR32381950', 439589014),
}
CHUNK_SIZE = 4_000_000
SUMMARY_PINS = {
    'GSM8800284': 'afe220f24e57b5012775ba6f4e2a9781c03e6f179b077ae4730f06d1bcb40735',
    'GSM8800287': '17c2b67763de0c24da3fcae0a9a423c74b369f6ab91f67708436dcfc36e0a309',
}
BASELINE = {'GSM1051162', 'GSM8800285', 'GSM8800286', *SUMMARY_PINS}
BASELINE_SHA256 = 'bdfdedbbea31e7409e3151e90290cdb5b04bfb64843471ea50e458bad20076a6'
STAGES = {'before_dedup': 'specific', 'after_dedup': 'control_specific.deduplicated'}
REPORTS = {'summary.json', 'control.log', 'dedup.log'} | {
    f'{stage}/{stem}{suffix}' for stage, stem in STAGES.items()
    for suffix in ('.M-bias.txt', '_splitting_report.txt')
}


def check(ok, context):
    if not ok:
        raise ValueError(f'Control review mismatch for {context}')


def unique_fields(pairs):
    fields = dict(pairs)
    check(len(fields) == len(pairs), 'duplicate JSON key')
    return fields


def serialize(report):
    return (PREFIX + json.dumps(report, sort_keys=True, indent=2, allow_nan=False) + ';\n').encode()


def valid_count(value):
    # The browser reads these as JavaScript numbers.
    return type(value) is int and 0 <= value < 2**53


def integers(record, keys):
    return all(valid_count(record.get(k)) for k in keys)


def digest(value):
    return isinstance(value, str) and value != '0'*64 and re.fullmatch('[0-9a-f]{64}', value)


def read(path, expected):
    raw = path.read_bytes()
    check(hashlib.sha256(raw).hexdigest() == expected, path.name)
    return raw.decode('utf-8-sig')


def table(root, name):
    lines = read(root/name, PINS[name]).splitlines()
    return list(csv.DictReader(lines, delimiter=',' if name.endswith('.csv') else '\t'))


def counts(converted, calls, rate):
    converted, calls = int(converted), int(calls)
    check(0 <= converted <= calls and calls and abs(float(rate) - 100*converted/calls) < 1e-6,
          'conversion rate')
    return [converted, calls]


def validate(report, qc):
    check(report['decisionSha256'] == qc['decisionSha256'] and report['version'] == qc['version'],
          'archive')
    roster = {gsm for gsm, data in qc['samples'].items() if 'prefixPct' in data['conversion']}
    check(set(report['samples']) == roster and len(roster) == 11, 'sampled controls')
    for gsm, review in report['samples'].items():
        pilot = qc['samples'][gsm]['conversion']
        check(integers(review, ['discarded','ambiguous','excluded'])
              and review['excluded'] + pilot['prefixSpecific'] == pilot['prefixMatches']
              and review['ambiguous'] <= pilot['prefixSpecific'], gsm)
        if 'full' not in review:
            check(gsm not in BASELINE, f'missing published report {gsm}')
            continue
        full = review['full']
        check(isinstance(full, dict) and full, gsm)
        check(full['status'] == 'PARTIAL' and full['scientificUse'] == 'HOLD', gsm)
        check(integers(full, ['input','discarded','specific','retained'])
              and full['input'] > pilot.get('prefixPairs', pilot.get('prefixReads'))
              and 0 < full['retained'] <= full['specific'] < full['input']
              and 0 < full['discarded'] <= full['input'] - full['specific'], gsm)
        for phase in ['before','after']:
            n, total = full[phase]
            check(valid_count(n) and valid_count(total) and n <= total and total > 0, gsm)
        before, after = full['before'], full['after']
        check(after[0] <= before[0] and after[1]-after[0] <= before[1]-before[0], gsm)
        if 'prefixRuns' in pilot:
            check(integers(full, ['firstInput', 'firstRetained'])
                  and 0 < full['firstRetained'] <= full['firstInput'] < full['input']
                  and 0 <= full['retained']-full['firstRetained'] <= full['input']-full['firstInput'], gsm)
        else:
            check(full['input'] == PAIRED[gsm][2] and not {'firstInput', 'firstRetained'} & full.keys(), gsm)
    # Reproduce the five reviewed reports and every pilot even as new results arrive.
    baseline = {gsm: {k: v for k, v in row.items() if k != 'full' or gsm in BASELINE}
                for gsm, row in report['samples'].items()}
    check(hashlib.sha256(serialize(dict(report, samples=baseline))).hexdigest() == BASELINE_SHA256,
          'published control baseline')


def check_progress(row):
    gsm = row['gsm']
    index, run, pairs = PAIRED[gsm]
    check(integers(row, ['index', 'closed_chunks', 'expected_chunks', 'checked_pairs', 'expected_pairs',
                         'too_short', 'too_many_N', 'trimmed_pairs', 'no_hit', 'multiple', 'matched',
                         'extraction_discards', 'affected_chunks']), gsm)
    closed, lost = row['closed_chunks'], row['extraction_discards']
    check((row['index'], row['run'], row['expected_pairs']) == (index, run, pairs)
          and row['scientific_use'] == 'HOLD' and digest(row['closed_evidence_sha256'])
          and (row['closed_evidence_sha256'] == hashlib.sha256(b'').hexdigest()) == (closed == 0)
          and row['expected_chunks'] == (pairs+CHUNK_SIZE-1)//CHUNK_SIZE
          and closed <= row['expected_chunks'] and row['checked_pairs'] == min(pairs, closed*CHUNK_SIZE)
          and row['checked_pairs'] == row['too_short'] + row['too_many_N'] + row['trimmed_pairs']
          and row['trimmed_pairs'] == row['no_hit'] + row['multiple'] + row['matched'] + lost
          and bool(lost) == bool(row['affected_chunks']) and row['affected_chunks'] <= min(lost, closed), gsm)
    if row['final'] is None:
        if row['status'] == 'INCOMPLETE':
            check(row['scheduler'] == 'RUN', gsm)
        else:
            check(not closed and row['scheduler'] in ('PEND', 'RUN', 'NOT_LISTED')
                  and row['status'] == ('QUEUED' if row['scheduler'] == 'PEND' else 'NO_RECEIPT'), gsm)
    else:
        check(closed == row['expected_chunks'] and lost and row['status'] == 'PARTIAL'
              and row['scheduler'] in ('RUN', 'DONE', 'NOT_LISTED'), gsm)


def completed(row):
    gsm, final = row['gsm'], row['final']
    check(integers(final, ['host_discards', 'host_removed', 'specific', 'retained', 'removed_duplicates'])
          and final['host_discards'] == 0 and final['specific'] + final['host_removed'] == row['matched']
          and final['specific'] == final['retained'] + final['removed_duplicates']
          and final['warnings'] == ['control_genomic_extraction_discards'], gsm)
    refs = final['reports_sha256']
    check(set(refs) == REPORTS and all(map(digest, refs.values()))
          and final['summary_sha256'] == refs['summary.json']
          and (gsm not in SUMMARY_PINS or refs['summary.json'] == SUMMARY_PINS[gsm]), gsm)

    def stage(key, expected):
        section = final[key]
        name = STAGES[key] + '_splitting_report.txt'
        contexts = section['counts_by_context']
        check(section['report'] == name and section['splitting_report_sha256'] == refs[f'{key}/{name}']
              and integers(section, ['processed_pairs', 'cytosine_calls'])
              and section['processed_pairs'] == expected
              and type(section['observed_conversion_pct']) in (int, float)
              and set(contexts) == {'CpG', 'CHG', 'CHH'}, gsm)
        for context, values in contexts.items():
            keys = {'methylated', 'unmethylated'}
            check(set(values) == keys and integers(values, keys), gsm)
            if key == 'after_dedup':
                before = final['before_dedup']['counts_by_context'][context]
                check(all(values[k] <= before[k] for k in values), gsm)
        check(sum(sum(c.values()) for c in contexts.values()) == section['cytosine_calls'], gsm)
        return counts(sum(c['unmethylated'] for c in contexts.values()), section['cytosine_calls'],
                      section['observed_conversion_pct'])

    return dict(status=row['status'], scientificUse=row['scientific_use'], input=row['checked_pairs'],
                discarded=row['extraction_discards'], specific=final['specific'], retained=final['retained'],
                before=stage('before_dedup', final['specific']), after=stage('after_dedup', final['retained']))


def check_attempts(snapshot):
    rows = snapshot['libraries']
    evidence = [row['closed_evidence_sha256'] for row in rows if row['closed_chunks']]
    check(len(evidence) == len(set(evidence)), 'reused chunk evidence')
    finals = [row['final'] for row in rows if row['final'] is not None]
    check(len({f['summary_sha256'] for f in finals}) == len(finals), 'reused library summary')
    reports = {}
    for final in finals:
        for stage in STAGES:
            section = final[stage]
            signature = (stage, section['processed_pairs'], section['counts_by_context'])
            check(reports.setdefault(section['splitting_report_sha256'], signature) == signature,
                  'conflicting counts for the same splitting report')
    if 'retired' not in snapshot:
        check('wait_checksums_sha256' not in snapshot and all('source_job' not in r for r in rows),
              'missing retry history')
        return
    retired = snapshot['retired']
    excluded = retired['excluded_chunks']
    check(retired['scheduler'] == 'EXIT' and digest(retired['source_sha256'])
          and digest(snapshot['wait_checksums_sha256']) and all(map(valid_count, excluded.values()))
          and integers(snapshot, ['excluded']) and snapshot['excluded'] in (0, 3*sum(excluded.values())),
          'retired evidence')
    groups = {True: set(), False: set()}
    for row in rows:
        check(integers(row, ['source_job']) and row['source_job'] > 0, row['gsm'])
        check(row['final'] is not None or row['scheduler'] in ('RUN', 'PEND'), row['gsm'])
        groups[row['gsm'] in excluded].add(row['source_job'])
    check(excluded.keys() <= {r['gsm'] for r in rows} and groups[True]
          and groups[True].isdisjoint(groups[False]), 'mixed original and replacement jobs')


def add_batch(samples, snapshot):
    expected = {gsm for gsm, sample in samples.items() if 'full' not in sample}
    rows = snapshot['libraries']
    check(snapshot['scientific_use'] == 'HOLD' and expected <= PAIRED.keys()
          and len(rows) == len(expected) and {r['gsm'] for r in rows} == expected, 'batch roster')
    check(digest(snapshot['archive_sha256']) and digest(snapshot['previous_sha256'])
          and integers(snapshot, ['files', 'unchanged', 'added'])
          and snapshot['files'] == snapshot['unchanged'] + snapshot['added'], 'batch evidence')
    additions = {}
    for row in rows:
        check_progress(row)
        if row['final'] is not None:
            additions[row['gsm']] = completed(row)
    check_attempts(snapshot)
    check(snapshot['files'] == 3*sum(row['closed_chunks'] for row in rows) + len(REPORTS)*len(additions),
          'batch file count')
    for gsm, full in additions.items():
        samples[gsm]['full'] = full


def build(root, batch=None, pin=None):
    check(batch is not None and pin, 'missing verified --batch and --sha256')
    qc = json.loads((ASSETS/'wgbs-corrected-qc.js').read_text().split('=', 1)[1].rstrip(';\n'))
    samples = {}
    for row in table(root, 'WGBS-sampled-controls.csv'):
        gsm = row['Library']
        pilot = qc['samples'][gsm]['conversion']
        if gsm in PAIRED:
            check(row['Run IDs'] == PAIRED[gsm][1] and row['Input unit'] == 'pair', gsm)
        lost = int(row['Discarded during control extraction'])
        check(gsm not in samples and row['Archived scientific use'] == 'HOLD'
              and row['Extraction check'] == ('PARTIAL' if lost else 'VERIFIED')
              and int(row['Discarded during host extraction']) == 0
              and int(row['Input units sampled']) == pilot.get('prefixPairs', pilot.get('prefixReads'))
              and int(row['Control alignments retained']) == pilot['prefixMatches']
              and int(row['After host filtering']) == pilot['prefixSpecific']
              and int(row['After deduplication']) == pilot['prefixDedup']
              and int(row['Calls after deduplication']) == pilot['prefixCalls']
              and abs(float(row['Conversion after (%)']) - pilot['prefixPct']) < 1e-6, gsm)
        samples[gsm] = dict(discarded=lost, ambiguous=int(row['Nonunique host hits retained']),
                            excluded=int(row['Removed as unique host alignments']))
    for row in table(root, 'wgbs/review-v4/libraries.tsv'):
        gsm = row['gsm']
        check('full' not in samples[gsm] and int(row['host_discards']) == 0
              and int(row['matched']) == int(row['control_specific']) + int(row['host_removed']), gsm)
        samples[gsm]['full'] = dict(status=row['status'], scientificUse=row['scientific_use'],
            input=int(row['input']), discarded=int(row['control_discards']), specific=int(row['control_specific']),
            retained=int(row['retained']), before=counts(row['before_converted'],row['before_calls'],row['before_pct']),
            after=counts(row['after_converted'],row['after_calls'],row['after_pct']))
    runs = table(root, 'wgbs/review-v4/single-end-runs.tsv')
    single = samples['GSM1051162']['full']
    check(len(runs) == 15 and runs[0]['run'] == 'SRR630336' and
          all(sum(int(r[k]) for r in runs) == single[target] for k,target in
              [('input_reads','input'),('retained','retained')]), 'single-end runs')
    single.update(firstInput=int(runs[0]['input_reads']), firstRetained=int(runs[0]['retained']))
    snapshot = json.loads(read(batch, pin), object_pairs_hook=unique_fields)
    try:
        add_batch(samples, snapshot)
    except (KeyError, TypeError, AttributeError, OverflowError) as error:
        raise ValueError(f'Malformed control snapshot: {error}') from error
    report = dict(decisionSha256=qc['decisionSha256'], version=qc['version'], samples=samples)
    validate(report, qc)
    return report


def sync(report, check_only=False):
    raw = serialize(report)
    previous = ASSET.read_bytes() if ASSET.exists() else None
    if previous is not None:
        current = json.loads(previous.decode().removeprefix(PREFIX).rstrip(';\n'), object_pairs_hook=unique_fields)
        for gsm, row in current['samples'].items():
            if 'full' in row:
                check(report['samples'].get(gsm, {}).get('full') == row['full'],
                      f'published report {gsm} would be lost or changed')
    sri = 'sha384-' + base64.b64encode(hashlib.sha384(raw).digest()).decode()
    html = ASSETS.parent/'assays/methylation/index.html'
    original = html.read_text()
    tag = f'<script defer src="/assets/{ASSET.name}?v={hashlib.sha256(raw).hexdigest()[:12]}" integrity="{sri}"></script>'
    page, changed = re.subn(r'<script defer src="/assets/wgbs-control-review\.js\?v=[^"]+" integrity="[^"]+"></script>',
                             tag, original)
    check(changed == 1, 'review script integrity tag')
    if check_only:
        check(previous == raw, 'stale review asset')
        check(page == original, 'stale review integrity tag')
    else:
        if previous != raw:
            ASSET.write_bytes(raw)
        if page != original:
            html.write_text(page)
    return sri


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('review', type=Path)
    parser.add_argument('--batch', type=Path, required=True)
    parser.add_argument('--sha256', required=True)
    parser.add_argument('--check', action='store_true', help='Verify asset and integrity tag without writing')
    args = parser.parse_args()
    try:
        sri = sync(build(args.review, args.batch, args.sha256), args.check)
    except ValueError as error:
        parser.error(str(error))
    print(sri)


if __name__ == '__main__':
    main()
