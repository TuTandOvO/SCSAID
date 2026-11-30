"""Independently compare published ATAC chromosome totals and promoter rankings with native data."""

import argparse
from collections import Counter
import csv
import gzip
import json
from pathlib import Path

import h5py
import numpy as np

try:
    import hdf5plugin
except ImportError:
    pass


def verify(root, asset_root):
    directory = asset_root / "atac-evidence"
    promoters = json.loads((directory / "promoters.json").read_text())
    chromosomes = json.loads((directory / "chromosomes.json").read_text())["samples"]
    catalog = json.loads((directory / "catalog.json").read_text())["samples"]
    references = {}
    for assembly in promoters["references"]:
        gene_dir = directory if assembly == "GRCm39" else asset_root / "chip-evidence"
        with gzip.open(gene_dir / (assembly + "-genes.tsv.gz"), "rt") as f:
            references[assembly] = {row["id"]: row for row in csv.DictReader(f, delimiter="\t")}
    assert set(catalog) == set(promoters["samples"]) == set(chromosomes)
    tested = 0
    for key, entry in catalog.items():
        path = root / "data" / entry["species"] / entry["study"] / entry["sample"] / "analysis_ready.h5ad"
        genes = promoters["samples"][key]
        reference = references[entry["assembly"]]
        with h5py.File(path) as h:
            var = h["var"]
            names = var[var.attrs["_index"]].asstr()[:]
            ids, left, right = [], [], []
            for name in names:
                chrom, pos = name.split(":")
                a, b = pos.split("-")
                ids.append(chrom)
                left.append(int(a))
                right.append(int(b))
            assert chromosomes[key]["counts"] == Counter(ids)
            by_chrom = {}
            for chrom in set(row["chrom"] for row in genes["rows"]):
                indices = np.fromiter((i for i, c in enumerate(ids) if c == chrom), dtype=np.int64)
                by_chrom[chrom] = (
                    indices,
                    np.asarray(left, dtype=np.int64)[indices],
                    np.asarray(right, dtype=np.int64)[indices],
                )
            totals = np.zeros(len(names), dtype=np.int64)
            x = h["X"]
            for off in range(0, len(x["data"]), 1 << 20):
                ix = x["indices"][off : off + (1 << 20)]
                val = x["data"][off : off + (1 << 20)]
                assert int(np.sum(val, dtype=np.int64)) < 2**53
                totals += np.bincount(ix, weights=val, minlength=len(names)).astype(np.int64)
            assert int(totals.sum()) == genes["nativeTotal"]
            assert len(reference) == genes["testedGenes"]
            for result in genes["rows"]:
                marker = reference[result["id"]]
                tss = int(marker["tss0"])
                lo, hi = (tss - 2000, tss + 501) if marker["strand"] == "+" else (tss - 500, tss + 2001)
                assert (result["start"], result["end"]) == (max(0, lo), hi)
                assert (result["symbol"], result["chrom"], result["strand"]) == (
                    marker["symbol"],
                    marker["chrom"],
                    marker["strand"],
                )
                index, a, b = by_chrom[result["chrom"]]
                hits = index[(b > result["start"]) & (a < result["end"])]
                n = int(totals[hits].sum())
                assert result["count"] == n and result["peakCount"] == len(hits), (key, result["id"])
                assert np.isclose(result["cpm"], 1e6 * n / genes["nativeTotal"])
                tested += 1
            ranks = [(-r["count"], r["id"]) for r in genes["rows"]]
            assert ranks == sorted(ranks)
    print(
        f"{len(catalog)} native chromosome distributions and library denominators checked; "
        f"{tested} ranked promoter windows matched by independent interval filtering and count summation."
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("root", type=Path)
    cli.add_argument("assets", type=Path)
    args = cli.parse_args()
    verify(args.root, args.assets)
