#!/usr/bin/env python3
"""Build a single, evidence-gated composition matrix per Visium dataset.

The source directories are read-only. No centroid files, prior hard labels, or
inferred label probabilities are read. All identifiers are joined exactly.
"""
import argparse
import gzip
import hashlib
import json
from pathlib import Path

import numpy as np
import pandas as pd


def check(condition, message):
    if not condition:
        raise ValueError(message)


def read(path):
    return pd.read_csv(path, sep="\t", keep_default_na=False, na_values=[""])


def digest(path):
    with path.open("rb") as source:
        return hashlib.sha256(source.read()).hexdigest()


def write(data, path):
    if path.suffix == ".gz":
        with path.open("xb") as raw, gzip.GzipFile(filename="", fileobj=raw,
                                                   mode="wb", compresslevel=5, mtime=0) as out:
            data.to_csv(out, sep="\t", index=False, float_format="%.15g")
    else:
        data.to_csv(path, mode="x", sep="\t", index=False, float_format="%.15g")


def packed(items):
    return json.dumps(list(items), separators=(",", ":"))


def choose(choices):
    """Choose one complete model, never splice the individually best columns."""
    posterior = [c for c in choices if c["kind"] == "abundance"]
    if posterior:
        check(len(posterior) == 1, "multiple posteriors")
        return posterior[0]
    for scales in (("native_visium", "grid32um"), ("connected_visium_pool",)):
        good = [c for c in choices if c["scale"] in scales and c["n_valid"]]
        if good:
            # Technical coverage only breaks ties in the breadth and strength of support.
            return max(good, key=lambda c: (c["n_valid"], c["n_benchmarked"], c["technical_supported"],
                                            -c["mean_worst_mae"], c["method"] == "candidate"))
    # Leave only the native coordinates in the public matrix, with missing weights.
    return next(c for c in choices if c["scale"] in ("native_visium", "grid32um")
                and c["method"] == "candidate")


def label(weights, supported, valid, kind, fit, split, interval_ok):
    """Compete on the full model, with no renormalization after lineage filtering."""
    w = weights.to_numpy(dtype=float)
    check(np.isfinite(w[supported]).all() and (w[supported] >= 0).all(), "invalid supported value")
    if kind == "rna":
        check(np.allclose(w[supported].sum(1), 1, atol=1e-5), "RNA mass not conserved")
    den = w.sum(axis=1)
    check((den[supported] > 0).all(), "empty supported row")
    shares = np.full(w.shape, np.nan)
    shares[supported] = w[supported] / den[supported, None]
    order = np.argsort(-shares, axis=1, kind="stable")
    first, second = np.take_along_axis(shares, order[:, :2], axis=1).T
    lead = first - second
    names = weights.columns.to_numpy()[order[:, 0]]
    tested = np.isin(names, valid)
    if kind == "rna":
        clear = (first >= .60) & (lead >= .15)
        stable = (fit >= .65) & (split <= .15)
        described = "dominant_RNA"
    else:
        clear = (first >= .30) & (lead >= .10)
        stable = interval_ok
        described = "dominant_q50" if interval_ok is not None else "dominant_q05_proxy"
        if interval_ok is None:
            stable = np.ones(len(weights), bool)
    resolved = supported & tested & clear & stable
    flag = np.select([~supported, ~tested, ~clear, ~stable],
                     ["unsupported", "unvalidated_leader", "mixed", "uncertain"], default=described)
    return dict(supported=supported.astype(int), label=np.where(resolved, names, "unresolved"),
                label_confidence=flag, top_share=first, margin=lead)


def align_native(source, native, xy=("x", "y")):
    check(source.index.is_unique and source.index.difference(native.index).empty, "unexpected identifier")
    pos = source[list(xy)].to_numpy(float)
    ref = native.loc[source.index, ["x", "y"]].to_numpy(float)
    error = np.max(abs(pos - ref))
    check(np.allclose(pos, ref, rtol=5.1e-6, atol=.0001), f"native coordinate error {error}")
    return error


class Builder:
    def __init__(self, root, output):
        self.root, self.output = root, output
        self.mix = root / "st_issue_resolution_20261201_01/mixture"
        self.computed = root / "st_analysis_compute_20261201_01"
        self.bundle = root / "st_internal_reconciliation_20261201_01/abundance"
        self.old = root / "web_exports/st_analysis_internal_20261201_01"
        if not self.old.exists():
            self.old = root / "st_analysis_internal_20261201_01"
        self.files = {}
        self.all_candidates = []
        self.all_evidence = []
        inventory = self.table(self.bundle / "dataset_entries.tsv")
        self.datasets = inventory[inventory.platform.isin(["Visium", "Visium HD"])]
        self.mask = self.table(self.computed / "dataset_inventory.tsv").set_index("dataset_key")
        self.resources = self.table(self.bundle / "resources.tsv")
        self.features = self.table(self.bundle / "features.tsv")
        self.lineages = self.table(self.mix / "lineage_evidence.tsv")
        self.pooled = self.table(self.mix / "aggregation/pooled_lineage_evidence.tsv")
        self.phases = self.table(self.mix / "aggregation/phase_metrics.tsv")
        self.qc = self.table(self.old / "method_evidence/cohort_validation.tsv").set_index("sample")
        self.ganier = self.table(self.mix / "ganier_validation.tsv")
        self.crosscheck = self.table(self.mix / "cell2location_crosscheck.tsv")
        self.calibration = self.table(self.mix / "lineage_validation.tsv")
        check(self.datasets.dataset_id.is_unique and self.datasets.dataset_key.is_unique, "duplicate datasets")
        check(set(self.datasets.dataset_id) == set(self.lineages.dataset_id), "inventory mismatch")
        # Recheck the pre-specified gates, using the saved unrounded decisions near cutoffs.
        for row in self.calibration.itertuples():
            flag = row.worst_panel_rank >= .65 and row.worst_panel_mae <= .12 and row.worst_absent_false_weight_p90 <= .10
            check(flag == row.calibration_pass, "calibration decision mismatch")
        check(len(self.datasets) == 203, "expected 199 classic and four HD datasets")

    def table(self, path, expected=None):
        key = str(path.relative_to(self.root))
        if key not in self.files:
            self.files[key] = digest(path)
        if expected:
            check(expected == self.files[key], f"source digest mismatch {key}")
        return read(path)

    def source(self, path):
        p = self.root / path
        if str(path).startswith("st_analysis_internal_20261201_01/"):
            p = self.old / Path(path).relative_to("st_analysis_internal_20261201_01")
        return p

    def evaluate(self, obj, row):
        source = self.source(row.matrix_path)
        data = self.table(source, row.matrix_sha256)
        check(len(data) == row.source_data_rows, "matrix row count")
        feat = self.features[self.features.resource_number == row.resource_number].sort_values("value_index_zero_based")
        check(feat.dataset_id.eq(obj.dataset_id).all() and feat.display_name.is_unique, "feature index mismatch")
        kind = "rna" if row.method_family == "relative_rna" else "abundance"
        mask = feat.feature_evidence_pass.eq(1)
        valid = list(feat.loc[mask, "display_name"])
        result = dict(dataset_id=obj.dataset_id, dataset_key=obj.dataset_key, method=row.method,
                      kind=kind, scale=row.spatial_scale, unit=row.value_unit, source_rows=row.unique_source_units,
                      technical_supported=row.row_mask_pass_units, source_path=str(source.relative_to(self.root)),
                      source_sha256=row.matrix_sha256, valid_features=packed(valid), n_valid=len(valid),
                      n_benchmarked=0, mean_worst_mae=np.nan, coordinate_units=row.coordinate_units,
                      evidence_path=str(self.source(row.feature_gate_path).relative_to(self.root)))
        if kind == "rna":
            pooled = row.scope == "pooled"
            s = data["supported" if pooled else "weight_supported"].to_numpy(bool)
            check(s.sum() == row.row_mask_pass_units, "technical mask mismatch")
            columns = [f"RNA_{name}" for name in feat.display_name]
            check(set(columns) == {v for v in data if v.startswith("RNA_")}, "RNA features mismatch")
            check(data.loc[~s, columns].isna().all().all(), "low support weights must be absent")
            w = data.loc[s, columns].to_numpy()
            check(np.isfinite(w).all() and (w >= 0).all() and np.allclose(w.sum(1), 1, atol=1e-5), "bad RNA weights")
            check(((data.signature_genes_detected[s] >= 8) & (data.signature_molecules[s] >= 16)
                   & (data.fit_cosine[s] >= .55 - 1.e-6) & (data.max_split_difference[s] <= .35 + 1.e-6)).all(),
                  "failed fit threshold")
            result.update(median_cosine=data.fit_cosine[s].median(), median_split=data.max_split_difference[s].median())
            e = self.pooled if pooled else self.lineages
            e = e[(e.dataset_id == obj.dataset_id) & (e.method == row.method)].copy()
            check(set(e.lineage) == set(feat.display_name), "lineage evidence coverage")
            if pooled:
                phases = self.phases[(self.phases.dataset_id == obj.dataset_id) & (self.phases.method == row.method)]
                accepted = phases.groupby("lineage").phase_pass.sum().eq(2)
                check(set(accepted[accepted].index) == set(valid), "pooling evidence mismatch")
                ok = e.both_tilings_supported
            else:
                ok = e.calibration_pass & e.marker_support
                check(e.supported.eq(s.sum()).all(), "marker support denominator mismatch")
            check(set(e.lineage[ok]) == set(valid), "feature gate mismatch")
            result["n_benchmarked"] = int((ok & e.human_posterior_supported).sum())
            result["mean_worst_mae"] = e.worst_panel_mae[ok].mean()
            for line in e.itertuples():
                cap = self.calibration[(self.calibration.species == obj.species)
                                       & (self.calibration.method == row.method)
                                       & (self.calibration.lineage == line.lineage)].iloc[0]
                check(line.lineage not in valid or cap.calibration_pass, "failed reference challenge")
                self.all_evidence.append(dict(dataset_id=obj.dataset_id, method=row.method, scale=row.spatial_scale,
                    feature=line.lineage, validated=int(line.lineage in valid), calibration=int(cap.calibration_pass),
                    worst_rho=cap.worst_panel_rank, worst_mae=cap.worst_panel_mae,
                    absent_false_weight_p90=cap.worst_absent_false_weight_p90,
                    marker_rho=line.min_partial_marker_rank if pooled else line.partial_rank_vs_heldout_score,
                    marker_count=np.nan if pooled else line.heldout_gene_count,
                    posterior_corroboration=int(line.human_posterior_supported), source=result["evidence_path"]))
        elif row.method_family == "project_posterior":
            q = self.qc.loc[obj.sample]
            check(q.convergence_screen and q.spots == row.unique_source_units, "project validation failed")
            check(q.gene_reconstruction_spearman >= .9 and q.spot_reconstruction_spearman >= .9, "poor reconstruction")
            result.update(gene_rho=q.gene_reconstruction_spearman, spot_rho=q.spot_reconstruction_spearman,
                          adipocyte_caution_spots=int(q.candidate_unsupported_adipocyte_spots))
        else:
            check(data.obs_id.equals(data.author_barcode) and len(valid) == 30, "author barcode mismatch")
            cross = self.ganier[self.ganier.dataset_id == obj.dataset_id]
            check(len(cross) == 24 and cross.barcode_matched_all.eq(len(data)).all(), "author match failed")
        return result, data, feat, row

    def build(self, obj):
        group = self.resources[self.resources.dataset_id == obj.dataset_id]
        native = self.table(self.computed / "functional/objects" / obj.dataset_key / "observations.tsv.gz")
        native = native.set_index("obs_id")[["x", "y"]]
        axis = self.mask.loc[obj.dataset_key]
        check(axis.dataset_id == obj.dataset_id and axis.matrix_observations == obj.inventory_native_observations,
              "inventory identity")
        check(native.index.is_unique and len(native) == axis.frozen_mask_eligible, "frozen axis alignment")
        check(np.isfinite(native.values).all(), "invalid native coordinates")
        candidates = [self.evaluate(obj, row) for row in group.itertuples()
                      if row.scope in ("primary", "model_comparison", "pooled")]
        result = choose([item[0] for item in candidates])
        for c, frame, f, r in candidates:
            c["selected"] = int(c is result and c["n_valid"] > 0)
            self.all_candidates.append(c.copy())
        _, frame, feat, row = next(item for item in candidates if item[0] is result)
        path = self.output / "data" / obj.dataset_key
        path.mkdir(parents=True)
        result.update(study=obj.study, species=obj.species, platform=obj.platform,
                      inventory_rows=obj.inventory_native_observations, native_rows=len(native), native_membership_path="", membership_sha256="",
                      public_admission=obj.public_admission)
        valid = json.loads(result["valid_features"])
        names = feat.display_name.to_list()
        fit = split = interval = None
        if row.method_family == "project_posterior":
            check((frame.q05 <= frame.q50).all() and (frame.q50 <= frame.q95).all() and
                  (frame.q05 >= 0).all() and np.isfinite(frame[["q05", "q50", "q95"]]).all().all(),
                  "invalid posterior interval")
            check(len(frame) == row.unique_source_units * len(names), "incomplete posterior")
            meta = frame[["obs_id", "in_v20", "mask_eligible", "v20_x", "v20_y"]].drop_duplicates().set_index("obs_id")
            check(meta.index.is_unique and set(meta.index[meta.in_v20 == 1]) == set(meta.index) & set(native.index),
                  "v20 intersection")
            keep = meta[(meta.in_v20 == 1) & (meta.mask_eligible == 1)]
            result["max_xy_error"] = align_native(keep, native, ("v20_x", "v20_y"))
            def pivot(column):
                return frame.pivot(index="obs_id", columns="cell_type", values=column).reindex(
                    index=native.index, columns=names)
            weights = pivot("q50")
            supported = native.index.isin(keep.index)
            # Require marginal interval separation as an extra heuristic, not a posterior probability.
            order = np.argsort(-weights.to_numpy(), axis=1, kind="stable")
            lower = np.take_along_axis(pivot("q05").to_numpy(), order[:, :1], axis=1)[:, 0]
            upper = np.take_along_axis(pivot("q95").to_numpy(), order[:, 1:], axis=1).max(axis=1)
            interval = lower > upper
            coords = native
            reason = (f"Project cell2location prior 10. All fits passed convergence checks. Gene and spot "
                      f"reconstruction rho {result['gene_rho']:.3f} and {result['spot_rho']:.3f}. "
                      "Use matched, mask-eligible posterior medians only. The panel lacks adipocytes. "
                      f"{result['adipocyte_caution_spots']} source spots flagged for possible adipocyte signal.")
        else:
            pooled = row.spatial_scale in ("connected_visium_pool", "grid32um")
            frame = frame.set_index("pool_id" if row.scope == "pooled" else "obs_id")
            check(frame.index.is_unique and len(frame) == row.unique_source_units, "non-unique coordinate axis")
            if pooled:
                hd = row.spatial_scale == "grid32um"
                membership = self.table(self.source(row.native_membership_path))
                membership = membership.set_index("source_bin" if hd else "obs_id")["grid32_id" if hd else "pool_phase0"]
                check(membership.index.is_unique and set(membership.index) == set(native.index), "native membership")
                membership = membership.reindex(native.index)
                check(set(membership.dropna()) == set(frame.index), "unmatched pool")
                if hd:
                    parts = native.index.str.extract(r"^s_008um_(\d+)_(\d+)-1$").astype(int) // 4
                    expected = "grid32_" + parts[0].astype(str) + "_" + parts[1].astype(str)
                    check(np.array_equal(expected, membership), "incorrect HD coordinate membership")
                counts = membership.value_counts().reindex(frame.index)
                check(np.array_equal(counts, frame["native_units" if hd else "native_members"]), "pool size")
                coords = native.groupby(membership, sort=False).mean().reindex(frame.index)
                result["max_xy_error"] = align_native(frame, coords)
                result["native_members"] = int(counts.sum())
                mpath = path / "membership.tsv.gz"
                write(pd.DataFrame(dict(native_id=native.index, obs_id=membership.values)), mpath)
                result.update(native_membership_path=str(mpath.relative_to(self.output)), membership_sha256=digest(mpath))
            else:
                result["max_xy_error"] = align_native(frame, native)
                check(len(frame) == len(native), "incomplete native axis")
                coords = native
                frame = frame.reindex(coords.index)
            weights = frame[feat.source_field.to_list()].copy()
            weights.columns = names
            if row.method_family == "author_posterior":
                supported = np.ones(len(frame), dtype=bool)
                reason = ("Study-specific author cell2location estimates. All 30 fields and exact registered "
                          "barcodes matched. Labels summarize dominant marginal q05 signal only. "
                          "No joint posterior or calibrated cell fractions are available.")
            else:
                fit = frame.fit_cosine.to_numpy()
                split = frame.max_split_difference.to_numpy()
                supported = frame["supported" if row.scope == "pooled" else "weight_supported"].to_numpy(bool)
                if not valid:
                    reason = ("No lineage met both reference and spatial marker criteria at any supported scale. "
                              "Exploratory fits are retained separately. No preferred composition or label.")
                else:
                    where = "both pool tilings" if row.scope == "pooled" else "the reporting scale"
                    reason = (f"One NNLS fit. {len(valid)} of {len(names)} lineages passed calibration and "
                              f"held-out markers on {where}, {result['n_benchmarked']} with spatial corroboration. "
                              f"{supported.sum()} of {len(frame)} units passed fit checks. "
                              "Preference ranks supported lineages, corroboration, coverage, then calibration error.")
        check(supported.sum() == row.row_mask_pass_units, "unexpected supported rows")
        if not valid:
            supported = np.zeros(len(weights), dtype=bool)
            result["method"] = "none"
        weights.loc[~supported, :] = np.nan
        flags = label(weights, supported, valid, result["kind"], fit, split, interval)
        output = coords.copy()
        output.index.name = "obs_id"
        output = output.assign(**flags).join(weights, validate="one_to_one").reset_index()
        wpath = path / "weights.tsv.gz"
        write(output, wpath)
        resolved = output.label.ne("unresolved")
        result.update(weight_columns=packed(names), rows=len(weights), supported=int(supported.sum()),
                      resolved=int(resolved.sum()), path=str(wpath.relative_to(self.output)), sha256=digest(wpath),
                      status="supported" if valid else "no_validated_lineage", reason=reason,
                      mixed=int(output.label_confidence.eq("mixed").sum()),
                      uncertain=int(output.label_confidence.eq("uncertain").sum()),
                      unvalidated_leader=int(output.label_confidence.eq("unvalidated_leader").sum()))
        return result

    def run(self):
        rows = []
        for obj in self.datasets.itertuples():
            try:
                rows.append(self.build(obj))
            except Exception as exc:
                raise RuntimeError(obj.dataset_id) from exc
            if len(rows) % 25 == 0:
                print("processed", len(rows), flush=True)
        index = pd.DataFrame(rows)
        check(len(index) == 203 and index.dataset_id.is_unique, "incomplete selection")
        write(pd.DataFrame(self.all_candidates), self.output / "candidates.tsv")
        write(pd.DataFrame(self.all_evidence), self.output / "lineages.tsv")
        write(pd.DataFrame(list(self.files.items()), columns=["path", "sha256"]), self.output / "sources.tsv")
        write(index, self.output / "index.tsv")
        print(index.groupby(["method", "scale"]).agg(objects=("dataset_id", "size"), rows=("rows", "sum"),
                                                    supported=("supported", "sum"), resolved=("resolved", "sum")))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("st_root", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    check(not (args.output / "data").exists(), "use a fresh output directory")
    Builder(args.st_root, args.output).run()
