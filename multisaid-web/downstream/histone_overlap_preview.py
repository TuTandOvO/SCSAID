"""Local-only opt-in adapter for verified public Histone peak overlap."""

import csv
import io
import json
import re
from urllib.parse import parse_qsl

ROUTE = "/api/review/chromatin/peak-overlap"
PAGE = "/assays/chromatin/overlap/"
VERSION = "20261211-overlap"
BROWSER = re.compile(r"<div data-chip-browser(?: data-[a-z-]+)*></div>")
MOUNT = """
<div class="chip-analysis histone-overlap-preview">
    <a class="histone-overlap-back" href="/assays/chromatin/">← Browse Histone ChIP/CUT datasets</a>
    <section class="chip-card" aria-labelledby="histone-overlap-title" data-histone-peak-overlap>
        <h1 id="histone-overlap-title">Histone peak-set overlap</h1>
        <p class="chip-note">GSE226425 · H3K27ac CUT&amp;RUN · GRCh38 · Scientific review HOLD</p>
        <p class="chip-note">Compare two to four corrected peak sets. The result measures shared genomic bases.</p>
        <noscript>Enable JavaScript to compare peak sets and download intervals.</noscript>
    </section>
</div>
"""


def install_preview_page(site):
    """Add a local route and entry link using the already generated Histone page shell."""
    browse = site / "assays/chromatin/index.html"
    template = browse.read_text(encoding="utf-8")
    if len(BROWSER.findall(template)) != 1 or template.count("</head>") != 1:
        raise ValueError("The generated Histone page shell has changed")
    assets = (
        f'<link rel="stylesheet" href="/assets/histone-overlap-preview.css?v={VERSION}">\n'
        f'<script defer src="/assets/histone-overlap-preview.js?v={VERSION}"></script>\n'
    )
    preview = BROWSER.sub(MOUNT, template).replace("</head>", assets + "</head>", 1)
    preview = re.sub(r"<title>[^<]+</title>", "<title>Histone peak-set overlap | MultiSAID</title>", preview, count=1)
    directory = site / PAGE.lstrip("/")
    directory.mkdir()
    (directory / "index.html").write_text(preview, encoding="utf-8")
    entry = f'<p class="wrap"><a href="{PAGE}">Compare Histone peak sets</a></p>\n'
    browse.write_text(BROWSER.sub(lambda marker: entry + marker.group(), template), encoding="utf-8")


class HistoneOverlapPreview:
    def __init__(self, source):
        from .histone_public_overlap import PublicPeakOverlap

        self.overlap = PublicPeakOverlap(source)

    def read(self, raw_query):
        pairs = parse_qsl(raw_query, keep_blank_values=True, strict_parsing=True, max_num_fields=6)
        query = dict(pairs)
        if len(pairs) != len(query):
            raise ValueError("Supply each overlap parameter once.")
        view = query.pop("view", "catalog")
        if view == "catalog" and not query:
            return {"overlap": self.overlap.catalog(), "scope": "local-preview", "scientific_status": "HOLD"}
        if view != "comparison" or set(query) - {"sets", "mask", "offset", "limit", "format"}:
            raise ValueError("Invalid peak overlap query.")
        fmt = query.pop("format", "json")
        if fmt == "tsv" and not ({"offset", "limit"} & query.keys()):
            return self.overlap.export("Histone", query)
        if fmt != "json":
            raise ValueError("Choose a JSON page or full filtered TSV.")
        return self.overlap.query("Histone", query)

    def serve(self, handler, raw_query, head_only):
        status = 200
        try:
            result = self.read(raw_query)
        except KeyError:
            status, result = 404, {"error": "Unknown public peak set in this preview."}
        except ValueError as error:
            status, result = 400, {"error": str(error)}
        is_tsv = isinstance(result, tuple)
        mime = "text/tab-separated-values; charset=utf-8" if is_tsv else "application/json; charset=utf-8"
        handler.send_response(status)
        handler.send_header("Content-Type", mime)
        handler.send_header("Cache-Control", "no-store")
        handler.send_header("X-Content-Type-Options", "nosniff")
        if is_tsv:
            handler.send_header("Content-Disposition", 'attachment; filename="histone-peak-overlap.tsv"')
        else:
            body = json.dumps(result, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
            handler.send_header("Content-Length", str(len(body)))
        handler.end_headers()
        if head_only:
            return
        try:
            if is_tsv:
                columns, rows = result
                buffer = io.StringIO()
                writer = csv.DictWriter(buffer, columns, delimiter="\t", lineterminator="\n")
                writer.writeheader()
                for index, row in enumerate(rows, 1):
                    writer.writerow(row)
                    if index % 256 == 0:
                        handler.wfile.write(buffer.getvalue().encode())
                        buffer.seek(0)
                        buffer.truncate()
                handler.wfile.write(buffer.getvalue().encode())
            else:
                handler.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass
