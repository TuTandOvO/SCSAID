"""Serve the public, read-only scRNA-seq catalog and resources."""

import argparse
from functools import partial
from hashlib import sha256
from html import escape
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
import re
from urllib.parse import urlencode, urlsplit

from scrna_gateway import (
    BROWSE_CSS, BROWSE_PARAMS, BROWSE_START, Catalog, DETAIL_HERO, DOWNLOAD_CSS,
    DOWNLOAD_FILES, FAVICON, HEADER_CSS, HELP_ASSETS, HELP_ROUTES, Handler,
    JAVASCRIPT, JSON_TYPES, RequestError, Response, SOURCE_HOST, parameters,
)


ORIGINAL = f"https://{SOURCE_HOST}"
DETAIL_CSS = ("/CSS/design-system.css", "/CSS/details.css", "/CSS/buttons.css")
BROWSE_JS = ("/JS/micro-interactions.js", "/JS/site-preferences.js")
PUBLIC_ASSETS = {
    **dict.fromkeys(BROWSE_CSS + DETAIL_CSS + DOWNLOAD_CSS, {"text/css"}),
    **dict.fromkeys(BROWSE_JS, JAVASCRIPT),
    **{path: mime for path, (mime, _) in HELP_ASSETS.items()},
}
PUBLIC_ROUTES = frozenset({
    "/browse.jsp", "/details.jsp", "/site-search", "/download.jsp", "/download-file",
    *HELP_ROUTES, *PUBLIC_ASSETS,
})
SORT_FIELDS = {"said", "gse", "gsm", "species", "n_cells", "condition", "tissue"}
ACCESSION = re.compile(r"(?:SAID[0-9]{1,3}|GSE[0-9]{1,12}|GSM[0-9]{1,12})")
SAID = re.compile(r"SAID[0-9]{3}")
STUDY_BRIEF = re.compile(r'<section class="study-brief" aria-label="Experimental design">.*?</section>', re.S)
ACTIVE_MARKUP = re.compile(r"<\s*(?:script|iframe|object|embed|base)\b", re.I)
LEGACY_UMAP = re.compile(r'<div id="umap-result-container"[^>]*>\s*<div[^>]*></div>\s*<img\b[^>]*>\s*</div>')
APPROVED_FILES = {
    "browse": (25772, "35f87e53ed2caa33331b2e4d980ab9eeab15a9f6e137cd000f1056ffab9bd7ac"),
    "all": (59299, "d72193a9ec2061859b9a0a7c1746fd1b720948f04b9dfc9c91aa263e375eb361"),
    "integrate": (65029, "6d4f68a080825aad0502ae392d734d07d1557d76f7c82c6eeff543ccc9532a36"),
    "csv": (507505, "33a254f636f72572574b1a05bf4e348ca17a9b6ad29f0243a60eebad16dd7a0f"),
}

BROWSE_SELECTION = """
<script>
(() => {
    const target = document.getElementById('integrate-button');
    const selectAll = document.getElementById('select-all');
    const table = selectAll?.closest('table');
    if (!target || !table) return;

    const badge = document.getElementById('selection-badge');
    const clear = document.getElementById('clear-selection-btn');
    const key = 'multisaid-scrna-umap-selection';
    const rows = [...table.querySelectorAll('input[name="dataset_checkbox"]')]
        .filter(input => /^SAID[0-9]{3}$/.test(input.value));
    const selected = new Set();

    function restore() {
        try {
            const saved = JSON.parse(sessionStorage.getItem(key));
            selected.clear();
            if (Array.isArray(saved)) {
                for (const said of saved) if (/^SAID[0-9]{3}$/.test(said)) selected.add(said);
            }
        } catch {}
    }

    function render() {
        for (const row of rows) {
            row.checked = selected.has(row.value);
            row.closest('tr').classList.toggle('selected-row', row.checked);
        }
        const visible = rows.filter(row => row.checked).length;
        selectAll.checked = visible > 0 && visible === rows.length;
        selectAll.indeterminate = visible > 0 && visible < rows.length;
        selectAll.disabled = !rows.length;
        badge.hidden = clear.hidden = !selected.size;
        badge.textContent = selected.size ? `${selected.size} selected` : '';
        target.disabled = !selected.size;
        try {
            sessionStorage.setItem(key, JSON.stringify([...selected]));
        } catch {}
    }

    function choose(row, checked) {
        if (checked) selected.add(row.value);
        else selected.delete(row.value);
    }

    table.addEventListener('change', event => {
        const input = event.target;
        if (input === selectAll) rows.forEach(row => choose(row, input.checked));
        else if (rows.includes(input)) choose(input, input.checked);
        else return;
        render();
    });
    clear.addEventListener('click', () => {
        selected.clear();
        render();
        rows[0]?.focus();
    });
    target.addEventListener('click', () => {
        if (selected.size) window.open(target.dataset.viewer + [...selected].join(','), '_blank', 'noopener');
    });

    const species = document.getElementById('filter-species');
    const filters = document.getElementById('clear-filters');
    const preferences = window.ScsaidPreferences;
    if (species && preferences) {
        const params = new URLSearchParams(location.search);
        const saved = preferences.get('species', '');
        if (!params.has('species') && ['human', 'mouse'].includes(saved)) {
            params.set('species', saved === 'human' ? 'Human' : 'Mouse');
            location.replace('/browse.jsp?' + params.toString());
            return;
        }
        species.addEventListener('change', () => {
            if (species.value) preferences.set('species', species.value.toLowerCase());
            else preferences.remove('species');
        });
        filters?.addEventListener('click', () => preferences.remove('species'));
    }
    window.addEventListener('pageshow', event => {
        if (!event.persisted) return;
        restore();
        render();
    });
    restore();
    render();
})();
</script>
"""


def browse_query(params):
    if (params.keys() - BROWSE_PARAMS or any(len(value) > 128 for value in params.values())
            or params.get("species", "").lower() not in {"", "human", "mouse"}
            or params.get("sort", "said") not in SORT_FIELDS
            or params.get("order", "asc") not in {"asc", "desc"}
            or not re.fullmatch(r"[0-9]{1,6}", params.get("page", "1"))):
        raise RequestError(400, "Choose valid scRNA-seq Browse filters.")
    return urlencode(params)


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


class PublicCatalog(Catalog):
    def read(self, path, query, kinds, *, timeout=8):
        response = super().read(path, query, kinds, timeout=timeout)
        response.headers.pop("Set-Cookie", None)
        return response

    @staticmethod
    def secure_document(response, html):
        return Catalog.secure_document(response, html.replace('<meta name="robots" content="noindex, nofollow">\n', "", 1))

    def document(self, response, title, main, styles, scripts=()):
        css = "".join(f'<link rel="stylesheet" href="{style}">\n' for style in styles)
        js = "".join(f'<script src="{script}"></script>\n' for script in scripts)
        header = self.header.read_text(encoding="utf-8")
        html = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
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
{main}
<footer class="scrna-footer">MultiSAID · Skin and appendages multi-omics</footer>
</body>
</html>"""
        return self.secure_document(response, html)

    def browse(self, params):
        response = self.read("/browse.jsp", browse_query(params), {"text/html"})
        if response.status != 200:
            raise RequestError(response.status, "The scRNA-seq catalog is unavailable.")
        source = response.body.decode("utf-8")
        start = BROWSE_START.search(source)
        end = source.find("</main>", start.end()) if start else -1
        if end == -1:
            raise RequestError(502, "The scRNA-seq Browse layout is temporarily unavailable.")
        main = source[start.start():end + len("</main>")]
        if ACTIVE_MARKUP.search(main):
            raise RequestError(502, "The scRNA-seq Browse layout is temporarily unavailable.")
        main = LEGACY_UMAP.sub("", main)
        main = main.replace(' onchange="this.form.submit()"', "")
        main = main.replace('id="integrate-button"', f'id="integrate-button" type="button" disabled data-viewer="{ORIGINAL}/integrated_umap/?saids="', 1)
        main = main.replace("Generate Integrated UMAP", "Open Integrated UMAP on scSAID", 1)
        button_end = main.find("</button>", main.find('id="integrate-button"'))
        if button_end != -1:
            following = button_end + len("</button>")
            main = (
                main[:following]
                + '<span id="selection-badge" role="status" hidden></span>'
                + '<button id="clear-selection-btn" class="btn btn--outline" type="button" hidden>Clear selection</button>'
                + main[following:]
                + BROWSE_SELECTION
            )
        return self.document(response, "scRNA-seq Browse", main, BROWSE_CSS, BROWSE_JS)

    def details(self, params):
        if params.keys() - {"said"}:
            raise RequestError(400, "Open Dataset Details with a single SAID accession.")
        said = params.get("said", "")
        if not SAID.fullmatch(said):
            raise RequestError(404, "This scRNA-seq dataset is unavailable.")
        response = self.read("/details.jsp", urlencode({"said": said}), {"text/html"})
        if response.status != 200:
            raise RequestError(response.status, "This scRNA-seq dataset is unavailable.")
        source = response.body.decode("utf-8")
        self.specimen(source, said)
        hero = DETAIL_HERO.search(source).group()
        brief = STUDY_BRIEF.search(source)
        study = brief.group() if brief else ""
        if ACTIVE_MARKUP.search(hero + study):
            raise RequestError(502, "The scRNA-seq Dataset Details layout is temporarily unavailable.")
        main = f"""<main class="details-box" id="main-content" tabindex="-1">
    {hero}
    <aside class="sidebar">
        <nav class="sidebar__nav" aria-label="Dataset navigation">
            <a class="nav-item active" href="#ExperimentInformation" aria-current="location">Overview</a>
            <a class="nav-item" href="#scsaid-analysis">scSAID analysis</a>
        </nav>
    </aside>
    <div class="basic">
        {study}
        <section id="scsaid-analysis" class="study-brief" aria-label="scSAID analysis">
            <div class="study-brief__item">
                <span class="study-brief__label">Explore this dataset</span>
                <div class="study-brief__value">
                    <a href="{ORIGINAL}/details.jsp?said={said}">Open full analysis on scSAID</a>
                </div>
                <div class="study-brief__value">
                    <a href="{ORIGINAL}/integrated_umap/?saids={said}">Open Integrated UMAP on scSAID</a>
                </div>
                <div class="study-brief__value"><a href="/browse.jsp">Browse scRNA-seq</a></div>
            </div>
        </section>
    </div>
</main>"""
        return self.document(response, f"{said} — scRNA-seq Dataset Details", main, DETAIL_CSS)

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

    def get(self, path, query, params):
        if path == "/browse.jsp":
            return self.browse(params)
        if path == "/details.jsp":
            return self.details(params)
        if path == "/site-search":
            return self.search(params)
        if path == "/download.jsp" and not query:
            return self.download_page()
        if path == "/download.jsp":
            raise RequestError(400, "Open the scRNA-seq Download Center without parameters.")
        if path == "/download-file":
            return self.download_file(params)
        if path in HELP_ROUTES:
            return self.help_page(params)
        if path in HELP_ASSETS:
            return self.help_asset(path, query, params)
        if path in PUBLIC_ASSETS and not query:
            return self.read(path, "", PUBLIC_ASSETS[path])
        if path in PUBLIC_ASSETS:
            raise RequestError(400, "Unexpected scRNA-seq resource parameters.")
        raise RequestError(404, "This scRNA-seq route is unavailable.")


class PublicHandler(Handler):
    def route(self):
        url = urlsplit(self.path)
        if url.scheme or url.netloc or url.fragment or not url.path.startswith("/"):
            raise RequestError(400, "Invalid request path.")
        if url.path not in PUBLIC_ROUTES:
            raise RequestError(404, "This scRNA-seq route is unavailable.")
        return self.catalog.get(url.path, url.query, parameters(url.query))

    def do_POST(self):
        self.respond(Response(405, "application/json", b'{"error":"Use GET or HEAD."}', {"Allow": "GET, HEAD"}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=9197)
    parser.add_argument("--source-port", type=int, default=443)
    parser.add_argument("--header", required=True, type=Path)
    args = parser.parse_args()
    handler = partial(PublicHandler, catalog=PublicCatalog(args.source_port, args.header))
    ThreadingHTTPServer(("127.0.0.1", args.port), handler).serve_forever()
