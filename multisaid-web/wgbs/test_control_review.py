"""Check the frozen control supplement and reject unsafe status or count changes."""
import base64
import hashlib
import json
import unittest
import re
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import build_control_review as audit


class Review(unittest.TestCase):
    def setUp(self):
        self.qc = json.loads((audit.ASSETS/'wgbs-corrected-qc.js').read_text().split('=', 1)[1].rstrip(';\n'))
        self.report = json.loads(audit.ASSET.read_text().removeprefix(audit.PREFIX).rstrip(';\n'))
        self.pilot = self.report['samples']['GSM1051162']
        self.single = self.pilot['full']

    def test_integrity_and_coverage(self):
        audit.validate(self.report, self.qc)
        sri = base64.b64encode(hashlib.sha384(audit.ASSET.read_bytes()).digest()).decode()
        html = (audit.ASSETS.parent/'assays/methylation/index.html').read_text()
        self.assertRegex(html, r'wgbs-control-review\.js\?v=[^"]+" integrity="sha384-'+re.escape(sri)+'"')
        self.assertLess(html.index('wgbs-control-review.js'), html.index('wgbs-qc.js'))
        data = self.report['samples']
        self.assertEqual(len(data),11)
        self.assertEqual(sum(r['discarded'] > 0 for r in data.values()),5)
        self.assertEqual(sum(r['discarded'] for r in data.values()),22)
        self.assertEqual((self.pilot['ambiguous'],self.pilot['excluded']), (123,40))
        self.assertEqual((self.single['input'], self.single['retained']), (511802540, 96776))
        self.assertEqual(self.single['after'], [1000384,1007061])
        self.assertEqual(self.single['before'], [137258004,137993746])
        self.assertEqual(data['GSM8800285']['full']['discarded'],399)
        self.assertEqual(data['GSM8800286']['full']['discarded'],433)

    def test_fail_closed(self):
        for source, key, bad in [
            (self.report, 'decisionSha256', ''), (self.report,'version','new'),
            (self.pilot, 'ambiguous', 999999), (self.pilot, 'excluded', 0),
            (self.single,'discarded',0), (self.single,'scientificUse','PASS'),
            (self.single,'status','VERIFIED'), (self.single,'after',[8,7]),
            (self.single,'before',[0,0]), (self.single,'retained',False),
            (self.single,'firstInput',True), (self.single,'firstRetained',True),
            (self.single,'after',[1000383,1007061]),
            (self.report['samples']['GSM8800284'], 'full', None),
            (self.report['samples']['GSM8800287'], 'full', {}),
        ]:
            with self.subTest(key=key):
                old = source[key]
                source[key] = bad
                with self.assertRaises(ValueError):
                    audit.validate(self.report, self.qc)
                source[key] = old

    def test_missing_batch_or_result(self):
        with self.assertRaisesRegex(ValueError, 'batch'):
            audit.build(Path('.'))
        with self.assertRaisesRegex(ValueError, 'sha256'):
            audit.build(Path('.'), Path('unverified'))
        del self.report['samples']['GSM8800287']['full']
        with self.assertRaisesRegex(ValueError, 'GSM8800287'):
            audit.validate(self.report, self.qc)
        with self.assertRaisesRegex(ValueError, 'duplicate'):
            json.loads('{"final":null,"final":{}}', object_pairs_hook=audit.unique_fields)
        with self.assertRaises(ValueError):
            audit.counts(40,50,99.9)

    def test_read_only_and_rollback_protection(self):
        with TemporaryDirectory() as tmp:
            assets = Path(tmp)/'assets'
            assets.mkdir()
            asset = assets/audit.ASSET.name
            asset.write_bytes(audit.ASSET.read_bytes())
            html = assets.parent/'assays/methylation/index.html'
            html.parent.mkdir(parents=True)
            page = (audit.ASSETS.parent/'assays/methylation/index.html').read_text()
            html.write_text(page)
            with patch.multiple(audit, ASSETS=assets, ASSET=asset):
                with patch.object(Path, 'write_bytes', side_effect=AssertionError), \
                     patch.object(Path, 'write_text', side_effect=AssertionError):
                    audit.sync(self.report, check_only=True)
                    audit.sync(self.report)
                stale = page.replace(asset.name+'?v=', asset.name+'?v=stale')
                html.write_text(stale)
                with self.assertRaisesRegex(ValueError, 'integrity tag'):
                    audit.sync(self.report, check_only=True)
                self.assertEqual(html.read_text(), stale)
                audit.sync(self.report)
                self.assertEqual(html.read_text(), page)
                # Replay five through eleven results irrespective of the current release.
                current = deepcopy(self.report)
                remaining = sorted(current['samples'].keys() - audit.BASELINE)
                for gsm in remaining:
                    current['samples'][gsm].pop('full', None)
                asset.write_bytes(audit.serialize(current))
                audit.sync(current)
                for gsm in remaining:
                    with self.subTest(added=gsm):
                        updated = deepcopy(current)
                        updated['samples'][gsm]['full'] = audit.completed(example(gsm, True))
                        audit.validate(updated, self.qc)
                        with self.assertRaisesRegex(ValueError, 'stale review asset'):
                            audit.sync(updated, check_only=True)
                        audit.sync(updated)
                        audit.sync(updated, check_only=True)
                        previous = (asset.read_bytes(), html.read_bytes())
                        with self.assertRaisesRegex(ValueError, gsm):
                            audit.sync(current)
                        self.assertEqual(previous, (asset.read_bytes(), html.read_bytes()))
                        current = updated


def example(gsm, done=False):
    """Synthetic snapshot entry with small, exactly reconciled aggregate counts."""
    index, run, pairs = audit.PAIRED[gsm]
    chunks = (pairs+audit.CHUNK_SIZE-1)//audit.CHUNK_SIZE
    row = dict(gsm=gsm, index=index, run=run, scientific_use='HOLD', scheduler='RUN',
               status='INCOMPLETE', expected_pairs=pairs, expected_chunks=chunks, closed_chunks=0,
               checked_pairs=0, too_short=0, too_many_N=0, trimmed_pairs=0, no_hit=0, multiple=0,
               matched=0, extraction_discards=0, affected_chunks=0, final=None,
               closed_evidence_sha256=hashlib.sha256(b'').hexdigest())
    if not done:
        return row
    refs = {name: hashlib.sha256(name.encode()).hexdigest() for name in audit.REPORTS}
    final = dict(reports_sha256=refs, summary_sha256=refs['summary.json'],
                 host_removed=1, host_discards=0, specific=60, removed_duplicates=30, retained=30,
                 warnings=['control_genomic_extraction_discards'])
    for key, n in [('before_dedup', 60), ('after_dedup', 30)]:
        name = audit.STAGES[key]+'_splitting_report.txt'
        contexts = {c: dict(methylated=n//10, unmethylated=9*n//10) for c in ['CpG', 'CHG', 'CHH']}
        final[key] = dict(report=name, splitting_report_sha256=refs[key+'/'+name],
                          processed_pairs=n, cytosine_calls=3*n, observed_conversion_pct=90,
                          counts_by_context=contexts)
    row.update(status='PARTIAL', closed_chunks=chunks, checked_pairs=pairs, trimmed_pairs=pairs,
               no_hit=pairs-62, matched=61, extraction_discards=1, affected_chunks=1, final=final,
               closed_evidence_sha256='f'*64)
    return row


class Batch(unittest.TestCase):
    def setUp(self):
        self.full = example('GSM8800288', True)
        self.pending = example('GSM8800289')
        self.items = {r['gsm']: {} for r in (self.full, self.pending)}
        self.snapshot = dict(libraries=[self.full, self.pending], scientific_use='HOLD',
                             archive_sha256='a'*64, previous_sha256='b'*64,
                             files=self.full['closed_chunks']*3+7, unchanged=0,
                             added=self.full['closed_chunks']*3+7)

    def test_full_and_in_progress(self):
        for status, state in [('INCOMPLETE','RUN'), ('QUEUED','PEND'), ('NO_RECEIPT','NOT_LISTED')]:
            with self.subTest(status=status):
                self.pending.update(status=status, scheduler=state)
                items = deepcopy(self.items)
                audit.add_batch(items, self.snapshot)
                self.assertEqual(items['GSM8800288']['full']['after'], [81,90])
                self.assertNotIn('full', items['GSM8800289'])

    def test_reject_reused_reports(self):
        copied = example('GSM8800289', True)
        copied['closed_evidence_sha256'] = '1'*64
        self.snapshot['libraries'][1] = copied
        self.snapshot['files'] += 3*copied['closed_chunks']+7
        self.snapshot['added'] = self.snapshot['files']
        with self.assertRaisesRegex(ValueError, 'reused library summary'):
            audit.add_batch(self.items, self.snapshot)
        final = copied['final']
        final['summary_sha256'] = final['reports_sha256']['summary.json'] = '2'*64
        after = final['after_dedup']
        after['splitting_report_sha256'] = final['before_dedup']['splitting_report_sha256']
        final['reports_sha256']['after_dedup/'+after['report']] = after['splitting_report_sha256']
        with self.assertRaisesRegex(ValueError, 'same splitting report'):
            audit.add_batch(self.items, self.snapshot)

    def test_separate_retired_attempts(self):
        self.snapshot.update(retired=dict(scheduler='EXIT', source_sha256='c'*64,
                                          excluded_chunks={'GSM8800289': 21}),
                             wait_checksums_sha256='d'*64, excluded=63)
        self.full['source_job'] = self.pending['source_job'] = 1
        with self.assertRaisesRegex(ValueError, 'mixed original'):
            audit.add_batch(self.items, self.snapshot)
        self.pending['source_job'] = 2
        audit.add_batch(self.items, self.snapshot)
        self.assertNotIn('full', self.items['GSM8800289'])

    def test_invalid_input_does_not_partially_update(self):
        final = self.full['final']
        stage = final['after_dedup']
        for source, key, bad in [
            (self.snapshot, 'files', 1), (self.snapshot, 'libraries', []),
            (self.snapshot, 'archive_sha256', 'bad'), (self.pending, 'gsm', 'GSM8800288'),
            (self.pending, 'scheduler', 'DONE'), (self.pending, 'checked_pairs', 1),
            (self.full, 'index', True), (self.full, 'run', self.pending['run']),
            (self.full, 'expected_pairs', 1), (self.full, 'no_hit', 0),
            (self.full, 'final', None), (self.full, 'scientific_use', 'PASS'),
            (final, 'host_discards', False), (final, 'warnings', []),
            (final, 'summary_sha256', 'a'*64), (stage, 'processed_pairs', 60),
            (stage, 'splitting_report_sha256', 'b'*64), (stage, 'cytosine_calls', 90.0),
            (stage['counts_by_context'], 'CpG', dict(methylated=-1, unmethylated=31)),
        ]:
            with self.subTest(key=key), patch.dict(source, {key: bad}):
                with self.assertRaises(ValueError):
                    audit.add_batch(self.items, self.snapshot)
                self.assertEqual(list(self.items.values()), [{}, {}])


if __name__ == '__main__':
    unittest.main()
