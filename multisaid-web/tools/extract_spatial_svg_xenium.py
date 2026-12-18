"""Extract the GSE301280 ranked-gene layer from reviewed Xenium counts.

Usage: python3 extract_spatial_svg_xenium.py PROJECT FEATURE_INDEX OUTPUT [--check]
Requires NumPy. PROJECT is the external analysis root, FEATURE_INDEX the reviewed
feature_index.tsv[.gz]. OUTPUT must be outside the web repository. No rankings,
permutations or inferential statistics are computed.
"""
import argparse
import csv
import gzip
import hashlib
import json
from pathlib import Path

import numpy as np


def require(valid, context):
    if not valid:
        raise ValueError(context)


def rows(path):
    with (gzip.open if path.suffix == ".gz" else open)(path, "rt", encoding="utf-8-sig") as stream:
        yield from csv.DictReader(stream, delimiter="\t")


def checked(path, checksum):
    require(hashlib.sha256(path.read_bytes()).hexdigest() == checksum, f"Checksum mismatch: {path.name}")
    return path


def names(records, field):
    labels = [r[field] for r in records]
    require(labels and all(labels) and len(labels) == len(set(labels)), f"Ambiguous {field}")
    return labels


def counts(path, n, p):
    # All sections have 100 assayed genes. Materialize one section at a time.
    with np.load(path, allow_pickle=False) as z:
        require(bytes(z["format"]) == b"csc" and tuple(z["shape"]) == (n, p), "CSC layout")
        idx, ptr, raw = z["indices"], z["indptr"], z["data"]
        require(len(ptr) == p + 1 and ptr[0] == 0 and ptr[-1] == len(raw) == len(idx)
                and np.all(np.diff(ptr) >= 0) and np.all((idx >= 0) & (idx < n)), "CSC indices")
        require(raw.dtype.kind in "iu" and np.all(raw >= 0), "Raw counts required")
        matrix = np.zeros((n, p), dtype=np.float64)
        np.add.at(matrix, (idx, np.repeat(np.arange(p), np.diff(ptr))), raw)
        return matrix


def extract(dataset, project, review, index, inventory, legacy, out, check):
    key = hashlib.sha256(dataset.encode()).hexdigest()[:20]
    tag = dataset + ": "

    def feature(label):
        row = index[dataset, label]
        require(row["dataset_key"] == key and row["has_usable_result"] == "1", tag + label)
        return checked(project / row["path_from_project"], row["sha256"])

    matrix = feature("Spatial Expression")
    checked(matrix, inventory[dataset, matrix.name])
    roster = feature("Cell-type Mapping")
    checked(roster, legacy[dataset, "historical_reference"])
    history = list(rows(roster))
    current = list(rows(checked(matrix.with_name("observations.tsv.gz"), inventory[dataset, "observations.tsv.gz"])))
    features = checked(matrix.with_name("features.tsv.gz"), inventory[dataset, "features.tsv.gz"])
    symbols = names(rows(features), "symbol")
    original = checked(roster.with_name("project_moran.tsv.gz"), legacy[dataset, "project_moran"])
    genes = names(rows(original), "gene")
    require(genes == names(rows(feature("SVG")), "gene"), tag + "gene ranking alignment")
    require(len(current) == int(review["n_current"]) and len(history) == int(review["n_historical"])
            and float(review["I_max_diff"]) < 1e-6, tag + "archived precision log")

    # Preserve check_old.py:data() row/column order, keyed by cell ID and gene.
    original_ids = names(current, "obs_id")
    ids = names(history, "obs_id")
    pos = {label: j for j, label in enumerate(original_ids)}
    selected = [pos[cell] for cell in ids]
    xy = np.array([(r["x_centroid"], r["y_centroid"]) for r in history], dtype=float)
    vxy = np.array([(r["x"], r["y"]) for r in current], dtype=float)
    require(np.isfinite(xy).all() and np.allclose(xy, vxy[selected], atol=.001, rtol=0), tag + "micron coordinates")
    raw = counts(matrix, len(current), len(symbols))
    totals = raw.sum(axis=1)
    require(np.array_equal(totals, [float(r["raw_library_size"]) for r in current]), tag + "count totals")
    keep = np.isfinite(vxy).all(axis=1) & (totals >= 20) & ((raw > 0).sum(axis=1) >= 5)
    require(set(np.flatnonzero(keep)) == set(selected), tag + "historical QC membership")

    # precision.py:run() normalized on the TESTED columns, not the entire panel.
    x = raw[selected][:, [symbols.index(g) for g in genes]]
    lib = x.sum(axis=1)
    require((lib > 0).all(), tag + "empty tested panel")
    norm = np.log1p(1e4 * x / lib[:, None])
    payload = dict(dataset=dataset, ids=ids, x=xy[:, 0].tolist(), y=xy[:, 1].tolist(),
                   values={gene: v.tolist() for gene, v in zip(genes, norm.T)})
    path = out / (key + ".json.gz")
    if not check:
        encoded = json.dumps(payload, allow_nan=False, separators=(",", ":")).encode()
        packed = gzip.compress(encoded, compresslevel=6, mtime=0)
        if path.exists():
            require(path.read_bytes() == packed, tag + "output exists with different contents")
        else:
            with path.open("xb") as stream:
                stream.write(packed)
    with gzip.open(path, "rt", encoding="utf-8") as stream:
        saved = json.load(stream)
    require(saved == payload, tag + "output read-back")
    values = np.array([saved["values"][gene] for gene in genes]).T
    require(np.allclose(np.expm1(values) * lib[:, None] / 1e4, x, rtol=0, atol=1e-9),
            tag + "inverse count check")
    print(dataset, len(ids), len(genes), int(np.sum(lib != totals[selected])), flush=True)
    return len(ids), len(genes), x.size


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path)
    parser.add_argument("feature_index", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    require(Path(__file__).resolve().parents[2] not in args.output.resolve().parents,
            "Use a separate output directory outside the repository")
    base = args.project
    index = {(r["dataset_id"], r["feature"]): r for r in rows(args.feature_index)
             if r["study"] == "GSE301280"}
    inventory = {(r["dataset_id"], r["asset"]): r["sha256"] for r in
                 rows(base / "st_analysis_compute_20261201_01/functional/functional_manifest.tsv")}
    legacy = {(r["dataset_id"], r["variant"]): r["sha256"] for r in
              rows(base / "st_analysis_internal_20261201_01/manifest.tsv")}
    review = list(rows(base / "st_scientific_review_20261202_01/svg/GSE301280_precision.tsv"))
    datasets = names(review, "dataset_id")
    require(len(datasets) == 24 and set(datasets) == {name for name, label in index}, "Dataset inventory")
    if not args.check:
        args.output.mkdir(parents=True, exist_ok=True)
    total = [extract(name, base, log, index, inventory, legacy, args.output, args.check)
             for name, log in zip(datasets, review)]
    n, p, values = map(sum, zip(*total))
    require((n, p) == (219816, 2393), "Unexpected GSE301280 release")
    print(len(datasets), "sections,", n, "cells,", p, "ranked rows,", values, "verified expression values")


if __name__ == "__main__":
    main()
