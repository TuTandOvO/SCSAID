"""Regression checks for real and missing cell-group scores and scoped routing."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from urllib.parse import urlencode

from scrna_gateway import RequestError, Response
from scrna_group_scores import (GENE_BLOCK, GroupScorer, ScoreInputError, analysis_response, mean_profiles,
                                parse_score_request, resolve_dataset, resolve_genes, scores_by_group)
from scrna_public import PublicCatalog


class GroupScoreTests(unittest.TestCase):
    def test_missing_scores_are_distinct_from_zero_and_rounded_small_scores(self):
        import pandas as pd

        groups = {"a": ("Measured zero", 2), "b": ("Not returned", 3), "c": ("Small score", 1),
                  "d": ("Non-finite", 4)}
        engine = pd.DataFrame({"Name": ["a", "c", "d"], "Term": ["GeneSet"] * 3,
                               "NES": [0.0, 1e-8, float("nan")]})
        scores = scores_by_group(engine, groups, "NES")
        self.assertEqual([row["group"] for row in scores], ["Small score", "Measured zero", "Not returned", "Non-finite"])
        self.assertEqual([row["score"] for row in scores], [1e-8, 0.0, None, None])
        self.assertEqual([row["status"] for row in scores], ["scored", "scored", "unscored", "unscored"])
        payload = analysis_response(["KRT14"], ["ABSENT"], "Gross_Map", "ssgsea", scores)
        self.assertEqual(json.loads(json.dumps(payload, allow_nan=False))["score_metric"], "NES")
        self.assertEqual(payload["violin_data"]["Not returned"], {
            "values": [], "mean": None, "median": None, "n_cells": 3,
        })
        self.assertEqual(payload["violin_data"]["Measured zero"]["values"], [0.0, 0.0])
        with self.assertRaisesRegex(RuntimeError, "identity"):
            scores_by_group(pd.concat([engine, engine.iloc[:1]]), groups, "NES")

    def test_profile_means_match_the_previous_dense_aggregation(self):
        from anndata import AnnData
        import numpy as np
        import pandas as pd
        from scipy.sparse import csr_matrix

        dense = np.random.default_rng(2).random((13, GENE_BLOCK + 7), dtype=np.float32)
        obs = pd.DataFrame({"Gross_Map": ["B", "A", "A", "B", "C", "A", "C", "B", "D", "A", "B", "A", "B"]},
                           index=[str(i) for i in range(len(dense))])
        adata = AnnData(csr_matrix(dense), obs=obs)
        profiles, groups, resolved = mean_profiles(adata, "Fine_Map")
        self.assertEqual(resolved, "Gross_Map")
        for key, (label, count) in groups.items():
            expected = dense[obs[resolved] == label, :].mean(axis=0)
            np.testing.assert_array_equal(profiles[key].to_numpy(), expected)
            self.assertEqual(count, int((obs[resolved] == label).sum()))

    def test_form_and_mouse_symbols(self):
        request = urlencode({"said": "SAID002", "method": "gsva", "genes": "KRT14, Col1a1, KRT14, MISSING"}).encode()
        self.assertEqual(parse_score_request(request), ("SAID002", "gsva", "Fine_Map", ["KRT14", "Col1a1", "MISSING"]))
        self.assertEqual(resolve_genes(["KRT14", "COL1A1", "MISSING"], {"Krt14", "Col1a1"}, {}),
                         (["Krt14", "Col1a1"], ["MISSING"]))
        with self.assertRaises(ScoreInputError):
            parse_score_request(request + b"&method=aucell")
        with self.assertRaises(ScoreInputError):
            parse_score_request(request + b"&group_by=individual")

    def test_only_registered_files_are_resolved(self):
        with TemporaryDirectory() as temp:
            root = Path(temp).resolve()
            path = root / "human/GSE1/GSM2/GSE1_GSM2.h5ad"
            path.parent.mkdir(parents=True)
            path.touch()
            registry = {"SAID001": {"GSE": "GSE1", "GSM": "GSM2", "csv_path": "/mouse/source"}}
            self.assertEqual(resolve_dataset(registry, root, "SAID001"), (path, "human"))
            with self.assertRaises(ScoreInputError):
                resolve_dataset({"SAID001": {"GSE": "../GSE1", "GSM": "GSM2"}}, root, "SAID001")

    def test_both_official_engines_score_ordered_groups(self):
        from anndata import AnnData
        import numpy as np
        import pandas as pd
        from scipy.sparse import csr_matrix

        data = np.random.default_rng(41).integers(0, 6, size=(18, 40)).astype(np.float32)
        obs = pd.DataFrame({"Gross_Map": ["A"] * 8 + ["B"] * 6 + ["C"] * 4}, index=[f"c{x}" for x in range(18)])
        var = pd.DataFrame(index=[f"G{x}" for x in range(40)])
        adata = AnnData(csr_matrix(data), obs=obs, var=var)
        with TemporaryDirectory() as temp:
            root = Path(temp)
            source = root / "human/GSE1/GSM2/GSE1_GSM2.h5ad"
            source.parent.mkdir(parents=True)
            adata.write_h5ad(source)
            scorer = GroupScorer(root, {"SAID001": {"GSE": "GSE1", "GSM": "GSM2"}}, {})
            for method, metric in [("ssgsea", "NES"), ("gsva", "ES")]:
                with self.subTest(method=method):
                    result = scorer.run("SAID001", method, "Gross_Map", ["G1", "G3", "G5"])
                    self.assertEqual(result["score_metric"], metric)
                    self.assertEqual({row["group"]: row["n_cells"] for row in result["group_scores"]},
                                     {"A": 8, "B": 6, "C": 4})
                    self.assertTrue(all(row["status"] == "scored" for row in result["group_scores"]))
                    self.assertGreater(len({row["score"] for row in result["group_scores"]}), 1)


class RecordedCatalog(PublicCatalog):
    def read(self, path, query, kinds, **kwargs):
        self.called = path, query, kinds, kwargs
        return Response(200, "application/json", b"{}")


class GroupScoreGatewayTests(unittest.TestCase):
    def test_only_group_methods_are_routed_to_the_isolated_worker(self):
        gateway = RecordedCatalog(443, None, group_score_port=18094)
        headers = {"Content-Type": "application/x-www-form-urlencoded;charset=UTF-8"}
        for method, expected in [("ssgsea", "/group-score"), ("gsva", "/group-score"), ("aucell", "/cpdb-api"),
                                 ("scanpy", "/cpdb-api"), ("ucell", "/cpdb-api")]:
            with self.subTest(method=method):
                body = urlencode({"said": "SAID001", "method": method, "genes": "KRT14,KRT5"}).encode()
                gateway.post("/cpdb-api", "action=geneset-score", {"action": "geneset-score"}, headers, body)
                path, query, _, options = gateway.called
                self.assertEqual(path, expected)
                self.assertEqual(options.get("local_port"), 18094 if path == "/group-score" else None)
                self.assertEqual(query, "" if path == "/group-score" else "action=geneset-score")
                self.assertEqual(options["body"], body)
        gateway.post("/cpdb-api", "action=run-analysis", {"action": "run-analysis"}, headers, b"method=gsva")
        self.assertEqual(gateway.called[0], "/cpdb-api")
        with self.assertRaises(RequestError) as caught:
            gateway.post("/cpdb-api", "action=geneset-score", {"action": "geneset-score"},
                         {"Content-Type": "application/json"}, b"method=gsva")
        self.assertEqual(caught.exception.status, 415)


if __name__ == "__main__":
    unittest.main()
