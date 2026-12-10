"""Read back all preferred aggregate TSS profiles and independently check cell/gene axes."""

import argparse
import csv
import gzip
import json
from pathlib import Path

import h5py
import numpy as np

from .cells import Cells
from .profiles import Profiles, read_table


def compare_profiles(profiles, root):
    for module, expected in (("ATAC", 66), ("Histone", 349)):
        catalog = profiles.catalog(module)
        assert len(catalog) == expected
        for lib in catalog:
            for group in ("all", "coding"):
                result = profiles.query(module, {"library": lib["library"], "set": group})
                assert result["positions"] == list(range(-3000, 3001, 150))
                series = result["series"][0]
                assert len(series["values"]) == len(series["measured"]) == 41
                assert all((n == 0) == (v is None) for n, v in zip(series["measured"], series["values"]))
        print(json.dumps({"module": module, "preferred_curves_verified": 2 * expected}))

    for module, lib, gene in (("ATAC", "GSM9338143", "COL1A2"), ("Histone", "GSM7074769", "S100A8")):
        info = profiles.records[module, lib]
        record = profiles.query(module, {"library": lib, "genes": gene, "grid": "heat"})
        pos = record["positions"].index(0)
        meta = read_table(root / "tss" / (info["build"] + ".genes.tsv"))
        idx = next(i for i, r in enumerate(meta) if r["symbol"] == gene)
        with h5py.File(root / "tss/demo3kb" / module / (info["version"] + ".h5"), "r") as h:
            assert h["gene_id"].asstr()[idx] == record["series"][0]["gene_id"]
            starts = list(h["left_bp"][:])
            bins = [starts.index(-50), starts.index(0)]
            if module == "ATAC":
                center = h["insertions"][idx, bins].sum() * 1e6 / h.attrs["denominator"]
            else:
                counts = h["covered_bp"][idx, bins]
                center = (
                    np.average(np.nan_to_num(h["mean_CPM"][idx, bins]), weights=counts)
                    if counts.sum()
                    else None
                )
        np.testing.assert_allclose(record["series"][0]["values"][pos], center, rtol=1e-6)
        missing = profiles.query(module, {"library": lib, "genes": "__unmapped__"})
        assert not missing["series"] and missing["unmatched"] == ["__unmapped__"]
        print(
            json.dumps(
                {
                    "module": module,
                    "library": lib,
                    "version": info["version"],
                    "gene": gene,
                    "center": float(center),
                }
            )
        )


def compare_cells(cells, root):
    lib, symbol = "GSM9338143", "COL1A2"
    result = cells.activity("ATAC", {"library": lib, "gene": symbol})
    folder = root / "atac/samples" / lib
    with h5py.File(folder / "query.h5", "r") as h:
        gene_index = list(h["gene_id"].asstr()[:]).index(result["gene"])
        cluster_means = h["activity/cluster_mean_per10k"][gene_index]
        cluster_fractions = h["activity/cluster_fraction"][gene_index]
        for row in result["clusters"]:
            idx = row["cluster"]
            np.testing.assert_allclose(row["mean"], cluster_means[idx], rtol=1e-5, atol=1e-6)
            np.testing.assert_allclose(row["fraction"], cluster_fractions[idx], rtol=1e-5, atol=1e-6)
        assert sum(g["n"] for g in result["clusters"]) == len(h["cell_id"])
    assert len(result["points"]) == min(4000, result["total_cells"])
    with gzip.open(folder / "peaks.tsv.gz", "rt") as stream:
        coordinates = {int(r["peak_row"]): r for r in csv.DictReader(stream, delimiter="\t")}
    markers = cells.markers("ATAC", {"library": lib, "cluster": "1", "limit": "50"})
    with h5py.File(folder / "markers.h5", "r") as h:
        group = h["C1"]
        rows = np.flatnonzero(group["selected"][:])
        ranked = rows[np.argsort(-group["z"][:][rows], kind="stable")]
        assert markers["total"] == len(rows) and len(rows) > 0
        for i, api in zip(ranked, markers["rows"]):
            peak = int(h["peak_row"][i])
            assert api["peak_row"] == peak and api["BH"] == float(group["q"][i])
            assert (api["chrom"], api["start"], api["end"]) == (
                coordinates[peak]["chrom"],
                int(coordinates[peak]["start"]),
                int(coordinates[peak]["end"]),
            )
    ineligible = cells.markers("ATAC", {"library": "GSM9244046", "cluster": "0"})
    assert not ineligible["rows"] and ineligible["reason"] == "not_applicable"
    print(
        json.dumps(
            {
                "library": lib,
                "activity_cluster_means_and_fractions": len(result["clusters"]),
                "positive_cluster_markers": markers["total"],
                "single_cluster_checked": "GSM9244046",
            }
        )
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    args = parser.parse_args()
    compare_profiles(Profiles(args.archive), args.archive)
    compare_cells(Cells(args.archive), args.archive)
