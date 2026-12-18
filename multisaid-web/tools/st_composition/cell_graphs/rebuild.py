"""Rebuild only the mouse Xenium products dependent on scSAID level-1 labels.

Run on the original compute host with the same numerical environment as the
community analyses. The six frozen expression matrices and domain calls,
the original isodepth axes and the LR universe per slide are never changed.
"""
import argparse
import csv
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile

import h5py
import numpy as np
import pandas as pd
import scipy
import sklearn
from scipy import sparse


def sha(path):
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def load(path):
    return pd.read_csv(path, sep="\t", keep_default_na=False, dtype={"obs_id": str})


def require(ok, msg):
    if not ok:
        raise ValueError(msg)


def graph_types(labels):
    values = labels.to_numpy(dtype=str).astype(object)
    values[labels.str.lower().isin(["", "na", "nan", "unresolved", "unknown", "unassigned", "doublet"]).to_numpy()] = "unassigned"
    return values


def indexed(path, ids):
    a = load(path).set_index("obs_id", verify_integrity=True)
    require(len(a) == len(ids) and ids.isin(a.index).all(), str(path) + " ID set mismatch")
    return a.loc[ids]


def gradient(old, output, labels):
    axis = load(old / "axis.tsv.gz")
    ids = pd.Index(axis.obs_id)
    require(ids.is_unique and ids.isin(labels.index).all(), "Invalid isodepth labels")
    b = axis.bin_index.to_numpy()
    t = labels.loc[ids].replace({"": "unresolved"}).to_numpy()
    counts = pd.crosstab(b, t)
    n = counts.sum(axis=1)
    profile = counts.div(n, axis=0).rename_axis(index="bin_index", columns="cell_type").stack().rename("value").reset_index()
    profile["denominator_n"] = profile.bin_index.map(n)
    profile["metric"] = "Proportion of cells in bin, unresolved retained. Corrected mouse scSAID level 1."
    profile = profile[profile.denominator_n >= 5]
    prev = load(old / "celltype_gradient.tsv.gz")
    require(profile.groupby("bin_index").denominator_n.first().equals(
            prev.groupby("bin_index").denominator_n.first()), "Gradient denominator changed")
    require(np.allclose(profile.groupby("bin_index").value.sum(), 1), "Incomplete proportions")
    com.tab(output, "celltype_gradient", profile)
    return int(n[n >= 5].sum())


def prepare(row):
    k = row.dataset_key
    source = Path(row.object_path)
    require(sha(source) == row.release_sha256, "H5AD digest mismatch")
    old = calc / "communities/samples" / k
    old_meta = json.loads((old / "receipt.json").read_text())
    require(old_meta["label_source"] == "scsaid_labels / scsaid_level_1", "Unexpected reference")
    old_obs = load(old / "observations.tsv.gz")
    ids = pd.Index(old_obs.obs_id)
    labels = indexed(catalog / "data" / k / "scsaid_labels.tsv.gz", ids)
    old_t = graph_types(labels.scsaid_level_1)
    require(np.array_equal(old_t, old_obs.label), "Frozen label mismatch")
    with h5py.File(source) as h:
        o = h["obs"]
        idx = pd.Index(com.field(o, o.attrs["_index"]).astype(str))
        require(idx.equals(ids), "Input order differs from the historical graph")
        xy = h["obsm/spatial"][:, :2]
        require(np.allclose(xy, old_obs[["x", "y"]].to_numpy()), "Historical x/y mismatch")
    # Make nearest-neighbour graph before filtering any labels, never on a selected subset.
    a, b, d = com.edge_arrays(xy)
    keep = (old_t[a] != "unassigned") & (old_t[b] != "unassigned")
    with np.load(old / "graph.npz") as saved:
        require(np.array_equal(a[keep], saved["u"]) and np.array_equal(b[keep], saved["v"])
                and np.array_equal(d[keep].astype("float32"), saved["distance"]), "Old graph did not reproduce")
    print("Reproduced", row.dataset_id, len(ids), len(d), int(keep.sum()), flush=True)
    return ids, xy, (a, b, d), old_t, keep, old_meta


def verify_cci(work, old, types, u, v):
    actual = load(work / "lr_tested.tsv.gz")
    p = ["ligand", "receptor", "ligand_detected_units", "receptor_detected_units"]
    require(actual[p].equals(load(old / "lr_tested.tsv.gz")[p]), "LR panel or detection changed")
    scores = load(work / "cci.tsv.gz")
    require(actual.candidate_directed_edges.sum() == scores.candidate_pairs.sum(), "CCI event totals differ")
    # Independently reproduce every role-pair denominator and weighted sum from the released sparse LR subset.
    depth = np.load(work / "library_totals.npy")
    x = sparse.load_npz(work / "lr_raw_counts.npz")
    genes = list(load(work / "lr_genes.tsv.gz").gene)
    src = np.r_[u, v]
    dst = np.r_[v, u]
    labels, type_index = np.unique(types, return_inverse=True)
    width = len(labels)
    lookup = type_index[src] * width + type_index[dst]
    denominators = np.bincount(lookup, minlength=width ** 2)
    for a, b in actual[["ligand", "receptor"]].itertuples(index=False, name=None):
        left = x[:, genes.index(a)].toarray().ravel().astype(float)
        right = x[:, genes.index(b)].toarray().ravel().astype(float)
        n = np.bincount(type_index)
        allowed = (n >= 5) & (labels != "unassigned")
        li = allowed & (10 * np.bincount(type_index, weights=left > 0) >= n)
        re = allowed & (10 * np.bincount(type_index, weights=right > 0) >= n)
        valid = li[type_index[src]] & re[type_index[dst]] & (left[src] > 0) & (right[dst] > 0)
        signal = np.sqrt(np.log1p(1e4 * left / depth)[src[valid]] * np.log1p(1e4 * right / depth)[dst[valid]])
        hits = np.bincount(lookup[valid], minlength=width ** 2)
        sums = np.bincount(lookup[valid], weights=signal, minlength=width ** 2)
        subset = scores[(scores.ligand == a) & (scores.receptor == b)]
        require(len(subset) == np.count_nonzero(hits), "Missing CCI combinations")
        for r in subset.itertuples():
            z = list(labels).index(r.sender_label) * width + list(labels).index(r.receiver_label)
            require(r.candidate_pairs == hits[z] and r.neighbor_pairs == denominators[z] and
                    np.isclose(r.score, sums[z] / denominators[z], rtol=2e-6, atol=1e-10), "CCI mismatch")
    return len(scores), int(scores.candidate_pairs.sum())


def generate(row, tmp, inputs, ix):
    ids, xy, (a, b, d), old_t, prior, meta = inputs
    k = row.dataset_key
    old = calc / "communities/samples" / k
    label_file = root / "cells/data" / k / "scsaid_labels.tsv.gz"
    work = tmp / "samples" / k
    work.mkdir(parents=True)
    corrected = indexed(label_file, ids)
    require(np.allclose(corrected[["v20_x", "v20_y"]].to_numpy(), xy), "Revised label coordinates differ")
    raw = corrected.scsaid_level_1
    t = graph_types(raw)
    allow = t != "unassigned"
    typed = allow[a] & allow[b]
    u, v = a[typed], b[typed]
    xy_d = d[typed]
    deg = np.bincount(np.r_[u, v], minlength=len(ids))
    require(len(u) >= 10 and len(set(t[allow])) >= 2, "Insufficient cell classes or edges")
    np.savez_compressed(work / "graph.npz", u=u.astype("int32"), v=v.astype("int32"), distance=xy_d.astype("float32"))
    com.tab(work, "observations", pd.DataFrame({"obs_id": ids, "x": xy[:, 0], "y": xy[:, 1], "label": t}))
    offset = np.cumsum(allow) - 1
    com.neigh(work, t[allow], offset[u], offset[v], np.random.default_rng(1881 + ix))
    pairs = load(work / "neighborhood.tsv.gz")
    require(pairs.edges.sum() == len(u), "Neighborhood edge count")
    names, code = np.unique(t, return_inverse=True)
    method = other.niche(work, np.eye(len(names))[code], u, v, names, False)
    require(not method.startswith("unavailable"), method)
    groups = load(work / "niche_assignments.tsv.gz")
    sel = groups.row_index.to_numpy()
    require(np.array_equal(sel, np.flatnonzero(deg >= 2)) and
            np.array_equal(groups.n_neighbors, deg[sel]), "Niche support")
    fractions = load(work / "niche_composition.tsv.gz")
    require(np.allclose(fractions.groupby("niche").fraction.sum(), 1), "Niche sums")
    for item in fractions.itertuples():
        mask = groups.niche.to_numpy() == item.niche
        require(mask.sum() == item.observations and (t[sel[mask]] == item.cell_type).sum() == item.mapped_cells,
                "Niche cell type count")
    # Original marker code performs cell-type-stratified CP10k contrasts on the matched cells only.
    (work / "receipt.json").write_text(json.dumps({q:meta[q] for q in ("expression_source", "integer_count_like")}))
    assay_markers.here = tmp
    assay_markers.markers(row)
    marker = load(work / "niche_marker_preview.tsv.gz")
    for item in marker.drop_duplicates(["niche","cell_type_scope"]).itertuples():
        hit = t[sel] == item.cell_type_scope
        chosen = groups.niche.to_numpy() == item.niche
        require((hit & chosen).sum() == item.selected_observations and
                (hit & ~chosen).sum() == item.other_observations, "Marker contrast")
    require((marker.difference_log2_1p_cp10k > 0).all() and
            marker.groupby(["niche", "cell_type_scope"]).size().max() <= 25, "Invalid marker selection")
    # Keep the previously curated panel including the pre-existing expanded mouse screen.
    expanded = fix / "spatial/objects" / k / "full_lr"
    lr_source = expanded if expanded.is_dir() else old
    with h5py.File(row.object_path) as h:
        X = com.csr(h[meta["expression_source"]])
        var = h["var"]
        genes = com.field(var, var.attrs["_index"]).astype(str)
        if "feature_types" in var:
            ok = com.field(var, "feature_types") == "Gene Expression"
            if ok.any():
                X = X[:, ok]
                genes = genes[ok]
        require(np.array_equal(X.sum(1).A1, np.load(lr_source / "library_totals.npy")), "Count totals changed")
        tested = com.cci(work, X, genes, t, u, v, species="mouse", full_mouse=expanded.is_dir())
    event_rows, events = verify_cci(work, lr_source, t, u, v)
    points_file = calc / "comparison/objects" / k / "region_points.tsv.gz"
    points = pd.read_csv(points_file, sep="\t", dtype=str, keep_default_na=False)
    require(points.obs_id.is_unique and set(points.obs_id) == set(ids), "ROI barcode set changed")
    points["scsaid_level_1"] = raw.loc[points.obs_id].to_numpy()
    com.tab(work, "region_points", points)
    grad_folders = [calc / "isodepth/objects" / k]
    grad_folders.extend((fix / "spatial/objects" / k / "component_axes").glob("block_*"))
    accepted = [p for p in grad_folders if (p / "celltype_gradient.tsv.gz").is_file()]
    require(len(accepted) <= 1, "Unexpected multiple gradient axes")
    g_n = gradient(accepted[0], work, raw) if accepted else None
    sources = [label_file, points_file, old / "graph.npz", old / "observations.tsv.gz",
               lr_source / "lr_tested.tsv.gz", catalog / "data" / k / "scsaid_labels.tsv.gz",
               calc / "communities/refs/cellchat_mouse_single_gene.tsv"]
    sources.extend(p / "axis.tsv.gz" for p in accepted)
    result = dict(dataset=row.dataset_id, key=k, seed=1881+ix, native=len(ids), mapped=int(allow.sum()),
                  unresolved=int((~allow).sum()), changed=int((old_t != t).sum()),
                  old_mapped=int((old_t != "unassigned").sum()), old_edges=int(prior.sum()),
                  shared_edges=int((prior & typed).sum()), edges=len(u), endpoints=int((deg > 0).sum()),
                  niche=len(sel), niche_classes=int(groups.niche.nunique()), method=method,
                  marker_rows=len(marker), neighbor_rows=len(pairs), lr_pairs=tested,
                  cci_rows=event_rows, events=events, full_mouse=expanded.is_dir(),
                  gradient_n=g_n, gradient_source=(accepted[0].name if accepted else None),
                  old_niche=len(load(old / "niche_assignments.tsv.gz")),
                  old_cci_rows=len(load(lr_source / "cci.tsv.gz")),
                  old_events=int(load(lr_source / "lr_tested.tsv.gz").candidate_directed_edges.sum()),
                  labels={str(k): int(v) for k,v in raw.value_counts().items()},
                  raw_sha256=row.release_sha256,
                  input_sha256={str(p.relative_to(base)): sha(p) for p in sources},
                  code_sha256={Path(p).name:sha(Path(p)) for p in [__file__,com.__file__,other.__file__,assay_markers.__file__]},
                  environment={"numpy": np.__version__, "scipy": scipy.__version__,
                               "sklearn": sklearn.__version__, "pandas":pd.__version__})
    (work / "receipt.json").write_text(json.dumps(result, indent=2, sort_keys=True))
    digest = "".join(sha(p)+"  "+p.name+"\n" for p in sorted(work.iterdir()))
    (work / "SHA256SUMS").write_text(digest)
    print(row.dataset_id, result["mapped"], result["edges"], method, tested, event_rows, events, flush=True)
    return work


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path, help="Independent version directory below ST")
    parser.add_argument("--verify-old-graph", action="store_true")
    parser.add_argument("--index", type=int, choices=range(1, 7))
    args = parser.parse_args()
    root = args.root.resolve()
    base = root.parent
    project = base / "st_persistence_20261203_01/project"
    calc = project / "st_analysis_compute_20261201_01"
    catalog = project / "st_analysis_internal_20261201_01"
    fix = project / "st_issue_resolution_20261201_01"
    os.environ["ST_CATALOG"] = str(catalog)
    sys.path.insert(0, str(calc / "communities"))
    import community as com
    import other
    import assay_markers

    datasets = com.datasets[com.datasets.study.isin(["GSE295061", "GSE320484"])]
    require(len(datasets) == 6 and (datasets.platform == "Xenium").all(), "Unexpected study set")
    out = root / "cell_graphs/data"
    out.mkdir(parents=True, exist_ok=True)
    for index, (ix, row) in enumerate(datasets.iterrows(), start=1):
        if args.index and args.index != index:
            continue
        dest = out / row.dataset_key
        if not args.verify_old_graph:
            require(not dest.exists(), "Refusing to replace an existing result")
        inputs = prepare(row)
        if not args.verify_old_graph:
            with tempfile.TemporaryDirectory(dir=out) as tmp:
                generated = generate(row, Path(tmp), inputs, ix)
                generated.rename(dest)
