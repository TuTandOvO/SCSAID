"""Reconciliation and within-library feature selection tests for the HC pilot."""
import tempfile
import unittest
from pathlib import Path

import h5py
import numpy as np
from scipy import sparse

from downstream.cicero_hc_inputs import coordinates, matrix, population_mask, verify_source


class InputTests(unittest.TestCase):
    def test_candidate_population(self):
        design = dict(groups=["Fibroblast", "Keratinocyte"], evidence="paired_RNA_candidate")
        rows = [dict(external_label=name, external_source=src, preferred_label="Fibroblast")
                for name, src in [("unresolved", design["evidence"]), ("Fibroblast", "transfer"),
                                  ("Keratinocyte", design["evidence"]), ("Fibroblast", design["evidence"])]]
        np.testing.assert_array_equal(population_mask(rows, "Fibroblast", design), [0, 0, 0, 1])
        np.testing.assert_array_equal(population_mask(rows, "Keratinocyte", design), [0, 0, 1, 0])
        with self.assertRaises(ValueError):
            population_mask(rows, "unresolved", design)

    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.geo = Path(work.name) / "geo.h5"
        self.cells = np.array(["cell2", "cell1"])
        self.ids = np.array(["chr1:0-50", "chr1:104-205"])
        with h5py.File(self.geo, "w") as f:
            f.attrs["software_version"] = "cellranger-arc-2.0.1"
            m = f.create_group("matrix")
            m["barcodes"] = [b"cell1", b"discard", b"cell2"]
            m["shape"] = [3, 3]
            m["indptr"] = [0, 2, 3, 5]
            m["indices"] = [0, 1, 0, 1, 2]
            m["data"] = [55, 2, 77, 3, 1]
            ft = m.create_group("features")
            ft["feature_type"] = [b"Gene Expression", b"Peaks", b"Peaks"]
            ft["genome"] = [b"GRCh38"]*3
            ft["id"] = ft["interval"] = [b"gene", *self.ids.astype("S")]
        self.x = sparse.csr_matrix([[3, 1], [2, 0]])

    def test_index_by_barcode_and_ignore_non_peak(self):
        self.assertEqual(verify_source(self.geo, self.x, self.cells, self.ids), 3)

    def test_wrong_cell_or_peak_is_rejected(self):
        for cells, peaks in [(self.cells[::-1], self.ids), (self.cells, self.ids[::-1]),
                             (["cell2", "cell2"], self.ids), (["unknown", "cell2"], self.ids)]:
            with self.subTest(cells=cells, peaks=peaks), self.assertRaises(ValueError):
                verify_source(self.geo, self.x, cells, peaks)

    def test_endpoint_counts_are_exact(self):
        with self.assertRaisesRegex(ValueError, "GEO count mismatch"):
            verify_source(self.geo, self.x * 2, self.cells, self.ids)

    def test_sparse_corruption_is_rejected(self):
        for values in [[1, 0], [2., 1.], [-1, 2], [2], [1, 2]]:
            group = dict(data=np.array(values), indices=np.array([0, 0]), indptr=np.array([0, 2]))
            with self.subTest(values=values), self.assertRaises(ValueError):
                matrix(group, (1, 2))

    def test_lsi_neither_borrows_coordinates_nor_uses_magnitudes(self):
        rng = np.random.default_rng(17)
        x = rng.binomial(1, .45, (121, 93))
        x[0] = 0
        x[:, 0] = 0
        x[1, 0] = 5
        params = dict(min_cell_peaks=10, min_peak_cells=5, min_cells=80, seed=312129)
        keep, count, axes = coordinates(sparse.csr_matrix(x), params)
        self.assertFalse(keep[0])
        self.assertEqual(count, 92)
        self.assertEqual(axes.shape, (120, 29))
        np.testing.assert_allclose(axes.mean(0), 0, atol=1e-12)
        np.testing.assert_allclose(axes.std(0), 1, atol=1e-12)
        np.testing.assert_allclose(coordinates(sparse.csr_matrix(3*x), params)[2], axes, atol=1e-12)


if __name__ == "__main__":
    unittest.main()
