#!/usr/bin/env python3
"""Verify the complete private MultiSAID inventory through local nginx listeners."""

import argparse
from contextlib import closing
from http.client import HTTPConnection
import json
from urllib.parse import parse_qs, urlencode, urlsplit


HOST = "skin-multisaid.com"
PRIVATE_ASSET = "/assets/full-inventory.js"
PAGE_SIZE = 25
QUERY_SIZE = 50
EXPECTED = {
    "atac": (66, "accessibility", "region", None),
    "spatial": (406, "spatial", "feature", None),
    "wgbs": (26, "methylation", "region", "GSM7295284"),
    "mirna": (741, "mirna", "feature", None),
    "chromatin": (324, "chromatin", "table", "GSM3020118"),
}
FIELDS = ("id", "sample", "label", "study", "species", "reference", "platform")
FACETS = ("species", "study", "platform")


def fetch(port, path, *, host=HOST, method="GET", expected=200, private=False):
    with closing(HTTPConnection("127.0.0.1", port, timeout=15)) as connection:
        connection.request(method, path, headers={"Host": host})
        response = connection.getresponse()
        body = response.read()
    assert response.status == expected, (port, host, method, path, expected, response.status)
    if private and expected == 200:
        for key, value in (("Cache-Control", "no-store"), ("X-Content-Type-Options", "nosniff"),
                           ("X-Robots-Tag", "noindex, nofollow")):
            assert response.headers.get_all(key) == [value], (path, key, response.headers.get_all(key))
        assert "frame-ancestors 'none'" in response.headers.get("Content-Security-Policy", ""), path
        if path.startswith("/api/"):
            assert response.headers.get_content_type() == "application/json", path
    return body


def api(assay, route, **args):
    path = f"/api/inventory/{assay}/{route}"
    return path + "?" + urlencode(args) if args else path


def read_page(read, assay, expected_total):
    offset, pages = 0, 0
    records = {}
    facets = None
    while True:
        page = read(assay, "datasets", **({"offset": offset} if offset else {}))
        assert page["mode"] == "private_review", assay
        if facets is None:
            facets = page["facets"]
        assert page["facets"] == facets, (assay, offset, "Facets changed")
        assert (page["offset"], page["total"], page["matches"]) == (offset, expected_total, expected_total), assay
        rows = page["rows"]
        assert len(rows) == min(PAGE_SIZE, expected_total - offset), (assay, offset, len(rows))
        for row in rows:
            assert set(row) == set(FIELDS) and row["id"] not in records and row["id"], (assay, row)
            records[row["id"]] = row
        pages += 1
        offset += len(rows)
        assert page["next_offset"] == (offset if offset < expected_total else None), (assay, offset)
        if page["next_offset"] is None:
            return records, facets, pages


def choose_detail(read, assay, records, tool_kind, sample):
    if sample:
        candidates = [row for row in records.values() if sample in row["sample"].split(", ")]
        assert len(candidates) == 1, (assay, sample, len(candidates))
    else:
        candidates = records.values()
    for row in candidates:
        detail = read(assay, "detail", dataset=row["id"])
        assert {key: detail[key] for key in FIELDS} == row, (assay, row["id"])
        assert isinstance(detail["metrics"], dict) and detail["metrics"], (assay, row["id"])
        if any(tool["kind"] == tool_kind for tool in detail["tools"]):
            return detail
    raise AssertionError((assay, f"No representative {tool_kind} tool"))


def check_filters(read, assay, records, facets, detail):
    assert set(facets) == set(FACETS), assay
    for field in FACETS:
        assert set(facets[field]) == {row[field] for row in records.values() if row[field]}, (assay, field)
    term = detail["sample"].split()[0].rstrip(",")[:64].casefold()
    terms = term.split()
    matches = [row for row in records.values() if row["species"] == detail["species"] and all(
        piece in " ".join(row[field] for field in FIELDS if row[field]).casefold() for piece in terms)]
    page = read(assay, "datasets", q=term, species=detail["species"])
    assert detail["id"] in {row["id"] for row in matches}, (assay, term)
    assert page["matches"] == len(matches) and page["rows"] == matches[:PAGE_SIZE], (assay, term)
    assert page["next_offset"] == (PAGE_SIZE if len(matches) > PAGE_SIZE else None), (assay, term)


def check_tools(read, assay, detail):
    tested = []
    for tool in detail["tools"]:
        assert "rows" not in tool, (assay, detail["id"], "Tool rows present in detail response")
        args = {"dataset": detail["id"], "tool": tool["id"]}
        columns = tool["columns"]
        example = tool.get("example", {})
        if tool["kind"] == "region":
            region = {key: example[key] for key in ("chrom", "start", "end")}
            result = read(assay, "query", **args, **region)
            rows = result["rows"]
            assert rows and all(row[0] == region["chrom"] and row[1] < region["end"] and row[2] > region["start"]
                                for row in rows), (assay, detail["id"], region)
            read(assay, "query", expected=400, **args)
            read(assay, "query", expected=400, **args, chrom=region["chrom"], start=0, end=tool["max_span"] + 1)
        else:
            result = read(assay, "query", **args)
            rows = result["rows"]
            assert rows, (assay, detail["id"], tool["id"], "Representative tool returned no rows")
            term = example.get("q") or next(str(cell)[:24] for cell in rows[0] if cell is not None and str(cell).strip())
            filtered = read(assay, "query", **args, q=term)
            assert filtered["columns"] == columns and 0 < len(filtered["rows"]) <= QUERY_SIZE, (
                assay, detail["id"], tool["id"], term)
            missing = read(assay, "query", **args, q="multisaid-live-check-no-matching-feature")
            assert missing["rows"] == [] and missing["next_offset"] is None, (assay, detail["id"], tool["id"])
        assert result["columns"] == columns and result["offset"] == 0, (assay, detail["id"], tool["id"])
        assert len(rows) <= QUERY_SIZE and all(len(row) == len(columns) for row in rows), (assay, tool["id"])
        assert result["next_offset"] in (None, QUERY_SIZE), (assay, tool["id"])
        tested.append(tool["id"])
    return tested


def verify(preview_port, public_port):
    def preview(path, **args):
        return fetch(preview_port, path, private=True, **args)

    def read(assay, route, *, expected=200, **args):
        return json.loads(preview(api(assay, route, **args), expected=expected))

    assert b"/api/inventory/" in preview(PRIVATE_ASSET), PRIVATE_ASSET
    preview(PRIVATE_ASSET, host="skin-scsaid.com", expected=421)
    fetch(public_port, PRIVATE_ASSET, expected=404)
    fetch(public_port, "/release-manifest.json", expected=404)
    preview("/release-manifest.json", expected=404)
    results = {}
    for assay, (expected_total, slug, kind, sample) in EXPECTED.items():
        path = f"/assays/{slug}/"
        page = preview(path)
        marker, script = {
            "mirna": (b"data-mirna-catalog", b"/assets/mirna-demo-catalog.js"),
            "atac": (b"data-atac-browser", b"/assets/atac-samples.js"),
            "chromatin": (b"data-chip-browser", b"/assets/chip-samples.js"),
        }.get(assay, (f'data-full-inventory="{assay}"'.encode(), PRIVATE_ASSET.encode()))
        assert marker in page and script in page, path
        public = fetch(public_port, path)
        assert marker not in public and script not in public, path
        records, facets, pages = read_page(read, assay, expected_total)
        detail = choose_detail(read, assay, records, kind, sample)
        check_filters(read, assay, records, facets, detail)
        tools = check_tools(read, assay, detail)
        if review_url := detail.get("review_url"):
            target = urlsplit(review_url)
            assert target.path == f"/review/{assay}/" and not (target.scheme or target.netloc or target.fragment)
            query = parse_qs(target.query)
            assert set(query) == {"dataset"} and len(query["dataset"]) == 1
            assert query["dataset"][0] in {detail["id"], *detail["sample"].split(", ")}, (assay, review_url)
            preview(review_url)
            fetch(public_port, review_url, expected=404)
        listing = api(assay, "datasets")
        preview(listing, host="skin-scsaid.com", expected=421)
        preview(listing, method="POST", expected=403)
        preview(api(assay, "detail", dataset="multisaid-live-check-unknown-dataset"), expected=404)
        fetch(public_port, listing, expected=404)
        fetch(public_port, api(assay, "detail", dataset=detail["id"]), expected=404)
        fetch(public_port, api(assay, "query", dataset=detail["id"], tool=tools[0]), expected=404)
        results[assay] = {"datasets": len(records), "pages": pages,
                          "representative": detail["id"], "verified_tools": tools}
    return {"status": "PASS", "scope": "private nginx loopback", "assays": results,
            "public_listener_isolation": "PASS", "preview_host_and_method_isolation": "PASS"}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--preview-port", type=int, default=9189)
    parser.add_argument("--public-port", type=int, default=80)
    args = parser.parse_args()
    print(json.dumps(verify(args.preview_port, args.public_port), indent=2))
