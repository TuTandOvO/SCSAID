"""Tests for private label readback and held-out accessibility checks."""
import unittest

import numpy as np
from scipy.sparse import csr_matrix

from paired_label_readback import UNRESOLVED as U, assignments, auc, compare, loci, screen, supported


class LabelChecks(unittest.TestCase):
    def test_thresholds(self):
        def supported_at(calls=60, correct=54, studies=2):
            row = dict(label=['A', 'a'], called_cells=calls, correct_calls=correct, study_count=studies)
            return supported(dict(native_fine_paths=[row['label']],
                                  validation={'fine': dict(by_prediction=[row])}), 'fine')
        self.assertEqual(supported_at(), {('A', 'a')})
        self.assertFalse(supported_at(59))
        self.assertFalse(supported_at(correct=53))
        self.assertFalse(supported_at(studies=1))

    def labels(self, **changes):
        rows = [dict(cell_id=str(i), external_source='paired_RNA_candidate', peak_depth='3',
                     external_label=p, external_fine=f, preferred_label='A',
                     label_evidence='reference_and_panel' if i == 1 else 'paired_RNA_candidate')
                for i, (p, f) in enumerate([('A', 'a'), ('unresolved', 'unresolved')])]
        rows[1].update(changes)
        broad = {'A': 1, U: 1}
        gross = dict(candidate=1, paired_rna_qc=1)
        fine = dict(candidate=1, unresolved_parent=1)
        receipt = dict(rows=2, gross_counts=broad, gross_review=gross, fine_review=fine,
                       fine_path_counts=[dict(gross='A', fine='a', count=1), dict(gross=U, fine=U, count=1)])
        review = dict(nuclei=2, broad_counts=broad, broad_review=gross, fine_review=fine)
        return assignments(rows, ['0', '1'], [3, 3], np.array([True, False]),
                           ({'A'}, {('A', 'a')}), receipt, review)

    def test_fallback_does_not_replace_abstention(self):
        gross, fine, ignored = self.labels()
        self.assertEqual(list(gross), ['A', U])
        self.assertEqual(list(fine), ['a', U])
        self.assertEqual(ignored, {'A': 1})

    def test_reject_invalid_evidence(self):
        for change in [dict(external_fine='a'), dict(external_label='A'), dict(cell_id='0'),
                       dict(peak_depth=0), dict(external_source='panel'), dict(label_evidence='other')]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.labels(**change)

    def test_window_edges_and_unresolved_omission(self):
        x = csr_matrix([[1, 2, 3, 4]]*30 + [[4, 3, 2, 1]]*30 + [[100]*4])
        labels = np.array(['A']*30 + ['B']*30 + [U])
        args = (x, np.array(['chr1']*4), np.array([0, 1000, 5000, 5001]),
                np.array([1000, 1001, 5001, 5002]))
        anchors = {'gene': dict(chrom='chr1', tss0=3000, expected_gross_label='A')}
        rows = loci(*args, labels, anchors)
        self.assertEqual(rows[0]['overlapping_peaks'], 2)
        self.assertEqual(rows[0]['expected_label_hits'], 150)
        self.assertEqual(rows[0]['other_label_total_counts'], 300)
        self.assertEqual(rows[0]['log2_fold_depth_normalized'], 0)
        labels[0] = U
        sparse = loci(*args, labels, anchors)
        self.assertNotIn('log2_fold_depth_normalized', sparse[0])
        for other in (sparse, rows[1:], [rows[0]]*3, [dict(rows[0], expected_label_hits=1), *rows[1:]]):
            with self.assertRaises(ValueError):
                compare(rows, other)

    def test_auc_ties(self):
        self.assertEqual(auc(np.array([1, 2, 1, 1]), np.array([True, True, False, False])), .75)

    def test_held_out_siblings_and_missing_groups(self):
        ids = [f'id{i}' for i in range(151)]
        x = csr_matrix(np.repeat(np.eye(6, dtype=int), [30, 30, 30, 30, 30, 1], axis=0))
        broad = np.array(['A']*90 + ['B']*60 + [U])
        fine = np.array(['x']*30 + ['y']*30 + [U]*30 + ['x']*60 + [U])
        support = ({'A', 'B', 'C'}, {('A', 'x'), ('B', 'x')})
        results = screen(x, ids, broad, fine, support)
        self.assertEqual(results, screen(x[::-1], ids[::-1], broad[::-1], fine[::-1], support))
        a, b, c, ax, bx = results
        self.assertEqual((a['target'], a['other']), (90, 60))
        self.assertEqual((ax['target'], ax['other']), (30, 30))
        self.assertEqual(c['status'], 'insufficient_support')
        self.assertEqual(bx['other'], 0)
        self.assertNotIn('folds', bx)
        for fold in ax['folds']:
            self.assertEqual((fold['test_target'], fold['test_other']), (15, 15))
            self.assertEqual((fold['auc'], fold['depth_auc']), (1, .5))

    def test_unique_peaks_cannot_predict_held_out_cells(self):
        x = csr_matrix(np.eye(60))
        labels = np.array(['A']*30 + ['B']*30)
        for item in screen(x, list(map(str, range(60))), labels, labels, ({'A', 'B'}, set())):
            self.assertEqual([fold['auc'] for fold in item['folds']], [.5, .5])
