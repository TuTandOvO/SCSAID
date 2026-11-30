#!/usr/bin/env python3
"""Create the private reviewer index from a frozen ATAC candidate and count readback."""

import argparse
import csv
import gzip
import hashlib
from itertools import zip_longest
import json
import os
from pathlib import Path
import re
import sqlite3
import struct
from tempfile import TemporaryDirectory


APPLICATION_ID = 0x4D534154
SCHEMA_VERSION = 1
SCHEMA = f"""
PRAGMA application_id = {APPLICATION_ID};
PRAGMA user_version = {SCHEMA_VERSION};
PRAGMA foreign_keys = ON;
CREATE TABLE metadata(key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE chromosome(name TEXT PRIMARY KEY, size INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE library(ordinal INTEGER PRIMARY KEY, accession TEXT NOT NULL UNIQUE, study TEXT NOT NULL,
  cells INTEGER NOT NULL, ccre_insertions INTEGER NOT NULL, gross_calls INTEGER, fine_calls INTEGER);
CREATE TABLE feature(chrom TEXT NOT NULL REFERENCES chromosome, start0 INTEGER NOT NULL, end0 INTEGER NOT NULL,
  accession TEXT NOT NULL, classes TEXT NOT NULL, counts BLOB NOT NULL, PRIMARY KEY(chrom,start0)) WITHOUT ROWID;
"""


def checksum(path):
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(4 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def candidate_evidence(manifest):
    data = json.loads(manifest.read_text())
    if data.get("schema_version") != "1" or data.get("permitted_public_uses") != []:
        raise ValueError("Expected a versioned evidence-only candidate")
    reports = {}
    for name in ("common_reference", "expanded_atac_counts", "expanded_atac_readback", "atac_native_annotation"):
        pointer = data["artifacts"][name]
        path = (manifest.parent / pointer["path"]).resolve(strict=True)
        if path.parent != manifest.parent.resolve() or checksum(path) != pointer["sha256"]:
            raise ValueError(f"Candidate artifact differs from its manifest: {name}")
        reports[name] = json.loads(path.read_text())
    return data, reports


def dimensions(data, counts, readback, annotations):
    if (data["artifacts"]["expanded_atac_counts"]["sha256"] != readback["validation_report_sha256"]
            or annotations["ccre_aggregate_report_sha256"] != readback["validation_report_sha256"]
            or readback["pseudobulk_sha256"] != counts["pseudobulk_sha256"]
            or readback["ordered_features_sha256"] != counts["ordered_features_sha256"]
            or readback["features"] != counts["features"]):
        raise ValueError("ATAC reports disagree on the count aggregate")
    science = {row["sample"]: row for row in data["libraries"] if row["assay"] == "atac" and row["species"] == "human"}
    label_rows = {row["sample"]: row for row in annotations["libraries"]}
    expected = {row["sample"] for row in counts["libraries"]}
    if expected != science.keys() or len(science) != len(counts["libraries"]) or not label_rows.keys() <= expected:
        raise ValueError("ATAC library accessions differ across the candidate")
    result = []
    for ordinal, item in enumerate(counts["libraries"]):
        sample = item["sample"]
        frozen = science[sample]
        candidate = frozen["candidate"]
        labels = label_rows.get(sample)
        cell_count = item["cells"]
        anchor = item["matrix_sha256"]
        if (frozen["study"] != item["study"] or candidate["candidate_cells"] != cell_count
                or candidate["common_feature_matrix_sha256"] != anchor
                or int(readback["insertions_by_library"][sample]) != item["assigned_ccre_insertions"]):
            raise ValueError(f"Candidate dimensions disagree for {sample}")
        gross, fine = None, None
        if labels:
            gross, fine = candidate["gross_calls"], candidate["fine_calls"]
            if (labels["rows"] != cell_count or labels["atac_matrix_sha256"] != anchor
                    or candidate["native_label_sha256"] != labels["output_sha256"]
                    or gross != labels["gross_review"].get("candidate", 0)
                    or fine != labels["fine_review"].get("candidate", 0)
                    or not 0 <= fine <= gross <= cell_count):
                raise ValueError(f"Candidate annotation dimensions disagree for {sample}")
        elif {"gross_calls", "fine_calls"} & candidate.keys():
            raise ValueError(f"Candidate has calls without an annotation receipt for {sample}")
        result.append((ordinal, sample, item["study"], cell_count, item["assigned_ccre_insertions"], gross, fine))
    return result


def coordinates(path, digest):
    if checksum(path) != digest:
        raise ValueError("Primary chromosome sizes differ from the common reference")
    sizes = {}
    for line in path.read_text().splitlines():
        chrom, length = line.split("\t")
        if not re.fullmatch(r"chr(?:[1-9]|1\d|2[0-2]|X|Y)", chrom) or chrom in sizes or not 0 < int(length) < 2 ** 31:
            raise ValueError(f"Invalid primary chromosome size: {chrom}")
        sizes[chrom] = int(length)
    return sizes


def feature_rows(reference_table, matrix, samples, sizes, totals, stats):
    pack_counts = struct.Struct(f"<{len(samples)}I").pack
    axis = hashlib.sha256()
    last_chrom, last_end = "", 0
    with reference_table.open(newline="") as ref, gzip.open(matrix, "rt", newline="") as compressed:
        counts = csv.reader(compressed, delimiter="\t")
        if next(counts) != ["ccre_accession", *samples]:
            raise ValueError("Count matrix order differs from the candidate library order")
        for feature, values in zip_longest(csv.DictReader(ref, delimiter="\t"), counts):
            if (feature is None or values is None or len(values) != len(samples) + 1
                    or values[0] != feature["ccre_accession"] or not re.fullmatch(r"EH38E\d+", values[0])):
                raise ValueError("Count row disagrees with the common feature reference")
            chrom, start, end = feature["chrom"], int(feature["start0"]), int(feature["end0"])
            if (not 0 <= start < end <= sizes.get(chrom, 0) or chrom < last_chrom
                    or (chrom == last_chrom and start < last_end)):
                raise ValueError(f"Invalid or overlapping shared coordinates: {values[0]}")
            last_chrom, last_end = chrom, end
            coordinate = f"{chrom}:{start}-{end}".encode("ascii")
            axis.update(len(coordinate).to_bytes(8, "big"))
            axis.update(coordinate)
            hits = tuple(map(int, values[1:]))
            for i, value in enumerate(hits):
                totals[i] += value
            stats["features"] += 1
            stats["max_feature_width"] = max(stats["max_feature_width"], end - start)
            yield chrom, start, end, values[0], feature["classes"], pack_counts(*hits)
    stats["ordered_features_sha256"] = axis.hexdigest()


def build(manifest, matrix, reference_dir, output):
    data, pinned = candidate_evidence(manifest)
    reference = pinned["common_reference"]
    genome = str(reference["assembly"])
    count_report = pinned["expanded_atac_counts"]
    if genome != "GRCh38" or checksum(matrix) != count_report["pseudobulk_sha256"]:
        raise ValueError("Only the pinned GRCh38 candidate counts can build this reviewer index")
    reference_file = reference_dir / "element_metadata.tsv"
    if checksum(reference_file) != reference["outputs_sha256"][reference_file.name]:
        raise ValueError("The feature table differs from the frozen common reference")
    name = "primary.chrom.sizes"
    sizes = coordinates(reference_dir / name, reference["outputs_sha256"][name])
    libraries = dimensions(data, count_report, pinned["expanded_atac_readback"], pinned["atac_native_annotation"])
    stats = {"max_feature_width": 0, "features": 0}
    totals = [0] * len(libraries)
    metadata = {"mode": "evidence_only", "species": "human", "assembly": genome, "registry": reference["registry"],
                "candidate": data["snapshot"], "qc_snapshot": data["official_admission_snapshot"],
                "candidate_sha256": checksum(manifest), "pseudobulk_sha256": count_report["pseudobulk_sha256"]}
    if output.exists() or output.is_symlink():
        raise FileExistsError(output)
    with TemporaryDirectory(prefix=f".{output.name}.", dir=output.parent) as temp:
        path = Path(temp) / "index.sqlite3"
        connection = sqlite3.connect(path)
        try:
            connection.executescript(SCHEMA)
            with connection:
                connection.executemany("INSERT INTO chromosome VALUES (?, ?)", sorted(sizes.items()))
                connection.executemany("INSERT INTO library VALUES (?, ?, ?, ?, ?, ?, ?)", libraries)
                connection.executemany("INSERT INTO feature VALUES (?, ?, ?, ?, ?, ?)",
                                       feature_rows(reference_file, matrix, [row[1] for row in libraries], sizes, totals, stats))
                if (stats["features"] != reference["retained_elements"] or stats["features"] != count_report["features"]
                        or stats["ordered_features_sha256"] != count_report["ordered_features_sha256"]
                        or totals != [row[4] for row in libraries]):
                    raise ValueError("Index feature coordinates or insertion counts failed readback")
                connection.executemany("INSERT INTO metadata VALUES (?, ?)", ((key, str(value)) for key, value in {**metadata, **stats}.items()))
                if connection.execute("PRAGMA integrity_check").fetchall() != [("ok",)] or connection.execute("PRAGMA foreign_key_check").fetchone():
                    raise ValueError("ATAC index failed SQLite integrity checks")
        finally:
            connection.close()
        os.link(path, output)
    return {**metadata, **stats, "libraries": len(libraries), "cells": sum(row[3] for row in libraries),
            "size_bytes": output.stat().st_size, "index_sha256": checksum(output)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("manifest", "matrix", "reference_dir", "output"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    print(json.dumps(build(args.manifest, args.matrix, args.reference_dir, args.output), indent=2))
