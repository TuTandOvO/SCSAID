"""Prepare missing MA abundance and reused donor designs without modifying the archive."""
import argparse
import csv
import gzip
import hashlib
import itertools
import json
import math
import os
import shutil
import struct
import tempfile
from contextlib import closing
from pathlib import Path

from differential import Differential, open_db, tsv


def digest(path):
    sha = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            sha.update(chunk)
    return sha.hexdigest()


def verified(path, expected):
    if digest(path) != expected:
        raise ValueError(f"Checksum mismatch for {path.name}")


def raw_inputs(rec, archive, reused_root):
    key = rec["id"]
    if rec["module"] == "ATAC" and key.startswith("GSE312129_"):
        if reused_root is None:
            raise ValueError("GSE312129 requires the archived --reused-root directory")
        prefix = key.split("_", 1)[1]
        return reused_root / (prefix + "_all.tsv.gz"), reused_root / (prefix + "_included.tsv")
    folder = "atac_da" if rec["module"] == "ATAC" else "histdiff"
    return archive.root / folder / "results" / key / "tested.tsv.gz", None


def atomic_copy(source, dst):
    dst.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=dst.parent, delete=False) as f:
        tmp = Path(f.name)
        try:
            with source.open("rb") as src:
                shutil.copyfileobj(src, f)
            f.flush()
            os.replace(tmp, dst)
        finally:
            tmp.unlink(missing_ok=True)


def prepare(archive, rec, reused_root, reused_hashes):
    key = rec["id"]
    source, donors = raw_inputs(rec, archive, reused_root)
    if donors:
        expected = reused_hashes[source.name]
        verified(donors, reused_hashes[donors.name])
        atomic_copy(donors, archive.cache / "differential/reused_samples" / (key + ".tsv"))
    else:
        expected = archive.hashes[source.relative_to(archive.root).as_posix()]
    base = archive.side_base(rec)
    values = Path(str(base) + ".f64")
    receipt = Path(str(base) + ".json")
    if receipt.is_file() and values.is_file():
        old = json.loads(receipt.read_text())
        if (old["source_sha256"] == expected and old["database_sha256"] == rec["source_sha256"]
                and old["rows"] == rec["tested"] and old["mean_sha256"] == digest(values)):
            return old
    base.parent.mkdir(parents=True, exist_ok=True)
    verified(source, expected)
    dbpath = archive.db_path(rec)
    verified(dbpath, rec["source_sha256"])
    mean_col = "AveLogCPM" if donors else ("AveExpr" if rec["module"] == "ATAC" else "mean_logCPM")
    cols = ("element", "log2FC_SSc_vs_HC", "p", "FDR") if donors else ("region_id", "logFC", "PValue", "FDR")
    tmp = None
    try:
        with tempfile.NamedTemporaryFile(dir=base.parent, delete=False) as dst, closing(open_db(dbpath)) as db:
            tmp = Path(dst.name)
            source_rows = db.execute("SELECT rowid,region,logFC,p,FDR FROM regions ORDER BY rowid")
            hashed = hashlib.sha256()
            n = 0
            with gzip.open(source, "rt", newline="") as h:
                reader = csv.reader(h, delimiter="\t")
                header = next(reader)
                i, fc, p, q = (header.index(c) for c in cols)
                m = header.index(mean_col)
                for n, pair in enumerate(itertools.zip_longest(source_rows, reader), 1):
                    row, raw = pair
                    if row is None or raw is None or tuple(row) != (n,raw[i],float(raw[fc]),float(raw[p]),float(raw[q])):
                        raise ValueError(f"{key}: inconsistent source statistics at row {n}")
                    abundance = float(raw[m])
                    if not math.isfinite(abundance):
                        raise ValueError(f"{key}: nonfinite abundance at row {n}")
                    data = struct.pack("<d", abundance)
                    dst.write(data)
                    hashed.update(data)
            if n != rec["tested"]:
                raise ValueError(f"{key}: incorrect tested count")
        entry = {"contrast": key, "module": rec["module"], "rows": n, "mean_field": mean_col,
                 "database_sha256": rec["source_sha256"], "source_sha256": expected,
                 "mean_sha256": hashed.hexdigest()}
        os.replace(tmp, values)
        with tempfile.NamedTemporaryFile("w", dir=base.parent, delete=False) as f:
            tmp = Path(f.name)
            json.dump(entry, f, sort_keys=True)
            f.write("\n")
        os.replace(tmp, receipt)
        return entry
    finally:
        if tmp:
            tmp.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("cache", type=Path)
    parser.add_argument("--reused-root", type=Path, help="20261203_110156_CST_ATAC_GSE312129_DA_lypdmv")
    parser.add_argument("--contrast", action="append", help="Prepare selected fitted models (default: all)")
    args = parser.parse_args()
    catalog = Differential(args.archive, args.cache)
    hashes = {}
    if args.reused_root:
        with (args.reused_root / "SHA256SUMS").open() as f:
            for line in f:
                sha, name = line.rstrip("\n").split(None, 1)
                hashes[name.lstrip("*").removeprefix("./")] = sha
    selected = set(args.contrast or (key for _, key in catalog.records))
    if selected - {key for _, key in catalog.records}:
        raise ValueError("Requested contrast not found")
    for (_, key), rec in catalog.records.items():
        if key in selected:
            print(json.dumps(prepare(catalog, rec, args.reused_root, hashes), sort_keys=True), flush=True)


if __name__ == "__main__":
    main()

