"""Per-library ATAC accessibility projections and within-library marker rankings."""

import csv
import gzip
import math
from functools import lru_cache
from pathlib import Path

import h5py
import numpy as np
from .profiles import read_table


def records(path):
    with gzip.open(path, "rt", newline="") as f:
        yield from csv.DictReader(f, delimiter="\t")


def optional_number(s):
    try:
        x = float(s)
        return x if math.isfinite(x) else None
    except (TypeError, ValueError):
        return None


@lru_cache(maxsize=3)
def gene_lookup(path):
    result = {}
    for r in records(path):
        for alias in {r["gene_id"], r["symbol"], r["versioned"]}:
            result.setdefault(alias, []).append(
                (int(r["gene_row"]), r["gene_id"], r["symbol"], int(r["activity_peaks"]))
            )
    return result


class Cells:
    def __init__(self, root, require=lambda paths: None):
        self.base = root / "atac"
        self.require = require
        self.samples = {}
        views = {r["id"]: r for r in read_table(self.base / "coordinate_views.tsv")}
        for row in read_table(self.base / "index.tsv"):
            if row["scope"] != "V8" or row["preferred"] != "1":
                continue
            lib = row["id"]
            self.samples[lib] = (row, views[lib])

    def catalog(self):
        return [
            dict(
                library=k,
                study=r["study"],
                build=r["build"],
                version=r["version"],
                cells=int(r["cells"]),
                clusters=list(range(int(r["clusters"]))),
                scope=r["scope"],
                status=r["scientific_status"],
                marker_status=r["marker_status"],
            )
            for k, (r, _) in self.samples.items()
        ]

    def source(self, module, params):
        if module != "ATAC" or params.get("library") not in self.samples:
            raise KeyError("ATAC V8 library not found")
        row, coords = self.samples[params["library"]]
        folder = self.base / "samples" / Path(row["directory"]).name
        return row, coords, folder

    def activity(self, module, params):
        r, coord, folder = self.source(module, params)
        gene = params.get("gene", "").strip()
        self.require([folder / "gene_index.tsv.gz"])
        matched = gene_lookup(folder / "gene_index.tsv.gz").get(gene, [])
        if not matched:
            raise KeyError("Gene absent from this assembly's gene index")
        if len(matched) > 1:
            raise ValueError("Ambiguous symbol. Choose a stable ID: " + ", ".join(m[1] for m in matched))
        idx, gid, symbol, linked = matched[0]
        self.require([folder / "final_cells.tsv.gz", folder / "query.h5"])
        cells = list(records(folder / "final_cells.tsv.gz"))
        depths = np.asarray([float(c["peak_depth"]) for c in cells])
        with h5py.File(folder / "query.h5", "r") as hf:
            if hf["gene_id"].asstr()[idx] != gid or hf["cell_id"].asstr()[:].tolist() != [
                c["cell_id"] for c in cells
            ]:
                raise ValueError("Activity matrix and selected cell or gene identifiers disagree")
            h = hf["activity"]
            start, end = map(int, h["indptr"][idx : idx + 2])
            counts = np.zeros(len(cells), dtype=float)
            counts[h["cell_index"][start:end]] = h["count"][start:end]
        values = np.divide(counts * 10000, depths, where=depths > 0, out=np.full(depths.shape, np.nan))
        if not linked:
            values[:] = np.nan
        coords_path = Path(coord["view"])
        self.require([self.base / "samples" / coords_path.parent.name / coords_path.name])
        spatial = (
            {
                x["cell_id"]: x
                for x in records(self.base / "samples" / coords_path.parent.name / coords_path.name)
            }
            if coords_path.name != "final_cells.tsv.gz"
            else None
        )
        coordinate_rows = [(spatial.get(c["cell_id"], {}) if spatial is not None else c) for c in cells]
        visible = [
            i
            for i, v in enumerate(coordinate_rows)
            if optional_number(v.get("UMAP1")) is not None and optional_number(v.get("UMAP2")) is not None
        ]
        cap = min(len(visible), 4000)
        positions = [visible[i] for i in np.linspace(0, len(visible) - 1, cap, dtype=int)] if cap else []
        points = []
        for i in positions:
            c = cells[i]
            v = coordinate_rows[i]
            points.append(
                dict(
                    cell_id=c["cell_id"],
                    x=float(v["UMAP1"]),
                    y=float(v["UMAP2"]),
                    value=optional_number(values[i]),
                    cluster=int(c["cluster"]),
                    label=c["preferred_label"],
                    evidence=c["label_evidence"],
                )
            )
        assignments = np.array([int(c["cluster"]) for c in cells])
        groups = []
        for cluster in np.unique(assignments):
            use = np.isfinite(values) & (assignments == cluster)
            vals = values[use]
            quant = np.quantile(vals, [0.25, 0.5, 0.75]) if len(vals) else [None] * 3
            hist, edges = np.histogram(vals, bins=20) if len(vals) else ([], [])
            groups.append(
                dict(
                    cluster=int(cluster),
                    n=int((assignments == cluster).sum()),
                    measured=len(vals),
                    mean=float(np.mean(vals)) if len(vals) else None,
                    fraction=float((vals > 0).mean()) if len(vals) else None,
                    q1=quant[0],
                    median=quant[1],
                    q3=quant[2],
                    density=[
                        dict(value=float((edges[j] + edges[j + 1]) / 2), count=int(hv))
                        for j, hv in enumerate(hist)
                    ],
                )
            )
        return dict(
            library=r["id"],
            study=r["study"],
            build=r["build"],
            version=r["version"],
            gene=gid,
            symbol=symbol,
            linked_peaks=linked,
            total_cells=len(cells),
            plotted_cells=len(points),
            coordinate_space=coord["space"],
            points=points,
            clusters=groups,
            status=r["scientific_status"],
            unit="counts per 10,000 native peak counts",
            method="Whole peaks intersecting the gene body or its 2 kb upstream region. Values measure accessibility. Cluster summaries use all measured nuclei; points are evenly sampled in source order.",
        )

    def markers(self, module, params, *, complete=False):
        r, coord, folder = self.source(module, params)
        cluster = int(params.get("cluster", "0"))
        limit = int(params.get("limit", "50"))
        offset = int(params.get("offset", "0"))
        fdr = float(params.get("fdr", "1"))
        effect = float(params.get("min_effect", "0"))
        if not (
            0 <= cluster < int(r["clusters"])
            and 1 <= limit <= 500
            and offset >= 0
            and 0 <= fdr <= 1
            and 0 <= effect <= 1
        ):
            raise ValueError("Invalid cluster, fraction, FDR or page")
        columns = [
            "peak_row",
            "chrom",
            "start",
            "end",
            "cluster",
            "fraction_in",
            "fraction_rest",
            "z",
            "p",
            "BH",
        ]
        meta = dict(
            columns=columns,
            library=r["id"],
            study=r["study"],
            build=r["build"],
            version=r["version"],
            status=r["scientific_status"],
            method="Within-library cluster versus other nuclei; descriptive marker ranking. BH is computed on the sealed tested set.",
            offset=offset,
            rows=[],
            total=0,
            next_offset=None,
        )
        fname = folder / "markers.h5"
        if r["marker_status"] in ("not_testable", "not_applicable"):
            meta["reason"] = r["marker_status"]
            return meta
        self.require([fname, folder / "peaks.tsv.gz"])
        with h5py.File(fname, "r") as h:
            key = "C" + str(cluster)
            if key not in h:
                meta["reason"] = "No eligible comparison for this cluster"
                return meta
            block = h[key]
            a = {k: block[k][:] for k in ("z", "p", "selected")}
            a["BH"] = block["q"][:]
            a["fraction_in"] = block["in_detected"][:] / float(block.attrs["n_cluster"])
            a["fraction_rest"] = block["out_detected"][:] / float(block.attrs["n_rest"])
            keep = (a["BH"] <= fdr) & (a["fraction_in"] - a["fraction_rest"] >= effect)
            if params.get("all", "0") != "1":
                keep &= a["selected"].astype(bool)
            rows = np.flatnonzero(keep)
            order = rows[np.argsort(-a["z"][rows], kind="stable")]
            page = order if complete else order[offset : offset + limit]
            peak_ids = h["peak_row"][:][page]
        wanted = set(peak_ids)
        coord_by_id = {}
        if wanted:
            for v in records(folder / "peaks.tsv.gz"):
                if int(v["peak_row"]) in wanted:
                    coord_by_id[int(v["peak_row"])] = v
        for pos, pi in zip(page, peak_ids):
            p = coord_by_id[int(pi)]
            item = {k: optional_number(a[k][pos]) for k in ("fraction_in", "fraction_rest", "z", "p", "BH")}
            item.update(
                peak_row=int(pi),
                chrom=p["chrom"],
                start=int(p["start"]),
                end=int(p["end"]),
                cluster=cluster,
            )
            meta["rows"].append(item)
        meta.update(total=len(order), next_offset=offset + limit if offset + limit < len(order) else None)
        return meta

    def export_markers(self, module, params):
        from .api import tabular

        result = self.markers(module, params, complete=True)
        yield from tabular(result["columns"], result["rows"])
