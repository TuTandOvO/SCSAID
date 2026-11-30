#!/usr/bin/env python3
"""Run Firefox against the real Visium candidate on a processing-host loopback."""

import argparse
import base64
from contextlib import closing
from http.client import HTTPConnection
import json
from pathlib import Path
from socket import socket
from socketserver import ThreadingMixIn
from subprocess import Popen, check_output
from threading import Thread
from time import monotonic, sleep
from urllib.parse import urlsplit
from wsgiref.simple_server import WSGIServer, make_server

from websocket import create_connection

from review_api import PREFIX, ReviewIndex, application, checksum
from verify_review import Client, verify as verify_http


STATIC_TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
                ".css": "text/css; charset=utf-8", ".ttf": "font/ttf", ".webp": "image/webp"}
PREVIEW_CSP = "default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
RENDERED_HISTOLOGY = """
const canvas = element('map'), toggle = element('histology');
const rendered = canvas.toDataURL();
toggle.click();
const layerChanged = rendered !== canvas.toDataURL();
toggle.click();
return layerChanged && rendered === canvas.toDataURL();
"""


class ThreadedServer(ThreadingMixIn, WSGIServer):
    daemon_threads = True


def preview(site, api):
    def dispatch(env, start):
        path = env["PATH_INFO"]
        if path.startswith(PREFIX):
            return api(env, start)
        file = (site / path.lstrip("/")).resolve()
        if file.is_dir():
            file = (file / "index.html").resolve()
        if env["REQUEST_METHOD"] != "GET" or not file.is_relative_to(site) or file.suffix not in STATIC_TYPES or not file.is_file():
            start("404 Not Found", [("Content-Length", "0")])
            return [b""]
        body = file.read_bytes()
        start("200 OK", [("Content-Type", STATIC_TYPES[file.suffix]), ("Content-Length", str(len(body))),
                         ("Cache-Control", "no-store"), ("X-Content-Type-Options", "nosniff"),
                         ("Content-Security-Policy", PREVIEW_CSP)])
        return [body]
    return dispatch


class Browser:
    def __init__(self, port):
        self.port = port
        self.session = None
        self.bidi = None
        self.request_id = 0

    def request(self, method, endpoint, payload=None):
        body = json.dumps(payload).encode() if payload is not None else None
        with closing(HTTPConnection("127.0.0.1", self.port, timeout=45)) as conn:
            conn.request(method, endpoint, body=body, headers={"Content-Type": "application/json"})
            result = conn.getresponse()
            message = json.loads(result.read())["value"]
            if result.status >= 400:
                raise RuntimeError(f"WebDriver {endpoint}: {message.get('error')}: {message.get('message')}")
            return message

    def command(self, method, path, payload=None):
        return self.request(method, f"/session/{self.session}{path}", payload)

    def start(self, binary):
        response = self.request("POST", "/session", {"capabilities": {"alwaysMatch": {"browserName": "firefox",
            "webSocketUrl": True,
            "moz:firefoxOptions": {"binary": str(binary), "args": ["-headless"], "prefs": {
                "app.update.service.enabled": False, "datareporting.healthreport.uploadEnabled": False,
                "network.proxy.type": 1, "network.proxy.http": "127.0.0.1", "network.proxy.http_port": 9,
                "network.proxy.ssl": "127.0.0.1", "network.proxy.ssl_port": 9,
                "network.proxy.no_proxies_on": "localhost, 127.0.0.1", "network.trr.mode": 5,
            }}}}})
        self.session = response["sessionId"]
        capabilities = response["capabilities"]
        address = urlsplit(capabilities["webSocketUrl"])
        if address.scheme != "ws" or address.hostname not in {"127.0.0.1", "localhost"}:
            raise ValueError("Firefox BiDi is outside the expected loopback test scope")
        self.bidi = create_connection(address.geturl(), timeout=15, suppress_origin=True)
        contexts = self.bidi_command("browsingContext.getTree", {"maxDepth": 0})["contexts"]
        if len(contexts) != 1:
            raise ValueError("Expected one Firefox test tab")
        self.context = contexts[0]["context"]
        return capabilities["browserVersion"]

    def bidi_command(self, method, params):
        self.request_id += 1
        self.bidi.send(json.dumps({"id": self.request_id, "method": method, "params": params}))
        while True:
            response = json.loads(self.bidi.recv())
            if response.get("id") == self.request_id:
                if "error" in response:
                    raise RuntimeError(f"Firefox BiDi {method}: {response['error']}: {response.get('message', '')}")
                return response["result"]

    def set_viewport(self, width, height):
        self.bidi_command("browsingContext.setViewport", {"context": self.context,
                          "viewport": {"width": width, "height": height}, "devicePixelRatio": 1})

    def screenshot(self):
        result = self.bidi_command("browsingContext.captureScreenshot", {"context": self.context, "origin": "viewport"})
        return base64.b64decode(result["data"], validate=True)

    def js(self, script, *args):
        helper = "const element = name => document.getElementById('spatial-' + name);\n"
        return self.command("POST", "/execute/sync", {"script": helper + script, "args": args})

    def wait_js(self, script, *args):
        until = monotonic() + 20
        while monotonic() < until:
            if self.js(script, *args):
                return
            sleep(0.1)
        raise TimeoutError(f"Firefox did not reach the expected page state: {script}")

    def choose(self, selector, value):
        assert self.js("const node = document.querySelector(arguments[0]); node.value = arguments[1];"
                       "node.dispatchEvent(new Event('change', {bubbles: true})); return node.value === arguments[1];",
                       selector, value), selector

    def search(self, term):
        self.js("element('query').value = arguments[0]; element('form').querySelector('button').click();", term)


def first_canvas_point(section):
    description, spots = section["slide"], section["spots"]
    width, height = description["image_width"], description["image_height"]
    padding = max(2 * description["spot_diameter"], 0.035 * width)
    xs, ys = [spot["x"] for spot in spots], [spot["y"] for spot in spots]
    left, top = max(0, min(xs) - padding), max(0, min(ys) - padding)
    right, bottom = min(width, max(xs) + padding), min(height, max(ys) + padding)
    return (xs[0] - left) / (right - left), (ys[0] - top) / (bottom - top)


def check_browser(browser, origin, slides, point, width, height, output):
    browser.set_viewport(width, height)
    browser.command("POST", "/url", {"url": origin + "/assays/spatial/"})
    has_catalog = browser.js("return !!document.querySelector('[data-dataset-browser=spatial]');")
    if has_catalog:
        retained = next(slide["retained_spots"] for slide in slides if slide["sample"] == "SSC10")
        browser.wait_js("return !!document.querySelector('.dataset-table tbody [data-dataset-id=SSC10]');")
        browser.js("const search = document.querySelector('.dataset-search input'); search.value = 'SSC10';"
                   "search.dispatchEvent(new Event('input', {bubbles: true}));"
                   "document.querySelector('[data-dataset-id=SSC10] button').click();")
        browser.wait_js("return document.querySelector('.dataset-detail h3')?.textContent === 'SSC10';")
        assert browser.js("const row = [...document.querySelectorAll('.dataset-detail dl > div')]"
                          ".find(item => item.querySelector('dt').textContent === 'Retained spots');"
                          "return row?.querySelector('dd').textContent === new Intl.NumberFormat('en-US').format(arguments[0]);",
                          retained)
        assert browser.js("return document.documentElement.scrollWidth <= innerWidth;")
        browser.js("document.querySelector('.dataset-review-link').click();")
        browser.wait_js("return new URLSearchParams(location.search).get('dataset') === 'SSC10'"
                        " && element('slide')?.value === 'SSC10' && element('result') && !element('result').hidden;")
        browser.command("POST", "/url", {"url": origin + "/review/spatial/?dataset=invalid-test"})
        browser.wait_js("return element('status')?.textContent.includes('dataset is unavailable')"
                        " && element('result').hidden;")
        browser.command("POST", "/url", {"url": origin + "/review/spatial/"})
    else:
        browser.js("document.querySelector('a[href=\"/review/spatial/\"]').click();")
    browser.wait_js("return location.pathname === '/review/spatial/' && element('result') && !element('result').hidden;")
    assert browser.js("return element('catalog').textContent.startsWith('10 reviewed Visium slides');")
    # Check each review slide through the normal selection and canvas rendering path.
    for slide in slides:
        sample, geo = slide["sample"], slide["geo_sample"]
        expected = slide["marker_diagnostics"]["KRT14"]
        browser.choose("#spatial-slide", sample)
        browser.wait_js("return !element('result').hidden && element('gene').textContent === 'KRT14 · ' + arguments[0];", sample)
        browser.wait_js(RENDERED_HISTOLOGY)
        assert browser.js("const [spots, detected, umi, geo] = arguments; const f = new Intl.NumberFormat();"
                          "const summary = element('summary').textContent;"
                          "return element('spot').options.length === spots + 1"
                          " && summary.includes(f.format(detected) + ' of ' + f.format(spots) + ' retained spots detected')"
                          " && summary.endsWith(f.format(umi) + ' UMIs')"
                          " && element('source').href.endsWith('acc=' + geo) && element('map').width > 0;",
                          slide["retained_spots"], expected["retained_detected"], expected["retained_umi"], geo), sample

    browser.choose("#spatial-slide", "SSC1")
    browser.wait_js("return !element('result').hidden && element('gene').textContent === 'KRT14 · SSC1';")
    browser.wait_js(RENDERED_HISTOLOGY)
    assert browser.js("const canvas = element('map'), toggle = element('fit'), baseline = canvas.toDataURL();"
                      "if (!toggle.checked) return false; toggle.click(); const uncropped = canvas.toDataURL() !== baseline;"
                      "toggle.click(); return uncropped && canvas.toDataURL() === baseline;")
    assert browser.js("const canvas = element('map'), box = canvas.getBoundingClientRect();"
                      "canvas.dispatchEvent(new MouseEvent('click', {clientX: box.left + arguments[0] * box.width,"
                      "clientY: box.top + arguments[1] * box.height})); return element('spot').value === '0';", *point)
    browser.choose("#spatial-spot", "1")
    assert browser.js("const text = element('spot-details').textContent; return text.includes('Gene UMI')"
                      " && text.includes('Total spot UMI') && text.includes('Registered stain coverage');")
    layout = browser.js("return [innerWidth, document.documentElement.scrollWidth, document.querySelectorAll('h1').length];")
    assert layout[0] == width and layout[1] <= width and layout[2] == 1, layout
    png = browser.screenshot()
    assert png.startswith(b"\x89PNG\r\n\x1a\n") and int.from_bytes(png[16:20], "big") == width
    screenshot = output / f"visium-{width}.png"
    screenshot.write_bytes(png)
    screenshot.chmod(0o600)

    browser.choose("#spatial-slide", "SSC10")
    browser.wait_js("return !element('result').hidden && element('gene').textContent === 'KRT14 · SSC10';")
    browser.search("ENSG99999999999")
    browser.wait_js("return element('result').hidden && element('status').textContent === 'No matching feature on this slide.';")
    browser.search("COL1")
    browser.wait_js("return !element('match-control').hidden && [...element('match').options].some(x => x.value === 'ENSG00000108821');")
    browser.choose("#spatial-match", "ENSG00000108821")
    browser.wait_js("return !element('result').hidden && element('gene').textContent === 'COL1A1 · SSC10';")
    browser.search("ENSG00000243485")
    browser.wait_js("return !element('result').hidden && element('gene').textContent === 'MIR1302-2HG · SSC10'"
                    " && !element('feature-note').hidden && element('feature-note').textContent.includes('Expression is unavailable');")
    return {"viewport_width": layout[0], "document_width": layout[1], "slides_rendered": len(slides),
            "overlay_and_crop": "PASS", "spot_selection": "PASS", "feature_search_and_off_panel": "PASS",
            "dataset_handoff": "PASS" if has_catalog else "Not present in build",
            "screenshot_sha256": checksum(screenshot)}


def run(site, index_path, receipt_path, firefox, geckodriver, output):
    receipt = json.loads(receipt_path.read_text())
    index = ReviewIndex(index_path, receipt_path)
    output.mkdir(mode=0o700)
    with make_server("127.0.0.1", 0, preview(site.resolve(), application(index)), server_class=ThreadedServer) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            origin = f"http://127.0.0.1:{server.server_port}"
            client = Client(origin)
            api_checks = verify_http(client, receipt, through_nginx=False)
            point = first_canvas_point(client.read("slide", {"slide": "SSC1"}))
            with socket() as listener:
                listener.bind(("127.0.0.1", 0))
                port = listener.getsockname()[1]
            browser = Browser(port)
            with (output / "geckodriver.log").open("wb") as log, Popen(
                    [str(geckodriver), "--host", "127.0.0.1", "--port", str(port)], stdout=log, stderr=log) as driver:
                try:
                    until = monotonic() + 10
                    while True:
                        try:
                            if browser.request("GET", "/status")["ready"]:
                                break
                        except OSError:
                            if driver.poll() is not None or monotonic() > until:
                                raise
                        if monotonic() > until:
                            raise TimeoutError("Geckodriver did not become ready")
                        sleep(0.1)
                    version = browser.start(firefox)
                    results = [check_browser(browser, origin, receipt["slides"], point, width, height, output)
                               for width, height in ((1440, 1120), (390, 844), (320, 760))]
                finally:
                    try:
                        if browser.bidi:
                            browser.bidi.close()
                        if browser.session:
                            browser.command("DELETE", "")
                    finally:
                        driver.terminate()
        finally:
            server.shutdown()
            thread.join()
    driver_version = check_output([str(geckodriver), "--version"], text=True).splitlines()[0]
    report = {"status": "PASS", "firefox": version, "driver": driver_version, "asset_scope": "processing-host loopback",
              "index_sha256": receipt["index_sha256"], "receipt_sha256": checksum(receipt_path),
              "http_verification": api_checks, "browser_verification": results}
    (output / "verification.json").write_text(json.dumps(report, indent=2, allow_nan=False) + "\n")
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("site", "index", "receipt", "firefox", "geckodriver", "output"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    print(json.dumps(run(args.site, args.index, args.receipt, args.firefox, args.geckodriver, args.output), indent=2))
