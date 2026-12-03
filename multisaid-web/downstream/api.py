"""Loopback-only adapter for sealed, internal downstream analysis products."""

import argparse
import csv
import io
import json
import logging
import sqlite3
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from itertools import chain
from pathlib import Path
from threading import BoundedSemaphore
from urllib.parse import parse_qs, urlsplit

from .cells import Cells
from .histone_regions import HistoneRegions
from .differential import Differential
from .enrichment import enrichment_catalog, enrichment_query
from .profiles import Profiles
from .overlap import Overlap
from .marker_views import MarkerViews
from .paired_links import paired_links_catalog, paired_links_export, paired_links_query
from .mirror import LocalArchive

PREFIX = "/api/downstream/"


def tabular(columns, rows):
    buf = io.StringIO()
    writer = csv.writer(buf, delimiter="\t", lineterminator="\n")
    writer.writerow(columns)
    yield buf.getvalue()
    for row in rows:
        buf.seek(0)
        buf.truncate(0)
        writer.writerow([row.get(key) for key in columns])
        yield buf.getvalue()


class Analysis:
    def __init__(self, archive, cache, means=None, ssh=None):
        self.root = Path(archive).resolve()
        self.cache = Path(cache).resolve()
        source = LocalArchive(self.root, ssh)
        source.require(
            [
                self.root / name
                for name in (
                    "atac/index.tsv",
                    "atac/coordinate_views.tsv",
                    "tss/Histone.tsv",
                    "review/tss_index.tsv",
                )
            ]
        )
        self.differential = Differential(self.root, means or cache)
        self.profile = Profiles(self.root, source.require, self.cache / "profile_heat")
        self.cells = Cells(self.root, source.require)
        self.marker_views = MarkerViews(self.cells, self.cache, self.cache.parent / "atac-v8-20261123")
        self.overlap = Overlap(self.cache.parent / "chromatin-annotations-20260919")
        self.regions = HistoneRegions(self.cache)
        self.slots = BoundedSemaphore(4)

    def catalog(self, module):
        contrasts = self.differential.catalog(module)
        profiles = self.profile.catalog(module)
        enrichment = enrichment_catalog(self.cache, module)
        return dict(
            module=module,
            release="epigenomics_internal_20261203",
            status="internal / HOLD",
            studies=sorted({p["study"] for p in profiles}),
            contrasts=contrasts,
            profiles=profiles,
            enrichment=enrichment,
            overlap=self.overlap.catalog() if module == "Histone" else [],
            histone_regions=self.regions.catalog() if module == "Histone" else [],
            paired_links=paired_links_catalog(self.cache) if module == "ATAC" else {},
            cell_libraries=self.cells.catalog() if module == "ATAC" else [],
        )

    def result(self, route, module, p):
        if module not in {"ATAC", "Histone"}:
            raise ValueError("Choose ATAC or Histone")
        if route == "catalog":
            return self.catalog(module)
        if route == "differential":
            return self.differential.query(module, p.get("contrast", ""), p)
        if route == "enrichment":
            return enrichment_query(self.cache, module, p)
        if route == "profile":
            return self.profile.query(module, p)
        if route == "activity":
            return self.cells.activity(module, p)
        if route == "markers":
            return self.cells.markers(module, p)
        if route == "marker_view":
            return self.marker_views.query(module, p)
        if route == "overlap":
            return self.overlap.query(module, p)
        if route == "histone-regions" and module == "Histone":
            return self.regions.query(p)
        if route == "paired-links" and module == "ATAC":
            return paired_links_query(self.cache, p)
        raise KeyError("Unknown analysis endpoint")

    def export(self, route, module, p):
        if module not in {"ATAC", "Histone"}:
            raise ValueError("Choose ATAC or Histone")
        if route == "differential":
            yield from self.differential.export(module, p.get("contrast", ""), p)
        elif route == "enrichment":
            from .enrichment import enrichment_export

            columns, rows = enrichment_export(self.cache, module, p)
            yield from tabular(columns, rows)
        elif route == "profile":
            data = self.profile.query(module, p)
            names = ["module", "library", "build", "version", "unit", "name", "gene_id"] + [
                str(n) for n in data["positions"]
            ]
            rows = ({**data, **s, **dict(zip(names[7:], s["values"]))} for s in data["series"])
            yield from tabular(names, rows)
        elif route == "markers":
            yield from self.cells.export_markers(module, p)
        elif route == "overlap":
            columns, rows = self.overlap.export(module, p)
            yield from tabular(columns, rows)
        elif route == "histone-regions" and module == "Histone":
            columns, rows = self.regions.export(self.regions.query(p))
            yield from tabular(columns, rows)
        elif route == "paired-links" and module == "ATAC":
            columns, rows = paired_links_export(self.cache,p)
            yield from tabular(columns, rows)
        elif route == "activity":
            report = self.cells.activity(module, p)
            fields = ["cluster", "n", "measured", "mean", "fraction", "q1", "median", "q3"]
            columns = ["library", "gene", "symbol", "unit"] + fields
            rows = ({**{k: report[k] for k in columns[:4]}, **row} for row in report["clusters"])
            yield from tabular(columns, rows)
        else:
            raise ValueError("TSV is unavailable for this endpoint")

    def serve(self, h, head=False):
        split = urlsplit(h.path)
        if (
            h.headers.get("Host", "").split(":", 1)[0] not in {"localhost", "127.0.0.1"}
            or h.headers.get("Sec-Fetch-Site") == "cross-site"
        ):
            return h.send_error(403)
        if not self.slots.acquire(timeout=4):
            return h.send_error(503, "Busy; retry shortly")
        try:
            if len(h.path) > 4096:
                return h.send_error(414)
            params = parse_qs(split.query, keep_blank_values=True, max_num_fields=32)
            if any(len(v) != 1 for v in params.values()):
                raise ValueError("Repeated parameter")
            p = {k: v[0] for k, v in params.items()}
            module = p.pop("module", "")
            fmt = p.pop("format", "json")
            route = split.path[len(PREFIX) :]
            if fmt == "tsv":
                items = iter(self.export(route, module, p))
                first = next(items)
                h.send_response(200)
                h.send_header("Content-Type", "text/tab-separated-values; charset=utf-8")
                h.send_header("Content-Disposition", f'attachment; filename="{module}-{route}.tsv"')
                h.send_header("Cache-Control", "private, no-store")
                h.send_header("X-Content-Type-Options", "nosniff")
                h.end_headers()
                if not head:
                    block = bytearray()
                    for line in chain([first], items):
                        block.extend(line.encode("utf-8"))
                        if len(block) >= 65536:
                            h.wfile.write(block)
                            block.clear()
                    if block:
                        h.wfile.write(block)
                return
            if fmt != "json":
                raise ValueError("Choose JSON or TSV")
            data = self.result(route, module, p)
            self.send(h, 200, data, head)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except FileNotFoundError:
            self.send(
                h, 503, {"error": "The required release file has not been staged in this preview."}, head
            )
        except KeyError as exc:
            self.send(h, 404, {"error": str(exc.args[0])}, head)
        except (ValueError, TypeError) as exc:
            self.send(h, 400, {"error": str(exc)}, head)
        except (OSError, sqlite3.Error):
            logging.exception("Release read failed")
            self.send(h, 503, {"error": "The analysis file could not be read."}, head)
        finally:
            self.slots.release()

    @staticmethod
    def send(h, code, obj, head):
        body = json.dumps(obj, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
        h.send_response(code)
        h.send_header("Content-Type", "application/json; charset=utf-8")
        h.send_header("Cache-Control", "private, no-store")
        h.send_header("X-Content-Type-Options", "nosniff")
        h.send_header("Content-Length", str(len(body)))
        h.end_headers()
        if not head:
            h.wfile.write(body)


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if not self.path.startswith(PREFIX):
            return self.send_error(404)
        self.server.analysis.serve(self)

    def do_HEAD(self):
        if not self.path.startswith(PREFIX):
            return self.send_error(404)
        self.server.analysis.serve(self, True)


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("archive", type=Path)
    ap.add_argument("cache", type=Path)
    ap.add_argument("--means", type=Path)
    ap.add_argument("--port", type=int, default=8857)
    args = ap.parse_args()
    service = Analysis(args.archive, args.cache, args.means)
    with ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as server:
        server.analysis = service
        print(f"Internal analysis ready on loopback port {server.server_port}", flush=True)
        server.serve_forever()
