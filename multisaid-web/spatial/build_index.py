#!/usr/bin/env python3
"""Reconcile GSE312129 against the deposited data and build its private review index."""

import argparse
from contextlib import closing
import gzip
import hashlib
from importlib.metadata import version
import io
import json
from pathlib import Path
import re
import sqlite3
import sys
from tempfile import TemporaryDirectory

import anndata as ad
import h5py
import numpy as np
import pandas as pd
from PIL import Image
from scipy import sparse

from review_api import APPLICATION_ID, MAX_SPOTS, MODE, PAIR, SCHEMA_VERSION, checksum


STUDY = "GSE312129"
EXPECTED = {f"SSC{i}" for i in range(1, 11)}
MARKERS = ("KRT14", "KRT10", "COL1A1", "DCN", "PECAM1", "PTPRC")
PANEL = "Visium Human Transcriptome Probe Set v2.0"
RANGER = "spaceranger-2.0.0"
SCHEMA = """
CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE slide (id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL UNIQUE,
                    metadata TEXT NOT NULL, spots TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE histology (slide TEXT PRIMARY KEY REFERENCES slide(id),
                        png BLOB NOT NULL) WITHOUT ROWID;
CREATE TABLE gene (slide TEXT NOT NULL REFERENCES slide(id), id TEXT NOT NULL, symbol TEXT NOT NULL,
                   symbol_key TEXT NOT NULL, targeted INTEGER NOT NULL CHECK (targeted IN (0,1)),
                   detected INTEGER NOT NULL CHECK (typeof(detected)='integer' AND detected>=0),
                   umi INTEGER NOT NULL CHECK (typeof(umi)='integer' AND umi>=detected),
                   counts BLOB NOT NULL CHECK (length(counts)=6*detected), PRIMARY KEY (slide,id)) WITHOUT ROWID;
CREATE INDEX gene_symbol ON gene (slide,symbol_key);
"""


def artifact(path):
    return {"path": str(path), "bytes": path.stat().st_size, "sha256": checksum(path)}


def verify_artifact(record):
    path = Path(record["path"])
    if artifact(path) != record:
        raise ValueError(f"Pinned source artifact changed: {path.name}")
    return path


def read_tsv(path, **kwargs):
    return pd.read_csv(path, sep="\t", **kwargs)


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def encode(data):
    return json.dumps(data, allow_nan=False, separators=(",", ":"))


def raw_deposit(work, data, ids, gsm):
    evidence, = read_tsv(work / "raw_count_evidence.tsv").to_dict("records")
    path = Path(evidence["source_matrix"])
    if ((evidence["accession"], evidence["sample"], evidence["status"], evidence["matrix_scale"],
         int(evidence["differing_values"])) != (STUDY, work.name, "CONFIRMED_RAW", "raw_counts", 0)
            or path.parent.name != gsm or not path.name.startswith(f"{gsm}_{work.name}_")
            or not path.name.endswith("_raw_feature_bc_matrix.h5")):
        raise ValueError("Deposited matrix receipt does not match the GEO slide")
    with h5py.File(path) as handle:
        matrix = handle["matrix"]
        features = matrix["features"]
        barcodes = pd.Index(matrix["barcodes"].asstr()[:])
        genes = pd.Index(features["id"].asstr()[:])
        names = features["name"].asstr()[:]
        genomes = set(features["genome"].asstr()[:])
        panel_positions = features["target_sets"][PANEL][:]
        software = handle.attrs["software_version"]
        chemistry = handle.attrs["chemistry_description"]
        raw = sparse.csc_matrix((matrix["data"][:], matrix["indices"][:], matrix["indptr"][:]),
                                shape=tuple(matrix["shape"][:])).T.tocsr()
    if (not barcodes.is_unique or not genes.is_unique or raw.shape != (len(barcodes), len(genes))
            or raw.dtype.kind not in "iu" or np.any(raw.data < 0)):
        raise ValueError("Invalid deposited axes or counts")
    if (software != RANGER or chemistry != "Visium V4 Slide" or genomes != {"GRCh38"}
            or not len(panel_positions)
            or panel_positions.max() >= len(genes) or panel_positions.min() < 0
            or len(np.unique(panel_positions)) != len(panel_positions)):
        raise ValueError("Deposited Space Ranger or probe-panel metadata disagree")
    i = barcodes.get_indexer(data.obs_names)
    j = genes.get_indexer(ids)
    if np.any(i < 0) or np.any(j < 0) or (raw[i][:, j] != data.X).nnz:
        raise ValueError("Retained barcodes, feature IDs or counts differ from the deposit")
    original_names = pd.Index(names[j])
    if not ad.utils.make_index_unique(original_names).equals(data.var_names):
        raise ValueError("Analysis gene names differ from the deposited symbols after deduplication")
    panel = np.isin(j, panel_positions)
    provenance = {"software": software, "chemistry": chemistry, "genome_tags": sorted(genomes),
                  "panel": PANEL, "target_ids_sha256": hashlib.sha256(
                      "\n".join(sorted(genes[panel_positions])).encode("utf-8")).hexdigest(),
                  "deposited_target_features": len(panel_positions),
                  "off_panel_retained_umi": int(data.X[:, ~panel].sum())}
    return artifact(path), raw, barcodes, j, original_names.to_numpy(), panel, provenance


def spatial_geometry(work, data, mask, image_path, receipt):
    registration = receipt["registration"]
    if Path(registration["image"]) != image_path or registration["coordinate_matches"] != len(mask):
        raise ValueError("Registration receipt differs from the frozen mask or image")
    filenames = [Path(registration[key]) for key in ("positions", "scales", "image")]
    gsm = image_path.parent.name
    if (not re.fullmatch(r"GSM\d+", gsm) or
            any(path.parent != image_path.parent or not path.name.startswith(f"{gsm}_{work.name}_")
                for path in filenames)):
        raise ValueError("Position, scale and image files identify different GEO slides")
    positions, scale_path, _ = filenames
    grid = pd.read_csv(positions, index_col="barcode")
    if not grid.index.is_unique or not mask.index.isin(grid.index).all():
        raise ValueError("Mask barcode is missing or ambiguous in the deposited positions")
    grid = grid.loc[mask.index]
    xs, ys = "pxl_col_in_fullres", "pxl_row_in_fullres"
    xy = grid.loc[data.obs_names, [xs, ys]].to_numpy(dtype=float)
    error = np.abs(xy - data.obsm["spatial"]).max()
    if (not np.isfinite(error) or error > 0.01 or not grid["in_tissue"].isin([0, 1]).all()
            or not np.array_equal(grid["in_tissue"].eq(1), mask["author_in_tissue"])):
        raise ValueError("Deposited coordinates or original tissue flags disagree")
    with gzip.open(scale_path, "rt") as handle:
        factors = json.load(handle)
    scale = float(factors["tissue_hires_scalef"])
    diameter = float(factors["spot_diameter_fullres"]) * scale
    with gzip.open(image_path, "rb") as handle:
        png = handle.read()
    with Image.open(io.BytesIO(png)) as image:
        width, height = image.size
        if image.format != "PNG":
            raise ValueError("Expected a deposited PNG histology image")
        image.verify()
    with Image.open(io.BytesIO(png)) as image:
        image.load()
    xy *= scale
    if (not 0 < scale <= 1 or scale != registration["hires_scale"] or not 0 < diameter < 100
            or [width, height] != registration["image_xy"] or min(width, height) < 1
            or (xy < 0).any() or (xy >= [width, height]).any()):
        raise ValueError("Invalid image scaling or a retained center outside the image")
    return gsm, xy, (width, height, diameter), png, {
        "positions": artifact(positions), "scale_factors": artifact(scale_path),
        "hires_scale": scale, "maximum_fullres_coordinate_delta_px": float(error),
        "png_sha256": hashlib.sha256(png).hexdigest(),
    }


def validate_stain(mask, support_path):
    support = read_tsv(support_path, index_col="spot_id")
    author = mask.loc[mask["author_in_tissue"], "registered_stain_fraction"]
    if (not support.index.is_unique or not author.index.isin(support.index).all()
            or not author.between(0, 1).all()
            or not np.allclose(author, support.loc[author.index, "stain_fraction"], rtol=0, atol=1e-8)):
        raise ValueError("Frozen mask disagrees with the registered stain evidence")


def marker_diagnostics(ids, symbols, retained, author_excluded):
    results = {}
    for symbol in MARKERS:
        j, = np.flatnonzero(symbols == symbol)
        results[symbol] = {
            "gene_id": ids[j],
            "retained_detected": int(retained[:, j].getnnz()),
            "retained_umi": int(retained[:, j].sum()),
            "excluded_author_detected": int(author_excluded[:, j].getnnz()),
            "excluded_author_umi": int(author_excluded[:, j].sum()),
        }
    return results


def validate_slide(row, work, gate):
    sample = row["sample"]
    receipt_path = Path(row["qc_manifest"])
    if receipt_path.parent != work:
        raise ValueError("Unexpected spatial release receipt location")
    receipt = read_json(receipt_path)
    key = (STUDY, sample, "human")
    if ((receipt["study"], receipt["sample"], receipt["species"]) != key
            or receipt["status"] != "PASS_RELEASE_CANDIDATE"
            or receipt["object"] != {"path": row["object"], "sha256": row["sha256"],
                                     "bytes": int(row["bytes"])}):
        raise ValueError("Spatial release receipt disagrees with the strict manifest")
    assets = {kind: verify_artifact(receipt[kind]) for kind in ("object", "spot_qc", "image", "mask")}
    mask_receipt_path = work / "mask_receipt.json"
    mask_receipt = read_json(mask_receipt_path)
    if (mask_receipt["study"], mask_receipt["sample"]) != key[:2]:
        raise ValueError("Invalid tissue mask receipt identity")
    data = ad.read_h5ad(assets["object"])
    ids = pd.Index(data.var["gene_ids"].astype(str))
    mask = read_tsv(assets["mask"], index_col="spot_id")
    qc = read_tsv(assets["spot_qc"], index_col="spot_id", usecols=["spot_id", "in_tissue", "total_counts"])
    retained = mask["author_in_tissue"] & mask["registered_stain_fraction"].ge(0.5) & mask["total_counts"].gt(0)
    author_count = int(mask["author_in_tissue"].sum())
    if not ids.is_unique or not ids.str.fullmatch(r"(?:DEPRECATED_)?ENSG\d+(?:\.\d+)?").all():
        raise ValueError("A retained matrix contains ambiguous or unrecognized deposited gene IDs")
    if (not data.obs_names.is_unique or not mask.index.is_unique or not qc.index.is_unique
            or not retained.equals(mask["analysis_in_tissue"])
            or not retained.equals(qc["in_tissue"].reindex(mask.index).eq(1))
            or not data.obs_names.equals(mask.index[retained])
            or int(row["observations"]) != data.n_obs or receipt["metrics"]["spots"] != data.n_obs
            or mask_receipt["analysis_tissue"] != data.n_obs or not 0 < data.n_obs <= MAX_SPOTS
            or mask_receipt["author_tissue"] != author_count or receipt["author_tissue_spots"] != author_count
            or mask_receipt["registration"]["tissue_observations"] != author_count
            or not data.obs["default_eligible"].all()
            or set(data.obs["dataset_accession"].astype(str)) != {STUDY}
            or set(data.obs["assay_sample_id"].astype(str)) != {sample}
            or set(data.obs["species"].astype(str).str.lower()) != {"human"}):
        raise ValueError("Matrix axes, mask, QC, or slide identity disagree")
    counts = sparse.csr_matrix(data.X)
    counts.eliminate_zeros()
    totals = np.asarray(counts.sum(axis=1, dtype=np.float64)).ravel()
    if (not np.array_equal(totals, mask.loc[data.obs_names, "total_counts"])
            or not np.array_equal(totals, qc.loc[data.obs_names, "total_counts"])
            or not np.array_equal(mask.loc[data.obs_names, "registered_stain_fraction"],
                                  data.obs["registered_stain_fraction"])
            or not np.isfinite(counts.data).all() or (counts.data <= 0).any()
            or (counts.data > np.iinfo(np.uint32).max).any()
            or not np.equal(counts.data, np.rint(counts.data)).all()):
        raise ValueError("Retained count rows or QC values disagree")
    # The frozen layers store float32 values. Compare at that precision.
    expected = counts.astype(np.float64).multiply((10_000 / totals)[:, None]).tocsr().astype(np.float32)
    normalization_errors = {}
    for layer in ("norm_total_1e4", "log1p_total_1e4"):
        if layer.startswith("log1p"):
            expected.data = np.log1p(expected.data)
        delta = sparse.csr_matrix(data.layers[layer]) - expected
        error = float(np.abs(delta.data).max(initial=0))
        if not np.isfinite(delta.data).all() or error > 1e-5:
            raise ValueError(f"Stored normalized values disagree with raw counts: {layer}")
        normalization_errors[layer] = error
    gsm, xy, (width, height, diameter), png, geom = spatial_geometry(work, data, mask, assets["image"], mask_receipt)
    if set(data.obs["source_sample_accessions"].astype(str)) != {gsm}:
        raise ValueError("Matrix and registration refer to different GEO accessions")
    support_path = Path(mask_receipt["image_support"])
    validate_stain(mask, support_path)
    deposit, raw, raw_barcodes, gene_columns, symbols, panel, provenance = raw_deposit(work, data, ids, gsm)
    panel_totals = np.asarray(counts[:, panel].sum(axis=1, dtype=np.float64)).ravel()
    if int(panel.sum()) != provenance["deposited_target_features"] or np.any(panel_totals <= 0):
        raise ValueError("A deposited target is missing or a retained spot has no panel UMIs")
    excluded = mask.index[mask["author_in_tissue"] & ~retained]
    excluded_indices = raw_barcodes.get_indexer(excluded)
    if (excluded_indices < 0).any():
        raise ValueError("Excluded author spots are absent from the deposited barcode axis")
    markers = marker_diagnostics(ids, symbols, counts, raw[excluded_indices][:, gene_columns])
    spots = [{"barcode": spot, "x": round(float(x), 4), "y": round(float(y), 4),
              "total_umi": int(total), "panel_umi": int(panel_total), "stain_fraction": round(float(stain), 5)}
             for spot, (x, y), total, panel_total, stain in zip(data.obs_names, xy, totals, panel_totals,
                                                               mask.loc[data.obs_names, "registered_stain_fraction"])]
    description = {"sample": sample, "geo_sample": gsm, "study": STUDY, "species": "human",
                   "platform": "Visium", "retained_spots": len(spots), "author_tissue_spots": author_count,
                   "genes": data.n_vars, "detected_genes": int(np.count_nonzero(counts.getnnz(axis=0))),
                   "panel": PANEL, "targeted_genes": int(panel.sum()),
                   "image_width": width, "image_height": height, "spot_diameter": round(diameter, 4),
                   "public_visualization": gate["status"]}
    detected = counts.getnnz(axis=0) > 0
    off_panel_example = next(iter(ids[~panel & detected]), None)
    zero_panel_example = next(iter(ids[panel & ~detected]), None)
    if int(totals.sum() - panel_totals.sum()) != provenance["off_panel_retained_umi"]:
        raise ValueError("Panel, off-panel and total UMIs do not reconcile")
    evidence = {**description, "status": "PASS_PRIVATE_VISIUM_REVIEW", "geometry": geom,
                "source_count_h5": deposit, "deposited_protocol": provenance,
                "sources": {**{k: receipt[k] for k in assets},
                    "tissue_qc_receipt": artifact(receipt_path), "mask_receipt": artifact(mask_receipt_path),
                    "registration_stain_support": artifact(support_path)},
                "source_counts_equal_at_every_retained_gene_and_barcode": True,
                "retained_matrix_normalizations_verified": True,
                "maximum_normalization_delta": normalization_errors,
                "deposited_deprecated_ids": int(ids.str.startswith("DEPRECATED_").sum()),
                "feature_symbols_with_analysis_suffixes": int(np.count_nonzero(symbols != data.var_names)),
                "retained_total_umi": int(totals.sum()), "retained_panel_umi": int(panel_totals.sum()),
                "example_detected_off_panel_id": off_panel_example,
                "example_undetected_panel_id": zero_panel_example,
                "marker_diagnostics": markers,
                "author_spots_excluded": len(excluded), "harmonized_gate": gate}
    return description, spots, png, ids, symbols, panel, counts.tocsc(), evidence


def gene_records(sample, ids, symbols, panel, counts):
    packed_dtype = np.dtype([("spot", "<u2"), ("umi", "<u4")])
    if packed_dtype.itemsize != PAIR.size or not counts.has_sorted_indices:
        raise ValueError("Invalid spatial count-vector encoding")
    for j, (gene, symbol, targeted) in enumerate(zip(ids, symbols, panel)):
        first, last = counts.indptr[j:j + 2]
        vector = np.empty(last - first, dtype=packed_dtype)
        vector["spot"] = counts.indices[first:last]
        vector["umi"] = counts.data[first:last]
        yield (sample, gene, symbol, symbol.upper(), int(targeted), int(last - first),
               int(vector["umi"].sum()), vector.tobytes())


def build(catalog, harmonized, output):
    if output.exists():
        raise FileExistsError(output)
    manifest = catalog / "human_manifest.tsv"
    eligibility = harmonized / "analysis_eligibility.tsv"
    eligibility_pin = next(line.split()[0] for line in (harmonized / "SHA256SUMS").read_text().splitlines()
                           if line.split()[-1] == eligibility.name)
    if checksum(eligibility) != eligibility_pin:
        raise ValueError("Harmonized eligibility table differs from its pinned checksum")
    rows = [row for row in read_tsv(manifest, dtype=str).to_dict("records")
            if (row["study"], row["species"], row["platform"]) == (STUDY, "human", "Visium")]
    gates = [row for row in read_tsv(eligibility, dtype=str, keep_default_na=False).to_dict("records")
             if (row["assay"], row["species"], row["study"], row["use"]) ==
             ("visium", "human", STUDY, "exploratory_visualization")]
    if len(rows) != len(EXPECTED) or {row["sample"] for row in rows} != EXPECTED or len(gates) != len(EXPECTED):
        raise ValueError("Missing or repeated GSE312129 slides or harmonized decisions")
    gates = {row["sample"]: row for row in gates}
    if gates.keys() != EXPECTED or any(gate["eligible"] != "0" or gate["status"] != "HOLD"
                                       for gate in gates.values()):
        raise ValueError("Expected the pinned private-review-only cohort and harmonized gate")
    accepted = []
    excluded = []
    meta = {"mode": MODE, "catalog": catalog.name, "harmonized_release": harmonized.name,
            "study": STUDY, "normalization": "log1p_umi_per_10000_panel_umi"}
    with TemporaryDirectory(prefix=f".{output.name}.", dir=output.parent) as temp:
        stage = Path(temp) / output.name
        stage.mkdir()
        index = stage / "spatial-review.sqlite3"
        with closing(sqlite3.connect(index)) as db, db:
            db.execute(f"PRAGMA application_id={APPLICATION_ID}")
            db.execute(f"PRAGMA user_version={SCHEMA_VERSION}")
            db.execute("PRAGMA foreign_keys=ON")
            db.executescript(SCHEMA)
            db.executemany("INSERT INTO metadata VALUES (?,?)", meta.items())
            for i, row in enumerate(sorted(rows, key=lambda row: int(row["sample"][3:]))):
                sample = row["sample"]
                try:
                    slide, spots, png, ids, symbols, panel, counts, evidence = validate_slide(
                        row, Path(row["object"]).parent, gates[sample])
                except (ValueError, KeyError, OSError) as error:
                    excluded.append({"sample": sample, "status": "HOLD", "reason": str(error)})
                    print(f"{sample}: HOLD {error}", flush=True)
                    continue
                db.execute("INSERT INTO slide VALUES (?,?,?,?)", (sample, i, encode(slide), encode(spots)))
                db.execute("INSERT INTO histology VALUES (?,?)", (sample, png))
                db.executemany("INSERT INTO gene VALUES (?,?,?,?,?,?,?,?)", gene_records(sample, ids, symbols, panel, counts))
                accepted.append(evidence)
                print(f"{sample}: PASS {len(spots)} spots × {len(ids)} genes", flush=True)
            if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)] or db.execute("PRAGMA foreign_key_check").fetchone():
                raise ValueError("Spatial SQLite index failed integrity or relationship checks")
            for evidence in accepted:
                summary = db.execute(
                    """SELECT count(*),sum(detected>0),sum(umi),sum(targeted),sum(umi*targeted)
                       FROM gene WHERE slide=?""", (evidence["sample"],)
                ).fetchone()
                if summary != (evidence["genes"], evidence["detected_genes"], evidence["retained_total_umi"],
                               evidence["targeted_genes"], evidence["retained_panel_umi"]):
                    raise ValueError(f"Serving index feature or UMI totals differ for {evidence['sample']}")
            if len({record["deposited_protocol"]["target_ids_sha256"] for record in accepted}) > 1:
                raise ValueError("Cohort slides do not share the same deposited panel membership")
        receipt = {**meta, "slides": accepted, "excluded": excluded,
                   "scope": "Private review of measured spot-level expression and deposited registered histology.",
                   "manifest": artifact(manifest), "harmonized_eligibility": artifact(eligibility),
                   "index_sha256": checksum(index), "index_bytes": index.stat().st_size,
                   "software": {"python": sys.version.split()[0], "sqlite": sqlite3.sqlite_version,
                                **{key: version(key) for key in ("anndata", "h5py", "numpy", "pandas", "Pillow", "scipy")}}}
        (stage / "receipt.json").write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
        stage.rename(output)
    if not accepted:
        raise ValueError(f"All GSE312129 slides are held. See {output / 'receipt.json'}.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("catalog", type=Path)
    parser.add_argument("harmonized", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    build(args.catalog.resolve(strict=True), args.harmonized.resolve(strict=True), args.output)
