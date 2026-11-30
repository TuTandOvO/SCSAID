#!/usr/bin/env python3
"""Precompute target over-representation using pinned miRVerified and Reactome v98 inputs."""

import argparse
from collections import defaultdict
from functools import lru_cache
import hashlib
import json
from math import comb
from pathlib import Path
import re
from tempfile import TemporaryDirectory


MEMBERSHIP_BYTES = 526_440_789
MEMBERSHIP_SHA256 = "3f6ed306adf9e87716644b12d2dfbf425b79d2e7ea3d8749181214930b132616"
PATHWAY_SHA256 = "b8103a50d625ffb6acd18cddffcce0ceb0fdf36b19392d104c32bb1fcc7e2f9f"
TARGET_SHA256 = "1b10e900acab95a056720e87e8e6ee58bfcdf78033fb1923dbbbd2e4cec7c63f"
MIN_PATHWAY_GENES = 5
MAX_PATHWAY_GENES = 200
MIN_MAPPED_TARGETS = 5
FDR_THRESHOLD = 0.05
ENSG = re.compile(r"ENSG[0-9]{11}")
HUMAN_PATHWAY = re.compile(r"R-HSA-[0-9]+")
REACTOME_RELEASE = "https://download.reactome.org/98/"
SOURCE = {
    "name": "Reactome",
    "version": 98,
    "doi": "10.5281/zenodo.24067822",
    "url": "https://zenodo.org/records/24067822",
    "license": "CC0 1.0",
    "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
    "membershipUrl": REACTOME_RELEASE + "Ensembl2Reactome_All_Levels.txt",
    "membershipSha256": MEMBERSHIP_SHA256,
    "pathwayUrl": REACTOME_RELEASE + "ReactomePathways.txt",
    "pathwaySha256": PATHWAY_SHA256,
    "targetIndexSha256": TARGET_SHA256,
    "targetDatasetDoi": "10.5281/zenodo.19744622",
}


def read_pinned(path, expected):
    content = path.read_bytes()
    if hashlib.sha256(content).hexdigest() != expected:
        raise ValueError(f"Source checksum changed: {path.name}")
    return content


def read_targets(path):
    source = json.loads(read_pinned(path, TARGET_SHA256))
    if source["schema"] != 1 or source["source"]["doi"] != SOURCE["targetDatasetDoi"]:
        raise ValueError("Expected the indexed miRVerified v4 evidence")
    profiles = {}
    genes = {}
    for key, profile in source["profiles"].items():
        name = profile["name"]
        if key != name.strip().lower():
            raise ValueError(f"Invalid mature miRNA identifier: {key}")
        targets = set()
        for row in profile["targets"]:
            identifier, symbol = row["id"], row["symbol"]
            if (not ENSG.fullmatch(identifier) or not symbol or identifier in targets
                    or genes.setdefault(identifier, symbol) != symbol):
                raise ValueError(f"Invalid target identifier for {name}: {identifier}")
            targets.add(identifier)
        profiles[key] = (name, targets)
    if (len(genes) != source["summary"]["distinctTargetGenes"] or len(genes) != 808
            or len(profiles) != source["summary"]["matureProfiles"]):
        raise ValueError("The target universe does not reconcile with the reviewed evidence")
    return profiles, genes


def read_pathways(path):
    content = read_pinned(path, PATHWAY_SHA256)
    pathways = {}
    for line in content.decode("utf-8").splitlines():
        identifier, name, species = line.split("\t")
        if species != "Homo sapiens":
            continue
        if not HUMAN_PATHWAY.fullmatch(identifier) or not name.strip() or identifier in pathways:
            raise ValueError(f"Invalid human pathway identifier: {identifier}")
        pathways[identifier] = name.strip()
    if len(pathways) != 2889:
        raise ValueError("Unexpected human pathway count in Reactome v98")
    return pathways


def read_memberships(path, genes, pathways):
    if path.stat().st_size != MEMBERSHIP_BYTES:
        raise ValueError("Expected the complete Reactome v98 Ensembl mapping")
    wanted = {identifier.encode("ascii"): identifier for identifier in genes}
    members = defaultdict(set)
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for line in source:
            digest.update(line)
            if not line.startswith(b"ENSG000"):
                continue
            identifier, _, remainder = line.partition(b"\t")
            gene = wanted.get(identifier)
            if gene is None:
                continue
            reference, _, _, _, species = remainder.rstrip(b"\r\n").split(b"\t")
            if species != b"Homo sapiens":
                continue
            reference = reference.decode("ascii")
            if reference not in pathways:
                raise ValueError(f"Reactome mapping refers to an unknown human pathway: {reference}")
            members[reference].add(gene)
    if digest.hexdigest() != MEMBERSHIP_SHA256:
        raise ValueError("Reactome v98 Ensembl mapping checksum changed")
    return members


@lru_cache(maxsize=16_384)
def right_tail(population_size, term_size, query_size, overlap_size):
    if overlap_size == 0:
        return 1.0
    first = max(overlap_size, query_size - (population_size - term_size))
    last = min(query_size, term_size)
    numerator = sum(comb(term_size, hits) * comb(population_size - term_size, query_size - hits)
                    for hits in range(first, last + 1))
    return numerator / comb(population_size, query_size)


def describe(identifiers, genes):
    return [{"id": identifier, "symbol": genes[identifier]}
            for identifier in sorted(identifiers, key=lambda item: (genes[item], item))]


def analyze(foreground, background_size, pathways, genes):
    terms = []
    for identifier, members in pathways.items():
        overlap = foreground & members
        p = right_tail(background_size, len(members), len(foreground), len(overlap))
        terms.append((p, identifier, overlap))
    terms.sort(key=lambda item: (item[0], item[1]))

    # Benjamini–Hochberg is applied to every eligible term, including zero hits (p=1).
    results = []
    q = 1.0
    tests = len(terms)
    for rank in range(tests, 0, -1):
        p, identifier, overlap = terms[rank - 1]
        q = min(q, p * tests / rank)
        if overlap:
            results.append({"pathway": identifier, "p": p, "q": q, "overlap": describe(overlap, genes)})
    return sorted(results, key=lambda item: (item["q"], item["p"], item["pathway"]))


def build(mapping_path, pathway_path, target_path):
    profiles, genes = read_targets(target_path)
    names = read_pathways(pathway_path)
    members = read_memberships(mapping_path, genes, names)
    # Include genes in any human term before restricting pathway sizes for testing.
    background = set().union(*members.values())
    eligible = {identifier: members[identifier] for identifier in sorted(members)
                if MIN_PATHWAY_GENES <= len(members[identifier]) <= MAX_PATHWAY_GENES}
    if not background or not eligible:
        raise ValueError("Human gene and pathway intersections are empty")

    results = {}
    tested = 0
    for key, (name, targets) in sorted(profiles.items()):
        foreground = targets & background
        passes = len(foreground) >= MIN_MAPPED_TARGETS
        tested += passes
        results[key] = {
            "name": name,
            "totalTargets": len(targets),
            "mappedTargets": len(foreground),
            "unmappedGenes": describe(targets - background, genes),
            "results": analyze(foreground, len(background), eligible, genes) if passes else [],
        }
    return {
        "schema": 1,
        "source": SOURCE,
        "summary": {
            "targetGenes": len(genes),
            "backgroundGenes": len(background),
            "testedPathways": len(eligible),
            "minPathwayGenes": MIN_PATHWAY_GENES,
            "maxPathwayGenes": MAX_PATHWAY_GENES,
            "minMappedTargets": MIN_MAPPED_TARGETS,
            "fdrThreshold": FDR_THRESHOLD,
            "testedProfiles": tested,
        },
        "background": sorted(background),
        "pathways": {identifier: {"name": names[identifier], "size": len(genes)}
                     for identifier, genes in eligible.items()},
        "profiles": results,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mapping", type=Path, help="Pinned Reactome v98 Ensembl2Reactome_All_Levels.txt")
    parser.add_argument("pathways", type=Path, help="Pinned Reactome v98 ReactomePathways.txt")
    parser.add_argument("target_index", type=Path, help="Pinned MultiSAID miRVerified v4 target evidence index")
    parser.add_argument("output", type=Path, help="Destination JSON file")
    args = parser.parse_args()
    if args.output.resolve() in {source.resolve() for source in (args.mapping, args.pathways, args.target_index)}:
        parser.error("Inputs and JSON output must differ")
    result = build(args.mapping, args.pathways, args.target_index)
    content = (json.dumps(result, ensure_ascii=False, allow_nan=False, separators=(",", ":")) + "\n").encode("utf-8")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=args.output.parent) as temporary:
        staged = Path(temporary) / args.output.name
        staged.write_bytes(content)
        staged.replace(args.output)
    print(json.dumps(result["summary"]))
    print(f"SHA-256 {hashlib.sha256(content).hexdigest()}")


if __name__ == "__main__":
    main()
