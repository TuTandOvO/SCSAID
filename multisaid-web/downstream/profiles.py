"""Read measured TSS profiles from the December 2026 sealed HDF5 release."""

import csv
import hashlib
from functools import lru_cache

import h5py
import numpy as np

HEAT_POSITIONS = [
    -3000,
    -2500,
    -2000,
    -1500,
    -1000,
    -750,
    -500,
    -250,
    0,
    250,
    500,
    750,
    1000,
    1500,
    2000,
    2500,
    3000,
]


@lru_cache(maxsize=6)
def heat_manifest(path, mtime):
    return {name: sha for sha, name in (line.split(None, 1) for line in path.read_text().splitlines())}


def read_table(path):
    with path.open(encoding="utf-8", newline="") as stream:
        return list(csv.DictReader(stream, delimiter="\t"))


@lru_cache(maxsize=4)
def gene_names(file):
    names = read_table(file)
    lookup = {}
    for i, row in enumerate(names):
        for name in {row["gene_id"], row["version"], row["symbol"]}:
            lookup.setdefault(name, []).append(i)
    return names, lookup


def numbers(values):
    return [float(x) if np.isfinite(x) else None for x in values]


class Profiles:
    def __init__(self, root, require=lambda paths: None, heat_root=None):
        self.root = root
        self.require = require
        self.heat_root = heat_root
        self.records = {}
        targets = {x["id"]: x["target"] for x in read_table(root / "tss/Histone.tsv")}
        for row in read_table(root / "review/tss_index.tsv"):
            if row["branch"] in {"extra", "historical_only"}:
                continue
            key = row["library"]
            library = key[:-6] if key.endswith("_dedup") else key
            mod = row["module"]
            info = dict(
                module=mod,
                library=library,
                study=row["study"],
                build=row["build"],
                genes=int(row["genes"]),
                branch=row["branch"],
                scope="internal",
                status="HOLD",
                target=targets.get(library, ""),
                version=key,
                unit="insertions per million retained insertions"
                if mod == "ATAC"
                else "mean covered-base CPM",
            )
            if (mod, library) in self.records:
                raise ValueError("Duplicate preferred TSS version")
            self.records[mod, library] = info

    def catalog(self, module):
        return [x for (m, _), x in self.records.items() if m == module]

    def query(self, module, params):
        info = self.records.get((module, params.get("library", "")))
        if not info:
            raise KeyError("Library has no preferred TSS profile")
        grid = params.get("grid", "curve")
        if grid not in {"curve", "heat"}:
            raise ValueError("Choose the curve or heat grid")
        positions = list(range(-3000, 3001, 150)) if grid == "curve" else HEAT_POSITIONS
        window = int(params.get("window", 3000))
        if not 50 <= window <= 3000:
            raise ValueError("TSS window must be between 50 and 3000 bp")
        positions = [p for p in positions if abs(p) <= window]
        raw_genes = list(dict.fromkeys(s.strip() for s in params.get("genes", "").split(",") if s.strip()))
        if len(raw_genes) > 40 or any(len(g) > 96 for g in raw_genes):
            raise ValueError("At most 40 exact symbols or stable gene IDs")
        gene_set = params.get("set", "all")
        if gene_set not in {"all", "coding"}:
            raise ValueError("Gene set must be all or coding")
        key, build = info["version"], info["build"]
        folder = self.root / "tss/demo3kb" / module
        out = dict(
            info,
            positions=positions,
            series=[],
            unmatched=[],
            method="Strand-aligned gene TSS, 100 bp bins. Missing coverage is retained.",
        )
        if grid == "heat" and not raw_genes:
            if self.heat_root is None:
                raise FileNotFoundError("The gene-set heatmap index has not been staged")
            base = self.heat_root / module
            manifest = base / "SHA256SUMS"
            file = base / (key + ".npz")
            if (
                heat_manifest(manifest, manifest.stat().st_mtime_ns).get(file.name)
                != hashlib.sha256(file.read_bytes()).hexdigest()
            ):
                raise ValueError("Gene-set heatmap failed checksum verification")
            with np.load(file, allow_pickle=False) as data:
                columns = [data["positions"].tolist().index(p) for p in positions]
                lo = 1
                for i, size in enumerate(data[gene_set + "_sizes"]):
                    end = lo + int(size) - 1
                    out["series"].append(
                        dict(
                            name=f"Genes {lo}–{end}",
                            values=numbers(data[gene_set + "_values"][i, columns]),
                            measured=data[gene_set + "_measured"][i, columns].tolist(),
                            genes=int(size),
                        )
                    )
                    lo = end + 1
            out["method"] += (
                " Each row is the mean of one of 40 blocks of genes in reference genomic order."
            )
            return out
        if not raw_genes:
            # The two published aggregate grids have independent measured bins.
            curve_file = folder / (key + ".curve.tsv")
            self.require([curve_file])
            aggregate = read_table(curve_file)
            selected = {
                int(r["offset_bp"]): r
                for r in aggregate
                if r["set"] == ("protein_coding" if gene_set == "coding" else "all")
            }
            available = [p for p in positions if p in selected]
            if not available:
                raise ValueError("No aggregate values on this grid")
            out["positions"] = available
            out["series"].append(
                dict(
                    name=gene_set,
                    values=numbers([float(selected[p]["mean"]) for p in available]),
                    measured=[int(selected[p]["n"]) for p in available],
                )
            )
            return out
        gene_file = self.root / "tss" / (build + ".genes.tsv")
        self.require([gene_file])
        names, lookup = gene_names(gene_file)
        ids = set()
        for g in raw_genes:
            eligible = [
                i for i in lookup.get(g, []) if gene_set == "all" or names[i]["type"] == "protein_coding"
            ]
            if not eligible:
                out["unmatched"].append(g)
            ids.update(eligible)
        idx = sorted(ids)
        if len(idx) > 80:
            raise ValueError("Ambiguous symbols, use stable gene IDs")
        if not idx:
            return out
        bins = (np.array(positions) + 3000) // 50
        matrix = folder / (key + ".h5")
        self.require([matrix])
        with h5py.File(matrix, "r") as h:
            if list(h["gene_id"].asstr()[idx]) != [names[i]["gene_id"] for i in idx]:
                raise ValueError("TSS gene and matrix axes differ")
            if module == "ATAC":
                a = h["insertions"][idx].astype(float)
                z = (a[:, bins] + a[:, bins + 1]) * 1e6 / float(h.attrs["denominator"])
            else:
                weights = h["covered_bp"][idx].astype(float)
                weighted = np.nan_to_num(h["mean_CPM"][idx].astype(float)) * weights
                n = weights[:, bins] + weights[:, bins + 1]
                z = np.divide(
                    weighted[:, bins] + weighted[:, bins + 1], n, out=np.full(n.shape, np.nan), where=n > 0
                )
        for i, vector in zip(idx, z):
            row = names[i]
            out["series"].append(
                dict(
                    name=row["symbol"],
                    gene_id=row["gene_id"],
                    chrom=row["chrom"],
                    strand=row["strand"],
                    values=numbers(vector),
                )
            )
        return out
