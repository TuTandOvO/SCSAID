"""Verify public inventories, QC and every signal track before exporting the browser index.
Usage: python3 tools/build_epigenomics.py [--cache DIR] [--output FILE]
The cache must mirror public URL paths including query strings. Use an empty cache for a new release.
"""
import argparse
from collections import Counter
from pathlib import Path
import json
import subprocess

ORIGIN = "https://skin-multisaid.com/"
VERSION = "internal_downstream_20261202_02"
BUILDS = {"GRCh38": "hg38", "GRCm38": "mm10"}


def check(condition, message):
    if not condition:
        raise ValueError(message)


def build(get):
    catalog = get("api/review/chromatin/catalog")
    curated = get("assets/epigenomics-metadata-json.txt")["chromatin"]
    manifest = get("data/20261125-chromatin-v1/release-manifest.json")
    check(catalog["archive"] == manifest["source_release"] == "chip-cut-v1.0.0-20260919", "Histone release mismatch")
    tracks = [v for v in manifest["artifacts"] if v["kind"] == "bigWig"]
    by_sample = {t["sample"]: t for t in tracks}
    check(len(by_sample) == len(tracks), "Duplicate bigWig")
    records, studies, contrasts = {}, {}, {}
    for exp in catalog["experiments"]:
        study, key = exp["study"], exp["id"]
        if study not in studies:
            studies[study] = get(f"assets/chip-evidence/{study}.json")["experiments"]
        evidence = studies[study][key]
        info = curated[key]
        check(study == info["study"] == evidence["study"] and exp["assembly"] == evidence["assembly"], key)
        check(sorted(exp["replicates"]) == sorted(info["members"]) ==
              sorted(r["gsm"] for r in evidence["libraries"]), key)
        for row in evidence["libraries"]:
            sample = row["gsm"]
            check(sample not in records and by_sample[sample]["assembly"] == exp["assembly"], sample)
            check(by_sample[sample]["bytes"] > 0 and by_sample[sample]["path"].endswith(f"/{sample}/{sample}.CPM.bw"), sample)
            problem = row["warnings"] or ("" if info["mark"] else "conflicting_histone_identity")
            frip = float(row["FRiP"])
            check(0 <= frip <= 1, sample)
            meta = info["libraries"][sample]
            records[sample] = dict(study=study, assembly=exp["assembly"], assay=info["assay"],
                mark=info["mark"], condition=meta.get("condition"), tissue=meta.get("tissue"),
                experiment=key, frip=frip, excluded=problem)
    check(set(records) == set(by_sample) and len(records) == catalog["summary"]["libraries"], "Incomplete histone catalog")
    print("Histone studies",len(studies),"experiments",len(catalog["experiments"]),"libraries",len(records),
          "low FRiP",sum(r["frip"] < .01 for r in records.values()),Counter(r["excluded"] for r in records.values()))
    w = get("data/assay-supplement/20261215-v1/wgbs.json")
    check(w['version'] == VERSION, "WGBS reference version")
    quality = get("assets/wgbs-qc.json")["samples"]
    offset, seen = 0, set()
    while offset is not None:
        page = get(f"api/inventory/wgbs/datasets?offset={offset}")
        check(page["offset"] == len(seen) and page["total"] == len(w["libraries"]), "WGBS page mismatch")
        for r in page["rows"]:
            sample, ref = r["sample"], r["reference"]
            check(sample == r["id"] and sample not in records, sample)
            seen.add(sample)
            d = get(f"api/review/wgbs/analysis?sample={sample}&assembly={BUILDS[ref]}")
            x = d["sample"]
            check(d['scope'] == 'public' and d['version'] == VERSION and x['sample'] == sample and
                  x["assembly"] == BUILDS[ref] and x["study"] == r["study"] == quality[sample]["study"] ==
                  w["libraries"][sample]["study"] and x['group'] == w["libraries"][sample]["group"],sample)
            eligible = []
            for v in d["comparisons"]:
                if v["feature"] != "dmr":
                    continue
                key = v["contrast"]
                counts = {k:int(v[k]) for k in ("tested","calls","hyper","hypo","stable")}
                check(counts["calls"] == counts["hyper"]+counts["hypo"] and counts["tested"] >= counts["calls"]
                      >= counts["stable"] and contrasts.setdefault(key,counts) == counts, key)
                eligible.append(key)
            records[sample] = dict(study=x["study"], assembly=ref, assay="WGBS", tissue=x["tissue"],
                condition=x["group"], contrasts=eligible, member=w["libraries"][sample]["contrasts"])
        offset = page["next_offset"]
    check(seen == set(w["libraries"]) == set(quality), "Missing WGBS data")
    print("WGBS studies",len({records[s]['study'] for s in seen}),"libraries",len(seen),contrasts)
    return dict(version=VERSION, libraries=records, comparisons=contrasts,
                sizes={a:{k:v for k,v in catalog["chromosomes"][a].items()
                          if k.startswith("chr") and (k[3:].isdigit() or k in ("chrX","chrY"))} for a in BUILDS})


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache",type=Path)
    parser.add_argument("--output",type=Path,default=Path("shared_web/assets/epigenomics-tracks.js"))
    args = parser.parse_args()
    def read(path):
        dest = args.cache/path if args.cache else None
        if dest and dest.is_file():
            return json.loads(dest.read_bytes())
        blob = subprocess.check_output(["curl","-qfsS","--retry","2","--max-time","60",ORIGIN+path])
        obj = json.loads(blob)
        if dest:
            dest.parent.mkdir(parents=True,exist_ok=True)
            dest.write_bytes(blob)
        return obj
    result = build(read)
    args.output.write_text('window.epigenomicsTracks='+json.dumps(result,sort_keys=True,ensure_ascii=True,separators=(',',':'))+';\n')
