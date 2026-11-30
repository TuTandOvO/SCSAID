#!/usr/bin/env python3
"""Compare the running private review API against independently streamed archive records."""

import argparse
from collections import Counter
import gzip
import json
from pathlib import Path
from time import perf_counter
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from review_api import PREFIX, checksum


def verify_matched_input(get, catalog, bundles):
    expected = {}
    manifest_hashes = {}
    for bundle in bundles:
        manifest_path = bundle / "manifest.json"
        release = json.loads(manifest_path.read_text())
        assert release["release"] == bundle.name and release["publication"] == "HOLD" and release["permitted_public_uses"] == []
        assert release["release"] not in manifest_hashes
        manifest_hashes[release["release"]] = checksum(manifest_path)
        for library in release["libraries"]:
            assert library["id"] not in expected
            expected[library["id"]] = (bundle, release, library)
    offered = {row["replicates"][0]: row for row in catalog["experiments"] if "matched_input" in row}
    assert offered.keys() == expected.keys()
    indexed_probes = 0
    paginated_releases = set()
    for gsm, exp in offered.items():
        bundle, release, lib = expected[gsm]
        assert (exp["study"], exp["target"], exp["assembly"], exp["replicates"]) == (
            release["study"], lib["mark"], lib["assembly"], [gsm])
        assert exp["matched_input"] == {"input": lib["input"], "peaks": lib["validation"]["peaks"],
                                       "treatment": release["treatment"], "release": release["release"]}
        path = bundle / "peaks" / gsm / f"{gsm}.narrowPeak.gz"
        with gzip.open(path, "rt", encoding="utf-8") as handle:
            first = next(handle).rstrip("\n").split("\t")
            chrom, start = first[0], int(first[1])
            window_end = min(catalog["chromosomes"][exp["assembly"]][chrom], start + catalog["max_window"])
            window_names = [first[3]]
            for line in handle:
                fields = line.rstrip("\n").split("\t")
                if fields[0] != chrom or int(fields[1]) >= window_end or len(window_names) == 161:
                    break
                window_names.append(fields[3])
        query = {"experiment": exp["id"], "chrom": chrom, "start": start, "end": start + 1}
        original = get("interval", query=query)
        assert get("interval", query={**query, "peak_set": "archive"}) == original
        matched = get("interval", query={**query, "peak_set": "matched_input"})
        signal, pvalue, qvalue = (None if float(x) == -1 else float(x) for x in first[6:9])
        summit = int(first[9])
        assert matched["rows"][0] == {"name": first[3], "start0": start, "end0": int(first[2]),
                                      "caller_score": int(first[4]), "signal_value": signal,
                                      "minus_log10_p": pvalue, "minus_log10_q": qvalue,
                                      "summit0": None if summit == -1 else start + summit}
        assert (matched["peak_set"], matched["input"], matched["release"]) == (
            "matched_input", lib["input"], release["release"])
        if start > 0:
            adjacent = get("interval", query={**query, "peak_set": "matched_input", "start": start - 1, "end": start})
            assert adjacent["rows"] == []
        if len(window_names) > 80:
            tile = {**query, "peak_set": "matched_input", "end": window_end}
            page, following = get("interval", query=tile), get("interval", query={**tile, "offset": 80})
            assert page["next_offset"] == 80 and following["offset"] == 80
            assert [row["name"] for row in page["rows"] + following["rows"]] == window_names[:160]
            paginated_releases.add(release["release"])
        indexed_probes += 1
    assert paginated_releases == manifest_hashes.keys()
    other = next(row for row in catalog["experiments"] if "matched_input" not in row)
    get("interval", query={**query, "experiment": other["id"], "peak_set": "matched_input"}, status=404)
    get("interval", query={**query, "peak_set": "unrecognized"}, status=400)
    return {"matched_input_libraries_verified": indexed_probes,
            "matched_input_peak_rows": sum(lib["validation"]["peaks"] for _, _, lib in expected.values()),
            "matched_input_manifests": manifest_hashes, "matched_input_pagination": "PASS"}


def requester(port):
    origin = f"http://127.0.0.1:{port}"

    def get(route, *, path=PREFIX, query=None, host="skin-multisaid.com", method="GET", status=200):
        url = f"{origin}{path}{route}" + ("?" + urlencode(query) if query else "")
        request = Request(url, headers={"Host": host}, method=method)
        try:
            response = urlopen(request, timeout=8)
        except HTTPError as error:
            response = error
        with response:
            assert response.status == status, (url, response.status, status)
            if status == 200 and response.headers.get_content_type() == "application/json":
                return json.load(response)
    return get


def verify_control_comparisons(get, catalog, bundles):
    experiments = {row["id"]: row for row in catalog["experiments"]}
    expected = {}
    for bundle in bundles:
        manifest = json.loads((bundle / "manifest.json").read_text())
        assert manifest["publication"] == "HOLD" and manifest["permitted_public_uses"] == []
        for comparison in manifest["comparisons"]:
            key = (comparison["experiment"], comparison["sample"])
            assert key not in expected
            expected[key] = (bundle, comparison)
    offered = {(row["id"], value["sample"]): value for row in experiments.values()
               for value in row.get("control_comparisons", [])}
    assert expected.keys() == offered.keys()
    verified = Counter()
    peak_rows = 0
    for (experiment, sample), (bundle, comparison) in expected.items():
        entry = offered[experiment, sample]
        assert (entry["control"], entry["control_kind"], entry["control_note"], entry["release"]) == (
            comparison["control"], comparison["control_kind"], comparison["control_note"], bundle.name)
        assert entry["duplicate_policy_jaccard"] == comparison["duplicate_policy_overlap"]["jaccard"]
        assert entry["control_jaccard"] == {policy: measurements["jaccard"]
                                             for policy, measurements in comparison["control_overlap"].items()}
        assert [profile["id"] for profile in entry["profiles"]] == [f"{sample}_{p['id']}" for p in comparison["profiles"]]
        for profile, advertised in zip(comparison["profiles"], entry["profiles"]):
            peak_type = profile["peak_type"]
            assert all(profile[key] == advertised[key] for key in ("policy", "arm", "peaks", "covered_bp", "peak_type"))
            peak_file, = [bundle / f["path"] for f in profile["files"] if f["path"].endswith(".gz")]
            with gzip.open(peak_file, "rt", encoding="utf-8") as file:
                fields = next(file).rstrip("\n").split("\t")
            chrom, left, right, name, score = fields[:5]
            start, end = int(left), int(right)
            query = {"experiment": experiment, "peak_set": advertised["id"], "chrom": chrom,
                     "start": start, "end": start + 1}
            data = get("interval", query=query)
            assert (data["sample"], data["control"], data["arm"], data["policy"], data["release"], data["peak_type"]) == (
                sample, comparison["control"], profile["arm"], profile["policy"], bundle.name, peak_type)
            signal, pvalue, qvalue = (None if float(value) == -1 else float(value) for value in fields[6:9])
            summit = int(fields[9]) if peak_type == "narrowPeak" else -1
            assert data["rows"][0] == {"name": name, "start0": start, "end0": end, "caller_score": int(score),
                                       "signal_value": signal, "minus_log10_p": pvalue, "minus_log10_q": qvalue,
                                       "summit0": start + summit if summit != -1 else None}
            if start > 0:
                assert get("interval", query={**query, "start": start - 1, "end": start})["rows"] == []
            verified[peak_type] += 1
            peak_rows += profile["peaks"]
    unrelated = next(row for row in experiments.values() if "control_comparisons" not in row)
    get("interval", query={**query, "experiment": unrelated["id"]}, status=404)
    return {"mouse_control_libraries_verified": len(expected), "mouse_control_profiles_verified": sum(verified.values()),
            "mouse_control_profiles_by_peak_type": verified, "mouse_control_peak_rows": peak_rows,
            "mouse_control_manifests": {bundle.name: checksum(bundle / "manifest.json") for bundle in bundles}}


def verify(port, archive, matched_input=None, control_comparison=None, direct=False):
    get = requester(port)
    catalog = get("catalog")
    counts = Counter(e["assay"] for e in catalog["experiments"])
    assert catalog["mode"] == "archive_evidence_only" and catalog["summary"] == {
        "experiments": 324, "libraries": 349, "peak_rows": 28_532_950,
        "public_status": "HOLD", "by_assay": {"CHIP": 230, "CUTRUN": 67, "CUTTAG": 27}}
    assert counts == catalog["summary"]["by_assay"]
    timings = []
    peak_types = Counter()
    for exp in catalog["experiments"]:
        assert exp["control_policy"].startswith("control-free")
        name, peak_type = exp["id"], exp["peak_type"]
        path = archive / "data/peaks/final" / f"{name}.{peak_type}.gz"
        with gzip.open(path, "rt", encoding="utf-8") as handle:
            fields = next(handle).rstrip("\n").split("\t")
        chrom, start, end, peak, score = fields[:5]
        start, end = int(start), int(end)
        query = {"experiment": name, "chrom": chrom, "start": start, "end": start + 1}
        before = perf_counter()
        data = get("interval", query=query)
        timings.append(perf_counter() - before)
        raw = [float(value) for value in fields[6:9]]
        signal, pval, qval = [None if value == -1 else value for value in raw]
        summit = int(fields[9]) if len(fields) == 10 else -1
        assert (data["assembly"], data["peak_type"], data["chrom"], data["start0"], data["end0"]) == (
            exp["assembly"], peak_type, chrom, start, start + 1)
        assert data["rows"][0] == {"name": peak, "start0": start, "end0": end, "caller_score": int(score),
                                   "signal_value": signal, "minus_log10_p": pval, "minus_log10_q": qval,
                                   "summit0": None if summit == -1 else start + summit}, name
        if start > 0:
            adjacent = get("interval", query={**query, "start": start - 1, "end": start})
            assert not adjacent["rows"], name
        peak_types[peak_type] += 1

    first = next(exp for exp in catalog["experiments"] if exp["study"] == "GSE111009" and exp["target"] == "H3K4me2")
    example = first["example"]
    region = {"experiment": first["id"], "chrom": example["chrom"], "start": example["start0"],
              "end": example["start0"] + catalog["max_window"]}
    page = get("interval", query=region)
    assert len(page["rows"]) == 80 and page["next_offset"] == 80
    next_page = get("interval", query={**region, "offset": 80})
    assert next_page["offset"] == 80 and next_page["rows"] and not {r["name"] for r in page["rows"]} & {
        r["name"] for r in next_page["rows"]}
    for query in ({**region, "end": region["end"] + 1}, {**region, "chrom": "chrNotInAssembly"},
                  {**region, "offset": 1}, {**region, "offset": [0]}, {**region, "start": -1}):
        get("interval", query=query, status=400)
    get("interval", query={**region, "experiment": "missing"}, status=404)
    get("receipt.json", status=404)
    if direct:
        get("catalog", method="POST", status=405)
    else:
        get("catalog", host="skin-scsaid.com", status=421)
        get("catalog", method="POST", status=403)
        for path in ("/review/chromatin/", "/review/atac/", "/review/mirna/",
                     "/api/review/atac/catalog", "/api/review/mirna/catalog"):
            get("", path=path)
        get("", path="/review/spatial/", status=404)
    report = {"native_experiments_verified": sum(peak_types.values()), "by_peak_type": peak_types,
              "by_assay": counts, "single_base_query_p95_ms": round(1000 * sorted(timings)[int(.95 * len(timings))], 2),
              "coordinates": "zero-based, half-open", "pagination": "PASS",
              "scope_and_regression": "direct API" if direct else "nginx preview"}
    if matched_input:
        report.update(verify_matched_input(get, catalog, matched_input))
    if control_comparison:
        report.update(verify_control_comparisons(get, catalog, control_comparison))
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("port", type=int)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--matched-input", type=Path, action="append")
    parser.add_argument("--control-comparison", type=Path, action="append")
    parser.add_argument("--direct", action="store_true")
    args = parser.parse_args()
    print(json.dumps(verify(args.port, args.archive, args.matched_input, args.control_comparison, args.direct), indent=2))
