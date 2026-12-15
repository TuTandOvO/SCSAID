import math
from pathlib import Path
import tempfile
import unittest

import numpy as np
from scipy.stats import rankdata

from downstream.paired_pilot_replay import index_values, load, permutations, residuals


class ReplayTests(unittest.TestCase):
    def test_ties_and_post_omission_ranks(self):
        values = [0, 0, 7, 2, 1, 1, 2, 4]
        labels = ["first"] * 4 + ["second"] * 4
        for drop in [None, *range(len(values))]:
            keep = [i for i in range(len(values)) if i != drop]
            design = np.eye(2)[[int(labels[i] == "first") for i in keep]]
            ranks = rankdata(np.array(values)[keep])
            x = ranks - design @ np.linalg.lstsq(design, ranks, rcond=None)[0]
            np.testing.assert_allclose(residuals(values, labels, drop), x / np.linalg.norm(x), atol=1e-12)

    def test_constant_within_groups(self):
        self.assertIsNone(residuals([1, 1, 2, 2], ["A", "A", "B", "B"]))

    def test_permutation_scope(self):
        groups = ["A", "B", "B", "A", "B"]
        p = permutations(groups)
        self.assertEqual(p.shape, (9999, len(groups)))
        self.assertEqual(len(set(map(tuple, p))), 12)
        np.testing.assert_array_equal(permutations(groups), p)

    def test_invalid_release(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "donor-values.tsv.gz"
            p.write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "Checksum"):
                load(p)

    def test_inconsistent_or_missing_values(self):
        person = dict(donor="A", cells="5", condition="case", rna_library="200", atac_library="80")
        pairs = [dict(gene="X", region=r) for r in ["R1", "R2"]]
        a, b = [dict(person, **r, rna_umi="1", atac_insertions="2", rna_log_cpm=str(math.log1p(5000)),
                     atac_log_cpm=str(math.log1p(25000))) for r in pairs]
        self.assertEqual(len(index_values([person], pairs, [a, b])), 2)
        for data in [[a], [a, a], [b, dict(a, cells="4")], [a, dict(b, atac_log_cpm="nan")],
                     [a, dict(b, rna_umi="0", rna_log_cpm="0")]]:
            with self.assertRaises(ValueError):
                index_values([person], pairs, data)
