#!/usr/bin/env python3
"""Verify the running WGBS reviewer and reconcile real loci against native coverage."""

import argparse
import gzip
import json
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import ProxyHandler, Request, build_opener

from review_api import PREFIX


def verify(port, through_nginx=False, evidence=None, data_root=None):
    loopback = build_opener(ProxyHandler({}))

    def get(route, query=None, status=200, *, host="skin-multisaid.com", method="GET", prefix=PREFIX):
        query_string = "?" + urlencode(query) if query else ""
        req = Request(f"http://127.0.0.1:{port}{prefix}{route}{query_string}", headers={"Host": host}, method=method)
        try:
            response = loopback.open(req, timeout=8)
        except HTTPError as error:
            response = error
        with response:
            assert response.status == status, (req.full_url, response.status, status)
            if status == 200 and response.headers.get_content_type() == "application/json":
                return json.load(response)

    catalog = get("catalog")
    assert catalog["assembly"] == "GRCm38" and catalog["public_status"] == "HOLD"
    assert catalog["bin_width"] == 10000 and catalog["minimum_depth"] == 5
    assert [len(row["profiles"]) for row in catalog["libraries"]] == [3, 2, 2]
    checked_bins = 0
    for row in catalog["libraries"]:
        sample = row["sample"]
        profiles = [profile["id"] for profile in row["profiles"]]
        query = {"sample": sample, "chrom": "chr1", "start": 3000123, "end": 3010001, "support": "common"}
        shared = get("bins", query)
        separate = get("bins", {**query, "support": "profile"})
        assert (shared["requested_start0"], shared["requested_end0"], shared["start0"], shared["end0"]) == (
            3000123, 3010001, 3000000, 3020000)
        assert shared["profiles"] == separate["profiles"] == profiles
        assert len(shared["rows"]) == len(separate["rows"]) == 2 and shared["summaries"][0]["positions"] > 0
        for i, (common, each) in enumerate(zip(shared["rows"], separate["rows"])):
            assert (common["start0"], common["end0"]) == (3000000 + i * 10000, 3010000 + i * 10000)
            assert len({x["positions"] for x in common["values"]}) == 1
            for lower, upper in zip(common["values"], each["values"]):
                assert all(lower[key] <= upper[key] for key in ("positions", "methylated", "unmethylated"))
        if evidence is not None:
            from build_review_index import source_paths

            sources = source_paths(data_root, evidence)[sample]
            for mode, result in (("common", shared), ("profile", separate)):
                compare_native(sources, result, mode, 5)
                checked_bins += len(result["rows"]) * len(profiles)

    size = catalog["chromosomes"]["chr1"]
    query = {"sample": catalog["libraries"][0]["sample"], "chrom": "chr1", "start": size - 1, "end": size, "support": "common"}
    assert get("bins", query)["rows"][0]["end0"] == size
    for invalid in ({**query, "end": size + 1}, {**query, "start": 0, "end": 1000001},
                    {**query, "support": "unknown"}, {**query, "chrom": "1"}, {**query, "start": "-1"}):
        get("bins", invalid, status=400)
    get("bins", {**query, "sample": "GSM0"}, status=404)
    get("catalog", {"extra": "parameter"}, status=400)
    get("receipt.json", status=404)
    if through_nginx:
        get("catalog", status=421, host="skin-scsaid.com")
        get("catalog", status=403, method="POST")
        for path in ("/review/wgbs/", "/review/atac/", "/review/mirna/", "/review/chromatin/",
                     "/api/review/atac/catalog", "/api/review/mirna/catalog", "/api/review/chromatin/catalog"):
            get("", prefix=path)
        get("", status=404, prefix="/review/spatial/")
    return {"status": "PASS", "profile_bins_reconciled_to_native": checked_bins,
            "interval_limit": "PASS", "scope": "nginx preview" if through_nginx else "direct loopback"}


def segment(path, chrom, start, end):
    records = {}
    target = chrom.encode("ascii")
    started = False
    with gzip.open(path, "rb") as payload:
        for line in payload:
            c, loc, _, _, m, u = line.split()
            if c != target:
                if started:
                    break
                continue
            started = True
            pos = int(loc) - 1
            if pos >= end:
                break
            if pos >= start:
                records[pos] = int(m), int(u)
    return records


def compare_native(sources, result, mode, depth):
    catalog = [segment(sources[profile]["source"], result["chrom"], result["start0"], result["end0"])
               for profile in result["profiles"]]
    groups = [{p for p, (m, u) in values.items() if m + u >= depth} for values in catalog]
    if mode == "common":
        groups = [set.intersection(*groups)] * len(groups)
    for tile in result["rows"]:
        for i, (values, passing) in enumerate(zip(catalog, groups)):
            selected = [values[p] for p in passing if tile["start0"] <= p < tile["end0"]]
            positions = len(selected)
            meth, unmeth = sum(m for m, _ in selected), sum(u for _, u in selected)
            expected = {"positions": positions, "methylated": meth, "unmethylated": unmeth,
                        "mean_depth": (meth + unmeth) / positions if positions else None,
                        "methylation_fraction": meth / (meth + unmeth) if positions else None}
            assert tile["values"][i] == expected, (result["sample"], mode, tile["start0"], i)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("port", type=int)
    parser.add_argument("--through-nginx", action="store_true")
    parser.add_argument("--evidence", type=Path)
    parser.add_argument("--data-root", type=Path)
    args = parser.parse_args()
    if bool(args.evidence) != bool(args.data_root):
        parser.error("Pass evidence and data-root together")
    print(json.dumps(verify(args.port, args.through_nginx, args.evidence, args.data_root), indent=2))
