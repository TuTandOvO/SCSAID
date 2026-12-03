"""Materialize selected *sealed* files outside the repository, with SHA-256 readback.

The remote path is the 2026-12-03 archive, and --ssh-host can name an existing
SSH configuration entry. This command only reads the source. For a complete
offline preview use --scope runtime and install the prepared SQLite sidecars.
"""

import argparse
import fnmatch
import hashlib
import os
from pathlib import Path
import shlex
import subprocess
import tarfile
import tempfile
from threading import Lock

SEAL = "2bf0fd35c27e25900a5dde78c1ea2cf4e0e1b4fe69ab312ac88583c3f806c2d2"
SOURCE = "/gpfsdata/home/renyixiang/multiSAID/epigenomics_internal_20261203"
METADATA = (
    "preferred_index.tsv",
    "review/*index.tsv",
    "review/study_notes.tsv",
    "tss/*.genes.tsv",
    "tss/Histone.tsv",
    "atac/index.tsv",
    "atac/coordinate_views.tsv",
    "atac_da/design.tsv",
    "histdiff/metadata/*.tsv",
    "tss/demo3kb/*/*.curve.tsv",
    "histdiff/results/*/heatmap.tsv",
    "atac_da/results/*/heatmap_logCPM.tsv",
    "atac_da/reused_views/*/*.tsv",
    "atac_da/reused_views/*.tsv",
    "*final_review.txt",
    "VERIFIED.txt",
    "review/METHODS.txt",
)
RUNTIME = (
    "review/query/*/*.sqlite",
    "tss/demo3kb/*/*.h5",
    "atac/samples/*/query.h5",
    "atac/samples/*/markers.h5",
    "atac/samples/*/final_cells.tsv.gz",
    "atac/samples/*/library_umap.tsv.gz",
    "atac/samples/*/gene_index.tsv.gz",
    "atac/samples/*/peaks.tsv.gz",
)


def ssh_cmd(host, port, control):
    return (
        ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-p", str(port)]
        + (["-S", str(control)] if control else [])
        + [host]
    )


def fetch(root, names, hashes, ssh):
    root.mkdir(parents=True, exist_ok=True)
    requested = set(names)
    if not requested:
        return
    with tempfile.TemporaryFile() as listing:
        listing.write("".join(k + "\n" for k in sorted(requested)).encode())
        listing.seek(0)
        if any(
            not name or name.startswith(("-", "/")) or ".." in Path(name).parts or "\n" in name
            for name in requested
        ):
            raise ValueError("Unexpected archive member name")
        cmd = ssh + ["cd " + shlex.quote(SOURCE) + " && tar -cf - -T -"]
        with subprocess.Popen(cmd, stdin=listing, stdout=subprocess.PIPE) as proc:
            try:
                with tarfile.open(fileobj=proc.stdout, mode="r|") as tape:
                    for member in tape:
                        key = member.name
                        if (
                            key not in requested
                            or not member.isfile()
                            or Path(key).is_absolute()
                            or ".." in Path(key).parts
                        ):
                            raise ValueError("Unexpected member in data transfer")
                        dest = root / key
                        dest.parent.mkdir(parents=True, exist_ok=True)
                        sha = hashlib.sha256()
                        with tempfile.NamedTemporaryFile(dir=dest.parent, delete=False) as out:
                            temp = Path(out.name)
                            try:
                                fp = tape.extractfile(member)
                                for block in iter(lambda: fp.read(1 << 20), b""):
                                    sha.update(block)
                                    out.write(block)
                                out.flush()
                                if sha.hexdigest() != hashes[key]:
                                    raise ValueError("Checksum mismatch: " + key)
                                os.replace(temp, dest)
                            finally:
                                temp.unlink(missing_ok=True)
                        requested.remove(key)
            finally:
                proc.stdout.close()
            if proc.wait() or requested:
                raise RuntimeError("Data transfer incomplete")


def materialize(root, ssh, scope, samples=(), extra=()):
    root.mkdir(parents=True, exist_ok=True)
    manifest = root / "SHA256SUMS"
    if not manifest.exists():
        fetch(root, ["SHA256SUMS"], {"SHA256SUMS": SEAL}, ssh)
    if hashlib.sha256(manifest.read_bytes()).hexdigest() != SEAL:
        raise ValueError("Release manifest differs")
    hashes = {v: k for k, v in (line.split(None, 1) for line in manifest.read_text().splitlines())}
    selection = list(METADATA)
    if scope == "runtime":
        selection.extend(RUNTIME)
    if scope == "samples":
        selection = []
        for sample in samples:
            if not sample.replace("_", "").replace("-", "").isalnum():
                raise ValueError("Invalid library")
            selection.extend(
                p.replace("samples/*/", "samples/" + sample + "/").replace(
                    "/*/*.h5", "/*/" + sample + ".h5"
                )
                for p in RUNTIME
                if p.startswith(("atac/samples/", "tss/"))
            )
    selection.extend(extra)
    names = [
        key
        for key in hashes
        if any(fnmatch.fnmatchcase(key, p) for p in selection) and not valid_file(root / key, hashes[key])
    ]
    fetch(root, names, hashes, ssh)
    return len(names)


def valid_file(path, expected):
    if not path.is_file():
        return False
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest() == expected


class LocalArchive:
    """Verify requested runtime files and optionally fill an isolated loopback cache."""

    def __init__(self, root, ssh=None):
        self.root = Path(root)
        self.ssh = ssh
        manifest = self.root / "SHA256SUMS"
        if not valid_file(manifest, SEAL):
            raise ValueError("Unexpected archive manifest")
        self.hashes = {
            name: sha for sha, name in (line.split(None, 1) for line in manifest.read_text().splitlines())
        }
        self.verified = {}
        self.lock = Lock()

    def require(self, paths):
        with self.lock:
            missing = []
            for path in dict.fromkeys(paths):
                name = path.relative_to(self.root).as_posix()
                if name not in self.hashes:
                    raise FileNotFoundError(name)
                if path.is_file():
                    stat = path.stat()
                    fingerprint = (stat.st_size, stat.st_mtime_ns)
                    if self.verified.get(name) == fingerprint:
                        continue
                    if valid_file(path, self.hashes[name]):
                        self.verified[name] = fingerprint
                        continue
                missing.append(name)
            if missing:
                if not self.ssh:
                    raise FileNotFoundError(missing[0])
                fetch(self.root, missing, self.hashes, self.ssh)
                for name in missing:
                    stat = (self.root / name).stat()
                    self.verified[name] = (stat.st_size, stat.st_mtime_ns)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("destination", type=Path)
    p.add_argument("--ssh-host", required=True)
    p.add_argument("--ssh-port", type=int, default=17953)
    p.add_argument("--control", type=Path)
    p.add_argument("--scope", choices=["metadata", "samples", "runtime"], default="metadata")
    p.add_argument("--sample", action="append", default=[])
    args = p.parse_args()
    count = materialize(
        args.destination, ssh_cmd(args.ssh_host, args.ssh_port, args.control), args.scope, args.sample
    )
    print("New verified archive files:", count)
