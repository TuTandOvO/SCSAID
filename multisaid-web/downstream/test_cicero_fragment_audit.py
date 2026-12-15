import unittest

from downstream.cicero_fragment_audit import REFERENCE, recount

HEADER = "# reference_fasta_hash=" + REFERENCE
END = "chr1 20 24 BC1 1"


def run(*lines):
    return recount(lines, [(2, 5), (5, 8), (10, 12)], ["BC1", "BC2"], 20)


class FragmentAudit(unittest.TestCase):
    def test_two_cuts_per_fragment_and_half_open_peaks(self):
        observed = run(HEADER, "chr1 1 2 missing 2", "chr1 2 4 BC2 3",
                       "chr1 2 5 BC1 1", "chr1 8 10 BC2 1", "chr1 12 22 BC1 1", END)
        self.assertEqual(observed.tolist(), [[1, 1, 0], [2, 0, 1]])

    def test_truncated_wrong_order_reference_and_duplicate(self):
        frag = "chr1 2 6 BC1 2"
        for bad in [(HEADER, frag), (HEADER, frag, "chr1 1 2 BC2 1", END),
                    (HEADER, frag, frag, END), (HEADER, HEADER, END),
                    ("# reference_fasta_hash=other", frag, END), (frag, END),
                    (HEADER, "chr2 2 6 BC1 1", END), (HEADER, "chr1 3 2 BC1 1", END)]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                run(*bad)

    def test_ambiguous_axes(self):
        for axis, cells in [([(0, 3), (2, 6)], ["BC1"]), ([(0, 4)], ["BC1", "BC1"])]:
            with self.assertRaises(ValueError):
                recount([HEADER, END], axis, cells, 20)
