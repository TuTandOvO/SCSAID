"""Seal an immutable ATAC package release prepared from an explicit table inventory."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile


def build(root, inventory, release):
    root = root.resolve(strict=True)
    if not root.is_dir() or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*", release):
        raise ValueError("Supply a release directory and a valid immutable release ID")
    records = json.loads(inventory.read_text(encoding="utf-8"))
    if not isinstance(records, list) or not records:
        raise ValueError("Expected a nonempty list of artifact records")
    ids, paths = set(), set()
    artifacts = []
    for record in records:
        key, path = record["id"], record["path"]
        if not isinstance(key, str) or not key or key in ids:
            raise ValueError(f"Missing or duplicate artifact ID: {key!r}")
        if (not isinstance(path, str) or path in paths or path == "release-manifest.json"
                or not re.fullmatch(r"[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)*", path)
                or any(part in {".", ".."} for part in path.split("/"))):
            raise ValueError(f"Invalid or duplicate artifact path: {path!r}")
        file = root / path
        if file.resolve(strict=True) != file or not file.is_file():
            raise ValueError(f"Artifact must be a regular file in the release directory: {path}")
        ids.add(key)
        paths.add(path)
        digest = hashlib.sha256()
        size = 0
        with file.open("rb") as source:
            for chunk in iter(lambda: source.read(4 << 20), b""):
                digest.update(chunk)
                size += len(chunk)
        sha = digest.hexdigest()
        if record.get("bytes", size) != size or record.get("sha256", sha) != sha:
            raise ValueError(f"Staged file differs from inventory: {path}")
        artifacts.append(dict(record, bytes=size, sha256=sha))
    # A static release may only expose files declared in the manifest.
    actual = {f.relative_to(root).as_posix() for f in root.rglob("*") if f.is_file() or f.is_symlink()}
    if actual != paths:
        raise ValueError(f"Unexpected or missing files in release: {sorted(actual ^ paths)[:10]}")
    payload = (json.dumps(dict(schema_version="1", release=release,
                               artifacts=sorted(artifacts, key=lambda a: a["id"])),
                          ensure_ascii=False, separators=(",", ":")) + "\n").encode()
    if len(payload) > 16 << 20:
        raise ValueError("Manifest exceeds the clients' 16 MiB limit")
    with tempfile.NamedTemporaryFile(dir=root) as pending:
        pending.write(payload)
        pending.flush()
        os.fchmod(pending.fileno(), 0o644)
        os.link(pending.name, root / "release-manifest.json")
    return {"release": release, "artifacts": len(artifacts),
            "bytes": sum(a["bytes"] for a in artifacts),
            "manifest_sha256": hashlib.sha256(payload).hexdigest()}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("inventory", type=Path)
    parser.add_argument("--release", required=True)
    args = parser.parse_args()
    print(json.dumps(build(args.root, args.inventory, args.release), indent=2))
