#!/usr/bin/env python3
"""Build private metadata and bounded query tables from the frozen ATAC and spatial inventories."""

import argparse
import csv
from collections import Counter
from contextlib import closing
import hashlib
import json
from pathlib import Path
import re
import sqlite3
from tempfile import TemporaryDirectory
from urllib.parse import quote, urlencode

try:
    import hdf5plugin  # noqa: F401
except ImportError:
    pass

import h5py
import numpy as np
from scipy.sparse import csc_matrix, csr_matrix


PINNED = {
    "atac": (
        ("cjh/ATAC/unified_release_20261123_v8/manifest.tsv",
         "f0bf1528fa299ba60a345ffe6ca4d96420c899bc822c55a2fda24b611ba4e709"),
    ),
    "spatial": (
        ("lzm/ST/strict_catalog_20261123_v20/human_manifest.tsv",
         "659e8f1e1384fbc20d17b29d6763294d284e55f02c2b70f10adb5b3e8c18f1b1"),
        ("lzm/ST/strict_catalog_20261123_v20/mouse_manifest.tsv",
         "a04867afc8052e27d49927d3f5ac4d275c6ae301b020da0b07062890dd3745b3"),
    ),
}
EXPECTED_SPECIES = {"atac": {"human": 39, "mouse": 27}, "spatial": {"human": 360, "mouse": 46}}
QC = Path("cjh/harmonized_qc_20261123/release_v1_1")
ATAC_REVIEW = Path("cjh/atac_review_index_20261124_v1/atac-review.sqlite3")
VISIUM_REVIEW = Path("cjh/spatial_standalone_review/panel.f85Eez/review-panel-v1/receipt.json")
PEAK = re.compile(r"([A-Za-z0-9_.-]+):(\d+)-(\d+)")
ASSEMBLIES = {"hg38": "GRCh38", "grch38": "GRCh38", "mm10": "GRCm38", "grcm38": "GRCm38",
              "mm39": "GRCm39", "grcm39": "GRCm39"}
SCHEMA = """
CREATE TABLE feature (dataset TEXT, tool TEXT, name TEXT, label TEXT, values_json TEXT);
CREATE TABLE region (dataset TEXT, tool TEXT, chrom TEXT, start INTEGER, end INTEGER, values_json TEXT);
"""


def digest(path):
    value = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(8 << 20), b""):
            value.update(block)
    return value.hexdigest()


def tsv(path):
    with path.open(encoding="utf-8", newline="") as source:
        return list(csv.DictReader(source, delimiter="\t"))


def checked_path(root, path, expected_size=None):
    source = (root / path).resolve(strict=True)
    if not source.is_relative_to(root) or not source.is_file() or (
            expected_size is not None and source.stat().st_size != expected_size):
        raise ValueError(f"Frozen source path or size does not match {path}")
    return source


def qc_records(root):
    qc_root = (root / QC).resolve(strict=True)
    checksums = dict(reversed(line.split("  ", 1)) for line in (qc_root / "SHA256SUMS").read_text().splitlines())
    path = checked_path(qc_root, "decisions.jsonl")
    if digest(path) != checksums["decisions.jsonl"]:
        raise ValueError("QC decision digest does not match the release")
    records = {}
    with path.open(encoding="utf-8") as source:
        for line in source:
            item = json.loads(line)
            key = (item["species"], item["study"], item["sample"], item.get("source_object_sha256"))
            if item.get("source_object") and (item["assay"] == "scatac" or item["stratum"].get("platform")):
                if key in records:
                    raise ValueError(f"Ambiguous frozen QC decision: {key[:3]}")
                records[key] = item
    return qc_root, checksums, records


def private_review_ids(root, assay):
    if assay == "atac":
        path = checked_path(root, ATAC_REVIEW)
        with closing(sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)) as connection:
            return {("human", study, sample) for sample, study in connection.execute("SELECT accession, study FROM library")}
    receipt = json.loads(checked_path(root, VISIUM_REVIEW).read_text())
    return {("human", "GSE312129", slide["sample"]) for slide in receipt["slides"]}


def axis(group):
    return group[group.attrs.get("_index", "_index")].asstr()[:]


def string_column(group, key):
    field = group[key]
    if isinstance(field, h5py.Dataset):
        return field.asstr()[:]
    categories = field["categories"].asstr()[:]
    return [categories[code] if code >= 0 else "" for code in field["codes"][:]]


def mask_for_spatial(qc_root, checksums, decision, handle, frozen_observations):
    observations = axis(handle["obs"])
    metrics = decision["metrics"]
    path_key = decision.get("eligibility_mask")
    if not path_key:
        if len(observations) != frozen_observations:
            raise ValueError("A frozen eligibility mask is required for this matrix axis")
        return None
    path = checked_path(qc_root, path_key)
    actual = digest(path)
    if actual != checksums[path_key] or actual != metrics["eligibility_mask_sha256"]:
        raise ValueError("Frozen spatial eligibility mask digest differs")
    obs_digest = hashlib.sha256()
    for name in observations:
        encoded = name.encode("utf-8")
        obs_digest.update(len(encoded).to_bytes(8, "big"))
        obs_digest.update(encoded)
    with np.load(path, allow_pickle=False) as value:
        mask = value["eligible_mask"]
    if (mask.dtype.kind != "b" or mask.shape != (len(observations),)
            or int(mask.sum()) != metrics["eligible"]
            or obs_digest.hexdigest() != metrics["observation_axis_sha256"]):
        raise ValueError("Frozen spatial mask does not match the matrix observation axis")
    return mask


def matrix_shape(matrix):
    if isinstance(matrix, h5py.Dataset):
        return matrix.shape
    return tuple(int(value) for value in matrix.attrs["shape"])


def feature_stats(matrix, mask):
    """Summarize by feature without materializing the entire sparse or dense matrix."""
    n_obs, n_var = matrix_shape(matrix)
    n_selected = n_obs if mask is None else int(mask.sum())
    counts = np.zeros(n_var, dtype=np.int64)
    sums = np.zeros(n_var, dtype=np.float64)
    missing = np.zeros(n_var, dtype=np.int64)
    if isinstance(matrix, h5py.Dataset):
        step = max(1, (1 << 20) // n_var)
        for begin in range(0, n_obs, step):
            end = min(n_obs, begin + step)
            values = matrix[begin:end]
            if mask is not None:
                values = values[mask[begin:end]]
            finite = np.isfinite(values)
            missing += (~finite).sum(axis=0)
            counts += (finite & (values != 0)).sum(axis=0)
            sums += np.where(finite, values, 0).sum(axis=0, dtype=np.float64)
    else:
        encoding = matrix.attrs.get("encoding-type")
        if encoding not in {"csr_matrix", "csc_matrix"}:
            raise ValueError(f"Unsupported sparse encoding: {encoding}")
        csr = encoding == "csr_matrix"
        size = n_obs if csr else n_var
        pointers = matrix["indptr"][:]
        begin = 0
        while begin < size:
            # Bound a block by stored values as well as rows so large libraries stay memory-safe.
            next_offset = np.searchsorted(pointers, int(pointers[begin]) + 1_000_000, side="right") - 1
            end = min(size, begin + 2048, max(begin + 1, next_offset))
            start_value, end_value = int(pointers[begin]), int(pointers[end])
            values = matrix["data"][start_value:end_value].astype(np.float64, copy=False)
            indices = matrix["indices"][start_value:end_value]
            shape = (end - begin, n_var) if csr else (n_obs, end - begin)
            ctor = csr_matrix if csr else csc_matrix
            block = ctor((values, indices, pointers[begin:end + 1] - start_value), shape=shape)
            block.sum_duplicates()
            if mask is not None:
                block = block[mask[begin:end] if csr else mask]
            if csr:
                cols = block.indices
                size_out = n_var
            else:
                cols = np.repeat(np.arange(end - begin), np.diff(block.indptr))
                size_out = end - begin
            finite = np.isfinite(block.data)
            target = slice(None) if csr else slice(begin, end)
            missing[target] += np.bincount(cols[~finite], minlength=size_out)
            counts[target] += np.bincount(cols[finite & (block.data != 0)], minlength=size_out)
            sums[target] += np.bincount(cols[finite], weights=block.data[finite], minlength=size_out)
            begin = end
    return counts, sums, n_selected - missing


def json_values(values):
    return json.dumps(values, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


def concise_number(value):
    return int(value) if value.is_integer() else float(format(value, ".8g"))


def feature_columns(group):
    labels = axis(group)
    identifiers = next((string_column(group, key) for key in ("gene_ids", "feature_id", "gene_id") if key in group), labels)
    symbols = string_column(group, "gene_symbol") if "gene_symbol" in group else labels
    return labels, identifiers, symbols


def spatial_tools(handle, matrix, mask, layer, dataset_id, connection):
    columns = ["Feature", "Feature ID", "Nonzero observations", "Observations assessed"]
    is_counts = layer.startswith("Raw counts")
    columns.append("Total counts" if is_counts else "Mean stored value")
    counts, sums, assessed = feature_stats(matrix, mask)
    labels, identifiers, symbols = feature_columns(handle["var"])

    def rows():
        for index in range(len(labels)):
            ident = identifiers[index] or labels[index]
            name = symbols[index] or labels[index]
            n = int(assessed[index])
            result = None if not n else concise_number(float(sums[index] if is_counts else sums[index] / n))
            yield dataset_id, "features", str(name), str(ident), json_values([str(name), str(ident), int(counts[index]), n, result])

    connection.executemany("INSERT INTO feature VALUES (?, ?, ?, ?, ?)", rows())
    return {
        "id": "features",
        "title": "Feature summary",
        "kind": "feature",
        "description": f"Search the stored features for this dataset. Measurements use {layer.lower()}.",
        "columns": columns,
    }


def atac_tools(matrix, var, dataset_id, connection):
    columns = ["Chromosome", "Start", "End", "Nuclei with signal", "Total stored signal"]
    features = axis(var)
    coordinates = [PEAK.fullmatch(ident) for ident in features]
    if any(match is None for match in coordinates):
        raise ValueError(f"An ATAC peak lacks a native chromosome interval: {dataset_id}")
    counts, sums, _ = feature_stats(matrix, None)

    def rows():
        for index, match in enumerate(coordinates):
            chrom, start, end = match.groups()
            start, end = int(start), int(end)
            if start < 0 or end <= start:
                raise ValueError(f"Invalid ATAC peak interval for {dataset_id}: {chrom}:{start}-{end}")
            vals = [chrom, start, end, int(counts[index]), concise_number(float(sums[index]))]
            yield dataset_id, "peaks", chrom, start, end, json_values(vals)

    connection.executemany("INSERT INTO region VALUES (?, ?, ?, ?, ?, ?)", rows())
    first = next((match for match in coordinates if match.group(1) == "chr1"), coordinates[0])
    example_start = int(first.group(2))
    return {
        "id": "peaks", "title": "Native peaks", "kind": "region",
        "description": "Summaries from this library’s peak matrix. Coordinates use a zero-based start and exclusive end.",
        "columns": columns,
        "example": {"chrom": first.group(1), "start": example_start, "end": example_start + 10_000},
    }


def maybe_metric(metrics, key, value):
    if value is not None:
        metrics[key] = value


def build_record(row, assay, root, qc, reviewed, connection=None, *, rehash=False):
    qc_root, checksums, evidence = qc
    is_atac = assay == "atac"
    species, study, sample = row["species"], row["gse" if is_atac else "study"], row["sample"]
    path = Path(row["canonical_object" if is_atac else "object"])
    size = int(row["source_bytes" if is_atac else "bytes"])
    checksum = row["source_sha256" if is_atac else "sha256"]
    source = checked_path(root, path, size)
    if is_atac and (row["status"] != "PASS" or checked_path(root, row["release_object"]) != source):
        raise ValueError(f"Frozen ATAC release binding failed for {sample}")
    if rehash and digest(source) != checksum:
        raise ValueError(f"Frozen matrix digest changed for {sample}")
    decision = evidence[(species, study, sample, checksum)]
    if checked_path(root, decision["source_object"]) != source:
        raise ValueError(f"QC result belongs to another source matrix for {sample}")
    identity = ":".join(quote(value, safe="") for value in (species, study, sample))
    metrics = {
        "Frozen release": "ATAC v8" if is_atac else "Spatial v20",
        "Public visualization": decision["analysis_eligibility"]["exploratory_visualization"]["status"],
        "Source bytes": size,
        "Source SHA-256": checksum,
    }
    qc_values = decision["metrics"]
    tools = []
    with h5py.File(source, "r") as handle:
        matrix = handle["X"]
        shape = matrix_shape(matrix)
        if shape != (len(handle["obs"][handle["obs"].attrs["_index"]]), len(handle["var"][handle["var"].attrs["_index"]])):
            raise ValueError(f"Frozen matrix and axis dimensions disagree for {sample}")
        if is_atac:
            platform = "Single-cell ATAC-seq"
            reference = ASSEMBLIES[row["assembly"].lower()]
            metrics.update({"Retained nuclei": shape[0], "Native peaks": shape[1]})
            for name, key in (
                ("Nuclei before QC", "cells_before"), ("Doublets removed", "doublets_removed"),
                ("Minimum source TSS enrichment", "source_min_tss"), ("Doublet model", "doublet_model"),
            ):
                maybe_metric(metrics, name, qc_values.get(key))
            if connection is not None:
                tools.append(atac_tools(matrix, handle["var"], identity, connection))
        else:
            platform = row["platform"]
            reference = decision["stratum"].get("assembly")
            if (species, study, sample) in reviewed:
                reference = "GRCh38"
            mask = mask_for_spatial(qc_root, checksums, decision, handle, int(row["observations"]))
            metrics.update({"Matrix observations": shape[0], "Stored features": shape[1]})
            if mask is not None:
                metrics["Eligible under frozen mask"] = int(mask.sum())
            metrics["Spatial coordinates"] = "Available" if qc_values.get("native_coordinate_axis") else "Unavailable"
            count_layer = qc_values.get("raw_counts_representation")
            if count_layer == "layers/counts":
                matrix = handle["layers"]["counts"]
                layer = "Raw counts (counts layer)"
            elif count_layer == "X":
                layer = "Raw counts (X matrix)"
            else:
                layer = "Stored values (X matrix)"
            metrics["Feature measurement"] = layer
            if connection is not None:
                tools.append(spatial_tools(handle, matrix, mask, layer, identity, connection))
    record = {"id": identity, "sample": sample, "label": sample, "study": study, "species": species,
              "reference": reference, "platform": platform, "metrics": metrics, "tools": tools}
    if (species, study, sample) in reviewed:
        record["review_url"] = f"/review/{assay}/?" + urlencode({"dataset": sample})
    return record


def build(root, output, assay, *, rehash=False, metadata_only=False):
    root = root.resolve(strict=True)
    inventory = []
    for path, expected in PINNED[assay]:
        source = checked_path(root, path)
        if digest(source) != expected:
            raise ValueError(f"Frozen manifest differs: {path}")
        inventory.extend(tsv(source))
    if Counter(row["species"] for row in inventory) != EXPECTED_SPECIES[assay]:
        raise ValueError("Frozen species distribution differs")
    qc = qc_records(root)
    reviewed = private_review_ids(root, assay)
    output = output.resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    if output.exists() or output.is_symlink():
        raise FileExistsError(output)
    with TemporaryDirectory(dir=output.parent, prefix=f".{assay}-build-") as temp:
        stage = Path(temp) / assay
        stage.mkdir()
        connection = None if metadata_only else sqlite3.connect(stage / "query.sqlite3")
        records = []
        try:
            if connection:
                connection.executescript("PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;" + SCHEMA)
            for number, row in enumerate(inventory, 1):
                records.append(build_record(row, assay, root, qc, reviewed, connection, rehash=rehash))
                if number % 25 == 0:
                    print(f"{assay}: {number} of {len(inventory)} datasets", flush=True)
            if connection:
                connection.executescript("""
                    CREATE INDEX feature_lookup ON feature(dataset, tool, name COLLATE NOCASE);
                    CREATE INDEX feature_id_lookup ON feature(dataset, tool, label COLLATE NOCASE);
                    CREATE INDEX region_lookup ON region(dataset, tool, chrom, start);
                """)
                connection.commit()
                if connection.execute("PRAGMA quick_check").fetchone()[0] != "ok":
                    raise ValueError("Query index integrity check failed")
        finally:
            if connection:
                connection.close()
        if len({record["id"] for record in records}) != len(records):
            raise ValueError("Duplicate dataset IDs in the frozen inventory")
        (stage / "records.json").write_text(json_values(records) + "\n", encoding="utf-8")
        stage.rename(output)
    print(json_values({"assay": assay, "datasets": len(records), "review_links": sum("review_url" in r for r in records),
                       "analyses": sum(bool(r["tools"]) for r in records)}), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--assay", choices=PINNED, required=True)
    parser.add_argument("--rehash", action="store_true")
    parser.add_argument("--metadata-only", action="store_true")
    args = parser.parse_args()
    build(args.root, args.output, args.assay, rehash=args.rehash, metadata_only=args.metadata_only)


if __name__ == "__main__":
    main()
