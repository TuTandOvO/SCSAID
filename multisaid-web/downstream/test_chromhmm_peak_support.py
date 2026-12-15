"""Check single-mark comparisons against explicit bin enumeration."""

import gzip
from pathlib import Path
import random
import tempfile
import unittest

from .chromhmm_peak_support import compare, load_peaks, occupied, overlap, sample_metadata
from .chromhmm_wt1 import AUTOSOMES


class PeakSupport(unittest.TestCase):
    def test_merged_runs_and_partial_tail(self):
        data = [(400, 405), (199, 200), (200, 205), (190, 220), (800, 889)]
        self.assertEqual(occupied(data, 890, 200), [(0, 3)])
        self.assertEqual(occupied([(600, 880)], 890, 200), [(3, 4)])
        self.assertEqual(occupied([(19, 20)], 100, 200), [])

    def test_brute_force(self):
        rng = random.Random(302477)
        for _ in range(500):
            length, width = rng.randrange(2, 2000), rng.choice([7, 200, 400])
            explicit, compressed = [], []
            for _ in range(2):
                peaks = [sorted(rng.sample(range(length + 1), 2)) for _ in range(rng.randrange(20))]
                bins = {i for i in range(length // width)
                        if any(a < (i + 1) * width and b > i * width for a, b in peaks)}
                runs = occupied(peaks, length, width)
                self.assertEqual(bins, {i for start, end in runs for i in range(start, end)})
                explicit.append(bins)
                compressed.append(runs)
            self.assertEqual(overlap(*compressed), len(explicit[0] & explicit[1]))

    def test_comparison_boundaries(self):
        sizes = {chrom: 450 for chrom in AUTOSOMES}
        a = dict(gsm="A", mark="H3K4me3", treatment="Corn Oil",
                 peaks={c: [(0, 200)] for c in AUTOSOMES})
        b = dict(a, gsm="B", peaks={c: [(0, 450)] for c in AUTOSOMES})
        result = compare(a, b, sizes, 200)
        self.assertEqual((result["left_supported"], result["right_supported"], result["jaccard"]),
                         (1, .5, .5))
        for change in [dict(treatment="Tamoxifen"), dict(mark="H3K4me2"), dict(gsm="A"),
                       dict(peaks={c: [(400, 450)] for c in AUTOSOMES})]:
            with self.assertRaises(ValueError):
                compare(a, dict(b, **change), sizes, 200)

    def test_source_intervals(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "calls.gz"
            sizes = {chrom: 450 for chrom in (*AUTOSOMES, "chrX")}
            counts = {chrom: 1 for chrom in sizes}
            data = "".join(f"{c}\t0\t100\tpeak\t4\t.\t2\t3\t4\t99\n" for c in sizes)
            path.write_bytes(gzip.compress(data.encode()))
            self.assertEqual(set(load_peaks(path, sizes, counts)), set(AUTOSOMES))
            for bad in [data.replace("99", "100"), data.replace("100", "451"),
                        data.replace("chr1\t", "chr2\t"), data + "bad\n"]:
                path.write_bytes(gzip.compress(bad.encode()))
                with self.assertRaises(ValueError):
                    load_peaks(path, sizes, counts)

    def test_group_and_pool_size(self):
        geo = """^SAMPLE = GSM9104775
!Sample_title = NKC44_H3K4me2_KO3
!Sample_organism_ch1 = Mus musculus
!Sample_source_name_ch1 = Epidermis
!Sample_characteristics_ch1 = number of_mice_pooled: 1
!Sample_characteristics_ch1 = genotype: K14-CreERT +; LSD1 fl/fl
!Sample_characteristics_ch1 = treatment: Tamoxifen
!Sample_characteristics_ch1 = antibody: H3K4me2
!Sample_data_processing = Assembly: Mus musculus GRCm38/mm10
"""
        args = ("GSM9104775", "NKC44_H3K4me2_KO3", "H3K4me2", "KO3")
        self.assertEqual(sample_metadata(geo, *args), ("Tamoxifen", 1))
        for bad in [geo.replace("pooled: 1", "pooled: 2"), geo.replace("Tamoxifen", "Corn Oil"),
                    geo + "!Sample_characteristics_ch1 = antibody: IgG\n", geo + geo]:
            with self.assertRaises(ValueError):
                sample_metadata(bad, *args)
