"""WT1 specimen gates, exact bin boundaries and independent posterior checks."""

import gzip
import itertools
from pathlib import Path
import tempfile
import unittest

import numpy as np

from .chromhmm_wt1 import check_geo, write_bed
from .chromhmm_wt1_verify import (adjusted_rand, bin_flags, decode, read_bins, read_model,
                                  sensitivity)


class WT1Verification(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name)

    def test_matching_treatment_and_title_alone_are_insufficient(self):
        text = """^SAMPLE = GSM9104763
!Sample_title = NKC32_H3K4me2_WT1
!Sample_organism_ch1 = Mus musculus
!Sample_source_name_ch1 = Epidermis
!Sample_characteristics_ch1 = number of_mice_pooled: 2
!Sample_characteristics_ch1 = genotype: K14-CreERT +; LSD1 fl/fl
!Sample_characteristics_ch1 = treatment: Corn Oil
!Sample_characteristics_ch1 = antibody: H3K4me2
!Sample_data_processing = Assembly: Mus musculus GRCm38/mm10 and spike-in
!Sample_treatment_protocol_ch1 = WT1 contained dorsal epidermis from 2 mice
"""
        args = ("GSM9104763", "NKC32_H3K4me2_WT1", "H3K4me2")
        check_geo(text, *args)
        for changed in (text.replace("WT1 contained", "Another pool contained"),
                        text.replace("antibody: H3K4me2", "antibody: H3K4me3"),
                        text.replace("GRCm38", "GRCm39"), text + text):
            with self.assertRaises(ValueError):
                check_geo(changed, *args)

    def test_peak_reconciliation(self):
        calls = "chr1\t12\t100\tnative\t23\t.\t2\t4\t6\t30\nchrX\t20\t40\tx\t12\t.\t1\t2\t3\t0\n"
        files = [self.directory / name for name in ("raw.gz", "final.gz", "bed.gz")]

        def staged(i, data):
            files[i].write_bytes(gzip.compress(data.encode("ascii")))

        staged(0, calls)
        staged(1, calls.replace("native", "renamed"))
        staged(2, "chr1\t12\t100\nchrX\t20\t40\n")
        args = {"chr1": 200, "chrX": 300}
        dest = self.directory / "result"
        self.assertEqual(write_bed(*files, dest, args), {"chr1": 1, "chrX": 1})
        self.assertEqual(dest.read_text(), "chr1\t12\t100\n")
        for i, changed in enumerate((calls.replace("23", "24"), calls.splitlines()[0],
                                     calls.replace("12\t100", "13\t100"))):
            staged(1, changed)
            with self.assertRaises(ValueError):
                write_bed(*files, self.directory / str(i), args)

    def test_boundaries_empty_and_tail(self):
        intervals = {"H3K4me2": [(0, 200), (599, 601), (800, 820)], "H3K4me3": [(200, 401)]}
        flags = bin_flags(intervals, 820, 200)
        self.assertEqual(flags.tolist(), [1, 2, 3, 1])
        intervals["H3K4me3"] = [(0, 821)]
        with self.assertRaises(ValueError):
            bin_flags(intervals, 820, 200)

    def test_binary_order_header_truncation_and_corruption(self):
        data = b"WT1\tchr2\nH3K4me2\tH3K4me3\n0\t1\n0\t0\n"
        flags = np.array([2, 0], dtype=np.uint8)
        path = self.directory / "table"
        path.write_bytes(data)
        read_bins(path, "chr2", flags)
        for altered in (data[:-4], data.replace(b"WT1", b"WT2"), data.replace(b"0\t1", b"1\t0"),
                        data.replace(b"0\t1", b"0\t2"), data.replace(b"me2", b"me1")):
            path.write_bytes(altered)
            with self.assertRaises(ValueError):
                read_bins(path, "chr2", flags)

    def test_posterior_against_complete_path_enumeration(self):
        initial = np.array([0.4, 0.6])
        transition = np.array([[0.77, 0.23], [0.35, 0.65]])
        likelihood = np.array([[0.54, 0.02], [0.06, 0.18], [0.36, 0.08], [0.04, 0.72]])
        for values in ([3], [0, 1, 3, 2, 0], [2, 2, 0, 3, 1, 3]):
            flags = np.array(values, dtype=np.uint8)
            votes = np.zeros((len(flags), 2))
            for path in itertools.product(range(2), repeat=len(flags)):
                weight = initial[path[0]]
                for i, state in enumerate(path):
                    weight *= likelihood[flags[i], state]
                    if i:
                        weight *= transition[path[i - 1], state]
                for i, state in enumerate(path):
                    votes[i, state] += weight
            observed = decode(flags, initial, transition, likelihood)
            np.testing.assert_array_equal(observed, votes.argmax(axis=1))
        with self.assertRaisesRegex(ValueError, "Impossible"):
            decode(flags, initial, transition, likelihood * 0)

    def test_invalid_model_probabilities(self):
        model = self.directory / "model_2.txt"
        header = "2\t2\tE\t-19000\t8\n"
        for data in ("probinit\t1\t1.01\n", "probinit\t1\tnan\n", "probinit\t1\t0.8\n" * 2,
                     "transitionprobs\t1\t3\t0.2\n", "emissionprobs\t1\t1\tH3K4me2\t1\t0.1\n",
                     "probinit\t1\t0.1\nprobinit\t2\t0.8\n"):
            model.write_text(header + data)
            with self.assertRaises(ValueError):
                read_model(self.directory, 2)

    def test_label_invariance_and_unequal_terminal_widths(self):
        self.assertEqual(adjusted_rand(np.array([[0, 2], [3, 0]])), 1)
        self.assertIsNone(adjusted_rand(np.array([[0, 0], [3, 0]])))
        primary = {"chr1": np.array([0, 0, 1, 2, 1])}
        other = {"chr1": np.array([1, 0])}
        flags = {"chr1": np.array([1, 0, 2, 3, 2])}
        score = sensitivity(primary, other, flags, 2, 400)
        self.assertEqual(score["all"], [[0, 2], [1, 0], [1, 0]])
        self.assertEqual(score["with_peak_at_200bp"], [[0, 1], [1, 0], [1, 0]])
