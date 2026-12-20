#!/usr/bin/env python3
"""Audit website job storage. Only reviewed, unreachable CellPhoneDB jobs can expire."""
import argparse
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import time
import traceback
from collections import Counter
from dataclasses import dataclass, replace

BASE = Path("/root/SkinDB")
JOBS = BASE / "cpdb_results"
SERVER = BASE / "services/cpdb_api_server.py"
SERVER_SHA = "d1acfcf4e92d57365631837cc88bcc7a1055b8547763441c6d2670784688ff74"
WATCH = {
    "psospotter": Path("/var/lib/private/multisaid-psospotter"),
    "analysis_staging": Path("/srv/scsaid-analysis/staging"),
    "analysis_prepared": Path("/srv/scsaid-analysis/prepared"),
    "analysis_results": Path("/srv/scsaid-analysis/results"),
    **{name: BASE / name for name in ("deg_per_celltype_cache", "deg_compare_cache",
                                       "condition_compare_cache", "condition_gsea_cache")},
}
JOB_NAME = re.compile(r"[0-9a-f]{8}")
REPORT = re.compile(r"statistical_analysis_(means|significant_means|pvalues|deconvoluted"
                    r"|deconvoluted_percents)_([0-9]+_[0-9]+_[0-9]+_[0-9]+)\.txt")
TYPES = {"means", "significant_means", "pvalues", "deconvoluted", "deconvoluted_percents"}
OUTPUT = {"results.json", "means.csv", "pvalues.csv", "significant_means.csv"}
GRACE = 7 * 86400
LARGE = 50_000_000


def require(condition):
    if not condition:
        raise RuntimeError("storage safety check failed")


def usage(root):
    """Count file blocks once, ignoring links, mount boundaries and special files."""
    require(root.resolve(strict=True) == root and root.is_dir())
    device = root.stat().st_dev
    seen = set()
    total = large = largest = 0

    def visit(directory):
        nonlocal total, large, largest
        with os.scandir(directory) as entries:
            for entry in entries:
                try:
                    info = entry.stat(follow_symlinks=False)
                    if info.st_dev != device or entry.is_symlink():
                        continue
                    if stat.S_ISDIR(info.st_mode):
                        visit(entry.path)
                    elif stat.S_ISREG(info.st_mode) and info.st_ino not in seen:
                        seen.add(info.st_ino)
                        size = info.st_blocks * 512
                        total += size
                        largest = max(largest, size)
                        large += size >= LARGE
                except FileNotFoundError:
                    continue  # A short-lived upload disappeared.
    visit(root)
    return dict(files=len(seen), allocated_bytes=total, largest_bytes=largest, at_least_50MB=large)


def owns_listener(proc):
    sockets = set()
    for entry in (proc / "fd").iterdir():
        try:
            target = os.readlink(entry)
            if target.startswith("socket:["):
                sockets.add(target)
        except FileNotFoundError:
            continue
    # The reviewed service listens exclusively on 127.0.0.1:8054.
    listeners = []
    for line in Path("/proc/net/tcp").read_text().splitlines()[1:]:
        fields = line.split()
        if fields[1] == "0100007F:1F76" and fields[3] == "0A":
            listeners.append(f"socket:[{fields[9]}]")
    return len(listeners) == 1 and listeners[0] in sockets


def generation():
    unit = subprocess.check_output(["systemctl", "show", "cpdb-api.service",
                                    "-p", "ActiveState,MainPID,InvocationID"], text=True)
    values = dict(line.split("=", 1) for line in unit.splitlines())
    pid = int(values["MainPID"])
    require(values["ActiveState"] == "active" and pid > 1 and values["InvocationID"])
    proc = Path("/proc") / str(pid)
    args = (proc / "cmdline").read_bytes().split(b"\0")
    require(any((proc / "cwd" / os.fsdecode(a)).resolve() == SERVER for a in args[1:] if a))
    require(owns_listener(proc) and hashlib.sha256(SERVER.read_bytes()).hexdigest() == SERVER_SHA)
    ticks = int((proc / "stat").read_text().rsplit(")", 1)[1].split()[19])
    return pid, values["InvocationID"], ticks


def cutoff(process):
    boot = time.time() - time.clock_gettime(time.CLOCK_BOOTTIME)
    started = boot + process[2] / os.sysconf("SC_CLK_TCK")
    require(0 < started <= time.time())
    return int(min(started - 1, time.time() - GRACE)) * 10**9


def missing(name):
    require(JOB_NAME.fullmatch(name))
    conn = http.client.HTTPConnection("127.0.0.1", 8054, timeout=3)
    try:
        conn.request("GET", "/api?action=status&job_id=" + name)
        reply = conn.getresponse()
        payload = json.loads(reply.read(4096))
        if reply.status == 200 and isinstance(payload, dict) and "status" in payload:
            return False
        require(reply.status == 404 and payload == {"error": "Job not found"})
        return True
    finally:
        conn.close()


def complete(names):
    if "meta.tsv" not in names:
        return False
    reports = names - {"meta.tsv", "microenvs.tsv"}
    if not reports:  # Interrupted before analysis.
        return True
    stats = [REPORT.fullmatch(name) for name in reports - OUTPUT]
    return (OUTPUT <= reports and len(stats) == len(TYPES) and all(stats)
            and {m[1] for m in stats} == TYPES and len({m[2] for m in stats}) == 1)


@dataclass(frozen=True)
class Stamp:
    device: int
    inode: int
    mode: int
    links: int
    size: int
    blocks: int
    modified: int
    changed: int


def stamp(info):
    return Stamp(info.st_dev, info.st_ino, info.st_mode, info.st_nlink, info.st_size,
                 info.st_blocks, info.st_mtime_ns, info.st_ctime_ns)


def trusted(info, mode):
    return (info.st_uid == info.st_gid == 0 and info.st_mode == mode
            and info.st_dev == JOBS.stat().st_dev)


def check_mounts(*, applying=False):
    # Only the unit's self-bind may expose this directory as writable.
    # A redirected root or child mount could cause deletion outside the job tree.
    prefix = os.fsencode(JOBS)
    binds = 0
    for namespace in ("1", "self"):
        with open(f"/proc/{namespace}/mountinfo", "rb") as mounts:
            for line in mounts:
                fields = line.split()
                where = fields[4]
                require(not where.startswith(prefix + b"/"))
                if where == prefix:
                    require(namespace == "self" and fields[3] == prefix)
                    require(b"rw" in fields[5].split(b","))
                    binds += 1
    require(binds <= 1 and os.path.samefile(JOBS, "/proc/1/root" + str(JOBS)))
    if applying:
        require(binds == 1 and os.access(JOBS, os.W_OK))
        require(not any(os.access(p, os.W_OK) for p in ("/", BASE.parent, BASE, SERVER.parent)))


def snapshot(directory):
    root = directory.lstat()
    if not trusted(root, stat.S_IFDIR | 0o755) or directory.is_mount():
        return None
    files = {}
    for entry in directory.iterdir():
        info = entry.lstat()
        if not trusted(info, stat.S_IFREG | 0o644) or info.st_nlink != 1:
            return None
        files[entry.name] = stamp(info)
    if not complete(files.keys()) or stamp(directory.lstat()) != stamp(root):
        return None
    return {"": stamp(root), **files}


def active_inodes():
    """Include open descriptors, working directories and files mapped without an fd."""
    busy = set()
    require(os.path.samefile("/proc/1/ns/pid", "/proc/self/ns/pid"))
    require(Path("/proc/1/comm").read_bytes().strip() == b"systemd")
    procfs = [s.split() for s in Path("/proc/self/mountinfo").read_bytes().splitlines()
              if s.split()[4] == b"/proc"]
    require(len(procfs) == 1 and b"hidepid=" not in procfs[0][-1])
    for proc in Path("/proc").iterdir():
        if not proc.name.isdigit():
            continue
        try:
            for path in [proc / "root", proc / "cwd", *(proc / "fd").iterdir()]:
                try:
                    info = path.stat()
                    busy.add((info.st_dev, info.st_ino))
                except (FileNotFoundError, ProcessLookupError):
                    continue
            with (proc / "maps").open("rb") as maps:
                for line in maps:
                    device, inode = line.split(None, 5)[3:5]
                    if inode != b"0":
                        major, minor = device.split(b":")
                        busy.add((os.makedev(int(major, 16), int(minor, 16)), int(inode)))
        except (FileNotFoundError, ProcessLookupError):
            continue
    return busy


def unused(record, busy):
    return all((item.device, item.inode) not in busy for item in record.values())


def eligible(path, record, before, busy):
    if max(max(s.modified, s.changed) for s in record.values()) >= before:
        return "recent_or_current_process"
    if not unused(record, busy):
        return "open"
    if not missing(path.name):
        return "registered"
    if snapshot(path) != record:
        return "changed"
    return "unreachable"


def remove_orphan(path, original, process):
    """Isolate a reviewed job on the same volume before unlinking exact files."""
    require(path.parent == JOBS and JOB_NAME.fullmatch(path.name))
    check_mounts(applying=True)
    require(generation() == process and snapshot(path) == original)
    require(unused(original, active_inodes()) and missing(path.name))
    hold = Path(tempfile.mkdtemp(dir=JOBS, prefix=".storage-check-"))
    isolated = hold / path.name
    try:
        require(generation() == process and snapshot(path) == original)
        path.rename(isolated)
        moved = snapshot(isolated)
        # Renaming the directory can change its ctime. Verify all other metadata.
        require(moved and {**moved, "": replace(moved[""], changed=original[""].changed)} == original)
        require(unused(moved, active_inodes()) and missing(path.name))
        check_mounts(applying=True)
        require(generation() == process and not os.path.lexists(path) and snapshot(isolated) == moved)
        fd = os.open(isolated, os.O_DIRECTORY | os.O_NOFOLLOW | os.O_RDONLY)
        try:
            require(stamp(os.fstat(fd)) == moved[""])
            for filename in sorted(set(original) - {""}):
                info = os.stat(filename, dir_fd=fd, follow_symlinks=False)
                require(stamp(info) == original[filename])
                os.unlink(filename, dir_fd=fd)
        finally:
            os.close(fd)
        isolated.rmdir()
    finally:
        # Never restore a partial directory or overwrite a new job with a reused ID.
        # A nonempty hold is private and requires operator review.
        if not os.path.lexists(isolated):
            hold.rmdir()


def scan(apply=False):
    require(os.geteuid() == 0)
    for directory in (BASE.parent, BASE, JOBS, SERVER.parent):
        info = directory.lstat()
        require(stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022)
    require(SERVER.resolve(strict=True) == SERVER and not JOBS.is_mount())
    check_mounts(applying=apply)
    summary = {name: usage(path) for name, path in WATCH.items()}
    summary["cpdb_results"] = usage(JOBS)
    process = generation()
    before = cutoff(process)
    busy = active_inodes()
    candidates = {}
    counts, sizes = Counter(), Counter()
    for directory in sorted(JOBS.iterdir()):
        if directory.name.startswith(".storage-check-"):
            counts["manual_review"] += 1
            continue
        record = snapshot(directory) if JOB_NAME.fullmatch(directory.name) else None
        if not record:
            counts["unrecognized"] += 1
            continue
        reason = eligible(directory, record, before, busy)
        counts[reason] += 1
        sizes[reason] += sum(item.blocks for name, item in record.items() if name) * 512
        if reason == "unreachable":
            candidates[directory] = record
            time.sleep(0.05)
    require(generation() == process)
    busy = active_inodes()
    for directory, record in candidates.items():
        require(snapshot(directory) == record and unused(record, busy))
    if apply:
        for directory, record in candidates.items():
            remove_orphan(directory, record, process)
    remaining = usage(JOBS) if apply else summary["cpdb_results"]
    return {"mode": "apply" if apply else "report", "storage": summary,
            "cpdb_jobs": dict(counts), "cpdb_file_bytes": dict(sizes),
            "removed_jobs": len(candidates) if apply else 0,
            "removed_file_bytes": sizes.get("unreachable", 0) if apply else 0,
            "remaining_cpdb": remaining,
            "available_bytes": shutil.disk_usage("/").free}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--apply", action="store_true",
                        help="Remove verified orphans inside the authorized systemd sandbox")
    args = parser.parse_args()
    try:
        print(json.dumps(scan(args.apply), sort_keys=True))
    except Exception as exc:
        # Do not log a path, API response, job identifier, or user-supplied field.
        print("Storage scan stopped at line %d (%s). Inspect before retrying." %
              (traceback.extract_tb(exc.__traceback__)[-1].lineno,
               type(exc).__name__), file=sys.stderr)
        sys.exit(1)
