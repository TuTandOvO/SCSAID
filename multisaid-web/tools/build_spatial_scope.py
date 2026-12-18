"""Compile only public ST sample identifiers and aggregate analysis coverage.

Run "python3 tools/build_spatial_scope.py AUDIT_ROOT [--check]" from multisaid-web.
AUDIT_ROOT is the external 406-object audit directory containing audit406/,
methods/, hpc/ and the three *_check.tsv exports. No model is fitted here.
"""
import argparse
import csv
import gzip
import hashlib
import json
from pathlib import Path
import re


OUTPUT = Path(__file__).resolve().parents[1] / "shared_web/assets/spatial-scope-metadata.js"
INDEX_SHA256 = "37ae76fa36336b8cb31f93c5b8eeed1b9d85394f3480ec39555a336dc33e6853"
RELEASE = "st_scientific_review_20261202_01"


def require(ok, context):
    if not ok:
        raise ValueError(context)


def table(path, key="dataset_id"):
    result = {}
    with path.open(encoding="utf-8-sig") as stream:
        rows = map(json.loads, stream) if path.suffix == ".jsonl" else csv.DictReader(stream, delimiter="\t")
        for row in rows:
            name = row[key]
            require(name and name not in result, f"Duplicate or empty ID in {path.name}: {name}")
            result[name] = row
    return result


def num(value):
    # An absent measurement, e.g. a GeoMx SVG, must never become a measured zero.
    if value in (None, ""):
        return None
    require(re.fullmatch(r"[0-9]+", str(value)), "Invalid coverage count")
    return int(value)


def label(value):
    if not value:
        return None
    require(re.fullmatch(r"[a-zA-Z0-9 _/.:-]{1,60}", value), "Invalid unit or method label")
    return value


def build(root):
    audit = root / "audit406"
    meta = table(root / "hpc" / RELEASE / "index/dataset_metadata.tsv")
    axis, live, expr = (table(audit / (key + ".jsonl"), "id") for key in ("axis", "site", "expr"))
    svg, cells, community = (table(root / (key + "406_check.tsv")) for key in ("svg", "cell", "comm"))
    archive = table(audit / "arch.tsv", "id")
    require(len(meta) == 406 and set(archive) <= set(meta), "Unexpected scope inventory")
    for data in (axis, live, expr, svg, cells, community):
        require(data.keys() == meta.keys(), "Incomplete or foreign audit records")
    with gzip.open(root / "methods/feature_index.tsv.gz", "rb") as stream:
        original = stream.read()
    require(hashlib.sha256(original).hexdigest() == INDEX_SHA256, "Re-audit the new feature release")
    features = {}
    for row in csv.DictReader(original.decode("utf-8-sig").splitlines(), delimiter="\t"):
        features[row["dataset_id"], row["feature"]] = row
    require(len(features) == 18 * len(meta), "Incomplete feature index")

    result = {}
    for name, m in sorted(meta.items()):
        require(re.fullmatch(r"(human|mouse):[A-Za-z0-9_-]+:[A-Za-z0-9_-]+", name), "Invalid public ID")
        a, page, probe = axis[name], live[name], expr[name]
        s, c, g = svg[name], cells[name], community[name]
        is_area = m["unit"] == "ROI/AOI"
        merfish = m["platform"] == "MERFISH"
        grid = num(c["grid_n"])
        source = num(m["frozen_inventory_matrix_n"])
        current = num(m["current_object_axis_n"])
        mapped = a["reg"]
        measured = a.get("expr")
        domain = None if is_area else a["dom"]
        rank = features[name, "Cluster Markers"]
        archived = rank["path_from_project"].startswith("st_analysis_internal_")
        old = archive.get(name)
        check = lambda ok, field: require(ok, f"{name}: inconsistent {field}")
        check(page["v"] == RELEASE and page["nfeat"] == 18 and not page["diff"] and
              "error" not in page and "error" not in probe, "online revision")
        check(m["study"] == name.split(":")[1] == g["study"] == c["study"] and
              source == num(rank["frozen_inventory_matrix_n"]) and
              current == num(rank["current_object_axis_n"]) == num(g["object_n"]), "inventory")
        check(mapped == a["uniq"] and a["regionSHA"], "map roster")
        check(measured == num(g["expression_n"]) == num(s["Vn"]) == num(s["pathway_n"])
              and num(s["actual_svg_n"]) == num(s["index_svg_n"]), "expression or SVG input")
        check(archived == bool(old and old["arch"] == "True"), "ranking release")
        if archived:
            check(old["sha"] == "True" and int(old["R"]) == mapped and
                  int(old["J"]) == int(old["same"]) == domain and
                  int(old["H"]) == domain + int(old["HO"]) and
                  mapped == domain + int(old["RO"]), "historical marker IDs")
        if is_area:
            check(probe["geo"] == mapped and probe["seq"] and measured is None and
                  not page.get("cell") and not s["actual_svg_n"], "area-only units")
        else:
            check(measured == a["nmat"] == a["ue"] == num(c["expr_n"]) == probe["nonnull"]
                  and probe["ax"] and probe["dh"] and mapped == page["n"] == probe["length"]
                  and page["seq"] == a["seq"] and not a["eNotReg"], "expression IDs")
            check(domain == page["domain"][0] == sum(a["sizes"]) and page["domain"][2] == a["dh"]
                  and page["dot"]["axis_key"] == page["axis"]
                  and sorted(page["dot"]["n"]) == a["sizes"], "domain assignments")
            check(int(s["overlap"]) + int(s["svg_only"]) == int(s["actual_svg_n"])
                  and int(s["overlap"]) + int(s["V_only"]) == measured, "SVG overlap")
            check(mapped == int(c["display_n"]) and
                  (grid or int(c["map_overlap"])) == page["cell"][0], "cell labels")
            check(bool(grid) == (m["platform"] == "Visium HD"), "grid type")
            if grid:
                check(grid == int(c["grid_id_overlap"]) == probe["cell"][0] and
                      int(c["grid_membership_err"]) == 0 and probe["seq"] and
                      int(g["niche_n"]) == probe["niche"][0], "separate HD grids")
            else:
                check(int(c["map_overlap"]) + int(c["map_missing"]) == mapped and
                      int(c["xy_offset_gt1"]) == 0, "native label coverage")
            if merfish:
                check(current == mapped + a["outside"] and mapped == measured + a["db"]
                      and a["db"] == a["added"] == a["logDB"] and not int(c["doublet_mismatch"]),
                      "MERFISH tissue and doublet masks")
            check(num(g["niche_n"]) == (current if merfish else page.get("niche", [None])[0])
                  and (not merfish or page["niche"][0] == mapped), "niche support")
            for method in ("cci", "nb"):
                check(int(g[method + "_endpoints"]) <= int(g[method + "_n"]) <= (grid or mapped),
                      method + " graph")
        if g["gradient_n"]:
            check(int(g["gradient_shown_n"]) <= int(g["gradient_n"]), "gradient support")
        if c["abund_supported_union"]:
            check(int(c["abund_supported_union"]) <= int(c["abund_overlap"]), "abundance support")

        # Keep only display metadata. Never publish paths, raw IDs or model inputs.
        result[name] = dict(
            study=m["study"], platform=label(m["platform"]), unit=label(m["unit"]),
            source=source, current=current, map=mapped, expression=measured, domain=domain,
            rawRecovery=num(m["raw_recovery_barcode_n"]), strict=num(m["strict_sensitivity_n"]),
            doublets=a["db"] if merfish else None, outside=a["outside"] if merfish else None,
            rankArchived=archived, rank=int(old["H"]) if archived else domain,
            rankOverlap=domain, rankOnly=int(old["HO"]) if archived else (None if is_area else 0),
            svg=num(s["actual_svg_n"]), svgOverlap=num(s["overlap"]), pathway=num(s["pathway_n"]),
            svgSensitivity=float(s["sens999_SVGrho_H_V"]) if s["sens999_SVGrho_H_V"] else None,
            svgCommonTop=num(s["sens999_top50_H_V"]), svgTested=num(s["genes"]), svgSelected=num(s["selected"]), goHits=num(s["go_pass"]),
            cellSource=num(c["mapping_n"]), cellEligible=num(c["source_labeled_n"]),
            cell=page.get("cell", [None])[0], cellUnit=None if is_area else ("grid32" if grid else "native"),
            grid=grid, gridSource=num(g["hd_source_bins"]), unresolved=num(c["unresolved_n"]),
            unknown=num(c["unknown_n"]), lowConfidence=num(c["low_confidence"]),
            lowNamed=num(c["low_not_unknown"]), named=num(c["gross_named"]),
            abundance=num(c["abund_supported_union"]), abundanceUnit=label(c["abund_unit"]),
            abundanceStatus=label(c["abund_status"]), abundanceSource=num(c["abund_n"]),
            abundanceNative=num(c["abund_support_disp"]), nb=num(g["nb_n"]),
            nbEndpoints=num(g["nb_endpoints"]), nbEdges=num(g["nb_edges"]), niche=num(g["niche_n"]),
            nicheMap=page.get("niche", [None])[0], graph=num(g["graph_n"]), cci=num(g["cci_n"]),
            cciEndpoints=num(g["cci_endpoints"]), cciEdges=num(g["cci_edges"]),
            cciStatus=label(g["cci_status"]), sharedEdges=num(g["shared_edges_frozen_qcfirst"]),
            gradient=num(g["gradient_n"]), gradientShown=num(g["gradient_shown_n"]),
            gradientType=label(g["gradient_type"]), gradientBins=num(g["gradient_bins"]),
        )
    return result


def render(result):
    def encode(value):
        return json.dumps(value, separators=(",", ":"), allow_nan=False)
    fields = list(next(iter(result.values())))
    rows = [encode([name, *[record[k] for k in fields]]) for name, record in result.items()]
    return (
        "// Generated by tools/build_spatial_scope.py. Aggregate coverage only.\n"
        "// " + RELEASE + " | null = not applicable or unavailable.\n"
        "(() => {\n"
        "  const fields = " + encode(fields) + ";\n"
        "  const rows = [\n    " + ",\n    ".join(rows) + "\n  ];\n"
        "  const scopes = Object.create(null);\n"
        "  for (const [id, ...values] of rows) {\n"
        "    scopes[id] = Object.freeze(Object.fromEntries(fields.map((key, i) => [key, values[i]])));\n"
        "  }\n"
        "  window.STScopeData = Object.freeze(scopes);\n"
        "})();\n"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("audit_root", type=Path)
    parser.add_argument("--output", type=Path, default=OUTPUT)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    records = build(args.audit_root)
    asset = render(records).encode("utf-8")
    if args.check:
        require(args.output.read_bytes() == asset, "Spatial coverage asset is stale")
    else:
        args.output.write_bytes(asset)
    print(len(records), "datasets", hashlib.sha256(asset).hexdigest())
