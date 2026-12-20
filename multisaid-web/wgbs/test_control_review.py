"""Check the frozen control supplement and reject unsafe status or count changes."""
import base64
import hashlib
import json
import unittest
import re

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
        ]:
            with self.subTest(key=key):
                old = source[key]
                source[key] = bad
                with self.assertRaises(ValueError):
                    audit.validate(self.report, self.qc)
                source[key] = old

    def test_no_current_estimate_for_a_job_in_progress(self):
        items = {'GSM8800287':{}}
        audit.add_batch(items, {'scientific_use':'HOLD','libraries':[{'gsm':'GSM8800287','final':None}]})
        self.assertNotIn('full',items['GSM8800287'])
        with self.assertRaises(ValueError):
            audit.counts(40,50,99.9)


if __name__ == '__main__':
    unittest.main()
