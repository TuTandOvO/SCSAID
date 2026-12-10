#!/usr/bin/python3 -I
"""Overlay the approved homepage build onto the active MultiSAID public release."""

import fcntl
import gzip
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import resource
import secrets
import shutil
import signal
import stat
import subprocess
import sys
import tarfile
from tempfile import TemporaryDirectory
import zlib


ROOT = Path("/srv/multisaid")
PUBLIC = ROOT / "public"
RELEASES = PUBLIC / "releases"
CURRENT = PUBLIC / "current"
LOCK = ROOT / ".deployment.lock"
OWNER_UID = 0
HOST = "skin-multisaid.com"
DATA_MANIFEST = "/data/20261125-chromatin-v1/release-manifest.json"

MIB = 1024 * 1024
CHUNK = 64 * 1024
FILE_LIMIT = 8 * MIB
UPLOAD_LIMIT = 16 * MIB
TAR_LIMIT = 32 * MIB
MANIFEST_LIMIT = 16 * 1024
TAR_BLOCK = 512
EMPTY_BLOCK = bytes(TAR_BLOCK)
HEADER = re.compile(rb"deploy ([0-9a-f]{40}) ([0-9a-f]{64})\n")
HEX_DIGEST = re.compile(r"[0-9a-f]{64}")
RELEASE_TARGET = re.compile(r"releases/[A-Za-z0-9][A-Za-z0-9_.-]{0,126}")
BASELINE = ("index.html", "releases/index.html")
FILES = BASELINE + tuple(f"assets/{name}" for name in (
    "home.css", "home.js", "home-atac.css", "home-atac.js", "home-discovery.css",
    "home-discovery.js", "home-evidence.css", "home-omics.css", "home-omics.png",
    "home-epidermal-signaling.webp", "home-skin-cutaway.webp",
    "home-ssc1-histology.webp", "home-ssc1-krt14.webp",
))
MEMBERS = {"manifest.json", *(f"web/{name}" for name in FILES)}
COMMAND_ENV = {"PATH": "/usr/bin:/bin", "LANG": "C"}


class DeploymentError(Exception):
    pass


def verified_directory(path):
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != OWNER_UID or info.st_mode & 0o022:
        raise DeploymentError(f"Unsafe directory: {path}")
    if info.st_mode & 0o005 != 0o005:
        raise DeploymentError(f"Public service cannot read directory: {path}")


def verify_regular(info, path, *, readable=False):
    if not stat.S_ISREG(info.st_mode) or info.st_uid != OWNER_UID or info.st_mode & 0o7022:
        raise DeploymentError(f"Unsafe file: {path}")
    if readable and not info.st_mode & 0o004:
        raise DeploymentError(f"Public service cannot read file: {path}")


def file_digest(path):
    descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(descriptor, "rb") as source:
        info = os.fstat(source.fileno())
        verify_regular(info, path, readable=True)
        if not 0 < info.st_size <= FILE_LIMIT:
            raise DeploymentError(f"Unexpected file size: {path}")
        return sha256(source.read(FILE_LIMIT + 1)).hexdigest()


def receive(source, archive):
    match = HEADER.fullmatch(source.readline(114))
    if match is None:
        raise DeploymentError("Invalid public homepage deployment header")
    commit, expected = (field.decode("ascii") for field in match.groups())
    digest = sha256()
    size = 0
    with archive.open("xb") as destination:
        while block := source.read(min(CHUNK, UPLOAD_LIMIT - size + 1)):
            size += len(block)
            if size > UPLOAD_LIMIT:
                raise DeploymentError("Compressed upload exceeds its size limit")
            digest.update(block)
            destination.write(block)
    if digest.hexdigest() != expected:
        raise DeploymentError("Archive SHA-256 mismatch")
    return commit


def extract(archive, staging):
    digests = {}
    expanded = 0
    with gzip.open(archive, "rb") as source:
        def read(size):
            nonlocal expanded
            block = source.read(min(size, TAR_LIMIT - expanded + 1))
            expanded += len(block)
            if expanded > TAR_LIMIT:
                raise DeploymentError("Archive expands beyond its size limit")
            return block

        while True:
            header = read(TAR_BLOCK)
            if header == EMPTY_BLOCK:
                if read(TAR_BLOCK) != EMPTY_BLOCK:
                    raise DeploymentError("Invalid tar terminator")
                while padding := read(CHUNK):
                    if len(padding) % TAR_BLOCK or any(padding):
                        raise DeploymentError("Invalid bytes after tar terminator")
                break
            if len(header) != TAR_BLOCK or header[257:265] != tarfile.POSIX_MAGIC:
                raise DeploymentError("Expected POSIX ustar file headers")
            member = tarfile.TarInfo.frombuf(header, "ascii", "strict")
            name = member.name
            if member.type != tarfile.REGTYPE or member.linkname or name not in MEMBERS or name in digests:
                raise DeploymentError("Archive contains a disallowed or duplicate member")
            limit = MANIFEST_LIMIT if name == "manifest.json" else FILE_LIMIT
            if not 0 < member.size <= limit:
                raise DeploymentError(f"Invalid file size for {name}")
            output_path = staging / name
            output_path.parent.mkdir(parents=True, exist_ok=True)
            digest = sha256()
            remaining = member.size
            with output_path.open("xb") as output:
                while remaining:
                    block = read(min(CHUNK, remaining))
                    if not block:
                        raise DeploymentError(f"Truncated archive member: {name}")
                    output.write(block)
                    digest.update(block)
                    remaining -= len(block)
            padding_size = (-member.size) % TAR_BLOCK
            if read(padding_size) != bytes(padding_size):
                raise DeploymentError("Invalid tar member padding")
            digests[name] = digest.hexdigest()
    if digests.keys() != MEMBERS:
        raise DeploymentError("Archive omits required public homepage files")
    return digests


def unique_object(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise DeploymentError("Deployment manifest has duplicate keys")
    return result


def validate_hashes(data, paths):
    if (not isinstance(data, dict) or set(data) != set(paths)
            or any(not isinstance(value, str) or not HEX_DIGEST.fullmatch(value) for value in data.values())):
        raise DeploymentError("Invalid deployment manifest hash mapping")


def read_manifest(staging, commit, digests):
    manifest = json.loads((staging / "manifest.json").read_bytes(), object_pairs_hook=unique_object)
    if (not isinstance(manifest, dict) or set(manifest) != {"commit", "baseline", "files"}
            or manifest["commit"] != commit):
        raise DeploymentError("Deployment manifest does not match the requested commit")
    validate_hashes(manifest["baseline"], BASELINE)
    validate_hashes(manifest["files"], FILES)
    for name, expected in manifest["files"].items():
        if digests[f"web/{name}"] != expected:
            raise DeploymentError(f"Archive file SHA-256 mismatch: {name}")
    for name in BASELINE:
        if b'data-release="public-data"' not in (staging / "web" / name).read_bytes():
            raise DeploymentError(f"Expected public-data build markup: {name}")
    return manifest


def release_target():
    info = CURRENT.lstat()
    if not stat.S_ISLNK(info.st_mode) or info.st_uid != OWNER_UID:
        raise DeploymentError("Public current must be an administrator-owned symlink")
    target = os.readlink(CURRENT)
    if not RELEASE_TARGET.fullmatch(target):
        raise DeploymentError("Invalid public release symlink target")
    verified_directory(PUBLIC / target)
    return target


def verify_release_tree(release):
    # Inspect the existing tree before copying. Root-owned baseline symlinks are
    # copied as links, and the fixed overlay parents must be real directories.
    for parent in (release / "assets", release / "releases"):
        verified_directory(parent)
    for directory, folders, files in os.walk(release, followlinks=False):
        path = Path(directory)
        verified_directory(path)
        for name in folders + files:
            child = path / name
            info = child.lstat()
            if stat.S_ISLNK(info.st_mode) and info.st_uid == OWNER_UID:
                continue
            if stat.S_ISDIR(info.st_mode):
                verified_directory(child)
            else:
                verify_regular(info, child, readable=True)


def limit_response():
    resource.setrlimit(resource.RLIMIT_FSIZE, (FILE_LIMIT, FILE_LIMIT))


def curl(path, scratch):
    output = scratch / "smoke-response"
    result = subprocess.run(
        ["/usr/bin/curl", "-q", "--silent", "--show-error", "--fail", "--noproxy", "*",
         "--connect-timeout", "3", "--max-time", "18", "--max-filesize", str(FILE_LIMIT),
         "--proto", "=https", "--resolve", f"{HOST}:8443:127.0.0.1",
         "--output", str(output), "--write-out", "%{http_code}", f"https://{HOST}:8443{path}"],
        cwd="/", env=COMMAND_ENV, stdin=subprocess.DEVNULL, capture_output=True,
        check=True, timeout=20, preexec_fn=limit_response,
    )
    if result.stdout != b"200":
        raise DeploymentError(f"Unexpected public HTTP status at {path}")
    return output.read_bytes()


def smoke_files(expected, scratch):
    for name, digest in expected.items():
        url = "/" if name == "index.html" else "/releases/" if name == "releases/index.html" else f"/{name}"
        if sha256(curl(url, scratch)).hexdigest() != digest:
            raise DeploymentError(f"Public response bytes differ from release: {url}")


def smoke_stable(release, scratch):
    for path, title in (
        ("/browse.jsp", b"scRNA-seq Browse | MultiSAID"),
        ("/download.jsp", b"Download Center | MultiSAID"),
    ):
        if title not in curl(path, scratch):
            raise DeploymentError(f"Unexpected public page at {path}")
    relative = "cross-omics/index.html"
    if sha256(curl("/cross-omics/", scratch)).hexdigest() != file_digest(release / relative):
        raise DeploymentError("Public Cross-omics response differs from release")
    manifest = curl(DATA_MANIFEST, scratch)
    if sha256(manifest).hexdigest() != file_digest(PUBLIC / DATA_MANIFEST.lstrip("/")):
        raise DeploymentError("Public data release manifest differs from its source")


def verify_hashes(release, hashes):
    for name, expected in hashes.items():
        if file_digest(release / name) != expected:
            raise DeploymentError(f"Release SHA-256 mismatch: {name}")


def activate(staging, manifest):
    previous_target = release_target()
    previous = PUBLIC / previous_target
    current_prefix = f"releases/github-home-{manifest['commit']}-"
    fingerprint = sha256(json.dumps(manifest["files"], sort_keys=True).encode("ascii")).hexdigest()
    release_prefix = f"{current_prefix}{fingerprint[:16]}-"
    expected = manifest["files"]
    if previous_target.startswith(current_prefix):
        if not previous_target.startswith(release_prefix):
            raise DeploymentError("The active commit has different public homepage contents")
        verify_hashes(previous, expected)
        smoke_files(expected, staging)
        smoke_stable(previous, staging)
        return previous_target

    verify_release_tree(previous)
    verify_hashes(previous, manifest["baseline"])
    smoke_files(manifest["baseline"], staging)
    smoke_stable(previous, staging)
    staged_release = staging / "candidate"
    shutil.copytree(previous, staged_release, symlinks=True)
    for name in FILES:
        os.replace(staging / "web" / name, staged_release / name)
    verify_hashes(staged_release, expected)

    new_target = release_prefix + secrets.token_hex(6)
    release = PUBLIC / new_target
    new_link, old_link = staging / "next", staging / "rollback"
    new_link.symlink_to(new_target)
    old_link.symlink_to(previous_target)
    moved = False
    try:
        staged_release.rename(release)
        moved = True
        os.replace(new_link, CURRENT)
        smoke_files(expected, staging)
        smoke_stable(release, staging)
    except BaseException:
        if moved:
            try:
                if os.readlink(CURRENT) == new_target:
                    os.replace(old_link, CURRENT)
                    smoke_files(manifest["baseline"], staging)
                    smoke_stable(previous, staging)
                shutil.rmtree(release)
            except (OSError, DeploymentError, subprocess.SubprocessError) as error:
                raise DeploymentError(f"Public homepage rollback requires review: {error}") from error
        raise
    return new_target


def interrupted(signum, _frame):
    raise DeploymentError(f"Deployment interrupted by signal {signum}")


def main():
    if len(sys.argv) != 1 or os.geteuid() != 0:
        raise DeploymentError("Run the installed public homepage receiver as root without arguments")
    os.umask(0o022)
    for signum in (signal.SIGALRM, signal.SIGHUP, signal.SIGINT, signal.SIGTERM):
        signal.signal(signum, interrupted)
    for directory in (ROOT.parent, ROOT, PUBLIC, RELEASES):
        verified_directory(directory)
    flags = os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK
    with os.fdopen(os.open(LOCK, flags, 0o600), "rb") as lock:
        verify_regular(os.fstat(lock.fileno()), LOCK)
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise DeploymentError("Another MultiSAID deployment is active") from error
        with TemporaryDirectory(prefix=".public-home-", dir=PUBLIC) as name:
            staging = Path(name)
            archive = staging / "upload.tar.gz"
            signal.alarm(120)
            try:
                commit = receive(sys.stdin.buffer, archive)
            finally:
                signal.alarm(0)
            digests = extract(archive, staging)
            manifest = read_manifest(staging, commit, digests)
            active = activate(staging, manifest)
    print(f"Deployed MultiSAID public homepage {commit} at {active}", flush=True)


if __name__ == "__main__":
    try:
        main()
    except (DeploymentError, OSError, EOFError, UnicodeError, ValueError, tarfile.TarError,
            zlib.error, subprocess.SubprocessError) as error:
        print(f"Public homepage deployment failed: {error}", file=sys.stderr)
        sys.exit(1)
