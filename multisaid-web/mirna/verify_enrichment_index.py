#!/usr/bin/env python3
"""Recompute frozen Reactome enrichment from source membership and exact fractions."""

import argparse
from collections import defaultdict
from fractions import Fraction
from functools import cache
from hashlib import sha256
import json
from math import comb, isclose
from pathlib import Path
import re
import sys


MAPPING_SHA = "3f6ed306adf9e87716644b12d2dfbf425b79d2e7ea3d8749181214930b132616"
PATHWAYS_SHA = "b8103a50d625ffb6acd18cddffcce0ceb0fdf36b19392d104c32bb1fcc7e2f9f"
HUMAN_PATHWAY = re.compile(rb"R-HSA-[0-9]+\Z")
HUMAN_GENE = re.compile(rb"ENSG[0-9]{11}\Z")
DATA = Path(__file__).with_name("data")
SOURCES = Path("/private/tmp/multisaid-mirna-enrichment")


def source_membership(mapping, catalog, release_genes):
    content = catalog.read_bytes()
    assert sha256(content).hexdigest() == PATHWAYS_SHA
    names = {}
    for line in content.splitlines():
        ident, title, species = line.split(b"\t")
        if species == b"Homo sapiens" and HUMAN_PATHWAY.fullmatch(ident):
            assert ident not in names
            names[ident] = title.decode("utf-8").strip()

    retained = {gene.encode("ascii") for gene in release_genes}
    memberships = defaultdict(set)
    digest = sha256()
    with mapping.open("rb") as stream:
        for line in stream:
            digest.update(line)
            # Official annotations also contain transcribed products and identifiers from other species.
            if not line.startswith(b"ENSG") or not line.rstrip(b"\r\n").endswith(b"\tHomo sapiens"):
                continue
            gene, ident, _ = line.split(b"\t", 2)
            if gene in retained and HUMAN_GENE.fullmatch(gene) and ident in names:
                memberships[ident].add(gene.decode("ascii"))
    assert digest.hexdigest() == MAPPING_SHA
    background = set().union(*memberships.values())
    family = {ident.decode("ascii"): (names[ident], genes) for ident, genes in memberships.items()
              if 5 <= len(genes) <= 200}
    return background, family


@cache
def right_tail(background, pathway_size, query_size, overlap):
    lower = max(overlap, query_size - (background - pathway_size))
    upper = min(pathway_size, query_size)
    return Fraction(sum(comb(pathway_size, hits) * comb(background - pathway_size, query_size - hits)
                        for hits in range(lower, upper + 1)), comb(background, query_size))


def corrected(p_values):
    ranked = sorted(p_values, key=lambda ident: (p_values[ident], ident))
    # Adjust each hypothesis using all ranks at least as large as its own.
    adjusted = {}
    best = Fraction(1)
    for i in range(len(ranked) - 1, -1, -1):
        ident = ranked[i]
        best = min(best, p_values[ident] * len(ranked) / (i + 1))
        adjusted[ident] = best
    return adjusted


def check_statistics():
    counts = {"alpha": (5, 4), "beta": (6, 2), "gamma": (7, 1), "zero": (8, 0)}
    p_values = {ident: right_tail(20, size, 5, hits) for ident, (size, hits) in counts.items()}
    assert p_values["alpha"] == Fraction(1, 204)
    assert p_values["zero"] == Fraction(1)
    assert corrected(p_values)["alpha"] == Fraction(1, 51)
    assert corrected({ident: p for ident, p in p_values.items() if ident != "zero"})["alpha"] == Fraction(1, 68)
    assert right_tail(20, 18, 5, 3) == Fraction(1), "The lower support of the tail can be above zero"
    assert corrected({"a": Fraction(1, 20), "b": Fraction(1, 20), "c": Fraction(1)}) == {
        "a": Fraction(3, 40), "b": Fraction(3, 40), "c": Fraction(1)}


def independent_profiles(targets, background, family):
    for key, profile in targets["profiles"].items():
        targets_all = {record["id"] for record in profile["targets"]}
        mapped = targets_all & background
        hits = {}
        if len(mapped) >= 5:
            overlaps = {ident: genes & mapped for ident, (_, genes) in family.items()}
            p = {ident: right_tail(len(background), len(genes), len(mapped), len(overlaps[ident]))
                 for ident, (_, genes) in family.items()}
            q = corrected(p)
            hits = {ident: {"members": genes, "p": p[ident], "q": q[ident],
                            "expected": Fraction(len(mapped) * len(family[ident][1]), len(background)),
                            "fold": Fraction(len(genes) * len(background), len(mapped) * len(family[ident][1]))}
                    for ident, genes in overlaps.items() if genes}
        yield key, targets_all, mapped, hits


def compare_release(result, target_bytes, background, family, *, release_genes):
    assert result["schema"] == 1
    source = result["source"]
    assert source["name"] == "Reactome" and source["version"] == 98
    assert source["doi"] == "10.5281/zenodo.24067822" and source["license"] == "CC0 1.0"
    assert source["membershipUrl"] == "https://download.reactome.org/98/Ensembl2Reactome_All_Levels.txt"
    assert source["pathwayUrl"] == "https://download.reactome.org/98/ReactomePathways.txt"
    assert source["membershipSha256"] == MAPPING_SHA and source["pathwaySha256"] == PATHWAYS_SHA
    assert source["targetIndexSha256"] == sha256(target_bytes).hexdigest()
    assert source["targetDatasetDoi"] == "10.5281/zenodo.19744622"
    assert result["background"] == sorted(background)
    assert result["pathways"] == {ident: {"name": name, "size": len(genes)} for ident, (name, genes) in family.items()}
    assert result["summary"] == {
        "targetGenes": len(release_genes), "backgroundGenes": len(background), "testedPathways": len(family),
        "minPathwayGenes": 5, "maxPathwayGenes": 200, "minMappedTargets": 5, "fdrThreshold": 0.05, "testedProfiles": 89,
    }


def compare_profile(actual, source, all_genes, mapped, expected):
    assert actual["name"] == source["name"]
    assert actual["totalTargets"] == len(all_genes)
    assert actual["mappedTargets"] == len(mapped)
    by_gene = {gene["id"]: gene["symbol"] for gene in source["targets"]}
    assert len(actual["unmappedGenes"]) == len(all_genes - mapped)
    assert {row["id"]: row["symbol"] for row in actual["unmappedGenes"]} == {
        gene: by_gene[gene] for gene in all_genes - mapped}
    visible = actual["results"]
    assert len(visible) == len(expected)
    assert {row["pathway"] for row in visible} == expected.keys(), actual["name"]
    previous = None
    for row in visible:
        pathway = row["pathway"]
        calculated = expected[pathway]
        assert isclose(row["p"], float(calculated["p"]), rel_tol=1e-12), (actual["name"], pathway, "p")
        assert isclose(row["q"], float(calculated["q"]), rel_tol=1e-12), (actual["name"], pathway, "q")
        assert row["q"] >= row["p"] and row["q"] <= 1
        rank = (row["q"], row["p"], pathway)
        assert previous is None or previous <= rank
        previous = rank
        members = calculated["members"]
        assert len(row["overlap"]) == len(members)
        assert {hit["id"]: hit["symbol"] for hit in row["overlap"]} == {gene: by_gene[gene] for gene in members}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mapping", type=Path, default=SOURCES / "Ensembl2Reactome_All_Levels.txt")
    parser.add_argument("--pathways", type=Path, default=SOURCES / "ReactomePathways.txt")
    parser.add_argument("--targets", type=Path, default=DATA / "target-evidence-v4.json")
    parser.add_argument("--enrichment", default=str(DATA / "target-enrichment-v98.json"),
                        help="Use '-' for a copy of the artifact received on stdin")
    args = parser.parse_args()
    check_statistics()
    target_bytes = args.targets.read_bytes()
    targets = json.loads(target_bytes)
    genes = {record["id"] for profile in targets["profiles"].values() for record in profile["targets"]}
    background, family = source_membership(args.mapping, args.pathways, genes)
    result = json.load(sys.stdin) if args.enrichment == "-" else json.loads(Path(args.enrichment).read_bytes())
    compare_release(result, target_bytes, background, family, release_genes=genes)
    assert result["profiles"].keys() == targets["profiles"].keys()
    tested = significant = 0
    verified_hits = 0
    examples = {}
    for name, all_genes, mapped, results in independent_profiles(targets, background, family):
        compare_profile(result["profiles"][name], targets["profiles"][name], all_genes, mapped, results)
        verified_hits += len(results)
        tested += len(mapped) >= 5
        noteworthy = [ident for ident, hit in results.items() if hit["q"] < Fraction(1, 20)]
        significant += bool(noteworthy)
        if name in {"hsa-mir-211-5p", "hsa-mir-199a-3p", "hsa-mir-199b-3p", "hsa-mir-34a-5p", "hsa-mir-29c-3p"}:
            first = min(results, key=lambda ident: (results[ident]["q"], results[ident]["p"], ident), default=None)
            examples[name] = {"targets": len(all_genes), "mapped": len(mapped), "positivePathways": len(noteworthy),
                              "top": first, "topQ": float(results[first]["q"]) if first else None}
    print(json.dumps({"background": len(background), "family": len(family), "tested": tested,
                      "significantProfiles": significant, "verifiedHits": verified_hits, "examples": examples}))


if __name__ == "__main__":
    main()
