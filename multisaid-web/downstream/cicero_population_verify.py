"""Check both candidate groups against the independently frozen whole-skin matrices."""

import argparse
import csv
import gzip
import json
from pathlib import Path

import h5py
import numpy as np
from scipy.sparse import csr_matrix

if __package__:
    from .cicero_hc_inputs import POPULATIONS, digest, require
else:
    from cicero_hc_inputs import POPULATIONS, digest, require

PARENTS = {
    "HC2": "271c287c39f081f024dd53f9a742ae73b9f05e05f67e58751b653d892763d6cc",
    "HC3": "4ee5d1cb20f7990e753a994854d285f00c6ce2292f40bfc990c2918817196279",
}


def read_matrix(path):
    with h5py.File(path, "r") as f:
        x = f["X"]
        counts = csr_matrix(tuple(x[key][:] for key in ("data", "indices", "indptr")),
                            shape=tuple(x.attrs["shape"]))
        counts.check_format(full_check=True)
        require(counts.has_canonical_format and np.all(counts.data > 0), "Invalid sparse counts")
        return f["obs/_index"].asstr()[:], f["var/_index"].asstr()[:], counts


def verify(root, output, donor):
    parent = root / donor
    receipt = parent / "receipt.json"
    require(digest(receipt) == PARENTS[donor], "Whole-skin receipt changed")
    source = json.loads(receipt.read_text())
    library, = source["donors"]
    require(digest(parent / "native.h5ad") == library["files"]["h5ad"]["sha256"], "Parent drift")
    ids, peaks, counts = read_matrix(parent / "native.h5ad")
    rel = f'libraries/{library["library_id"]}/final_cells.tsv.gz'
    require(digest(root / rel) == source["source_hashes"][rel], "Label source drift")
    with gzip.open(root / rel, "rt") as f:
        labels = {r["cell_id"]: r["external_label"] for r in csv.DictReader(f, delimiter="\t")
                  if r["external_source"] == "paired_RNA_candidate"}
    seen = set()
    for group in ("Fibroblast", "Keratinocyte"):
        subset = [i for i, cell in enumerate(ids) if labels.get(cell) == group]
        base = output / group / donor
        r = json.loads((base / "receipt.json").read_text())
        d, = r["donors"]
        require(r["candidate_group"] == group and r["scientific_status"] == "HOLD" and
                r["release_eligible"] is False and r["population_protocol_sha256"] == POPULATIONS and
                r["label_evidence"] == "paired_RNA_candidate" and r["source_hashes"] == source["source_hashes"]
                and d["donor_id"] == donor and d["library_id"] == library["library_id"], "Group provenance drift")
        for key, filename in (("h5ad", "native.h5ad"), ("cells", "cells.tsv"), ("coordinates", "lsi.tsv")):
            require(d["files"][key] == dict(path=filename, sha256=digest(base / filename)), "Input drift")
        for key, filename in (("peaks", "peaks.tsv"), ("genome", "genome.tsv")):
            require(r["files"][key] == source["files"][key] == dict(path=filename, sha256=digest(base / filename)),
                    "Native coordinates changed")
        chosen, axis, y = read_matrix(base / "native.h5ad")
        require(np.array_equal(chosen, ids[subset]) and np.array_equal(axis, peaks) and
                (counts[subset] != y).nnz == 0, "Cell, peak or insertion mismatch")
        require(len(set(chosen)) == len(chosen) and seen.isdisjoint(chosen), "Repeated cell")
        seen.update(chosen)
        supported = int(np.count_nonzero((y > 0).sum(axis=0).A1 >= 50))
        require(supported == r["stats"]["supported_peaks"] and len(chosen) == r["stats"]["modeled_cells"],
                "Support drift")
        with (base / "cells.tsv").open() as f:
            rows = list(csv.DictReader(f, delimiter="\t"))
        require([row["cell_id"] for row in rows] == chosen.tolist() and all(
            row["donor_id"] == donor and row["library_id"] == d["library_id"] and
            row["qc_pass"] == "1" and row["assembly"] == "GRCh38" for row in rows), "Cell manifest mismatch")
        with (base / "lsi.tsv").open() as f:
            next(f)
            coords = list(csv.reader(f, delimiter="\t"))
        require([row[0] for row in coords] == chosen.tolist(), "Coordinate order mismatch")
        lsi = np.array([row[1:] for row in coords], float)
        require(lsi.shape == (len(chosen), 29) and np.allclose(lsi.mean(0), 0, atol=1e-9) and
                np.allclose(lsi.std(0), 1), "Invalid coordinate scaling")
        print("PASS", donor, group, len(chosen), "nuclei", len(axis), "peaks",
              supported, "supported", int(y.sum()), "insertions")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    for sample in PARENTS:
        verify(args.root, args.output, sample)
