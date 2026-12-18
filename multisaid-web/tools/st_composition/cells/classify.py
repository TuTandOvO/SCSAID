#!/usr/bin/env python3
"""Re-score six frozen mouse Xenium matrices. No change to counts, QC or coordinates."""
import argparse
import hashlib
import json
import runpy
from pathlib import Path

import anndata
import numpy as np
import pandas as pd


SAMPLES = [
    ("GSE295061", "GSM8941357", 40102),
    ("GSE295061", "GSM8941358", 52052),
    ("GSE320484", "GSM9544115", 120324),
    ("GSE320484", "GSM9544116", 70346),
    ("GSE320484", "GSM9712817", 108447),
    ("GSE320484", "GSM9712818", 102681),
]
PROCESS = "d8ae7d5d8588f436ed99efac345fa712ac679a0b37055ccfc91760a42058c753"
LEGACY = "1d2e2e11a31bcf3bf5e6d587ca39d25e45112b97b3afee50a9b4c716340e82fc"


def sha(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(8 << 20), b""):
            h.update(block)
    return h.hexdigest()


def require(cond, msg):
    if not cond:
        raise ValueError(msg)


def compare(frame, replay):
    for col in replay:
        expected = frame["scsaid_" + col]
        if col.endswith(("_margin", "_cosine")):
            np.testing.assert_allclose(expected, replay[col], atol=2e-6, rtol=0, equal_nan=True)
        else:
            np.testing.assert_array_equal(expected.astype(str), replay[col].astype(str))


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--st", type=Path, required=True)
    p.add_argument("--reference", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--index", type=int, choices=range(1, 7), required=True)
    args = p.parse_args()
    study, sample, n = SAMPLES[args.index - 1]
    dataset = f"mouse:{study}:{sample}"
    key = hashlib.sha256(dataset.encode()).hexdigest()[:20]
    print(dataset, key, flush=True)
    root = args.st / "mouse_expansion_20261117"
    folder = root / "mouse" / study / sample
    source = folder / (sample + ".h5ad")
    process = root / "code/process.py"
    old = args.st / "scsaid_annotation_20261117/reference/mouse.npz"
    prev = (args.st / "web_exports/st_analysis_internal_20261201_01/data" / key
            / "scsaid_labels.tsv.gz")
    out = args.out / "data" / key / "scsaid_labels.tsv.gz"
    receipt = args.out / "receipts" / (sample + ".json")
    require(not out.exists() and not receipt.exists(), "Use a new output folder")
    meta = json.loads((folder / "receipt.json").read_text())
    require(meta["status"] == "PASS" and meta["sample"] == sample and
            meta["platform"] == "Xenium" and meta["species"] == "mouse", "input receipt")
    require(sha(process) == PROCESS and sha(old) == LEGACY, "historical checksums")
    ref = json.loads(args.reference.with_suffix(".json").read_text())
    require(ref["status"] == "PASS" and ref["species"] == "mouse" and
            ref["input_sha256"]["mouse.npz"] == LEGACY and
            sha(args.reference) == ref["output_sha256"], "corrected reference")
    record = meta["objects"][0]
    require(sha(source) == record["sha256"], "H5AD checksum")
    data = anndata.read_h5ad(source)
    require(data.n_obs == n and data.obs_names.is_unique, "cell IDs")
    require(data.uns["scsaid_annotation"]["reference_sha256"] == LEGACY, "reference provenance")
    frame = pd.read_csv(prev, sep="\t", dtype={"obs_id": str}, index_col="obs_id", float_precision="round_trip")
    require(frame.index.equals(data.obs_names), "H5AD and export order")
    np.testing.assert_allclose(frame[["v20_x", "v20_y"]], data.obsm["spatial"][:, :2], rtol=0, atol=1e-6)
    classify = runpy.run_path(str(process))["classify"]
    legacy, matched = classify(data, old)
    require(matched == record["matched_genes"], "gene overlap")
    compare(data.obs, legacy)
    compare(frame, legacy)
    labels, updated_matched = classify(data, args.reference)
    require(matched == updated_matched and labels.index.equals(frame.index), "fixed cell or gene axis changed")
    result = dict(dataset_id=dataset, key=key, n_cells=n, matched_genes=matched,
                  method="panel-matched hierarchical cosine, provisional segmented cell calls",
                  reference_sha256=ref["output_sha256"], old_reference_sha256=LEGACY,
                  classify_source_sha256=PROCESS, h5ad_sha256=record["sha256"],
                  prior_export_sha256=sha(prev), script_sha256=sha(Path(__file__)),
                  validation="replayed old calls and scores vs H5AD and exported labels; checked IDs and coordinates",
                  levels={})
    with np.load(args.reference, allow_pickle=False) as atlas:
        for i, threshold in enumerate((0.03, 0.04, 0.06), start=1):
            level = f"level_{i}"
            called = labels[level].ne("unresolved")
            names = labels.loc[called, level]
            require(names.isin(atlas[level + "_labels"]).all(), "taxonomy")
            require(labels.loc[called, level + "_cosine"].ge(.25).all() and
                    labels.loc[called, level + "_margin"].ge(threshold).all(), "confidence gates")
            if i > 1:
                parent = names.str.rsplit(" / ", n=1).str[0]
                require(parent.eq(labels.loc[called, f"level_{i-1}"]).all(), "hierarchy")
            prior = legacy[level].ne("unresolved")
            result["levels"][level] = dict(previous=int(prior.sum()), current=int(called.sum()),
                changed=int(legacy[level].ne(labels[level]).sum()),
                both_called_changed=int((prior & called & legacy[level].ne(labels[level])).sum()),
                counts=labels[level].value_counts().to_dict())
    for col in labels:
        frame["scsaid_" + col] = labels[col]
    out.parent.mkdir(exist_ok=True, parents=True)
    draft = out.with_name("pending.tsv.gz")
    frame.to_csv(draft, sep="\t", index_label="obs_id", compression={"method": "gzip", "mtime": 0})
    verified = pd.read_csv(draft, sep="\t", index_col="obs_id", float_precision="round_trip")
    pd.testing.assert_frame_equal(frame, verified, check_dtype=False, check_exact=True)
    compare(verified, labels)
    result.update(status="PASS", sha256=sha(draft))
    draft.rename(out)
    receipt.parent.mkdir(exist_ok=True, parents=True)
    with receipt.open("x") as stream:
        json.dump(result, stream, indent=2)
        stream.write("\n")
    print(json.dumps(result))


if __name__ == "__main__":
    main()
