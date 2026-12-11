"""Serve the deployed scSAID workflows through the private MultiSAID origin."""

import argparse
from dataclasses import dataclass, field
from functools import partial
from html import escape, unescape
from http.client import HTTPConnection, HTTPSConnection, HTTPException
from http.cookies import CookieError, SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
import secrets
from threading import BoundedSemaphore
from urllib.parse import parse_qsl, urlencode, urlsplit


SOURCE_HOST = "skin-scsaid.com"
FAVICON = '<link rel="icon" type="image/svg+xml" href="/assets/multisaid-logo.svg">'
HEADER_CSS = '<link rel="stylesheet" href="/assets/multisaid-header.css?v=20261203-helvetica">'
SESSION_COOKIE = "MULTISAID_SCRNA_SESSION"
SESSION_VALUE = re.compile(r"[a-zA-Z0-9_.-]{1,128}")
PREVIEW_ORIGINS = {
    "https://skin-multisaid.com",
    "http://127.0.0.1:8797",
    "http://127.0.0.1:8798",
}
MAX_REQUEST = 8 * 1024 * 1024
MAX_RESPONSE = 16 * 1024 * 1024
SAID = re.compile(r"SAID\d{3}")
BROWSE_CSS = ("/CSS/design-system.css", "/CSS/buttons.css", "/CSS/animations.css", "/CSS/browse.css")
DETAIL_CSS = ("/CSS/design-system.css", "/CSS/details.css",
              "/lib/css/jquery.dataTables.min.css", "/CSS/humanbase-tables.css")
DOWNLOAD_CSS = ("/CSS/design-system.css", "/CSS/download.css")
BROWSE_JS = ("/JS/site-preferences.js", "/JS/micro-interactions.js")
DETAIL_JS = (
    "/lib/jquery-3.7.1.min.js", "/lib/jquery.dataTables.min.js", "/lib/xlsx.full.min.js",
    "/lib/plotly-2.20.0.min.js", "/lib/jspdf.umd.min.js", "/lib/svg2pdf.umd.min.js",
    "/JS/figure-export.js", "/JS/site-preferences.js", "/JS/analysis-help.js",
    "/JS/ai-interpretation.js",
)
JAVASCRIPT = {"text/javascript", "application/javascript", "application/x-javascript"}
STATIC_TYPES = {
    **dict.fromkeys(BROWSE_CSS + DETAIL_CSS + DOWNLOAD_CSS, {"text/css"}),
    **dict.fromkeys(BROWSE_JS + DETAIL_JS + ("/JS/page-loading.js",), JAVASCRIPT),
}
BROWSE_PARAMS = {"species", "condition", "tissue", "sort", "order", "page"}
DETAIL_PARAMS = {"said", "action", "map_type", "gse", "gsm", "species"}
BROWSE_START = re.compile(r'<main\b[^>]*\bclass="browse-page"[^>]*>')
DOWNLOAD_MAIN = re.compile(r'<main class="download-page" id="main-content" tabindex="-1">.*?</main>', re.S)
DOWNLOAD_ROUTES = {"/download.jsp", "/download-file"}
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
DOWNLOAD_FILES = {
    "all": (XLSX, "scSAID_All_Data.xlsx"),
    "browse": (XLSX, "scSAID_Browse_Data.xlsx"),
    "csv": ("text/csv", "scSAID_sample_metadata.csv"),
    "integrate": (XLSX, "scSAID_Integration_Table.xlsx"),
}
HELP_TOPICS = {"faq": "FAQ", "methods": "Methods", "markers": "Markers", "pipeline": "Pipeline", "usage": "Usage"}
HELP_ROUTES = {"/help", "/help.jsp"}
HELP_OPEN = '<main class="help-page" id="main-content" tabindex="-1">'
HELP_MAIN = re.compile(re.escape(HELP_OPEN) + r".*?</main>", re.S)
HELP_ASSETS = {
    "/CSS/help.css": ({"text/css"}, "20260710c"),
    "/lib/marked.min.js": ({"text/javascript"}, "20260701"),
    **{f"/help/{topic}.md": ({"text/markdown"}, "20260703b") for topic in HELP_TOPICS},
    **dict.fromkeys(
        (
            "/help/pdf/Fig1-overview.pdf",
            "/help/pdf/dotplot_DE_Human_Gross_Map_top3.pdf",
            "/help/pdf/dotplot_DE_Mouse_Gross_Map_top3.pdf",
        ),
        ({"application/pdf"}, None),
    ),
}
DETAIL_START = re.compile(r'<div\b[^>]*\bclass="details-box"[^>]*>')
DETAIL_HERO = re.compile(r'<section\b[^>]*\bclass="dataset-hero"[^>]*>.*?</section>', re.S)
META = re.compile(
    r'<span class="dataset-hero__meta-label">([^<]+)</span>\s*'
    r'<span class="dataset-hero__meta-value[^"]*">([^<]*)</span>'
)
INLINE_SCRIPT = re.compile(r"<script(?=[\s>])([^>]*)>(?=\s*[^<])", re.I)
DASH = "/integrated_umap/"
DASH_ASSET = re.compile(r"/integrated_umap/_dash-component-suites/(?:[\w@.-]+/)*[\w@.-]+\.js")
DASH_FAVICON = re.compile(r"""<link\b[^>]*\shref=["'](?:/integrated_umap/)?_favicon\.ico(?:\?[^"']*)?["'][^>]*>""", re.I)
JSON_TYPES = {"application/json"}
JSON_QUERIES = {
    "/site-search", "/umap_obs_options", "/datasets", "/deg-per-celltype/status",
    "/deg-per-celltype/result", "/deg-compare/status", "/deg-compare/result",
    "/enrichment", "/scorpion", "/cpdb-api/gmt-catalog", "/cpdb-api/gmt-sets",
    "/cpdb-api/gmt-genes", f"{DASH}_dash-layout", f"{DASH}_dash-dependencies",
}
JSON_POSTS = {
    "/deg-per-celltype", "/deg-compare", "/ai-interpretation", f"{DASH}_dash-update-component",
}


class RequestError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


@dataclass
class Response:
    status: int
    kind: str
    body: bytes
    headers: dict = field(default_factory=dict)


def parameters(query):
    if len(query) > 8192:
        raise RequestError(400, "The request is too long.")
    try:
        pairs = parse_qsl(query, keep_blank_values=True, max_num_fields=24, errors="strict")
    except ValueError as exc:
        raise RequestError(400, "Invalid request parameters.") from exc
    params = dict(pairs)
    if len(params) != len(pairs) or any(
        ord(char) < 32 or ord(char) == 127 for item in pairs for part in item for char in part
    ):
        raise RequestError(400, "Invalid request parameters.")
    return params


def cookie_value(raw, name):
    try:
        cookie = SimpleCookie(raw).get(name)
    except CookieError:
        return None
    if cookie and SESSION_VALUE.fullmatch(cookie.value):
        return cookie.value
    return None


def content_policy(nonce, dash=False):
    scripts = f"'self' 'nonce-{nonce}'"
    # Dash uses dynamic functions for its clientside callbacks in the integrated viewer.
    if dash:
        scripts += " 'unsafe-eval'"
    return (
        f"default-src 'self'; script-src {scripts}; style-src 'self' 'unsafe-inline'; "
        "font-src 'self' data:; img-src 'self' data: blob:; connect-src 'self'; "
        "worker-src 'self' blob:; object-src 'none'; base-uri 'none'; "
        "form-action 'self'; frame-ancestors 'none'"
    )


class LoopbackHTTPS(HTTPSConnection):
    def connect(self):
        # Keep the deployed TLS identity, Host, and vhost routing while staying on loopback.
        sock = self._create_connection(("127.0.0.1", self.port), self.timeout)
        try:
            self.sock = self._context.wrap_socket(sock, server_hostname=self.host)
        except OSError:
            sock.close()
            raise


class Catalog:
    session_cookie = SESSION_COOKIE
    native_help_links = False

    def __init__(self, port, header):
        self.port = port
        self.header = header

    def read(self, path, query, kinds, *, method="GET", body=None, headers=None, timeout=18,
             session_cookie=None, local_port=None):
        target = path + ("?" + query if query else "")
        if local_port is None:
            host = SOURCE_HOST
            connection = LoopbackHTTPS(host, self.port, timeout=timeout)
        else:
            host = "127.0.0.1"
            connection = HTTPConnection(host, local_port, timeout=timeout)
        # The source analytics filter excludes machine reads that explicitly request JSON.
        upstream_headers = {"Host": host, "Accept": "application/json", "Accept-Encoding": "identity"}
        upstream_headers.update(headers or {})
        try:
            connection.request(method, target, body=body, headers=upstream_headers)
            response = connection.getresponse()
            kind = response.headers.get_content_type()
            if kind not in kinds and not (response.status >= 400 and kind in JSON_TYPES):
                message = "The scRNA-seq source did not return the expected response."
                raise RequestError(response.status if response.status >= 400 else 502, message)
            if response.status < 200 or 300 <= response.status < 400:
                raise RequestError(502, "The scRNA-seq source returned an unexpected response.")
            payload = response.read(MAX_RESPONSE + 1)
            if len(payload) > MAX_RESPONSE:
                raise RequestError(502, "The scRNA-seq response is too large.")
            forwarded = {}
            for name in ("Content-Disposition", "Retry-After"):
                value = response.getheader(name)
                if value and "\n" not in value and "\r" not in value:
                    forwarded[name] = value
            scoped_cookie = session_cookie if response.status == 200 else None
            if session_cookie is None and path in ("/details.jsp", "/ai-interpretation"):
                scoped_cookie = self.session_cookie, "/"
            if scoped_cookie:
                name, cookie_path = scoped_cookie
                for value in response.headers.get_all("Set-Cookie", []):
                    session = cookie_value(value, "JSESSIONID")
                    if session:
                        forwarded["Set-Cookie"] = (
                            f"{name}={session}; Path={cookie_path}; HttpOnly; Secure; SameSite=Lax"
                        )
                        break
            return Response(response.status, kind, payload, forwarded)
        except (HTTPException, OSError) as exc:
            raise RequestError(502, "The scRNA-seq service is temporarily unavailable.") from exc
        finally:
            connection.close()

    def browse_or_details(self, path, query, headers, *, said=None):
        response = self.read(path, query, {"text/html"}, headers=headers)
        if response.status != 200:
            return response
        source = response.body.decode("utf-8")
        start = (DETAIL_START if said else BROWSE_START).search(source)
        end = source.lower().rfind("</body>")
        if start is None or end <= start.end():
            raise RequestError(502, "The scRNA-seq source layout is temporarily unavailable.")
        content = source[start.start():end]
        if said:
            self.specimen(content, said)
        else:
            content = content.replace(' onchange="this.form.submit()"', "")
        content = content.replace('href="javascript:void(0)"', 'href="#"')
        styles = DETAIL_CSS if said else BROWSE_CSS
        scripts = DETAIL_JS if said else BROWSE_JS
        title = f"{said} — scRNA-seq Dataset Details" if said else "scRNA-seq Browse"
        css = "".join(f'<link rel="stylesheet" href="{path}">\n' for path in styles)
        js = "".join(
            f'<script{" defer" if path.endswith("ai-interpretation.js") else ""} src="{path}"></script>\n'
            for path in scripts
        )
        header = self.header.read_text(encoding="utf-8")
        html = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>{escape(title)} | MultiSAID</title>
{FAVICON}
{css}{HEADER_CSS}
<link rel="stylesheet" href="/assets/scrna.css?v=20261129-vellum-icons">
{js}<script defer src="/assets/site-header.js?v=20261129-native-analyses"></script>
<script defer src="/assets/scrna.js?v=20261129-vellum-icons"></script>
</head>
<body class="scrna-page">
<a class="skip-link" href="#main-content">Skip to main content</a>
{header}
{content}
<footer class="scrna-footer">MultiSAID · Skin and appendages multi-omics</footer>
</body>
</html>"""
        return self.secure_document(response, html)

    def download_page(self):
        response = self.read("/download.jsp", "", {"text/html"})
        if response.status != 200:
            return response
        content = DOWNLOAD_MAIN.search(response.body.decode("utf-8"))
        if content is None or re.search(r"<script\b", content.group(), re.I):
            raise RequestError(502, "The scRNA-seq Download Center layout is temporarily unavailable.")
        try:
            header = self.header.with_name("multisaid-download-header.html").read_text(encoding="utf-8")
        except OSError as exc:
            raise RequestError(502, "The MultiSAID Download Center header is temporarily unavailable.") from exc
        css = "".join(f'<link rel="stylesheet" href="{path}">\n' for path in DOWNLOAD_CSS)
        html = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Download Center | MultiSAID</title>
{FAVICON}
{css}{HEADER_CSS}
<link rel="stylesheet" href="/assets/download-center.css?v=20261129-download-center">
<script defer src="/assets/site-header.js?v=20261129-download-center"></script>
<script defer src="/assets/download-center.js?v=20261129-download-center"></script>
</head>
<body class="download-preview-page">
<a class="skip-link" href="#main-content">Skip to main content</a>
{header}
{content.group()}
</body>
</html>"""
        return self.secure_document(response, html)

    def download_file(self, params):
        if params.keys() - {"file"}:
            raise RequestError(400, "Use the file parameter to choose a download.")
        key = params.get("file", "")
        if not key:
            query = urlencode(params)
            return self.read("/download-file", query, JSON_TYPES)
        if key not in DOWNLOAD_FILES:
            raise RequestError(400, "Choose an available scRNA-seq download.")
        kind, filename = DOWNLOAD_FILES[key]
        response = self.read("/download-file", urlencode({"file": key}), {kind})
        if response.status == 200 and response.headers.get("Content-Disposition") != f'attachment; filename="{filename}"':
            raise RequestError(502, "The scRNA-seq source returned an unexpected download filename.")
        return response

    def help_page(self, params):
        topic = params.get("topic") or "faq"
        if params.keys() - {"topic"} or topic not in HELP_TOPICS:
            raise RequestError(400, "Choose an available scRNA-seq Help topic.")
        response = self.read("/help", urlencode({"topic": topic}), {"text/html"})
        if response.status != 200:
            return response
        main = HELP_MAIN.search(response.body.decode("utf-8"))
        active_topic = f'href="help?topic={topic}" class="help-sidebar__topic help-sidebar__topic--active"'
        if main is None or active_topic not in main.group() or re.search(r"<script\b", main.group(), re.I):
            raise RequestError(502, "The scRNA-seq Help Center layout is temporarily unavailable.")
        native_links = " data-native-links" if self.native_help_links else ""
        content = main.group().replace(HELP_OPEN, f'{HELP_OPEN[:-1]} data-help-topic="{topic}"{native_links}>', 1)
        content = content.replace(active_topic, f'{active_topic} aria-current="page"', 1)
        try:
            header = self.header.with_name("multisaid-help-header.html").read_text(encoding="utf-8")
        except OSError as exc:
            raise RequestError(502, "The MultiSAID Help Center header is temporarily unavailable.") from exc
        current_link = f'href="/help?topic={topic}"'
        header = header.replace(current_link, f'{current_link} aria-current="page"', 2)
        html = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>{HELP_TOPICS[topic]} | scRNA-seq Help | MultiSAID</title>
{FAVICON}
<link rel="stylesheet" href="/CSS/design-system.css">
<link rel="stylesheet" href="/CSS/help.css?v=20260710c">
{HEADER_CSS}
<link rel="stylesheet" href="/assets/help-center.css?v=20261129-help-center">
<script defer src="/lib/marked.min.js?v=20260701"></script>
<script defer src="/assets/site-header.js?v=20261129-help-center"></script>
<script defer src="/assets/help-center.js?v=20261130-native-links"></script>
</head>
<body class="help-preview-page">
<a class="skip-link" href="#main-content">Skip to main content</a>
{header}
{content}
</body>
</html>"""
        return self.secure_document(response, html)

    def help_asset(self, path, query, params):
        kinds, version = HELP_ASSETS[path]
        if query and (version is None or params != {"v": version}):
            raise RequestError(400, "Unexpected scRNA-seq Help resource parameters.")
        return self.read(path, urlencode(params), kinds)

    @staticmethod
    def secure_document(response, html, *, dash=False):
        nonce = secrets.token_urlsafe(18)

        def add_nonce(match):
            attrs = match.group(1)
            return match.group() if re.search(r"\bsrc\s*=", attrs, re.I) else f'<script{attrs} nonce="{nonce}">'

        response.body = INLINE_SCRIPT.sub(add_nonce, html).encode("utf-8")
        response.headers["Content-Security-Policy"] = content_policy(nonce, dash)
        return response

    @staticmethod
    def specimen(source, said):
        hero = DETAIL_HERO.search(source)
        if not hero or not re.search(r"<code>\s*" + re.escape(said) + r"\s*</code>", hero.group()):
            raise RequestError(404, "This scRNA-seq dataset is unavailable.")
        values = {key: unescape(value).strip() for key, value in META.findall(hero.group())}
        return values.get("GSE", ""), values.get("GSM", ""), values.get("Species", "").lower()

    @staticmethod
    def valid_proportion_specimen(gse, gsm, species):
        return re.fullmatch(r"GSE\d+", gse) and re.fullmatch(r"GSM\d+", gsm) and species in {"human", "mouse"}

    def proportion(self, said, params, headers, *, specimen=None):
        level = params.get("map_type")
        if params.get("action") != "cell_proportion" or level not in {"Gross_Map", "Fine_Map"}:
            raise RequestError(400, "Unsupported scRNA-seq dataset request.")
        if specimen is None:
            source = self.read("/details.jsp", urlencode({"said": said}), {"text/html"}, headers=headers)
            if source.status != 200:
                return source
            specimen = self.specimen(source.body.decode("utf-8"), said)
        gse, gsm, species = specimen
        if not self.valid_proportion_specimen(gse, gsm, species):
            raise RequestError(404, "Cell-proportion data is unavailable for this dataset.")
        return self.read("/details.jsp", urlencode({
            "action": "cell_proportion", "said": said, "gse": gse, "gsm": gsm,
            "species": species, "map_type": level,
        }), JSON_TYPES, headers=headers, timeout=123)

    def get(self, path, query, params, headers):
        if path in STATIC_TYPES:
            return self.read(path, query, STATIC_TYPES[path])
        if path == "/download.jsp":
            if query:
                raise RequestError(400, "Open the scRNA-seq Download Center without query parameters.")
            return self.download_page()
        if path == "/download-file":
            return self.download_file(params)
        if path in HELP_ROUTES:
            return self.help_page(params)
        if path in HELP_ASSETS:
            return self.help_asset(path, query, params)
        if path in JSON_QUERIES:
            return self.read(path, query, JSON_TYPES, timeout=95)
        if path == "/browse.jsp" and params.keys() <= BROWSE_PARAMS:
            return self.browse_or_details(path, query, {})
        if path == "/details.jsp" and params.keys() <= DETAIL_PARAMS:
            said = params.get("said", "")
            if not SAID.fullmatch(said):
                raise RequestError(404, "This scRNA-seq dataset is unavailable.")
            if params.keys() == {"said"}:
                return self.browse_or_details(path, query, headers, said=said)
            return self.proportion(said, params, headers)
        if path == "/cpdb-api" and params.get("action") in {"cell-types", "status", "results"}:
            return self.read(path, query, JSON_TYPES, timeout=95)
        if path == "/ai-interpretation" and params.get("action") in {"context", "status", "result"}:
            return self.read(path, query, JSON_TYPES, headers=headers)
        if path in {"/umap_png", "/umap_pdf"}:
            kinds = {"image/png"} if path.endswith("_png") else {"application/pdf"}
            return self.read(path, query, kinds, timeout=123)
        if path == DASH:
            saids = params.get("saids", "")
            if (params.keys() - {"saids", "gene"} or len(params.get("gene", "")) > 128 or
                    (saids and not re.fullmatch(r"SAID\d{3}(?:,SAID\d{3})*", saids))):
                raise RequestError(400, "Invalid integrated UMAP selection.")
            response = self.read(path, query, {"text/html"})
            if response.status == 200:
                html = response.body.decode("utf-8")
                html, replaced = DASH_FAVICON.subn(FAVICON, html, count=1)
                if not replaced:
                    html = html.replace("</head>", f"{FAVICON}\n</head>", 1)
                return self.secure_document(response, html, dash=True)
            return response
        if DASH_ASSET.fullmatch(path) and not {".", ".."}.intersection(path.split("/")):
            return self.read(path, query, JAVASCRIPT)
        if path == f"{DASH}_favicon.ico":
            return self.read(path, query, {"image/x-icon", "image/vnd.microsoft.icon"})
        raise RequestError(404, "This scRNA-seq route is unavailable.")

    def post(self, path, query, params, headers, body):
        if path in JSON_POSTS:
            expected = "application/json"
        elif path == "/cpdb-api" and params.get("action") in {"run-analysis", "geneset-score"}:
            expected = "application/x-www-form-urlencoded"
        else:
            raise RequestError(405, "This scRNA-seq route does not accept analysis jobs.")
        if headers["Content-Type"].partition(";")[0].strip().lower() != expected:
            raise RequestError(415, "Unsupported analysis request format.")
        return self.read(path, query, JSON_TYPES, method="POST", headers=headers, body=body, timeout=325)


class Handler(BaseHTTPRequestHandler):
    slots = BoundedSemaphore(16)
    heavy_slots = BoundedSemaphore(4)

    def __init__(self, *args, catalog, **kwargs):
        self.catalog = catalog
        super().__init__(*args, **kwargs)

    def respond(self, response):
        self.send_response(response.status)
        content_type = response.kind
        if content_type.startswith("text/") or content_type in JAVASCRIPT:
            content_type += "; charset=utf-8"
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(response.body)))
        self.send_header("Cache-Control", "no-store")
        for name, value in response.headers.items():
            self.send_header(name, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(response.body)

    def route(self):
        url = urlsplit(self.path)
        if url.scheme or url.netloc or url.fragment or not url.path.startswith("/"):
            raise RequestError(400, "Invalid request path.")
        params = parameters(url.query)
        headers = {}
        if url.path in {"/details.jsp", "/ai-interpretation"}:
            session = cookie_value(self.headers.get("Cookie", ""), SESSION_COOKIE)
            if session:
                headers["Cookie"] = f"JSESSIONID={session}"
        if self.command != "POST":
            return self.catalog.get(url.path, url.query, params, headers)

        if url.path in DOWNLOAD_ROUTES:
            raise RequestError(405, "The scRNA-seq Download Center accepts GET and HEAD.")
        if url.path in HELP_ROUTES or url.path in HELP_ASSETS:
            raise RequestError(405, "The scRNA-seq Help Center accepts GET and HEAD.")
        if (self.headers.get("Origin") not in PREVIEW_ORIGINS or
                self.headers.get("Sec-Fetch-Site") == "cross-site"):
            raise RequestError(403, "Analysis requests must come from this MultiSAID preview.")
        length = self.headers.get("Content-Length", "")
        if not re.fullmatch(r"\d{1,8}", length) or not 0 < int(length) <= MAX_REQUEST:
            raise RequestError(413, "The analysis request body is missing or too large.")
        headers["Content-Type"] = self.headers.get("Content-Type", "")
        if url.path == "/ai-interpretation":
            key = self.headers.get("X-scSAID-Provider-Key", "")
            if key:
                if len(key) > 4096 or not all(33 <= ord(char) <= 126 for char in key):
                    raise RequestError(400, "Invalid interpretation provider key format.")
                headers["X-scSAID-Provider-Key"] = key
        return self.catalog.post(url.path, url.query, params, headers, self.rfile.read(int(length)))

    def request_slots(self):
        if self.command == "POST" or self.path.startswith(("/umap_png?", "/umap_pdf?")):
            return self.heavy_slots, self.slots
        return (self.slots,)

    def serve(self):
        acquired = []
        try:
            for slot in self.request_slots():
                if not slot.acquire(blocking=False):
                    raise RequestError(503, "The scRNA-seq service is busy. Please retry shortly.")
                acquired.append(slot)
            self.respond(self.route())
        except RequestError as exc:
            body = json.dumps({"error": str(exc)}).encode("utf-8")
            self.respond(Response(exc.status, "application/json", body))
        except (UnicodeError, ValueError):
            self.respond(Response(502, "application/json", b'{"error":"The scRNA-seq response is unavailable."}'))
        except OSError:
            self.close_connection = True
        finally:
            for slot in reversed(acquired):
                slot.release()

    do_GET = serve
    do_HEAD = serve
    do_POST = serve

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=9196)
    parser.add_argument("--source-port", type=int, default=443)
    parser.add_argument("--header", required=True, type=Path)
    args = parser.parse_args()
    handler = partial(Handler, catalog=Catalog(args.source_port, args.header))
    ThreadingHTTPServer(("127.0.0.1", args.port), handler).serve_forever()
