#!/usr/bin/env python3
"""Link the original Visium gradient bins to the selected composition weights."""
import argparse
import gzip
import json
import hashlib
from pathlib import Path

import numpy as np
import pandas as pd


def require(ok, context):
    if not ok:
        raise ValueError(context)


def read(p):
    return pd.read_csv(p, sep="\t", keep_default_na=False, na_values=[""])


def digest(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def write(df, path):
    if path.suffix == ".gz":
        with path.open("xb") as raw, gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0) as dst:
            df.to_csv(dst, sep="\t", index=False, float_format="%.15g")
    else:
        df.to_csv(path, sep="\t", index=False, mode="x")


def unique_index(table, field):
    keyed = table.set_index(field)
    require(keyed.index.is_unique, "duplicated " + field)
    return keyed


def assign(axis, selection, record, weights):
    if record.scale == "native_visium":
        require(axis.index.difference(weights.index).empty, "unmatched axis observations")
        if {"x", "y"}.issubset(axis.columns):
            require(np.allclose(axis[["x", "y"]], weights.loc[axis.index, ["x", "y"]], rtol=5.e-6),
                    "registered coordinate mismatch")
        return axis.bin
    require(record.scale == "connected_visium_pool", "unexpected gradient scale")
    path = selection / record.native_membership_path
    require(digest(path) == record.membership_sha256, "membership digest")
    members = unique_index(read(path), "native_id")
    require(axis.index.difference(members.index).empty, "unmatched gradient members")
    # Never split a pool, attribute it to a single spot, or span two distance bins.
    group = members.join(axis[["bin"]]).groupby("obs_id").bin
    return group.first()[(group.count() == group.size()) & (group.nunique() == 1)]


def process(base, selection, out, record, folder):
    key = record.dataset_key
    source = folder.name
    wound = source == "author_spot_gradient"
    target = out / key
    target.mkdir()
    metadata = json.loads((folder / "receipt.json").read_text())
    require(metadata["dataset_id"] == record.dataset_id, "source identity")
    axis_path = folder / ("gradient_axis.tsv.gz" if wound else "axis.tsv.gz")
    axis = unique_index(read(axis_path), "obs_id")
    fname = "gradient_rna_fractions.tsv.gz" if wound else "composition.tsv.gz"
    old = read(folder / fname)
    wp = selection / record.path
    require(digest(wp) == record.sha256, "preferred matrix digest")
    weights = unique_index(read(wp), "obs_id")
    names = json.loads(record.valid_features)
    require(names and weights.supported.sum() == record.supported, "invalid preferred matrix")
    bins = assign(axis, selection, record, weights)
    w = weights.loc[weights.supported == 1, names]
    keep = w.join(bins.rename("bin")).dropna(subset=["bin"])
    require(np.isfinite(keep[names]).all().all(), "missing supported value")
    if wound:
        bounds = read(folder / "gradient_genes.tsv.gz")[["bin","lower_native","upper_native","spots"]]
        bounds = unique_index(bounds.drop_duplicates(), "bin")
        counts = axis.bin.value_counts().sort_index()
        require(counts[counts >= 8].to_dict() == bounds.spots.to_dict(), "gene bin counts")
        eligible = set(bounds.index)
    else:
        with np.load(folder / "gradient_means.npz") as z:
            counts = z["bin_n"]
            require(np.array_equal(np.bincount(axis.bin.to_numpy(), minlength=len(counts)), counts),
                    "proximity axis does not match measured gene bins")
            eligible = set(np.flatnonzero(counts >= 8))
    if record.kind == "abundance":
        anchors = unique_index(read(folder / "anchors.tsv.gz"), "obs_id")
        require(axis.index.intersection(anchors.index).empty and anchors.index.difference(w.index).empty,
                "anchor IDs not aligned with posterior")
        marker = "Suprabasal keratinocytes" if source == "ganier_proximity" else "Vascular Endothelial Cell"
        require(w.loc[anchors.index, marker].min() >= w[marker].quantile(.8) - 1.e-6,
                "anchors outside archived posterior threshold")
    records = []
    for group, df in keep.groupby("bin"):
        b, n = int(group), len(df)
        if b not in eligible or n < 8:
            continue
        for name in names:
            value = float(df[name].mean())
            if wound:
                require(record.scale == "native_visium", "a pool cannot be counted as one spot")
                records.append((b, bounds.loc[b, "lower_native"], bounds.loc[b, "upper_native"], name, value, n))
            elif source == "immune_proximity":
                records.append((b, name, value, n, "mean supported relative RNA fraction"))
            else:
                title = "c2l_" + name if source == "ganier_proximity" else name
                records.append((b, title, value, n, old.metric.iloc[0]))
    tab = pd.DataFrame(records, columns=old.columns)
    result = dict(dataset_key=key, dataset_id=record.dataset_id, source=source, method=record.method,
                  scale=record.scale, kind=record.kind, title="Composition", axis_observations=len(axis),
                  axis_path=str(axis_path.relative_to(base)), axis_sha256=digest(axis_path),
                  previous_sha256=digest(folder / fname), weight_sha256=record.sha256,
                  valid_features=record.valid_features, original_bins=len(eligible),
                  eligible_units=len(keep), supported_bins=int(tab.bin.nunique()), rows=len(tab),
                  path="", sha256="", reported_units=0)
    if tab.empty:
        reason = ("No distance bin contains eight supported, complete same-bin pools."
                  if record.scale == "connected_visium_pool"
                  else "No distance bin contains eight supported spots.")
        result.update(status="not_applicable", note=reason)
    else:
        k = "lineage" if wound else "broad_lineage" if record.kind == "rna" else "cell_type"
        v = "mean_predicted_relative_RNA_fraction" if wound else "mean" if record.kind == "rna" else "value"
        n = "supported_spots" if wound else "denominator" if record.kind == "rna" else "contributing_observations"
        source_matches = False
        if record.kind == "abundance":
            # Reuse a published table byte for byte when all posterior values and bins match.
            comp = tab.merge(old, on=["bin", k], how="outer", validate="one_to_one", suffixes=("", "_old"))
            source_matches = comp[n].eq(comp[n+"_old"]).all() and np.allclose(comp[v], comp[v+"_old"],
                                                                             rtol=1.e-6, atol=1.e-8)
        if source_matches:
            with (target / fname).open("xb") as dest:
                dest.write((folder / fname).read_bytes())
        else:
            write(tab, target / fname)
        test = read(target / fname)
        require(list(test) == list(old) and len(test) == len(tab), "schema")
        require(len(test) == test.bin.nunique() * len(names), "incomplete gradient")
        for b, values in test.groupby("bin"):
            lookup = keep.loc[keep.bin == b, names]
            check = unique_index(values, k)
            if source == "ganier_proximity":
                check.index = check.index.str.slice(4)
            require(len(lookup) >= 8 and values[n].eq(len(lookup)).all() and
                    np.allclose(check.loc[names, v], np.average(lookup.to_numpy(), axis=0),
                                rtol=1.e-6, atol=1.e-8), "independent bin check")
        metric = {"ganier_proximity": "author marginal q05 abundance signal",
                  "vascular_proximity": "project q50 abundance signal"}.get(source, "relative RNA contribution")
        result.update(path=str((target / fname).relative_to(out)), sha256=digest(target / fname),
                      reported_units=int(test.groupby("bin")[n].first().sum()),
                      status="verified_original" if source_matches else "replaced",
                      note=f"Mean {metric} over at least eight supported spots per original distance bin.")
    (target / "receipt.json").write_text(json.dumps(result, indent=2, allow_nan=False)+"\n")
    return result


def main(base, selection, output):
    output.mkdir(exist_ok=True, parents=True)
    index = read(selection / "index.tsv")
    reference = read(base / "st_scientific_review_20261202_01/index/feature_index.tsv")
    grads = unique_index(reference[reference.feature == "Spatial Gradients"], "dataset_key")
    audits = []
    records = []
    for item in index.itertuples():
        row = grads.loc[item.dataset_key]
        require(row.dataset_id == item.dataset_id, "index mismatch")
        status = "no_axis"
        if row.has_usable_result:
            folder = (base / row.path_from_project).parent
            if folder.name in ("author_spot_gradient", "immune_proximity", "vascular_proximity", "ganier_proximity"):
                try:
                    result = process(base, selection, output, item, folder)
                except Exception as error:
                    raise RuntimeError(item.dataset_id) from error
                records.append(result)
                status = result["status"]
            elif folder.name == "component_axes" or "isodepth" in folder.parts:
                status = "handled_by_communities"
            else:
                raise ValueError(f"unrecognized axis {folder}")
        audits.append(dict(dataset_id=item.dataset_id, dataset_key=item.dataset_key,
                           axis_path=row.path_from_project, status=status))
    audit = pd.DataFrame(audits)
    table = pd.DataFrame(records)
    require(len(audit) == 203 and len(table) == 38 and table.dataset_id.is_unique, "inventory check")
    write(audit, output / "assessment.tsv")
    write(table, output / "index.tsv")
    print(audit.status.value_counts().to_string())
    print(table.groupby(["source", "status"]).agg(objects=("dataset_id", "size"), rows=("rows","sum"),
                                                  bins=("supported_bins","sum")).to_string())


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("st_root", type=Path)
    parser.add_argument("selection", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    main(args.st_root, args.selection, args.output)
