"""Cross-check installed Python and R clients against the same release."""

import argparse
import functools
import hashlib
import http.server
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import threading
from urllib.request import urlopen

import multisaid


def main(data=b"feature\tsample\nmiR-21\t42\n"):
    with tempfile.TemporaryDirectory() as work:
        root = Path(work)
        release = root / "release"
        release.mkdir()
        (release / "counts.tsv").write_bytes(data)
        checksum = hashlib.sha256(data).hexdigest()
        artifact = {"id": "counts", "path": "counts.tsv", "sha256": checksum, "bytes": len(data)}
        manifest = {"schema_version": "1", "release": "fixture-v1", "artifacts": [artifact]}
        (release / "manifest.json").write_text(json.dumps(manifest))
        manifest["artifacts"] = [dict(artifact, sha256="0" * 64)]
        (release / "wrong-hash.json").write_text(json.dumps(manifest))
        manifest["artifacts"] = [dict(artifact, path="../counts.tsv")]
        (release / "bad-path.json").write_text(json.dumps(manifest))

        handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=work)
        with http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                base = f"http://127.0.0.1:{server.server_port}/release/"
                verify_python(base, root, data)
                verify_r(base, root, checksum)
            finally:
                server.shutdown()


def verify_python(base, root, data):
    dest = root / "python.tsv"
    good = base + "manifest.json"
    assert [row["id"] for row in multisaid.list_artifacts(good)] == ["counts"]
    assert multisaid.download(good, "counts", dest).read_bytes() == data
    for url, target, error in (
        (base + "wrong-hash.json", root / "bad-py.tsv", ValueError),
        (base + "bad-path.json", root / "bad-py.tsv", ValueError),
        (good, dest, FileExistsError),
    ):
        try:
            multisaid.download(url, "counts", target)
        except error:
            pass
        else:
            raise AssertionError(f"Expected {error} from {url}")
    assert dest.read_bytes() == data and not (root / "bad-py.tsv").exists()


def verify_r(base, root, checksum):
    expression = """
    library(multisaid)
    a <- commandArgs(TRUE)
    good <- paste0(a[[1]], "manifest.json")
    dest <- file.path(a[[2]], "r.tsv")
    bad <- file.path(a[[2]], "bad-r.tsv")
    stopifnot(identical(names(list_artifacts(good)), "counts"))
    download_artifact(good, "counts", dest)
    stopifnot(digest::digest(dest, algo="sha256", file=TRUE, serialize=FALSE) == a[[3]])
    stopifnot(inherits(try(download_artifact(good, "counts", dest), silent=TRUE), "try-error"))
    for (name in c("wrong-hash.json", "bad-path.json")) {
      stopifnot(inherits(try(download_artifact(paste0(a[[1]], name), "counts", bad),
                            silent=TRUE), "try-error"), !file.exists(bad))
    }
    """
    subprocess.run(
        [os.environ.get("MULTISAID_RSCRIPT", "/usr/local/bin/Rscript"), "-e", expression,
         base, str(root), checksum],
        check=True,
    )


def select_artifacts(payload, selected):
    manifest = json.loads(payload)
    files = {row["id"]: row for row in manifest["artifacts"]}
    if not selected or len(set(selected)) != len(selected) or not set(selected) <= files.keys():
        raise ValueError("Supply distinct artifact IDs declared in the frozen manifest")
    return manifest, files


def check_artifact(path, row):
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1 << 20), b""):
            digest.update(block)
    if path.stat().st_size != row["bytes"] or digest.hexdigest() != row["sha256"]:
        raise ValueError(f"Artifact differs from manifest: {row['id']}")


def verify_release_clients(url, source_manifest, selected, downloads):
    payload = source_manifest.read_bytes()
    manifest, files = select_artifacts(payload, selected)
    downloads.mkdir()
    assert multisaid.list_artifacts(url) == manifest["artifacts"]
    for i, key in enumerate(selected):
        target = downloads / f"python-{i}.payload"
        check_artifact(multisaid.download(url, key, target), files[key])
    expression = """
    library(multisaid)
    a <- commandArgs(TRUE)
    records <- list_artifacts(a[[1]])
    expected <- jsonlite::fromJSON(a[[3]], simplifyVector=FALSE)[['artifacts']]
    stopifnot(identical(unname(records), expected))
    stopifnot(identical(names(records), vapply(expected, function(x) x[['id']], '')))
    ids <- a[-seq_len(3)]
    for (i in seq_along(ids)) {
      id <- ids[[i]]
      dest <- file.path(a[[2]], paste0('r-', i - 1L, '.payload'))
      download_artifact(a[[1]], id, dest)
    }
    """
    subprocess.run([os.environ.get("MULTISAID_RSCRIPT", "/usr/local/bin/Rscript"), "-e", expression,
                    url, str(downloads), str(source_manifest), *selected], check=True)
    for i, key in enumerate(selected):
        check_artifact(downloads / f"r-{i}.payload", files[key])
    return {"status": "PASS", "release": manifest["release"], "listed_artifacts_in_both_clients": len(files),
            "package_clients": ["R", "Python"], "manifest_sha256": hashlib.sha256(payload).hexdigest(),
            "byte_verified_in_both_clients": [{"id": key, "sha256": files[key]["sha256"], "bytes": files[key]["bytes"]}
                                              for key in selected]}


def verify_frozen(release, selected):
    """Exercise both clients using the exact release manifest and selected real artifacts."""
    payload = (release / "internal-manifest.json").read_bytes()
    _, files = select_artifacts(payload, selected)
    with tempfile.TemporaryDirectory(prefix="multisaid-frozen-smoke-") as work:
        root = Path(work)
        served = root / "http"
        served.mkdir()
        source_manifest = served / "internal-manifest.json"
        source_manifest.write_bytes(payload)
        for key in selected:
            row = files[key]
            relative = Path(row["path"])
            if relative.is_absolute() or ".." in relative.parts:
                raise ValueError(f"Invalid artifact path in frozen test: {key}")
            path = served / relative
            path.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(release / relative, path)
            check_artifact(path, row)
        handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=served)
        with http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            url = f"http://127.0.0.1:{server.server_port}/internal-manifest.json"
            try:
                return verify_release_clients(url, source_manifest, selected, root / "downloads")
            finally:
                server.shutdown()


def verify_published(url, expected_sha256, selected):
    if not url.startswith("https://"):
        raise ValueError("Use the published HTTPS manifest URL")
    limit = 16 << 20
    with urlopen(url, timeout=60) as response:
        payload = response.read(limit + 1)
    if len(payload) > limit or hashlib.sha256(payload).hexdigest() != expected_sha256:
        raise ValueError("Published manifest differs from the staged manifest")
    with tempfile.TemporaryDirectory(prefix="multisaid-published-smoke-") as work:
        root = Path(work)
        manifest = root / "release-manifest.json"
        manifest.write_bytes(payload)
        return verify_release_clients(url, manifest, selected, root / "downloads")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    sources = parser.add_mutually_exclusive_group()
    sources.add_argument("--fixture", type=Path, help="Local staged artifact to test over loopback")
    sources.add_argument("--frozen", type=Path, help="Local copy of the frozen manifest and selected artifacts")
    sources.add_argument("--published", help="Published HTTPS release manifest URL")
    parser.add_argument("--manifest-sha256", help="Expected SHA-256 of the published manifest")
    parser.add_argument("--artifact-id", action="append", default=[], help="Select a real frozen artifact, repeat as needed")
    args = parser.parse_args()
    if args.published is not None:
        if args.manifest_sha256 is None:
            parser.error("Supply --manifest-sha256 with --published")
        print(json.dumps(verify_published(args.published, args.manifest_sha256, args.artifact_id), indent=2))
    elif args.manifest_sha256 is not None:
        parser.error("Use --published with --manifest-sha256")
    elif args.frozen is not None:
        print(json.dumps(verify_frozen(args.frozen, args.artifact_id), indent=2))
    elif args.artifact_id:
        parser.error("Use --frozen or --published with --artifact-id")
    elif args.fixture is None:
        main()
    else:
        main(args.fixture.read_bytes())
