import gzip
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import numpy as np
from scipy.sparse import csr_matrix

from downstream.atac_source_checks import summarize, verify_prefix, collect
from downstream.cicero_fragment_audit import REFERENCE, compare_window


class SourceChecks(unittest.TestCase):
    def test_equal_totals_can_mask_cell_and_peak_differences(self):
        expected = np.array([[0, 2], [1, 0], [4, 0]])
        observed = np.array([[1, 1], [0, 1], [4, 0]])
        self.assertEqual(summarize(expected, observed), dict(
            peaksChecked=2, matrixInsertions=7, fragmentInsertions=7,
            higherEntries=2, lowerEntries=2, changedCells=2))
        with self.assertRaises(ValueError):
            summarize(expected, observed[:1])

    def test_order_and_partial_peaks(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "test.gz"
            with gzip.open(path, "wt") as out:
                out.write("# reference_fasta_hash=" + REFERENCE + "\n")
                out.write("chr1 5 7 b 12\nchr1 999999 1000000 a 1\nchr1 1000000 1000010 b 1\n")
            peaks = ["chr1:999990-1000000", "chr2:3-10", "chr1:5-8", "chr1:999999-1000001"]
            expected, observed = compare_window(csr_matrix([[1, 4, 0, 2], [0, 2, 2, 1]]),
                                                peaks, ["a", "b"], path)
            self.assertEqual(observed.tolist(), [[0, 1], [2, 0]])
            self.assertEqual(summarize(expected, observed)["changedCells"], 0)

    def test_wrong_prefix_and_source(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "fragment_sources").mkdir()
            file = root / "fragment_sources" / "sources.json"
            for length in [10, 2**20]:
                file.write_bytes(bytes(length))
                with self.assertRaisesRegex(ValueError, "prefix drift"):
                    verify_prefix(file, "GSM9338168")
            with self.assertRaisesRegex(ValueError, "manifest"):
                list(collect(root, file))
