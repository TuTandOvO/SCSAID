"""Export the GSE312129 SVG display layers from their historical Visium inputs.

python3 tools/extract_spatial_svg.py PROJECT AUDIT OUTPUT [--check]
PROJECT contains the original ST analysis directories. AUDIT holds svg406_check.tsv
and methods/feature_index.tsv.gz. Keep OUTPUT outside the web repository.
Requires NumPy and SciPy. No spatial test or gene selection is rerun.
"""
import argparse
import csv
import gzip
import hashlib
import json
from pathlib import Path

import numpy as np
from scipy import io, sparse


SAMPLES = [f"human:GSE312129:SSC{i}" for i in range(1, 11)]


def require(condition, message):
    if not condition:
        raise ValueError(message)


def records(path, header=True):
    with (gzip.open if path.suffix == ".gz" else open)(path, "rt", encoding="utf-8-sig") as stream:
        yield from (csv.DictReader if header else csv.reader)(
            stream, delimiter="," if ".csv" in path.suffixes else "\t")


def indexed(rows, column):
    result = {}
    for row in rows:
        key = row[column]
        require(key and key not in result, f"Empty or duplicate {column}: {key}")
        result[key] = row
    return result


def checked(path, sha):
    require(hashlib.sha256(path.read_bytes()).hexdigest() == sha, f"Hash mismatch: {path}")
    return path


def normalized(counts, sizes):
    # Match sensitivity.norm used by ssc.py and ssc_confirm.py, including float32.
    require((sizes > 0).all(), "Invalid library size")
    z = counts.tocsr().astype(np.float32)
    z.data *= np.repeat(np.asarray(1e4 / sizes, dtype=np.float32), np.diff(z.indptr))
    np.log1p(z.data, out=z.data)
    return z


def extract(root, dataset, audit, release):
    key = hashlib.sha256(dataset.encode()).hexdigest()[:20]
    sample = dataset.split(":")[-1]
    base = root / "st_literature_corrections_20261201_01/spot_masks"
    obj = root / "st_analysis_compute_20261201_01/functional/objects" / key
    sources = [r for r in records(base / "source_manifest.tsv") if r["dataset_id"] == dataset]
    results = indexed((r for r in records(base / "result_manifest.tsv")
                       if r["sample"] == sample), "type")

    def original(suffix):
        row, = (r for r in sources if r["source"].endswith(suffix))
        name = row["source"]
        return checked(base / "input" / name.split("_")[0] / name, row["sha256"])

    def previous(name):
        row = results[name]
        return checked(base / row["path"], row["sha256"])

    require(release["dataset_key"] == key and release["path_from_project"] == audit["svg_file"]
            and base / results["mask_barcodes.tsv.gz"]["path"] == root / audit["svg_axis"]
            and obj / "observations.tsv.gz" == root / audit["V_axis"], "Mismatched audit paths")
    svg = indexed(records(checked(root / audit["svg_file"], release["sha256"])), "gene")
    prior = indexed(records(previous("svg.tsv.gz")), "gene")
    require(len(svg) == int(audit["genes"]) == 1000 and svg.keys() == prior.keys()
            and all(abs(float(row["moran_i"]) - float(prior[g]["H_I"])) < 2e-5
                    for g, row in svg.items()), "SVG panel or historical summary mismatch")
    barcodes = [r[0] for r in records(original("barcodes.tsv.gz"), False)]
    positions = indexed(records(original("positions.csv.gz")), "barcode")
    features = [r["source_feature_id"] for r in records(obj / "features.tsv.gz")]
    symbols = [r[1] for r in records(original("features.tsv.gz"), False)]
    raw = sparse.csr_matrix(io.mmread(str(original("matrix.mtx.gz"))).T)
    raw.eliminate_zeros()
    # The slide contains additional capture locations missing from the count matrix.
    require(len(set(barcodes)) == len(barcodes) and set(barcodes) <= positions.keys()
            and raw.shape == (len(barcodes), len(features)) and (raw.data > 0).all(),
            "Invalid source matrix or barcode axis")
    # The original feature list includes repeated symbols. Reuse the exact project IDs.
    lookup = {g: j for j, g in enumerate(features)}
    require(len(symbols) == len(lookup) == len(features) and
            all(f == s or (f == s + "-1" and lookup[s] < j)
                for j, (f, s) in enumerate(zip(features, symbols))), "Feature axis mismatch")
    h = (np.array([positions[b]["in_tissue"] == "1" for b in barcodes])
         & (np.asarray(raw.sum(1)).ravel() >= 500) & (raw.getnnz(1) >= 200))
    ids = [b for b, keep in zip(barcodes, h) if keep]
    masks = indexed(records(previous("mask_barcodes.tsv.gz")), "obs_id")
    v = indexed(records(obj / "observations.tsv.gz"), "obs_id")
    old = root / "st_analysis_internal_20261201_01/data" / key / "cell2location.tsv.gz"
    require(set(ids) == {b for b, m in masks.items() if m["in_H"] == "1"} ==
            {r["obs_id"] for r in records(old)} and len(ids) == int(audit["actual_svg_n"])
            and v.keys() == {b for b, m in masks.items() if m["in_V"] == "1"}
            and len(v) == int(audit["Vn"]) and len(v.keys() & set(ids)) == int(audit["overlap"]),
            "Historical or current barcode set mismatch")

    def coords(field, axis):
        values = [int(positions[b][field]) for b in ids]
        require(all(n == int(masks[b][field]) and (b not in v or n == float(v[b][axis]))
                    for n, b in zip(values, ids)), f"Full-resolution {axis} mismatch")
        return values

    counts = raw[h]
    panel = counts.getnnz(0) >= 10
    ix = [lookup[g] for g in svg]
    require(panel[ix].all(), "SVG outside the normalization panel")
    selected = counts[:, ix]
    # expression.tsv.gz used the whole library. Check that independent summary
    # before using the historical SVG panel-specific denominator for display.
    summary = {r["feature"]: r for r in records(previous("expression.tsv.gz")) if r["feature"] in svg}
    means = normalized(selected, np.asarray(counts.sum(1)).ravel()).mean(0)
    errors = abs(np.asarray(means).ravel() - [float(summary[g]["H_mean"]) for g in svg])
    require(errors.max() < 2e-5 and np.array_equal(selected.getnnz(0),
            [int(summary[g]["H_det"]) for g in svg]), "H expression summary mismatch")
    sizes = np.asarray(counts[:, panel].sum(1)).ravel()
    values = normalized(selected, sizes).toarray().T
    payload = dict(dataset=dataset, ids=ids, x=coords("pxl_col_in_fullres", "x"),
                   y=coords("pxl_row_in_fullres", "y"), values=dict(zip(svg, values.tolist())))
    print(f"{sample} H={len(ids)} V={len(v)} shared={len(v.keys() & set(ids))} "
          f"tested={len(svg)} panel={panel.sum()} max_H_mean_error={errors.max():.3g}", end=" ")
    return key, payload


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path)
    parser.add_argument("audit", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--check", action="store_true", help="Verify existing exports without writing")
    args = parser.parse_args()
    rows = indexed(records(args.audit / "svg406_check.tsv"), "dataset_id")
    release = indexed((r for r in records(args.audit / "methods/feature_index.tsv.gz")
                       if r["feature"] == "SVG"), "dataset_id")
    if not args.check:
        args.output.mkdir(parents=True, exist_ok=True)
    for dataset in SAMPLES:
        key, payload = extract(args.project, dataset, rows[dataset], release[dataset])
        path = args.output / (key + ".json.gz")
        if not args.check:
            raw = json.dumps(payload, allow_nan=False, separators=(",", ":")).encode()
            path.write_bytes(gzip.compress(raw, compresslevel=6, mtime=0))
        data = path.read_bytes()
        require(data[4:8] == bytes(4) and json.loads(gzip.decompress(data)) == payload,
                f"Readback failed: {path}")
        print(path.name, hashlib.sha256(data).hexdigest(), flush=True)


if __name__ == "__main__":
    main()
