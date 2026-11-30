#!/usr/bin/env python3
"""Validate one frozen WGBS coverage file and write an immutable bin shard."""

import argparse
import csv
import hashlib
import json
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory


RELEASE = "lzm/WGBS/strict_release_20261120"
MANIFEST_PIN = {
    "human": "27eb14c0d59af3d1a2c1b70294bc8fc9314267cf03d3b7c908a8ade72ba3bd45",
    "mouse": "3ffdc4f5341274c13388c3cc156ef32da18af7bbbe436f2ff560ed03f0ff9039",
}
ASSEMBLIES = {"human": {"hg38": "GRCh38"}, "mouse": {"mm10": "GRCm38"}}


def digest(path):
    result = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(8 << 20), b""):
            result.update(chunk)
    return result.hexdigest()


def pinned(path, expected, size=None):
    if size is not None and path.stat().st_size != size:
        raise ValueError(f"Frozen byte count differs for {path}")
    if digest(path) != expected:
        raise ValueError(f"Frozen SHA-256 differs for {path}")
    return path


def rows(path):
    with path.open(encoding="utf-8", newline="") as handle:
        return list(csv.DictReader(handle, delimiter="\t"))


def library_rows(root):
    records = []
    seen = set()
    for species, fingerprint in MANIFEST_PIN.items():
        manifest = pinned(root / RELEASE / f"{species}_manifest.tsv", fingerprint)
        for row in rows(manifest):
            sample = row["gsm"]
            location = Path(row["coverage"]).resolve(strict=True)
            if (
                row["species"] != species or row["assembly"] not in ASSEMBLIES[species]
                or row["qc_decision"] != "PASS" or not re.fullmatch(r"GSM\d+", sample)
                or sample in seen or not location.is_relative_to(root)
                or location.name not in {f"{sample}.deduplicated.bismark.cov.gz",
                                         f"{sample}.multiple.deduplicated.bismark.cov.gz"}
            ):
                raise ValueError(f"Unexpected archive WGBS library: {sample}")
            seen.add(sample)
            records.append(row)
    if len(records) != 26:
        raise ValueError("Frozen WGBS inventory must contain 26 libraries")
    return records


def scan(root, out, scanner, task):
    libraries = library_rows(root)
    if not 1 <= task <= len(libraries):
        raise ValueError("Task index is outside the frozen WGBS inventory")
    row = libraries[task - 1]
    sample = row["gsm"]
    target = out / sample
    if target.exists() or target.is_symlink():
        raise FileExistsError(target)
    source = pinned(Path(row["coverage"]), row["coverage_sha256"], int(row["coverage_bytes"]))
    before = source.stat()
    with TemporaryDirectory(dir=out, prefix=f".{sample}.") as work:
        stage = Path(work) / "shard"
        stage.mkdir()
        tiles = stage / "tiles.tsv"
        with tiles.open("wb") as handle:
            subprocess.run([str(scanner), str(source)], stdout=handle, check=True)
        after = source.stat()
        signature = lambda st: (st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns)
        if not tiles.stat().st_size or signature(before) != signature(after):
            raise ValueError(f"Empty tiles or archive changed during scan: {sample}")
        receipt = {"sample": sample, "coverage_sha256": row["coverage_sha256"],
                   "tiles_sha256": digest(tiles), "bin_width": 10000, "minimum_depth": 5}
        (stage / "receipt.json").write_text(json.dumps(receipt) + "\n", encoding="utf-8")
        stage.rename(target)
    print(f"{sample}: {tiles.name} {receipt['tiles_sha256']}", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("scanner", type=Path)
    parser.add_argument("task", type=int)
    args = parser.parse_args()
    scan(args.root.resolve(strict=True), args.out.resolve(strict=True), args.scanner.resolve(strict=True), args.task)
