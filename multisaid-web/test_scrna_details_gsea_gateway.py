"""Verify the public gateway's isolated routing for Details comparison GSEA."""

from functools import partial
from hashlib import sha256
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from threading import Thread
import unittest

from scrna_gateway import Response
from scrna_public import DETAILS_GSEA_OWNER, PUBLIC_ORIGIN, PublicCatalog, PublicHandler


JOB = "0123456789abcdef" * 2
BODY = b'{"comparisonJobId":"057f13a6817d52a1","saidA":"SAID001","saidB":"SAID079","cellType":"Keratinocyte","gmtFile":"hallmark.gmt"}'


class Worker(BaseHTTPRequestHandler):
    def respond(self):
        payload = self.rfile.read(int(self.headers["Content-Length"])) if self.command == "POST" else b""
        self.server.records.append((self.command, self.path, dict(self.headers), payload))
        if self.command == "POST":
            status, data = 202, {"jobId": JOB, "state": "queued"}
        else:
            status, data = 200, {"state": "running"}
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    do_GET = do_POST = respond

    def log_message(self, *args):
        pass


class SampleCatalog(PublicCatalog):
    def read(self, path, query, kinds, **kwargs):
        if path == "/enrichment":
            assert "application/json" in kinds and "local_port" not in kwargs
            self.sample_enrichment_query = query
            return Response(200, "application/json", b'[{"term":"sample result"}]')
        return super().read(path, query, kinds, **kwargs)


class DetailsGseaGatewayTests(unittest.TestCase):
    def serve(self, handler):
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        server.records = []
        thread = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.015}, daemon=True)
        thread.start()
        self.addCleanup(thread.join, 1)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        return server

    def setUp(self):
        self.worker = self.serve(Worker)
        self.catalog = SampleCatalog(0, None, details_gsea_port=self.worker.server_port)
        self.gateway = self.serve(partial(PublicHandler, catalog=self.catalog))
        self.cookie = self.catalog.session_cookie + "=Browser.Session-A"
        self.owner = sha256(b"details-gsea:Browser.Session-A").hexdigest()[:32]

    def request(self, method, path, body=None, headers=None):
        with_connection = HTTPConnection("127.0.0.1", self.gateway.server_port, timeout=2)
        try:
            with_connection.request(method, path, body=body, headers=headers or {})
            with with_connection.getresponse() as response:
                data = response.read()
                return response.status, json.loads(data) if data else None
        finally:
            with_connection.close()

    def submit(self, *, path="/details-gsea", body=BODY, **overrides):
        headers = {"Origin": PUBLIC_ORIGIN, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/json",
                   "Cookie": self.cookie, **overrides}
        return self.request("POST", path, body, headers)

    def test_only_server_derived_owner_and_exact_routes(self):
        self.assertEqual(self.submit(**{DETAILS_GSEA_OWNER: "spoof"}), (202, {"jobId": JOB, "state": "queued"}))
        method, path, headers, body = self.worker.records[-1]
        self.assertEqual((method, path, body), ("POST", "/details-gsea", BODY))
        self.assertEqual(headers[DETAILS_GSEA_OWNER], self.owner)
        self.assertNotIn("Cookie", headers)
        self.assertNotIn("Origin", headers)

        for view in ("status", "result"):
            for verb in ("GET", "HEAD"):
                path = f"/details-gsea/{view}?jobId={JOB}"
                self.assertEqual(self.request(verb, path, headers={"Cookie": self.cookie,
                                                                   DETAILS_GSEA_OWNER: "spoof"})[0], 200)
                self.assertEqual(self.worker.records[-1][1], path)
                self.assertEqual(self.worker.records[-1][2][DETAILS_GSEA_OWNER], self.owner)

    def test_hides_jobs_without_a_details_session(self):
        path = f"/details-gsea/status?jobId={JOB}"
        self.assertEqual(self.request("GET", path, headers={DETAILS_GSEA_OWNER: self.owner})[0], 404)
        self.assertEqual(self.submit(Cookie="", **{DETAILS_GSEA_OWNER: self.owner})[0], 403)
        self.assertEqual(self.worker.records, [])

    def test_rejects_cross_origin_and_unexpected_requests(self):
        self.assertEqual(self.submit(Origin="https://example.com")[0], 403)
        self.assertEqual(self.submit(**{"Sec-Fetch-Site": "cross-site"})[0], 403)
        self.assertEqual(self.submit(**{"Content-Type": "text/plain"})[0], 415)
        self.assertEqual(self.submit(body=b"a" * 2049)[0], 413)
        self.assertEqual(self.submit(path="/details-gsea?other=1")[0], 400)
        self.assertEqual(self.request("POST", "/details-gsea/result", BODY)[0], 405)
        self.assertEqual(self.request("GET", "/details-gsea/extra", headers={"Cookie": self.cookie})[0], 404)
        for query in ("jobId=bad", f"jobId={JOB}&extra=1", f"jobId={JOB}&jobId={JOB}"):
            self.assertEqual(self.request("GET", "/details-gsea/status?" + query, headers={"Cookie": self.cookie})[0], 400)
        self.assertEqual(self.worker.records, [])

    def test_default_unavailable_and_sample_enrichment_uses_the_original_route(self):
        self.catalog.details_gsea_port = None
        self.assertEqual(self.request("GET", f"/details-gsea/result?jobId={JOB}", headers={"Cookie": self.cookie})[0], 404)
        self.assertEqual(self.submit()[0], 404)
        status, data = self.request("GET", "/enrichment?said=SAID001&gene_set=GO&filter=1")
        self.assertEqual((status, data), (200, [{"term": "sample result"}]))
        self.assertEqual(self.catalog.sample_enrichment_query, "said=SAID001&gene_set=GO&filter=1")
        self.assertEqual(self.worker.records, [])


if __name__ == "__main__":
    unittest.main()
