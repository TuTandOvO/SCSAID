"""Serve the complete, checksum-verified corrected Histone projection on loopback."""

import argparse
import csv
import io
import json
from pathlib import Path
from urllib.parse import parse_qsl
from wsgiref.simple_server import WSGIServer, make_server

ROUTE = "/api/review/chromatin/peak-overlap"
PORT = 9213
MAX_QUERY = 4_096
MAX_OFFSET = 500_000


class HistoneOverlapQuery:
    def __init__(self, source, *, production=False):
        from .histone_public_overlap import LIBRARIES, MANIFEST_HASH, PUBLIC_ROOT, RELEASE, PublicPeakOverlap

        self.overlap = PublicPeakOverlap(source)
        if production and len(self.overlap.records) != len(LIBRARIES):
            raise ValueError("The production overlap service needs all five pinned corrected public peak sets.")
        self.scope = "public" if production else "local-preview"
        self.provenance = {
            "source_release": RELEASE, "manifest_url": PUBLIC_ROOT + "manifest.tsv",
            "manifest_sha256": MANIFEST_HASH,
        }

    def read(self, raw_query):
        if len(raw_query) > MAX_QUERY:
            raise ValueError("Peak overlap query is too long.")
        pairs = parse_qsl(raw_query, keep_blank_values=True, strict_parsing=True, max_num_fields=6)
        query = dict(pairs)
        if len(pairs) != len(query):
            raise ValueError("Supply each overlap parameter once.")
        view = query.pop("view", "catalog")
        metadata = {"scope": self.scope, "scientific_status": "HOLD", "provenance": self.provenance}
        if view == "catalog" and not query:
            return {**metadata, "overlap": self.overlap.catalog()}
        if view != "comparison" or set(query) - {"sets", "mask", "offset", "limit", "format"}:
            raise ValueError("Invalid peak overlap query.")
        fmt = query.pop("format", "json")
        if fmt == "tsv" and not ({"offset", "limit"} & query.keys()):
            return self.overlap.export("Histone", query)
        if fmt != "json":
            raise ValueError("Choose a JSON page or full filtered TSV.")
        if int(query.get("offset", 0)) > MAX_OFFSET:
            raise ValueError("Peak overlap offset exceeds the supported range.")
        return {**self.overlap.query("Histone", query), **metadata}

    def response(self, raw_query):
        try:
            return "200 OK", self.read(raw_query)
        except KeyError:
            return "404 Not Found", {"error": "Unknown corrected public peak set."}
        except ValueError as error:
            return "400 Bad Request", {"error": str(error)}


def tsv_chunks(result):
    columns, rows = result
    buffer = io.StringIO()
    writer = csv.DictWriter(buffer, columns, delimiter="\t", lineterminator="\n")
    writer.writeheader()
    for index, row in enumerate(rows, 1):
        writer.writerow(row)
        if index % 256 == 0:
            yield buffer.getvalue().encode()
            buffer.seek(0)
            buffer.truncate()
    if text := buffer.getvalue():
        yield text.encode()


def application(query):
    def serve(environ, start_response):
        headers = []
        method = environ.get("REQUEST_METHOD")
        if environ.get("PATH_INFO") != ROUTE or environ.get("HTTP_X_MULTISAID_PUBLIC") != "1":
            status, result = "404 Not Found", {"error": "Unknown public overlap route."}
        elif method not in {"GET", "HEAD"}:
            status, result = "405 Method Not Allowed", {"error": "Use GET or HEAD for public peak-set overlap."}
            headers.append(("Allow", "GET, HEAD"))
        else:
            status, result = query.response(environ.get("QUERY_STRING", ""))

        headers.extend((
            ("Cache-Control", "no-store"),
            ("X-Content-Type-Options", "nosniff"),
        ))
        if isinstance(result, tuple):
            headers.extend((
                ("Content-Type", "text/tab-separated-values; charset=utf-8"),
                ("Content-Disposition", 'attachment; filename="histone-peak-overlap.tsv"'),
                ("Link", f'<{query.provenance["manifest_url"]}>; rel="describedby"'),
                ("X-MultiSAID-Source-Manifest-SHA256", query.provenance["manifest_sha256"]),
            ))
            start_response(status, headers)
            return [] if method == "HEAD" else tsv_chunks(result)
        body = json.dumps(result, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
        headers.extend((("Content-Type", "application/json; charset=utf-8"), ("Content-Length", str(len(body)))))
        start_response(status, headers)
        return [] if method == "HEAD" else [body]

    return serve


class LoopbackServer(WSGIServer):
    request_queue_size = 8

    def get_request(self):
        connection, address = super().get_request()
        connection.settimeout(12)
        return connection, address


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Verified public manifest, catalog and all five corrected BED files")
    parser.add_argument("--port", type=int, default=PORT)
    parser.add_argument("--check", action="store_true", help="Check the complete public sources without starting a server")
    args = parser.parse_args()
    try:
        query = HistoneOverlapQuery(args.source, production=True)
        if args.check:
            print(f"Verified {len(query.overlap.records)} checksum-pinned public Histone peak sets")
            return
        with make_server("127.0.0.1", args.port, application(query), server_class=LoopbackServer) as server:
            print(f"Public Histone peak overlap on 127.0.0.1:{server.server_port}", flush=True)
            server.serve_forever()
    except (OSError, ValueError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
