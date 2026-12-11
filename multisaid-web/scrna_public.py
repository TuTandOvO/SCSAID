"""Serve the public scRNA-seq workflows on the MultiSAID origin."""

import argparse
from collections import OrderedDict
from functools import partial
from hashlib import sha256
from html import escape
from http.server import ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
from threading import BoundedSemaphore, Lock
from time import monotonic
from urllib.parse import urlencode, urlsplit

from scrna_about import ABOUT_ASSETS, ABOUT_POSTS, ABOUT_ROUTES, AboutCatalog, validate_feedback_request
from scrna_gateway import (
    BROWSE_PARAMS, DASH, DASH_ASSET, DETAIL_PARAMS, DOWNLOAD_FILES, DOWNLOAD_ROUTES, FAVICON,
    HEADER_CSS, HELP_ASSETS, HELP_ROUTES, JAVASCRIPT, JSON_POSTS, JSON_QUERIES, JSON_TYPES, MAX_REQUEST,
    STATIC_TYPES, Catalog, Handler, RequestError, Response, cookie_value, parameters,
)
from scrna_navigate import (
    ANALYSIS_LOADING_VERSION, NAVIGATE_GET_ROUTES, NAVIGATE_JSON_MAX, NAVIGATE_POST_ROUTES, NAVIGATE_SESSION_PATHS,
    PSOSPOTTER_POST, PSOSPOTTER_READS, PSOSPOTTER_SESSION, NavigateCatalogMixin, api_query, navigate_upload_body,
    require, with_native_scrna_navigation,
)


PUBLIC_ORIGIN = "https://skin-multisaid.com"
LOADING_ASSETS = ('<link rel="stylesheet" href="/assets/multisaid-loading.css?v=20261203-ux">'
                  '<script defer src="/assets/multisaid-loading.js?v=20261203-ux"></script>'
                  '<script defer src="/assets/multisaid-loading-navigation.js?v=20261203-ux"></script>')
UX_HEAD = re.compile(r"(<head\b[^>]*>)(.*?)(</head>)", re.I | re.S)
UX_ASSETS = re.compile(
    r"""(/assets/(?:site-header\.js|help-center\.js|download-center\.js|scrna\.css|multisaid-typography\.css))"""
    r"""(?:\?[^"'<>\s]*)?(?=["'])"""
)
FONT_SCRIPTS = {"/JS/compare.js", "/JS/figure-export.js", "/JS/micro-interactions.js", "/JS/umap-explorer.js"}
OLD_WEB_FONT_LINK = re.compile(
    r"""<link\b[^>]*\bhref\s*=\s*(["'])(?:https:)?//fonts\.(?:googleapis|gstatic)\.com(?:/[^"'<>]*)?\1[^>]*>""",
    re.I,
)
OLD_FONT_FACE = re.compile(
    r"""@font-face\s*\{(?=[^{}]*\bfont-family\s*:\s*["']?(?:Nunito|Montserrat)\b)[^{}]*\}""", re.I,
)
OLD_CSS_FONT = re.compile(
    r"""((?:\bfont-family|--font-(?:body|display|mono))\s*:\s*|var\(--font-(?:body|display|mono)\s*,\s*)"""
    r"""(["']?)(?:Nunito|Montserrat)\2(?=\s*[,;)}])""",
    re.I,
)
OLD_CHART_FONT = re.compile(r"""(["'])(?:Nunito|Montserrat)\s*,\s*sans-serif\1""", re.I)
ANALYSIS_SESSION_PATHS = {"/details.jsp", "/ai-interpretation"}
ISOLATED_PSOSPOTTER_SESSION = "MULTISAID_PSOSPOTTER_ISOLATED_SESSION"
AI_KEY_HEADER = "X-scSAID-Provider-Key"
DETAILS_GSEA_POST = "/details-gsea"
DETAILS_GSEA_READS = {"/details-gsea/status", "/details-gsea/result"}
DETAILS_GSEA_OWNER = "X-MultiSAID-Details-GSEA-Owner"
DETAILS_GSEA_JOB = re.compile(r"[0-9a-f]{32}")
DETAILS_GSEA_JSON = re.compile(r"application/json(?:;\s*charset=utf-8)?", re.I)
DETAILS_GSEA_REQUEST_MAX = 2048
SPECIMEN_MAX_AGE = 300
SPECIMEN_CACHE_SIZE = 256
PUBLIC_GET_ROUTES = frozenset({
    "/browse.jsp", "/details.jsp", "/cpdb-api", "/ai-interpretation", "/umap_png", "/umap_pdf",
    DASH, f"{DASH}_favicon.ico", *JSON_QUERIES, *DOWNLOAD_ROUTES, *HELP_ROUTES,
    *STATIC_TYPES, *HELP_ASSETS, *NAVIGATE_GET_ROUTES, *ABOUT_ROUTES, *ABOUT_ASSETS, *DETAILS_GSEA_READS,
})
PUBLIC_GET_ASSET_PATTERN = DASH_ASSET
ANALYSIS_POST_ROUTES = frozenset({*JSON_POSTS, "/cpdb-api"})
PUBLIC_POST_ROUTES = ANALYSIS_POST_ROUTES | NAVIGATE_POST_ROUTES | ABOUT_POSTS | {DETAILS_GSEA_POST}
SORT_FIELDS = {"said", "gse", "gsm", "species", "n_cells", "condition", "tissue"}
ACCESSION = re.compile(r"(?:SAID[0-9]{1,3}|GSE[0-9]{1,12}|GSM[0-9]{1,12})")
SAID = re.compile(r"SAID[0-9]{3}")
BROWSE_TABLE = re.compile(r'<table\s+class="browse-table"(?=[\s>])[^>]*>.*?</table>', re.S)
EMPTY_BROWSE_BODY = re.compile(r'(<tbody\b[^>]*>)\s*(</tbody>)')
BROWSE_DETAIL_LINK = re.compile(r'(\bhref="/?details\.jsp\?said=SAID[0-9]{3})"')
ASSET_VERSION = re.compile(r"[A-Za-z0-9._-]{1,40}")
DEG_START = re.compile(r"(?m)^[ \t]*loadCompareOptions\(\);\s*initGroupOptions\(\);\s*loadDEG\(\);")
DEG_ON_VIEW = """
                const degPanel = document.getElementById('DEGResults');
                function startDegPanel() {
                    loadCompareOptions();
                    initGroupOptions();
                    loadDEG();
                }
                if (degPanel && typeof IntersectionObserver === 'function') {
                    const observer = new IntersectionObserver(entries => {
                        if (!entries.some(entry => entry.isIntersecting)) return;
                        observer.disconnect();
                        startDegPanel();
                    });
                    observer.observe(degPanel);
                } else {
                    startDegPanel();
                }"""
APPROVED_FILES = {
    "browse": (25772, "35f87e53ed2caa33331b2e4d980ab9eeab15a9f6e137cd000f1056ffab9bd7ac"),
    "all": (59299, "d72193a9ec2061859b9a0a7c1746fd1b720948f04b9dfc9c91aa263e375eb361"),
    "integrate": (65029, "6d4f68a080825aad0502ae392d734d07d1557d76f7c82c6eeff543ccc9532a36"),
    "csv": (507505, "33a254f636f72572574b1a05bf4e348ca17a9b6ad29f0243a60eebad16dd7a0f"),
}


def browse_query(params):
    if (params.keys() - BROWSE_PARAMS or any(len(value) > 128 for value in params.values())
            or params.get("species", "").lower() not in {"", "human", "mouse"}
            or params.get("sort", "said") not in SORT_FIELDS
            or params.get("order", "asc") not in {"asc", "desc"}
            or not re.fullmatch(r"[0-9]{1,6}", params.get("page", "1"))):
        raise RequestError(400, "Choose valid scRNA-seq Browse filters.")
    return urlencode(params)


def prepare_public_document(html):
    def update_head(match):
        opening, head, closing = match.groups()
        head = UX_ASSETS.sub(r"\g<1>?v=20261203-ux", head)
        loading = LOADING_ASSETS
        if "/assets/multisaid-typography.css" not in head:
            loading = '<link rel="stylesheet" href="/assets/multisaid-typography.css?v=20261203-ux">' + loading
        first_script = re.search(r"<script(?=[\s>])", head, re.I)
        split = first_script.start() if first_script else len(head)
        return opening + head[:split] + loading + "\n" + head[split:] + closing

    html = UX_HEAD.sub(update_head, html, count=1)
    if "<title>Download Center | MultiSAID</title>" in html:
        title = '<h1 class="page-hero__title">Download Center</h1>'
        link = '<p><a href="/releases/#programmatic-access">Programmatic data access</a></p>'
        html = html.replace(title, title + "\n" + link, 1)
    return html


def browse_return(query=""):
    try:
        query = browse_query(parameters(query))
    except RequestError:
        query = ""
    return f"/browse.jsp?{query}" if query else "/browse.jsp"


def recover_browse(content, query):
    empty_row = ('<tr class="scrna-browse-empty"><td colspan="9">'
                 'No scRNA-seq datasets match these filters. <a href="/browse.jsp">Clear filters</a>'
                 '</td></tr>')
    content = BROWSE_TABLE.sub(
        lambda table: EMPTY_BROWSE_BODY.sub(rf'\g<1>{empty_row}\g<2>', table.group(), count=1),
        content, count=1,
    )
    if query:
        suffix = urlencode({"return": query})
        content = BROWSE_DETAIL_LINK.sub(rf'\g<1>&amp;{suffix}"', content)
    return content


def browse_back_link(query=""):
    href = escape(browse_return(query))
    label = "Back to browse results" if href != "/browse.jsp" else "Browse scRNA-seq datasets"
    return f'<a class="scrna-browse-back" href="{href}">{label}</a>'


def recover_details(content, return_query):
    heading = '<div class="dataset-hero__eyebrow">'
    content = content.replace(heading, f'{heading}{browse_back_link(return_query)}', 1)
    content = content.replace(
        "The regulatory network for this dataset, as well as the other five datasets, is currently being "
        "prepared due to its large size and is not yet available. It will be made available soon.",
        "Regulatory network results are currently unavailable for this dataset.",
    )
    return use_group_profile_scores(content)


def use_group_profile_scores(content):
    summary = "var scoreSummary = [];"
    group = "var group = data.violin_data && data.violin_data[ct];"
    publish = "method: methodLabel, gene_set: setName, group_by: data.group_by,"
    render = "renderGssViolin(data, title);"
    renderer = "function renderGssViolin(data, methodLabel) {"
    if any(content.count(anchor) != 1 for anchor in (summary, group, publish, render, renderer)):
        return content
    replacements = (
        ("Score a custom, MSigDB, or uploaded GMT gene set across cells and summarize scores by the selected "
         "annotation using AUCell, Scanpy score_genes, UCell, ssGSEA, or GSVA.",
         "Score a custom, MSigDB, or uploaded GMT gene set. AUCell, Scanpy and UCell score individual cells. "
         "ssGSEA and GSVA score one mean expression profile per selected cell group."),
        (summary, """var profileMode = method === 'ssgsea' || method === 'gsva';
                            var scoredProfiles = profileMode && Array.isArray(data.group_scores) ? data.group_scores : null;
                            var scoreSummary = scoredProfiles || [];"""),
        (group, group + """
                                if (profileMode) {
                                    if (!scoredProfiles && group && Number.isFinite(group.mean)) {
                                        scoreSummary.push({group: ct, score: group.mean, n_cells: group.n_cells});
                                    }
                                    return;
                                }"""),
        (publish, publish + "\n                                scoring_unit: profileMode ? 'cell-group mean profile' : 'cell',"),
        (render, "if (profileMode) renderGssProfiles(scoreSummary, title, data.score_metric);\n"
                 "                            else " + render),
        (renderer, """function renderGssProfiles(scores, methodLabel, metric) {
                    var chart = $('#gssViolinPlot').show();
                    var estimates = scores.filter(function(row) { return Number.isFinite(row.score); });
                    var unscored = scores.filter(function(row) { return !Number.isFinite(row.score); });
                    if (unscored.length) {
                        var names = unscored.map(function(row) { return row.group; });
                        $('#gssGeneInfo').append(document.createTextNode(' | No estimate: ' + names.join(', ')));
                    }
                    if (!estimates.length) {
                        chart.text('No cell-group scores are available.');
                        return;
                    }
                    Plotly.newPlot('gssViolinPlot', [{
                        type: 'bar', orientation: 'h',
                        x: estimates.map(function(row) { return row.score; }),
                        y: estimates.map(function(row) { return row.group; }),
                        customdata: estimates.map(function(row) { return row.n_cells; }),
                        marker: { color: '#337ab7' },
                        hovertemplate: '%{y}<br>Score: %{x}<br>Contributing cells: %{customdata}<extra></extra>'
                    }], {
                        title: { text: methodLabel + ' score per cell-group mean profile' },
                        xaxis: { title: metric || 'Group profile score' },
                        yaxis: { automargin: true, autorange: 'reversed' },
                        margin: { l: 30, r: 20, t: 60, b: 60 },
                        height: Math.max(360, 130 + 28 * estimates.length)
                    }, figConfig('geneset_group_profiles_' + said, { responsive: true }));
                }

                """ + renderer),
    )
    for before, after in replacements:
        content = content.replace(before, after, 1)
    return content


def accession_result(item):
    if not isinstance(item, dict) or not isinstance(item.get("title"), str) or not isinstance(item.get("url"), str):
        return None
    try:
        destination = urlsplit(item["url"])
        args = parameters(destination.query)
    except (RequestError, ValueError):
        return None
    if (destination.scheme or destination.netloc or destination.path != "/details.jsp"
            or destination.fragment not in {"", "ExperimentInformation"} or args.keys() != {"said"}
            or not SAID.fullmatch(args["said"])):
        return None
    description = item.get("description", "")
    return {
        "title": item["title"][:160],
        "description": description[:360] if isinstance(description, str) else "",
        "url": f"/details.jsp?said={args['said']}#ExperimentInformation",
    }


def native_typography(source):
    source = OLD_FONT_FACE.sub("", source)
    source = OLD_CSS_FONT.sub(r"\g<1>Helvetica, Arial", source)
    return OLD_CHART_FONT.sub(r"\g<1>Helvetica, Arial, sans-serif\g<1>", source)


class PublicCatalog(NavigateCatalogMixin, AboutCatalog, Catalog):
    session_cookie = "__Host-MULTISAID_PUBLIC_SCRNA_SESSION"
    native_help_links = True

    def __init__(self, port, header, *, psospotter_port=None, psospotter_read_only=False, details_gsea_port=None,
                 group_score_port=None):
        super().__init__(port, header)
        self.psospotter_port = psospotter_port
        self.psospotter_read_only = psospotter_read_only
        self.details_gsea_port = details_gsea_port
        self.group_score_port = group_score_port
        self.specimen_cache = OrderedDict()
        self.specimen_cache_lock = Lock()

    def read(self, path, query, kinds, **kwargs):
        response = super().read(path, query, kinds, **kwargs)
        if response.status == 200 and (
                response.kind == "text/css" or (path in FONT_SCRIPTS and response.kind in JAVASCRIPT)):
            response.body = native_typography(response.body.decode("utf-8")).encode("utf-8")
        return response

    def secure_document(self, response, html, *, dash=False):
        html = html.replace('<meta name="robots" content="noindex, nofollow">\n', "", 1)
        html = html.replace("window.open(url, '_blank');", "window.open(url, '_blank', 'noopener');")
        html = native_typography(OLD_WEB_FONT_LINK.sub("", html))
        html = with_native_scrna_navigation(prepare_public_document(html))
        if " data-native-scrna-tools" in html:
            html = html.replace("/assets/site-header.js?v=20261203-ux", "/assets/site-header.js?v=20261210-scrna")
        # The native Details page starts a DEG job on every visit. Wait until the panel is shown.
        if 'id="DEGResults"' in html:
            html = DEG_START.sub(DEG_ON_VIEW, html, count=1)
            if self.details_gsea_port is not None:
                from details_gsea_ui import patch_details_gsea
                html = patch_details_gsea(html)
        return Catalog.secure_document(response, html, dash=dash)

    def browse(self, params):
        query = browse_query(params)
        response = self.browse_or_details("/browse.jsp", query, {})
        if response.status == 200:
            response.body = recover_browse(response.body.decode("utf-8"), query).encode("utf-8")
        return response

    def missing_details(self, return_query):
        title = "Dataset unavailable"
        content = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title} | MultiSAID</title>
{FAVICON}
<link rel="stylesheet" href="/CSS/design-system.css">
{HEADER_CSS}
<link rel="stylesheet" href="/assets/scrna.css?v=20261203-ux">
<script defer src="/assets/site-header.js?v=20261203-ux"></script>
</head>
<body class="scrna-page">
<a class="skip-link" href="#main-content">Skip to main content</a>
{self.header.read_text(encoding="utf-8")}
<main class="scrna-missing-details" id="main-content" tabindex="-1">
    <h1>{title}</h1>
    <p>This scRNA-seq dataset could not be found. Browse the available datasets or search by accession.</p>
    {browse_back_link(return_query)}
</main>
</body>
</html>"""
        return self.secure_document(Response(404, "text/html", b""), content)

    def details(self, params, headers):
        page_request = params.keys() <= {"said", "return"}
        if not page_request and params.keys() - DETAIL_PARAMS:
            raise RequestError(400, "Choose valid scRNA-seq Dataset Details parameters.")
        said = params.get("said", "")
        if not page_request:
            if SAID.fullmatch(said):
                return self.proportion(said, params, headers)
            raise RequestError(404, "This scRNA-seq dataset is unavailable.")
        return_query = params.get("return", "")
        if not SAID.fullmatch(said):
            return self.missing_details(return_query)
        try:
            response = self.browse_or_details("/details.jsp", urlencode({"said": said}), headers, said=said)
        except RequestError as error:
            if error.status != 404:
                raise
            return self.missing_details(return_query)
        if response.status == 404:
            return self.missing_details(return_query)
        if response.status == 200:
            response.body = recover_details(response.body.decode("utf-8"), return_query).encode("utf-8")
        return response

    def specimen(self, source, said):
        specimen = super().specimen(source, said)
        with self.specimen_cache_lock:
            self.specimen_cache.pop(said, None)
            if self.valid_proportion_specimen(*specimen):
                self.specimen_cache[said] = specimen, monotonic() + SPECIMEN_MAX_AGE
                if len(self.specimen_cache) > SPECIMEN_CACHE_SIZE:
                    self.specimen_cache.popitem(last=False)
        return specimen

    def proportion(self, said, params, headers):
        specimen = None
        with self.specimen_cache_lock:
            cached = self.specimen_cache.get(said)
            if cached is not None:
                candidate, expires = cached
                if expires > monotonic():
                    specimen = candidate
                else:
                    self.specimen_cache.pop(said)
        return super().proportion(said, params, headers, specimen=specimen)

    def search(self, params):
        query = params.get("q", "").strip().upper()
        if params.keys() != {"q"} or not ACCESSION.fullmatch(query):
            raise RequestError(400, "Search by a SAID, GSE or GSM accession.")
        response = self.read("/site-search", urlencode({"q": query}), JSON_TYPES)
        if response.status != 200:
            raise RequestError(response.status, "The scRNA-seq search is temporarily unavailable.")
        payload = json.loads(response.body)
        if not isinstance(payload, list):
            raise RequestError(502, "The scRNA-seq search returned an unexpected response.")
        matches = {}
        for item in payload:
            result = accession_result(item)
            if result:
                matches.setdefault(result["url"], result)
            if len(matches) == 25:
                break
        return Response(200, "application/json", json.dumps(list(matches.values()), ensure_ascii=False).encode())

    def download_file(self, params):
        response = super().download_file(params)
        if response.status != 200:
            return response
        key = params.get("file")
        if key:
            size, digest = APPROVED_FILES[key]
            if len(response.body) != size or sha256(response.body).hexdigest() != digest:
                raise RequestError(502, "The approved scRNA-seq download has changed.")
            return response
        payload = json.loads(response.body)
        if not isinstance(payload, dict) or not isinstance(payload.get("files"), list):
            raise RequestError(502, "The scRNA-seq download manifest is unavailable.")
        approved = {}
        for file in payload["files"]:
            key = file.get("key") if isinstance(file, dict) else None
            if isinstance(key, str) and key in APPROVED_FILES:
                size = APPROVED_FILES[key][0]
                filename = DOWNLOAD_FILES[key][1]
                approved[key] = {
                    "key": key, "filename": filename, "size": size,
                    "available": file.get("available") is True and file.get("size") == size and file.get("filename") == filename,
                    "description": str(file.get("description", ""))[:360],
                }
        return Response(200, "application/json", json.dumps({"files": list(approved.values())}, ensure_ascii=False).encode())

    def psospotter_get(self, path, params, headers, isolated_session):
        if self.psospotter_port is not None and isolated_session:
            query = api_query(path, params)
            try:
                response = self.read(path, query, JSON_TYPES, headers={"Cookie": f"JSESSIONID={isolated_session}"},
                                     timeout=65, local_port=self.psospotter_port)
            except RequestError as error:
                if error.status != 404 or "Cookie" not in headers:
                    raise
            else:
                if response.status != 404 or "Cookie" not in headers:
                    return response
        return self.navigate_get(path, params, headers)

    def details_gsea_read(self, path, params, owner):
        if self.details_gsea_port is None or not owner:
            raise RequestError(404, "This comparison enrichment job is unavailable.")
        if params.keys() != {"jobId"} or not DETAILS_GSEA_JOB.fullmatch(params["jobId"]):
            raise RequestError(400, "Choose a valid comparison enrichment job.")
        return self.read(path, urlencode(params), JSON_TYPES, headers={DETAILS_GSEA_OWNER: owner},
                         timeout=8, local_port=self.details_gsea_port)

    def details_gsea_submit(self, body, owner):
        if self.details_gsea_port is None:
            raise RequestError(404, "Comparison enrichment is unavailable.")
        if not owner:
            raise RequestError(403, "Open the dataset in MultiSAID before running comparison GSEA.")
        return self.read(DETAILS_GSEA_POST, "", JSON_TYPES, method="POST", body=body,
                         headers={"Content-Type": "application/json", DETAILS_GSEA_OWNER: owner},
                         timeout=8, local_port=self.details_gsea_port)

    def get(self, path, query, params, headers, *, isolated_session=None):
        if path == "/browse.jsp":
            return self.browse(params)
        if path == "/details.jsp":
            return self.details(params, headers)
        if path == "/site-search":
            return self.search(params)
        if path in ABOUT_ROUTES:
            return self.about_page(path, query)
        if path in ABOUT_ASSETS:
            return self.about_asset(path, query, params)
        if path == "/JS/page-loading.js" and params.get("v") == ANALYSIS_LOADING_VERSION:
            return self.navigate_get(path, params, headers)
        if path in STATIC_TYPES:
            if query and (params.keys() != {"v"} or not ASSET_VERSION.fullmatch(params["v"])):
                raise RequestError(400, "Unexpected scRNA-seq resource parameters.")
            return self.read(path, "", STATIC_TYPES[path])
        if path in PSOSPOTTER_READS:
            return self.psospotter_get(path, params, headers, isolated_session)
        if path in NAVIGATE_GET_ROUTES:
            return self.navigate_get(path, params, headers)
        if path == "/cpdb-api" and params.get("action") not in {"cell-types", "status", "results"}:
            raise RequestError(400, "Choose an available cell analysis action.")
        if path == "/ai-interpretation" and params.get("action") not in {"context", "status", "result"}:
            raise RequestError(400, "Choose an available interpretation action.")
        return super().get(path, urlencode(params), params, headers)

    def post(self, path, query, params, headers, body, *, isolated_session=None):
        if path == PSOSPOTTER_POST and self.psospotter_port is not None and not self.psospotter_read_only:
            require(not query and not params)
            upload_headers = {name: headers[name] for name in ("Content-Type", "Content-Length")}
            if isolated_session:
                upload_headers["Cookie"] = f"JSESSIONID={isolated_session}"
            return self.read(path, "", JSON_TYPES, method="POST", headers=upload_headers, body=body, timeout=120,
                             session_cookie=(ISOLATED_PSOSPOTTER_SESSION, PSOSPOTTER_POST),
                             local_port=self.psospotter_port)
        if path in NAVIGATE_POST_ROUTES:
            return self.navigate_post(path, query, params, headers, body)
        if path == "/cpdb-api":
            if params.keys() != {"action"} or params["action"] not in {"run-analysis", "geneset-score"}:
                raise RequestError(400, "Choose an available cell analysis action.")
            if self.group_score_port is not None and params["action"] == "geneset-score":
                from scrna_group_scores import ROUTE as GROUP_SCORE_ROUTE, ScoreInputError, profile_requested

                try:
                    profile = profile_requested(body)
                except ScoreInputError as error:
                    raise RequestError(400, str(error)) from error
                if profile:
                    kind = headers["Content-Type"]
                    if kind.partition(";")[0].strip().lower() != "application/x-www-form-urlencoded":
                        raise RequestError(415, "Unsupported analysis request format.")
                    return self.read(GROUP_SCORE_ROUTE, "", JSON_TYPES, method="POST", body=body,
                                     headers={"Content-Type": kind}, timeout=325, local_port=self.group_score_port)
        elif query:
            raise RequestError(400, "Unexpected scRNA-seq analysis parameters.")
        return super().post(path, urlencode(params), params, headers, body)


class PublicHandler(Handler):
    upload_slots = BoundedSemaphore(1)

    def request_slots(self):
        if self.command == "POST" and self.path.partition("?")[0] == PSOSPOTTER_POST:
            return self.upload_slots, self.slots
        return super().request_slots()

    def route(self):
        url = urlsplit(self.path)
        if url.scheme or url.netloc or url.fragment or not url.path.startswith("/"):
            raise RequestError(400, "Invalid request path.")
        path = url.path
        read = path in PUBLIC_GET_ROUTES or (
            PUBLIC_GET_ASSET_PATTERN.fullmatch(path) and not {".", ".."}.intersection(path.split("/"))
        )
        post = path in PUBLIC_POST_ROUTES
        if not read and not post:
            raise RequestError(404, "This scRNA-seq route is unavailable.")
        if self.command in {"GET", "HEAD"} and read:
            params = parameters(url.query)
            if path in DETAILS_GSEA_READS:
                return self.catalog.details_gsea_read(path, params, self.details_gsea_owner())
            headers = self.session_headers(path)
            if path in PSOSPOTTER_READS:
                return self.catalog.get(path, url.query, params, headers, isolated_session=self.isolated_session())
            return self.catalog.get(path, url.query, params, headers)
        if self.command == "POST" and post:
            return self.post_request(path, url.query, parameters(url.query))
        allowed = ["GET", "HEAD"] if read else []
        if post:
            allowed.append("POST")
        return Response(405, "application/json", b'{"error":"Method unavailable for this route."}',
                        {"Allow": ", ".join(allowed)})

    def session_headers(self, path):
        if path in ANALYSIS_SESSION_PATHS:
            name = self.catalog.session_cookie
        elif path in NAVIGATE_SESSION_PATHS:
            name = PSOSPOTTER_SESSION
        else:
            return {}
        session = cookie_value(self.headers.get("Cookie", ""), name)
        return {"Cookie": f"JSESSIONID={session}"} if session else {}

    def isolated_session(self):
        return cookie_value(self.headers.get("Cookie", ""), ISOLATED_PSOSPOTTER_SESSION)

    def details_gsea_owner(self):
        session = cookie_value(self.headers.get("Cookie", ""), self.catalog.session_cookie)
        if session:
            return sha256(f"details-gsea:{session}".encode("ascii")).hexdigest()[:32]
        return None

    def post_request(self, path, query, params):
        if self.headers.get("Transfer-Encoding") or any(
            len(self.headers.get_all(name, [])) > 1
            for name in ("Content-Length", "Content-Type", "Origin", "Sec-Fetch-Site", AI_KEY_HEADER)
        ):
            raise RequestError(400, "Invalid analysis request headers.")
        if (self.headers.get("Origin") != PUBLIC_ORIGIN or
                self.headers.get("Sec-Fetch-Site", "") not in {"", "same-origin"}):
            raise RequestError(403, "Analysis requests must come from MultiSAID.")
        if path in ABOUT_POSTS:
            length = validate_feedback_request(path, query, self.headers)
            return self.catalog.about_post(path, query, self.headers, self.read_body(length))
        if path == DETAILS_GSEA_POST:
            return self.details_gsea_submission(query)

        content_type = self.headers.get("Content-Type", "")
        if len(content_type) > 160 or not all(32 <= ord(char) <= 126 for char in content_type):
            raise RequestError(400, "Invalid analysis request format header.")
        headers = self.session_headers(path)
        headers["Content-Type"] = content_type
        length = self.headers.get("Content-Length", "")
        if path == PSOSPOTTER_POST:
            body = navigate_upload_body(self.headers, self.rfile)
            headers["Content-Length"] = length
            return self.catalog.post(path, query, params, headers, body, isolated_session=self.isolated_session())
        else:
            max_request = NAVIGATE_JSON_MAX if path in NAVIGATE_POST_ROUTES else MAX_REQUEST
            if not re.fullmatch(r"[0-9]{1,8}", length) or not 0 < int(length) <= max_request:
                raise RequestError(413, "The analysis request body is missing or too large.")
            if path == "/ai-interpretation":
                key = self.headers.get(AI_KEY_HEADER, "")
                if not 0 < len(key) <= 4096 or not all(33 <= ord(char) <= 126 for char in key):
                    raise RequestError(400, "Enter a valid interpretation provider key.")
                headers[AI_KEY_HEADER] = key
            body = self.read_body(int(length))
        return self.catalog.post(path, query, params, headers, body)

    def details_gsea_submission(self, query):
        if self.catalog.details_gsea_port is None:
            raise RequestError(404, "Comparison enrichment is unavailable.")
        if query:
            raise RequestError(400, "Unexpected comparison enrichment parameters.")
        if not DETAILS_GSEA_JSON.fullmatch(self.headers.get("Content-Type", "")):
            raise RequestError(415, "Send comparison enrichment as JSON.")
        length = self.headers.get("Content-Length", "")
        if not re.fullmatch(r"[0-9]{1,4}", length) or not 0 < int(length) <= DETAILS_GSEA_REQUEST_MAX:
            raise RequestError(413, "The comparison enrichment request is missing or too large.")
        return self.catalog.details_gsea_submit(self.read_body(int(length)), self.details_gsea_owner())

    def read_body(self, length):
        body = self.rfile.read(length)
        if len(body) != length:
            raise RequestError(400, "The analysis request ended before the declared length.")
        return body

    do_OPTIONS = do_PUT = do_PATCH = do_DELETE = do_TRACE = Handler.serve


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=9197)
    parser.add_argument("--source-port", type=int, default=443)
    parser.add_argument("--psospotter-port", type=int, help="Isolated psoSpotter HTTP port on 127.0.0.1")
    parser.add_argument("--psospotter-read-only", action="store_true",
                        help="Read isolated jobs while sending new submissions to the legacy service")
    parser.add_argument("--details-gsea-port", type=int, default=os.environ.get("MULTISAID_DETAILS_GSEA_PORT"),
                        help="Isolated Details GSEA HTTP port on 127.0.0.1")
    parser.add_argument("--group-score-port", type=int, default=os.environ.get("MULTISAID_GROUP_SCORE_PORT"),
                        help="Isolated group scoring HTTP port on 127.0.0.1")
    parser.add_argument("--header", required=True, type=Path)
    args = parser.parse_args()
    if args.psospotter_port is not None and not 1 <= args.psospotter_port <= 65535:
        parser.error("--psospotter-port must be between 1 and 65535")
    if args.psospotter_read_only and args.psospotter_port is None:
        parser.error("--psospotter-read-only requires --psospotter-port")
    if args.details_gsea_port is not None and not 1 <= args.details_gsea_port <= 65535:
        parser.error("--details-gsea-port must be between 1 and 65535")
    if args.group_score_port is not None and not 1 <= args.group_score_port <= 65535:
        parser.error("--group-score-port must be between 1 and 65535")
    catalog = PublicCatalog(args.source_port, args.header, psospotter_port=args.psospotter_port,
                            psospotter_read_only=args.psospotter_read_only, details_gsea_port=args.details_gsea_port,
                            group_score_port=args.group_score_port)
    handler = partial(PublicHandler, catalog=catalog)
    ThreadingHTTPServer(("127.0.0.1", args.port), handler).serve_forever()
