"""Check the Details GSEA patch against a read-only deployed Details capture."""

import argparse
from pathlib import Path
import re

from details_gsea_ui import PANEL_ID, patch_details_gsea
from scrna_gateway import Catalog, Response


def verify(path):
    source = Path(path).read_text(encoding="utf-8")
    original = re.sub(r'(<script\b[^>]*?) nonce="[^"]+"', r"\1", source)
    patched = patch_details_gsea(original)
    assert patched.count(f'id="{PANEL_ID}"') == 1, "The native Details anchors have changed"
    assert patched.count('id="detailsGseaLink"') == 1
    assert patch_details_gsea(patched) == patched
    assert patch_details_gsea('<html><body id="DEGResults"></body></html>') == '<html><body id="DEGResults"></body></html>'

    drifted = original.replace("function pollCompareStatus(jobId)", "function pollCompareStatus(disabled)")
    assert drifted != original
    assert patch_details_gsea(drifted) == drifted

    assert "var enrichParams = { said: said, gene_set: geneSet, filter: filter };" in patched
    assert "enrichParams.jobId =" not in patched
    assert "method: 'ora', library: geneSet, top: topN, filter: filter" in patched
    assert 'id="enrichGeneSet"' in patched and 'id="degTable"' in patched
    assert "fetch(" in patched and "status' + query, signal" in patched
    assert "types: comparisonCellTypes" in patched

    response = Catalog.secure_document(Response(200, "text/html", b""), patched)
    policy = response.headers["Content-Security-Policy"]
    nonce = re.search(r"script-src 'self' 'nonce-([^']+)'", policy).group(1)
    scripts = re.findall(r"<script([^>]*)>(.*?)</script>", response.body.decode(), flags=re.S)
    gsea = [attrs for attrs, body in scripts if "const detailsGsea = " in body]
    assert len(gsea) == 1 and f' nonce="{nonce}"' in gsea[0]
    assert "connect-src 'self'" in policy
    print(f"{path}: anchored Details GSEA, unchanged legacy sample calls, and matching CSP nonce verified")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("captures", nargs="+", type=Path)
    args = parser.parse_args()
    for capture in args.captures:
        verify(capture)
