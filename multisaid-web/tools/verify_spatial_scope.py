"""Read-only API verification of the full ST collection. JSONL receipts to stdout.
From a release directory: python3 -B - --socket /run/...sock < verify406.py
From local workdir: python3 -B verify406.py --base stage --url https://skin-multisaid.com --audit ../st-briefing/audit406
Optional --native with --audit re-fetches all 406 maps and 398 expression probes.
"""
import argparse
import concurrent.futures
import gzip
import hashlib
import http.client
import json
import math
from pathlib import Path
import re
import socket
import subprocess
import sys
import time
import urllib.request
from urllib.parse import urlencode

FEATURES = set("QC|Normalization|Spatial Expression|DEG|SVG|GO Enrichment|Spatially Variable Pathways|Spatial Domains|Cluster Markers|Cell-type Mapping|Deconvolution|Niche Discovery|Neighborhood Enrichment|Spatial CCI|Spatial Gradients|Region Explorer|Region Comparison|Cross-study Comparison".split("|"))
API = "/api/review/spatial/analysis?"
BASE = "st_scientific_review_20261202_01"
DEG = "st_de_20261215_01"
LIMIT = 128 * 1024 ** 2


def check(ok, *failure):
    if not ok:
        raise ValueError(" ".join(map(str, failure)))


def sha(b):
    return hashlib.sha256(b).hexdigest()


def packed(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()


def load_file(path):
    with gzip.open(path, "rb") as f:
        return json.load(f)


def lines(path, ids):
    with path.open() as f:
        rows = [json.loads(line) for line in f]
    data = {r["id"]: r for r in rows}
    check(len(rows) == 406 and set(data) == ids, path, "audit ID mismatch")
    return data


def raw(opt, path):
    if opt.socket:
        with socket.socket(socket.AF_UNIX) as s:
            s.settimeout(100)
            s.connect(opt.socket)
            s.sendall(("GET " + path + " HTTP/1.0\r\nHost: localhost\r\nAccept: application/json\r\n\r\n").encode("ascii"))
            with http.client.HTTPResponse(s) as r:
                r.begin()
                check(r.status == 200, "HTTP", r.status)
                check(r.getheader("Content-Type", "").startswith("application/json"), "Bad MIME")
                return r.read(LIMIT + 1)
    url = opt.url.rstrip("/") + path
    if opt.curl:
        return subprocess.check_output(["curl", "-q", "--compressed", "-fsS", "--max-time", "95", url])
    req = urllib.request.Request(url, headers={"Accept-Encoding": "gzip", "User-Agent": "multiSAID-ST-audit/1"})
    with urllib.request.urlopen(req, timeout=95) as r:
        check(r.status == 200 and r.url == url and r.headers.get_content_type() == "application/json", "unexpected response", r.status)
        payload = r.read(LIMIT + 1)
        return gzip.decompress(payload) if r.headers.get("Content-Encoding") == "gzip" else payload


def read(opt, dataset, view, **args):
    path = API + urlencode(dict(view=view, dataset=dataset, **args))
    for i in range(3):
        try:
            buf = raw(opt, path)
            check(0 < len(buf) <= LIMIT, "invalid length")
            data = json.loads(buf)
            break
        except Exception as e:
            if i == 2:
                raise ValueError(view + " " + str(e)) from e
            time.sleep(1.5 * (i + 1))
    check(data["dataset"] == dataset and data["version"] == BASE, view, "dataset/version")
    check(data["access"] == data["public_admission"] == "public", view, "admission")
    return data


def separate(s):
    return s["svg"] is not None and (s["svg"] != s["svgOverlap"] or s["expression"] != s["svgOverlap"])


def finite(values):
    return all(type(x) in (float, int) and math.isfinite(x) for x in values)


def geometry(data, n):
    check(len(data["ids"]) == len(set(data["ids"])) == len(data["x"]) == len(data["y"]) == n, "map alignment", n)
    check(finite(data["x"]) and finite(data["y"]), "non-finite map coordinates")


def expected_composition(record, sample):
    """Restrict expected changes to composition fields. Preserve the earlier QC and expression audit."""
    c = sample["info"]
    n, resolved = c["rows"], c["resolved"]
    check(0 <= resolved <= c["supported"] <= n, "invalid composition support")
    counts = dict(record["counts"])
    counts.update(cell=n, cellSource=c.get("source_rows", n), cellEligible=n,
                  named=resolved, lowConfidence=None, lowNamed=None, unresolved=n-resolved,
                  unknown=0, nb=c["eligible"], nbEdges=c["edges"], nbEndpoints=c["endpoints"],
                  niche=c["niche_count"], nicheMap=c["niche_count"])
    if c["kind"] == "cell":
        counts.update(cci=c["supported"], cciEdges=c["edges"], cciEndpoints=c["endpoints"])
    else:
        native_scale = c["scale"] == "native_visium"
        counts.update(abundance=c["supported"], abundanceSource=c["source_rows"], abundanceStatus=c["method"],
                      abundanceNative=c["supported"] if native_scale else None,
                      cellUnit="native" if native_scale else c["scale"], abundanceUnit=c["scale"])
    notes = dict(record["notes"])
    current = coverage(c)
    for feature, applicable in status(c).items():
        if applicable:
            notes[feature] = current[feature]
        else:
            notes.pop(feature, None)
    return counts, notes


def composition_map(opt, dataset, data, sample):
    """Compare every displayed value by identifier, including missing assignments."""
    key = sha(dataset.encode())[:20]
    raw_table = (opt.base / "composition" / (key + ".json.gz")).read_bytes()
    check(sha(raw_table) == sample["digest"], "composition table checksum")
    doc = json.loads(gzip.decompress(raw_table))
    check(doc["dataset"] == dataset and doc["revision"] == data["composition_revision"] == sample["info"]["revision"],
          "composition axis revision")
    tables = doc["tables"]
    rows = tables["mapping"][1:]
    pooled = sample["info"]["scale"] in {"connected_visium_pool", "grid32um"}
    wanted = {"cell":{r[0]:r[4] for r in rows}, "niche":{r[0]:r[2] for r in tables.get("niche", [])[1:]}}
    if sample["info"]["kind"] == "cell":
        wanted["fine"] = {r[0]:r[7] for r in rows}
    check(("fine" in data["layers"]) == ("fine" in wanted), "subtype layer")
    for name, values in wanted.items():
        layer = data["layers"].get(name)
        if not values:
            check(not layer, "unexpected empty assignment layer")
            continue
        axis = layer.get("axis")
        check(bool(axis) == pooled, name, "incompatible composition unit")
        if axis:
            geometry(axis, len(rows))
            check(list(zip(axis["ids"], axis["x"], axis["y"])) == [(r[0],float(r[1]),float(r[2])) for r in rows],
                  name, "pooled coordinates")
        ids = (axis or data)["ids"]
        codes, labels = layer["codes"], layer["labels"]
        check(len(ids) == len(codes) and set(ids) == wanted["cell"].keys(), name, "axis")
        check(all((j == -1 and i not in values) or (0 <= j < len(labels) and labels[j] == values.get(i))
                  for i,j in zip(ids,codes)), name, "assignment mismatch")


def native(opt, dataset, s, result):
    data = read(opt, dataset, "overview-map")
    ids = data["ids"]
    expected = opt.axis[dataset]
    probe = opt.probe[dataset]
    seq = sha("\n".join(map(str, ids)).encode())
    check(len(ids) == s["map"] == len(set(ids)) and seq == expected["seq"], "ordered map barcodes", seq)
    result["map_sequence_sha256"] = seq
    if s["expression"] is None:
        check(data["kind"] == "areas" and len(ids) == probe["geo"], "area IDs")
        return ids
    check(data["kind"] == "points" and data["axis_key"] == opt.site[dataset]["axis"], "native axis key")
    geometry(data, s["map"])
    sample = opt.composition.get(dataset)
    if sample:
        composition_map(opt, dataset, data, sample)
    for label, total in (("domain", s["domain"]), ("cell", s["cell"]), ("niche", s["nicheMap"])):
        layer = data["layers"].get(label)
        if sample and label != "domain":
            continue
        if total is None:
            check(not layer, "unexpected", label)
            continue
        custom = layer.get("axis")
        check(bool(custom) == bool(s["grid"] and label != "domain"), "wrong resolution", label)
        if custom:
            geometry(custom, probe[label][0])
            check(sha("\n".join(sorted(map(str, custom["ids"]))).encode()) == probe[label][2], label, "grid IDs")
        check(len(layer["codes"]) == len((custom or data)["ids"]), "misaligned codes", label)
        names = layer["labels"]
        shown = sum(isinstance(i, int) and 0 <= i < len(names) and bool(names[i]) for i in layer["codes"])
        check(shown == total, "label count", label, shown, total)
    gene = read(opt, dataset, "overview-gene", target=probe["gene"])
    vals = gene["values"]
    measured = [v for v in vals if v is not None]
    check(gene["axis_key"] == data["axis_key"] and len(vals) == s["map"], "expression axis")
    check(len(measured) == s["expression"] and finite(measured), "expression denominator")
    retained = sorted(str(k) for k, v in zip(ids, vals) if v is not None)
    check(sha("\n".join(retained).encode()) == expected["eid"], "expression barcode set")
    result["probe"] = probe["gene"]
    return ids


def verify(opt, dataset, record):
    result = dict(dataset=dataset)
    try:
        s, notes = record["counts"], record["notes"]
        meta = read(opt, dataset, "review-index")
        check(meta["comparison_revision"] == DEG and meta["scope_revision"] == opt.rev, "revision mismatch")
        sample = opt.composition.get(dataset)
        if sample:
            check(meta.get("composition") == sample["info"] and meta["composition_revision"] == opt.composition_revision,
                  "composition release mismatch")
            s, notes = expected_composition(record, sample)
            result["composition"] = sample["info"]["matrix_sha256"]
        check(meta["scope_counts"] == s, "wrong scope_counts", sorted(k for k in s if s[k] != meta["scope_counts"].get(k)))
        check(len(meta["features"]) == 18 and {f["feature"] for f in meta["features"]} == FEATURES, "feature list")
        for f in meta["features"]:
            name = f["feature"]
            check(f["has_usable_result"] in {"0", "1"}, "bad usability flag", name)
            if name == "DEG":
                continue
            check((name in notes) == (f["has_usable_result"] == "1"), "unexpected scope applicability", name)
            den = f.get("analysis_denominator", "")
            if f["has_usable_result"] == "1":
                check(den == notes.get(name) and den, "wrong denominator", name, den, notes.get(name))
            else:
                check(not den, "unavailable with a denominator", name, den)
        titles = [o["title"] for o in meta["options"] if o["feature"] == "DEG" and not re.search(" · (design|enrichment)", o["title"], re.I)]
        deg_available = next(f["has_usable_result"] for f in meta["features"] if f["feature"] == "DEG")
        check((deg_available == "1") == bool(titles), "DEG result flag and comparison availability disagree")
        for o in meta["options"]:
            if o["feature"] == "DEG" and o["title"] in titles:
                expected = opt.models[o["title"]]
                check(all(o.get(k) == v for k, v in expected.items()), "comparison design mismatch", o["title"])
        result["deg_models"] = len(titles)
        result.update(map=s["map"], expression=s["expression"], domain=s["domain"], cell=s["cell"], grid=s["grid"],
                      svg=s["svg"], overlap=s["svgOverlap"], n_features=18, feature_sha256=sha(packed(meta["features"])))
        if opt.audit:
            a, p = opt.axis[dataset], opt.probe[dataset]
            check(s["map"] == a["reg"] == a["uniq"] and s["expression"] == a.get("expr") == p.get("nonnull"), "independent axis audit")
            if s["expression"] is not None:
                check(s["domain"] == a["dom"] and record["counts"]["cell"] == opt.site[dataset]["cell"][0], "independent layer audit")
            prior = [t for t in opt.site[dataset]["deg"] if not re.search(" · (design|enrichment)", t, re.I)]
            check(sorted(titles) == sorted(prior), "DEG membership", titles, prior)
        ids = native(opt, dataset, s, result) if opt.native else None
        if separate(s):
            fn = opt.base / "svg" / (sha(dataset.encode())[:20] + ".json.gz")
            archive = load_file(fn)
            check(archive["dataset"] == dataset, "SVG archive ID")
            key = sha(packed(archive["ids"]))
            mapped = read(opt, dataset, "svg-map")
            geometry(mapped, s["svg"])
            check(all(mapped[k] == archive[k] for k in ("ids", "x", "y")), "SVG ID order/coordinates differ")
            check(mapped["axis_key"] == key and key and mapped["scope_revision"] == opt.rev, "SVG axis key/version")
            if ids is not None:
                check(len(set(ids).intersection(mapped["ids"])) == s["svgOverlap"], "SVG barcode intersection")
            target = next(iter(archive["values"]))
            gene = read(opt, dataset, "svg-gene", target=target)
            check(gene["axis_key"] == key and gene["scope_revision"] == opt.rev, "SVG gene axis/version")
            check(gene["target"] == target and gene["values"] == archive["values"][target] and
                  len(gene["values"]) == s["svg"] and finite(gene["values"]), "SVG values", target)
            result.update(svg_axis=key, svg_probe=target, svg_value_sha256=sha(packed(gene["values"])))
        result["ok"] = True
    except Exception as e:
        result.update(ok=False, error=type(e).__name__ + ": " + str(e)[:500])
    return result


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--base", type=Path, default=Path("."))
    endpoint = args.add_mutually_exclusive_group(required=True)
    endpoint.add_argument("--socket")
    endpoint.add_argument("--url")
    args.add_argument("--audit", type=Path)
    args.add_argument("--native", action="store_true")
    args.add_argument("--curl", action="store_true")
    args.add_argument("--jobs", type=int, choices=range(1, 5), default=2)
    opt = args.parse_args()
    check(not opt.native or opt.audit, "--native requires --audit")
    check(not opt.url or opt.url.startswith("https://"), "--url must be HTTPS")
    package = load_file(opt.base / "st-scope.json.gz")
    opt.rev = package["revision"]
    opt.models = package["models"]
    records = package["records"]
    check(len(records) == 406, "expected 406 objects")
    opt.composition = {}
    if (opt.base / "st-composition.json.gz").exists():
        global coverage, status
        if __file__ != "<stdin>":
            sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "deploy/analysis/ops"))
        from release_composition import coverage, status, REVISION
        doc = load_file(opt.base / "st-composition.json.gz")
        opt.composition, opt.composition_revision = doc["records"], doc["revision"]
        check(opt.composition_revision == REVISION and len(opt.composition) == 209 and
              opt.composition.keys() <= records.keys(), "unexpected composition inventory")
    counts = [r["counts"] for r in records.values()]
    check(sum(map(separate, counts)) == 34 and sum(s["grid"] is not None for s in counts) == 4 and
          sum(s["expression"] is None for s in counts) == 8, "unexpected axes")
    if opt.audit:
        opt.axis, opt.site, opt.probe = (lines(opt.audit / (name + ".jsonl"), set(records)) for name in ("axis", "site", "expr"))
    rows = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=opt.jobs) as pool:
        jobs = [pool.submit(verify, opt, k, v) for k, v in records.items()]
        for future in concurrent.futures.as_completed(jobs):
            row = future.result()
            rows.append(row)
            print(json.dumps(row, ensure_ascii=True), flush=True)
    good = [r for r in rows if r["ok"]]
    summary = dict(revision=opt.rev, total=len(rows), passed=len(good), failed=len(rows)-len(good),
                   composition=sum("composition" in r for r in good), features=sum(r["n_features"] for r in good), historical=sum("svg_axis" in r for r in good),
                   deg=sum(bool(r["deg_models"]) for r in good),
                   hd=sum(bool(r["grid"]) for r in good), areas=sum(r["expression"] is None for r in good),
                   native_maps=sum("map_sequence_sha256" in r for r in good), probes=sum("probe" in r for r in good))
    print(json.dumps({"summary": summary}), flush=True)
    return 0 if len(good) == 406 else 1


if __name__ == "__main__":
    sys.exit(main())
