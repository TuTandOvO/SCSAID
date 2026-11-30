#!/usr/bin/env python3
"""Check the full private catalog API against small isolated fixture indexes."""

import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from urllib.parse import urlencode
from wsgiref.util import setup_testing_defaults

from inventory_api import ASSAYS, PAGE_SIZE, Inventory, application


def fixture(root):
    for assay in ASSAYS:
        folder = root / assay
        folder.mkdir()
        table = {"id": "source", "title": "Source record", "description": "Fixture provenance",
                 "columns": ["GEO accession"], "kind": "table", "rows": [["GSM1"]]}
        datasets = [{"id": f"{assay}-{i}", "sample": f"GSM{i + 1}", "label": "Fixture dataset",
                     "study": "GSE1", "species": "human" if i == 0 else "mouse", "reference": "GRCh38",
                     "platform": assay, "metrics": {"Source count": 1},
                     "tools": [dict(table, rows=[[f"GSM{i + 1}"]])]}
                    for i in range(PAGE_SIZE + 1 if assay == "atac" else 1)]
        if assay == "atac":
            datasets[0]["tools"].append({"id": "genes", "title": "Genes", "description": "Fixture features",
                                          "columns": ["Gene", "Count"], "kind": "feature"})
            datasets[0]["tools"].append({"id": "peaks", "title": "Peaks", "description": "Fixture peaks",
                                          "columns": ["Start", "End"], "kind": "region", "max_span": 100})
            database = sqlite3.connect(folder / "query.sqlite3")
            try:
                with database:
                    database.execute("CREATE TABLE feature (dataset TEXT, tool TEXT, name TEXT, label TEXT, values_json TEXT)")
                    database.execute("CREATE TABLE region (dataset TEXT, tool TEXT, chrom TEXT, start INT, end INT, values_json TEXT)")
                    database.executemany("INSERT INTO feature VALUES (?,?,?,?,?)", [
                        ("atac-0", "genes", "AB_1", "AB_1", '["AB_1",8]'),
                        ("atac-0", "genes", "ABZ1", "ABZ1", '["ABZ1",9]'),
                        ("atac-1", "genes", "AB_1", "AB_1", '["AB_1",10]')])
                    database.executemany("INSERT INTO region VALUES (?,?,?,?,?,?)", [
                        ("atac-0", "peaks", "chr1", 4, 8, "[4,8]"),
                        ("atac-0", "peaks", "chr1", 8, 10, "[8,10]"),
                        ("atac-1", "peaks", "chr1", 4, 8, "[4,8]")])
            finally:
                database.close()
        (folder / "records.json").write_text(json.dumps(datasets), encoding="utf-8")


def verify(app):
    def get(path, *, status=200, method="GET", raw=None, **query):
        environ = {}
        setup_testing_defaults(environ)
        environ.update(PATH_INFO=path, REQUEST_METHOD=method,
                       QUERY_STRING=raw if raw is not None else urlencode(query))
        receipt = []
        body = b"".join(app(environ, lambda code, headers: receipt.append((code, dict(headers)))))
        code, headers = receipt[0]
        assert int(code.split()[0]) == status, (path, status, code, body)
        assert headers["Cache-Control"] == "no-store"
        assert headers["X-Content-Type-Options"] == "nosniff"
        assert int(headers["Content-Length"]) == len(body)
        return json.loads(body)

    for assay in ASSAYS:
        prefix = f"/api/inventory/{assay}/"
        data = get(prefix + "datasets")
        assert data["mode"] == "private_review" and data["rows"][0]["id"] == f"{assay}-0"
        details = get(prefix + "detail", dataset=f"{assay}-0")
        assert details["tools"][0]["id"] == "source" and "rows" not in details["tools"][0]
        assert get(prefix + "query", dataset=f"{assay}-0", tool="source")["rows"] == [["GSM1"]]
    prefix = "/api/inventory/atac/"
    data = get(prefix + "datasets")
    assert (len(data["rows"]), data["next_offset"], data["matches"]) == (PAGE_SIZE, PAGE_SIZE, PAGE_SIZE + 1)
    data = get(prefix + "datasets", offset=PAGE_SIZE)
    assert len(data["rows"]) == 1 and data["next_offset"] is None
    data = get(prefix + "datasets", q="gSm1", species="human")
    assert data["matches"] == 1 and data["rows"][0]["id"] == "atac-0"
    assert get(prefix + "query", dataset="atac-0", tool="genes", q="AB_")["rows"] == [["AB_1", 8]]
    assert get(prefix + "query", dataset="atac-0", tool="peaks", chrom="chr1", start=6, end=8)["rows"] == [[4, 8]]
    get(prefix + "query", dataset="atac-0", tool="peaks", chrom="chr1", start=1, end=102, status=400)
    get(prefix + "query", dataset="atac-1", tool="genes", status=404)
    get(prefix + "detail", raw="dataset=atac-0&dataset=atac-1", status=400)
    get(prefix + "detail", dataset="unknown", status=404)
    get(prefix + "datasets", method="POST", status=405)
    get("/release-manifest.json", status=404)


if __name__ == "__main__":
    with TemporaryDirectory() as tmp:
        root = Path(tmp)
        fixture(root)
        verify(application(Inventory(root)))
    print("PASS: full catalog fixture queries, bounds and route isolation")
