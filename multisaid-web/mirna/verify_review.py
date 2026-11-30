#!/usr/bin/env python3
"""Reconcile every candidate mature miRNA profile through the loopback API."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import csv
from http.client import HTTPConnection
import json
from pathlib import Path
import sqlite3
from statistics import median, quantiles
from time import perf_counter
from urllib.parse import urlencode


def source_profiles(source):
    if source.is_dir():
        with (source / "run_raw_counts.tsv").open(newline="") as handle:
            for row in csv.DictReader(handle, delimiter="\t"):
                cluster = row.pop("cluster_id")
                yield cluster, {run: int(count) for run, count in row.items()}
        return
    with closing(sqlite3.connect(f"{source.resolve(strict=True).as_uri()}?mode=ro&immutable=1", uri=True)) as db:
        runs = [run for run, in db.execute("SELECT run FROM library ORDER BY run")]
        for cluster, in db.execute("SELECT id FROM feature ORDER BY id"):
            nonzero = dict(db.execute("SELECT run,count FROM expression WHERE cluster=?", (cluster,)))
            yield cluster, {run: nonzero.get(run, 0) for run in runs}


def verify(port, source, *, through_nginx=False):
    def get(route, params=None, expected=200, method="GET", host="skin-multisaid.com"):
        suffix = "?" + urlencode(params, doseq=True) if params else ""
        client = HTTPConnection("127.0.0.1", port, timeout=8)
        try:
            client.request(method, "/api/review/mirna/" + route + suffix, headers={"Host": host})
            result = client.getresponse()
            body = result.read()
            assert result.status == expected, (route, result.status, expected)
            if expected == 200:
                assert result.getheader("Cache-Control") == "no-store"
                assert result.getheader("X-Content-Type-Options") == "nosniff"
                return json.loads(body)
        finally:
            client.close()

    catalog = get("catalog")
    assert catalog["mode"] == "private_candidate_review"
    assert catalog["study"] == "GSE36236" and catalog["normalization"] == "cpm_of_exact_canonical_reads"
    assert catalog["excluded"] == [{"run": "SRR444040", "reason": "input_reads_lt_100000"}]
    libraries = {library["run"]: library for library in catalog["libraries"]}
    assert len(libraries) == 18 and all(library["public_visualization"] == "HOLD" for library in libraries.values())
    above = [item["run"] for item in libraries.values() if item["mature_yield_review"] == "clears_threshold"]
    assert above == ["SRR444041", "SRR444050", "SRR444051", "SRR444058", "SRR444059"]
    assert sum(item["canonical_reads"] for item in libraries.values()) == 90025

    n = detected = count_sum = cells = 0
    positives = []
    undetected = None
    for cluster, counts in source_profiles(source):
        payload = get("profile", {"cluster": cluster})
        values = {value["run"]: value for value in payload["values"]}
        assert payload["id"] == cluster and list(values) == list(libraries)
        assert payload["aliases"] and len(payload["values"]) == len(libraries)
        assert set(counts) == set(values)
        assert payload["total_count"] == sum(counts.values())
        assert payload["detected_libraries"] == sum(count > 0 for count in counts.values())
        for run, count in counts.items():
            assert values[run]["count"] == count
            assert values[run]["cpm"] == round(1_000_000 * count / libraries[run]["canonical_reads"], 6)
        if payload["total_count"] > 0:
            positives.append(cluster)
            detected += 1
        else:
            undetected = cluster
        count_sum += payload["total_count"]
        cells += len(counts)
        n += 1
    assert (n, detected, count_sum) == (catalog["feature_count"], catalog["detected_features"], 90025)

    example = get("search", {"q": "hsa-miR-211-5p"})["matches"][0]
    profile = get("profile", {"cluster": example["id"]})
    mature, = [item for item in profile["aliases"] if item["name"] == "hsa-miR-211-5p"]
    assert example["id"] == get("search", {"q": mature["accession"]})["matches"][0]["id"]
    assert example["id"] == get("search", {"q": example["id"]})["matches"][0]["id"]
    assert get("search", {"q": "hsa-miR"})["more"]
    assert get("search", {"q": undetected})["matches"][0]["detected_libraries"] == 0
    assert get("search", {"q": "none-9999999"})["matches"] == []
    get("catalog", {"arg": "unknown"}, expected=400)
    get("profile", {"cluster": "h_mirbase_99999"}, expected=404)
    get("search", {"q": ["MIMAT0000268", "hsa-miR-211"]}, expected=400)
    get("search", {"q": "["}, expected=400)
    get("catalog", expected=403 if through_nginx else 405, method="POST")
    if through_nginx:
        get("catalog", expected=421, host="unrelated.invalid")

    def fetch(cluster):
        start = perf_counter()
        assert get("profile", {"cluster": cluster})["id"] == cluster
        return (perf_counter() - start) * 1000

    with ThreadPoolExecutor(max_workers=4) as pool:
        durations = list(pool.map(fetch, positives[:120]))
    return {"libraries": len(libraries), "profiles_reconciled": n, "matrix_cells_reconciled": cells,
            "positive_features": detected, "canonical_reads": count_sum, "example_mature_feature": mature,
            "example_cluster": example["id"], "parallel_clients": 4, "load_requests": len(durations),
            "median_ms": round(median(durations), 2),
            "p95_ms": round(quantiles(durations, n=100, method="inclusive")[94], 2)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("port", type=int)
    parser.add_argument("source", type=Path)
    parser.add_argument("--through-nginx", action="store_true")
    args = parser.parse_args()
    print(json.dumps(verify(args.port, args.source, through_nginx=args.through_nginx), indent=2))
