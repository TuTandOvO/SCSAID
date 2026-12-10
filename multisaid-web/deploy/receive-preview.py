#!/usr/bin/python3 -I
"""Receive one authenticated private preview upload from the SSH forced command."""

import fcntl
import gzip
from hashlib import sha256
import os
from pathlib import Path
import re
import resource
import shutil
import signal
import stat
import subprocess
import sys
import tarfile
from tempfile import TemporaryDirectory, mkdtemp
from time import sleep
import zlib


ROOT = Path("/srv/multisaid")
SITE = ROOT / "site"
RELEASES = SITE / "releases"
CURRENT = SITE / "current"
GATEWAY = ROOT / "scrna-gateway/scrna_gateway.py"
EVIDENCE = ROOT / "evidence/preview-web"
LOCK = ROOT / ".deployment.lock"
SERVICE = "multisaid-scrna-gateway.service"
COMMAND_ENV = {"PATH": "/usr/bin:/bin", "LANG": "C"}
PREVIEW_URL = "http://127.0.0.1:9189"

MIB = 1024 * 1024
CHUNK = 64 * 1024
UPLOAD_LIMIT = 16 * MIB
TAR_LIMIT = 64 * MIB
FILE_LIMIT = 8 * MIB
GATEWAY_LIMIT = 256 * 1024
TAR_BLOCK = 512
EMPTY_BLOCK = bytes(TAR_BLOCK)
RUNTIME_MEMBER = "runtime/scrna_gateway.py"
HEADER = re.compile(rb"deploy ([0-9a-f]{40}) ([0-9a-f]{64})\n")
RELEASE_TARGET = re.compile(r"releases/[A-Za-z0-9][A-Za-z0-9_.-]{0,126}")
ASSET = re.compile(r"web/assets/[A-Za-z0-9][A-Za-z0-9_-]{0,100}\.(?:css|js|svg|ttf|txt|webp|png|jpe?g|avif|ico|woff2?)")
CHIP_ASSET = re.compile(r"web/assets/(?:chip-study-publications\.json|chip-evidence/(?:"
                        r"(?:catalog|GSE[0-9]+)\.json|(?:GRCh38|GRCm38)-genes\.tsv\.gz))")
ATAC_ASSET = re.compile(r"web/assets/(?:atac-studies\.json|atac-embeddings/(?:index|GSM[0-9]+)\.json|"
                        r"atac-evidence/(?:(?:catalog|chromosomes|promoters|[0-9a-f]{20})\.json|GRCm39-genes\.tsv\.gz))")
PAGE_MEMBERS = {
    "web/index.html",
    "web/robots.txt",
    "web/releases/index.html",
    "web/includes/multisaid-scrna-header.html",
    "web/includes/multisaid-download-header.html",
    "web/includes/multisaid-help-header.html",
    *(f"web/assays/{assay}/index.html" for assay in ("accessibility", "spatial", "methylation", "mirna", "chromatin")),
    *(f"web/review/{review}/index.html" for review in ("atac", "spatial", "wgbs", "mirna", "chromatin")),
}
# Exact additional browser assets, never an arbitrary nested path. Keep the
# previous minimum set so a known-good older archive can still be restored.
REVIEW_PAGES = {
    "web/assays/spatial/architecture.html",
    "web/assays/spatial/cross-study.html",
    "web/assays/spatial/details.html",
    "web/assays/spatial/interactions.html",
    "web/assays/spatial/molecular.html",
    "web/assays/spatial/regions.html",
    "web/cross-omics/index.html",
    "web/cross-omics/research/index.html",
    "web/assets/spatial-demo/assets/dataset-browser.css",
    "web/assets/spatial-demo/assets/navigation-layout.css",
    "web/assets/spatial-demo/assets/original-header.css",
    "web/assets/spatial-demo/assets/styles.css",
    "web/assets/spatial-demo/original/CSS/design-system.css",
    "web/assets/spatial-demo/st/assets/details-sidebar.css",
    "web/assets/spatial-demo/st/assets/extensions.css",
    "web/assets/spatial-demo/st/assets/sample-overview.css",
}
REQUIRED_MEMBERS = PAGE_MEMBERS | {
    RUNTIME_MEMBER,
    "web/assets/site.css",
    "web/assets/site-header.js",
    "web/assets/multisaid-header.css",
    "web/assets/mirna-target-network.js",
    "web/assets/mirna-target-enrichment.js",
}
PRIVATE_FILES = {
    "data/mirna-targets/target-evidence-v4.json": "1b10e900acab95a056720e87e8e6ee58bfcdf78033fb1923dbbbd2e4cec7c63f",
    "data/mirna-enrichment/target-enrichment-v98.json": "08660dcd05bdc18b221bb2946da8b1bbbe1a55d6d13dc6b5ab5f72d9418fdcee",
}


class DeploymentError(Exception):
    pass


def verified_directory(path):
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o022:
        raise DeploymentError(f"Unsafe deployment directory: {path}")
    if info.st_mode & 0o005 != 0o005:
        raise DeploymentError(f"Preview services cannot read directory: {path}")


def verify_regular(info, path, *, readable=False):
    if not stat.S_ISREG(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o7022:
        raise DeploymentError(f"Unsafe deployment file: {path}")
    if readable and not info.st_mode & 0o004:
        raise DeploymentError(f"Preview services cannot read file: {path}")


def open_verified_file(path, *, readable=False):
    source = os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb")
    try:
        verify_regular(os.fstat(source.fileno()), path, readable=readable)
    except BaseException:
        source.close()
        raise
    return source


def copy_limited(source, destination, limit):
    digest = sha256()
    size = 0
    while block := source.read(min(CHUNK, limit - size + 1)):
        size += len(block)
        if size > limit:
            raise DeploymentError("Input exceeds its size limit")
        destination.write(block)
        digest.update(block)
    return digest.hexdigest()


def receive(source, archive):
    match = HEADER.fullmatch(source.readline(114))
    if match is None:
        raise DeploymentError("Invalid deployment header")
    commit, expected = (field.decode("ascii") for field in match.groups())
    with archive.open("xb") as destination:
        actual = copy_limited(source, destination, UPLOAD_LIMIT)
    if actual != expected:
        raise DeploymentError("Archive SHA-256 mismatch")
    return commit


def extract(archive, staging):
    seen = set()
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
            if (member.type != tarfile.REGTYPE or member.linkname or name in seen
                    or len(seen) >= 256
                    or not (name in PAGE_MEMBERS or name in REVIEW_PAGES or name == RUNTIME_MEMBER
                            or ASSET.fullmatch(name) or CHIP_ASSET.fullmatch(name) or ATAC_ASSET.fullmatch(name))):
                raise DeploymentError("Archive contains a disallowed or duplicate member")
            limit = GATEWAY_LIMIT if name == RUNTIME_MEMBER else FILE_LIMIT
            if not 0 < member.size <= limit:
                raise DeploymentError(f"Invalid file size for {name}")
            destination = staging / name
            destination.parent.mkdir(parents=True, exist_ok=True)
            with destination.open("xb") as output:
                remaining = member.size
                while remaining:
                    block = read(min(CHUNK, remaining))
                    if not block:
                        raise DeploymentError(f"Truncated archive member: {name}")
                    output.write(block)
                    remaining -= len(block)
            padding_size = (-member.size) % TAR_BLOCK
            if read(padding_size) != bytes(padding_size):
                raise DeploymentError("Invalid tar member padding")
            seen.add(name)
    if missing := REQUIRED_MEMBERS - seen:
        raise DeploymentError(f"Missing required preview files: {', '.join(sorted(missing))}")


def prepare(staging, commit):
    web = staging / "web"
    robots = web / "robots.txt"
    if robots.read_bytes() != b"User-agent: *\nDisallow: /\n":
        raise DeploymentError("Preview must disallow indexing")
    if b'<meta name="robots" content="noindex, nofollow">' not in (web / "index.html").read_bytes():
        raise DeploymentError("Expected a private preview homepage")
    runtime = (staging / RUNTIME_MEMBER).read_bytes()
    try:
        compile(runtime, "scrna_gateway.py", "exec", dont_inherit=True)
    except (SyntaxError, ValueError) as error:
        raise DeploymentError("Preview gateway did not compile") from error

    for name, expected in PRIVATE_FILES.items():
        destination = web / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        with open_verified_file(EVIDENCE / destination.name) as source, destination.open("xb") as output:
            if copy_limited(source, output, FILE_LIMIT) != expected:
                raise DeploymentError(f"Private evidence SHA-256 mismatch: {destination.name}")
    (web / "preview-release.txt").write_text(f"{commit}\n", encoding="ascii")
    return runtime


def run(command, timeout):
    return subprocess.run(command, cwd="/", env=COMMAND_ENV, stdin=subprocess.DEVNULL,
                          capture_output=True, check=True, timeout=timeout).stdout


def systemctl(action, *options):
    return run(["/usr/bin/systemctl", "--no-ask-password", action, *options, SERVICE], 45)


def check_gateway_service():
    properties = systemctl("show", "--property=DynamicUser", "--property=ProtectSystem").splitlines()
    if set(properties) != {b"DynamicUser=yes", b"ProtectSystem=strict"}:
        raise DeploymentError("The preview gateway service is missing its required sandbox")
    systemctl("is-active", "--quiet")


def file_size_limit():
    resource.setrlimit(resource.RLIMIT_FSIZE, (FILE_LIMIT, FILE_LIMIT))


def curl(path, scratch):
    response = scratch / "smoke-response"
    status = subprocess.run(
        ["/usr/bin/curl", "-q", "--silent", "--show-error", "--fail", "--noproxy", "*",
         "--connect-timeout", "2", "--max-time", "22", "--max-filesize", str(FILE_LIMIT),
         "--header", "Host: skin-multisaid.com", "--output", str(response),
         "--write-out", "%{http_code}", PREVIEW_URL + path],
        cwd="/", env=COMMAND_ENV, stdin=subprocess.DEVNULL, capture_output=True,
        check=True, timeout=25, preexec_fn=file_size_limit,
    ).stdout
    if status != b"200":
        raise DeploymentError(f"Unexpected preview HTTP status at {path}")
    return response.read_bytes()


def verify_home(web, scratch):
    with open_verified_file(web / "index.html", readable=True) as source:
        home = source.read(FILE_LIMIT + 1)
    if len(home) > FILE_LIMIT or b"MultiSAID" not in home or curl("/", scratch) != home:
        raise DeploymentError("Private preview homepage did not match its release")


def verify_browse(scratch, *, startup=False):
    attempts = 3 if startup else 1
    for attempt in range(attempts):
        try:
            if b"<title>scRNA-seq Browse | MultiSAID</title>" not in curl("/browse.jsp", scratch):
                raise DeploymentError("Private scRNA-seq Browse did not return the MultiSAID page")
            return
        except (DeploymentError, subprocess.SubprocessError):
            if attempt == attempts - 1:
                raise
            sleep(1)


def smoke(web, scratch, commit, *, startup=False):
    verify_home(web, scratch)
    if curl("/review/mirna/", scratch) != (web / "review/mirna/index.html").read_bytes():
        raise DeploymentError("Private microRNA reviewer did not match its release")
    if curl("/preview-release.txt", scratch) != f"{commit}\n".encode("ascii"):
        raise DeploymentError("The private preview did not return the deployed commit")
    for name, expected in PRIVATE_FILES.items():
        if sha256(curl(f"/{name}", scratch)).hexdigest() != expected:
            raise DeploymentError(f"Private preview evidence did not match its release: {name}")
    verify_browse(scratch, startup=startup)


def release_target():
    target = os.readlink(CURRENT)
    if not RELEASE_TARGET.fullmatch(target):
        raise DeploymentError("Invalid private preview rollback target")
    verified_directory(SITE / target)
    return target


def identical_release(candidate, release):
    relative_files = {file.relative_to(candidate) for file in candidate.rglob("*") if file.is_file()}
    existing_files = {file.relative_to(release) for file in release.rglob("*") if file.is_file()}
    if relative_files != existing_files:
        return False
    for name in relative_files:
        with open_verified_file(release / name, readable=True) as existing:
            if existing.read(FILE_LIMIT + 1) != (candidate / name).read_bytes():
                return False
    return True


def activate(staging, commit, runtime):
    current_target = release_target()
    web = staging / "web"
    target = f"releases/github-{commit}"
    release = SITE / target
    with open_verified_file(GATEWAY, readable=True) as source:
        previous_runtime = source.read(GATEWAY_LIMIT + 1)
        previous_mode = stat.S_IMODE(os.fstat(source.fileno()).st_mode)
    if not 0 < len(previous_runtime) <= GATEWAY_LIMIT:
        raise DeploymentError("Invalid current preview gateway size")
    changed_gateway = runtime != previous_runtime

    check_gateway_service()
    if current_target == target:
        if changed_gateway or not identical_release(web, release):
            raise DeploymentError("Existing commit has different preview contents")
        smoke(release, staging, commit)
        return
    if release.exists() or release.is_symlink():
        raise DeploymentError("An inactive preview release already exists for this commit")
    verify_home(SITE / current_target, staging)
    verify_browse(staging)

    new_link = staging / "activate-link"
    old_link = staging / "rollback-link"
    new_link.symlink_to(target)
    old_link.symlink_to(current_target)
    gateway_staging = Path(mkdtemp(prefix=".preview-", dir=GATEWAY.parent))
    keep_backup = False
    try:
        backup = gateway_staging / "previous.py"
        pending = gateway_staging / "next.py"
        if changed_gateway:
            backup.write_bytes(previous_runtime)
            backup.chmod(previous_mode)
            pending.write_bytes(runtime)
            pending.chmod(0o644)

        current_attempted = gateway_attempted = False
        try:
            web.rename(release)
            current_attempted = True
            os.replace(new_link, CURRENT)
            if changed_gateway:
                gateway_attempted = True
                os.replace(pending, GATEWAY)
                systemctl("restart")
            smoke(release, staging, commit, startup=changed_gateway)
        except BaseException:
            errors = []
            current_restored = not current_attempted
            if current_attempted:
                try:
                    os.replace(old_link, CURRENT)
                    current_restored = True
                except OSError as error:
                    errors.append(f"current link: {error}")
            if gateway_attempted:
                try:
                    os.replace(backup, GATEWAY)
                except OSError as error:
                    keep_backup = True
                    errors.append(f"gateway restore: {error}. Backup retained at {backup}")
                else:
                    try:
                        systemctl("restart")
                    except (OSError, subprocess.SubprocessError) as error:
                        errors.append(f"restored gateway restart: {error}")
            if current_attempted and not errors:
                try:
                    verify_home(SITE / current_target, staging)
                    verify_browse(staging, startup=gateway_attempted)
                except (DeploymentError, OSError, subprocess.SubprocessError) as error:
                    errors.append(f"rollback smoke: {error}")
            if current_restored and not web.exists():
                try:
                    shutil.rmtree(release)
                except OSError as error:
                    errors.append(f"failed release cleanup: {error}")
            if errors:
                raise DeploymentError(f"Preview rollback requires review ({', '.join(errors)})")
            raise
    finally:
        if not keep_backup:
            shutil.rmtree(gateway_staging)


def interrupted(signum, _frame):
    raise DeploymentError(f"Deployment interrupted by signal {signum}")


def main():
    if len(sys.argv) != 1 or os.geteuid() != 0:
        raise DeploymentError("Run the installed preview receiver as root without arguments")
    os.umask(0o022)
    for signum in (signal.SIGALRM, signal.SIGHUP, signal.SIGINT, signal.SIGTERM):
        signal.signal(signum, interrupted)
    for directory in (ROOT.parent, ROOT, SITE, RELEASES, GATEWAY.parent, EVIDENCE.parent, EVIDENCE):
        verified_directory(directory)
    lock_flags = os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK
    with os.fdopen(os.open(LOCK, lock_flags, 0o600), "rb") as lock:
        verify_regular(os.fstat(lock.fileno()), LOCK)
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise DeploymentError("Another preview deployment is active") from error
        with TemporaryDirectory(prefix=".preview-", dir=SITE) as name:
            staging = Path(name)
            archive = staging / "upload.tar.gz"
            signal.alarm(120)
            try:
                commit = receive(sys.stdin.buffer, archive)
            finally:
                signal.alarm(0)
            extract(archive, staging)
            runtime = prepare(staging, commit)
            activate(staging, commit, runtime)
    print(f"Deployed private preview {commit}", flush=True)


if __name__ == "__main__":
    try:
        main()
    except (DeploymentError, OSError, EOFError, tarfile.TarError, UnicodeError, zlib.error,
            subprocess.SubprocessError) as error:
        print(f"Preview deployment failed: {error}", file=sys.stderr)
        sys.exit(1)
