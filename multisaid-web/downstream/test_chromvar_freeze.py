"""Negative controls for the fixed human chromVAR input builder."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from chromvar_freeze import REFERENCE, freeze, reference_files, sidecar
from ssc1_fragment_counts import digest


class FreezeTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        (self.root / "inputs").mkdir()
        self.pins = {}
        for key, (name, _) in REFERENCE.items():
            path = self.root / "inputs" / name
            path.write_text(key)
            self.pins[key] = name, digest(path)

    def test_reference_binding(self):
        with patch.dict(REFERENCE, self.pins):
            observed = reference_files(self.root)
            for key, (name, pin) in self.pins.items():
                self.assertEqual(observed[key], dict(path="inputs/" + name, sha256=pin))
                path = self.root / "inputs" / name
                with self.subTest(key=key):
                    path.write_text("changed")
                    with self.assertRaisesRegex(ValueError, "reference"):
                        reference_files(self.root)
                    path.write_text(key)

    def test_reject_changed_replay_before_reading_counts(self):
        record = self.root / "recount.json"
        record.write_text("{}")
        pin = digest(record)
        record.write_text('{"scientific_status":"HOLD"}')
        with self.assertRaisesRegex(ValueError, "replay"):
            freeze(self.root, self.root / "missing", "ssc10", record, pin)

    def test_sidecar_order_labels_and_length(self):
        path = self.root / "cells.tsv"
        expected = [["cell", "pass"], ["cell1", "1"], ["cell2", "1"]]
        good = "cell\tpass\ncell1\t1\ncell2\t1\n"
        path.write_text(good)
        sidecar(path, expected)
        for bad in (good.replace("cell1", "cell2"), good.replace("cell1\t1", "cell1\t0"),
                    good + "other\t1\n", good.split("cell2")[0], "cell\tpass\ncell2\t1\ncell1\t1\n"):
            with self.subTest(bad=bad), self.assertRaisesRegex(ValueError, "axis"):
                path.write_text(bad)
                sidecar(path, expected)


if __name__ == "__main__":
    unittest.main()
