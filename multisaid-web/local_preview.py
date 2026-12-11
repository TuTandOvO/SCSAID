#!/usr/bin/env python3
"""Build the public MultiSAID pages and preview them on this computer."""

import argparse
from functools import partial
from http.client import HTTPConnection, HTTPException, HTTPSConnection
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import re
import shutil
from tempfile import TemporaryDirectory
from threading import BoundedSemaphore
from urllib.parse import parse_qs, urlsplit

from build_site import build, copy_mirna_references
from downstream.chromatin_states import ROUTE as CHROMATIN_STATES_ROUTE, ChromatinStates, response as state_response
from downstream.histone_overlap_preview import (
    PAGE as HISTONE_OVERLAP_PAGE, ROUTE as HISTONE_OVERLAP_ROUTE, HistoneOverlapPreview, install_preview_page,
)
from full_catalog.inventory_api import Inventory, application


PUBLIC_HOST = "skin-multisaid.com"
MANIFEST = "/data/20261125-chromatin-v1/release-manifest.json"
BIGWIG = re.compile(r"/data/20261125-chromatin-v1/artifacts/chromatin/cataloged/data/tracks/bigwig/"
                    r"(?:human|mouse)/(?P<sample>GSM[0-9]+)/(?P=sample)\.CPM\.bw")
ASSAYS = ("atac", "spatial", "wgbs", "mirna", "chromatin")
REVIEW_ROUTES = {
    "atac": ("catalog", "interval"),
    "spatial": ("catalog", "slide", "histology", "search", "expression"),
    "wgbs": ("catalog", "bins"),
    "mirna": ("catalog", "search", "profile"),
    "chromatin": ("catalog", "interval"),
}
PUBLIC_ROUTES = {
    f"/api/inventory/{assay}/{route}"
    for assay in ASSAYS for route in ("datasets", "detail", "query")
} | {
    f"/api/review/{assay}/{route}"
    for assay, routes in REVIEW_ROUTES.items() for route in routes
} | {
    f"/api/review/{assay}/analysis" for assay in ("spatial", "wgbs", "mirna", "chromatin")
} | {
    "/site-search", MANIFEST, "/api/inventory/mirna/expression-profile",
    "/api/atac/matrix", "/api/chromatin/matrix", "/api/chromatin/annotations",
}
PUBLIC_ATAC_DOWNSTREAM = {
    f"/api/downstream/{route}" for route in ("catalog", "enrichment", "differential", "activity",
                                             "markers", "marker_view", "profile", "paired-links")
}
CROSS_OMICS_INDEX = re.compile(r"/cross-omics/data/(?:id-[0-9]{2}|symbol-[A-Z0-9_.-]{1,2})\.json")

MAX_RESPONSE = 8 * 1024 * 1024
PUBLIC_CONNECTIONS = BoundedSemaphore(6)


class PreviewHandler(SimpleHTTPRequestHandler):
    def do_GET(self):
        self.serve_preview(head_only=False)

    def do_HEAD(self):
        self.serve_preview(head_only=True)

    def serve_preview(self, head_only):
        address = self.headers.get("Host", "").split(":", 1)[0]
        if address not in {"127.0.0.1", "localhost"}:
            return self.send_error(403, "Open the preview on localhost")
        if len(self.path) > 4096:
            return self.send_error(414)
        target = urlsplit(self.path)
        if target.scheme or target.netloc:
            return self.send_error(400)
        if target.path == CHROMATIN_STATES_ROUTE:
            return self.serve_chromatin_states(target.query, head_only)
        if target.path == HISTONE_OVERLAP_ROUTE:
            overlap = self.server.histone_overlap
            if overlap is None:
                return self.send_error(404)
            return overlap.serve(self, target.query, head_only)
        if target.path.startswith("/api/downstream/"):
            if self.server.downstream is not None:
                return self.server.downstream.serve(self, head_only)
            if target.path in PUBLIC_ATAC_DOWNSTREAM and parse_qs(target.query).get("module") == ["ATAC"]:
                return self.serve_public_response(head_only)
            return self.send_error(404)
        if self.server.mirna_api and target.path.startswith("/api/inventory/mirna/"):
            def respond(status, headers):
                self.send_response(int(status.split()[0]))
                for name, value in headers:
                    self.send_header(name, value)
                self.end_headers()
            result = self.server.mirna_api({"PATH_INFO": target.path, "QUERY_STRING": target.query,
                                            "REQUEST_METHOD": "GET"}, respond)
            if not head_only:
                try:
                    self.wfile.write(b"".join(result))
                except (BrokenPipeError, ConnectionResetError):
                    pass
            return
        if target.path in self.server.data_ports:
            return self.serve_public_response(head_only, local_port=self.server.data_ports[target.path])
        if BIGWIG.fullmatch(target.path) and not target.query:
            requested = self.headers.get("Range", "")
            match = re.fullmatch(r"bytes=([0-9]{1,15})-([0-9]{1,15})", requested)
            if not match or not 0 <= int(match[2]) - int(match[1]) < 1024 * 1024:
                return self.send_error(416, "Request a track byte range up to 1 MiB.")
            return self.serve_public_response(head_only, requested)
        if target.path in PUBLIC_ROUTES or (not target.query and CROSS_OMICS_INDEX.fullmatch(target.path)):
            return self.serve_public_response(head_only)
        if head_only:
            return super().do_HEAD()
        return super().do_GET()

    def serve_chromatin_states(self, query, head_only):
        reference = self.server.chromatin_states
        if reference is None:
            return self.send_error(404)
        status, body = state_response(reference, query)
        self.send_response(int(status.partition(" ")[0]))
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if not head_only:
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def serve_public_response(self, head_only, requested_range=None, local_port=None):
        if not PUBLIC_CONNECTIONS.acquire(timeout=4):
            return self.send_error(503, "Public data requests are busy. Try again.")
        connection = (HTTPConnection("127.0.0.1", local_port, timeout=20) if local_port
                      else HTTPSConnection(PUBLIC_HOST, timeout=12))
        try:
            method = "HEAD" if head_only else "GET"
            headers = {"Accept": "application/json, image/*"}
            if requested_range:
                headers = {"Range": requested_range, "Accept-Encoding": "identity"}
            connection.request(method, self.path, headers=headers)
            response = connection.getresponse()
            if 300 <= response.status < 400:
                return self.send_error(502, "Unexpected public endpoint redirect")
            if requested_range and response.status == 200:
                return self.send_error(502, "The public track ignored the requested byte range.")
            body = response.read(MAX_RESPONSE + 1)
        except (OSError, HTTPException):
            return self.send_error(502, "Public data service unavailable. Check your connection and retry.")
        finally:
            connection.close()
            PUBLIC_CONNECTIONS.release()

        if len(body) > MAX_RESPONSE:
            return self.send_error(502, "Public endpoint exceeded the preview response limit")
        self.send_response(response.status)
        self.send_header("Content-Type", response.headers.get("Content-Type", "application/octet-stream"))
        self.send_header("X-Content-Type-Options", "nosniff")
        if requested_range and response.getheader("Content-Range"):
            self.send_header("Content-Range", response.getheader("Content-Range"))
        length = response.headers.get("Content-Length") if head_only else str(len(body))
        if length is not None:
            self.send_header("Content-Length", length)
        self.end_headers()
        if not head_only:
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass  # The browser cancelled a search while this response was in flight.

    def list_directory(self, path):
        self.send_error(404)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8789, help="Loopback port (default 8789)")
    parser.add_argument("--mirna-inventory", type=Path, help="Inventory root containing the validated mirna/ index")
    evidence = parser.add_mutually_exclusive_group()
    evidence.add_argument("--public-mirna-evidence", type=Path, help="Verified reference files for the public microRNA build")
    evidence.add_argument("--mirna-evidence", type=Path, help="Private preview directory with the two pinned evidence files")
    parser.add_argument("--atac-matrix-port", type=int, help="Loopback port of the ATAC count matrix service")
    parser.add_argument("--wgbs-sample-review", action="store_true", help="Preview the WGBS library QC explorer on localhost")
    parser.add_argument("--chip-matrix-port", type=int, help="Loopback port of the chromatin matrix service")
    parser.add_argument("--chromatin-states-index", type=Path, help="Verified Roadmap chromatin-state SQLite index")
    parser.add_argument("--histone-overlap-source", type=Path, help="Verified public Histone manifest, catalog and corrected BEDs")
    parser.add_argument("--chip-annotation-port", type=int, help="Loopback port of the annotated peak service")
    parser.add_argument("--downstream-archive", type=Path, help="Verified local copy of the sealed epigenomics archive")
    parser.add_argument("--downstream-cache", type=Path, help="Local directory with the derived SQLite indexes")
    parser.add_argument("--downstream-ssh-host", help="Optional private HPC host to fill missing sealed HDF5 files on request")
    parser.add_argument("--downstream-ssh-port", type=int, default=17953)
    parser.add_argument("--downstream-ssh-control", type=Path, help="Existing SSH control socket for the isolated preview")
    args = parser.parse_args()
    try:
        states = ChromatinStates(args.chromatin_states_index) if args.chromatin_states_index else None
        overlap = HistoneOverlapPreview(args.histone_overlap_source) if args.histone_overlap_source else None
    except (OSError, ValueError) as error:
        parser.error(str(error))
    downstream = None
    if bool(args.downstream_archive) != bool(args.downstream_cache):
        parser.error("Pass both --downstream-archive and --downstream-cache.")
    if args.downstream_ssh_host and not args.downstream_archive:
        parser.error("The optional SSH cache requires a downstream archive.")
    if args.downstream_archive:
        from downstream.api import Analysis
        from downstream.mirror import ssh_cmd
        ssh = None
        if args.downstream_ssh_host:
            ssh = ssh_cmd(args.downstream_ssh_host, args.downstream_ssh_port, args.downstream_ssh_control)
        downstream = Analysis(args.downstream_archive, args.downstream_cache, ssh=ssh)
    services = {route: port for route, port in (("/api/atac/matrix", args.atac_matrix_port), ("/api/chromatin/matrix", args.chip_matrix_port),
                ("/api/chromatin/annotations", args.chip_annotation_port)) if port is not None}
    if len(set(services.values())) != len(services) or any(
            not 1 <= port <= 65535 or port == args.port for port in services.values()):
        parser.error("Use a distinct valid loopback port for the data service.")
    features = {"wgbs_sample_review": args.wgbs_sample_review, "downstream_review": downstream is not None,
                "atac_matrices": bool(args.atac_matrix_port), "chip_matrices": bool(args.chip_matrix_port),
                "chip_annotations": bool(args.chip_annotation_port)}
    with TemporaryDirectory(prefix="multisaid-preview-") as temporary:
        site = Path(temporary) / "site"
        if args.mirna_evidence:
            build(site, full_inventory=True, review=True, spatial_review=True, chromatin_review=True,
                  wgbs_review=True, mirna_review=True, mirna_targets=True, mirna_enrichment=True,
                  defer_mirna_evidence=True, **features)
            try:
                copy_mirna_references(args.mirna_evidence, site)
            except ValueError as error:
                parser.error(str(error))
        else:
            build(site, public_data=True, release_manifest=MANIFEST, public_mirna_evidence=args.public_mirna_evidence, **features)
        if overlap:
            install_preview_page(site)
        packages = Path(__file__).resolve().parents[1] / "packages" / "dist"
        shutil.copytree(packages, site / "packages")
        handler = partial(PreviewHandler, directory=str(site))
        with ThreadingHTTPServer(("127.0.0.1", args.port), handler) as server:
            server.downstream = downstream
            server.chromatin_states = states
            server.histone_overlap = overlap
            server.data_ports = services
            server.mirna_api = application(Inventory(args.mirna_inventory, ("mirna",))) if args.mirna_inventory else None
            if downstream:
                assay = "accessibility"
            elif args.wgbs_sample_review:
                assay = "methylation"
            else:
                assay = "accessibility" if args.atac_matrix_port else "chromatin" if (services or states or overlap) else "mirna"
            print(f"http://127.0.0.1:{server.server_port}/assays/{assay}/", flush=True)
            if downstream:
                print(f"Histone downstream: http://127.0.0.1:{server.server_port}/assays/chromatin/?analysis=downstream",
                      flush=True)
            if overlap:
                print(f"Histone peak overlap: http://127.0.0.1:{server.server_port}{HISTONE_OVERLAP_PAGE}", flush=True)
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass


if __name__ == "__main__":
    main()
