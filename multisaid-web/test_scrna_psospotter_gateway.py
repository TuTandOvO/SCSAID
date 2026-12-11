"""Exercise the public psoSpotter routing through complete HTTP requests."""

from contextlib import contextmanager
from functools import partial
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
from threading import Thread
import unittest
from unittest.mock import patch

from scrna_gateway import SOURCE_HOST
from scrna_navigate import PSOSPOTTER_POST, PSOSPOTTER_SESSION, PSOSPOTTER_UPLOAD_MAX
from scrna_public import ISOLATED_PSOSPOTTER_SESSION, PUBLIC_ORIGIN, PublicCatalog, PublicHandler


JOB = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
STATUS = f"/psospotter/status?jobId={JOB}"
RESULT = f"/psospotter/result?jobId={JOB}"
LEGACY_COOKIE = f"{PSOSPOTTER_SESSION}=legacy-browser"
ISOLATED_COOKIE = f"{ISOLATED_PSOSPOTTER_SESSION}=isolated-browser"
BOTH_COOKIES = f"{LEGACY_COOKIE}; {ISOLATED_COOKIE}; JSESSIONID=untrusted"
PUBLIC_HEADERS = {"Origin": PUBLIC_ORIGIN, "Sec-Fetch-Site": "same-origin"}
UPLOAD_HEADERS = {**PUBLIC_HEADERS, "Content-Type": "multipart/form-data; boundary=test"}
UPLOAD = b"--test\r\nContent-Disposition: form-data; name=\"mode\"\r\n\r\nsingle\r\n--test--\r\n"
PAGE = b"""<html><head><title>psoSpotter</title></head><body>
<main class="search-page psospotter-page" id="main-content"><h1>psoSpotter</h1></main>
<script src="/JS/psospotter.js"></script></body></html>"""
HEADER = Path(__file__).parent / "shared_web/includes/multisaid-scrna-header.html"


class UpstreamHandler(BaseHTTPRequestHandler):
    def __init__(self, *args, name, calls, replies, **kwargs):
        self.name = name
        self.calls = calls
        self.replies = replies
        super().__init__(*args, **kwargs)

    def serve(self):
        received = self.rfile.read(int(self.headers.get("Content-Length", "0")))
        self.calls.append((self.name, self.command, self.path, self.headers.get("Cookie"), received))
        status, kind, body = self.replies.get((self.name, self.path), (
            200, "application/json", json.dumps({"backend": self.name}).encode(),
        ))
        if status is None:
            self.close_connection = True
            return
        self.send_response(status)
        self.send_header("Content-Type", kind)
        if self.command == "POST":
            self.send_header("Set-Cookie", "unrelated=must-not-be-forwarded")
            self.send_header("Set-Cookie", f"JSESSIONID={self.name}-new; Path=/; HttpOnly")
        self.end_headers()
        self.wfile.write(body)

    do_GET = do_POST = serve

    def log_message(self, *args):
        pass


@contextmanager
def server(handler):
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as service:
        service.timeout = 3
        thread = Thread(target=service.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True)
        thread.start()
        try:
            yield service.server_port
        finally:
            service.shutdown()
            thread.join()


class PublicPsoSpotterTests(unittest.TestCase):
    def setUp(self):
        self.calls = []
        self.replies = {("legacy", "/psospotter.jsp"): (200, "text/html", PAGE)}

        def upstream(name):
            return partial(UpstreamHandler, name=name, calls=self.calls, replies=self.replies)

        self.legacy_port = self.enterContext(server(upstream("legacy")))
        self.isolated_port = self.enterContext(server(upstream("isolated")))
        self.enterContext(patch("scrna_gateway.LoopbackHTTPS", side_effect=self.legacy_connection))

    def legacy_connection(self, host, port, *, timeout):
        self.assertEqual(host, SOURCE_HOST)
        self.assertEqual(port, self.legacy_port)
        return HTTPConnection("127.0.0.1", port, timeout=timeout)

    def gateway(self, *, enabled=True, read_only=False):
        catalog = PublicCatalog(self.legacy_port, HEADER, psospotter_port=self.isolated_port if enabled else None,
                                psospotter_read_only=read_only)
        return self.enterContext(server(partial(PublicHandler, catalog=catalog)))

    def request(self, port, method, path, *, headers=None, cookie=None, body=None):
        request_headers = dict(headers or {})
        if cookie:
            request_headers["Cookie"] = cookie
        connection = HTTPConnection("127.0.0.1", port, timeout=3)
        try:
            connection.request(method, path, body=body, headers=request_headers)
            response = connection.getresponse()
            return response.status, response.headers, response.read()
        finally:
            connection.close()

    def upload(self, port, cookie=BOTH_COOKIES):
        return self.request(port, "POST", PSOSPOTTER_POST, headers=UPLOAD_HEADERS, cookie=cookie, body=UPLOAD)

    def set_reply(self, name, path, status, kind="application/json"):
        self.replies[name, path] = status, kind, b'{"fixture":"test"}'

    def assert_cookie(self, headers, name, value):
        self.assertEqual(headers.get_all("Set-Cookie"), [
            f"{name}={value}; Path=/psospotter; HttpOnly; Secure; SameSite=Lax",
        ])

    def test_enabled_submission_isolated_under_separate_cookie(self):
        port = self.gateway()
        status, headers, _ = self.upload(port)
        self.assertEqual(status, 200)
        self.assert_cookie(headers, ISOLATED_PSOSPOTTER_SESSION, "isolated-new")
        self.assertEqual(self.calls, [("isolated", "POST", PSOSPOTTER_POST, "JSESSIONID=isolated-browser", UPLOAD)])
        self.calls.clear()
        self.assertEqual(self.upload(port, LEGACY_COOKIE)[0], 200)
        self.assertEqual(self.calls, [("isolated", "POST", PSOSPOTTER_POST, None, UPLOAD)])

    def test_default_behavior_and_read_only_rollback(self):
        for config in ({"enabled": False}, {"read_only": True}):
            with self.subTest(config=config):
                port = self.gateway(**config)
                status, headers, _ = self.upload(port)
                self.assertEqual(status, 200)
                self.assert_cookie(headers, PSOSPOTTER_SESSION, "legacy-new")
                self.assertEqual(self.request(port, "GET", STATUS, cookie=BOTH_COOKIES)[0], 200)
                expected = ("isolated", "JSESSIONID=isolated-browser") if config.get("read_only") else (
                    "legacy", "JSESSIONID=legacy-browser")
                self.assertEqual(self.calls, [
                    ("legacy", "POST", PSOSPOTTER_POST, "JSESSIONID=legacy-browser", UPLOAD),
                    (expected[0], "GET", STATUS, expected[1], b""),
                ])
                self.calls.clear()

    def test_present_cookies_route_job_reads_without_leaking_sessions(self):
        port = self.gateway()
        for cookie, expected in (
            (BOTH_COOKIES, ("isolated", "JSESSIONID=isolated-browser")),
            (ISOLATED_COOKIE, ("isolated", "JSESSIONID=isolated-browser")),
            (LEGACY_COOKIE, ("legacy", "JSESSIONID=legacy-browser")),
            ("JSESSIONID=untrusted", ("legacy", None)),
        ):
            with self.subTest(cookie=cookie):
                for method, path in (("GET", STATUS), ("HEAD", RESULT)):
                    status, headers, body = self.request(port, method, path, cookie=cookie)
                    self.assertEqual(status, 200)
                    self.assertIsNone(headers.get("Set-Cookie"))
                    self.assertEqual(self.calls.pop(), (expected[0], "GET", path, expected[1], b""))
                    if method == "HEAD":
                        self.assertEqual(body, b"")

    def test_only_authenticated_legacy_lookup_after_isolated_http_404(self):
        port = self.gateway()
        for kind in ("application/json", "text/html"):
            with self.subTest(kind=kind):
                self.set_reply("isolated", RESULT, 404, kind)
                self.assertEqual(self.request(port, "GET", RESULT, cookie=BOTH_COOKIES)[0], 200)
                self.assertEqual(self.calls, [
                    ("isolated", "GET", RESULT, "JSESSIONID=isolated-browser", b""),
                    ("legacy", "GET", RESULT, "JSESSIONID=legacy-browser", b""),
                ])
                self.calls.clear()
                self.assertEqual(self.request(port, "GET", RESULT, cookie=ISOLATED_COOKIE)[0], 404)
                self.assertEqual(self.calls, [("isolated", "GET", RESULT, "JSESSIONID=isolated-browser", b"")])
                self.calls.clear()

    def test_transport_failures_and_post_errors_never_fall_back(self):
        port = self.gateway()
        for upstream_status, kind, expected in (
            (500, "application/json", 500),
            (302, "application/json", 502),
            (200, "text/html", 502),
            (None, "application/json", 502),
        ):
            with self.subTest(upstream_status=upstream_status):
                self.set_reply("isolated", STATUS, upstream_status, kind)
                self.assertEqual(self.request(port, "GET", STATUS, cookie=BOTH_COOKIES)[0], expected)
                self.assertEqual(self.calls.pop()[0], "isolated")
                self.assertEqual(self.calls, [])
        self.set_reply("isolated", PSOSPOTTER_POST, 404)
        status, headers, _ = self.upload(port)
        self.assertEqual(status, 404)
        self.assertIsNone(headers.get("Set-Cookie"))
        self.assertEqual(self.calls, [("isolated", "POST", PSOSPOTTER_POST, "JSESSIONID=isolated-browser", UPLOAD)])

    def test_guardrails_and_non_job_routes(self):
        port = self.gateway()
        for method, path, supplied, body, expected in (
            ("GET", "/psospotter", {}, None, 405),
            ("GET", "/WEB-INF/web.xml", {}, None, 404),
            ("GET", "/psospotter/status?jobId=invalid", {}, None, 400),
            ("GET", STATUS + f"&jobId={JOB}", {}, None, 400),
            ("POST", PSOSPOTTER_POST + "?unexpected=1", UPLOAD_HEADERS, UPLOAD, 400),
            ("POST", PSOSPOTTER_POST, {**UPLOAD_HEADERS, "Origin": "https://other.example"}, UPLOAD, 403),
            ("POST", PSOSPOTTER_POST, {**UPLOAD_HEADERS, "Sec-Fetch-Site": "cross-site"}, UPLOAD, 403),
            ("POST", PSOSPOTTER_POST, {**UPLOAD_HEADERS, "Content-Type": "application/json"}, UPLOAD, 415),
            ("POST", PSOSPOTTER_POST, {**UPLOAD_HEADERS, "Content-Length": str(PSOSPOTTER_UPLOAD_MAX + 1)},
             UPLOAD, 413),
        ):
            with self.subTest(method=method, path=path, expected=expected):
                self.assertEqual(self.request(port, method, path, headers=supplied, cookie=BOTH_COOKIES, body=body)[0],
                                 expected)
                self.assertEqual(self.calls, [])
        status, headers, body = self.request(port, "GET", "/psospotter.jsp", cookie=BOTH_COOKIES)
        self.assertEqual(status, 200)
        self.assertIn(b"<title>psoSpotter | MultiSAID</title>", body)
        self.assertIn("connect-src 'self'", headers["Content-Security-Policy"])
        self.assertIn("form-action 'self'", headers["Content-Security-Policy"])
        self.assertIn("frame-ancestors 'none'", headers["Content-Security-Policy"])
        self.assertEqual(self.calls, [("legacy", "GET", "/psospotter.jsp", None, b"")])


if __name__ == "__main__":
    unittest.main()
