#!/usr/bin/env python3
"""Check the private ATAC API against independently extracted source matrix rows."""

import argparse
import json
import math
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen


def verify(base, proof, *, host=None):
    if urlsplit(base).hostname != "127.0.0.1":
        raise ValueError("The candidate reviewer test requires loopback")
    source = json.loads(proof.read_text())
    endpoint = base.rstrip("/") + "/api/review/atac/"

    def get(path, params=None, expected=200):
        args = urlencode(params) if isinstance(params, dict) else params
        request = Request(endpoint + path + ("?" + args if args else ""), headers={"Host": host} if host else {})
        try:
            response = urlopen(request, timeout=5)
        except HTTPError as error:
            response = error
        with response:
            if response.status != expected:
                raise AssertionError(f"{request.full_url} returned {response.status}, expected {expected}")
            assert response.headers.get_content_type() == "application/json"
            assert response.headers.get("Cache-Control") and "no-store" in response.headers.get_all("Cache-Control")
            return json.load(response)

    catalog = get("catalog")
    libraries = catalog["libraries"]
    samples = [row["accession"] for row in libraries]
    assert samples == source["libraries"] and len(samples) == 22
    assert sum(row["nuclei"] for row in libraries) == 123317 and catalog["features"] == 1059763
    assert catalog["assembly"] == "GRCh38" and catalog["mode"] == "evidence_only"
    assert all(row["ccre_insertions"] == source["totals"][row["accession"]] for row in libraries)
    sample, comparison = samples[0], "GSM9338165"
    params = {"chrom": "chr1", "start": 804000, "end": 820000, "library": sample, "compare": comparison}
    result = get("interval", params)
    assert [row["accession"] for row in result["libraries"]] == [sample, comparison]
    hits = {row["element"]: row for row in result["rows"]}
    for expected in source["elements"]:
        if not int(expected["start0"]) < params["end"] or not int(expected["end0"]) > params["start"]:
            continue
        row = hits[expected["ccre_accession"]]
        assert (row["start0"], row["end0"], row["classes"]) == (int(expected["start0"]), int(expected["end0"]), expected["classes"])
        for i, accession in enumerate((sample, comparison)):
            assert row["insertions"][i] == expected["counts"][accession]
            assert math.isclose(row["per_million_ccre_insertions"][i], expected["counts"][accession] * 1e6 / source["totals"][accession], abs_tol=1e-6)

    first = source["elements"][0]
    lower, upper = int(first["start0"]), int(first["end0"])
    bit = first["ccre_accession"]
    assert get("interval", {**params, "start": lower, "end": lower + 1})["rows"][0]["element"] == bit
    assert bit not in {row["element"] for row in get("interval", {**params, "start": upper, "end": upper + 1})["rows"]}
    assert bit not in {row["element"] for row in get("interval", {**params, "start": lower - 1, "end": lower})["rows"]}

    long = {**params, "start": 800000, "end": 1300000}
    initial = get("interval", long)
    assert len(initial["rows"]) == initial["page_size"] and initial["next_offset"] == initial["page_size"]
    subsequent = get("interval", {**long, "offset": initial["next_offset"]})
    assert initial["rows"][-1]["start0"] < subsequent["rows"][0]["start0"]
    for field, replaced in (("chrom", "chrM"), ("start", -1), ("end", 1304001), ("offset", 1), ("compare", sample)):
        assert "error" in get("interval", {**params, field: replaced}, 400)
    assert "error" in get("interval", {**params, "library": "UNKNOWN"}, 404)
    assert "error" in get("catalog", "species=mouse", 400)
    assert "error" in get("interval", urlencode(params) + "&start=5", 400)
    assert "error" in get("xyz", expected=404)
    print("Verified actual counts, normalized values, GRCh38 boundaries, paging, and query rejection.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base")
    parser.add_argument("source_proof", type=Path)
    parser.add_argument("--host")
    args = parser.parse_args()
    verify(args.base, args.source_proof, host=args.host)
