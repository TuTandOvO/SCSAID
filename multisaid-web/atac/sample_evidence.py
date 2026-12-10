"""Export retained ATAC QC distributions and small, explicitly selected native matrix windows."""
import argparse
import csv
from collections import Counter
import hashlib
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory

import h5py
import numpy as np
try:
    import hdf5plugin  # Register optional native filters when supplied by the Python environment.
except ImportError:
    pass  # The cluster supplies the corresponding filter libraries through HDF5_PLUGIN_PATH.


MANIFEST = "f0bf1528fa299ba60a345ffe6ca4d96420c899bc822c55a2fda24b611ba4e709"
RELEASE = "unified_release_20261123_v8"
ASSEMBLIES = {"mm10": "GRCm38", "grcm38": "GRCm38", "mm39": "GRCm39", "grcm39": "GRCm39",
              "hg38": "GRCh38", "grch38": "GRCh38"}
PEAK = re.compile(r"([a-zA-Z0-9_.-]+):(\d+)-(\d+)")
METRICS = [
    ("Total native peak counts", "counts", ("total_peak_counts",)),
    ("Peaks detected", "peaks", ("n_peaks_detected",)),
    ("Fragment records", "records", ("fragment_records", "n_fragment")),
    ("Nuclear records", "records", ("qc_nuclear_records", "nuclear_records")),
    ("Fraction of reads in peaks", "fraction", ("qc_FRiP", "FRiP")),
    ("Fraction of fragment records overlapping a peak", "fraction", ("fraction_fragment_records_overlapping_any_peak",)),
    ("TSS enrichment", "ratio", ("qc_TSS_101bp_over_distal_200bp", "TSS_101bp_over_distal_200bp")),
    ("Mitochondrial fraction", "fraction", ("mitochondrial_fraction", "frac_mito")),
    ("Nucleosome signal", "ratio", ("nucleosome_signal",)),
    ("Doublet score", "score", ("qc_doublet_score", "doublet_score")),
    ("Doublet probability", "probability", ("doublet_probability",)),
]
CELL_PAGE = 12
PEAK_PAGE = 24


def digest(path):
    with path.open("rb") as stream:
        h = hashlib.sha256()
        for chunk in iter(lambda: stream.read(4 << 20), b""):
            h.update(chunk)
        return h.hexdigest()


def pinned_records(root, rehash=True):
    manifest = root / "manifest.tsv"
    if digest(manifest) != MANIFEST:
        raise ValueError("Unexpected ATAC release manifest digest")
    records = {}
    with manifest.open() as stream:
        for r in csv.DictReader(stream, delimiter="\t"):
            identifier = ":".join((r["species"], r["gse"], r["sample"]))
            path = root / "data" / r["species"] / r["gse"] / r["sample"] / "analysis_ready.h5ad"
            if (identifier in records or r["status"] != "PASS"
                    or not r["canonical_object"].endswith("/" + RELEASE + "/" + str(path.relative_to(root)))
                    or path.stat().st_size != int(r["source_bytes"])):
                raise ValueError(f"Invalid manifest record for {identifier}")
            if rehash and digest(path) != r["source_sha256"]:
                raise ValueError(f"Unexpected native source digest for {identifier}")
            records[identifier] = r, path
    if len(records) != 66:
        raise ValueError("Expected 66 frozen ATAC samples")
    return records


def native_axis(handle, key):
    group = handle[key]
    return group[group.attrs["_index"]].asstr()


def shape(handle):
    matrix = handle["X"]
    if matrix.attrs["encoding-type"] != "csr_matrix" or matrix["data"].dtype.kind not in "ui":
        raise ValueError("Expected native integer CSR counts")
    return tuple(map(int, matrix.attrs["shape"]))


def cell_values(handle, row_index):
    """Read a single native CSR row; coalesce repeated feature indices."""
    matrix = handle["X"]
    start, end = map(int, matrix["indptr"][row_index:row_index + 2])
    indices = matrix["indices"][start:end]
    vals = matrix["data"][start:end]
    if np.any(vals < 0):
        raise ValueError("Unexpected negative count")
    counter = Counter()
    for k, v in zip(indices, vals):
        if v:
            counter[int(k)] += int(v)
    return counter


def matrix_rows(handle, feature_indices, vectors):
    if len(feature_indices) == 0:
        return []
    chosen = sorted(map(int, feature_indices))
    names = dict(zip(chosen, native_axis(handle, "var")[chosen]))
    result = []
    for k in feature_indices:
        name = names[k]
        match = PEAK.fullmatch(name)
        if not match or int(match[3]) <= int(match[2]):
            raise ValueError(f"Invalid native peak {name}")
        result.append({"peak": name, "chrom": match[1], "start": int(match[2]), "end": int(match[3]),
                       "values": [v.get(k, 0) for v in vectors]})
    return result


def summarize_qc(obs, cells):
    summaries = []
    for label, unit, alternatives in METRICS:
        name = next((name for name in alternatives if name in obs), None)
        if not name:
            continue
        raw = obs[name][:]
        if raw.shape != (cells,) or raw.dtype.kind not in "iuf":
            raise ValueError(f"Invalid cell QC field {name}")
        values = raw[np.isfinite(raw)]
        if not len(values):
            continue
        quantiles = np.quantile(values, [0, 0.25, 0.5, 0.75, 1]).tolist()
        if quantiles[0] == quantiles[-1]:
            bins = [{"lo": quantiles[0], "hi": quantiles[0], "n": len(values)}]
        else:
            counts, edges = np.histogram(values, bins=12)
            bins = [{"lo": float(lo), "hi": float(hi), "n": int(n)}
                    for lo, hi, n in zip(edges[:-1], edges[1:], counts)]
        summaries.append({"label": label, "field": name, "unit": unit, "n": len(values),
                          "missing": cells-len(values), **dict(zip(("min","q1","median","q3","max"), quantiles)),
                          "bins": bins})
    return summaries


def sample(identifier, row, path):
    with h5py.File(path) as h:
        cells, peaks = shape(h)
        ids, features = native_axis(h, "obs"), native_axis(h, "var")
        if len(ids) != cells or len(features) != peaks or min(cells, peaks) <= 0:
            raise ValueError(f"Invalid native dimensions for {identifier}")
        indices = np.linspace(0, cells-1, min(cells,CELL_PAGE), dtype=np.int64)
        vectors = [cell_values(h,i) for i in indices]
        totals = Counter()
        for vector in vectors:
            totals.update(vector)
        ranked = sorted(totals, key=lambda k: (-totals[k], k))[:PEAK_PAGE]
        matrix = {"unit":"native peak counts", "selection":"Up to 12 evenly spaced retained cells in native row order. Peaks are ranked by total counts within these cells. Ties use native feature order.",
                  "cells":ids[indices].tolist(), "cellIndices":indices.tolist(), "peakIndices":ranked,
                  "rows":matrix_rows(h, ranked, vectors)}
        return {"id":identifier, "release":RELEASE, "study":row["gse"], "sample":row["sample"],
                "species":row["species"], "assembly":ASSEMBLIES[row["assembly"].lower()], "cells":cells,
                "peaks":peaks, "sourceSha256":row["source_sha256"], "qc":summarize_qc(h["obs"],cells),
                "matrix":matrix}


def write(path, value):
    path.write_text(json.dumps(value, allow_nan=False, ensure_ascii=False, separators=(",",":"))+"\n")


def build(root, out):
    records = pinned_records(root)
    catalog = {}
    if out.exists():
        raise FileExistsError(out)
    with TemporaryDirectory(dir=out.parent) as tmp:
        staged = Path(tmp) / "assets"
        staged.mkdir()
        for identifier,(row,path) in records.items():
            result = sample(identifier,row,path)
            name = hashlib.sha256(identifier.encode()).hexdigest()[:20]+".json"
            item = staged / name
            if item.exists():
                raise ValueError("Sample filename collision")
            write(item,result)
            catalog[identifier] = {**{k:result[k] for k in ("cells","peaks","study","sample","species","assembly")},
                                   "file":name, "sha256":digest(item)}
        write(staged/"catalog.json",{"release": RELEASE, "manifestSha256":MANIFEST, "samples":catalog})
        staged.rename(out)
    print(f"{len(catalog)} verified source matrices, {sum(v['cells'] for v in catalog.values())} retained cell rows")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("release",type=Path)
    cli.add_argument("out",type=Path)
    args = cli.parse_args()
    build(args.release, args.out)
