"""Client for immutable MultiSAID artifact manifests."""

import hashlib
import json
import os
import re
import tempfile
from pathlib import Path
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, build_opener

__all__ = ["list_artifacts", "download"]


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


_opener = build_opener(_NoRedirect())


def _check_url(url):
    parts = urlsplit(url)
    local = parts.scheme == "http" and parts.hostname in {"localhost", "127.0.0.1", "::1"}
    if (parts.scheme != "https" and not local) or not parts.hostname or parts.username is not None or not parts.path.strip("/"):
        raise ValueError("Use an HTTPS artifact manifest URL with a path or an HTTP loopback URL")


def _manifest(manifest_url):
    _check_url(manifest_url)
    with _opener.open(manifest_url, timeout=60) as response:
        payload = response.read(16 * 1024 * 1024 + 1)
        if len(payload) > 16 * 1024 * 1024:
            raise ValueError("Manifest exceeds 16 MiB")
    manifest = json.loads(payload)
    if not isinstance(manifest, dict):
        raise ValueError("Invalid MultiSAID manifest")
    release = manifest.get("release")
    records = manifest.get("artifacts")
    if manifest.get("schema_version") != "1" or not isinstance(release, str) or not release or not isinstance(records, list):
        raise ValueError("Invalid MultiSAID manifest fields")
    by_id = {}
    for row in records:
        if not isinstance(row, dict):
            raise ValueError("Invalid artifact record")
        path = row.get("path")
        artifact_id = row.get("id")
        size = row.get("bytes")
        digest = row.get("sha256")
        if (
            not isinstance(artifact_id, str) or not artifact_id or artifact_id in by_id
            or not isinstance(path, str)
            or not all(
                segment not in {".", ".."} and re.fullmatch(r"[A-Za-z0-9_.-]+", segment)
                for segment in path.split("/")
            )
            or type(size) is not int or not 0 <= size < 2**53
            or not isinstance(digest, str) or not re.fullmatch(r"[0-9a-f]{64}", digest)
        ):
            raise ValueError(f"Invalid artifact entry: {artifact_id!r}")
        by_id[artifact_id] = row
    return by_id


def list_artifacts(manifest_url):
    """Return artifact records with IDs, relative paths, byte sizes and SHA-256 values."""
    return list(_manifest(manifest_url).values())


def download(manifest_url, artifact_id, destination):
    """Download and verify an artifact before publishing it at a new local path."""
    row = _manifest(manifest_url)[artifact_id]
    destination = Path(destination)
    if os.path.lexists(destination):
        raise FileExistsError(destination)
    url = urljoin(manifest_url, row["path"])
    checksum = hashlib.sha256()
    size = 0
    with tempfile.TemporaryDirectory(dir=destination.parent, prefix=".multisaid-") as work:
        pending = Path(work) / "artifact"
        with _opener.open(url, timeout=60) as response, pending.open("wb") as output:
            for chunk in iter(lambda: response.read(1 << 20), b""):
                size += len(chunk)
                if size > row["bytes"]:
                    raise ValueError(f"Byte count exceeds manifest for {artifact_id}")
                checksum.update(chunk)
                output.write(chunk)
        if size != row["bytes"] or checksum.hexdigest() != row["sha256"]:
            raise ValueError(f"Size or SHA-256 mismatch for {artifact_id}")
        os.link(pending, destination)
    return destination
