import copy
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from downstream.atac_native_checks import HC3, audit_summary, check_counts, native_snippet
from downstream.cicero_hc_inputs import digest


class NativeAudit(unittest.TestCase):
    def setUp(self):
        self.row = dict(label="HC3", matrix="GSM9338167", fragments="GSM9338168", sourceSha256="n",
                        geoSha256="g", geoNuclei=3, retained=2, nativePeaks=2, peaksChecked=1,
                        geoMatrixInsertions=2, geoFragmentInsertions=3, geoChangedCells=1,
                        geoHigherEntries=1, geoLowerEntries=0, allPeakEntries=None)
        def counts(n, p, total, higher, lower):
            return dict(nuclei=n, peaks=p, entries=n*p, deposited=total, recount=total+higher-lower,
                        higher=higher, lower=lower, changed_cells=higher+lower, changed_peaks=higher+lower)
        self.audit = dict(status="HOLD", release_eligible=False, sample="GSM9338167",
                          native_sha256="n", source_sha256="g", fragment_sha256=HC3,
                          stats=dict(peak_insertion_assignments=4), all=counts(3, 2, 4, 1, 1),
                          retained=counts(2, 2, 3, 1, 0), excluded=counts(1, 2, 1, 0, 1),
                          region=counts(3, 1, 2, 1, 0),
                          chromosomes=dict(chr1=counts(3, 1, 2, 1, 0), chr2=counts(3, 1, 2, 0, 1)))

    def test_equal_totals_still_expose_differences(self):
        public = audit_summary(self.row, self.audit)
        self.assertEqual(set(public), {"sha256", "all", "retained", "excluded"})
        self.assertEqual(public["all"]["changed_cells"], 2)
        self.assertEqual(public["excluded"]["lower"], 1)

    def test_reject_source_and_status_drift(self):
        for key, value in dict(sample="other", native_sha256="bad", source_sha256="bad",
                               fragment_sha256="bad", status="released", release_eligible=True).items():
            with self.subTest(key=key), self.assertRaises(ValueError):
                audit_summary(self.row, {**self.audit, key:value})

    def test_reject_bad_scope_and_inconsistent_recount(self):
        for key, field in [("region","deposited"), ("excluded","changed_cells"), ("all","nuclei"),
                           ("retained","entries"), ("all","higher"), ("chr1","peaks"),
                           ("stats","peak_insertion_assignments")]:
            broken = copy.deepcopy(self.audit)
            (broken["chromosomes"] if key=="chr1" else broken)[key][field] += 1
            with self.subTest(key=key,field=field), self.assertRaises(ValueError):
                audit_summary(self.row, broken)
        with self.assertRaises(ValueError):
            audit_summary(dict(self.row, allPeakEntries=4, allPeakInsertions=3, fullFragmentSha256=HC3), self.audit)

    def test_reject_invalid_totals(self):
        for key, value in dict(entries=6.0, higher=-1, lower=False, changed_peaks=0, changed_cells=4).items():
            with self.subTest(key=key), self.assertRaises(ValueError):
                check_counts({**self.audit["all"], key:value}, 3, 2)

    def test_require_independent_confirmation_and_pinned_report(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            p = root / "hc3.json"
            p.write_text(json.dumps(self.audit))
            pin = digest(p)
            with patch("downstream.atac_native_checks.AUDITS", {"hc3":pin}):
                receipt = root / "hc3.pass"
                for text in ("", f"PASS hc3 {pin} 2 5 HOLD", f"PASS hc3 {pin} 2 6 RELEASE"):
                    receipt.write_text(text)
                    with self.assertRaises(ValueError):
                        native_snippet([self.row], root)
                receipt.write_text(f"PASS hc3 {pin} 2 6 HOLD")
                self.assertIn("GSM9338167", native_snippet([self.row], root))
                p.write_text("{}")
                with self.assertRaises(ValueError):
                    native_snippet([self.row], root)
                with self.assertRaises(ValueError):
                    native_snippet([], root)
