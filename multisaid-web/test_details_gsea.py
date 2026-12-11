"""Details GSEA contract fixtures and optional real-engine checks."""

from hashlib import sha256
from importlib import import_module
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import details_gsea as gsea


HUMAN_GMT = "MSigDB_Hallmark_2020.gmt"
MOUSE_GMT = "mh.all.v2026.1.Mm.symbols.gmt"
CELL_TYPE = "Keratinocyte"


def has_pinned_engine():
    try:
        return version("gseapy") == gsea.GSEAPY_VERSION
    except PackageNotFoundError:
        return False


def archived_row(gene, score, *, cell_type=CELL_TYPE, pval=1.0):
    return dict(gene=gene, score=score, cell_type=cell_type, pval_adj=pval)


def mock_results(ranking, sets):
    scores = dict(ranking)
    rows = []
    for term, genes in sets.items():
        positive = sum(scores[gene] for gene in genes) > 0
        rows.append({"Term": term, "ES": 0.5 if positive else -0.5, "NES": 1.5 if positive else -1.5,
                     "NOM p-val": 0.01, "FDR q-val": 0.02, "Lead_genes": ";".join(genes[:2])})
    return rows


class DetailsGseaTests(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name) / "gmt"
        self.root.mkdir()
        self.rows = [archived_row(f"Gene{i:03d}", 39 - i) for i in range(80)]
        self.args = dict(said_a="SAID001", said_b="SAID002", species_a="human", species_b="human",
                         job_id=gsea.comparison_job_id("SAID001", "SAID002"), cell_type=CELL_TYPE,
                         gmt_file=HUMAN_GMT, gmt_dir=self.root)
        # Fixture bytes are admitted only inside the test. Production pins stay fixed.
        catalog = patch.dict(gsea.GMT_CATALOG, {species: entries.copy() for species, entries in gsea.GMT_CATALOG.items()})
        catalog.start()
        self.addCleanup(catalog.stop)
        self.write_gmt({
            "Positive": [row["gene"] for row in self.rows[:20]],
            "Negative": [row["gene"] for row in self.rows[-20:]],
            "Different case": [row["gene"].lower() for row in self.rows[:20]],
            "Entire ranking": [row["gene"] for row in self.rows],
        })

    def write_gmt(self, gene_sets):
        contents = "\n".join("\t".join([term, "fixture", *members]) for term, members in gene_sets.items()).encode()
        path = self.root / HUMAN_GMT
        path.write_bytes(contents)
        gsea.GMT_CATALOG["human"][HUMAN_GMT] = sha256(contents).hexdigest()
        return path

    def run_core(self, rows=None, **overrides):
        return gsea.run_details_gsea(self.rows if rows is None else rows, **(self.args | overrides))

    def test_full_signed_archive_and_exploratory_receipt(self):
        with patch.object(gsea, "_run_prerank", side_effect=mock_results) as engine:
            result = self.run_core()

        ranking, sets = engine.call_args.args
        self.assertEqual([score for _, score in ranking], list(range(39, -41, -1)))
        self.assertTrue(all(code.isupper() for code, _ in ranking))
        self.assertEqual(set(sets), {"Positive", "Negative"})
        self.assertEqual(result["status"], "completed")
        self.assertEqual({row["term"]: row["size"] for row in result["rows"]}, {"Positive": 20, "Negative": 20})
        positive = next(row for row in result["rows"] if row["term"] == "Positive")
        self.assertEqual(positive["leading"], ["Gene000", "Gene001"])
        receipt = result["provenance"]
        self.assertEqual(receipt["scope"], "exploratory")
        self.assertEqual(receipt["samples_per_side"], {"A": 1, "B": 1})
        self.assertEqual(receipt["positive_nes_side"], "A")
        self.assertEqual(receipt["ranking"]["archive_rows"], 80)
        self.assertEqual(receipt["ranking"]["ranked_genes"], 80)
        self.assertEqual(receipt["ranking"]["zero_score_genes"], 1)
        self.assertEqual(receipt["gmt"]["sha256"], gsea.GMT_CATALOG["human"][HUMAN_GMT])
        self.assertEqual(receipt["tested_terms"], 2)

    def test_exact_tie_order_and_duplicate_symbols(self):
        rows = [
            archived_row("GeneB", 0.0), archived_row("GeneA", -0.0), archived_row("GeneA", 0.0),
            archived_row("GeneC", 2.0), archived_row("GeneC", -2.0), archived_row("GeneD", 2.5),
            archived_row("geneD", 2.5), archived_row("Unavailable", float("inf")),
            archived_row("Unknown", None), archived_row("NaN", float("nan")),
        ]
        rank, receipt = gsea._ranking(rows, CELL_TYPE)
        self.assertEqual(rank, [("GeneD", 2.5), ("geneD", 2.5), ("GeneA", 0.0), ("GeneB", 0.0)])
        self.assertEqual((rank, receipt), gsea._ranking(list(reversed(rows)), CELL_TYPE))
        self.assertEqual(receipt["nonfinite_or_missing_scores"], 3)
        self.assertEqual(receipt["duplicate_finite_rows"], 2)
        self.assertEqual(receipt["conflicting_symbols_excluded"], 1)
        self.assertEqual(receipt["tied_score_genes"], 4)
        self.assertEqual(receipt["zero_score_genes"], 2)

    def test_insufficient_rank_or_informative_overlap_never_calls_engine(self):
        with patch.object(gsea, "_run_prerank") as engine:
            small = self.run_core(self.rows[:49])
            self.assertEqual(small["reason"], "too_few_ranked_genes")
            neutral = self.run_core([dict(row, score=0) for row in self.rows])
            self.assertEqual(neutral["reason"], "no_informative_gene_sets")
            self.write_gmt({"Below overlap cutoff": [row["gene"] for row in self.rows[:14]]})
            missing = self.run_core()
            self.assertEqual(missing["reason"], "no_informative_gene_sets")
            for result in (small, neutral, missing):
                self.assertEqual(result["status"], "insufficient_overlap")
                self.assertEqual(result["rows"], [])
                self.assertEqual(result["provenance"]["tested_terms"], 0)
        engine.assert_not_called()

    def test_ordered_archive_species_and_exact_gmt_guards(self):
        scenarios = [
            (dict(said_a="SAID002", said_b="SAID001"), "ordered sample pair"),
            (dict(said_b="SAID001"), "distinct sample"),
            (dict(species_b="mouse"), "same supported species"),
            (dict(species_a="rat", species_b="rat"), "same supported species"),
            (dict(gmt_file=MOUSE_GMT), "registered GMT"),
            (dict(gmt_file="../" + HUMAN_GMT), "registered GMT"),
        ]
        with patch.object(gsea, "_run_prerank") as engine:
            for options, message in scenarios:
                with self.subTest(options=options), self.assertRaisesRegex(ValueError, message):
                    self.run_core(**options)
        engine.assert_not_called()

    def test_tampered_gmt_and_escaped_symlink_are_failures(self):
        path = self.root / HUMAN_GMT
        original = path.read_bytes()
        path.write_bytes(original + b"\n")
        with self.assertRaisesRegex(RuntimeError, "pinned checksum"):
            self.run_core()

        outside = self.root.parent / HUMAN_GMT
        outside.write_bytes(original)
        path.unlink()
        path.symlink_to(outside)
        with self.assertRaisesRegex(RuntimeError, "inside the library directory"):
            self.run_core()

    def test_wrong_cell_type_and_malformed_score_are_failures(self):
        malformed = [
            (archived_row("Wrong", 2, cell_type="Fibroblast"), "selected cell type"),
            (archived_row("Wrong", "2"), "not numeric"),
            (archived_row("Wrong", True), "not numeric"),
            ({"cell_type": CELL_TYPE, "gene": "Wrong"}, "missing its Wilcoxon score"),
        ]
        for row, message in malformed:
            with self.subTest(row=row), self.assertRaisesRegex(ValueError, message):
                self.run_core([*self.rows, row])

    def test_engine_errors_do_not_look_like_empty_results(self):
        with patch.object(gsea, "_run_prerank", side_effect=RuntimeError("fixture engine failed")):
            with self.assertRaisesRegex(RuntimeError, "fixture engine failed"):
                self.run_core()
        with patch.object(gsea, "_run_prerank", return_value=[]):
            with self.assertRaisesRegex(RuntimeError, "every tested gene set"):
                self.run_core()

        def invalid_leading(ranking, sets):
            rows = mock_results(ranking, sets)
            rows[0]["Lead_genes"] = "unrecognized_identifier"
            return rows

        with patch.object(gsea, "_run_prerank", side_effect=invalid_leading):
            with self.assertRaisesRegex(RuntimeError, "invalid result row"):
                self.run_core()

    def test_unpinned_engine_version_fails(self):
        with patch.object(gsea, "version", return_value="1.0"):
            with self.assertRaisesRegex(RuntimeError, r"GSEApy 1\.1\.13 is required"):
                self.run_core()

    @unittest.skipUnless(has_pinned_engine(), "Install pinned GSEApy for the real-engine fixture")
    def test_real_prerank_flips_nes_when_sample_order_and_scores_reverse(self):
        rows = [dict(row, score=0 if 30 <= index < 50 else row["score"])
                for index, row in enumerate(self.rows)]
        forward = self.run_core(rows)
        reversed_job_id = gsea.comparison_job_id("SAID002", "SAID001")
        reverse = self.run_core([dict(row, score=-row["score"]) for row in rows],
                                said_a="SAID002", said_b="SAID001", job_id=reversed_job_id)
        self.assertEqual(forward["status"], "completed")
        self.assertEqual(reverse["status"], "completed")
        self.assertEqual(forward["provenance"]["ranking"]["zero_score_genes"], 20)
        forward_scores, reverse_scores = ({row["term"]: row["nes"] for row in result["rows"]}
                                          for result in (forward, reverse))
        self.assertGreater(forward_scores["Positive"], 0)
        self.assertLess(forward_scores["Negative"], 0)
        self.assertLess(reverse_scores["Positive"], 0)
        self.assertGreater(reverse_scores["Negative"], 0)
        self.assertEqual(forward, self.run_core(list(reversed(rows))))

    @unittest.skipUnless(has_pinned_engine(), "Install pinned GSEApy for the real-engine fixture")
    def test_compact_prerank_matches_official_scores_and_leading_edges(self):
        import gseapy
        import pandas as pd

        rows = [dict(row, score=0 if 30 <= index < 50 else row["score"])
                for index, row in enumerate(self.rows)]
        genes = [row["gene"] for row in rows]
        sets = {
            "Positive": genes[:20], "Negative": genes[-20:],
            "Spread": genes[::3], "Mixed": genes[12:24] + genes[54:65],
        }
        self.write_gmt(sets)
        ordered = sorted(rows, key=lambda row: (-row["score"], row["gene"]))
        symbols = {f"G{index:06d}": row["gene"] for index, row in enumerate(ordered)}
        codes = {gene: code for code, gene in symbols.items()}
        ranked = [(codes[row["gene"]], row["score"]) for row in ordered]
        coded_sets = {term: [codes[gene] for gene in members] for term, members in sets.items()}
        reference = gseapy.prerank(
            rnk=pd.DataFrame(ranked, columns=["gene", "score"]), gene_sets=coded_sets,
            min_size=15, max_size=500, permutation_num=1000, weight=1.0,
            ascending=None, no_plot=True, outdir=None, seed=42, threads=1,
        )
        gsea_module = import_module("gseapy.gsea")
        with patch.object(gsea_module, "prerank_rs", wraps=gsea_module.prerank_rs) as engine:
            result = self.run_core(rows)
        engine.assert_called_once()
        names, scores, tested, weight, lower, upper, permutations, threads, seed = engine.call_args.args
        self.assertEqual(list(zip(names, scores)), ranked)
        self.assertEqual({term: set(genes) for term, genes in tested.items()},
                         {term: set(genes) for term, genes in coded_sets.items()})
        self.assertEqual((weight, lower, upper, permutations, threads, seed), (1.0, 15, 500, 1000, 1, 42))
        expected = {
            row["Term"]: dict(
                term=row["Term"], es=row["ES"], nes=row["NES"], pval=row["NOM p-val"], fdr=row["FDR q-val"],
                leading=[symbols[code] for code in row["Lead_genes"].split(";") if code],
                size=len(sets[row["Term"]]),
            )
            for row in reference.res2d.to_dict("records")
        }
        self.assertEqual(result["provenance"]["tested_terms"], len(sets))
        self.assertEqual(result["rows"], sorted(expected.values(), key=lambda row: (-abs(row["nes"]), row["term"])))


if __name__ == "__main__":
    unittest.main()
