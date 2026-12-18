#!/usr/bin/env python3
"""Independently check source equality, support masks, dominant labels and sensitivity."""
import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd

from select_composition import check, digest, read, write


def assess(root, dest, item):
    path = dest / item.path
    check(digest(path) == item.sha256, "output hash")
    axis = read(path).set_index("obs_id")
    names = json.loads(item.weight_columns)
    valid = json.loads(item.valid_features)
    check(list(axis.columns[7:]) == names and set(valid).issubset(names), "schema")
    check(axis.index.is_unique and len(axis) == item.rows, "reporting units")
    check(np.isfinite(axis[["x", "y"]].values).all(), "incomplete coordinates")
    if pd.notna(item.native_membership_path):
        mp = dest / item.native_membership_path
        check(digest(mp) == item.membership_sha256, "membership hash")
        member = read(mp)
        check(len(member) == item.native_rows and member.native_id.is_unique and
              set(member.obs_id.dropna()) == set(axis.index), "membership coverage")
    source = root / item.source_path
    check(digest(source) == item.source_sha256, "source hash")
    src = read(source)
    keep = axis.supported.eq(1)
    assigned = axis.label.ne("unresolved")
    w = axis.loc[keep, names]
    check(keep.sum() == item.supported and assigned.sum() == item.resolved, "support denominator")
    check(np.isfinite(w.values).all() and (w.values >= 0).all() and
          axis.loc[~keep, names + ["top_share", "margin"]].isna().all().all(), "support masking")
    check(axis.loc[assigned, "label"].isin(valid).all() and keep[assigned].all(), "label support")
    stats = dict(dataset_id=item.dataset_id, method=item.method, scale=item.scale,
                 rows=len(axis), supported=len(w), resolved=int(assigned.sum()))
    if item.method == "none":
        check(not valid and not keep.any() and not assigned.any(), "unsupported selection")
        return dict(**stats, checked=1)
    shares = w.div(w.sum(axis=1), axis=0)
    largest = shares.idxmax(axis=1)
    top = shares.max(axis=1)
    runner_up = pd.Series(np.sort(shares.values, axis=1)[:, -2], index=w.index)
    gap = top - runner_up
    check(np.allclose(top, axis.loc[keep, "top_share"]) and
          np.allclose(gap, axis.loc[keep, "margin"]), "dominance summaries")
    check(largest.loc[axis.index[assigned]].eq(axis.loc[assigned, "label"]).all(), "label mismatch")
    if item.kind == "rna":
        pooled = item.scale == "connected_visium_pool"
        src = src.set_index("pool_id" if pooled else "obs_id").reindex(axis.index)
        check(keep.eq(src["supported" if pooled else "weight_supported"]).all(), "fit row alignment")
        original = src.loc[keep, ["RNA_" + n for n in names]]
        strong = (src.loc[keep, "fit_cosine"] >= .65) & (src.loc[keep, "max_split_difference"] <= .15)
        hard = strong & largest.isin(valid) & (top >= .60) & (gap >= .15)
        strict = strong & largest.isin(valid) & (top >= .70) & (gap >= .20)
    else:
        stable = pd.Series(True, index=w.index)
        if item.method == "ganier_cell2location":
            original = src.set_index("author_barcode").loc[w.index, ["c2l_" + n for n in names]]
            check(len(src) == len(w) == len(axis), "author alignment")
        else:
            z = src[src.in_v20.eq(1) & src.mask_eligible.eq(1)]
            check(set(z.obs_id) == set(w.index), "posterior mask")
            original = z.pivot(index="obs_id", columns="cell_type", values="q50").loc[w.index, names]
            winner = z.cell_type.eq(z.obs_id.map(largest))
            lower = z[winner].set_index("obs_id").q05
            upper = z[~winner].groupby("obs_id").q95.max()
            stable = lower.loc[w.index] > upper.loc[w.index]
            if item.dataset_id == "human:GSE312129:SSC1":
                for prior in (5, 20):
                    alt = source.with_name(f"cell2location_prior{prior}.tsv.gz")
                    other = read(alt)
                    other = other[other.in_v20.eq(1) & other.mask_eligible.eq(1)]
                    q = other.pivot(index="obs_id", columns="cell_type", values="q50").loc[w.index, names]
                    key = f"prior{prior}"
                    same = largest.eq(q.idxmax(axis=1))
                    stats[key + "_winner_matches"] = int(same.sum())
                    stats[key + "_assigned_winner_matches"] = int(same[assigned.loc[w.index]].sum())
                    stats[key + "_sha256"] = digest(alt)
        hard = stable & (top >= .30) & (gap >= .10)
        strict = stable & (top >= .40) & (gap >= .15)
    check(np.allclose(original.to_numpy(), w.to_numpy(), atol=1e-12, rtol=1e-12), "weight mismatch")
    check(hard.eq(assigned.loc[w.index]).all() and not (strict & ~hard).any(), "decision mismatch")
    return dict(**stats, stricter_dominance=int(strict.sum()), checked=1)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("st_root", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    index = read(args.output / "index.tsv")
    check(len(index) == 203 and index.dataset_id.is_unique, "expected all Visium objects")
    report = []
    for entry in index.itertuples():
        try:
            report.append(assess(args.st_root, args.output, entry))
        except Exception as exc:
            raise RuntimeError(entry.dataset_id) from exc
    audit = pd.DataFrame(report)
    write(audit, args.output / "verified.tsv")
    print(audit.groupby("method")[["checked", "supported", "resolved", "stricter_dominance"]].sum())
    print(audit[audit.dataset_id == "human:GSE312129:SSC1"].to_string(index=False))
