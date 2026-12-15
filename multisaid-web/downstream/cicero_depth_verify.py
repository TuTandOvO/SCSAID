"""Independently confirm the cell, peak and every insertion constraint for each depth arm."""
import argparse
import hashlib
import json
from pathlib import Path

import h5py
import numpy as np
from scipy import sparse


def check(ok, reason):
    if not ok:
        raise ValueError(reason)


def hash_file(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def read(folder):
    with h5py.File(folder / "native.h5ad", "r") as h:
        x = h["X"]
        m = sparse.csr_matrix((x["data"][:], x["indices"][:], x["indptr"][:]), shape=x.attrs["shape"])
        m.check_format(full_check=True)
        cells = h["obs/_index"][:].tolist()
        peaks = h["var/_index"][:].tolist()
    check(m.has_canonical_format and (m.data > 0).all() and m.dtype.kind in "iu", "Count format")
    check(len(set(cells)) == m.shape[0] == len(cells) and len(set(peaks)) == m.shape[1] == len(peaks),
          "Invalid matrix dimensions or identifiers")
    return m, cells, peaks


def verify(native, prepared):
    protocol = Path(__file__).with_name("cicero_depth.json")
    pin = hash_file(protocol)
    check(pin == "376026a1576a9cfcc385c79fa71152e1ebff5a31cfbb769d7e75759e48040d01", "Protocol mismatch")
    plan = json.loads(protocol.read_text())
    for donor, original_pin in plan["source_receipts"].items():
        base = native / donor
        check(hash_file(base / "receipt.json") == original_pin, "Parent receipt mismatch")
        original = json.loads((base / "receipt.json").read_text())
        check(hash_file(base / "native.h5ad") == original["donors"][0]["files"]["h5ad"]["sha256"],
              "Parent matrix changed")
        raw, cells, peaks = read(base)
        keep = np.flatnonzero(raw.sum(1).A1 >= plan["target"])
        x = raw[keep].astype("int64")
        prior = None
        for arm, seed in {"full": None, **plan["seeds"]}.items():
            sub = prepared / donor / arm
            r = json.loads((sub / "receipt.json").read_text())
            check(r["parent_receipt_sha256"] == original_pin and r["protocol_sha256"] == pin and
                  r["arm"] == arm and r["sampling_seed"] == seed, "Incorrect arm or parent")
            check(hash_file(sub / "native.h5ad") == r["donors"][0]["files"]["h5ad"]["sha256"],
                  "Arm matrix changed")
            y, ids, coords = read(sub)
            check(ids == [cells[i] for i in keep] and coords == peaks and y.shape == x.shape, "Axis changed")
            check(np.diff(y.indptr).min() >= 100 and np.count_nonzero(y.getnnz(0) >= 50) ==
                  r["stats"]["supported_peaks"] and y.nnz == r["stats"]["nonzeros"] and
                  y.sum() == r["stats"]["insertions"], "Coverage mismatch")
            if arm == "full":
                check((x != y).nnz == 0, "Unthinned counts changed")
            else:
                check((y.sum(1).A1 == plan["target"]).all() and (x - y).min() >= 0, "Invalid subsample")
                if prior is not None:
                    check((prior != y).nnz > 0, "Identical subsamples")
                prior = y
            print("VERIFIED", donor, arm, y.shape, y.sum(), y.nnz, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("native", type=Path)
    parser.add_argument("prepared", type=Path)
    args = parser.parse_args()
    verify(args.native, args.prepared)
