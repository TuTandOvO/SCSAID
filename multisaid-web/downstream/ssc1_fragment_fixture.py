"""Verify fragment interval boundaries, support semantics and input rejection."""

import argparse
import gzip
import subprocess
import tempfile
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

import h5py
import numpy as np
from scipy import sparse

import ssc1_fragment_counts
from ssc1_fragment_counts import direct_readback, digest, tally


def fixture(counter):
    with tempfile.TemporaryDirectory(prefix="multisaid-ssc1-fixture.") as cache:
        root = Path(cache)
        barcode_ids = ["AAAA-1", "CCCC-1"]
        intervals = [("chr1", 10, 20, 0), ("chr1", 20, 30, 1), ("chr1", 40, 50, 2),
                     ("chr2", 80, 95, 3)]
        fragments = root / "fragments.tsv.gz"
        rows = [
            "chr1\t5\t10\tAAAA-1\t3",
            "chr1\t9\t11\tAAAA-1\t7",
            "chr1\t10\t20\tCCCC-1\t4",
            "chr1\t15\t25\tAAAA-1\t2",
            "chr1\t20\t30\tAAAA-1\t1",
            "chr1\t27\t43\tunretained\t10",
            "chr1\t30\t39\tCCCC-1\t5",
            "chr1\t37\t45\tCCCC-1\t1",
            "chr1\t41\t44\tAAAA-1\t1",
            "chr2\t79\t81\tCCCC-1\t2",
        ]

        def write(body):
            with gzip.open(fragments, "wt") as stream:
                stream.write("# fixture only\n")
                stream.write("\n".join(body) + "\n")

        write(rows)
        matrix, metadata = tally(counter, fragments, barcode_ids, intervals, root)
        assert np.array_equal(matrix.toarray(), [[2, 2, 1, 0], [1, 0, 1, 1]])
        assert metadata == dict(source_fragment_rows=10, retained_fragment_rows=9,
                                retained_rows_with_multiple_read_support=6,
                                retained_fragment_barcodes_seen=2, retained_fragments_overlapping_peaks=7,
                                peak_fragment_assignments=8)
        assert direct_readback(fragments, barcode_ids, intervals, matrix) == [
            {"peak_row": 0, "fragments": 3}, {"peak_row": 1, "fragments": 2},
            {"peak_row": 2, "fragments": 2},
        ]

        ids = np.array(["fixture::" + barcode for barcode in barcode_ids], dtype=object)
        peaks = np.array([f"{chrom}:{start}-{end}" for chrom, start, end, _ in intervals], dtype=object)
        with (
            patch.object(ssc1_fragment_counts, "verify_fragments") as source_gate,
            patch.object(ssc1_fragment_counts, "axes", return_value=(ids, barcode_ids, peaks, intervals)),
        ):
            output = root / "local-fixture-archive"
            receipt = ssc1_fragment_counts.archive(root / "fixture-native", fragments, "synthetic", counter, output)
            source_gate.assert_called_once_with(fragments, "synthetic", "ssc1")
        assert receipt["count_unit"] == "fragments" and receipt["candidate_only"]
        assert all(digest(output / name) == pin for name, pin in receipt["files"].items())
        with h5py.File(output / "ssc1-fragment-counts.h5ad") as readback:
            assert np.array_equal(readback["obs/_index"].asstr()[:], ids)
            assert np.array_equal(readback["var/_index"].asstr()[:], peaks)
            native = readback["X"]
            replay = sparse.csr_matrix((native["data"][:], native["indices"][:], native["indptr"][:]),
                                       shape=tuple(native.attrs["shape"]))
            assert np.array_equal(matrix.toarray(), replay.toarray())

        missing_call = root / "missing-qc.h5ad"
        with h5py.File(missing_call, "x") as incomplete:
            incomplete["obs/_index"] = ["fixture::AAAA-1"]
            incomplete["obs/source_barcode"] = ["AAAA-1"]
            incomplete["var/_index"] = ["chr1:10-20"]
            incomplete["uns/multisaid_atac_release/cells_before_doublet_filter"] = 1
            incomplete["uns/multisaid_atac_release/predicted_doublets_removed"] = 0
            incomplete["obs/qc_doublet_call/categories"] = ["doublet", "singlet"]
            incomplete["obs/qc_doublet_call/codes"] = [-1]
        spec = replace(ssc1_fragment_counts.LIBRARIES["ssc1"], native_sha=digest(missing_call))
        with patch.dict(ssc1_fragment_counts.LIBRARIES, ssc1=spec):
            try:
                ssc1_fragment_counts.axes(missing_call)
            except ValueError as error:
                assert "Missing or invalid native doublet call code" in str(error)
            else:
                raise AssertionError("Missing doublet call was accepted as a singlet")

        def reject(windows=intervals):
            try:
                tally(counter, fragments, barcode_ids, windows, root)
            except subprocess.CalledProcessError:
                return
            raise AssertionError("Malformed input was accepted")

        reject(intervals[:2] + [("chr1", 20, 25, 2)] + intervals[3:])
        write(rows[:4] + [rows[3]] + rows[4:])
        reject()
        write(rows[:2][::-1] + rows[2:])
        reject()
        write(rows)
        fragments.write_bytes(fragments.read_bytes()[:-8])
        reject()
        print("Verified exact fragment assignments, boundary exclusion, two-peak overlap, raw readback, "
              "PCR support semantics, and invalid/truncated input rejection")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("counter", type=Path)
    fixture(parser.parse_args().counter)
