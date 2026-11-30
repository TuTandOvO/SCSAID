#!/usr/bin/env python3
"""Build the public MultiSAID pages and preview them on this computer."""

import argparse
from functools import partial
from http.client import HTTPException, HTTPSConnection
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
from threading import BoundedSemaphore
from urllib.parse import urlsplit

from build_site import build


PUBLIC_HOST = "skin-multisaid.com"
MANIFEST = "/data/20261125-chromatin-v1/release-manifest.json"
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
} | {"/site-search", MANIFEST}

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
        if target.path in PUBLIC_ROUTES:
            return self.serve_public_response(head_only)
        if head_only:
            return super().do_HEAD()
        return super().do_GET()

    def serve_public_response(self, head_only):
        if not PUBLIC_CONNECTIONS.acquire(timeout=4):
            return self.send_error(503, "Public data requests are busy. Try again.")
        connection = HTTPSConnection(PUBLIC_HOST, timeout=12)
        try:
            method = "HEAD" if head_only else "GET"
            connection.request(method, self.path, headers={"Accept": "application/json, image/*"})
            response = connection.getresponse()
            if 300 <= response.status < 400:
                return self.send_error(502, "Unexpected public endpoint redirect")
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
    args = parser.parse_args()
    with TemporaryDirectory(prefix="multisaid-preview-") as temporary:
        site = Path(temporary) / "site"
        build(site, public_data=True, release_manifest=MANIFEST)
        packages = Path(__file__).resolve().parents[1] / "packages" / "dist"
        shutil.copytree(packages, site / "packages")
        handler = partial(PreviewHandler, directory=str(site))
        with ThreadingHTTPServer(("127.0.0.1", args.port), handler) as server:
            print(f"http://127.0.0.1:{server.server_port}/assays/mirna/", flush=True)
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass


if __name__ == "__main__":
    main()
