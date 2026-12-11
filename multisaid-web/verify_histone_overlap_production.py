"""Smoke-test the explicit public overlap build and isolated read-only service."""

import argparse
from contextlib import contextmanager
import csv
from http.client import HTTPConnection
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import io
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Thread
from urllib.parse import urlencode, urlsplit

from build_site import HISTONE_OVERLAP_ENTRY, build
from downstream.histone_overlap_service import ROUTE

APP = Path(__file__).resolve().parent
PAGE = "/assays/chromatin/overlap/"
PAIR = (
    "EXP__human__CUTRUN__H3K27ac__GSE226425__GSE226425_H3K27ac_Healthy_2__73f16c0cc2",
    "EXP__human__CUTRUN__H3K27ac__GSE226425__GSE226425_H3K27ac_HS_3__0eff567945",
)
FILES = ("histone_overlap_service.py", "histone_public_overlap.py", "overlap.py")


def get(port, path, *, method="GET", marker=False):
    connection = HTTPConnection("127.0.0.1", port, timeout=12)
    try:
        connection.request(method, path, headers={"X-MultiSAID-Public": "1"} if marker else {})
        with connection.getresponse() as response:
            return response.status, dict(response.getheaders()), response.read()
    finally:
        connection.close()


def verify_builds(baseline, candidate):
    default = (baseline / "assays/chromatin/index.html").read_text()
    admitted = (candidate / "assays/chromatin/index.html").read_text()
    assert admitted.count(HISTONE_OVERLAP_ENTRY) == 1
    assert admitted.replace(HISTONE_OVERLAP_ENTRY, "", 1) == default
    assert not (baseline / PAGE.lstrip("/")).exists()
    workspace = (candidate / PAGE.lstrip("/") / "index.html").read_text()
    assert 'data-histone-peak-overlap' in workspace
    assert '/assets/histone-overlap-preview.js' in workspace
    assert '/assets/histone-overlap-preview.css' in workspace
    assert '/assets/chip-analysis.js' not in workspace


@contextmanager
def production_worker(runtime, source):
    package = runtime / "downstream"
    package.mkdir(parents=True)
    for filename in FILES:
        shutil.copyfile(APP / "downstream" / filename, package / filename)
    command = [sys.executable, "-B", "-s", "-m", "downstream.histone_overlap_service", str(source), "--port", "0"]
    with subprocess.Popen(command, cwd=runtime, stdout=subprocess.PIPE, text=True) as process:
        try:
            log = process.stdout.readline()
            found = re.search(r"127\.0\.0\.1:([0-9]+)", log)
            assert found, "The isolated production worker did not open a loopback socket"
            yield int(found[1])
        finally:
            process.terminate()
            process.wait(timeout=8)


@contextmanager
def candidate_site(root, worker):
    """Expose the flavor-specific static tree and model the exact stage route gate."""

    class Handler(SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(root), **kwargs)

        def do_GET(self):
            return self.overlap() if urlsplit(self.path).path == ROUTE else super().do_GET()

        def do_HEAD(self):
            return self.overlap() if urlsplit(self.path).path == ROUTE else super().do_HEAD()

        def do_POST(self):
            return self.overlap() if urlsplit(self.path).path == ROUTE else self.send_error(405)

        def overlap(self):
            if not (root / PAGE.lstrip("/") / "index.html").is_file():
                return self.send_error(404)
            status, headers, body = get(worker, self.path, method=self.command, marker=True)
            self.send_response(status)
            for key in ("Content-Type", "Content-Disposition", "Link", "X-MultiSAID-Source-Manifest-SHA256", "Allow"):
                if key in headers:
                    self.send_header(key, headers[key])
            self.send_header("Content-Length", headers.get("Content-Length", str(len(body))))
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as site:
        thread = Thread(target=site.serve_forever, daemon=True)
        thread.start()
        try:
            yield site.server_port
        finally:
            site.shutdown()
            thread.join(timeout=8)


def comparison(sets, **values):
    return ROUTE + "?" + urlencode({"view": "comparison", "sets": ",".join(sets), **values})


def verify_http(worker, enabled, disabled):
    assert get(worker, ROUTE)[0] == 404
    assert get(worker, "/api/downstream/catalog", marker=True)[0] == 404
    assert get(worker, ROUTE, method="POST", marker=True)[0] == 405
    assert get(disabled, ROUTE)[0] == 404
    assert get(disabled, PAGE)[0] == 404
    assert get(enabled, PAGE)[0] == 200
    status, _, data = get(enabled, ROUTE)
    catalog = json.loads(data)
    ids = [item["id"] for item in catalog["overlap"]]
    assert status == 200 and len(ids) == 5
    assert catalog["scope"] == "public" and catalog["scientific_status"] == "HOLD"
    assert len({item["sha256"] for item in catalog["overlap"]}) == 5

    for size in (2, 3, 4):
        sets = list(PAIR) + [key for key in ids if key not in PAIR][:size - 2]
        status, _, data = get(enabled, comparison(sets, limit=2))
        report = json.loads(data)
        assert status == 200 and len(report["sets"]) == size and len(report["rows"]) == 2
        assert report["jaccard"][0][1] == 0.2646427638960286
        assert report["provenance"] == catalog["provenance"]
        assert report["assembly"] == "GRCh38"

    assert get(enabled, comparison(ids))[0] == 400
    assert get(enabled, comparison(PAIR, limit=101))[0] == 400
    assert get(enabled, comparison(PAIR, offset=500001))[0] == 400
    assert get(enabled, comparison(PAIR, mask=4))[0] == 400
    assert get(enabled, comparison((*PAIR[:1], "unknown")))[0] == 404
    assert get(enabled, comparison(PAIR) + "&view=comparison")[0] == 400
    assert get(enabled, ROUTE + "?view=" + "x" * 4096)[0] == 400
    endpoint = comparison(PAIR, mask=3, format="tsv")
    status, headers, tsv = get(enabled, endpoint)
    assert status == 200 and 'filename="histone-peak-overlap.tsv"' in headers["Content-Disposition"]
    assert headers["X-MultiSAID-Source-Manifest-SHA256"] == catalog["provenance"]["manifest_sha256"]
    assert catalog["provenance"]["manifest_url"] in headers["Link"]
    rows = list(csv.DictReader(io.StringIO(tsv.decode()), delimiter="\t"))
    assert all(row["membership"] == "1 & 2" for row in rows)
    assert sum(int(row["bp"]) for row in rows) == 10064065
    assert get(enabled, endpoint, method="HEAD")[::2] == (200, b"")
    print("Verified flag-gated workspace and API, isolated five-source startup, 2–4 set pages, request bounds, and exact source-linked TSV.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("public_source", type=Path)
    parser.add_argument("--browser", action="store_true", help="Also run the desktop and mobile Playwright interaction checks")
    args = parser.parse_args()
    source = args.public_source.resolve()
    with TemporaryDirectory(prefix="multisaid-public-overlap-") as temporary:
        root = Path(temporary)
        baseline, candidate = root / "baseline", root / "admitted"
        build(baseline, public_data=True)
        build(candidate, public_data=True, public_histone_overlap=True)
        verify_builds(baseline, candidate)
        with production_worker(root / "worker", source) as worker, candidate_site(candidate, worker) as enabled, \
                candidate_site(baseline, worker) as disabled:
            verify_http(worker, enabled, disabled)
            if args.browser:
                import os
                env = dict(os.environ, HISTONE_OVERLAP_PRODUCTION="1")
                subprocess.run(
                    ["node", APP / "verify_histone_overlap_preview.cjs", f"http://127.0.0.1:{enabled}"],
                    env=env, check=True,
                )


if __name__ == "__main__":
    main()
