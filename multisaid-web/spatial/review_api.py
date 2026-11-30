#!/usr/bin/env python3
"""Serve checksummed private Visium review data from a read-only serving index."""

import argparse
from contextlib import closing
import hashlib
from http import HTTPStatus
import json
import logging
import math
from pathlib import Path
import re
import sqlite3
import struct
from urllib.parse import parse_qs
from wsgiref.simple_server import make_server


PREFIX = "/api/review/spatial/"
APPLICATION_ID = 0x4D535354
SCHEMA_VERSION = 2
MODE = "private_candidate_review"
PAIR = struct.Struct("<HI")
MAX_SPOTS = 4992


def checksum(path):
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(8 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


class QueryError(ValueError):
    def __init__(self, message, status=HTTPStatus.BAD_REQUEST):
        super().__init__(message)
        self.status = status


def query_values(raw, required):
    if not raw and not required:
        return {}
    if len(raw) > 400:
        raise QueryError("The query is too long.")
    try:
        params = parse_qs(raw, keep_blank_values=True, strict_parsing=True,
                          encoding="utf-8", errors="strict", max_num_fields=len(required))
    except ValueError as error:
        raise QueryError("Invalid query parameters.") from error
    if params.keys() != required or any(len(values) != 1 or not values[0] for values in params.values()):
        raise QueryError("Provide each required parameter once.")
    return {name: values[0] for name, values in params.items()}


class ReviewIndex:
    def __init__(self, path, receipt_path):
        self.path = path.resolve(strict=True)
        receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
        if (receipt["mode"] != MODE or receipt["index_bytes"] != self.path.stat().st_size
                or receipt["index_sha256"] != checksum(self.path)):
            raise ValueError("Spatial index differs from its pinned receipt")
        with closing(self.connection()) as db:
            if (db.execute("PRAGMA application_id").fetchone()[0] != APPLICATION_ID
                    or db.execute("PRAGMA user_version").fetchone()[0] != SCHEMA_VERSION):
                raise ValueError("Unexpected spatial reviewer schema")
            meta = dict(db.execute("SELECT key,value FROM metadata"))
            rows = db.execute("SELECT id,metadata,spots FROM slide ORDER BY ordinal")
            self.slides = {slide: (json.loads(description), json.loads(spots))
                           for slide, description, spots in rows}
        if (meta["mode"] != MODE or meta["catalog"] != receipt["catalog"]
                or meta["harmonized_release"] != receipt["harmonized_release"]
                or set(self.slides) != {record["sample"] for record in receipt["slides"]}
                or not self.slides
                or any(slide != description["sample"] or len(spots) != description["retained_spots"]
                       or not 0 < len(spots) <= MAX_SPOTS
                       for slide, (description, spots) in self.slides.items())):
            raise ValueError("Spatial index does not match the review cohort")
        self.catalog = {**meta, "slides": [description for description, _ in self.slides.values()]}

    def connection(self):
        db = sqlite3.connect(f"{self.path.as_uri()}?mode=ro&immutable=1", uri=True)
        db.execute("PRAGMA query_only=ON")
        return db

    def execute(self, endpoint, params):
        if endpoint == "catalog":
            return self.catalog
        sample = params["slide"]
        if sample not in self.slides:
            raise QueryError("Unknown slide.", HTTPStatus.NOT_FOUND)
        description, spots = self.slides[sample]
        if endpoint == "slide":
            return {"slide": description, "spots": spots}
        with closing(self.connection()) as db:
            if endpoint == "histology":
                return db.execute("SELECT png FROM histology WHERE slide=?", (sample,)).fetchone()[0]
            if endpoint == "search":
                return self.search(db, sample, params["q"].upper())
            return self.expression(db, sample, description, spots, params["gene"])

    @staticmethod
    def search(db, sample, query):
        # GLOB uses indexed prefix ranges; the input alphabet excludes glob syntax.
        if not re.fullmatch(r"[A-Z0-9][A-Z0-9_.-]{0,63}", query):
            raise QueryError("Search by a gene symbol or feature ID.")
        rows = db.execute(
            """SELECT id,symbol,targeted,detected,umi FROM gene WHERE slide=? AND (id GLOB ? OR symbol_key GLOB ?)
               ORDER BY CASE WHEN id=? OR symbol_key=? THEN 0 ELSE 1 END,
                        targeted DESC, detected DESC, symbol_key, id LIMIT 21""",
            (sample, f"{query}*", f"{query}*", query, query),
        ).fetchall()
        return {"slide": sample, "matches": [
            {"id": gene, "symbol": symbol, "targeted": bool(targeted),
             "detected_spots": detected if targeted else None, "umi": umi if targeted else None}
            for gene, symbol, targeted, detected, umi in rows[:20]], "more": len(rows) > 20}

    @staticmethod
    def expression(db, sample, description, spots, gene):
        if not re.fullmatch(r"[A-Za-z0-9_.-]{1,64}", gene):
            raise QueryError("Invalid feature ID.")
        row = db.execute(
            "SELECT symbol,targeted,detected,umi,counts FROM gene WHERE slide=? AND id=?",
            (sample, gene),
        ).fetchone()
        if row is None:
            raise QueryError("Feature absent from this slide's matrix.", HTTPStatus.NOT_FOUND)
        symbol, targeted, detected, umi, packed = row
        if len(packed) != detected * PAIR.size or detected > len(spots):
            raise ValueError("Unexpected spatial expression vector")
        values = [[spot, count, round(math.log1p(10_000 * count / spots[spot]["panel_umi"]), 6)]
                  for spot, count in PAIR.iter_unpack(packed)] if targeted else []
        return {"slide": sample, "id": gene, "symbol": symbol, "targeted": bool(targeted),
                "detected_spots": detected if targeted else None, "umi": umi if targeted else None,
                "total_spots": description["retained_spots"], "values": values,
                "value_columns": ["spot_index", "umi", "log1p_umi_per_10000_panel_umi"]}


def response(start_response, status, payload, headers=()):
    content_type = "image/png" if isinstance(payload, bytes) else "application/json; charset=utf-8"
    body = payload if isinstance(payload, bytes) else json.dumps(
        payload, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode("utf-8")
    start_response(f"{status.value} {status.phrase}", [("Content-Type", content_type),
                   ("Content-Length", str(len(body))), ("Cache-Control", "no-store"),
                   ("X-Content-Type-Options", "nosniff"), *headers])
    return [body]


def application(index):
    endpoints = {"catalog": set(), "slide": {"slide"}, "histology": {"slide"},
                 "search": {"slide", "q"}, "expression": {"slide", "gene"}}

    def dispatch(environ, start_response):
        path = environ["PATH_INFO"]
        endpoint = path.removeprefix(PREFIX)
        if not path.startswith(PREFIX) or endpoint not in endpoints:
            return response(start_response, HTTPStatus.NOT_FOUND, {"error": "Unknown spatial endpoint."})
        if environ["REQUEST_METHOD"] != "GET":
            return response(start_response, HTTPStatus.METHOD_NOT_ALLOWED, {"error": "Use GET."}, [("Allow", "GET")])
        try:
            params = query_values(environ.get("QUERY_STRING", ""), endpoints[endpoint])
            return response(start_response, HTTPStatus.OK, index.execute(endpoint, params))
        except QueryError as error:
            return response(start_response, error.status, {"error": str(error)})
        except (sqlite3.Error, ValueError, KeyError, IndexError, TypeError, ZeroDivisionError):
            logging.exception("Private spatial index query failed")
            return response(start_response, HTTPStatus.SERVICE_UNAVAILABLE,
                            {"error": "The spatial review index is temporarily unavailable."})

    return dispatch


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("index", type=Path)
    parser.add_argument("receipt", type=Path)
    parser.add_argument("--port", type=int, default=9191)
    args = parser.parse_args()
    with make_server("127.0.0.1", args.port, application(ReviewIndex(args.index, args.receipt))) as server:
        server.serve_forever()
