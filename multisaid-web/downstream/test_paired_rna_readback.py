import unittest
import numpy as np
from scipy.sparse import csr_matrix

from downstream.paired_rna_readback import GENES, candidate_samples, compare_sample, rna_summary


class PairedRnaTests(unittest.TestCase):
    def setUp(self):
        self.ids = ["gene" + str(i) for i in range(201)]
        self.names = ["Marker", "MT-CO1"] + ["OTHER"] * 199
        self.genes = {"Marker": "gene0"}
        a = np.zeros((6, 201), dtype=np.int32)
        # Two rows at the eligible boundary, then rows just below depth,
        # below gene support, exactly at 15% mitochondrial, and above it.
        for i, (depth, detected, mt) in enumerate([(500, 200, 74), (600, 201, 89),
                (499, 201, 10), (600, 199, 20), (500, 200, 75), (500, 200, 76)]):
            a[i, :detected] = 1
            a[i, 1] = mt
            a[i, 2] += depth - a[i].sum()
        self.counts = csr_matrix(a)

    def test_inclusive_depth_and_detected_gene_cutoffs_strict_mitochondrial_ceiling(self):
        mask, result = rna_summary(self.counts, self.ids, self.names, self.genes)
        self.assertEqual(mask.tolist(), [True, True, False, False, False, False])
        self.assertEqual(result, dict(cells=2, retained=6, rna_library=1100, rna_counts={"Marker": 2},
                                      rna_median_umis=500.0, rna_median_detected_genes=200.0))

    def test_axis_and_measurement_checks(self):
        for ids, names in [(self.ids[:-1], self.names), (["gene1"] + self.ids[1:], self.names),
                           (self.ids, ["Other"] + self.names[1:]), (self.ids, ["Marker"] * 201)]:
            with self.assertRaises(ValueError):
                rna_summary(self.counts, ids, names, self.genes)
        with self.assertRaises(ValueError):
            rna_summary(self.counts.astype(float), self.ids, self.names, self.genes)

    def test_counts_use_stable_ids_and_keep_measured_zero(self):
        dense = self.counts.toarray()
        dense[1, 0] = 0
        dense[1, 2] += 1
        names = self.names.copy()
        names[-1] = "AbsentHere"
        _, result = rna_summary(csr_matrix(dense[:1, ::-1]), self.ids[::-1], names[::-1],
                                {"Marker": "gene0", "AbsentHere": "gene200"})
        self.assertEqual(result["rna_counts"], {"Marker": 1, "AbsentHere": 0})

    def test_candidate_integrity(self):
        _, result = rna_summary(self.counts, self.ids, self.names, self.genes)
        proof = {"sample": "S", "paired_matrix_sha256": "x"}
        sample = dict(result, gex_gsm="S", rna_sha256="x")
        compare_sample(sample, proof, result)
        for change in [dict(gex_gsm="T"), dict(rna_sha256="y"), dict(cells=3), dict(retained=4),
                       dict(rna_library=1101), dict(rna_counts={"Marker": 3}), dict(rna_counts={"Marker": 2.0})]:
            with self.assertRaises(ValueError):
                compare_sample(dict(sample, **change), proof, result)

    def test_cohort_integrity(self):
        meta = dict(study="GSE312129", assembly="GRCh38", gene_ids=GENES, scientific_status="HOLD",
                    release_eligible=False, cells=39493, donors=14)
        samples = [dict(gex_gsm=str(i)) for i in range(14)]
        ids = {s["gex_gsm"] for s in samples}
        self.assertEqual(len(candidate_samples(dict(metadata=meta, samples=samples), ids)), 14)
        for bad in (samples[1:], samples[1:] + [samples[1]], samples + [samples[0]]):
            with self.assertRaises(ValueError):
                candidate_samples(dict(metadata=meta, samples=bad), ids)
        with self.assertRaises(ValueError):
            candidate_samples(dict(metadata=dict(meta, release_eligible=True), samples=samples), ids)


class CommonReadbackTests(unittest.TestCase):
    def test_published_identity(self):
        from downstream.paired_rna_readback import published_regions
        a = dict(gene="G", region="A", chr="chr1", start=10, end=15, distance_tss=17,
                 rho=.25, p=.002, fdr=.04, loo_min=.20, loo_max=.31)
        b = dict(a, gene="H", region="B", start=40, end=60)
        self.assertEqual(published_regions([a, b], [b, a]), {"A": "chr1:10-15", "B": "chr1:40-60"})
        for changed in ([a], [a, a], [a, dict(b, fdr=.05)], [a, dict(b, end=61)], [a, dict(b, gene="G")]):
            with self.assertRaises(ValueError):
                published_regions([a, b], changed)

    def test_independent_common_counts_across_sparse_blocks(self):
        import h5py
        from downstream.paired_rna_readback import compare_common
        with h5py.File("fixture", "w", driver="core", backing_store=False) as h:
            tags = [f"sample::{i}" for i in range(130)]
            h.create_dataset("obs/_index", data=tags)
            h.create_dataset("var/_index", data=["chr1:2-4", "chr1:5-7", "chr1:10-11"])
            counts = np.zeros((130, 3), dtype=int)
            counts[0], counts[40], counts[127], counts[128] = [4, 2, 1], [9, 9, 9], [0, 1, 7], [3, 0, 0]
            h.create_dataset("obs/ccre_insertions", data=counts.sum(axis=1))
            matrix = csr_matrix(counts)
            group = h.create_group("X")
            group.attrs.update({"encoding-type": "csr_matrix", "shape": counts.shape})
            for key in ("indptr", "data", "indices"):
                group.create_dataset(key, data=getattr(matrix, key))
            keep = np.ones(130, dtype=bool)
            keep[40] = False
            coords = {"B": "chr1:10-11", "A": "chr1:2-4"}
            sample = dict(atac_library=18, atac_counts={"A": 7, "B": 8})
            compare_common(h, tags, keep, coords, sample)
            for change in [dict(atac_library=15), dict(atac_counts={"A": 8, "B": 7}), dict(atac_counts={"A": 7})]:
                with self.assertRaises(ValueError):
                    compare_common(h, tags, keep, coords, dict(sample, **change))
            with self.assertRaisesRegex(ValueError, "barcode"):
                compare_common(h, tags[::-1], keep, coords, sample)
            with self.assertRaisesRegex(ValueError, "target interval"):
                compare_common(h, tags, keep, dict(coords, B="chr9:0-1"), sample)
            with self.assertRaisesRegex(ValueError, "Duplicate cCRE"):
                group["indices"][1] = 0
                compare_common(h, tags, keep, coords, sample)
            group["indices"][1] = 1
            h["obs/ccre_insertions"][40] = 26
            with self.assertRaisesRegex(ValueError, "depth"):
                compare_common(h, tags, keep, coords, sample)

    def test_raw_matrix_through_candidate_and_common_counts(self):
        import tempfile
        from pathlib import Path

        import h5py
        from downstream.paired_rna_readback import audit_library, digest

        def store_csr(parent, values):
            matrix = csr_matrix(values)
            parent.attrs.update({"encoding-type": "csr_matrix", "shape": values.shape})
            for key in ("indptr", "indices", "data"):
                parent.create_dataset(key, data=getattr(matrix, key))

        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            native = root / "native/human/GSE312129/S.h5ad"
            geo = root / "geo/test.h5"
            common = root / "common.h5ad"
            native.parent.mkdir(parents=True)
            geo.parent.mkdir()
            tags = ["S::x", "S::y"]
            with h5py.File(native, "w") as h:
                h.create_dataset("obs/_index", data=tags)
                h.create_dataset("obs/source_barcode", data=["x", "y"])
                h.create_dataset("var/_index", data=["chr1:1-5"])
                store_csr(h.create_group("X"), np.array([[2], [1]]))
            with h5py.File(geo, "w") as h:
                h.attrs.update({"software_version": "cellranger-arc-2.0.2", "version": 2})
                m = h.create_group("matrix")
                m.create_dataset("barcodes", data=["y", "unretained", "x"])
                genes = list(GENES) + ["MT-CO1"] + ["other"] * 191
                ids = list(GENES.values()) + [str(i) for i in range(192)]
                m.create_dataset("features/feature_type", data=["Gene Expression"] * 200 + ["Peaks"])
                m.create_dataset("features/genome", data=["GRCh38"] * 201)
                m.create_dataset("features/name", data=genes + ["p"])
                for field in ("id", "interval"):
                    m.create_dataset("features/" + field, data=ids + ["chr1:1-5"])
                raw = np.ones((3, 201), dtype=int)
                raw[:, 0] = [3, 1000, 301]
                raw[:, -1] = [1, 4, 2]
                store_csr(m, raw)
                m.create_dataset("shape", data=raw.shape[::-1])
            with h5py.File(common, "w") as h:
                h.create_dataset("obs/_index", data=tags)
                h.create_dataset("var/_index", data=["chr1:6-8", "chr1:8-12"])
                h.create_dataset("obs/ccre_insertions", data=[3, 9])
                store_csr(h.create_group("X"), np.array([[2, 1], [1, 8]]))
            proof = dict(sample="S", source_multiome_path=geo.name, canonical_atac_sha256=digest(native),
                         source_multiome_sha256=digest(geo), paired_matrix_sha256="r", source_multiome_barcodes=3,
                         matched_retained_atac_cells=2, source_atac_features=1, source_rna_features=200,
                         rna_median_umis=351, rna_median_detected_genes=200, rna_depth_and_mito_pass_cells=1)
            donor = dict(donor="D", atac_gsm="T", condition="HC", common_matrix=str(common), common_sha256=digest(common))
            sample = dict(donor, gex_gsm="S", cells=1, retained=2, rna_sha256="r", atac_sha256=digest(common),
                          rna_library=500, rna_counts=dict(dict.fromkeys(GENES, 1), COL1A1=301),
                          atac_library=3, atac_counts={"B": 1})
            result = audit_library(root, proof, sample, (donor, {"B": "chr1:8-12"}))
            self.assertTrue(result["candidate_rna_checked"])
            self.assertEqual(result["eligible"], 1)
            self.assertNotIn("rna_counts", result)
            self.assertNotIn("atac_counts", result)
            with self.assertRaisesRegex(ValueError, "checksum"):
                audit_library(root, dict(proof, canonical_atac_sha256="changed"))
            with h5py.File(native, "r+") as h:
                h["X/data"][0] = 3
            with self.assertRaisesRegex(ValueError, "peak counts disagree"):
                audit_library(root, dict(proof, canonical_atac_sha256=digest(native)))
