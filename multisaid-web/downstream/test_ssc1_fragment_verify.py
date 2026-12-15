"""Check independent replay with split batches, PCR support, ties and deliberate count errors."""
import gzip
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import numpy as np
from scipy import sparse

from ssc1_fragment_counts import FRAGMENT_SHA, SOURCE_REFERENCE, digest, verify_fragments
from ssc1_fragment_verify import replay


class FragmentReplayTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "input.tsv.gz"
        self.cells = ["AA", "BB"]
        self.intervals = [("chr2", 1, 2, 0), ("chr1", 30, 40, 1), ("chr1", 10, 20, 2),
                          ("chr1", 20, 25, 3)]
        self.lines = [
            "chr1\t1\t10\tAA\t3", "chr1\t5\t35\tBB\t2", "chr1\t10\t20\tAA\t1",
            "chr1\t15\t19\tAA\t1", "chr1\t17\t21\tXX\t1", "chr1\t25\t30\tAA\t1",
            "chrM\t10\t23\tBB\t1", "chr2\t1\t2\tAA\t1",
        ]
        self.fragment = sparse.csc_matrix([[1, 0, 2, 0], [0, 1, 1, 1]])
        self.insertion = sparse.csc_matrix([[1, 1, 4, 1], [0, 1, 0, 0]])

    def run_replay(self, block_size=64):
        with gzip.open(self.path, "wt") as handle:
            handle.write("# version=fixture\n# source=local\n" + "\n".join(self.lines) + "\n")
        return replay(self.path, self.cells, self.intervals, self.fragment, self.insertion, block_size)

    def test_archive_identity(self):
        with gzip.open(self.path, "wt") as handle:
            handle.write("#pipeline_version=cellranger-arc-2.0.0\n#reference_version=2020-A\n"
                         f"#reference_fasta_hash={SOURCE_REFERENCE}\n{self.lines[0]}\n")
        actual = digest(self.path)
        with patch("ssc1_fragment_counts.FRAGMENT_BYTES", self.path.stat().st_size):
            # A replacement with a self-consistent receipt and the correct header still fails.
            with self.assertRaises(ValueError):
                verify_fragments(self.path, actual)
            with self.assertRaises(ValueError):
                verify_fragments(self.path, FRAGMENT_SHA)
            with patch("ssc1_fragment_counts.FRAGMENT_SHA", actual):
                verify_fragments(self.path, actual)

    def test_totals(self):
        expected = dict(source_fragment_rows=8, retained_fragment_rows=7, retained_rows_with_multiple_read_support=2,
                        retained_fragments_overlapping_peaks=4, peak_fragment_assignments=6,
                        retained_fragment_barcodes_seen=2)
        for block in (64, 80, 1000):
            self.assertEqual(self.run_replay(block), expected)

    def test_swapped_cells_preserve_sum(self):
        for kind in ("insertion", "fragment"):
            old = getattr(self, kind)
            setattr(self, kind, old[np.array([1, 0]), :])
            with self.assertRaisesRegex(ValueError, "Cell-by-peak"):
                self.run_replay()
            setattr(self, kind, old)

    def test_bad_support(self):
        self.lines[0] = "chr1\t1\t10\tAA\t0"
        with self.assertRaisesRegex(ValueError, "PCR support"):
            self.run_replay()

    def test_repeated_column(self):
        self.intervals[0] = ("chr2", 1, 2, 1)
        with self.assertRaisesRegex(ValueError, "axes"):
            self.run_replay()

    def test_missing_chromosome(self):
        self.lines.pop()
        with self.assertRaisesRegex(ValueError, "Missing peak chromosome"):
            self.run_replay()

    def test_repeated_chromosome(self):
        self.lines.append("chr1\t45\t60\tBB\t1")
        with self.assertRaisesRegex(ValueError, "contiguous"):
            self.run_replay()


if __name__ == "__main__":
    unittest.main()
