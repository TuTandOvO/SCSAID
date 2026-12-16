"""Regression checks for the two-library design and its independent extension."""
import json
from pathlib import Path
import tempfile
import unittest
import numpy as np

from cicero_cohort_audit import summarize
from cicero_hc_inputs import digest
from cicero_shared_counts import COHORT, PROTOCOL, design, donor_plan, extension
from cicero_shared_verify import read_matrix


class CohortAudit(unittest.TestCase):
    def test_extension_keeps_original_selection_and_parameters(self):
        base = design()
        extra = design(COHORT)
        self.assertEqual(base['libraries'], {'SSc1': 'GSM9338143', 'SSc2': 'GSM9338145'})
        for key in base.keys() - {'libraries', 'partition', 'qc', 'protocol_sha256'}:
            self.assertEqual(base[key], extra[key], key)
        self.assertFalse(extra['release_eligible'])
        self.assertEqual(extra['scientific_status'], 'HOLD')
        self.assertEqual(extension()['excluded'], {'HC3': 'GSM9338167'})
        self.assertEqual(len(extra['libraries']), 11)
        for name, plan in (('SSc1', base), ('SSc3', extra), ('HC4', extra)):
            self.assertEqual(donor_plan(name), plan)
        for donor in ['HC3', 'unknown']:
            with self.assertRaisesRegex(ValueError, 'outside'):
                donor_plan(donor)
        with self.assertRaisesRegex(ValueError, 'design'):
            design('0'*64)

    def test_reject_cross_protocol_receipts(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            p = root/'matrix.json'
            for donor, gsm, pin in [('SSc3', 'GSM9338147', PROTOCOL),
                                    ('SSc1', 'GSM9338143', COHORT),
                                    ('SSc3', 'GSM9338149', COHORT)]:
                p.write_text(json.dumps(dict(schema='multisaid-ccre-reconstruction-v1', donor=donor,
                                             accession=gsm, protocol_sha256=pin)))
                with self.assertRaisesRegex(ValueError, 'Invalid matrix receipt'):
                    read_matrix(root, digest(p))

    def test_screen_counts_overlap_and_exclusion(self):
        a = np.array([True, True, False, False])
        b = np.array([False, True, True, False])
        row = summarize(a, b, 2)
        self.assertEqual(row, dict(retained=4, candidates=2, rna_qc=2, candidates_passing_rna_qc=1,
                                   candidates_outside_rna_qc=1, status='needs_depth_and_support_checks'))
        self.assertEqual(summarize(a, b, 3)['status'], 'too_few_candidates')
        self.assertEqual(summarize(a, b, 2, True)['status'], 'source_discrepancy')
        for bad in [a.astype(int), a[:-1], a[:, None]]:
            with self.assertRaisesRegex(ValueError, 'axis'):
                summarize(bad, b, 2)
