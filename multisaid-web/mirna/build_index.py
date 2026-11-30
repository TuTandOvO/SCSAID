#!/usr/bin/env python3
"""Reconcile GSE36236 exact-canonical counts and build a private evidence index."""

import argparse
from collections import defaultdict
from contextlib import closing
import csv
import json
import math
from pathlib import Path
import re
import sqlite3
from tempfile import TemporaryDirectory

from review_api import APPLICATION_ID, CLUSTER, MODE, SCHEMA_VERSION, YIELD_REVIEW_PCT, sha256


STUDY = "GSE36236"
RELEASE = "GSE36236_exact_canonical_evidence_v1"
BRANCH = "exact_canonical_counts"
SCHEMA = """
CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE library (run TEXT PRIMARY KEY, metadata TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE feature (id TEXT PRIMARY KEY, label TEXT NOT NULL, detected INTEGER NOT NULL, total INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE alias (cluster TEXT NOT NULL REFERENCES feature(id), name TEXT NOT NULL, accession TEXT NOT NULL,
                    name_key TEXT NOT NULL, accession_key TEXT NOT NULL,
                    PRIMARY KEY (cluster,name,accession)) WITHOUT ROWID;
CREATE INDEX alias_name ON alias(name_key);
CREATE INDEX alias_accession ON alias(accession_key);
CREATE TABLE expression (cluster TEXT NOT NULL REFERENCES feature(id), run TEXT NOT NULL REFERENCES library(run),
                         count INTEGER NOT NULL CHECK (count>0), PRIMARY KEY (cluster,run)) WITHOUT ROWID;
"""


def rows(path):
    with path.open(newline="", encoding="utf-8") as handle:
        yield from csv.DictReader(handle, delimiter="\t")


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def pin(root, name):
    entries = [line.split()[0] for line in (root / "SHA256SUMS").read_text().splitlines()
               if line.split()[-1] == name]
    path = root / name
    if len(entries) != 1 or sha256(path) != entries[0]:
        raise ValueError(f"Artifact fails checksum verification: {name}")
    return entries[0]


def annotations(path):
    features = defaultdict(set)
    sequences = {}
    for row in rows(path):
        cluster, name, accession, sequence = [row[key] for key in ("cluster_id", "mature_id", "accession", "sequence")]
        if (not re.fullmatch(CLUSTER, cluster) or not re.fullmatch(r"hsa-[A-Za-z0-9-]+", name)
                or not re.fullmatch(r"MIMAT\d{7}", accession) or not re.fullmatch(r"[ACGT]+", sequence)
                or (name, accession) in features[cluster] or sequences.setdefault(cluster, sequence) != sequence):
            raise ValueError(f"Ambiguous mature feature annotation: {cluster}")
        features[cluster].add((name, accession))
    if len(set(sequences.values())) != len(features):
        raise ValueError("A mature sequence has more than one sequence cluster")
    return {feature: sorted(aliases) for feature, aliases in features.items()}


def release_libraries(stability, source_receipts, qc):
    gate_name = "analysis_eligibility.tsv"
    gate_digest = pin(qc, gate_name)
    gates = {}
    for row in rows(qc / gate_name):
        if (row["assay"], row["species"], row["study"], row["use"]) == ("mirna", "human", STUDY, "exploratory_visualization"):
            if row["sample"] in gates or (row["status"], row["eligible"]) != ("HOLD", "0"):
                raise ValueError("Expected distinct private-review-only harmonized decisions")
            gates[row["sample"]] = row
    excluded, staged, vectors, receipts = [], {}, {}, {}
    seen_runs = set()
    seen_samples = set()
    for row in rows(stability):
        run, gsm = row["run"], row["gsm"]
        if (not re.fullmatch(r"SRR\d+", run) or not re.fullmatch(r"GSM\d+", gsm)
                or run not in gates or run in seen_runs or gsm in seen_samples):
            raise ValueError("Unexpected library or specimen identity")
        seen_runs.add(run)
        seen_samples.add(gsm)
        path = source_receipts / f"{run}.json"
        digest = sha256(path)
        receipt = read_json(path)
        if (digest != row["sensitivity_receipt_sha256"] or (receipt["run"], receipt["gsm"]) != (run, gsm)
                or receipt["screened_length_range"] != [18, 30]):
            raise ValueError(f"Exact-canonical source receipt differs: {run}")
        receipts[run] = digest
        counts = receipt[BRANCH]
        canonical = int(row["canonical_assigned_reads"])
        detected = int(row["detected_clusters"])
        if (canonical < 1 or detected < 1 or any(type(count) is not int or count < 1 for count in counts.values())
                or (sum(counts.values()), len(counts)) != (canonical, detected)):
            raise ValueError(f"Per-library canonical count totals differ: {run}")
        if row["technical_qc"] == "EXCLUDE":
            excluded.append({"run": run, "reason": row["technical_exclusion_reasons"]})
            continue
        if row["technical_qc"] != "STAGED" or row["technical_exclusion_reasons"]:
            raise ValueError(f"Unexpected staged library decision: {run}")
        broad_yield = float(row["bowtie2_mature_assignment_pct_15_35nt"])
        canonical_yield = float(row["canonical_assignment_pct_18_30nt"])
        stability = float(row["median_top20_shared"])
        if not all(math.isfinite(value) and 0 <= value <= limit
                   for value, limit in ((broad_yield, 100), (canonical_yield, 100), (stability, 20))):
            raise ValueError(f"Invalid QC metric for {run}")
        staged[run] = {"run": run, "geo_sample": gsm, "sample": row["author_sample_code"],
                       "specimen": row["author_diagnosis"], "preservation": row["preservation"],
                       "matched_group": row["matched_specimen_group"], "canonical_reads": canonical,
                       "detected_features": detected, "broad_mature_yield_pct": broad_yield,
                       "canonical_yield_pct": canonical_yield, "median_shared_top20": stability,
                       "mature_yield_review": "below_threshold" if broad_yield < YIELD_REVIEW_PCT else "clears_threshold",
                       "public_visualization": gates[run]["status"]}
        vectors[run] = counts
    if seen_runs != gates.keys():
        raise ValueError("Mature miRNA evidence does not account for every harmonized decision")
    return staged, excluded, vectors, receipts, gate_digest


def write_vectors(db, path, libs, features, source_vectors):
    matrix = rows(path)
    ids = set()
    for row in matrix:
        cluster = row.pop("cluster_id")
        if cluster not in features or cluster in ids or row.keys() != libs.keys():
            raise ValueError("Exact-canonical matrix has divergent feature or run axes")
        ids.add(cluster)
        column = {run: int(value) for run, value in row.items()}
        if any(count != source_vectors[run].get(cluster, 0) for run, count in column.items()):
            raise ValueError(f"Counts differ from per-run evidence for {cluster}")
        positive = {run: count for run, count in column.items() if count}
        aliases = features[cluster]
        db.execute("INSERT INTO feature VALUES (?,?,?,?)", (cluster, aliases[0][0], len(positive), sum(positive.values())))
        db.executemany("INSERT INTO alias VALUES (?,?,?,?,?)",
                       ((cluster, name, accession, name.lower(), accession.lower()) for name, accession in aliases))
        db.executemany("INSERT INTO expression VALUES (?,?,?)",
                       ((cluster, run, count) for run, count in positive.items()))
    if ids != features.keys() or any(counts.keys() - ids for counts in source_vectors.values()):
        raise ValueError("Some frozen mature counts did not reconcile")


def build(release, qc, sources, destination, expected_report):
    if destination.exists() or destination.is_symlink():
        raise FileExistsError(destination)
    paths = ("validation_report.json", "readback_stability.tsv", "run_raw_counts.tsv", "mature_cluster_annotation.tsv")
    digests = {name: pin(release, name) for name in paths}
    report = read_json(release / paths[0])
    if (release.name != RELEASE or (release / "EVIDENCE_COMPLETE").read_text().strip() != RELEASE
            or digests[paths[0]] != expected_report or (report["study"], report["status"], report["admission"]) !=
            (STUDY, "EVIDENCE_COMPLETE", "scientific_review_pending")):
        raise ValueError("Expected the pinned exact-canonical evidence-only candidate")
    features = annotations(release / paths[3])
    libs, excluded, vectors, receipts, gate_sha = release_libraries(release / paths[1], sources, qc)
    if (len(features) != report["features"] or len(libs) != report["runs_staged"] or excluded != report["excluded"]
            or sum(row["canonical_reads"] for row in libs.values()) != report["staged_assigned_reads"]):
        raise ValueError("Evidence-only release axes or counts differ")
    meta = {"mode": MODE, "study": STUDY, "species": "human", "evidence_release": RELEASE,
            "harmonized_release": qc.name, "quantification": report["count_policy"],
            "normalization": "cpm_of_exact_canonical_reads"}
    with TemporaryDirectory(dir=destination.parent, prefix=f".{destination.name}.") as parent:
        stage = Path(parent) / "review"
        stage.mkdir()
        index_path = stage / "mirna-review.sqlite3"
        with closing(sqlite3.connect(index_path)) as db, db:
            db.execute(f"PRAGMA application_id={APPLICATION_ID}")
            db.execute(f"PRAGMA user_version={SCHEMA_VERSION}")
            db.execute("PRAGMA foreign_keys=ON")
            db.executescript(SCHEMA)
            db.executemany("INSERT INTO metadata VALUES (?,?)", meta.items())
            db.executemany("INSERT INTO library VALUES (?,?)",
                           ((run, json.dumps(row, allow_nan=False)) for run, row in sorted(libs.items())))
            write_vectors(db, release / paths[2], libs, features, vectors)
            found = {run: (count, n) for run, count, n in db.execute(
                "SELECT run,sum(count),count(*) FROM expression GROUP BY run")}
            expected = {run: (row["canonical_reads"], row["detected_features"]) for run, row in libs.items()}
            if found != expected or db.execute("PRAGMA integrity_check").fetchall() != [("ok",)] or db.execute("PRAGMA foreign_key_check").fetchone():
                raise ValueError("Mature miRNA serving index failed integrity or library checks")
            detected = db.execute("SELECT count(*) FROM feature WHERE detected>0").fetchone()[0]
        output = {**meta, "staged_libraries": len(libs), "features": len(features), "detected_features": detected,
                  "canonical_reads": report["staged_assigned_reads"], "excluded": excluded,
                  "library_receipts_sha256": receipts, "evidence_sha256": digests, "harmonized_table_sha256": gate_sha,
                  "index_bytes": index_path.stat().st_size, "index_sha256": sha256(index_path)}
        (stage / "receipt.json").write_text(json.dumps(output, indent=2) + "\n")
        stage.rename(destination)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("release", "harmonized", "run_receipts", "output"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--expected-report-sha256", required=True)
    args = parser.parse_args()
    build(args.release.resolve(strict=True), args.harmonized.resolve(strict=True),
          args.run_receipts.resolve(strict=True), args.output, args.expected_report_sha256)
