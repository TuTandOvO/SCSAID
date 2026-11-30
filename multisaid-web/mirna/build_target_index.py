#!/usr/bin/env python3
"""Build the read-only target evidence index from the pinned miRVerified v4 CSV."""

import argparse
from collections import Counter
import csv
import hashlib
from io import StringIO
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory


SOURCE_ROWS = 1913
SOURCE_SHA256 = "ba51e0d2c550a44d0f01704bc58196d4868c6a7666044faa1d9d67e3ac3fa2f8"
SOURCE = {
    "name": "miRVerified",
    "version": "v4",
    "doi": "10.5281/zenodo.19744622",
    "url": "https://zenodo.org/records/19744622",
    "file": "miRVerified_2026_v4.csv",
    "sha256": SOURCE_SHA256,
    "md5": "9cf63139dd8fcb66c3d327394e1b43a1",
    "authors": ["Lacey Haddon", "Lara K. Mahal", "Hosna Jabbari"],
    "license": "CC BY 4.0",
    "licenseUrl": "https://creativecommons.org/licenses/by/4.0/",
    "articleDoi": "10.1038/s41597-026-07392-z",
    "species": "Homo sapiens",
    "assembly": "GRCh38",
    "adaptation": (
        "MultiSAID selected metadata fields, trimmed whitespace, split PMID lists, "
        "and grouped reported target labels by Ensembl gene ID within each case-insensitive mature name. "
        "Source labels, experimental contexts, and reported hg38 location strings are retained. "
        "Excluded source rows are recorded in the summary."
    ),
}
REQUIRED = {
    "miRNA", "RNACentral ID", "Target Gene", "Ensembl ID", "Species", "Cell Type", "Regulation",
    "PMID", "Seed pattern", "Genomic Location (hg38)", "Notes",
}
RNA_ID = re.compile(r"URS[A-F0-9]{10}_9606")
MATURE = re.compile(r"hsa-[A-Za-z0-9][A-Za-z0-9_-]*")
GENE_ID = re.compile(r"ENSG[0-9]{11}")
REPORTED_GENE = re.compile(r"[A-Z][A-Z0-9]*(?:[-.][A-Z0-9]+)*(?:_[0-9]+)?")
PMID = re.compile(r"[1-9][0-9]{0,7}")
POSITION = r"(?:[1-9][0-9]*|[1-9][0-9]{0,2}(?:,[0-9]{3})+)"
SITE = re.compile(rf"chr(?:[1-9]|1[0-9]|2[0-2]|X|Y|M):({POSITION})-({POSITION})")

# RNAcentral identifies these source IDs as the other mature entries listed here.
MATURE_CONFLICTS = {
    ("hsa-let-7c-5p", "URS000060A34C_9606"): "hsa-let-7c-3p",
    ("hsa-let-7g-5p", "URS000029979D_9606"): "hsa-let-7g-3p",
    ("hsa-let-7g-5p", "URS00000A07C1_9606"): "hsa-let-7d-5p",
}
EXCLUSIONS = {
    "mature_identity_conflict": "The RNAcentral identifier belongs to a different human mature miRNA.",
    "target_identity_conflict": "The reported target symbol disagrees with the Ensembl gene identifier.",
    "source_orientation_warning": "The source flags the miRNA orientation as incorrect.",
    "invalid_site": "The source location does not identify an ordered hg38 chromosome interval.",
}


def read_rows(csv_path):
    content = csv_path.read_bytes()
    if hashlib.sha256(content).hexdigest() != SOURCE_SHA256:
        raise ValueError("Expected the pinned miRVerified v4 CSV")
    reader = csv.DictReader(StringIO(content.decode("utf-8-sig"), newline=""), strict=True)
    if not reader.fieldnames or not REQUIRED.issubset(reader.fieldnames):
        raise ValueError("The source CSV is missing required columns")
    rows = list(reader)
    if len(rows) != SOURCE_ROWS:
        raise ValueError(f"Expected {SOURCE_ROWS} source rows, found {len(rows)}")
    return rows


def valid_site(site):
    match = SITE.fullmatch(site)
    if match is None:
        return False
    start, end = (int(value.replace(",", "")) for value in match.groups())
    return start < end


def exclusion(row, name, rna, gene, reported_target):
    identity = MATURE_CONFLICTS.get((name, rna))
    if identity:
        return {"reason": "mature_identity_conflict", "referenceName": identity,
                "referenceUrl": f"https://rnacentral.org/rna/{rna.removesuffix('_9606')}/9606"}
    if (reported_target, gene) == ("SPP1", "ENSG00000066336"):
        return {"reason": "target_identity_conflict", "referenceSymbol": "SPI1",
                "referenceUrl": "https://www.ensembl.org/Homo_sapiens/Gene/Summary?g=ENSG00000066336"}
    if row["Notes"] == "*miRNA given in wrong orientation":
        return {"reason": "source_orientation_warning"}
    if not valid_site(row["Genomic Location (hg38)"]):
        return {"reason": "invalid_site"}
    return None


def build(csv_path):
    profiles = {}
    gene_symbols = {}
    exclusions = []
    indexed = 0
    for source_row, fields in enumerate(read_rows(csv_path), start=2):
        row = {key: fields[key].strip() for key in REQUIRED}
        name, rna, gene, reported = (row[key] for key in ("miRNA", "RNACentral ID", "Ensembl ID", "Target Gene"))
        key = name.lower()
        pmids = [value.strip() for value in row["PMID"].split(",")]
        if (row["Species"] != SOURCE["species"] or not MATURE.fullmatch(name) or not RNA_ID.fullmatch(rna)
                or not GENE_ID.fullmatch(gene) or not REPORTED_GENE.fullmatch(reported)
                or row["Regulation"] not in {"Down", "Up"} or row["Seed pattern"] not in {"Canonical", "Non-canonical"}
                or not all(PMID.fullmatch(value) for value in pmids)):
            raise ValueError(f"Unexpected evidence metadata at source row {source_row}")
        rejected = exclusion(row, key, rna, gene, reported)
        if rejected:
            exclusions.append({"sourceRow": source_row, "name": name, "rnaCentral": rna,
                               "reportedTarget": reported, "id": gene, "pmids": pmids, **rejected})
            continue
        if row["Notes"]:
            raise ValueError(f"Unexpected source note at row {source_row}")

        profile = profiles.setdefault(key, {"name": name, "rnaCentral": rna, "targets": {}})
        if profile["rnaCentral"] != rna:
            raise ValueError(f"Conflicting source mature identities for {name}")
        symbol = re.sub(r"_[0-9]+$", "", reported)
        if gene_symbols.setdefault(gene, symbol) != symbol:
            raise ValueError(f"Conflicting reported target symbols for {gene}")
        target = profile["targets"].setdefault(gene, {"id": gene, "symbol": symbol, "evidence": []})
        target["evidence"].append({
            "sourceRow": source_row,
            "reportedMature": name,
            "reportedTarget": reported,
            "cellType": row["Cell Type"],
            "regulation": row["Regulation"],
            "pmids": pmids,
            "seedPattern": row["Seed pattern"],
            "site": row["Genomic Location (hg38)"],
        })
        indexed += 1

    for profile in profiles.values():
        profile["targets"] = sorted(profile["targets"].values(), key=lambda target: (target["symbol"], target["id"]))
    by_reason = Counter(item["reason"] for item in exclusions)
    return {
        "schema": 1,
        "source": SOURCE,
        "summary": {
            "sourceRows": SOURCE_ROWS,
            "indexedRows": indexed,
            "excludedRows": len(exclusions),
            "matureProfiles": len(profiles),
            "distinctTargetGenes": len(gene_symbols),
            "profileTargetPairs": sum(len(profile["targets"]) for profile in profiles.values()),
            "exclusionReasons": {key: {"count": by_reason[key], "description": detail}
                                 for key, detail in EXCLUSIONS.items()},
            "exclusions": exclusions,
        },
        "profiles": dict(sorted(profiles.items())),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", type=Path, help="Pinned miRVerified_2026_v4.csv")
    parser.add_argument("output", type=Path, help="Destination JSON file")
    args = parser.parse_args()
    if args.csv.resolve() == args.output.resolve():
        parser.error("CSV input and JSON output must differ")
    evidence = build(args.csv)
    body = (json.dumps(evidence, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n").encode("utf-8")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=args.output.parent) as temporary:
        staged = Path(temporary) / args.output.name
        staged.write_bytes(body)
        staged.replace(args.output)
    summary = evidence["summary"]
    print(f"Indexed {summary['indexedRows']} of {summary['sourceRows']} rows in {summary['matureProfiles']} mature profiles")
    print(f"SHA-256 {hashlib.sha256(body).hexdigest()}")


if __name__ == "__main__":
    main()
