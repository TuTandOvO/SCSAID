#!/usr/bin/env python3
"""Build a private index over the verified native peak files on the website host."""

import argparse
from collections import Counter
import csv
import gzip
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from review_api import ASSEMBLIES, ASSAYS, EXPERIMENT_ID, MAX_WINDOW, MODE, PEAK_TYPES, checksum, parse_peak


AUDIT_SUMMARY_SHA = "d5da220b165bf52b39d06818c9f38cb58fa7726fe9045baca4e0cba99062339b"
AUDIT_ROWS_SHA = "b93ce44f1a523c8cc9df58deeed4a995bdb723e594ba05ea13306632d2274732"
REFERENCES = {"GRCh38": "hg38/hg38.chrom.sizes", "GRCm38": "mm10/mm10.chrom.sizes"}
PEAK_DIR = Path("data/peaks/final")


def verify(path, expected):
    if checksum(path) != expected:
        raise ValueError(f"Checksum mismatch: {path.name}")
    return path


def indexed(rows, field):
    result = {}
    for row in rows:
        key = row[field]
        if not key or key in result:
            raise ValueError(f"Missing or duplicate {field}: {key}")
        result[key] = row
    return result


def read_tsv(path, key):
    opener = gzip.open if path.suffix == ".gz" else open
    with opener(path, "rt", encoding="utf-8", newline="") as handle:
        return indexed(csv.DictReader(handle, delimiter="\t"), key)


def chromosome_sizes(evidence, summary):
    result = {}
    for assembly, filename in REFERENCES.items():
        ref = summary["references"][assembly]
        path = verify(evidence / filename, ref["chrom_sizes_sha256"])
        rows = [line.split("\t") for line in path.read_text(encoding="utf-8").splitlines()]
        sizes = {chrom: int(size) for chrom, size in rows}
        if len(rows) != len(sizes) or len(sizes) != ref["contigs"] or min(sizes.values()) <= 0:
            raise ValueError(f"Invalid reference sizes for {assembly}")
        result[assembly] = sizes
    return result


def checked_asset(root, catalog, filename, audit_sha, exp):
    relative = PEAK_DIR / filename
    path = root / relative
    record = catalog[relative.as_posix()]
    if (not path.resolve(strict=True).is_relative_to(root / PEAK_DIR)
            or record["experiment"] != exp["experiment_id"] or record["assembly"] != exp["assembly"]
            or record["stored_sha256"] != audit_sha or int(record["stored_size"]) != path.stat().st_size):
        raise ValueError(f"Archived file identity differs: {filename}")
    return verify(path, audit_sha)


def build_row(root, catalog, exp, audit, sizes):
    name, assembly, peak_type = (exp[key] for key in ("experiment_id", "assembly", "peak_type"))
    if (not EXPERIMENT_ID.fullmatch(name) or peak_type not in PEAK_TYPES or assembly not in sizes
            or ASSEMBLIES[assembly] != exp["species"] or exp["assay"] not in ASSAYS
            or audit["status"] != "PASS_FILE_VALIDATION" or audit["study"] != exp["gse"]
            or any(audit[key] != exp[key] for key in ("species", "assembly", "assay", "target", "target_class", "peak_type"))
            or audit["replicates"] != exp["gsms"].split(",") or len(audit["replicates"]) != int(exp["replicate_count"])
            or set(audit["contigs"]) - sizes[assembly].keys() or sum(audit["contigs"].values()) != audit["peaks"]):
        raise ValueError(f"Experiment identity differs from the processing audit: {name}")
    filename = f"{name}.{peak_type}.gz"
    typed = checked_asset(root, catalog, filename, audit["assets_sha256"]["typed"], exp)
    index = checked_asset(root, catalog, filename + ".tbi", audit["assets_sha256"]["typed_index"], exp)
    with gzip.open(typed, "rt", encoding="utf-8") as handle:
        line = next(handle)
    chrom = line.split("\t", 1)[0]
    size = sizes[assembly][chrom]
    first = parse_peak(line, chrom, 0, size, size, peak_type)
    if chrom not in audit["contigs"]:
        raise ValueError(f"Example locus absent from audited contigs: {name}")
    start = max(0, first["start0"] - 1000)
    end = min(size, start + MAX_WINDOW, first["end0"] + 1000)
    return {"id": name, "study": exp["gse"], "species": exp["species"], "assembly": assembly,
            "assay": exp["assay"], "target": exp["target"], "target_class": exp["target_class"],
            "peak_type": peak_type, "contigs": list(audit["contigs"]), "peaks": audit["peaks"],
            "replicates": audit["replicates"], "method": audit["method"], "fallback": audit["fallback"],
            "control_policy": audit["control_policy"], "example": {"chrom": chrom, "start0": start, "end0": end},
            "source": filename, "peak_bytes": typed.stat().st_size, "index_bytes": index.stat().st_size}


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


def build(root, evidence, output):
    root = root.resolve(strict=True)
    if output.exists() or output.is_symlink():
        raise FileExistsError(output)
    summary_path = verify(evidence / "summary.json", AUDIT_SUMMARY_SHA)
    summary = json.loads(summary_path.read_text(encoding="utf-8"))
    with verify(evidence / "experiments.jsonl", AUDIT_ROWS_SHA).open(encoding="utf-8") as handle:
        audit = indexed(map(json.loads, handle), "experiment")
    catalog = read_tsv(verify(root / "catalog/files.tsv.gz", summary["catalog_sha256"]), "stored_relative_path")
    manifest = read_tsv(verify(root / "provenance/metadata/experiment_manifest.tsv",
                               summary["experiment_manifest_sha256"]), "experiment_id")
    if (summary["archive"] != root.name or audit.keys() != manifest.keys()
            or len(audit) != summary["experiments"] or summary["passed_experiments"] != len(audit)
            or summary["public_library_gate"] != {"HOLD": summary["libraries"]}):
        raise ValueError("Processing audit and website archive inventories disagree")
    sizes = chromosome_sizes(evidence, summary)
    rows = [build_row(root, catalog, exp, audit[name], sizes) for name, exp in manifest.items()]
    if (sum(row["peaks"] for row in rows) != summary["peaks"]
            or Counter(row["assay"] for row in rows) != summary["passed_by_assay"]
            or len({gsm for row in rows for gsm in row["replicates"]}) != summary["libraries"]
            or sum(len(row["replicates"]) for row in rows) != summary["libraries"]):
        raise ValueError("Verified archive differs from cohort counts")
    registry = {"mode": MODE, "archive": root.name, "chromosomes": sizes, "experiments": rows,
                "summary": {"experiments": len(rows), "peak_rows": summary["peaks"], "public_status": "HOLD",
                            "libraries": summary["libraries"], "by_assay": summary["passed_by_assay"]}}
    with TemporaryDirectory(prefix=f".{output.name}.", dir=output.parent) as work:
        stage = Path(work) / "registry"
        stage.mkdir()
        write_json(stage / "registry.json", registry)
        receipt = {"registry_sha256": checksum(stage / "registry.json"), "mode": MODE, "archive": root.name,
                   "experiments": len(rows), "typed_assets_verified": 2 * len(rows),
                   "native_peak_audit_sha256": AUDIT_ROWS_SHA, "audit_summary_sha256": AUDIT_SUMMARY_SHA,
                   "archive_catalog_sha256": summary["catalog_sha256"],
                   "experiment_manifest_sha256": summary["experiment_manifest_sha256"],
                   "references": summary["references"]}
        write_json(stage / "receipt.json", receipt)
        stage.rename(output)
    return receipt


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("archive", "evidence", "output"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    print(json.dumps(build(args.archive, args.evidence, args.output), indent=2))
