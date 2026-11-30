#!/usr/bin/env python3
"""Serve bounded mature miRNA profiles for a private scientific review."""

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


APPLICATION_ID = 0x4D534D43
SCHEMA_VERSION = 1
MODE = "private_candidate_review"
PREFIX = "/api/review/mirna/"
YIELD_REVIEW_PCT = 10
CLUSTER = r"h_mirbase_\d{5}"


def sha256(path):
    with path.open("rb") as handle:
        digest = hashlib.sha256()
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


class RequestError(ValueError):
    def __init__(self, message, status=HTTPStatus.BAD_REQUEST):
        super().__init__(message)
        self.status = status


def query_values(raw, keys):
    if not raw and not keys:
        return {}
    if len(raw) > 240:
        raise RequestError("The query is too long.")
    try:
        fields = parse_qs(raw, keep_blank_values=True, strict_parsing=True, encoding="utf-8",
                          errors="strict", max_num_fields=len(keys))
    except ValueError as error:
        raise RequestError("Invalid query parameters.") from error
    if fields.keys() != keys or any(len(items) != 1 or not items[0] for items in fields.values()):
        raise RequestError("Provide each required parameter once.")
    return {key: items[0] for key, items in fields.items()}


class ReviewIndex:
    def __init__(self, path, receipt_path):
        self.path = path.resolve(strict=True)
        receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
        if (receipt["mode"] != MODE or self.path.stat().st_size != receipt["index_bytes"]
                or sha256(self.path) != receipt["index_sha256"]):
            raise ValueError("Mature miRNA index differs from its pinned receipt")
        with closing(self.connection()) as db:
            if (db.execute("PRAGMA application_id").fetchone()[0] != APPLICATION_ID
                    or db.execute("PRAGMA user_version").fetchone()[0] != SCHEMA_VERSION):
                raise ValueError("Unexpected mature miRNA reviewer schema")
            meta = dict(db.execute("SELECT key,value FROM metadata"))
            self.libraries = [json.loads(row[0]) for row in db.execute("SELECT metadata FROM library ORDER BY run")]
        if (any(meta[key] != receipt[key] for key in ("mode", "study", "evidence_release", "harmonized_release"))
                or receipt["staged_libraries"] != len(self.libraries)
                or not 1 <= len(self.libraries) <= 50
                or any(row["public_visualization"] != "HOLD" for row in self.libraries)):
            raise ValueError("Mature miRNA catalog differs from its evidence receipt")
        self.catalog = {**meta, "feature_count": receipt["features"], "detected_features": receipt["detected_features"],
                        "excluded": receipt["excluded"], "yield_review_threshold_pct": YIELD_REVIEW_PCT,
                        "libraries": self.libraries}

    def connection(self):
        db = sqlite3.connect(f"{self.path.as_uri()}?mode=ro&immutable=1", uri=True)
        db.execute("PRAGMA query_only=ON")
        return db

    def search(self, query):
        search = query.lower()
        if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,63}", search):
            raise RequestError("Search by a mature miRNA name, accession, or cluster ID.")
        with closing(self.connection()) as db:
            rows = db.execute(
                """WITH matches AS (
                       SELECT id, id=? AS exact_match FROM feature WHERE id GLOB ?
                       UNION ALL
                       SELECT cluster, name_key=? OR accession_key=? FROM alias
                       WHERE name_key GLOB ? OR accession_key GLOB ?
                   )
                   SELECT f.id, f.label, f.detected, f.total, max(m.exact_match)
                   FROM matches m JOIN feature f ON f.id=m.id GROUP BY f.id
                   ORDER BY max(m.exact_match) DESC, f.detected DESC, f.total DESC, f.id LIMIT 21""",
                (search, search + "*", search, search, search + "*", search + "*"),
            ).fetchall()
        return {"matches": [{"id": item, "name": label, "detected_libraries": detected}
                            for item, label, detected, _, _ in rows[:20]], "more": len(rows) > 20}

    def profile(self, cluster):
        if not re.fullmatch(CLUSTER, cluster):
            raise RequestError("Invalid mature cluster ID.")
        with closing(self.connection()) as db:
            feature = db.execute("SELECT label,detected,total FROM feature WHERE id=?", (cluster,)).fetchone()
            if feature is None:
                raise RequestError("Cluster absent from this release.", HTTPStatus.NOT_FOUND)
            aliases = db.execute("SELECT name,accession FROM alias WHERE cluster=? ORDER BY name,accession", (cluster,))
            members = [{"name": name, "accession": accession} for name, accession in aliases]
            counts = dict(db.execute("SELECT run,count FROM expression WHERE cluster=?", (cluster,)))
        label, detected, total = feature
        values = [{"run": sample["run"], "count": counts.get(sample["run"], 0),
                   "cpm": round(1_000_000 * counts.get(sample["run"], 0) / sample["canonical_reads"], 6)}
                  for sample in self.libraries]
        return {"id": cluster, "name": label, "aliases": members, "detected_libraries": detected,
                "total_count": total, "values": values}


def application(index):
    routes = {"catalog": set(), "search": {"q"}, "profile": {"cluster"}}

    def respond(start, status, payload, headers=()):
        body = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
        start(f"{status.value} {status.phrase}", [("Content-Type", "application/json; charset=utf-8"),
              ("Content-Length", str(len(body))), ("Cache-Control", "no-store"),
              ("X-Content-Type-Options", "nosniff"), *headers])
        return [body]

    def dispatch(environ, start):
        path = environ["PATH_INFO"]
        endpoint = path.removeprefix(PREFIX)
        if not path.startswith(PREFIX) or endpoint not in routes:
            return respond(start, HTTPStatus.NOT_FOUND, {"error": "Unknown miRNA reviewer endpoint."})
        if environ["REQUEST_METHOD"] != "GET":
            return respond(start, HTTPStatus.METHOD_NOT_ALLOWED, {"error": "Use GET."}, [("Allow", "GET")])
        try:
            params = query_values(environ.get("QUERY_STRING", ""), routes[endpoint])
            if endpoint == "catalog":
                payload = index.catalog
                if environ.get("HTTP_X_MULTISAID_PUBLIC") == "1":
                    payload = {key: value for key, value in payload.items() if key != "excluded"}
                    payload["excluded_count"] = len(index.catalog["excluded"])
            elif endpoint == "search":
                payload = index.search(params["q"])
            else:
                payload = index.profile(params["cluster"])
            return respond(start, HTTPStatus.OK, payload)
        except RequestError as error:
            return respond(start, error.status, {"error": str(error)})
        except (sqlite3.Error, ValueError, KeyError, TypeError, ZeroDivisionError):
            logging.exception("Private mature miRNA query failed")
            return respond(start, HTTPStatus.SERVICE_UNAVAILABLE, {"error": "The miRNA reviewer is temporarily unavailable."})
    return dispatch


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("index", type=Path)
    parser.add_argument("receipt", type=Path)
    parser.add_argument("--port", type=int, default=9192)
    args = parser.parse_args()
    with make_server("127.0.0.1", args.port, application(ReviewIndex(args.index, args.receipt))) as server:
        server.serve_forever()
