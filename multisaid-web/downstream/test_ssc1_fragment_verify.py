"""Check independent replay with split batches, PCR support, ties and deliberate count errors."""
import gzip
from dataclasses import replace
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import h5py
import numpy as np
from scipy import sparse

from ssc1_fragment_counts import FRAGMENT_SHA, LIBRARIES, SOURCE_REFERENCE, axes, digest, verify_fragments
from ssc1_fragment_verify import FragmentBlocks, build_verified, replay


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
        spec = replace(LIBRARIES["ssc1"], size=self.path.stat().st_size)
        with patch.dict(LIBRARIES, ssc1=spec):
            # A replacement with a self-consistent receipt and the correct header still fails.
            with self.assertRaises(ValueError):
                verify_fragments(self.path, actual)
            with self.assertRaises(ValueError):
                verify_fragments(self.path, FRAGMENT_SHA)
            with patch.dict(LIBRARIES, ssc1=replace(spec, fragment_sha=actual)):
                verify_fragments(self.path, actual)

    def test_library_identity(self):
        for key, spec in LIBRARIES.items():
            with self.subTest(key=key):
                self.assertIn("_" + key.upper() + "_atac_fragments", spec.url)
                self.assertTrue(spec.dataset.endswith(spec.accession))
                self.assertEqual(len(spec.fragment_sha), 64)
                self.assertEqual(len(spec.native_sha), 64)
                with gzip.open(self.path, "wt") as handle:
                    handle.write(f"#pipeline_version={spec.pipeline}\n#reference_version=2020-A\n"
                                 f"#reference_fasta_hash={SOURCE_REFERENCE}\n{self.lines[0]}\n")
                actual = digest(self.path)
                replacement = replace(spec, size=self.path.stat().st_size, fragment_sha=actual)
                with patch.dict(LIBRARIES, {key: replacement}):
                    verify_fragments(self.path, actual, key)
                    for other in LIBRARIES.keys() - {key}:
                        with self.assertRaisesRegex(ValueError, "SHA-256"):
                            verify_fragments(self.path, actual, other)
                with patch.dict(LIBRARIES, {key: replace(replacement, pipeline="unknown")}):
                    with self.assertRaisesRegex(ValueError, "provenance"):
                        verify_fragments(self.path, actual, key)
                with self.assertRaisesRegex(ValueError, spec.accession):
                    axes(self.path, key)

    def test_deferred_chromosome_checks(self):
        expected = self.fragment
        blocks = FragmentBlocks(expected.shape)
        self.fragment = blocks
        self.run_replay()
        blocks.compare(expected)
        with self.assertRaisesRegex(ValueError, "Cell-by-peak"):
            blocks.compare(expected[[1, 0], :])
        with self.assertRaisesRegex(ValueError, "Incomplete"):
            blocks.compare(expected[:, 1:])
        blocks.blocks.pop()
        with self.assertRaisesRegex(ValueError, "Incomplete"):
            blocks.compare(expected)

    def test_concurrent_failure_keeps_output_absent(self):
        out = self.path.parent / 'new-counts'
        with (patch('ssc1_fragment_verify.axes', return_value=(self.cells, self.cells, [], self.intervals)),
              patch('ssc1_fragment_verify.matrix', return_value=self.insertion),
              patch('ssc1_fragment_verify.verify_fragments'),
              patch('ssc1_fragment_verify.replay', side_effect=ValueError('Rejected replay')),
              patch('ssc1_fragment_verify.archive') as counter):
            with self.assertRaisesRegex(ValueError, 'Rejected replay'):
                build_verified(self.path, self.path, 'digest', out, 'ssc1', None)
            self.assertFalse(out.exists())
            self.assertFalse(counter.call_args.args[4].exists())
            out.mkdir()
            with self.assertRaises(FileExistsError):
                build_verified(self.path, self.path, 'digest', out, 'ssc1', None)
            self.assertEqual(counter.call_count, 1)

    def test_eligible_libraries_and_per_cell_qc(self):
        self.assertEqual(set(LIBRARIES), {f'ssc{i}' for i in range(1, 11)} | {'hc1', 'hc2', 'hc4'})
        self.assertEqual({k for k, spec in LIBRARIES.items() if spec.per_cell_qc}, {'hc2', 'ssc10'})
        spec = LIBRARIES['ssc10']
        native = self.path.with_suffix('.h5ad')
        with h5py.File(native, 'w') as h:
            h['obs/_index'] = [spec.accession+'::'+bc for bc in self.cells]
            h['obs/source_barcode'] = self.cells
            h['var/_index'] = ['chr1:10-20']
            h['var/start'], h['var/end'] = [10], [20]
            h['obs/qc_doublet_call/categories'] = ['singlet', 'doublet']
            h['obs/qc_doublet_call/codes'] = [0, 0]
            h['obs/qc_TSS_101bp_over_distal_200bp'] = [4., 5.]
            h['obs/qc_nuclear_records'] = [1000, 1001]
            r = h.create_group('uns/multisaid_atac_release')
            r['assembly'] = 'hg38'
            r['release_policy'] = 'existing ATAC depth/TSS rules and source-matched doublet calls'

        def read():
            local = replace(spec, native_sha=digest(native), shape=(2, 1))
            with patch.dict(LIBRARIES, ssc10=local):
                return axes(native, 'ssc10')
        self.assertEqual(list(read()[1]), self.cells)
        for key, invalid in [('qc_TSS_101bp_over_distal_200bp', 3.99),
                             ('qc_TSS_101bp_over_distal_200bp', np.nan),
                             ('qc_nuclear_records', 999), ('qc_doublet_call/codes', 1)]:
            with h5py.File(native, 'r+') as h:
                previous = h['obs/'+key][0]
                h['obs/'+key][0] = invalid
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, 'native library QC'):
                read()
            with h5py.File(native, 'r+') as h:
                h['obs/'+key][0] = previous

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
