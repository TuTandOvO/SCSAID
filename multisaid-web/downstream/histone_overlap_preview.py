"""Shared overlap workspace markup and opt-in local-preview adapter."""

import json
import re

from .histone_overlap_service import ROUTE, HistoneOverlapQuery, tsv_chunks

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


class HistoneOverlapPreview(HistoneOverlapQuery):
    def serve(self, handler, raw_query, head_only):
        status, result = self.response(raw_query)
        is_tsv = isinstance(result, tuple)
        mime = "text/tab-separated-values; charset=utf-8" if is_tsv else "application/json; charset=utf-8"
        handler.send_response(int(status.partition(" ")[0]))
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
                handler.wfile.writelines(tsv_chunks(result))
            else:
                handler.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass
