#!/usr/bin/env python3
"""Serve bounded, precomputed methylation and coverage for WGBS mask review."""

import argparse
from contextlib import closing
import hashlib
from http import HTTPStatus
import json
import logging
from pathlib import Path
import re
import sqlite3
from urllib.parse import parse_qs
from wsgiref.simple_server import make_server


PREFIX = "/api/review/wgbs/"
MAX_BINS = 100
FIELDS = {"sample", "chrom", "start", "end", "support"}
PROFILE_COLS = {"common": "common_sites, common_methylated, common_unmethylated",
                "profile": "depth5_sites, methylated, unmethylated"}


class QueryError(ValueError):
    def __init__(self, message, status=HTTPStatus.BAD_REQUEST):
        super().__init__(message)
        self.status = status


def parse_query(raw):
    try:
        values = parse_qs(raw, strict_parsing=True, keep_blank_values=True, max_num_fields=len(FIELDS), errors="strict")
    except ValueError as error:
        raise QueryError("Invalid locus parameters.") from error
    if values.keys() != FIELDS or any(len(items) != 1 or not items[0] for items in values.values()):
        raise QueryError("Provide the supported locus parameters once each.")
    return {key: items[0] for key, items in values.items()}


def integer(value):
    if not re.fullmatch(r"[0-9]{1,9}", value):
        raise QueryError("Coordinates must be nonnegative integers.")
    return int(value)


def metrics(sites, methylated, unmethylated):
    depth = methylated + unmethylated
    return {"positions": sites, "methylated": methylated, "unmethylated": unmethylated,
            "methylation_fraction": methylated / depth if depth else None,
            "mean_depth": depth / sites if sites else None}


class Index:
    def __init__(self, db_path, receipt_path):
        receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
        digest = hashlib.sha256()
        with db_path.open("rb") as handle:
            for block in iter(lambda: handle.read(1 << 20), b""):
                digest.update(block)
        self.catalog = receipt["catalog"]
        if (digest.hexdigest() != receipt["db_sha256"] or db_path.stat().st_size != receipt["db_bytes"]
                or receipt["mode"] != "mask_evidence_only" or self.catalog["mode"] != receipt["mode"]
                or self.catalog["public_status"] != "HOLD" or receipt["assembly"] != self.catalog["assembly"]):
            raise ValueError("The methylation index differs from its receipt")
        self.uri = db_path.resolve().as_uri() + "?mode=ro&immutable=1"
        self.bins = self.catalog["bin_width"]
        self.catalog["max_bins"] = MAX_BINS
        self.profiles = {row["sample"]: [profile["id"] for profile in row["profiles"]]
                         for row in self.catalog["libraries"]}
        with closing(sqlite3.connect(self.uri, uri=True)) as db:
            if (dict(db.execute("SELECT name,length FROM chrom")) != self.catalog["chromosomes"]
                    or set(db.execute("SELECT DISTINCT sample, profile FROM tiles")) != {
                        (sample, profile) for sample, profiles in self.profiles.items() for profile in profiles}):
                raise ValueError("Index inventory differs from its receipt")

    def interval(self, query):
        sample, chrom, support = (query[key] for key in ("sample", "chrom", "support"))
        profiles = self.profiles.get(sample)
        if profiles is None:
            raise QueryError("Library absent from the review index.", HTTPStatus.NOT_FOUND)
        size = self.catalog["chromosomes"].get(chrom)
        start, end = integer(query["start"]), integer(query["end"])
        if size is None or not 0 <= start < end <= size:
            raise QueryError("Choose a valid interval in the library's assembly.")
        if support not in PROFILE_COLS:
            raise QueryError("Choose common or profile-specific positions.")
        first, last = start // self.bins, (end - 1) // self.bins
        if last - first + 1 > MAX_BINS:
            raise QueryError(f"Choose an interval spanning at most {MAX_BINS} bins.")
        statement = f"SELECT bin, profile, {PROFILE_COLS[support]} FROM tiles WHERE sample=? AND chrom=? AND bin BETWEEN ? AND ?"
        with closing(sqlite3.connect(self.uri, uri=True)) as db:
            covered = {(b, profile): (sites, m, u) for b, profile, sites, m, u in
                       db.execute(statement, (sample, chrom, first, last))}
        rows = []
        for b in range(first, last + 1):
            values = [metrics(*covered.get((b, profile), (0, 0, 0))) for profile in profiles]
            rows.append({"start0": b * self.bins, "end0": min(size, (b + 1) * self.bins), "values": values})
        summaries = [metrics(*[sum(row["values"][i][key] for row in rows) for key in ("positions", "methylated", "unmethylated")])
                     for i in range(len(profiles))]
        return {"sample": sample, "assembly": self.catalog["assembly"], "chrom": chrom, "support": support,
                "requested_start0": start, "requested_end0": end, "start0": rows[0]["start0"], "end0": rows[-1]["end0"],
                "profiles": profiles, "rows": rows, "summaries": summaries}


def respond(start, status, value, headers=()):
    body = json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
    start(f"{status.value} {status.phrase}", [("Content-Type", "application/json; charset=utf-8"),
          ("Content-Length", str(len(body))), ("Cache-Control", "no-store"), ("X-Content-Type-Options", "nosniff"), *headers])
    return [body]


def application(index):
    def dispatch(env, start):
        route = env["PATH_INFO"]
        if route not in {PREFIX + "catalog", PREFIX + "bins"}:
            return respond(start, HTTPStatus.NOT_FOUND, {"error": "Unknown WGBS reviewer endpoint."})
        if env["REQUEST_METHOD"] != "GET":
            return respond(start, HTTPStatus.METHOD_NOT_ALLOWED, {"error": "Use GET."}, [("Allow", "GET")])
        try:
            query = env.get("QUERY_STRING", "")
            if len(query) > 480 or (route.endswith("/catalog") and query):
                raise QueryError("Unsupported query parameters.")
            data = index.catalog if route.endswith("/catalog") else index.interval(parse_query(query))
            return respond(start, HTTPStatus.OK, data)
        except QueryError as error:
            return respond(start, error.status, {"error": str(error)})
        except (OSError, sqlite3.Error):
            logging.exception("WGBS review index lookup failed")
            return respond(start, HTTPStatus.SERVICE_UNAVAILABLE, {"error": "The WGBS index is temporarily unavailable."})
    return dispatch


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("index", type=Path)
    parser.add_argument("receipt", type=Path)
    parser.add_argument("--port", type=int, default=9194)
    args = parser.parse_args()
    with make_server("127.0.0.1", args.port, application(Index(args.index, args.receipt))) as server:
        server.serve_forever()
