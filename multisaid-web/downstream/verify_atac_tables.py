"""Compare the full downloaded table representation with the underlying read-only ATAC indexes."""

import argparse
import csv
import gzip
import json
import math
import struct
from concurrent.futures import ProcessPoolExecutor
from contextlib import closing
from itertools import zip_longest
from pathlib import Path

from downstream.differential import Differential, open_db
from downstream.enrichment import connect
from downstream.paired_links import paired_links_catalog


def compare(path, columns, expected):
    count = 0
    with gzip.open(path, "rt", encoding="utf-8", newline="") as source:
        rows = csv.reader(source, delimiter="\t")
        if next(rows) != columns:
            raise ValueError("Header mismatch: " + str(path))
        for count, (row, archived) in enumerate(zip_longest(rows, expected), 1):
            if archived is None or row != [str(v) if v is not None else "" for v in archived]:
                raise ValueError(f"{path} row {count} differs from the release")
    return count


def enrichment_check(job):
    root, cache, filename, record = job
    columns = record["columns"]
    with closing(connect(cache, filename)) as db:
        query = "SELECT " + ",".join(columns) + " FROM " + record["kind"] + " WHERE id=? ORDER BY rowid"
        path = root / record["kind"] / (record["id"] + ".tsv.gz")
        count = compare(path, columns, db.execute(query, (record["id"],)))
        if count != record["rows"]:
            raise ValueError("Unexpected result count for " + record["id"])
        return count


def regional_check(job):
    root, archive, cache, rec = job
    source = Differential(archive, cache)
    folder = root / "differential" / rec["id"]
    mean_file = Path(str(source.side_base(rec)) + ".f64")
    with closing(open_db(source.db_path(rec))) as db, mean_file.open("rb") as means:
        cols = ["region", "chrom", "start", "end", "logFC", "p", "fdr", "ci_low", "ci_high", "mean_logCPM"]
        regions = db.execute(
            "SELECT region,chrom,start0,end0,logFC,p,FDR,lo,hi FROM regions ORDER BY rowid"
        )
        values = ((*r, struct.unpack("<d", means.read(8))[0]) for r in regions)
        count = compare(folder / "regions.tsv.gz", cols, values)
        if count != rec["tested"] or means.read(1):
            raise ValueError("Differential coverage mismatch: " + rec["id"])
        genes = compare(
            folder / "region-gene-links.tsv.gz",
            ["region", "gene_id", "symbol", "method"],
            db.execute("SELECT region,gene_id,symbol,method FROM genes ORDER BY rowid"),
        )
        design = source.samples(rec)
        columns = list(dict.fromkeys(k for row in design for k in row))
        compare(folder / "design.tsv.gz", columns, ([r.get(c) for c in columns] for r in design))
        heat = source.heatmap(rec)
        compare(
            folder / "heatmap.tsv.gz",
            ["region", *heat["samples"]],
            ([k, *v] for k, v in zip(heat["regions"], heat["values"], strict=True)),
        )
        return count, genes


def verify(archive, cache, run, workers):
    root = run / "package-files"
    inventory = {r["id"]: r for r in json.loads((run / "package-inventory.json").read_text())}
    models = Differential(archive, cache).catalog("ATAC")
    enrichment = []
    unavailable = []
    for file in ("annotation.sqlite", "enrichment.sqlite", "reactome.sqlite"):
        with closing(connect(cache, file)) as db:
            for row in db.execute("SELECT metadata FROM catalog WHERE module='ATAC'"):
                rec = json.loads(row[0])
                if rec["available"]:
                    enrichment.append((root, cache, file, rec))
                else:
                    unavailable.append(rec)
    with gzip.open(root / "catalog/enrichment-and-annotation.tsv.gz", "rt") as f:
        table = {r["id"]: r for r in csv.DictReader(f, delimiter="\t")}
    for rec in unavailable:
        if table[rec["id"]]["available"] != "False" or table[rec["id"]]["reason"] != rec["reason"]:
            raise ValueError("Incorrect unavailable result: " + rec["id"])
        if rec["kind"] + "/" + rec["id"] in inventory:
            raise ValueError("Packaged untestable data: " + rec["id"])
    with ProcessPoolExecutor(max_workers=workers) as pool:
        fits = list(pool.map(regional_check, ((root, archive, cache, r) for r in models)))
        enrich_counts = list(pool.map(enrichment_check, enrichment, chunksize=4))
    rel = json.loads((cache / "paired_links.json").read_text())
    meta = paired_links_catalog(cache)
    by_donor = {r["donor"]: r for r in rel["samples"]}
    pair_set = {(r["gene"], r["region"]) for r in rel["rows"]}
    expected = {(g, r, d) for g, r in pair_set for d in by_donor}
    with gzip.open(root / "paired/GSE312129/donor-values.tsv.gz", "rt") as f:
        for row in csv.DictReader(f, delimiter="\t"):
            g, r, d = row["gene"], row["region"], row["donor"]
            expected.remove((g, r, d))
            sample = by_donor[d]
            for value, lib, counts, normalized in [
                ("rna_umi", "rna_library", sample["rna_counts"][g], "rna_log_cpm"),
                ("atac_insertions", "atac_library", sample["atac_counts"][r], "atac_log_cpm"),
            ]:
                if (
                    int(row[value]) != counts
                    or int(row[lib]) != sample[lib]
                    or not math.isclose(
                        float(row[normalized]), math.log1p(counts * 1e6 / sample[lib]), abs_tol=1e-12
                    )
                ):
                    raise ValueError("Incorrect donor measurement: " + str((g, r, d)))
    if expected:
        raise ValueError("Missing paired donor measurements")
    return {
        "models": len(fits),
        "regions": sum(r[0] for r in fits),
        "region_gene_links": sum(r[1] for r in fits),
        "available": len(enrichment),
        "unavailable": len(unavailable),
        "enrichment_rows": sum(enrich_counts),
        "pairs": len(pair_set),
        "donors": len(by_donor),
        "donor_measurements": len(pair_set) * len(by_donor),
        "paired_gene_panel": meta["genes"],
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("archive", "cache", "run"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--workers", type=int, default=2, choices=range(1, 9))
    args = parser.parse_args()
    print(json.dumps(verify(args.archive, args.cache, args.run, args.workers), indent=2))
