"""Reconcile published HC2/HC3 matrices with GEO, then freeze within-library Cicero inputs."""
import argparse
import csv
import gzip
import hashlib
import json
from pathlib import Path

import h5py
import numpy as np
import scipy
from scipy import sparse
import sklearn
from sklearn.decomposition import TruncatedSVD
from sklearn.feature_extraction.text import TfidfTransformer

MANIFEST = "b93e9be922f7344cddf122bd05e73cf9103a4b7de1cd0fc62bae329b4486c855"
PROTOCOL = "4c71a7daaeb046da35beeb043b7511a963f8a86779e5da75431942bc9b075d3b"
POPULATIONS = "188473e1aea8957967f6ffdecc81280d58789caf4d42b313250fa5b8d661351d"
SOURCE = {
    "HC2": ("GSM9338165", "92d835a666abbd0108e51b316e40085cf30c7b32bb81b4dd467259f954d8e0b5"),
    "HC3": ("GSM9338167", "7b4ac1be39664b6b27e5e339c027a015dd5a61868b8ffa799a716a0143a4767f"),
}


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def digest(file):
    with file.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def descriptor(path):
    return {"path": path.name, "sha256": digest(path)}


def tsv(path, columns, rows):
    with path.open("x", newline="") as f:
        w = csv.writer(f, delimiter="\t", lineterminator="\n")
        w.writerow(columns.split())
        w.writerows(rows)
    return descriptor(path)


def strings(group):
    if isinstance(group, h5py.Dataset):
        return group.asstr()[:]
    codes = group["codes"][:]
    categories = group["categories"].asstr()[:]
    require(np.all((codes >= 0) & (codes < len(categories))), "Missing category")
    return categories[codes]


def matrix(group, shape):
    indices = group["indices"][:]
    data = group["data"][:]
    indptr = group["indptr"][:]
    require(len(indices) == len(data) == indptr[-1] and indptr[0] == 0 and
            np.all(indptr[1:] >= indptr[:-1]) and data.dtype.kind in "iu" and
            np.all(data > 0), "Invalid count layer")
    result = sparse.csr_matrix((data, indices, indptr), shape=shape)
    result.check_format(full_check=True)
    result.sort_indices()
    require(result.has_canonical_format, "Duplicate native count")
    return result


def verify_source(geo, observed, barcodes, peaks, *, producer="cellranger-arc-2.0.1"):
    with h5py.File(geo, "r") as source:
        require(source.attrs["software_version"] == producer, "Unexpected count producer")
        m = source["matrix"]
        feat = m["features"]
        keep = strings(feat["feature_type"]) == "Peaks"
        require(np.all(strings(feat["genome"])[keep] == "GRCh38") and
                np.array_equal(strings(feat["id"])[keep], peaks) and
                np.array_equal(strings(feat["interval"])[keep], peaks), "GEO peak coordinates differ")
        axis = strings(m["barcodes"])
        lookup = {key: i for i, key in enumerate(axis)}
        require(len(lookup) == len(axis) and len(set(barcodes)) == len(barcodes) and
                all(b in lookup for b in barcodes), "Ambiguous or absent GEO barcode")
        # Feature-by-cell CSC stored by ARC is cell-by-feature CSR without changing the arrays.
        counts = matrix(m, tuple(m["shape"][:][::-1]))
        block = counts[[lookup[b] for b in barcodes]][:, keep]
        require(block.shape == observed.shape and (block != observed).nnz == 0, "GEO count mismatch")
        return len(axis)


def coordinates(counts, params):
    support = np.diff(counts.indptr) >= params["min_cell_peaks"]
    x = counts[support].astype(float)
    x.data[:] = 1
    eligible = x.getnnz(axis=0) >= params["min_peak_cells"]
    x = x[:, eligible]
    require(x.shape[0] >= params["min_cells"] and x.shape[1] > 30 and
            np.all(x.getnnz(axis=1) > 0), "Insufficient cell or peak support")
    # Binary TF, smoothed IDF and L2-normalized rows. No shared embedding or labels.
    tfidf = TfidfTransformer(norm="l2", smooth_idf=True).fit_transform(x)
    projection = TruncatedSVD(n_components=30, n_iter=7, random_state=params["seed"])
    u = projection.fit_transform(tfidf)[:, 1:]
    require(np.isfinite(u).all() and np.all(u.std(0) > 0), "Degenerate LSI components")
    return support, int(eligible.sum()), (u - u.mean(0)) / u.std(0)


def population_mask(rows, population, design):
    require(population in design["groups"], "Unknown candidate population")
    return np.asarray([row["external_source"] == design["evidence"] and
                       row["external_label"] == population for row in rows], dtype=bool)


def run(root, catalog, donor, out, population=None):
    gsm, geo_pin = SOURCE[donor]
    manifest = root / "atac.json"
    protocol = Path(__file__).with_name("cicero_hc_protocol.json")
    require(digest(manifest) == MANIFEST and digest(protocol) == PROTOCOL, "Release or protocol drift")
    selection = json.loads(protocol.read_text())
    params = selection["parameters"]
    release = json.loads(manifest.read_text())
    require(release["release"] == "20261204-atac-downstream-v1", "Unexpected archive")
    expected = {}
    for name in [f"native/human/GSE312129/{gsm}.h5ad", f"libraries/{gsm}/peaks.tsv.gz",
                 f"libraries/{gsm}/final_cells.tsv.gz"]:
        row, = [r for r in release["artifacts"] if r["path"] == name]
        src = root / name
        require(row["study"] == "GSE312129" and row["library"] == gsm and
                row["scientific_status"] == "HOLD" and row["bytes"] == src.stat().st_size and
                digest(src) == row["sha256"], f"Unverified input {name}")
        expected[name] = row["sha256"]
    geo = root / "geo" / f"{gsm}_{donor}_filtered_feature_bc_matrix.h5"
    require(digest(geo) == geo_pin, "Wrong GEO file")
    genome = json.loads(catalog.read_text())
    require(genome["assembly"] == "GRCh38" and genome["species"] == "human" and
            set(genome["chromosomes"]) == {"chr"+str(i) for i in [*range(1, 23), "X", "Y"]},
            "Incorrect genome axis")
    h5ad, peak_file, cell_file = [root / name for name in expected]
    with h5py.File(h5ad, "r") as h:
        cells = strings(h["obs/_index"])
        barcodes = strings(h["obs/source_barcode"])
        peaks = strings(h["var/_index"])
        require(h["uns/multisaid_atac_release/assembly"].asstr()[()] == "hg38" and
                h["X"].attrs["encoding-type"] == "csr_matrix" and
                tuple(h["X"].attrs["shape"]) == (len(cells), len(peaks)) and
                np.array_equal(cells, [gsm + "::" + b for b in barcodes]) and
                np.all(strings(h["obs/gse"]) == "GSE312129") and
                np.all(strings(h["obs/sample_id"]) == gsm) and
                np.all(strings(h["obs/qc_doublet_call"]) == "singlet") and
                np.all(h["obs/qc_TSS_101bp_over_distal_200bp"][:] >= 4) and
                np.all(h["obs/qc_nuclear_records"][:] >= 1000), "Native identity or QC mismatch")
        x = matrix(h["X"], (len(cells), len(peaks)))
        depth = x.sum(axis=1).A1
        require(np.array_equal(depth, h["obs/total_peak_counts"][:]) and
                np.array_equal(np.diff(x.indptr), h["obs/n_peaks_detected"][:]), "Depth mismatch")
    with gzip.open(cell_file, "rt") as f:
        rows = list(csv.DictReader(f, delimiter="\t"))
        require(np.array_equal(cells, [r["cell_id"] for r in rows]) and
                np.array_equal(depth, [int(r["peak_depth"]) for r in rows]), "Cell sidecar mismatch")
    with gzip.open(peak_file, "rt") as f:
        coords = [(r["chrom"], int(r["start"]), int(r["end"])) for i, r in
                  enumerate(csv.DictReader(f, delimiter="\t")) if int(r["peak_row"]) == i]
        require(np.array_equal(peaks, [f"{c}:{a}-{b}" for c, a, b in coords]), "Peak sidecar mismatch")
    n_geo = verify_source(geo, x, barcodes, peaks)
    stats = dict(source_cells=n_geo, retained_cells=len(cells), native_peaks=len(peaks),
                 nonzeros=int(x.nnz), insertions=int(x.sum()), geo_discrepancies=0)
    print(gsm, stats, flush=True)
    primary = np.array([c in genome["chromosomes"] for c, a, b in coords])
    x = x[:, primary]
    details = {}
    if population is not None:
        stratification = Path(__file__).with_name("cicero_populations.json")
        require(digest(stratification) == POPULATIONS, "Population protocol drift")
        design = json.loads(stratification.read_text())
        require(design["parent_protocol"] == PROTOCOL and design["study"] == "GSE312129",
                "Wrong population protocol")
        mask = population_mask(rows, population, design)
        require(mask.sum() >= params["min_cells"], "Insufficient group support")
        x, cells = x[mask], cells[mask]
        stats.update(candidate_group_cells=len(cells))
        params["max_sample_windows"] = design["max_sample_windows"]
        selection["purpose"] = design["purpose"]
        selection["features"] += " " + design["selection"]
        details = dict(candidate_group=population, label_evidence=design["evidence"],
                       population_protocol_sha256=POPULATIONS, scientific_status="HOLD",
                       release_eligible=False)
    keep, eligible, lsi = coordinates(x, params)
    x = x[keep]
    cells = cells[keep]
    peaks = peaks[primary]
    stats.update(primary_peaks=len(peaks), modeled_cells=len(cells), supported_peaks=eligible)
    out.mkdir(parents=True, exist_ok=False)
    with h5py.File(out / "native.h5ad", "x") as h:
        for name, values in [("var", peaks), ("obs", cells)]:
            h.create_group(name).create_dataset("_index", data=np.asarray(values, dtype="S"))
        group = h.create_group("X")
        group.attrs["encoding-type"] = "csr_matrix"
        group.attrs["shape"] = np.asarray(x.shape, dtype=np.int32)
        for name in ("indptr", "indices", "data"):
            group.create_dataset(name, data=getattr(x, name), compression="gzip")
    files = dict(h5ad=descriptor(out / "native.h5ad"),
                 cells=tsv(out / "cells.tsv", "cell_id donor_id library_id assembly qc_pass",
                           ((b, donor, gsm, "GRCh38", 1) for b in cells)),
                 coordinates=tsv(out / "lsi.tsv", "cell_id "+" ".join(f"component_{i}" for i in range(1, 30)),
                                 ((b, *values) for b, values in zip(cells, lsi, strict=True))))
    axes = dict(genome=tsv(out / "genome.tsv", "chrom length", genome["chromosomes"].items()),
                peaks=tsv(out / "peaks.tsv", "peak_id chrom start0 end0",
                          ((key, *coord) for key, coord in zip(peaks, (p for p in coords if p[0] in
                            genome["chromosomes"]), strict=True))))
    receipt = dict(schema="multisaid-cicero-library-v1", mode="native", study="GSE312129", assembly="GRCh38",
                   count_unit="insertions", count_provenance="Cell Ranger ARC 2.0.1 filtered peak matrix, matched by barcode",
                   coordinate_provenance=selection["features"], qc_provenance="V8 singlets, nuclear records >=1000, TSS >=4",
                   genome_release="GRCh38 primary nuclear chromosomes", partition_provenance=selection["purpose"],
                   source_hashes={**expected, geo.name:geo_pin}, protocol_sha256=PROTOCOL, stats=stats,
                   software=dict(numpy=np.__version__, scipy=scipy.__version__, sklearn=sklearn.__version__),
                   parameters=params, files=axes, donors=[dict(donor_id=donor, library_id=gsm,
                   partition="independent", files=files)], **details)
    file = out / "receipt.json"
    file.write_text(json.dumps(receipt, indent=2, sort_keys=True)+"\n")
    print(stats, digest(file))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("catalog", type=Path)
    parser.add_argument("donor", choices=SOURCE)
    parser.add_argument("output", type=Path)
    parser.add_argument("--population", choices=["Fibroblast", "Keratinocyte"],
                        help="Restrict to an exploratory paired RNA label within this donor")
    args = parser.parse_args()
    run(args.root, args.catalog, args.donor, args.output, args.population)
