"""Frozen-population, coverage, and input integrity checks for shared-coordinate models."""
import gzip
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import h5py
import numpy as np
from scipy import sparse

import cicero_shared_inputs as inputs


class SharedInputs(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.plan = inputs.design()
        self.p = dict(min_cell_peaks=2, min_peak_cells=2, min_cells=3)

    def test_exact_thresholds_and_label(self):
        x = np.full((4, 100), 10)
        x[1, 0] = 9
        x[2, :2] = [0, 20]
        x = sparse.csr_matrix(x)
        selected = np.array([True, True, True, False])
        np.testing.assert_array_equal(inputs.eligible(x, selected, self.plan), [True, False, False, False])
        for bad in (selected[:3], selected.astype(int), selected[:, None]):
            with self.assertRaisesRegex(ValueError, 'assignment'):
                inputs.eligible(x, bad, self.plan)

    def test_paired_labels_and_cell_order(self):
        gsm = self.plan['libraries']['SSc1']
        table = self.root/'libraries'/gsm/'final_cells.tsv.gz'
        table.parent.mkdir(parents=True)
        with gzip.open(table, 'wt') as out:
            out.write('cell_id\texternal_label\texternal_source\n'
                      'a\tKeratinocyte\tpaired_RNA_candidate\n'
                      'b\tKeratinocyte\tother\n'
                      'c\tOther\tpaired_RNA_candidate\n')
        entry = dict(study=self.plan['study'], library=gsm, path=str(table.relative_to(self.root)),
                     scientific_status='HOLD', sha256=inputs.digest(table))
        catalog = self.root/'atac.json'
        catalog.write_text(json.dumps(dict(artifacts=[entry])))
        with patch.object(inputs, 'MANIFEST', inputs.digest(catalog)):
            mask, _ = inputs.annotations(self.root, gsm, list('abc'), self.plan)
            np.testing.assert_array_equal(mask, [True, False, False])
            with self.assertRaisesRegex(ValueError, 'order'):
                inputs.annotations(self.root, gsm, list('bac'), self.plan)
            table.write_bytes(b'changed')
            with self.assertRaisesRegex(ValueError, 'Invalid cell table'):
                inputs.annotations(self.root, gsm, list('abc'), self.plan)

    def test_do_not_drop_unsupported_cells(self):
        x = np.ones((3, 33), dtype=int)
        x[0:2, 31:] = 0
        x[2, :31] = 0
        result = inputs.support(sparse.csr_matrix(x), self.p)
        self.assertEqual(result['supported_peaks'], 31)
        self.assertEqual(result['no_supported_peak'], 1)
        self.assertEqual(result['insufficient_cell_coverage'], 0)
        self.assertFalse(result['eligible_for_lsi'])

    def test_coverage_gates(self):
        x = np.ones((3, 31), dtype=int)
        self.assertTrue(inputs.support(sparse.csr_matrix(x), self.p)['eligible_for_lsi'])
        for bad in (x[:0], x[:2], x[:, :30]):
            self.assertFalse(inputs.support(sparse.csr_matrix(bad), self.p)['eligible_for_lsi'])
        x[2, 1:] = 0
        result = inputs.support(sparse.csr_matrix(x), self.p)
        self.assertEqual(result['no_supported_peak'], 0)
        self.assertEqual(result['insufficient_cell_coverage'], 1)
        self.assertFalse(result['eligible_for_lsi'])

    def test_preserve_empty_columns(self):
        x = sparse.csr_matrix([[1, 0, 2], [0, 0, 4]])
        desc = inputs.save_counts(self.root, x, ['a','b'], ['p','q','r'])
        self.assertEqual(inputs.digest(self.root/'native.h5ad'), desc['sha256'])
        with h5py.File(self.root/'native.h5ad') as h:
            np.testing.assert_array_equal(h['var/_index'].asstr()[:], ['p','q','r'])
            np.testing.assert_array_equal(h['obs/_index'].asstr()[:], ['a','b'])
            g = h['X']
            y = sparse.csr_matrix(tuple(g[k][:] for k in ('data','indices','indptr')), shape=g.attrs['shape'])
            self.assertEqual((x != y).nnz, 0)
        x.data[0] = 0
        with self.assertRaisesRegex(ValueError, 'Noncanonical'):
            inputs.save_counts(self.root, x, ['a','b'], ['p','q','r'])

    def test_refuse_altered_evidence(self):
        path = self.root/'verified.json'
        path.write_text('{}')
        args = SimpleNamespace(matrix=self.root, pin=inputs.digest(path), output=self.root/'out')
        path.write_text('changed')
        with self.assertRaisesRegex(ValueError, 'Verification changed'):
            inputs.prepare(args)
        self.assertFalse(args.output.exists())


if __name__ == '__main__':
    unittest.main()
