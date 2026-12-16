"""Regression checks for cross-library comparisons of provisional RNA labels."""
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from scipy.sparse import csr_matrix

from paired_label_transfer import (HC3, UNRESOLVED, Library, align, axis, evaluate,
                                   groups, load, pinned, project, transfer)


def peaks(spans):
    return axis(*(np.array(x) for x in zip(*spans)))


def sample(name, reverse=False):
    rows = [[1, 0]]*30 + [[0, 1]]*30 + [[0, 0]] + [[1, 1]]
    labels = ['A']*30 + ['B']*30
    if reverse:
        labels.reverse()
    return Library(name, {}, csr_matrix(rows), np.array([32]*30 + [65]*30 + [1, 50]),
                   np.array(labels+['A', UNRESOLVED]), np.array([UNRESOLVED]*62))


class TransferChecks(unittest.TestCase):
    def test_thresholds_and_chromosomes(self):
        a = peaks([('chrX', 20, 120), ('chr2', 0, 10), ('chr1', 0, 100), ('chr1', 200, 300)])
        b = peaks([('chr1', 20, 120), ('chr1', 200, 325), ('chr2', 10, 20), ('chrX', 30, 130)])
        for cut, expected in ((80, [[2, 3, 0], [0, 1, 3]]), (90, [[0], [3]]), (100, [[], []])):
            self.assertEqual([v.tolist() for v in align(a, b, cut)], expected)
            self.assertEqual([v.tolist() for v in align(b, a, cut)], expected[::-1])
        with self.assertRaises(ValueError):
            align(a, b, 50)

    def test_unsafe_axis(self):
        for spans in [[('chr1', 1, 1)], [('chr1', -1, 50)], [('chr1', 0, 7), ('chr1', 6, 14)]]:
            with self.assertRaises(ValueError):
                peaks(spans)

    def test_no_orientation_from_test_labels(self):
        paths = [('A', None)]
        train = sample('one')
        a = project(train, np.arange(2), paths)
        for reverse in [False, True]:
            test = sample('two', reverse)
            b = project(test, np.arange(2), paths)
            row, = transfer(train, test, a, b, paths)['contrasts']
            self.assertEqual((row['test_target'], row['test_other']), (30, 30))
            self.assertEqual(row['depth_direction'], -1)
            self.assertEqual(row['auc'], float(not reverse))
            self.assertEqual(row['depth_auc'], float(not reverse))
            self.assertIsNone(row['within_band_auc'])
            self.assertEqual(row['band_cells'], 0)

    def test_omissions_and_donor_identity(self):
        train, test = sample('one'), sample('two')
        paths = [('A', None)]
        a = project(train, np.array([0]), paths)
        b = project(test, np.arange(2), paths)
        row, = transfer(train, test, a, b, paths)['contrasts']
        self.assertEqual(row['status'], 'insufficient_support')
        self.assertNotIn('auc', row)
        with self.assertRaises(ValueError):
            transfer(train, train, a, a, paths)
        test.name = HC3
        with self.assertRaises(ValueError):
            transfer(train, test, a, b, paths)

    def test_subtype_uses_only_siblings(self):
        lib = sample('a')
        lib.fine[:3] = ['x', 'y', 'y']
        lib.fine[30:] = 'x'
        mask, other = groups(lib, 'A', 'x', np.diff(lib.counts.indptr)>0)
        self.assertEqual(np.flatnonzero(mask).tolist(), [0])
        self.assertEqual(np.flatnonzero(other).tolist(), [1, 2])

    def test_half_ties_and_band_weights(self):
        target = np.array([True]*5+[False]*6+[True]*12+[False]*10+[True]*4+[False]*10)
        depth = np.array([63]*11+[64]*22+[128]*14)
        values = np.array([0]*11+[1]*12+[0]*24)
        r = evaluate(values, target, depth, 1)
        self.assertEqual((r['bands'], r['band_cells'], r['weight']), (2, 33, 15))
        self.assertAlmostEqual(r['within_band_auc'], (5*0.5+10)/15)
        self.assertEqual(r['within_band_depth_auc'], 0.5)

    def test_source_restrictions(self):
        with TemporaryDirectory() as tmp:
            f = Path(tmp)/'report.json'
            f.write_text('{}')
            with self.assertRaises(ValueError):
                pinned(f, 'a'*64)
            with self.assertRaises(ValueError):
                load(Path(tmp), {'sample': HC3}, {})


if __name__ == '__main__':
    unittest.main()
