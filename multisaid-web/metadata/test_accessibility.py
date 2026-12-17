"""Offline regression checks for release v8, including paired and pooled records."""
import json
from pathlib import Path
import re
import unittest

if __package__:
    from . import accessibility as module
else:
    import accessibility as module


class AccessibilityTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        web = Path(__file__).resolve().parents[1]
        cls.web = web
        cls.geo = json.loads((web / "assets/atac-studies.json").read_text(encoding="utf-8"))
        cls.rows = {}
        cls.keys = {}
        cls.ids = {}
        for dataset_id, raw in cls.geo["samples"].items():
            study = dataset_id.split(":")[1]
            entry = raw["gsm"] if raw else study
            cls.rows[entry] = module.curate(dataset_id, raw, cls.geo["studies"][study])
            cls.ids[entry] = module.members(dataset_id, raw)
            cls.keys[entry] = dataset_id

    def test_catalog_and_evidence(self):
        self.assertEqual(len(self.rows), 66)
        self.assertEqual(len(self.geo["studies"]), 14)
        self.assertEqual(len(self.geo["samples"]), 66)
        for row in self.rows.values():
            self.assertTrue(row["condition"][0] and row["tissue"][0])
            for value, category, basis in row.values():
                self.assertIn(category, (1, 2, 3, 4))
                self.assertEqual(value is None, category == 4)
                self.assertTrue(basis.strip())
        all_gsms = [v for group in self.ids.values() for v in group]
        self.assertEqual(len(set(all_gsms)), 81)
        self.assertEqual(len(set(all_gsms)), len(all_gsms))

    def test_release_identity_and_paper_links(self):
        release = json.loads((self.web / "metadata/release.json").read_text(encoding="utf-8"))["atac"]
        self.assertEqual(release.keys(), self.geo["samples"].keys())
        for gsm, key in self.keys.items():
            rec = release[key]
            self.assertEqual(key.split(":")[:2], [rec["species"], rec["study"]])
            if rec["paired"]:
                self.assertEqual(self.ids[gsm], [gsm, rec["paired"]])
            for value, category, reason in self.rows[gsm].values():
                if reason.startswith("PMID "):
                    paper = module._LINKS[rec["study"]]["paper"]
                    self.assertEqual(reason.split()[1], paper["pmid"])
                    self.assertRegex(paper["sha256"], r"^[0-9a-f]{64}$")
        self.assertEqual(self.rows["GSM4156597"]["site"][0], "Back")
        self.assertEqual(self.rows["GSM9338153"]["site"][0], "Forearm")

    def test_paired_matches_reviewed_crosswalk(self):
        source = (self.web / "shared_web/assets/atac-sources.js").read_text(encoding="utf-8")
        pairs = re.findall(r"\['(GSM\d+)', \['(GSM\d+)', '(\w+)'\]\]", source)
        self.assertEqual(len(pairs), 14)
        for matrix, atac, label in pairs:
            self.assertEqual(self.ids[matrix], [matrix, atac])
            self.assertIn(label, self.rows[matrix]["composition"][0])
            self.assertEqual(self.rows[matrix]["condition"][0],
                             "Healthy control" if label.startswith("HC") else "Systemic sclerosis")
        self.assertIn("SS62", self.rows["GSM9338153"]["composition"][2])

    def test_pooled_series(self):
        self.assertEqual(self.ids["GSE254758"], ["GSM8057288", "GSM8057289"])
        pooled = self.rows["GSE254758"]
        self.assertIn("Mixed", pooled["condition"][0])
        self.assertIn("one donor", pooled["composition"][0])
        self.assertIn("Abdomen (RT−)", pooled["site"][0])
        self.assertIsNone(pooled["disease"][0])
        with self.assertRaises(ValueError):
            module.members(self.keys["GSE254758"], {"gsm": "GSM8057288"})

    def test_no_cross_assignment(self):
        key = self.keys["GSM5397134"]
        raw = self.geo["samples"][key]
        with self.assertRaises(ValueError):
            module.members(self.keys["GSM5397135"], raw)
        with self.assertRaises(ValueError):
            module.curate(key, raw, self.geo["studies"]["GSE204863"])
        with self.assertRaises(ValueError):
            module.members("mouse:GSE312129:GSM9338143", {"gsm": "GSM9338143"})

    def test_stage_is_not_diagnosis(self):
        for gsm, stage in (("GSM4156597", "P32"), ("GSM6052781", "E13.5"),
                           ("GSM6052782", "E16.5"), ("GSM6052783", "P0"),
                           ("GSM7405498", "E14.5"), ("GSM7405499", "E18.5")):
            self.assertEqual(self.rows[gsm]["stage"][0], stage)
            self.assertNotIn("disease", self.rows[gsm])
        for i, stage in enumerate(("E18.5", "P0", "P2", "P4")):
            reps = [f"GSM{8723654 + i*2 + n}" for n in (0, 1)]
            self.assertEqual([self.rows[g]["stage"][0] for g in reps], [stage] * 2)
            self.assertNotEqual(self.ids[reps[0]], self.ids[reps[1]])
        conflict = module._stage("scATAC_E13.5", {"developmental stage": "E16.5"}, "")
        self.assertEqual(conflict["condition"][:2], (None, 4))

    def test_wounds_exposure_and_disease(self):
        a, b = self.rows["GSM5397134"], self.rows["GSM5397135"]
        self.assertIsNone(a["genotype"][0])
        self.assertNotIn("stage", a)
        self.assertNotEqual(a["condition"], b["condition"])
        self.assertIn("non-sun-exposed", self.rows["GSM5589395"]["condition"][0])
        self.assertNotIn("non-sun-exposed", self.rows["GSM5589397"]["condition"][0])
        self.assertEqual(self.rows["GSM6284669"]["tissue"][0], "Epidermis")
        self.assertEqual(self.rows["GSM6199086"]["disease"][0], "Basal cell carcinoma")
        self.assertEqual(self.rows["GSM9244048"]["disease"][0], "Cutaneous squamous cell carcinoma")
        self.assertEqual(self.rows["GSM9244048"]["treatment"][0], "Untreated tumor")
        self.assertNotEqual(self.rows["GSM9244045"]["condition"][0], self.rows["GSM9244046"]["condition"][0])
        self.assertIn("1:1 input", self.rows["GSM9084905"]["composition"][0])
        self.assertNotIn("1:1 input", self.rows["GSM9084903"]["composition"][0])


if __name__ == "__main__":
    unittest.main()
