"""Add species-specific Reactome ORA to a frozen epigenomics release.

Run prepare-reference on the unmodified Reactome download, then compute once per
module. The enrichment test and multiplicity families match the archived GO job.
"""

import argparse
import csv
import gzip
import hashlib
import json
from collections import Counter
from pathlib import Path
import sys

RELEASE = "https://download.reactome.org/98/NCBI2Reactome_All_Levels.txt"
REFERENCE_SHA256 = "272ca73c16eb285be1698e07c81912335a1d3804e125f789f5160dff150be243"
SPECIES = {"Homo sapiens": "HSA", "Mus musculus": "MMU"}


def digest(p):
    h = hashlib.sha256()
    with p.open("rb") as stream:
        for block in iter(lambda: stream.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def reference(src, dest):
    sha = digest(src)
    if sha != REFERENCE_SHA256:
        raise ValueError("Input differs from the pinned Reactome 98 reference")
    dest.mkdir(exist_ok=False, parents=True)
    retained = Counter()
    with src.open() as f, gzip.open(dest / "membership.tsv.gz", "wt") as out:
        writer = csv.writer(out, delimiter="\t", lineterminator="\n")
        writer.writerow(["species", "entrez", "term", "description"])
        for gene, term, url, title, evidence, species in csv.reader(f, delimiter="\t"):
            if species in SPECIES and term.startswith("R-" + SPECIES[species] + "-"):
                writer.writerow([species, gene, term, title])
                retained[species] += 1
    if set(retained) != set(SPECIES):
        raise ValueError("Both human and mouse Reactome memberships are required")
    (dest / "reference.json").write_text(
        json.dumps(
            {
                "release": 98,
                "url": RELEASE,
                "original_sha256": sha,
                "rows": retained,
                "membership_sha256": digest(dest / "membership.tsv.gz"),
            },
            indent=2,
        )
        + "\n"
    )


def gene_sets(ref, gene_dir):
    provenance = json.loads((ref / "reference.json").read_text())
    if provenance["original_sha256"] != REFERENCE_SHA256 or provenance["membership_sha256"] != digest(
        ref / "membership.tsv.gz"
    ):
        raise ValueError("Derived membership failed Reactome reference verification")
    genes = {}
    for species in SPECIES:
        with gzip.open(gene_dir / (species.replace(" ", "_") + ".gene_info.gz"), "rt") as f:
            genes[species] = {r["GeneID"]: r["Symbol"] for r in csv.DictReader(f, delimiter="\t")}
    sets = {s: {} for s in SPECIES}
    with gzip.open(ref / "membership.tsv.gz", "rt") as f:
        for r in csv.DictReader(f, delimiter="\t"):
            symbol = genes[r["species"]].get(r["entrez"])
            if symbol:
                sets[r["species"]].setdefault(r["term"], (r["description"], set()))[1].add(symbol)
    return sets


def compute(root, module, ref, gene_dir, dest):
    src = root / "enrich"
    expected = {
        line.split("  ", 1)[1].strip(): line.split()[0]
        for line in (root / "SHA256SUMS").read_text().splitlines()
        if "  " in line
    }
    for p in (src / "ora.py", src / "common.py"):
        if digest(p) != expected.get(p.relative_to(root).as_posix()):
            raise ValueError("Frozen ORA source differs from release manifest")
    sys.path.insert(0, str(src))
    import ora

    dest.mkdir(parents=True, exist_ok=False)
    sets = gene_sets(ref, gene_dir)
    with (root / "preferred_index.tsv").open() as f:
        status = {
            r["key"]: r
            for r in csv.DictReader(f, delimiter="\t")
            if r["module"] == module and r["feature"] == "regional_query"
        }
    summary, idx, sources = [], [], []
    base = src / module / "ORA"
    for folder in sorted(base.iterdir()):
        if not (folder / "universe.tsv.gz").is_file() or folder.name not in status:
            continue
        model = status[folder.name]
        if model["status"] in {"diagnostic_only", "not_applicable", "not_testable"}:
            continue
        seed = next(ora.read(folder / "summary.tsv"))
        build = seed["build"]
        species = {"hg38": "Homo sapiens", "mm10": "Mus musculus", "mm39": "Mus musculus"}[build]
        universe_file = folder / "universe.tsv.gz"
        if digest(universe_file) != expected[universe_file.relative_to(root).as_posix()]:
            raise ValueError("Source universe checksum mismatch: " + folder.name)
        sources.append(
            dict(
                contrast=folder.name,
                source=universe_file.relative_to(root).as_posix(),
                sha256=digest(universe_file),
            )
        )
        genes = list(ora.read(universe_file))
        out = dest / module / folder.name
        out.mkdir(parents=True)
        with gzip.open(out / "gene_term_edges.tsv.gz", "wt") as ef:
            ew = csv.writer(ef, delimiter="\t", lineterminator="\n")
            ew.writerow(["map", "direction", "gene", "collection", "term", "BH", "degree_BH"])
            for method in ("nearest50k", "promoter"):
                gene_rows = [r for r in genes if r["mapping"] == method]
                degrees = {r["gene"]: int(r["tested_regions"]) for r in gene_rows}
                for direction in ("up", "down"):
                    hits = {r["gene"] for r in gene_rows if r[direction] == "1"}
                    desc = dict(
                        module=module, contrast=folder.name, build=build, map=method, direction=direction
                    )
                    result = ora.test("Reactome", sets[species], degrees, hits, desc, out, ew)
                    summary.append(result)
                    tested = result["state"] == "tested" and result["tests"] > 0
                    item = (
                        out / (method + "_" + direction + "_Reactome.tsv.gz")
                        if tested
                        else dest / (module + "_summary.tsv")
                    )
                    idx.append(
                        dict(
                            module=module,
                            feature="Reactome_" + method,
                            key=folder.name,
                            direction=direction,
                            status=model["status"] if tested else "not_testable",
                            preferred=model["preferred"] if tested else "0",
                            version="Reactome_v98_NCBI_all_levels",
                            path=item.relative_to(dest).as_posix(),
                            restriction=model["restriction"] + "; " + result["state"],
                            scope="internal",
                        )
                    )
    if not idx:
        raise ValueError("No supported contrasts")
    ora.put(dest / (module + "_summary.tsv"), summary)
    ora.put(dest / "index.tsv", idx)
    ora.put(dest / "sources.tsv", sources)
    prov = json.loads((ref / "reference.json").read_text())
    prov.update(
        module=module,
        source_index_sha256=digest(root / "preferred_index.tsv"),
        gene_info_sha256={
            p.name: digest(p)
            for p in [gene_dir / "Homo_sapiens.gene_info.gz", gene_dir / "Mus_musculus.gene_info.gz"]
        },
        method="Archived one-sided hypergeometric ORA and region-degree stratified test, BH per model/direction/mapping; FDR < 0.05 foreground; nearest within 50 kb or strand-specific promoter",
    )
    (dest / "provenance.json").write_text(json.dumps(prov, indent=2) + "\n")
    files = sorted(p for p in dest.rglob("*") if p.is_file())
    (dest / "SHA256SUMS").write_text(
        "".join(digest(p) + "  " + p.relative_to(dest).as_posix() + "\n" for p in files)
    )
    print(
        module,
        len(sources),
        "contrasts",
        len(idx),
        "direction/mapping combinations",
        sum(x["state"] == "tested" for x in summary),
        "tested",
        flush=True,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    p = parser.add_subparsers(dest="action", required=True)
    ref = p.add_parser("prepare-reference")
    ref.add_argument("source", type=Path)
    ref.add_argument("dest", type=Path)
    job = p.add_parser("compute")
    job.add_argument("archive", type=Path)
    job.add_argument("module", choices=["ATAC", "Histone"])
    for key in ("reference", "gene_dir", "dest"):
        job.add_argument(key, type=Path)
    args = parser.parse_args()
    if args.action == "prepare-reference":
        reference(args.source, args.dest)
    else:
        compute(args.archive, args.module, args.reference, args.gene_dir, args.dest)
