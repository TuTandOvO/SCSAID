"""Prepare depth sensitivity arms from pinned, GEO-verified independent libraries."""
import argparse
import csv
import json
import shutil
from pathlib import Path

import h5py
import numpy as np

if __package__:
    from .cicero_hc_inputs import coordinates, descriptor, digest, matrix, require, tsv
else:
    from cicero_hc_inputs import coordinates, descriptor, digest, matrix, require, tsv

PIN = "376026a1576a9cfcc385c79fa71152e1ebff5a31cfbb769d7e75759e48040d01"


def thin(x, cells, depth, seed):
    """Draw from insertion multiplicities, never from nonzero peaks uniformly."""
    y = x.copy()
    require(len(set(cells)) == len(cells) == x.shape[0], "Cell identity error")
    rng = np.random.default_rng(seed)
    for start, end in zip(x.indptr[:-1], x.indptr[1:], strict=True):
        counts = x.data[start:end].astype(np.int64)
        require(counts.sum() >= depth, "Cell below target")
        y.data[start:end] = rng.multivariate_hypergeometric(counts, depth, method="marginals")
    y.eliminate_zeros()
    require(np.all(y.sum(axis=1).A1 == depth) and (y > x).nnz == 0, "Incorrect sample")
    return y


def prepare(source, dest):
    protocol = Path(__file__).with_name("cicero_depth.json")
    require(digest(protocol) == PIN, "Protocol changed")
    design = json.loads(protocol.read_text())
    donor = source.name
    pin = design["source_receipts"][donor]
    receipt = source / "receipt.json"
    require(digest(receipt) == pin, "Original receipt changed")
    r = json.loads(receipt.read_text())
    d, = r["donors"]
    require(d["donor_id"] == donor and d["partition"] == "independent", "Incorrect sample")
    for file in [*r["files"].values(), *d["files"].values()]:
        require(digest(source / file["path"]) == file["sha256"], "Input drift")
    with h5py.File(source / "native.h5ad", "r") as h:
        cells, peaks = [h[key + "/_index"].asstr()[:] for key in ("obs", "var")]
        x = matrix(h["X"], (len(cells), len(peaks)))
    with (source / "cells.tsv").open() as f:
        rows = list(csv.DictReader(f, delimiter="\t"))
    require(np.array_equal(cells, [row["cell_id"] for row in rows]), "Cell axis differs")
    keep = x.sum(axis=1).A1 >= design["target"]
    x, cells = x[keep], cells[keep]
    params = r["parameters"]
    params["max_sample_windows"] = design["max_sample_windows"]
    for arm, seed in {"full": None, **design["seeds"]}.items():
        y = x if seed is None else thin(x, cells, design["target"], seed)
        used, support, lsi = coordinates(y, params)
        require(used.all(), "Cell set changed")
        out = dest / donor / arm
        out.mkdir(parents=True, exist_ok=False)
        for file in r["files"].values():
            shutil.copyfile(source / file["path"], out / file["path"])
        with h5py.File(out / "native.h5ad", "x") as h:
            for key, axis in (("obs", cells), ("var", peaks)):
                h.create_group(key).create_dataset("_index", data=np.asarray(axis, dtype="S"))
            g = h.create_group("X")
            g.attrs["encoding-type"] = "csr_matrix"
            g.attrs["shape"] = np.asarray(y.shape, dtype=np.int32)
            for key in ("indptr", "data", "indices"):
                g.create_dataset(key, data=getattr(y, key), compression="gzip")
        d["files"] = dict(h5ad=descriptor(out / "native.h5ad"),
            cells=tsv(out / "cells.tsv", "cell_id donor_id library_id assembly qc_pass",
                      ((c, donor, d["library_id"], r["assembly"], 1) for c in cells)),
            coordinates=tsv(out / "lsi.tsv", "cell_id "+" ".join(f"component_{k}" for k in range(1, 30)),
                            ((c, *v) for c, v in zip(cells, lsi, strict=True))))
        stats = dict(cells=len(cells), excluded=int((~keep).sum()), supported_peaks=support,
                     insertions=int(y.sum()), nonzeros=int(y.nnz))
        rec = dict(r, parent_receipt_sha256=pin, protocol_sha256=PIN, arm=arm, sampling_seed=seed,
                   count_provenance=r["count_provenance"] + ". " + (
                       design["sampling"] if seed is not None else "Unthinned matched-cell control."),
                   qc_provenance=r["qc_provenance"] + ". At least 1000 primary peak insertions.",
                   partition_provenance=design["purpose"], parent_stats=r["stats"], stats=stats,
                   sampling_numpy=np.__version__)
        path = out / "receipt.json"
        path.write_text(json.dumps(rec, indent=2, sort_keys=True)+"\n")
        print(donor, arm, digest(path), stats, flush=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("source", type=Path)
    p.add_argument("out", type=Path)
    args = p.parse_args()
    prepare(args.source, args.out)
