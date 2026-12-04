"""Verify release scopes through actual HTTP responses. All checks are read-only."""

import argparse
import json
import math
import urllib.error
import urllib.request
from statistics import fmean
from urllib.parse import urlencode


def get(port, route, params, code=200, forwarded=True, extra_headers=None):
    query = urlencode(params)
    req = urllib.request.Request(
        f"http://127.0.0.1:{port}/api/downstream/{route}?{query}",
        headers={**({"X-MultiSAID-Public": "1"} if forwarded else {}), **(extra_headers or {})},
    )
    try:
        response = urllib.request.urlopen(req, timeout=32)
    except urllib.error.HTTPError as e:
        response = e
    with response:
        raw = response.read()
        if response.status != code:
            raise AssertionError((port, route, params, response.status, raw[:200]))
        if code != 200:
            return
        return json.loads(raw) if response.headers.get_content_type() == "application/json" else raw


def verify(port, detailed, tsv_enabled=False):
    p = {"module": "ATAC"}
    get(port, "catalog", p, 403, False)
    get(port, "catalog", p, 403, True, {"Sec-Fetch-Site": "cross-site"})
    get(port, "catalog", {"module": "Histone"}, 404)
    get(port, "overlap", p, 404)
    get(port, "differential", {**p, "contrast": "invalid"}, 404)
    get(port, "enrichment", {**p, "result": "not-public"}, 404)
    cat = get(port, "catalog", p)
    assert cat["exposure"] == ("detailed" if detailed else "aggregate")
    assert (
        cat["capabilities"]["group_summaries"],
        cat["capabilities"]["tsv"],
        cat["capabilities"]["donor_details"],
    ) == (not detailed, tsv_enabled, detailed)
    assert [len(cat[k]) for k in ("profiles", "cell_libraries", "contrasts", "enrichment")] == [
        66,
        66,
        22,
        454,
    ]
    if detailed and not tsv_enabled:
        assert cat["status"] == "Public results · scientific review HOLD"
        assert all(r["public_access"] == "public" for rows in (
            cat["contrasts"], cat["enrichment"], cat["profiles"], cat["cell_libraries"]
        ) for r in rows)
        assert all(r["release_status"] == "public" and r["archive_release_status"] == "internal / HOLD"
                   for r in cat["contrasts"])
        assert cat["paired_links"]["status"] == "exploratory"
        assert cat["paired_links"]["scientific_status"] == "HOLD"
    opt = {**p, "contrast": "GSE312129_whole_main"}
    table = get(port, "differential", {**opt, "limit": 2})
    assert len(table["rows"]) == 2 and table["total"] > 2
    dm = get(port, "differential", {**opt, "view": "design"})
    hm = get(port, "differential", {**opt, "view": "heatmap"})
    if detailed:
        assert len(dm["samples"]) == 14 and len(hm["samples"]) == 14
    else:
        assert "samples" not in dm and sorted(r["n"] for r in dm["groups"]) == [4, 10]
        assert len(hm["samples"]) == 2 and all(len(row) == 2 for row in hm["values"])
    paired = get(port, "paired-links", {**p, "gene": "COL1A2", "limit": 1})
    assert "donor_values" not in paired and paired["rows"]
    detail = get(
        port, "paired-links", {**p, "gene": "COL1A2", "region": paired["rows"][0]["region"]}
    )
    if detailed:
        assert len(detail["donor_values"]) == 14
    else:
        assert "donor_values" not in detail and detail["total"] == 1
    tsv = get(
        port, "paired-links", {**p, "gene": "COL1A2", "format": "tsv"}, 200 if tsv_enabled else 404
    )
    if tsv_enabled:
        assert tsv.startswith(b"gene\tregion\t")
    assert all("/" not in sha for sha in paired["metadata"]["source_sha256"])
    assert (
        len(
            get(port, "profile", {**p, "library": "GSM9338143", "grid": "heat", "genes": "COL1A2"})[
                "series"
            ]
        )
        == 1
    )
    assert len(get(port, "profile", {**p, "library": "GSM9338143", "grid": "heat"})["series"]) > 0
    assert (
        len(get(port, "activity", {**p, "library": "GSM9338143", "gene": "COL1A2"})["clusters"]) > 0
    )
    marker = get(port, "markers", {**p, "library": "GSE254758", "cluster": "0", "limit": 1})
    assert marker["rows"]
    heat = get(
        port,
        "marker_view",
        {**p, "library": "GSE254758", "cluster": "0", "view": "heatmap", "limit": 1},
    )
    assert heat["values"]
    peak = get(
        port,
        "marker_view",
        {**p, "library": "GSE254758", "view": "feature", "peak_row": marker["rows"][0]["peak_row"]},
    )
    assert peak["points"]
    enrich = get(port, "enrichment", {**p, "result": "enr-e4c25222764f4e72718d7e48", "limit": 2})
    assert len(enrich["rows"]) == 2
    print(
        "OK",
        port,
        "detail" if detailed else "summary",
        len(hm["samples"]),
        "heatmap columns",
        len(peak["points"]),
        "native UMAP points",
        len(heat["values"]),
        "cluster marker heatmap rows",
        flush=True,
    )
    return dm, hm


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("aggregate", type=int)
    p.add_argument(
        "detailed",
        type=int,
        nargs="?",
        help="Optional second port for comparison to the private donor-level preview",
    )
    p.add_argument(
        "--donor-details",
        action="store_true",
        help="Verify the donor-level public or private service",
    )
    p.add_argument("--tsv", action="store_true", help="Expect direct API TSV (private preview only)")
    args = p.parse_args()
    agg, ah = verify(args.aggregate, args.donor_details, args.tsv)
    if args.detailed is None:
        raise SystemExit(0)
    det, dh = verify(args.detailed, True, True)
    groups = {d["sample"]: d["group"] for d in det["samples"]}
    for c, col in enumerate(ah["samples"]):
        group = col.split(" (n=")[0]
        indices = [i for i, s in enumerate(dh["samples"]) if groups[s] == group]
        for a, raw in zip(ah["values"], dh["values"], strict=True):
            assert math.isclose(a[c], fmean(raw[j] for j in indices))
    print(
        "Every published GSE312129 group-mean heatmap cell matches the archived donor-level heatmap."
    )
