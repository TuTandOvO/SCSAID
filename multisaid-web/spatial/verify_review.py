#!/usr/bin/env python3
"""Verify the private Visium workflow against its candidate receipt through HTTP."""

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
from http.client import HTTPConnection
import json
import math
from pathlib import Path
from statistics import median, quantiles
from time import perf_counter
from urllib.parse import urlencode, urlsplit


PREFIX = "/api/review/spatial/"


class Client:
    def __init__(self, origin):
        target = urlsplit(origin)
        if target.scheme != "http" or target.hostname != "127.0.0.1" or target.path:
            raise ValueError("Supply the loopback preview origin without a path")
        self.port = target.port

    def read(self, endpoint, params=None, *, status=200, method="GET", host="skin-multisaid.com"):
        query = "?" + urlencode(params, doseq=True) if params else ""
        connection = HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            connection.request(method, PREFIX + endpoint + query, headers={"Host": host})
            response = connection.getresponse()
            assert response.status == status, (response.status, status, endpoint, params)
            payload = response.read()
            if status != 200:
                return None
            assert response.getheader("X-Content-Type-Options") == "nosniff"
            assert response.getheader("Cache-Control") == "no-store"
            if endpoint == "histology":
                assert response.getheader("Content-Type") == "image/png"
                return payload
            return json.loads(payload)
        finally:
            connection.close()


def verify(client, receipt, *, through_nginx=True):
    catalog = client.read("catalog")
    assert catalog["mode"] == "private_candidate_review"
    assert catalog["normalization"] == "log1p_umi_per_10000_panel_umi"
    assert catalog["catalog"] == receipt["catalog"]
    assert catalog["harmonized_release"] == receipt["harmonized_release"]
    samples = [item["sample"] for item in receipt["slides"]]
    assert [slide["sample"] for slide in catalog["slides"]] == samples
    checks = 0
    genes = []
    for record in receipt["slides"]:
        sample = record["sample"]
        section = client.read("slide", {"slide": sample})
        slide, spots = section["slide"], section["spots"]
        assert slide["geo_sample"] == record["geo_sample"]
        assert slide["targeted_genes"] == record["deposited_protocol"]["deposited_target_features"]
        assert slide["public_visualization"] == record["public_visualization"] == "HOLD"
        assert len(spots) == slide["retained_spots"] == record["retained_spots"]
        assert len({spot["barcode"] for spot in spots}) == len(spots)
        assert sum(spot["total_umi"] for spot in spots) == record["retained_total_umi"]
        assert sum(spot["panel_umi"] for spot in spots) == record["retained_panel_umi"]
        assert all(0 <= spot["x"] < slide["image_width"] and 0 <= spot["y"] < slide["image_height"]
                   and 0.5 <= spot["stain_fraction"] <= 1 and 0 < spot["panel_umi"] <= spot["total_umi"] for spot in spots)
        image = client.read("histology", {"slide": sample})
        assert image.startswith(b"\x89PNG\r\n\x1a\n")
        assert hashlib.sha256(image).hexdigest() == record["geometry"]["png_sha256"]
        if record["example_detected_off_panel_id"]:
            off_panel = client.read("expression", {"slide": sample, "gene": record["example_detected_off_panel_id"]})
            assert off_panel["targeted"] is False and off_panel["values"] == []
            assert off_panel["detected_spots"] is None and off_panel["umi"] is None
        if record["example_undetected_panel_id"]:
            undetected = client.read("expression", {"slide": sample, "gene": record["example_undetected_panel_id"]})
            assert undetected["targeted"] is True and undetected["values"] == []
            assert undetected["detected_spots"] == undetected["umi"] == 0
        for symbol, expected in record["marker_diagnostics"].items():
            found = client.read("search", {"slide": sample, "q": symbol})["matches"][0]
            assert (found["symbol"], found["id"]) == (symbol, expected["gene_id"])
            params = {"slide": sample, "gene": found["id"]}
            expression = client.read("expression", params)
            assert expression["value_columns"] == ["spot_index", "umi", "log1p_umi_per_10000_panel_umi"]
            assert found["targeted"] is True and expression["targeted"] is True
            assert (found["detected_spots"] == expression["detected_spots"] == len(expression["values"])
                    == expected["retained_detected"])
            assert found["umi"] == expression["umi"] == expected["retained_umi"]
            assert expression["total_spots"] == len(spots)
            assert sum(count for _, count, _ in expression["values"]) == expected["retained_umi"]
            indices = [i for i, _, _ in expression["values"]]
            assert indices == sorted(set(indices))
            for i, raw, value in expression["values"]:
                assert 0 <= i < len(spots) and 0 < raw <= spots[i]["panel_umi"]
                assert value == round(math.log1p(10_000 * raw / spots[i]["panel_umi"]), 6)
            genes.append(params)
            checks += 1

    if through_nginx:
        client.read("catalog", host="unrelated.invalid", status=421)
    client.read("catalog", status=403 if through_nginx else 405, method="POST")
    client.read("slide", {"slide": "unknown"}, status=404)
    client.read("slide", {"slide": [samples[0], samples[0]]}, status=400)
    client.read("catalog", {"other": "unexpected"}, status=400)
    client.read("search", {"slide": samples[0], "q": "["}, status=400)
    client.read("expression", {"slide": samples[0], "gene": "ENSG99999999999"}, status=404)
    assert client.read("search", {"slide": samples[0], "q": "ENSG99999999999"})["matches"] == []
    search = client.read("search", {"slide": samples[0], "q": "ENSG"})
    assert search["more"] and len(search["matches"]) == 20
    zero = client.read("expression", {"slide": samples[0], "gene": "ENSG00000243485"})
    assert zero["symbol"] == "MIR1302-2HG" and zero["targeted"] is False and zero["values"] == [] and zero["umi"] is None

    def roundtrip(params):
        started = perf_counter()
        result = client.read("expression", params)
        assert result["slide"] == params["slide"] and result["id"] == params["gene"]
        return (perf_counter() - started) * 1000

    with ThreadPoolExecutor(max_workers=4) as pool:
        durations = list(pool.map(roundtrip, genes * 2))
    return {"slides": len(samples), "marker_vectors": checks, "expression_load_requests": len(durations),
            "concurrent_workers": 4, "median_expression_ms": round(median(durations), 2),
            "p95_expression_ms": round(quantiles(sorted(durations), n=100, method="inclusive")[94], 2)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("origin")
    parser.add_argument("receipt", type=Path)
    parser.add_argument("--direct", action="store_true", help="Test the backend directly without nginx")
    args = parser.parse_args()
    print(json.dumps(verify(Client(args.origin), json.loads(args.receipt.read_text()),
                            through_nginx=not args.direct), indent=2))
