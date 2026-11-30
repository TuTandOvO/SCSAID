"""Publish genome-wide CpG record distributions and eight fixed GENCODE TSS windows.

Compares every displayed number and position against the independent projections of
the pinned coverage file (AWK and C++). The companion reference-CG cytosine
report is counted separately and its potentially different denominator is explicit.
Inputs are the two per-library scans, native QC receipts and frozen inventory.
"""

import argparse
import csv
import hashlib
import json
from pathlib import Path

RELEASE = "strict_release_20261120"
TSS_PANEL_PIN = "e020eaee9b04015a276fea713ed72c5f1f6ab4b4b8440d179a47984f3c1a20d1"
MANIFESTS = {
    "human": "27eb14c0d59af3d1a2c1b70294bc8fc9314267cf03d3b7c908a8ade72ba3bd45",
    "mouse": "3ffdc4f5341274c13388c3cc156ef32da18af7bbbe436f2ff560ed03f0ff9039",
}
REFERENCES = {
    "GRCh38": ["GENCODE v50", "40613e42bbddf18d73fc31ce5d287a8a99737bf16173a3a28db960942e3265fa"],
    "GRCm38": ["GENCODE vM25", "be34f0e17335f46188d3d988dc277000a9f7f9767cd82126b9a5c90a78d86dd4"],
}
DEPTH_MIN = (1, 2, 3, 4, 5, 10, 20, 50, 100)
COUNT_KEYS = (
    "covered",
    "supported",
    "methylated",
    "unmethylated",
    "supportedMethylated",
    "supportedUnmethylated",
)


def table(path):
    with path.open() as handle:
        return list(csv.DictReader(handle, delimiter="\t"))


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def save(path, data):
    with path.open("x") as writer:
        json.dump(data, writer, separators=(",", ":"), allow_nan=False)
        writer.write("\n")


def parse(coverage, independent_coverage, report, native, genes, status, shard):
    gsm = native["gsm"]
    assembly = {"hg38": "GRCh38", "mm10": "GRCm38"}[native["assembly"]]
    a, b = (sorted(path.read_text().splitlines()) for path in (coverage, independent_coverage))
    assert a == b, (gsm, "Two coverage readers disagree", (set(a) ^ set(b)).pop())
    assert len(set(a)) == len(a)
    lookup = {}
    for gene in genes:
        if gene["assembly"] != assembly:
            continue
        symbol = gene["gene"]
        lookup[symbol] = {
            "gene": symbol,
            "id": gene["id"],
            "chrom": gene["chrom"],
            "strand": gene["strand"],
            "tss0": int(gene["tss0"]),
            "bins": [],
            "sites": [],
        }
    chromosomes, beta, depth = [], [], []
    for line in a:
        kind, token, *columns = line.split("\t")
        values = list(map(int, columns))
        assert all(v >= 0 for v in values)
        if kind == "C":
            assert len(values) == len(COUNT_KEYS) and values[0] > 0 and values[1] <= values[0]
            chromosomes.append(dict(chrom=token, **dict(zip(COUNT_KEYS, values))))
        elif kind == "D":
            i = int(token)
            depth.append(
                {
                    "lo": DEPTH_MIN[i],
                    "hi": DEPTH_MIN[i + 1] - 1 if i + 1 < len(DEPTH_MIN) else None,
                    "n": values[0],
                }
            )
        elif kind == "B":
            i = int(token)
            beta.append({"lo": i / 10, "hi": (i + 1) / 10, "n": values[0]})
        elif kind == "G":
            i, n, m, u = values
            assert n * 5 <= m + u and bool(n) == bool(m + u)
            lookup[token]["bins"].append(
                {
                    "startOffset": -3000 + i * 500,
                    "endOffset": -2500 + i * 500,
                    "sites": n,
                    "methylated": m,
                    "unmethylated": u,
                }
            )
        elif kind == "S":
            bp, m, u = values
            assert m + u >= 5
            g = lookup[token]
            rel = (bp - g["tss0"]) * (1 if g["strand"] == "+" else -1)
            assert -250 <= rel < 250
            g["sites"].append({"pos0": bp, "methylated": m, "unmethylated": u})
        else:
            raise ValueError(line)
    qc = json.loads(Path(native["qc_receipt"]).read_text())
    assert qc["gsm"] == gsm and qc["gse"] == native["gse"] and qc["status"] == "PASS"
    totals = {key: sum(row[key] for row in chromosomes) for key in COUNT_KEYS}
    # Existing public 10 kb tiles are independently computed from native coverage.
    # Verify sums along the entire chromosome axis, including thresholded counts.
    receipt = json.loads((shard / "receipt.json").read_text())
    assert receipt["sample"] == gsm and receipt["coverage_sha256"] == native["coverage_sha256"]
    tiles = shard / "tiles.tsv"
    assert digest(tiles) == receipt["tiles_sha256"] and receipt["minimum_depth"] == 5
    tile_counts = {}
    with tiles.open() as handle:
        for line in handle:
            chrom, _start, _last, all_n, all_m, all_u, ok_n, ok_m, ok_u = line.rstrip().split("\t")
            values = tile_counts.setdefault(chrom, [0] * len(COUNT_KEYS))
            for i, field in enumerate((all_n, ok_n, all_m, all_u, ok_m, ok_u)):
                values[i] += int(field)
    assert tile_counts == {r["chrom"]: [r[k] for k in COUNT_KEYS] for r in chromosomes}
    report_lines = report.read_text().splitlines()
    report_counts = [
        list(map(int, line.split("\t")[2:])) for line in report_lines if line.startswith("C\t")
    ]
    report_totals = dict(zip(COUNT_KEYS, map(sum, zip(*report_counts))))
    cov_loci = {line for line in a if line.startswith("S\t")}
    report_loci = {line for line in report_lines if line.startswith("S\t")}
    companion = {
        "totals": report_totals,
        "equalSelectedSiteRecords": len(cov_loci & report_loci),
        "coverageSiteRecords": len(cov_loci),
        "reportSiteRecords": len(report_loci),
    }
    assert [totals[k] for k in COUNT_KEYS[:4]] == [
        qc[k] for k in ("cpg_sites", "cpg_sites_cov5", "methylated_calls", "unmethylated_calls")
    ]
    assert len(beta) == 10 and len(depth) == 9 and len(lookup) == 8
    assert sum(v["n"] for v in beta) == totals["supported"]
    assert sum(v["n"] for v in depth) == totals["covered"]
    assert sum(v["n"] for v in depth if v["lo"] >= 10) == qc["cpg_sites_cov10"]
    ratio = 100 * totals["methylated"] / (totals["methylated"] + totals["unmethylated"])
    assert abs(ratio - qc["weighted_cpg_methylation_pct"]) < 1e-7
    for g in lookup.values():
        g["sites"].sort(key=lambda item: item["pos0"])
        assert len({s["pos0"] for s in g["sites"]}) == len(g["sites"])
        g["bins"].sort(key=lambda item: item["startOffset"])
        assert [b["startOffset"] for b in g["bins"]] == list(range(-3000, 3000, 500))
    return {
        "release": RELEASE,
        "sample": gsm,
        "study": native["gse"],
        "assembly": assembly,
        "publicStatus": status,
        "sourceSha256": native["coverage_sha256"],
        "cytosineReportSha256": native["cytosine_report_sha256"],
        "qcSha256": digest(Path(native["qc_receipt"])),
        "cytosineReportComparison": companion,
        "chromosomes": chromosomes,
        "totals": totals,
        "betaHistogram": sorted(beta, key=lambda x: x["lo"]),
        "depthHistogram": sorted(depth, key=lambda x: x["lo"]),
        "genes": list(lookup.values()),
    }


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    for arg in (
        "release",
        "coverage_scans",
        "independent_scans",
        "report_scans",
        "genes",
        "inventory",
        "shards",
        "output",
    ):
        cli.add_argument(arg, type=Path)
    args = cli.parse_args()
    assert digest(args.genes) == TSS_PANEL_PIN
    genes = table(args.genes)
    records = {r["sample"]: r for r in json.loads(args.inventory.read_text())}
    idx = {
        "release": RELEASE,
        "references": REFERENCES,
        "samples": {},
        "genes": {a: [g["gene"] for g in genes if g["assembly"] == a] for a in REFERENCES},
    }
    args.output.mkdir(exist_ok=False)
    for species, sha in MANIFESTS.items():
        manifest = args.release / (species + "_manifest.tsv")
        assert digest(manifest) == sha
        for row in table(manifest):
            gsm = row["gsm"]
            assert gsm not in idx["samples"] and row["qc_decision"] == "PASS"
            lib = records[gsm]
            assert lib["study"] == row["gse"] and lib["species"] == species
            status = lib["metrics"]["Public review"]
            name = gsm + ".tsv"
            doc = parse(
                args.coverage_scans / name,
                args.independent_scans / name,
                args.report_scans / name,
                row,
                genes,
                status,
                args.shards / gsm,
            )
            out = args.output / (gsm + ".json")
            save(out, doc)
            idx["samples"][gsm] = {
                "study": row["gse"],
                "assembly": doc["assembly"],
                "file": out.name,
                "sha256": digest(out),
            }
            print(
                gsm,
                doc["totals"]["covered"],
                doc["totals"]["supported"],
                sum(len(g["sites"]) for g in doc["genes"]),
                flush=True,
            )
    assert set(idx["samples"]) == set(records) and len(records) == 26
    save(args.output / "catalog.json", idx)


if __name__ == "__main__":
    main()
