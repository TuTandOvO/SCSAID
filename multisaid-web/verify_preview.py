#!/usr/bin/env python3
"""Verify mixed reviewer traffic through the current private nginx preview."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from http.client import HTTPConnection
import json
from math import ceil, isfinite
from statistics import median
from time import perf_counter
from urllib.parse import urlencode


HOST = "skin-multisaid.com"
CLIENTS = 6
ROUNDS = 6


def request(port, path, *, host=HOST, method="GET", expected=200):
    connection = HTTPConnection("127.0.0.1", port, timeout=8)
    started = perf_counter()
    try:
        connection.request(method, path, headers={"Host": host})
        response = connection.getresponse()
        body = response.read()
        elapsed = (perf_counter() - started) * 1000
        assert response.status == expected, (method, path, response.status, expected)
        if host == HOST:
            headers = response.headers
            for name, value in (("Cache-Control", "no-store"),
                                ("X-Content-Type-Options", "nosniff"),
                                ("X-Robots-Tag", "noindex, nofollow")):
                assert headers.get_all(name) == [value], (path, name, headers.get_all(name))
            assert "frame-ancestors 'none'" in headers.get("Content-Security-Policy", "")
        if path.startswith("/api/") and expected == 200:
            assert response.headers.get_content_type() == "application/json", path
        return body, elapsed
    finally:
        connection.close()


def api(assay, endpoint, **query):
    path = f"/api/review/{assay}/{endpoint}"
    return path + "?" + urlencode(query) if query else path


def spatial_case(read):
    catalog = read("spatial", "catalog")
    assert catalog["mode"] == "private_candidate_review"
    assert catalog["normalization"] == "log1p_umi_per_10000_panel_umi"
    slide, = [row for row in catalog["slides"] if row["sample"] == "SSC1"]
    assert (slide["study"], slide["geo_sample"], slide["platform"], slide["public_visualization"]) == (
        "GSE312129", "GSM9338171", "Visium", "HOLD")
    assert slide["retained_spots"] == 737
    search = read("spatial", "search", slide=slide["sample"], q="KRT14")
    gene, = [row for row in search["matches"] if row["symbol"] == "KRT14" and row["targeted"]]
    assert search["slide"] == slide["sample"] and gene["detected_spots"] == 364
    return api("spatial", "expression", slide=slide["sample"], gene=gene["id"]), gene, slide


def verify_spatial_expression(expression, gene, slide):
    assert (expression["id"], expression["symbol"], expression["slide"], expression["targeted"]) == (
        gene["id"], gene["symbol"], slide["sample"], True)
    assert expression["value_columns"] == ["spot_index", "umi", "log1p_umi_per_10000_panel_umi"]
    assert expression["total_spots"] == slide["retained_spots"]
    values = expression["values"]
    assert len(values) == expression["detected_spots"] == gene["detected_spots"]
    assert len({index for index, _, _ in values}) == len(values)
    assert all(type(index) is int and 0 <= index < expression["total_spots"]
               and type(count) is int and count > 0 and isfinite(normalized) and normalized > 0
               for index, count, normalized in values)
    assert sum(count for _, count, _ in values) == expression["umi"] == gene["umi"]


def verify(port, *, with_spatial=False):
    def read(assay, endpoint, **query):
        return json.loads(request(port, api(assay, endpoint, **query))[0])

    atac = read("atac", "catalog")
    mirna = read("mirna", "search", q="hsa-miR-211-5p")["matches"][0]
    chromatin = read("chromatin", "catalog")
    wgbs = read("wgbs", "catalog")
    assert atac["assembly"] == "GRCh38" and atac["mode"] == "evidence_only"
    assert wgbs["assembly"] == "GRCm38" and wgbs["public_status"] == "HOLD"
    assert chromatin["summary"]["public_status"] == "HOLD"
    experiment, = [row for row in chromatin["experiments"]
                   if row["study"] == "GSE111009" and row["replicates"] == ["GSM3020118"]]
    assert experiment["matched_input"]["input"] == "GSM3020120"
    locus = experiment["example"]
    cases = {
        "atac": api("atac", "interval", chrom="chr1", start=800000, end=1300000,
                    library="GSM6532931_AA4", compare="GSM9338165"),
        "mirna": api("mirna", "profile", cluster=mirna["id"]),
        "chromatin": api("chromatin", "interval", experiment=experiment["id"], chrom=locus["chrom"],
                         start=locus["start0"], end=locus["end0"], peak_set="matched_input"),
        "wgbs": api("wgbs", "bins", sample="GSM7295284", chrom="chr1",
                    start=3000000, end=4000000, support="common"),
    }
    if with_spatial:
        cases["spatial"], gene, slide = spatial_case(read)
    baseline = {assay: request(port, path)[0] for assay, path in cases.items()}
    data = {assay: json.loads(body) for assay, body in baseline.items()}
    assert data["atac"]["next_offset"] == 80 and len(data["atac"]["rows"]) == 80
    assert len(data["atac"]["libraries"]) == 2
    assert data["mirna"]["id"] == mirna["id"] and len(data["mirna"]["values"]) == 18
    assert (data["chromatin"]["assembly"], data["chromatin"]["input"]) == ("GRCh38", "GSM3020120")
    assert data["chromatin"]["rows"], "The selected locus has no matched-input peaks"
    assert len(data["wgbs"]["rows"]) == 100 and len(data["wgbs"]["profiles"]) == 3
    if with_spatial:
        verify_spatial_expression(data["spatial"], gene, slide)

    for assay in cases:
        request(port, f"/review/{assay}/")
        request(port, api(assay, "catalog"), method="POST", expected=403)
    request(port, "/", host="www.skin-multisaid.com")
    request(port, "/", host="skin-scsaid.com", expected=421)
    request(port, "/release-manifest.json", expected=404)
    if not with_spatial:
        for path in ("/review/spatial/", api("spatial", "catalog")):
            request(port, path, expected=404)

    order = list(cases)

    def session(index):
        offset = index % len(order)
        rotated = order[offset:] + order[:offset]
        sample = []
        for _ in range(ROUNDS):
            for assay in rotated:
                body, duration = request(port, cases[assay])
                assert body == baseline[assay], f"{assay} response changed under concurrent use"
                sample.append((assay, duration))
        return sample

    with ThreadPoolExecutor(max_workers=CLIENTS) as pool:
        samples = [sample for history in pool.map(session, range(CLIENTS)) for sample in history]
    results = {}
    for assay in order:
        times = sorted(duration for key, duration in samples if key == assay)
        results[assay] = {
            "requests": len(times),
            "response_bytes": len(baseline[assay]),
            "response_sha256": sha256(baseline[assay]).hexdigest(),
            "median_ms": round(median(times), 2),
            "p95_ms": round(times[ceil(len(times) * 0.95) - 1], 2),
            "maximum_ms": round(times[-1], 2),
        }
    return {"status": "PASS", "scope": "private nginx loopback preview",
            "clients": CLIENTS, "requests": len(samples), "workflows": results,
            "preview_headers": "PASS", "route_isolation": "PASS"}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=9189)
    parser.add_argument("--with-spatial", action="store_true", help="Verify the deployed private Visium candidate")
    args = parser.parse_args()
    print(json.dumps(verify(args.port, with_spatial=args.with_spatial), indent=2))
