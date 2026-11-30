#!/usr/bin/env python3
"""Serve bounded, read-only genomic queries for the loopback ATAC review site."""

import argparse
from contextlib import closing
from http import HTTPStatus
import json
import logging
from pathlib import Path
import re
import sqlite3
import struct
from urllib.parse import parse_qs
from wsgiref.simple_server import make_server

from build_index import APPLICATION_ID, SCHEMA_VERSION, checksum


PREFIX = "/api/review/atac/"
PAGE_SIZE = 80
MAX_WINDOW = 500_000
MAX_OFFSET = 20_000


class QueryError(ValueError):
    def __init__(self, message, status=HTTPStatus.BAD_REQUEST):
        super().__init__(message)
        self.status = status


def single_values(raw, fields):
    if len(raw) > 384:
        raise QueryError("The query is too long.")
    try:
        query = parse_qs(raw, keep_blank_values=True, strict_parsing=True, encoding="utf-8", errors="strict", max_num_fields=len(fields))
    except ValueError as error:
        raise QueryError("Invalid query parameters.") from error
    if query.keys() - fields or any(len(values) != 1 for values in query.values()):
        raise QueryError("Use the supported parameters once each.")
    return {name: values[0] for name, values in query.items()}


def number(value, label):
    if not re.fullmatch(r"[0-9]{1,9}", value):
        raise QueryError(f"{label} must be an integer coordinate.")
    return int(value)


def json_response(start_response, status, payload, extra_headers=()):
    body = json.dumps(payload, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode("utf-8")
    start_response(f"{status.value} {status.phrase}", [("Content-Type", "application/json; charset=utf-8"),
                   ("Content-Length", str(len(body))), ("Cache-Control", "no-store"),
                   ("X-Content-Type-Options", "nosniff"), *extra_headers])
    return [body]


class ReviewIndex:
    def __init__(self, path, receipt_path):
        self.path = path.resolve(strict=True)
        receipt = json.loads(receipt_path.read_text())
        if receipt.get("mode") != "evidence_only" or checksum(self.path) != receipt["index_sha256"]:
            raise ValueError("The ATAC review index differs from the pinned evidence receipt")
        with closing(self.connection()) as db:
            if (db.execute("PRAGMA application_id").fetchone()[0] != APPLICATION_ID
                    or db.execute("PRAGMA user_version").fetchone()[0] != SCHEMA_VERSION):
                raise ValueError("Unexpected ATAC reviewer database schema")
            metadata = dict(db.execute("SELECT key,value FROM metadata"))
            chrom = list(db.execute("SELECT name,size FROM chromosome"))
            rows = list(db.execute("SELECT ordinal,accession,study,cells,ccre_insertions,gross_calls,fine_calls FROM library ORDER BY ordinal"))
        if (not rows or [row[0] for row in rows] != list(range(len(rows))) or len(rows) != receipt["libraries"]
                or any(metadata[key] != str(receipt[key]) for key in ("mode", "species", "assembly", "candidate", "features", "candidate_sha256"))
                or metadata["assembly"] != "GRCh38" or metadata["species"] != "human" or any(row[4] < 1 for row in rows)):
            raise ValueError("ATAC reviewer metadata does not reconcile")
        self.columns = {row[1]: row[0] for row in rows}
        self.libraries = {row[1]: {"accession": row[1], "study": row[2], "nuclei": row[3], "ccre_insertions": row[4],
                                   "gross_calls": row[5], "fine_calls": row[6]} for row in rows}
        self.sizes = dict(chrom)
        self.max_feature_width = int(metadata["max_feature_width"])
        self.unpack = struct.Struct(f"<{len(rows)}I").unpack
        self.catalog = {"candidate": metadata["candidate"], "mode": metadata["mode"], "assembly": metadata["assembly"],
                        "species": metadata["species"], "registry": metadata["registry"], "features": int(metadata["features"]),
                        "max_window": MAX_WINDOW, "coordinate_convention": "zero_based_half_open",
                        "chromosomes": dict(sorted(chrom, key=lambda row: int(row[0][3:]) if row[0][3:].isdigit() else 100 + ord(row[0][3:]))),
                        "libraries": list(self.libraries.values())}

    def connection(self):
        db = sqlite3.connect(f"{self.path.as_uri()}?mode=ro&immutable=1", uri=True)
        db.execute("PRAGMA query_only=ON")
        return db

    def interval(self, params):
        chrom = params.get("chrom", "")
        if chrom not in self.sizes:
            raise QueryError("Choose a GRCh38 primary chromosome.")
        start = number(params.get("start", ""), "Start")
        end = number(params.get("end", ""), "End")
        if not 0 <= start < end <= self.sizes[chrom] or end - start > MAX_WINDOW:
            raise QueryError("Choose an interval within the chromosome and no wider than 500,000 bp.")
        offset = number(params.get("offset", "0"), "Offset")
        if offset > MAX_OFFSET or offset % PAGE_SIZE:
            raise QueryError("Invalid page offset.")
        selected = [params.get("library", "")]
        if params.get("compare"):
            selected.append(params["compare"])
        if not all(key in self.libraries for key in selected):
            raise QueryError("Library absent from this candidate.", HTTPStatus.NOT_FOUND)
        if len(set(selected)) != len(selected):
            raise QueryError("Choose two different libraries to compare.")
        lower_bound = max(0, start - self.max_feature_width + 1)
        sql = """SELECT accession,start0,end0,classes,counts FROM feature
                 WHERE chrom=? AND start0>=? AND start0<? AND end0>?
                 ORDER BY start0 LIMIT ? OFFSET ?"""
        with closing(self.connection()) as db:
            rows = db.execute(sql, (chrom, lower_bound, end, start, PAGE_SIZE + 1, offset)).fetchall()
        result = []
        libraries = [self.libraries[key] for key in selected]
        indices = [self.columns[key] for key in selected]
        for accession, first, last, classes, packed in rows[:PAGE_SIZE]:
            vector = self.unpack(packed)
            hits = [vector[i] for i in indices]
            result.append({"element": accession, "start0": first, "end0": last, "classes": classes,
                           "insertions": hits, "per_million_ccre_insertions": [
                               round(count * 1_000_000 / library["ccre_insertions"], 6) for count, library in zip(hits, libraries)]})
        return {"assembly": self.catalog["assembly"], "chrom": chrom, "start0": start, "end0": end,
                "libraries": libraries, "rows": result, "offset": offset, "page_size": PAGE_SIZE,
                "next_offset": offset + PAGE_SIZE if len(rows) > PAGE_SIZE and offset + PAGE_SIZE <= MAX_OFFSET else None}


def application(index):
    def dispatch(environ, start_response):
        endpoint = environ["PATH_INFO"]
        if endpoint not in {PREFIX + "catalog", PREFIX + "interval"}:
            return json_response(start_response, HTTPStatus.NOT_FOUND, {"error": "Unknown reviewer endpoint."})
        if environ["REQUEST_METHOD"] != "GET":
            return json_response(start_response, HTTPStatus.METHOD_NOT_ALLOWED, {"error": "Use GET."}, [("Allow", "GET")])
        try:
            if endpoint == PREFIX + "catalog":
                single_values(environ.get("QUERY_STRING", ""), set())
                result = index.catalog
            else:
                fields = {"chrom", "start", "end", "library", "compare", "offset"}
                result = index.interval(single_values(environ.get("QUERY_STRING", ""), fields))
            return json_response(start_response, HTTPStatus.OK, result)
        except QueryError as error:
            return json_response(start_response, error.status, {"error": str(error)})
        except (sqlite3.Error, struct.error):
            logging.exception("Private ATAC index query failed")
            return json_response(start_response, HTTPStatus.SERVICE_UNAVAILABLE, {"error": "The review index is temporarily unavailable."})
    return dispatch


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("index", type=Path)
    parser.add_argument("receipt", type=Path)
    parser.add_argument("--port", type=int, default=9190)
    args = parser.parse_args()
    with make_server("127.0.0.1", args.port, application(ReviewIndex(args.index, args.receipt))) as server:
        server.serve_forever()
