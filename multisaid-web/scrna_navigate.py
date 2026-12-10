"""Mount the native scSAID Navigate tools on the public MultiSAID origin."""

from html import escape
import json
import re
from urllib.parse import urlencode

from scrna_gateway import FAVICON, HEADER_CSS, JAVASCRIPT, JSON_TYPES, RequestError


NAVIGATE_PAGES = {
    "/gene-search.jsp": ("Search Marker", "search-page"),
    "/deg-search.jsp": ("Search DEG", "search-page"),
    "/compare.jsp": ("Compare Conditions", "compare-page"),
    "/featureplot.jsp": ("Expression", "umap-page"),
    "/psospotter.jsp": ("psoSpotter", "search-page psospotter-page"),
    "/gene-details": ("Gene Information", "gene-details-container"),
}
SC_RNA_BROWSE_LINK = re.compile(
    r'<a class="inventory-nav-browse" href="/browse\.jsp" data-assay="scrna"'
    r'(?P<current> aria-current="page")?>(?P<label>.*?)</a>',
    re.S,
)
SHARED_HEADER = re.compile(r'<header\b(?=[^>]*\bclass="[^"]*\binventory-topbar\b)[^>]*>')
NAVIGATE_STYLES = frozenset({
    "/CSS/design-system.css", "/CSS/buttons.css", "/CSS/details.css", "/CSS/search.css",
    "/CSS/humanbase-tables.css", "/CSS/gene-details.css", "/CSS/compare.css",
    "/CSS/umap-explorer.css", "/CSS/psospotter.css", "/lib/css/jquery.dataTables.min.css",
})
NAVIGATE_SCRIPTS = frozenset({
    "/lib/jquery-3.7.1.min.js", "/lib/jquery.dataTables.min.js", "/lib/xlsx.full.min.js",
    "/lib/plotly-2.20.0.min.js", "/lib/jspdf.umd.min.js", "/lib/svg2pdf.umd.min.js",
    "/JS/analysis-help.js", "/JS/compare.js", "/JS/figure-export.js", "/JS/page-loading.js",
    "/JS/psospotter.js", "/JS/site-preferences.js", "/JS/umap-explorer.js",
    "/JS/umap-overlay-core.js",
})
NAVIGATE_ASSETS = {
    **dict.fromkeys(NAVIGATE_STYLES, {"text/css"}),
    **dict.fromkeys(NAVIGATE_SCRIPTS, JAVASCRIPT),
}
PSOSPOTTER_POST = "/psospotter"
PSOSPOTTER_READS = frozenset({"/psospotter/status", "/psospotter/result"})
PSOSPOTTER_SESSION = "MULTISAID_PSOSPOTTER_SESSION"
NAVIGATE_SESSION_PATHS = PSOSPOTTER_READS | {PSOSPOTTER_POST}
PSOSPOTTER_UPLOAD_MAX = 50 * 1024 * 1024
NAVIGATE_JSON_MAX = 2048
NAVIGATE_POST_ROUTES = frozenset({"/condition-compare", "/condition-gsea", PSOSPOTTER_POST})
NAVIGATE_JSON_GETS = frozenset({
    "/gene-search", "/condition-deg-search", "/condition-deg-search/status", "/conditions",
    "/gmt-catalog", "/condition-compare/status", "/condition-compare/result",
    "/condition-gsea/status", "/condition-gsea/result", "/atlas-context",
    "/integrated_umap/api/genes", "/integrated_umap/api/umap-base", "/integrated_umap/api/expression",
}) | PSOSPOTTER_READS
NAVIGATE_GET_ROUTES = frozenset(NAVIGATE_PAGES) | frozenset(NAVIGATE_ASSETS) | NAVIGATE_JSON_GETS

GENE = re.compile(r"[A-Za-z0-9._-]{1,64}")
JOB = re.compile(r"[0-9a-f]{16}")
PSOSPOTTER_JOB = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
VERSION = re.compile(r"[a-zA-Z0-9._-]{1,40}")
GMT_FILE = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}\.gmt")
MULTIPART = re.compile(r'multipart/form-data\s*;\s*boundary=(?:"[a-zA-Z0-9._-]{1,70}"|[a-zA-Z0-9._-]{1,70})', re.I)
HEAD = re.compile(r"<head\b[^>]*>(.*?)</head>", re.I | re.S)
STYLE = re.compile(r"<style\b[^>]*>.*?</style>", re.I | re.S)
LINK = re.compile(r'<link rel="stylesheet" href="([^"?]+)(?:\?[^"\n]*)?"[^>]*>', re.I)
SCRIPT = re.compile(r"<script\b([^>]*)>(.*?)</script>", re.I | re.S)
SRC = re.compile(r'\bsrc="([^"?]+)(?:\?[^"\n]*)?"', re.I)
EMBEDDED_MARKUP = re.compile(r"<\s*(?:script|iframe|object|embed|base)\b", re.I)
MARKER_VISUALIZER = re.compile(r"    function visualizeGenes\(\) \{.*?\n    \}", re.S)
MARKER_VISUALIZER_REPLACEMENT = """    function visualizeGenes() {
        if (selectedGenes.size) {
            location.assign('/featureplot.jsp?' + new URLSearchParams({ genes: [...selectedGenes].join(',') }));
        }
    }"""
SELECTED_GENE_SCRIPT = """<script>
document.getElementById('selectedGene').addEventListener('change', event => {
    const url = new URL(location.href);
    url.searchParams.set('gene', event.target.value);
    location.assign(url);
});
</script>"""


def require(condition):
    if not condition:
        raise RequestError(400, "Choose valid scRNA-seq Navigate parameters.")


def is_species(value):
    return isinstance(value, str) and value.lower() in {"human", "mouse"}


def is_label(value, *, blank=False):
    return isinstance(value, str) and (blank or bool(value.strip())) and len(value) <= 128 and all(
        char.isprintable() for char in value
    )


def is_decimal(value, limit):
    return re.fullmatch(r"[0-9]{1,4}(?:\.[0-9]{1,6})?", value) and float(value) <= limit


def selected_genes(value):
    genes = list(dict.fromkeys(value.split(","))) if value else []
    require(len(value) <= 6000 and len(genes) <= 500 and all(GENE.fullmatch(gene) for gene in genes))
    return genes


def page_query(path, params):
    if path in {"/gene-search.jsp", "/deg-search.jsp", "/gene-details"}:
        require(params.keys() <= ({"gene", "species"} if path == "/gene-details" else {"gene", "q", "species"}))
        require(all(GENE.fullmatch(params[key]) for key in ("gene", "q") if key in params))
        require("species" not in params or is_species(params["species"]))
        require(path != "/gene-details" or bool(params.get("gene")))
    elif path == "/compare.jsp":
        require(params.keys() <= {"species", "conditionA", "conditionB"})
        require("species" not in params or is_species(params["species"]))
        require(all(is_label(params[key]) for key in ("conditionA", "conditionB") if key in params))
    elif path == "/featureplot.jsp":
        require(params.keys() <= {"gene", "genes"})
        require("gene" not in params or GENE.fullmatch(params["gene"]))
        genes = selected_genes(params.get("genes", ""))
        gene = params.get("gene") or next(iter(genes), "")
        return {"gene": gene} if gene else {}
    else:
        require(not params)
    return params


def api_query(path, params):
    species = params.get("species", "")
    if path == "/gene-search":
        require(params.keys() == {"q"} and GENE.fullmatch(params["q"]))
    elif path == "/condition-deg-search":
        require({"q", "species"} <= params.keys() <= {
            "q", "species", "condition", "cellType", "direction", "pval", "fc", "hidePseudogenes",
        })
        require(is_species(species) and GENE.fullmatch(params["q"]))
        require(params.get("direction", "both") in {"both", "up", "down"})
        require(params.get("hidePseudogenes", "true") in {"true", "false"})
        require(is_decimal(params.get("pval", "0.05"), 1) and is_decimal(params.get("fc", "1"), 20))
        require(all(is_label(params[key], blank=True) for key in ("condition", "cellType") if key in params))
    elif path == "/integrated_umap/api/expression":
        require(params.keys() == {"gene", "species"} and is_species(species) and GENE.fullmatch(params["gene"]))
    elif path in PSOSPOTTER_READS:
        require(params.keys() == {"jobId"} and PSOSPOTTER_JOB.fullmatch(params["jobId"]))
    elif path == "/condition-compare/result":
        require("jobId" in params and params.keys() <= {"jobId", "pval", "fc", "cellType"})
        require(JOB.fullmatch(params["jobId"]) and is_label(params.get("cellType", ""), blank=True))
        require(is_decimal(params.get("pval", "0.05"), 1) and is_decimal(params.get("fc", "1"), 20))
    elif path == "/condition-gsea/result":
        require("jobId" in params and params.keys() <= {"jobId", "topN", "direction"})
        require(JOB.fullmatch(params["jobId"]) and params.get("direction", "all") in {"all", "up", "down"})
        top = params.get("topN", "20")
        require(re.fullmatch(r"[0-9]{1,3}", top) and 0 < int(top) <= 100)
    elif path in {"/condition-compare/status", "/condition-gsea/status"}:
        require(params.keys() == {"jobId"} and JOB.fullmatch(params["jobId"]))
    else:
        require(params.keys() == {"species"} and is_species(species))
    return urlencode(params)


class UploadBody:
    def __init__(self, source, length):
        self.source = source
        self.remaining = length

    def read(self, size):
        if not self.remaining:
            return b""
        chunk = self.source.read(min(size, self.remaining))
        if not chunk:
            raise RequestError(400, "The psoSpotter upload ended before the declared length.")
        self.remaining -= len(chunk)
        return chunk


def navigate_upload_body(request_headers, source):
    length = request_headers.get("Content-Length", "")
    if not re.fullmatch(r"[0-9]{1,9}", length) or not 0 < int(length) <= PSOSPOTTER_UPLOAD_MAX:
        raise RequestError(413, "The psoSpotter upload must fit within 50 MiB, including form data.")
    if not MULTIPART.fullmatch(request_headers.get("Content-Type", "")):
        raise RequestError(415, "Use the psoSpotter multipart upload form.")
    return UploadBody(source, int(length))


def compare_payload(path, raw):
    try:
        data = json.loads(raw)
    except (ValueError, UnicodeError) as exc:
        raise RequestError(400, "Send a valid scRNA-seq comparison request.") from exc
    require(isinstance(data, dict))
    if path == "/condition-compare":
        require(data.keys() == {"species", "conditionA", "conditionB"} and is_species(data["species"]))
        require(is_label(data["conditionA"]) and is_label(data["conditionB"]) and data["conditionA"] != data["conditionB"])
    else:
        require(data.keys() == {"jobId", "cellType", "gmtFile"})
        require(isinstance(data["jobId"], str) and JOB.fullmatch(data["jobId"]) and is_label(data["cellType"]))
        require(isinstance(data["gmtFile"], str) and GMT_FILE.fullmatch(data["gmtFile"]))
    return json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()


def asset_path(relative):
    return "/" + relative.lstrip("/")


def native_scripts(source, *, allow_inline):
    scripts = []
    for attrs, code in SCRIPT.findall(source):
        location = SRC.search(attrs)
        if location:
            path = asset_path(location.group(1))
            if path in NAVIGATE_SCRIPTS and path not in {"/JS/site-preferences.js", "/JS/analysis-help.js"}:
                defer = " defer" if re.search(r"\bdefer\b", attrs, re.I) else ""
                scripts.append(f'<script src="{path}"{defer}></script>')
        elif not attrs.strip() and allow_inline:
            scripts.append(f"<script>{code}</script>")
    return "\n".join(scripts)


def selected_gene_controls(main, params, initial):
    genes = selected_genes(params.get("genes", ""))
    if len(genes) < 2:
        return main, ""
    if initial not in genes:
        genes.insert(0, initial)
    options = "".join(
        f'<option value="{escape(gene)}"{" selected" if gene == initial else ""}>{escape(gene)}</option>'
        for gene in genes
    )
    chooser = (
        '<div class="umap-control umap-control--search">'
        '<label class="filter-name" for="selectedGene">Selected genes</label>'
        f'<select id="selectedGene" class="umap-select">{options}</select></div>'
    )
    anchor = '<div class="umap-control umap-control--action">'
    if anchor not in main:
        raise RequestError(502, "The scRNA-seq Expression controls are temporarily unavailable.")
    return main.replace(anchor, chooser + anchor, 1), SELECTED_GENE_SCRIPT


def compare_script(source):
    source = source.replace(
        '    // -------- Module state',
        '    var deepLink = new URLSearchParams(location.search);\n    // -------- Module state',
        1,
    ).replace(
        'populateSelect(opts, $("#conditionA"), "— select condition A —");',
        'populateSelect(opts, $("#conditionA"), "— select condition A —", deepLink.get("conditionA") || undefined);',
        1,
    ).replace(
        'populateSelect(opts, $("#conditionB"), "— select condition B —", "Healthy");',
        'populateSelect(opts, $("#conditionB"), "— select condition B —", deepLink.get("conditionB") || "Healthy");',
        1,
    ).replace(
        'if (defaultValue !== undefined &&\n            $sel.find(\'option[value="\' + defaultValue + \'"]\').length)',
        'if (defaultValue !== undefined &&\n            $sel.find("option").toArray().some(function (option) { return option.value === defaultValue; }))',
        1,
    ).replace(
        'var savedSpecies = preferences ? preferences.get("species", "human") : "human";',
        'var savedSpecies = (deepLink.get("species") || "").toLowerCase() ||\n'
        '            (preferences ? preferences.get("species", "human") : "human");',
        1,
    ).replace(
        '        $(\'input[name="species"]\').on("change", function () {',
        '        $(\'input[name="species"]\').on("change", function () {\n'
        '            deepLink = new URLSearchParams();',
        1,
    )
    return source


def psospotter_script(source):
    return source.replace(
        '        return null;\n    }\n\n    function buildFormData()',
        '        var tooLarge = Object.values(selectedFiles()).reduce(function (bytes, file) {\n'
        '            return bytes + (file ? file.size : 0);\n'
        f'        }}, 0) >= {PSOSPOTTER_UPLOAD_MAX};\n'
        '        if (tooLarge) {\n'
        '            return { message: "Use less than 50 MiB for all uploaded files combined.",\n'
        '                     field: currentMode() === "single" ? els.singleH5ad : els.trainH5ad };\n'
        '        }\n'
        '        return null;\n    }\n\n    function buildFormData()',
        1,
    )


def with_native_scrna_navigation(html, active=None):
    def menu(match):
        browse_current = ' aria-current="page"' if active == "/browse.jsp" or (
            active is None and match.group("current")
        ) else ""
        links = []
        for path, (label, _) in NAVIGATE_PAGES.items():
            if not path.endswith(".jsp"):
                continue
            if path == "/compare.jsp":
                label = "Compare conditions"
            selected = ' aria-current="page"' if active == path else ""
            links.append(f'<a href="{path}"{selected}>{escape(label)}</a>')
        return (
            '<details class="inventory-assay-menu inventory-scrna-menu">'
            f'<summary data-assay="scrna">{match.group("label")}</summary>'
            '<div class="inventory-assay-options">'
            f'<a href="/browse.jsp"{browse_current}>Browse</a>'
            '<div class="inventory-omics-group" role="group" aria-label="Navigate">'
            '<span class="inventory-omics-label" aria-hidden="true">Navigate</span>'
            + "".join(links) + "</div></div></details>"
        )

    html, added = SC_RNA_BROWSE_LINK.subn(menu, html)
    if not added and 'class="inventory-assay-menu inventory-scrna-menu"' not in html:
        return html
    if " data-native-scrna-tools" in html:
        return html
    return SHARED_HEADER.sub(lambda tag: tag[0][:-1] + " data-native-scrna-tools>", html, count=1)


class NavigateCatalogMixin:
    def navigate_get(self, path, params, headers):
        if path in NAVIGATE_PAGES:
            return self.navigate_page(path, params)
        if path in NAVIGATE_ASSETS:
            require(not params or params.keys() == {"v"} and VERSION.fullmatch(params["v"]))
            response = self.read(path, "", NAVIGATE_ASSETS[path])
            if path == "/JS/compare.js" and response.status == 200:
                response.body = compare_script(response.body.decode()).encode()
            if path == "/JS/psospotter.js" and response.status == 200:
                response.body = psospotter_script(response.body.decode()).encode()
            return response
        if path in NAVIGATE_JSON_GETS:
            query = api_query(path, params)
            return self.read(path, query, JSON_TYPES, headers=headers if path in PSOSPOTTER_READS else None, timeout=65)
        raise RequestError(404, "This scRNA-seq Navigate route is unavailable.")

    def navigate_post(self, path, query, params, headers, body):
        if path not in NAVIGATE_POST_ROUTES:
            raise RequestError(405, "This scRNA-seq Navigate route does not accept analysis jobs.")
        require(not query and not params)
        if path == PSOSPOTTER_POST:
            return self.read(path, "", JSON_TYPES, method="POST", headers=headers, body=body, timeout=120,
                             session_cookie=(PSOSPOTTER_SESSION, PSOSPOTTER_POST))
        if headers.get("Content-Type", "").partition(";")[0].strip().lower() != "application/json":
            raise RequestError(415, "Use the scRNA-seq comparison request format.")
        payload = compare_payload(path, body)
        return self.read(path, "", JSON_TYPES, method="POST", headers={"Content-Type": "application/json"},
                         body=payload, timeout=65)

    def navigate_page(self, path, params):
        query = page_query(path, params)
        response = self.read(path, urlencode(query), {"text/html"}, timeout=18)
        if response.status != 200:
            raise RequestError(response.status, "The scRNA-seq Navigate page is temporarily unavailable.")
        title, page_class = NAVIGATE_PAGES[path]
        source = response.body.decode()
        head = HEAD.search(source)
        start = re.search(r'<main\b[^>]*\bclass="' + re.escape(page_class) + r'"[^>]*>', source)
        end = source.find("</main>", start.end()) if start else -1
        body_end = source.lower().rfind("</body>")
        if not head or end < 0 or body_end < end:
            raise RequestError(502, "The scRNA-seq Navigate layout is temporarily unavailable.")
        end += len("</main>")
        main = source[start.start():end]
        foot = native_scripts(source[end:body_end], allow_inline=path in {
            "/gene-search.jsp", "/deg-search.jsp", "/gene-details",
        })
        body_attrs = ""
        if path in {"/gene-search.jsp", "/deg-search.jsp"}:
            main = main.replace(' onsubmit="return false;"', "", 1)
            foot += "\n<script>document.querySelector('form.search-box').addEventListener('submit', event => event.preventDefault());</script>"
        if path == "/gene-search.jsp":
            foot, replaced = MARKER_VISUALIZER.subn(MARKER_VISUALIZER_REPLACEMENT, foot, count=1)
            if not replaced:
                raise RequestError(502, "The scRNA-seq Marker visualizer is temporarily unavailable.")
            main = re.sub(r'<iframe\b[^>]*\bid="viz-iframe"[^>]*></iframe>', "", main, count=1)
        if path == "/deg-search.jsp":
            foot = foot.replace("window.location.href = 'featureplot.jsp?genes='", "window.location.href = '/featureplot.jsp?genes='", 1)
            foot = foot.replace(
                "$vizBtn.on('click', visualizeGenes);",
                "$vizBtn.on('click', visualizeGenes);\n"
                "    const deepLink = new URLSearchParams(location.search);\n"
                "    const initialGene = deepLink.get('gene') || deepLink.get('q');\n"
                "    if (initialGene) { $input.val(initialGene); performSearch(initialGene); }",
                1,
            )
        if path == "/featureplot.jsp":
            initial = query.get("gene", "")
            body_attrs = f' data-initial-gene="{escape(initial)}"'
            main, controls_script = selected_gene_controls(main, params, initial)
            foot += controls_script
        if path == "/gene-details":
            title = f"{query['gene']} — {title}"
            main = main.replace("Search Expression in scSAID", "Search Expression in MultiSAID")
        if path == "/psospotter.jsp":
            main = main.replace("Previous gene input is restored locally in this browser.",
                                "Total upload limit is 50 MiB. Previous gene input is restored locally in this browser.", 1)
        if EMBEDDED_MARKUP.search(main):
            raise RequestError(502, "The scRNA-seq Navigate layout is temporarily unavailable.")

        styles = [asset_path(link) for link in LINK.findall(head.group(1))]
        css = "\n".join(f'<link rel="stylesheet" href="{link}">' for link in styles if link in NAVIGATE_STYLES)
        inline_css = "\n".join(STYLE.findall(head.group(1)))
        head_scripts = native_scripts(head.group(1), allow_inline=False)
        try:
            header = self.header.read_text(encoding="utf-8")
        except OSError as exc:
            raise RequestError(502, "The MultiSAID navigation is temporarily unavailable.") from exc
        active = "/gene-search.jsp" if path == "/gene-details" else path
        header = with_native_scrna_navigation(header, active)
        html = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{escape(title)} | MultiSAID</title>
{FAVICON}
{css}
{HEADER_CSS}
<link rel="stylesheet" href="/assets/scrna.css?v=20261129-vellum-icons">
{inline_css}
<script src="/JS/site-preferences.js"></script>
{head_scripts}
<script defer src="/JS/analysis-help.js"></script>
<script defer src="/assets/site-header.js?v=20261129-native-analyses"></script>
</head>
<body class="scrna-page"{body_attrs}>
<a class="skip-link" href="#main-content">Skip to main content</a>
{header}
{main}
<footer class="scrna-footer">MultiSAID · Skin and appendages multi-omics</footer>
{foot}
</body>
</html>"""
        return self.secure_document(response, html)
