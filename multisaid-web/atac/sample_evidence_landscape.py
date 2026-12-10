"""Measure per-chromosome counts and promoter-overlapping native ATAC peak counts."""

import argparse
import csv
import gzip
from pathlib import Path
from collections import defaultdict

import h5py
import numpy as np

from sample_evidence import (
    ASSEMBLIES,
    MANIFEST,
    PEAK,
    RELEASE,
    digest,
    native_axis,
    pinned_records,
    shape,
    write,
)

VERSIONS = {"GRCh38": "GENCODE v50", "GRCm38": "GENCODE vM25", "GRCm39": "GENCODE vM36"}
GENE_HASHES = {
    "GRCh38": "40613e42bbddf18d73fc31ce5d287a8a99737bf16173a3a28db960942e3265fa",
    "GRCm38": "be34f0e17335f46188d3d988dc277000a9f7f9767cd82126b9a5c90a78d86dd4",
    "GRCm39": "552ddfdbe5d6fc72495fe4aa4db0a1c596682f1ebd0c74272c3f6ae8cafb057b",
}


def native_coordinates(h):
    """Preserve native feature-order indices while parsing the axis once per sample."""
    coords = defaultdict(list)
    for i, name in enumerate(native_axis(h, "var")[:]):
        m = PEAK.fullmatch(name)
        if not m or int(m[2]) >= int(m[3]):
            raise ValueError(f"Invalid native peak {name!r}")
        coords[m[1]].append((i, int(m[2]), int(m[3])))
    return coords


def gene_windows(reference):
    by_chrom = defaultdict(list)
    seen = set()
    with gzip.open(reference, "rt") as f:
        for r in csv.DictReader(f, delimiter="\t"):
            tss, a, b = int(r["tss0"]), int(r["start"]), int(r["end"])
            plus = r["strand"] == "+"
            if r["strand"] not in ("+", "-") or tss != (a if plus else b - 1) or r["id"] in seen:
                raise ValueError(f"Invalid gene TSS or duplicate ID {r['id']}")
            seen.add(r["id"])
            # A single TSS base plus 2,000 upstream and 500 downstream bases, in BED coordinates.
            start = max(0, tss - (2000 if plus else 500))
            end = tss + (501 if plus else 2001)
            by_chrom[r["chrom"]].append(
                {
                    "id": r["id"],
                    "symbol": r["symbol"],
                    "chrom": r["chrom"],
                    "start": start,
                    "end": end,
                    "strand": r["strand"],
                }
            )
    return by_chrom


def counts_by_peak(h):
    matrix = h["X"]
    n_obs, n_var = shape(h)
    values = np.zeros(n_var, dtype=np.int64)
    for start in range(0, len(matrix["data"]), 1 << 20):
        cols = matrix["indices"][start : start + (1 << 20)]
        data = matrix["data"][start : start + (1 << 20)]
        if np.any(data < 0):
            raise ValueError("Negative count in native ATAC matrix")
        np.add.at(values, cols, data)
    return values


def prefixes(axis, weights, queries, side):
    order = np.argsort(axis, kind="stable")
    cumulative = np.empty(len(weights) + 1, dtype=np.int64)
    cumulative[0] = 0
    np.cumsum(weights[order], out=cumulative[1:])
    n = np.searchsorted(axis[order], queries, side=side)
    return n, cumulative[n]


def ranking(h, coords, windows):
    values = counts_by_peak(h)
    total = int(values.sum())
    tested = sum(map(len, windows.values()))
    hits = []
    for chrom, intervals in coords.items():
        genes = windows.get(chrom)
        if not genes:
            continue
        native, left, right = np.array(intervals, dtype=np.int64).T
        weights = values[native]
        a, start_sum = prefixes(left, weights, [g["end"] for g in genes], "left")
        b, end_sum = prefixes(right, weights, [g["start"] for g in genes], "right")
        n = a - b
        sums = start_sum - end_sum
        for idx in np.flatnonzero(n > 0):
            count = int(sums[idx])
            hits.append(
                {
                    **genes[idx],
                    "peakCount": int(n[idx]),
                    "count": count,
                    "cpm": 1_000_000 * count / total if total else None,
                }
            )
    hits.sort(key=lambda r: (-r["count"], r["id"]))
    return {"nativeTotal": total, "testedGenes": tested, "genesWithPeaks": len(hits), "rows": hits[:40]}


def generate(root, output, references):
    if output.exists():
        raise FileExistsError(output)
    rows = pinned_records(root)
    refs = {}
    gene_sets = {}
    checksums = {}
    for assembly, path in references.items():
        if digest(path) != GENE_HASHES[assembly]:
            raise ValueError(f"Unexpected native gene reference for {assembly}")
        gene_sets[assembly] = gene_windows(path)
        refs[assembly] = VERSIONS[assembly]
        checksums[assembly] = GENE_HASHES[assembly]
    result = {}
    for key, (r, path) in rows.items():
        assembly = ASSEMBLIES[r["assembly"].lower()]
        with h5py.File(path) as h:
            cells, peaks = shape(h)
            coords = native_coordinates(h)
            counts = {chrom: len(intervals) for chrom, intervals in coords.items()}
            if sum(counts.values()) != peaks:
                raise ValueError(f"Chromosome counts disagree in {key}")
            if references:
                result[key] = {"assembly": assembly, **ranking(h, coords, gene_sets[assembly])}
            else:
                result[key] = {"cells": cells, "peaks": peaks, "counts": counts}
    data = {"release": RELEASE, "manifestSha256": MANIFEST, "samples": result}
    if references:
        data.update(
            references=refs,
            referenceSha256=checksums,
            method="One canonical gene-level TSS per GENCODE gene. Sum all native stored counts for every peak overlapping its strand-aware window (TSS base, 2,000 bp upstream and 500 bp downstream). A peak can contribute to multiple genes. CPM denominator is the sum over all native peak counts in the library.",
        )
    write(output, data)
    print(
        f"Materialized {len(result)} sample {'promoter rankings' if references else 'chromosome distributions'}."
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("root", type=Path)
    cli.add_argument("output", type=Path)
    cli.add_argument("--gene-dir", type=Path, action="append", default=[])
    args = cli.parse_args()
    references = {
        p.name.split("-")[0]: p
        for root in args.gene_dir
        for p in root.glob("*-genes.tsv.gz")
        if p.name.split("-")[0] in VERSIONS
    }
    if args.gene_dir and set(references) != set(VERSIONS):
        cli.error("Supply the frozen reference for all three ATAC assemblies.")
    generate(args.root, args.output, references)
