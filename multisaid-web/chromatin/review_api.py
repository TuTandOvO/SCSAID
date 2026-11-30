#!/usr/bin/env python3
"""Serve bounded native-peak queries for the private chromatin reviewer."""

import argparse
import hashlib
from http import HTTPStatus
from itertools import islice
import json
import logging
import math
import os
from pathlib import Path
import re
import signal
import subprocess
from tempfile import TemporaryFile
from urllib.parse import parse_qs
from wsgiref.simple_server import make_server


PREFIX = "/api/review/chromatin/"
MODE = "archive_evidence_only"
PAGE_SIZE = 80
MAX_WINDOW = 500_000
MAX_OUTPUT_BYTES = 4 << 20
ASSAYS = {"CHIP": "ChIP-seq", "CUTTAG": "CUT&Tag", "CUTRUN": "CUT&RUN"}
ASSEMBLIES = {"GRCh38": "human", "GRCm38": "mouse"}
PEAK_TYPES = {"narrowPeak": 10, "broadPeak": 9}
EXPERIMENT_ID = re.compile(r"[A-Za-z0-9_.-]{1,180}")
LIBRARY_ID = re.compile(r"GSM[0-9]+")
CONTROL_POLICIES = ("archive_policy", "deduplicated_sensitivity")
CONTROL_ARMS = ("no_control", "matched_control")
CONTROL_PROFILES = {f"{policy}_{arm}" for policy in CONTROL_POLICIES for arm in CONTROL_ARMS}
CONTROL_PEAK_SET = re.compile(r"GSM[0-9]+_(?:archive_policy|deduplicated_sensitivity)_(?:no_control|matched_control)")


def checksum(path):
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(4 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


class QueryError(ValueError):
    def __init__(self, message, status=HTTPStatus.BAD_REQUEST):
        super().__init__(message)
        self.status = status


def params(raw, required, optional=()):
    if not raw and not required:
        return {}
    if len(raw) > 480:
        raise QueryError("The query is too long.")
    try:
        found = parse_qs(raw, strict_parsing=True, keep_blank_values=True, encoding="utf-8",
                         errors="strict", max_num_fields=len(required) + len(optional))
    except ValueError as error:
        raise QueryError("Invalid query parameters.") from error
    if required - found.keys() or found.keys() - (required | set(optional)) or any(
            len(values) != 1 or not values[0] for values in found.values()):
        raise QueryError("Provide the supported parameters once each.")
    return {key: values[0] for key, values in found.items()}


def integer(value):
    if not re.fullmatch(r"[0-9]{1,9}", value):
        raise QueryError("Use nonnegative integer coordinates and offsets.")
    return int(value)


def respond(start_response, status, value, extra_headers=()):
    body = json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode("utf-8")
    start_response(f"{status.value} {status.phrase}", [("Content-Type", "application/json; charset=utf-8"),
                   ("Content-Length", str(len(body))), ("X-Content-Type-Options", "nosniff"),
                   ("Cache-Control", "no-store"), *extra_headers])
    return [body]


def parse_peak(line, chrom, start, end, size, peak_type):
    fields = line.rstrip("\n").split("\t")
    if len(fields) != PEAK_TYPES[peak_type]:
        raise ValueError("Invalid native peak width")
    name = fields[3]
    left, right, score = map(int, (fields[1], fields[2], fields[4]))
    metrics = [float(value) for value in fields[6:9]]
    summit = int(fields[9]) if peak_type == "narrowPeak" else -1
    if (fields[0] != chrom or not 0 <= left < right <= size or left >= end or right <= start
            or not re.fullmatch(r"peak_\d{7}", name) or score < 0 or summit < -1 or summit >= right - left
            or not all(math.isfinite(value) and value >= -1 for value in metrics)):
        raise ValueError("Invalid native peak row in indexed interval")
    signal, p_value, q_value = (None if value == -1 else value for value in metrics)
    return {"name": name, "start0": left, "end0": right, "caller_score": score,
            "signal_value": signal, "minus_log10_p": p_value, "minus_log10_q": q_value,
            "summit0": None if summit == -1 else left + summit}


class Archive:
    def __init__(self, root, registry_path, receipt_path, tabix, matched_inputs=(), control_comparisons=()):
        self.root = root.resolve(strict=True)
        self.tabix = tabix.resolve(strict=True)
        receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
        registry = json.loads(registry_path.read_text(encoding="utf-8"))
        if (receipt["registry_sha256"] != checksum(registry_path) or receipt["mode"] != MODE
                or registry["mode"] != MODE or registry["archive"] != self.root.name
                or registry["archive"] != receipt["archive"]
                or registry["summary"]["experiments"] != len(registry["experiments"])
                or receipt["experiments"] != len(registry["experiments"])
                or set(registry["chromosomes"]) != ASSEMBLIES.keys()):
            raise ValueError("Chromatin registry does not match its pinned archive receipt")
        self.sizes = registry["chromosomes"]
        self.references = receipt.get("references", {})
        self.experiments = {}
        for row in registry["experiments"]:
            experiment = row["id"]
            if (not EXPERIMENT_ID.fullmatch(experiment) or experiment in self.experiments
                    or row["assembly"] not in self.sizes or row["peak_type"] not in PEAK_TYPES):
                raise ValueError("Invalid or duplicated chromatin registry experiment")
            filename = f"{experiment}.{row['peak_type']}.gz"
            folder = self.root / "data/peaks/final"
            path = folder / filename
            index = path.with_name(filename + ".tbi")
            if (row["source"] != filename or not path.is_file() or not index.is_file()
                    or not path.resolve().is_relative_to(folder) or not index.resolve().is_relative_to(folder)
                    or path.stat().st_size != row["peak_bytes"] or index.stat().st_size != row["index_bytes"]):
                raise ValueError("An archived peak or index is unavailable or changed")
            self.experiments[experiment] = (row, path)
        self.matched_input = {}
        for bundle, expected_manifest in matched_inputs:
            calls = self.load_matched_input(bundle, expected_manifest)
            if self.matched_input.keys() & calls.keys():
                raise ValueError("Multiple matched-input peak sets identify the same experiment")
            self.matched_input.update(calls)
        self.control_peaks = {}
        self.control_evidence = {}
        for bundle, expected_manifest in control_comparisons:
            self.load_control_comparisons(bundle, expected_manifest)
        self.catalog = {"mode": MODE, "archive": registry["archive"], "summary": registry["summary"],
                        "max_window": MAX_WINDOW, "assays": ASSAYS, "chromosomes": self.sizes,
                        "experiments": [{key: value for key, value in row.items()
                                         if key not in {"source", "peak_bytes", "index_bytes"}}
                                        for row, _ in self.experiments.values()]}
        for row in self.catalog["experiments"]:
            if row["id"] in self.matched_input:
                details, _ = self.matched_input[row["id"]]
                row["matched_input"] = {key: details[key] for key in ("input", "peaks", "treatment", "release")}
            if row["id"] in self.control_evidence:
                row["control_comparisons"] = self.control_evidence[row["id"]]

    def load_control_comparisons(self, bundle, expected_manifest):
        bundle = Path(bundle).resolve(strict=True)
        path = bundle / "manifest.json"
        if checksum(path) != expected_manifest:
            raise ValueError("Control-comparison manifest changed after review")
        manifest = json.loads(path.read_text(encoding="utf-8"))
        assembly = manifest["assembly"]
        if (manifest["schema_version"] != "mouse-control-review-v1" or manifest["release"] != bundle.name
                or manifest["publication"] != "HOLD" or manifest["permitted_public_uses"] != []
                or assembly != "GRCm38" or manifest["reference"] != self.references.get(assembly)
                or not manifest["comparisons"]):
            raise ValueError("Control-comparison bundle is outside the private review scope")
        for comparison in manifest["comparisons"]:
            experiment, sample, control = (comparison[key] for key in ("experiment", "sample", "control"))
            archived = self.experiments.get(experiment)
            row = archived[0] if archived else None
            kinds = {"CUTTAG": "negative_control", "CUTRUN": "igg"}
            if (row is None or sample not in row["replicates"] or not LIBRARY_ID.fullmatch(sample)
                    or not LIBRARY_ID.fullmatch(control) or sample == control
                    or (row["study"], row["target"], row["assay"], row["assembly"])
                    != (comparison["study"], comparison["mark"], comparison["assay"], assembly)
                    or comparison["assembly"] != assembly
                    or kinds.get(row["assay"]) != comparison["control_kind"]):
                raise ValueError("Control comparison differs from the archived experiment")
            profiles = comparison["profiles"]
            if len(profiles) != len(CONTROL_PROFILES) or {p["id"] for p in profiles} != CONTROL_PROFILES:
                raise ValueError("Control comparison requires both control arms at both duplicate policies")
            duplicate = comparison["duplicate_policy_overlap"]["jaccard"]
            overlaps = {policy: comparison["control_overlap"][policy]["jaccard"] for policy in CONTROL_POLICIES}
            if not all(type(jaccard) in (float, int) and 0 <= jaccard <= 1 for jaccard in [duplicate, *overlaps.values()]):
                raise ValueError("Invalid covered-base overlap in control comparison")
            entries = []
            for profile in profiles:
                ident, policy, arm, peak_type = (profile[k] for k in ("id", "policy", "arm", "peak_type"))
                key = f"{sample}_{ident}"
                count, contigs, covered = (profile[k] for k in ("peaks", "contigs", "covered_bp"))
                if (ident != f"{policy}_{arm}" or policy not in CONTROL_POLICIES or arm not in CONTROL_ARMS
                        or peak_type != row["peak_type"] or (experiment, key) in self.control_peaks
                        or type(count) is not int or count < 1 or sum(contigs.values()) != count
                        or set(contigs) - self.sizes[assembly].keys()
                        or type(covered) is not int or covered < 1):
                    raise ValueError("Invalid control-comparison peak profile")
                relative = f"peaks/{sample}/{ident}/{ident}.{peak_type}.gz"
                assets = {asset["path"]: asset for asset in profile["files"]}
                if len(profile["files"]) != 2 or assets.keys() != {relative, relative + ".tbi"}:
                    raise ValueError("Unexpected control-comparison inventory")
                for name, asset in assets.items():
                    file_path = (bundle / name).resolve(strict=True)
                    if (not file_path.is_relative_to(bundle) or not file_path.is_file()
                            or file_path.stat().st_size != asset["bytes"] or checksum(file_path) != asset["sha256"]):
                        raise ValueError("Control-comparison peak file or index changed after review")
                details = {"id": key, "policy": policy, "arm": arm, "peaks": count, "covered_bp": covered,
                           "peak_type": peak_type}
                entries.append(details)
                self.control_peaks[experiment, key] = (
                    {**row, "contigs": contigs, "control": control, "sample": sample,
                     "policy": policy, "arm": arm, "release": manifest["release"]}, bundle / relative)
            self.control_evidence.setdefault(experiment, []).append({
                "sample": sample, "control": control, "control_kind": comparison["control_kind"],
                "control_note": comparison["control_note"], "control_jaccard": overlaps,
                "duplicate_policy_jaccard": duplicate, "release": manifest["release"], "profiles": entries})

    def load_matched_input(self, bundle, expected_manifest):
        bundle = Path(bundle).resolve(strict=True)
        manifest_path = bundle / "manifest.json"
        if checksum(manifest_path) != expected_manifest:
            raise ValueError("Matched-input manifest changed after review")
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        if (manifest["schema_version"] != "1" or manifest["release"] != bundle.name
                or manifest["publication"] != "HOLD" or manifest["permitted_public_uses"] != []
                or not manifest["libraries"]):
            raise ValueError("Matched-input bundle is outside the private review scope")
        singletons = {(row["study"], row["replicates"][0]): row
                      for row, _ in self.experiments.values() if len(row["replicates"]) == 1}
        result = {}
        for library in manifest["libraries"]:
            gsm = library["id"]
            row = singletons.get((manifest["study"], gsm))
            if (row is None or not LIBRARY_ID.fullmatch(gsm) or not LIBRARY_ID.fullmatch(library["input"])
                    or gsm == library["input"] or row["id"] in result
                    or (row["target"], row["assembly"], row["assay"]) != (library["mark"], library["assembly"], "CHIP")
                    or manifest["reference"] != self.references.get(row["assembly"])
                    or row["peak_type"] != "narrowPeak"):
                raise ValueError("Matched-input library differs from the archived experiment")
            contigs = library["validation"]["contigs"]
            count = library["validation"]["peaks"]
            if (type(count) is not int or count < 1 or sum(contigs.values()) != count
                    or set(contigs) - self.sizes[row["assembly"]].keys()):
                raise ValueError("Invalid matched-input counts or reference contigs")
            relative = f"peaks/{gsm}/{gsm}.narrowPeak.gz"
            inventory = {asset["path"]: asset for asset in library["files"]}
            if len(inventory) != len(library["files"]):
                raise ValueError("Duplicate matched-input bundle path")
            for name in (relative, relative + ".tbi"):
                path = (bundle / name).resolve(strict=True)
                asset = inventory[name]
                if (not path.is_relative_to(bundle) or not path.is_file()
                        or path.stat().st_size != asset["bytes"] or checksum(path) != asset["sha256"]):
                    raise ValueError("Matched-input peak file or index changed after review")
            result[row["id"]] = ({**row, "input": library["input"], "peaks": count, "contigs": contigs,
                                 "treatment": manifest["treatment"], "release": manifest["release"]}, bundle / relative)
        return result

    def interval(self, query):
        peak_set = query.get("peak_set", "archive")
        target = query["experiment"]
        if peak_set == "archive":
            experiment = self.experiments.get(target)
        elif peak_set == "matched_input":
            experiment = self.matched_input.get(target)
        elif CONTROL_PEAK_SET.fullmatch(peak_set):
            experiment = self.control_peaks.get((target, peak_set))
        else:
            raise QueryError("Choose an available peak set.")
        if experiment is None:
            raise QueryError("Peak set unavailable for this experiment.", HTTPStatus.NOT_FOUND)
        row, path = experiment
        chrom, start, end = query["chrom"], integer(query["start"]), integer(query["end"])
        offset = integer(query.get("offset", "0"))
        size = self.sizes[row["assembly"]].get(chrom)
        if size is None or not 0 <= start < end <= size or end - start > MAX_WINDOW:
            raise QueryError("Choose a valid assembly interval no wider than 500,000 bp.")
        if offset > MAX_OUTPUT_BYTES or offset % PAGE_SIZE:
            raise QueryError("Invalid page offset.")
        records = []
        if chrom in row["contigs"]:
            with TemporaryFile(mode="w+t", encoding="utf-8") as output:
                region = f"{chrom}:{start + 1}-{end}"
                try:
                    subprocess.run([str(self.tabix), str(path), region], stdout=output,
                                   stderr=subprocess.PIPE, check=True, timeout=3)
                except subprocess.CalledProcessError as error:
                    if (error.returncode != -signal.SIGXFSZ
                            and os.fstat(output.fileno()).st_size <= MAX_OUTPUT_BYTES):
                        raise
                if os.fstat(output.fileno()).st_size > MAX_OUTPUT_BYTES:
                    raise QueryError("This interval has too many peaks. Use a shorter interval.", HTTPStatus.UNPROCESSABLE_ENTITY)
                output.seek(0)
                records = [parse_peak(line, chrom, start, end, size, row["peak_type"])
                           for line in islice(output, offset, offset + PAGE_SIZE + 1)]
        result = {"experiment": row["id"], "assembly": row["assembly"], "peak_type": row["peak_type"],
                  "chrom": chrom, "start0": start, "end0": end, "rows": records[:PAGE_SIZE], "offset": offset,
                  "page_size": PAGE_SIZE, "next_offset": offset + PAGE_SIZE if len(records) > PAGE_SIZE else None}
        if peak_set == "matched_input":
            result.update({"peak_set": peak_set, "input": row["input"], "release": row["release"]})
        elif peak_set != "archive":
            result.update({"peak_set": peak_set, **{key: row[key] for key in ("control", "sample", "policy", "arm", "release")}})
        return result


def application(archive):
    def dispatch(env, start):
        route = env["PATH_INFO"]
        if route not in {PREFIX + "catalog", PREFIX + "interval"}:
            return respond(start, HTTPStatus.NOT_FOUND, {"error": "Unknown chromatin endpoint."})
        if env["REQUEST_METHOD"] != "GET":
            return respond(start, HTTPStatus.METHOD_NOT_ALLOWED, {"error": "Use GET."}, [("Allow", "GET")])
        try:
            query = env.get("QUERY_STRING", "")
            if route.endswith("/catalog"):
                params(query, set())
                result = archive.catalog
            else:
                parsed = params(query, {"experiment", "chrom", "start", "end"}, {"offset", "peak_set"})
                result = archive.interval(parsed)
            return respond(start, HTTPStatus.OK, result)
        except QueryError as error:
            return respond(start, error.status, {"error": str(error)})
        except (OSError, ValueError, subprocess.SubprocessError):
            logging.exception("Chromatin review archive lookup failed")
            return respond(start, HTTPStatus.SERVICE_UNAVAILABLE, {"error": "The peak archive is temporarily unavailable."})
    return dispatch


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("archive", "registry", "receipt", "tabix"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--port", type=int, default=9193)
    parser.add_argument("--matched-input", action="append", default=[], nargs=2,
                        metavar=("BUNDLE", "MANIFEST_SHA256"))
    parser.add_argument("--control-comparison", action="append", default=[], nargs=2,
                        metavar=("BUNDLE", "MANIFEST_SHA256"))
    args = parser.parse_args()
    archive = Archive(args.archive, args.registry, args.receipt, args.tabix, args.matched_input, args.control_comparison)
    with make_server("127.0.0.1", args.port, application(archive)) as server:
        server.serve_forever()
