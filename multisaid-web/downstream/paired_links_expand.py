"""Build or validate an internal, predeclared expansion of the GSE312129 paired pilot."""

import argparse
import csv
import hashlib
import json
import os
import re
import sys
from pathlib import Path

import numpy as np
import scipy
from scipy import stats

from paired_links_build import (
    COMMON, DIGEST, DONOR_RELEASE, PAIRED, PANEL, PERMUTATIONS, SEED, WINDOW,
    gene_loci, lookup_regions, pool, stats as calculate, verify,
)
from paired_links_verify import direct_source, residual


def read_panel(path, sha256):
    """Read an independently frozen TSV with exactly two ordered columns."""
    verify(path, sha256)
    genes = {}
    with path.open() as stream:
        rows = csv.DictReader(stream, delimiter="\t")
        if rows.fieldnames != ["symbol", "ensembl_id"]:
            raise ValueError("Expected symbol and ensembl_id TSV columns")
        for row in rows:
            symbol, gene = row["symbol"], row["ensembl_id"]
            if (
                set(row) != {"symbol", "ensembl_id"}
                or not re.fullmatch(r"[A-Z][A-Z0-9-]{0,31}", symbol or "")
                or not re.fullmatch(r"ENSG[0-9]{11}", gene or "")
                or symbol in genes
                or gene in genes.values()
            ):
                raise ValueError(f"Invalid or duplicate panel identity on line {rows.line_num}")
            genes[symbol] = gene
    if not 4 <= len(genes) <= 32 or any(genes.get(gene) != ident for gene, ident in PANEL.items()):
        raise ValueError("Specify 4–32 unique genes, including the three pilot identities")
    return genes


def inputs(root, panel, reference_sha256):
    for source, digest in DIGEST.items():
        verify(root / source, digest)

    receipt = root / COMMON / "reference/reference.json"
    verify(receipt, reference_sha256)
    reference = receipt.with_name("element_metadata.tsv")
    metadata_sha256 = json.loads(receipt.read_text())["outputs_sha256"][reference.name]
    verify(reference, metadata_sha256)

    with (root / DONOR_RELEASE).open() as stream:
        donors = list(csv.DictReader(stream, delimiter="\t"))
    libraries = json.loads((root / PAIRED / "summary.json").read_text())["libraries"]
    proof = {entry["sample"]: entry for entry in libraries}
    if (
        len(donors) != 14
        or len({entry["donor"] for entry in donors}) != 14
        or len(libraries) != 14
        or {entry["gex_gsm"] for entry in donors} != set(proof)
        or sum(entry["condition"] == "HC" for entry in donors) != 4
        or sum(entry["condition"] == "SSc" for entry in donors) != 10
        or sum(entry["rna_depth_and_mito_pass_cells"] for entry in libraries) != 39493
    ):
        raise ValueError("GSE312129 pairing proof, donor arms or RNA QC denominator disagrees")

    regions = lookup_regions(reference, gene_loci(root, panel), allow_shared_regions=True)
    return donors, proof, regions, {
        **DIGEST, str(receipt.relative_to(root)): reference_sha256,
        str(reference.relative_to(root)): metadata_sha256,
    }


def expected_metadata(panel, panel_sha256, source_hashes, regions):
    return {
        "study": "GSE312129", "assembly": "GRCh38", "genes": list(panel), "gene_ids": panel,
        "panel_sha256": panel_sha256, "status": "exploratory", "scientific_status": "HOLD",
        "scope": "Internal whole-skin donor pseudobulk", "release_eligible": False,
        "donors": 14, "cells": 39493, "window_bp": WINDOW, "permutations": PERMUTATIONS,
        "random_seed": SEED, "candidate_regions": len(regions),
        "distinct_ccres": len({region["region"] for region in regions}), "source_sha256": source_hashes,
        "design": (
            "One pseudobulk per donor of RNA-QC-passing paired whole-skin cells. "
            "Two-sided within-condition permutations of centered ranks; BH across all eligible "
            "gene–cCRE pairs in the frozen panel. Cell mixture can affect associations. "
            "Expanded same-cohort hypothesis testing; direct regulation and independent replication "
            "require separate evidence."
        ),
    }


def build(root, result, panel, panel_sha256, reference_sha256):
    if result.exists():
        raise FileExistsError(result)
    donors, proof, regions, source_hashes = inputs(root, panel, reference_sha256)
    samples = pool(root, donors, proof, regions, panel)
    rows, excluded = calculate(samples, regions)
    if not rows:
        raise ValueError("No eligible cis pairs")

    metadata = expected_metadata(panel, panel_sha256, source_hashes, regions)
    metadata.update(
        region_count=len(rows), excluded=len(excluded),
        significant=sum(row["fdr"] < 0.05 for row in rows),
        positive=sum(row["rho"] > 0 and row["fdr"] < 0.05 for row in rows),
        negative=sum(row["rho"] < 0 and row["fdr"] < 0.05 for row in rows),
        software={"python": sys.version.split()[0], "numpy": np.__version__, "scipy": scipy.__version__},
    )

    temporary = result.with_suffix(result.suffix + ".tmp")
    created = False
    try:
        with temporary.open("x") as stream:
            created = True
            json.dump(dict(metadata=metadata, rows=rows, samples=samples, excluded=excluded), stream,
                      allow_nan=False, separators=(",", ":"))
            stream.write("\n")
        # A hard link makes insertion atomic and refuses to replace any prior output.
        os.link(temporary, result)
    finally:
        if created:
            temporary.unlink()
    return metadata


def association_readback(row, samples, groups, permutation):
    atac = np.array([sample["atac_counts"][row["region"]] for sample in samples])
    rna = np.array([sample["rna_counts"][row["gene"]] for sample in samples])
    x = np.log1p(1e6 * atac / [sample["atac_library"] for sample in samples])
    y = np.log1p(1e6 * rna / [sample["rna_library"] for sample in samples])
    ax, ay = residual(x, groups), residual(y, groups)
    scale = np.linalg.norm(ax) * np.linalg.norm(ay)
    if min(np.count_nonzero(atac), np.count_nonzero(rna)) < 8 or min(
        np.linalg.norm(ax), np.linalg.norm(ay)
    ) <= 1e-12:
        return None

    rho = float(stats.pearsonr(ax, ay).statistic)
    null = np.sum(ax * ay[permutation], axis=1) / scale
    p = (1 + np.count_nonzero(np.abs(null) >= abs(rho) - 1e-12)) / (len(permutation) + 1)
    loo = []
    for index in range(len(samples)):
        keep = np.arange(len(samples)) != index
        lx, ly = residual(x[keep], groups[keep]), residual(y[keep], groups[keep])
        if min(np.linalg.norm(lx), np.linalg.norm(ly)) > 1e-12:
            loo.append(float(stats.pearsonr(lx, ly).statistic))
    return rho, p, loo


def validate(root, result, panel, panel_sha256, reference_sha256):
    if not __debug__:
        raise RuntimeError("Validation requires Python assertions")
    donors, proof, regions, source_hashes = inputs(root, panel, reference_sha256)
    candidate = json.loads(result.read_text())
    meta, samples = candidate["metadata"], candidate["samples"]
    rows, excluded = candidate["rows"], candidate["excluded"]
    expected = expected_metadata(panel, panel_sha256, source_hashes, regions)
    assert all(meta[key] == value for key, value in expected.items())
    assert meta["region_count"] == len(rows) and meta["excluded"] == len(excluded)
    assert len(samples) == len(donors) and sum(sample["cells"] for sample in samples) == 39493
    expected_ccres = {region["region"] for region in regions}
    for sample, donor in zip(samples, donors):
        assert all(sample[key] == donor[key] for key in ("donor", "condition", "gex_gsm", "atac_gsm"))
        paired = proof[sample["gex_gsm"]]
        assert sample["cells"] == paired["rna_depth_and_mito_pass_cells"]
        assert sample["rna_sha256"] == paired["paired_matrix_sha256"]
        assert sample["atac_sha256"] == donor["common_sha256"]
        assert sample["rna_counts"].keys() == panel.keys()
        assert sample["atac_counts"].keys() == expected_ccres
        assert all(isinstance(value, int) and value >= 0 for value in sample["rna_counts"].values())
        assert all(isinstance(value, int) and value >= 0 for value in sample["atac_counts"].values())
        assert 0 < sample["rna_library"] >= sum(sample["rna_counts"].values())
        assert 0 < sample["atac_library"] >= sum(sample["atac_counts"].values())

    tested = {(row["gene"], row["region"]) for row in rows}
    indexed = {(row["gene"], row["region"]): row for row in rows + excluded}
    assert len(indexed) == len(rows) + len(excluded) == len(regions)
    groups = np.array([sample["condition"] for sample in samples])
    rng = np.random.default_rng(SEED)
    permutation = np.tile(np.arange(len(samples)), (PERMUTATIONS, 1))
    for condition in sorted(set(groups)):
        group = np.flatnonzero(groups == condition)
        permutation[:, group] = group[np.argsort(rng.random((PERMUTATIONS, len(group))), axis=1)]

    for region in regions:
        key = (region["gene"], region["region"])
        row = indexed[key]
        assert all(row[key] == value for key, value in region.items() if key != "peak_index")
        observed = association_readback(row, samples, groups, permutation)
        if observed is None:
            assert key not in tested and "reason" in row and "rho" not in row
            continue
        rho, p, loo = observed
        assert key in tested and "reason" not in row and row["donors"] == len(samples)
        assert abs(row["rho"] - rho) < 1e-10 and abs(row["p"] - p) < 1e-10
        assert row["direction"] == ("positive" if row["rho"] > 0 else "negative" if row["rho"] < 0 else "zero")
        assert row["loo_count"] == len(loo)
        if loo:
            assert np.allclose([row["loo_min"], row["loo_max"]], [min(loo), max(loo)], atol=1e-10)
        else:
            assert row["loo_min"] is None and row["loo_max"] is None

    adjusted = stats.false_discovery_control([row["p"] for row in rows], method="bh")
    assert np.allclose(adjusted, [row["fdr"] for row in rows], atol=1e-10)
    assert sum(adjusted < 0.05) == meta["significant"] == meta["positive"] + meta["negative"]
    assert sum(q < 0.05 and row["rho"] > 0 for row, q in zip(rows, adjusted)) == meta["positive"]
    assert sum(q < 0.05 and row["rho"] < 0 for row, q in zip(rows, adjusted)) == meta["negative"]

    # Read raw 10x expression and at least the first coordinate per gene in both arms.
    selected = {}
    for row in regions:
        selected.setdefault(row["gene"], row)
    for condition in sorted(set(groups)):
        index = int(np.flatnonzero(groups == condition)[0])
        sample, donor = samples[index], donors[index]
        for matrix, digest in (
            (root / PAIRED / (sample["gex_gsm"] + ".h5ad"), sample["rna_sha256"]),
            (Path(donor["common_matrix"]), sample["atac_sha256"]),
        ):
            verify(matrix, digest)
        direct_source(root, sample, donor, selected.values(), proof[sample["gex_gsm"]], panel)
    digest = hashlib.sha256()
    with result.open("rb") as stream:
        for block in iter(lambda: stream.read(2**20), b""):
            digest.update(block)
    return {
        "report": "Independent statistical and two-donor raw readback passed",
        "artifact_sha256": digest.hexdigest(),
        "tested": len(rows), "excluded": len(excluded), "fdr_lt_0_05": meta["significant"],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=("build", "validate"))
    parser.add_argument("project_root", type=Path)
    parser.add_argument("result", type=Path)
    parser.add_argument("--panel", type=Path, required=True)
    parser.add_argument("--panel-sha256", required=True)
    parser.add_argument("--reference-sha256", required=True)
    args = parser.parse_args()
    if args.result.name == "paired_links.json":
        parser.error("Choose an offline result filename distinct from the published pilot")
    if any(not re.fullmatch(r"[a-f0-9]{64}", value) for value in (args.panel_sha256, args.reference_sha256)):
        parser.error("Expected lowercase SHA-256 values")
    panel = read_panel(args.panel, args.panel_sha256)
    execute = build if args.operation == "build" else validate
    print(json.dumps(execute(args.project_root, args.result, panel, args.panel_sha256, args.reference_sha256),
                     sort_keys=True, allow_nan=False))


if __name__ == "__main__":
    main()
