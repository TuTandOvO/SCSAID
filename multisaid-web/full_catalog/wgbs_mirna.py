#!/usr/bin/env python3
"""Build private dataset tools from the frozen WGBS and mature-miRNA releases."""

import argparse
from collections import defaultdict
from contextlib import closing
import csv
from itertools import zip_longest
import json
import math
from pathlib import Path
import re
import sqlite3
from tempfile import TemporaryDirectory

from wgbs_scan import ASSEMBLIES, digest, library_rows, pinned, rows


QC = "cjh/harmonized_qc_20261123/release_v1_1/analysis_eligibility.tsv"
QC_PIN = "0dfddc4b4e9d2204ff95ee5c93d692d1ea09fb7ec94ec7e86e289b596a8bd299"
MIRNA = "lzm/miRNA/core_release_20261111/release/mirna_processed_v1"
MIRNA_PIN = "b5056d921572ab96efe3f3e897068f09aaf40c3bf6a030e39f1029ac1dfcd9dd"
WGBS_REVIEWED = {"GSM7295278", "GSM7295279", "GSM7295284"}
WGBS_REFERENCES = {
    "hg38": "8502b755744bd2d708d866bf3e68a58c7bd9369c737e922ba32d7fea4aedaf51",
    "mm10": "ec4c80a52d1aa6a4e1fede337d8df7cfe3719ae80232e444586b70980ceb2fee",
}
BIN_WIDTH = 10000
MIN_DEPTH = 5

SCHEMA = """
CREATE TABLE feature (
    dataset TEXT NOT NULL, tool TEXT NOT NULL, name TEXT NOT NULL COLLATE NOCASE,
    label TEXT NOT NULL, values_json TEXT NOT NULL,
    PRIMARY KEY (dataset, tool, name, label, values_json)
) WITHOUT ROWID;
CREATE TABLE region (
    dataset TEXT NOT NULL, tool TEXT NOT NULL, chrom TEXT NOT NULL,
    start INTEGER NOT NULL, end INTEGER NOT NULL, values_json TEXT NOT NULL,
    PRIMARY KEY (dataset, tool, chrom, start)
) WITHOUT ROWID;
"""


def json_text(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


def load_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path, value):
    path.write_text(json_text(value) + "\n", encoding="utf-8")


def decision_table(root, assay):
    decisions = {}
    for row in rows(pinned(root / QC, QC_PIN)):
        if row["assay"] != assay or row["use"] != "exploratory_visualization":
            continue
        key = row["species"], row["study"], row["sample"]
        if key in decisions or row["eligible"] != "0" or row["status"] not in {"HOLD", "FAIL"}:
            raise ValueError(f"Unexpected public admission status for {key}")
        decisions[key] = row["status"]
    return decisions


def record(sample, study, species, reference, platform, metrics, tools):
    return {"id": sample, "sample": sample, "label": sample, "study": study,
            "species": species, "reference": reference, "platform": platform,
            "metrics": metrics, "tools": tools}


def native_sizes(path):
    sizes = {}
    with path.open(encoding="utf-8") as handle:
        for line in handle:
            chrom, size, *_ = line.split()
            if chrom in sizes or int(size) <= 0:
                raise ValueError(f"Invalid reference contig: {chrom}")
            sizes[chrom] = int(size)
    if not sizes:
        raise ValueError(f"Missing reference lengths: {path}")
    return sizes


def wgbs_regions(db, sample, tiles, sizes):
    batch = []
    example = None
    totals = {"covered": 0, "supported": 0, "methylated": 0, "unmethylated": 0}
    with tiles.open(encoding="utf-8", newline="") as handle:
        for chrom, *fields in csv.reader(handle, delimiter="\t"):
            start, last, covered, methylated, unmethylated, supported, m, u = map(int, fields)
            length = sizes.get(chrom, 0)
            end = min(start + BIN_WIDTH, length)
            if not (0 <= start < last <= end and start % BIN_WIDTH == 0
                    and 0 <= supported <= covered <= last - start
                    and 0 <= m <= methylated and 0 <= u <= unmethylated and m + u >= MIN_DEPTH * supported):
                raise ValueError(f"Invalid {sample} coverage bin at {chrom}:{start}")
            totals["covered"] += covered
            totals["supported"] += supported
            totals["methylated"] += methylated
            totals["unmethylated"] += unmethylated
            if not supported:
                continue
            values = [chrom, start, end, supported, m, u,
                      round(100 * m / (m + u), 3), round((m + u) / supported, 3)]
            batch.append((sample, "cpg_methylation", chrom, start, end, json_text(values)))
            if example is None and chrom in {"chr1", "1"} and start >= 1000000:
                example = {"chrom": chrom, "start": start, "end": min(length, start + 100000)}
            if len(batch) == 4096:
                db.executemany("INSERT INTO region VALUES (?,?,?,?,?,?)", batch)
                batch.clear()
    db.executemany("INSERT INTO region VALUES (?,?,?,?,?,?)", batch)
    return totals, example


def build_wgbs(root, db, shards, references):
    decisions = decision_table(root, "wgbs")
    sizes = {assembly: native_sizes(pinned(path, WGBS_REFERENCES[assembly])) for assembly, path in references.items()}
    metadata = []
    receipts = {}
    for row in library_rows(root):
        sample, species, native, study = (row[key] for key in ("gsm", "species", "assembly", "gse"))
        qc = load_json(Path(row["qc_receipt"]))
        if (qc["gsm"], qc["gse"], qc["assembly"], qc["status"]) != (sample, study, native, "PASS"):
            raise ValueError(f"Native WGBS QC receipt disagrees for {sample}")
        shard = shards / sample
        receipt = load_json(shard / "receipt.json")
        if (receipt["sample"], receipt["coverage_sha256"], receipt["bin_width"], receipt["minimum_depth"]) != (
            sample, row["coverage_sha256"], BIN_WIDTH, MIN_DEPTH
        ):
            raise ValueError(f"Unexpected WGBS shard for {sample}")
        source = pinned(shard / "tiles.tsv", receipt["tiles_sha256"])
        totals, example = wgbs_regions(db, sample, source, sizes[native])
        expected = {"covered": qc["cpg_sites"], "supported": qc["cpg_sites_cov5"],
                    "methylated": qc["methylated_calls"], "unmethylated": qc["unmethylated_calls"]}
        if totals != expected:
            raise ValueError(f"Coverage does not reconcile with native QC for {sample}: {totals} != {expected}")
        tool = {"id": "cpg_methylation", "title": "Methylation by region", "kind": "region",
                "description": "Archived Bismark CpG calls at 5× or greater, aggregated in 10 kb bins. "
                               "Coordinates are 0-based and end-exclusive. Only bins with qualifying sites appear.",
                "columns": ["Chromosome", "Bin start", "Bin end", "CpGs ≥5×", "Methylated calls",
                            "Unmethylated calls", "Methylation (%)", "Mean depth"], "max_span": 1000000}
        if example is not None:
            tool["example"] = example
        item = record(sample, study, species, ASSEMBLIES[species][native], "WGBS",
                      {"Archive QC": row["qc_decision"], "Public review": decisions[(species, study, sample)],
                       "Sequencing runs": row["runs"], "Mapping efficiency (%)": qc["mean_mapping_efficiency_pct"],
                       "CpGs covered": totals["covered"], "CpGs ≥5×": totals["supported"],
                       "Weighted CpG methylation (%)": qc["weighted_cpg_methylation_pct"],
                       "CHH-based conversion proxy (%)": qc["bisulfite_conversion_proxy_pct"]}, [tool])
        if sample in WGBS_REVIEWED:
            item["review_url"] = f"/review/wgbs/?dataset={sample}"
        metadata.append(item)
        receipts[sample] = {**receipt, "coverage_totals": totals}
        print(f"Indexed WGBS {sample}", flush=True)
    return metadata, {"coverage": receipts, "reference_sha256": {key: digest(path) for key, path in references.items()}}


def mature_aliases(path):
    aliases = defaultdict(set)
    for row in rows(path):
        cluster, mature, accession = (row[key] for key in ("cluster_id", "mature_id", "accession"))
        if not cluster or not mature or not re.fullmatch(r"MIMAT\d+", accession):
            raise ValueError(f"Invalid mature miRNA annotation: {row}")
        aliases[cluster].add((mature, accession))
    return {key: sorted(value) for key, value in aliases.items()}


def matrix(reader, key, path):
    header = next(reader)
    if not header or header[0] != key or len(set(header)) != len(header):
        raise ValueError(f"Invalid matrix header: {path}")
    return header[1:]


def numeric_count(value):
    count = int(value)
    if count < 0:
        raise ValueError("Negative miRNA count")
    return count


def sum_counts(path):
    with path.open(newline="", encoding="utf-8") as handle:
        reader = csv.reader(handle, delimiter="\t")
        samples = matrix(reader, "cluster_id", path)
        totals = [0] * len(samples)
        for _, *fields in reader:
            if len(fields) != len(samples):
                raise ValueError("Mature count matrix width differs from its header")
            for i, value in enumerate(fields):
                totals[i] += numeric_count(value)
    return dict(zip(samples, totals))


def feature_rows(db, species, root, libs, aliases, sample_totals):
    paths = [root / species / name for name in ("gsm_raw_counts.tsv", "run_raw_counts.tsv", "gsm_cpm.tsv")]
    detected = defaultdict(int)
    run_totals = defaultdict(int)
    examples = {}
    with paths[0].open(newline="", encoding="utf-8") as raw, paths[1].open(newline="", encoding="utf-8") as runs, \
            paths[2].open(newline="", encoding="utf-8") as normalized:
        readers = [csv.reader(handle, delimiter="\t") for handle in (raw, runs, normalized)]
        samples, runs, cpm_samples = [matrix(reader, "cluster_id", path) for reader, path in zip(readers, paths)]
        if set(samples) != libs.keys() or cpm_samples != samples:
            raise ValueError(f"Archived sample axes disagree for {species}")
        all_runs = {row["run"] for rows_for_sample in libs.values() for row in rows_for_sample}
        if set(runs) != all_runs:
            raise ValueError(f"Archived run axes disagree for {species}")
        run_order = {run: i for i, run in enumerate(runs)}
        groups = [tuple(run_order[row["run"]] for row in libs[sample]) for sample in samples]
        seen = set()
        for raw_row, run_row, cpm_row in zip_longest(*readers):
            if (raw_row is None or run_row is None or cpm_row is None or len(raw_row) != len(samples) + 1
                    or len(cpm_row) != len(raw_row) or len(run_row) != len(runs) + 1
                    or not raw_row[0] == run_row[0] == cpm_row[0]):
                raise ValueError("Mature-miRNA matrices differ by feature or shape")
            name = raw_row[0]
            if name not in aliases or name in seen:
                raise ValueError(f"Missing or repeated mature reference feature: {name}")
            seen.add(name)
            mature_alias = aliases[name]
            labels = ", ".join(dict.fromkeys(mature for mature, _ in mature_alias))
            accessions = ", ".join(dict.fromkeys(accession for _, accession in mature_alias))
            indexed = {entry.casefold(): entry for entry in (name, *(entry for pair in mature_alias for entry in pair))}
            counts = list(map(numeric_count, run_row[1:]))
            for run, count in zip(runs, counts):
                run_totals[run] += count
            batch = []
            for sample, raw_value, cpm_value, indices in zip(samples, raw_row[1:], cpm_row[1:], groups):
                count = numeric_count(raw_value)
                cpm = float(cpm_value)
                denominator = sample_totals[sample]
                expected = count * 1000000 / denominator if denominator else 0
                if sum(counts[i] for i in indices) != count or not math.isfinite(cpm) or abs(cpm - expected) > 0.00000051:
                    raise ValueError(f"Pooling or CPM differs for {sample} {name}")
                if not count:
                    continue
                detected[sample] += 1
                if sample not in examples or count > examples[sample][0]:
                    examples[sample] = count, mature_alias[0][0]
                values = json_text([labels, accessions, name, count, cpm])
                batch.extend((sample, "mature_expression", alias, name, values) for alias in indexed.values())
            db.executemany("INSERT INTO feature VALUES (?,?,?,?,?)", batch)
        if seen != aliases.keys():
            raise ValueError(f"Matrix features disagree with the mature reference for {species}")
    return detected, examples, run_totals


def build_mirna(root, db):
    decisions = decision_table(root, "mirna")
    source = root / MIRNA
    report = load_json(pinned(source / "validation_report.json", MIRNA_PIN))
    if report["release_name"] != source.name or report["total_runs"] != 859 or len(report["files"]) != 11:
        raise ValueError("Unexpected archived mature-miRNA release")
    for row in report["files"]:
        pinned(source / row["path"], row["sha256"], row["bytes"])
    run_qc = rows(source / "run_qc_decisions.tsv")
    metadata = []
    for species, inventory in report["species"].items():
        accepted = rows(source / species / "accepted_runs.tsv")
        if ([row for row in run_qc if row["species"] == species and row["decision"] == "PASS"] != accepted
                or len(accepted) != inventory["accepted_runs"]
                or len({row["run"] for row in accepted}) != len(accepted)):
            raise ValueError(f"Archived accepted-run inventory differs for {species}")
        libs = defaultdict(list)
        for row in accepted:
            libs[row["gsm"]].append(row)
        if len(libs) != inventory["accepted_gsms"]:
            raise ValueError(f"Archived sample inventory differs for {species}")
        directory = source / species
        aliases = mature_aliases(directory / "mature_cluster_annotation.tsv")
        if len(aliases) != inventory["features"]:
            raise ValueError(f"Archived mature reference inventory differs for {species}")
        totals = sum_counts(directory / "gsm_raw_counts.tsv")
        detected, examples, run_totals = feature_rows(db, species, source, libs, aliases, totals)
        for sample, runs in sorted(libs.items()):
            if not re.fullmatch(r"GSM\d+", sample) or len({row["gse"] for row in runs}) != 1:
                raise ValueError(f"Ambiguous mature-miRNA sample: {sample}")
            study = runs[0]["gse"]
            qc_rows = []
            for row in runs:
                run = row["run"]
                count = run_totals[run]
                eligible = int(row["analysis_reads_15_35nt"])
                mature_pct = float(row["mature_unique_mapping_percent"])
                if eligible < 1 or abs(mature_pct - 100 * count / eligible) > 0.000051:
                    raise ValueError(f"Native mature assignment disagrees for {run}")
                qc_rows.append([run, row["layout"], int(row["input_reads"]), eligible, count, mature_pct,
                                row["decision"], decisions[(species, study, run)]])
            tool = {"id": "mature_expression", "title": "Mature microRNA lookup", "kind": "feature",
                    "description": "Search detected clusters by mature name, MIMAT accession, or cluster ID. "
                                   "CPM uses all uniquely assigned mature reads in this archived sample.",
                    "columns": ["Mature names", "Accessions", "Cluster", "Reads", "CPM"]}
            if sample in examples:
                tool["example"] = {"q": examples[sample][1]}
            metrics = {"Sequencing runs": len(runs), "Mature-assigned reads": totals[sample],
                       "Detected mature clusters": detected[sample], "Reference clusters": len(aliases),
                       "Public review": ", ".join(sorted({row[-1] for row in qc_rows}))}
            qc_tool = {"id": "run_qc", "title": "Run quality control", "kind": "table",
                       "description": "Recorded run metrics and public visualization decisions.",
                       "columns": ["Run", "Layout", "Input reads", "15–35 nt reads", "Mature reads",
                                   "Mature assignment (%)", "Archive QC", "Public review"],
                       "rows": qc_rows}
            metadata.append(record(sample, study, species, "miRBase 23.1 mature clusters",
                                   "Small RNA sequencing", metrics, [tool, qc_tool]))
        print(f"Indexed mature miRNA for {len(libs)} {species} samples", flush=True)
    if len(metadata) != 741 or len({row["id"] for row in metadata}) != len(metadata):
        raise ValueError("Expected all 741 distinct archived mature-miRNA samples")
    return metadata, {"validation_report_sha256": MIRNA_PIN, "tables": report["files"]}


def build(output, assay, root, shards=None, references=None):
    if output.exists() or output.is_symlink():
        raise FileExistsError(output)
    with TemporaryDirectory(dir=output.parent, prefix=f".{output.name}.") as work:
        stage = Path(work) / "index"
        stage.mkdir()
        index = stage / "query.sqlite3"
        with closing(sqlite3.connect(index)) as db, db:
            db.executescript("PRAGMA journal_mode=DELETE; PRAGMA synchronous=OFF;" + SCHEMA)
            metadata, source = (build_wgbs(root, db, shards, references) if assay == "wgbs" else build_mirna(root, db))
            if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                raise ValueError(f"SQLite integrity check failed for {assay}")
            counts = {name: db.execute(f"SELECT count(*) FROM {name}").fetchone()[0] for name in ("region", "feature")}
        write_json(stage / "records.json", metadata)
        write_json(stage / "receipt.json", {"assay": assay, "datasets": len(metadata), "private_only": True,
                   "analysis_eligibility_sha256": QC_PIN, "records_sha256": digest(stage / "records.json"),
                   "query_sha256": digest(index), "query_bytes": index.stat().st_size, "query_rows": counts,
                   "sources": source})
        stage.rename(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("assay", choices=("wgbs", "mirna"))
    parser.add_argument("root", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--shards", type=Path)
    parser.add_argument("--hg38", type=Path)
    parser.add_argument("--mm10", type=Path)
    args = parser.parse_args()
    if args.assay == "wgbs" and not (args.shards and args.hg38 and args.mm10):
        parser.error("WGBS requires --shards, --hg38, and --mm10.")
    build(args.output, args.assay, args.root.resolve(strict=True), args.shards,
          {"hg38": args.hg38, "mm10": args.mm10})
