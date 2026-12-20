"""Publish only reconciled aggregate counters from the retained WGBS control audits.

Usage: python3 wgbs/build_control_review.py REVIEW_DIRECTORY [--batch SNAPSHOT --sha256 SHA]
The optional batch is the output of the verified aggregate replay, never a live job log.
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


def check(ok, context):
    if not ok:
        raise ValueError(f'Control review mismatch for {context}')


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
        check(all(type(review[k]) is int and review[k] >= 0 for k in ['discarded','ambiguous','excluded'])
              and review['excluded'] + pilot['prefixSpecific'] == pilot['prefixMatches']
              and review['ambiguous'] <= pilot['prefixSpecific'], gsm)
        full = review.get('full')
        if not full:
            continue
        check(full['status'] == 'PARTIAL' and full['scientificUse'] == 'HOLD', gsm)
        check(all(type(full[k]) is int and full[k] >= 0 for k in ['input','discarded','specific','retained'])
              and full['input'] > pilot.get('prefixPairs', pilot.get('prefixReads'))
              and 0 < full['retained'] <= full['specific'] < full['input']
              and 0 < full['discarded'] <= full['input'] - full['specific'], gsm)
        for phase in ['before','after']:
            n, total = full[phase]
            check(type(n) is int and type(total) is int and 0 <= n <= total and total > 0, gsm)
        check(full['after'][1] <= full['before'][1], gsm)
        if 'prefixRuns' in pilot:
            check(0 < full['firstInput'] <= full['input'] and 0 < full['firstRetained'] <= full['retained'], gsm)


def add_batch(samples, snapshot):
    check(snapshot['scientific_use'] == 'HOLD', 'batch')
    for row in snapshot['libraries']:
        gsm, final = row['gsm'], row['final']
        if final is None:
            continue
        check('full' not in samples[gsm] and row['status'] == 'PARTIAL' and row['scientific_use'] == 'HOLD'
              and row['closed_chunks'] == row['expected_chunks'] and row['checked_pairs'] == row['expected_pairs']
              and final['host_discards'] == 0 and final['specific'] + final['host_removed'] == row['matched']
              and final['specific'] == final['retained'] + final['removed_duplicates'], gsm)
        def stage(phase):
            section = final[phase+'_dedup']
            contexts = section['counts_by_context'].values()
            check(sum(sum(c.values()) for c in contexts) == section['cytosine_calls'], gsm)
            return counts(sum(c['unmethylated'] for c in contexts), section['cytosine_calls'],
                          section['observed_conversion_pct'])
        samples[gsm]['full'] = dict(status=row['status'], scientificUse=row['scientific_use'],
            input=row['checked_pairs'], discarded=row['extraction_discards'], specific=final['specific'],
            retained=final['retained'], before=stage('before'), after=stage('after'))


def build(root, batch=None, pin=None):
    qc = json.loads((ASSETS/'wgbs-corrected-qc.js').read_text().split('=', 1)[1].rstrip(';\n'))
    samples = {}
    for row in table(root, 'WGBS-sampled-controls.csv'):
        gsm = row['Library']
        pilot = qc['samples'][gsm]['conversion']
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
    if batch:
        add_batch(samples, json.loads(read(batch, pin)))
    report = dict(decisionSha256=qc['decisionSha256'], version=qc['version'], samples=samples)
    validate(report, qc)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('review', type=Path)
    parser.add_argument('--batch', type=Path)
    parser.add_argument('--sha256')
    args = parser.parse_args()
    report = build(args.review, args.batch, args.sha256)
    raw = (PREFIX + json.dumps(report, sort_keys=True, indent=2) + ';\n').encode()
    sri = 'sha384-' + base64.b64encode(hashlib.sha384(raw).digest()).decode()
    html = ASSETS.parent/'assays/methylation/index.html'
    tag = f'<script defer src="/assets/{ASSET.name}?v={hashlib.sha256(raw).hexdigest()[:12]}" integrity="{sri}"></script>'
    page, changed = re.subn(r'<script defer src="/assets/wgbs-control-review\.js\?v=[^"]+" integrity="[^"]+"></script>',
                             tag, html.read_text())
    check(changed == 1, 'review script integrity tag')
    ASSET.write_bytes(raw)
    html.write_text(page)
    print(sri)


if __name__ == '__main__':
    main()
