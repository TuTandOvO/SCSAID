import gzip
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import h5py
import numpy as np
from scipy.sparse import csr_matrix

from downstream.atac_source_checks import archive_summary, collect, deposited_counts, summarize, verified_archives, verify_prefix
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

    def test_filtered_barcodes(self):
        from downstream.cicero_hc_inputs import digest
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "geo").mkdir()
            path = root / "geo" / "test.h5"
            with h5py.File(path, "w") as h:
                m = h.create_group("matrix")
                m["barcodes"] = [b"b", b"a"]
                m["features/feature_type"] = [b"Gene Expression", b"Peaks"]
                m["features/id"] = [b"test", b"chr1:5-8"]
                m["shape"] = [2, 2]
                m["indptr"] = [0, 1, 2]
                m["indices"] = [0, 1]
                m["data"] = [4, 2]
            proof = dict(source_multiome_path=path.name, source_multiome_sha256=digest(path),
                         source_multiome_barcodes=2)
            prefix = root / "test.gz"
            with gzip.open(prefix, "wt") as out:
                out.write("# reference_fasta_hash=" + REFERENCE + "\n")
                out.write("chr1 5 7 a 2\nchr1 6 9 b 1\nchr1 1000000 1000010 a 1\n")
            retained = summarize(np.array([[2]]), np.array([[2]]))
            args = (root, proof, ["a"], ["chr1:5-8"], prefix, retained)
            result = deposited_counts(*args)
            self.assertEqual((result["geoNuclei"], result["geoChangedCells"],
                              result["geoMatrixInsertions"], result["geoFragmentInsertions"]), (2, 1, 2, 3))
            retained["changedCells"] = 1
            with self.assertRaisesRegex(ValueError, "Retained regional"):
                deposited_counts(*args)
            proof["source_multiome_sha256"] = "wrong"
            with self.assertRaisesRegex(ValueError, "drift"):
                deposited_counts(*args)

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


class ArchiveScope(unittest.TestCase):
    def setUp(self):
        from downstream.ssc1_fragment_counts import LIBRARIES
        self.spec = spec = LIBRARIES["ssc2"]
        self.row = dict(label="SSc2", matrix=spec.accession, fragments="GSM9338146", sourceSha256=spec.native_sha,
                        producer=spec.pipeline, retained=3608, nativePeaks=67804, changedCells=0,
                        higherEntries=0, lowerEntries=0, matrixInsertions=6725, fragmentInsertions=6725)
        self.evidence = dict(dataset=spec.dataset, fragment_sha256=spec.fragment_sha, cells=3608, peaks=67804,
                             entries_per_matrix=244636832, insertions=15722683, insertion_nonzero=6874880,
                             scientific_status="HOLD", release_eligible=False)

    def test_summary_only_releases_source_check_fields(self):
        self.assertEqual(archive_summary(self.row, self.spec, self.evidence),
                         dict(allPeakEntries=244636832, allPeakInsertions=15722683,
                              fullFragmentSha256=self.spec.fragment_sha))

    def test_mismatched_source_or_conflicting_window(self):
        for key, value in dict(changedCells=1, higherEntries=1, lowerEntries=1, fragmentInsertions=6724,
                               sourceSha256="bad", producer="bad", matrix="GSM9338143", fragments="GSM9338144",
                               nativePeaks=67803, retained=3607).items():
            with self.subTest(key=key), self.assertRaises(ValueError):
                archive_summary({**self.row, key:value}, self.spec, self.evidence)

    def test_mismatched_archive(self):
        for key, value in dict(entries_per_matrix=244636831, insertions=15722682, fragment_sha256="bad",
                               cells=3607, peaks=67805, dataset="other", insertion_nonzero=0,
                               scientific_status="released", release_eligible=True).items():
            with self.subTest(key=key), self.assertRaises(ValueError):
                archive_summary(self.row, self.spec, {**self.evidence, key:value})

    def test_no_upgrade_from_prefix_or_unpinned_report(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            iterator = verified_archives([dict(label="SSc4")], root, root)
            self.assertEqual(next(iterator), dict(label="SSc4", allPeakEntries=None, allPeakInsertions=None,
                                                  fullFragmentSha256=None))
            with self.assertRaisesRegex(ValueError, "Incomplete"):
                next(iterator)
            (root / "ssc2").mkdir()
            (root / "ssc2" / "recount.json").write_text("{}")
            with self.assertRaisesRegex(ValueError, "drift"):
                list(verified_archives([self.row], root, root))
