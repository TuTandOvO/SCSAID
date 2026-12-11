"""Prepare an offline overlap candidate from the checksum-pinned public Histone supplement."""

import argparse
from bisect import bisect_right
from collections import defaultdict
import csv
import gzip
from hashlib import sha256
import io
from itertools import chain
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory

import numpy as np

from .overlap import Overlap

RELEASE = "histone-20261208-v1"
PUBLIC_ROOT = f"https://skin-multisaid.com/data/{RELEASE}/"
CATALOG_URL = "https://skin-multisaid.com/api/review/chromatin/catalog"
MANIFEST_HASH = "baf8324bbf5eb1087164f081d76236c74a52933c620cce56be92d6b57ba3ea28"
CATALOG_HASH = "1174c3d3b5ef20d9c921d3db8cecc8c6ecad9f858b6de19a626cab6145b4d8b5"
LIBRARY_LABELS = {
    "GSM7074767": "Healthy 1", "GSM7074768": "Healthy 2", "GSM7074769": "HS 1",
    "GSM7074770": "HS 2", "GSM7074771": "HS 3",
}
LIBRARIES = frozenset(LIBRARY_LABELS)


def checksum(path):
    with path.open("rb") as stream:
        h = sha256()
        for chunk in iter(lambda: stream.read(2**20), b""):
            h.update(chunk)
    return h.hexdigest()


def source_records(source):
    manifest = source / "manifest.tsv"
    catalog = source / "catalog.json"
    if checksum(manifest) != MANIFEST_HASH or checksum(catalog) != CATALOG_HASH:
        raise ValueError("Expected the frozen public supplement and experiment catalog")
    with manifest.open() as stream:
        published = list(csv.DictReader(stream, delimiter="\t"))
    experiments = json.loads(catalog.read_text())
    records = {}
    for gsm in sorted(LIBRARIES):
        filename = f"{gsm}.native.bed"
        row, = [entry for entry in published if entry["file"] == filename]
        exp, = [entry for entry in experiments["experiments"] if entry["replicates"] == [gsm]]
        identity = exp["study"], exp["assembly"], exp["assay"], exp["target"]
        if (
            row["url"] != PUBLIC_ROOT + filename
            or row["study"] != exp["study"]
            or identity != ("GSE226425", "GRCh38", "CUTRUN", "H3K27ac")
            or not re.fullmatch("[0-9a-f]{64}", row["sha256"])
        ):
            raise ValueError(f"Invalid public source or experiment identity: {gsm}")
        records[gsm] = {
            "id": exp["id"], "module": "Histone", "study": exp["study"], "assembly": exp["assembly"],
            "target": exp["target"], "assay": exp["assay"], "libraries": [gsm],
            "label": f"{LIBRARY_LABELS[gsm]} · {gsm}",
            "source": filename, "source_url": row["url"], "source_bytes": int(row["bytes"]),
            "sha256": row["sha256"], "version": "Corrected MACS2 peaks, public December 8 supplement",
            "status": "HOLD",
        }
    return records, experiments["chromosomes"]["GRCh38"]


def read_bed(path, record, chromosomes):
    if path.stat().st_size != record["source_bytes"] or checksum(path) != record["sha256"]:
        raise ValueError(f"Public BED size or checksum mismatch: {path.name}")
    by_chrom = defaultdict(list)
    with path.open() as stream:
        for number, line in enumerate(stream, 1):
            fields = line.rstrip("\n").split("\t")
            if len(fields) < 3 or fields[0] not in chromosomes:
                raise ValueError(f"Unknown BED chromosome or malformed row {number}: {path.name}")
            chrom, lo, hi = fields[:3]
            start, end = int(lo), int(hi)
            if not 0 <= start < end <= chromosomes[chrom]:
                raise ValueError(f"BED coordinates outside the frozen assembly at row {number}: {path.name}")
            by_chrom[chrom].append((start, end))
    if not by_chrom:
        raise ValueError(f"Empty public peak set: {path.name}")
    return {chrom: np.array(rows, dtype=np.int64) for chrom, rows in by_chrom.items()}


class PublicPeakOverlap(Overlap):
    """Use the existing comparison, pagination and export with public BEDs as its only input."""

    def __init__(self, source, libraries=None):
        source_index, self.chromosomes = source_records(source)
        if libraries is None:
            libraries = [gsm for gsm, row in source_index.items() if (source / row["source"]).is_file()]
            if len(libraries) < 2:
                raise ValueError("Stage at least two corrected public peak BED files for the preview")
        elif not 2 <= len(libraries) <= 4 or len(set(libraries)) != len(libraries):
            raise ValueError("Select two to four distinct corrected public libraries")
        if any(gsm not in source_index for gsm in libraries):
            raise ValueError("Unknown corrected public library")
        selected = [source_index[gsm] for gsm in libraries]
        if len({row["assembly"] for row in selected}) != 1:
            raise ValueError("Public peak sets must share an assembly")
        self.records = {row["id"]: row for row in selected}
        self._public_beds = {
            row["id"]: read_bed(source / row["source"], row, self.chromosomes)
            for row in selected
        }

    def _peaks(self, key):
        return self._public_beds[key]


def merged(intervals):
    # Independent union algorithm used exclusively for validation.
    result = []
    for start, end in sorted(intervals):
        if not result or result[-1][1] < start:
            result.append((start, end))
        elif result[-1][1] < end:
            result[-1] = result[-1][0], end
    return result


def shared_bases(left, right):
    count = 0
    i = j = 0
    while i < len(left) and j < len(right):
        start = max(left[i][0], right[j][0])
        end = min(left[i][1], right[j][1])
        if start < end:
            count += end - start
        if left[i][1] < right[j][1]:
            i += 1
        else:
            j += 1
    return count


def independent_validate(report, beds):
    raw = [{chrom: [tuple(row) for row in rows.tolist()] for chrom, rows in bed.items()} for bed in beds]
    unions = [{chrom: merged(rows) for chrom, rows in bed.items()} for bed in raw]
    coverage = [sum(end - start for rows in union.values() for start, end in rows) for union in unions]
    if len(report["sets"]) != len(raw):
        raise ValueError("Independent readback requires the same set order and count")
    fit_rows = []
    for index, (summary, bed) in enumerate(zip(report["sets"], raw)):
        unique = count = 0
        for chrom, rows in bed.items():
            others = merged(chain.from_iterable(
                candidate.get(chrom, []) for i, candidate in enumerate(unions) if i != index
            ))
            ends = [end for _, end in others]
            count += len(rows)
            for start, end in rows:
                at = bisect_right(ends, start)
                unique += at == len(others) or others[at][0] >= end
        if (summary["peaks"], summary["unique_peaks"], summary["shared_peaks"], summary["covered_bp"]) != (
            count, unique, count - unique, coverage[index]
        ):
            raise ValueError("Independent native peak and coverage readback disagrees")
        fit_rows.append({"id": summary["id"], "peak_rows": count, "covered_bp": coverage[index],
                         "unique_peaks": unique, "shared_peaks": count - unique})

    pairs = []
    for i, left in enumerate(unions):
        for j, right in enumerate(unions[i + 1:], i + 1):
            shared = sum(shared_bases(left[chrom], right[chrom]) for chrom in left.keys() & right.keys())
            union = coverage[i] + coverage[j] - shared
            exact = sum(row["bp"] for row in report["intersections"] if set(row["sets"]) >= {i + 1, j + 1})
            if shared != exact or report["jaccard"][i][j] != shared / union or report["jaccard"][j][i] != shared / union:
                raise ValueError("Independent shared-base and Jaccard readback disagrees")
            pairs.append({"sets": [i + 1, j + 1], "shared_bp": shared, "union_bp": union, "jaccard": shared / union})

    all_contigs = set().union(*(set(bed) for bed in unions))
    union_bp = sum(end - start for chrom in all_contigs for start, end in merged(chain.from_iterable(
        bed.get(chrom, []) for bed in unions
    )))
    if sum(row["bp"] for row in report["intersections"]) != union_bp:
        raise ValueError("Independent all-set union readback disagrees")
    return {"method": "Python interval union, binary-search occupancy, and two-pointer intersection",
            "sets": fit_rows, "pairs": pairs, "all_set_union_bp": union_bp}


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n")


def build(source, output, libraries):
    if output.exists():
        raise FileExistsError(output)
    viewer = PublicPeakOverlap(source, libraries)
    ids = list(viewer.records)
    options = {"sets": ",".join(ids)}
    comparison = viewer.query("Histone", options)
    readback = independent_validate(comparison, [viewer._peaks(key) for key in ids])
    with TemporaryDirectory(prefix=".histone-overlap-", dir=output.parent) as work:
        ready = Path(work)
        write_json(ready / "catalog.json", {"overlap": viewer.catalog()})
        write_json(ready / "comparison.json", comparison)
        write_json(ready / "independent-readback.json", readback)
        columns, rows = viewer.export("Histone", options)
        exported = 0
        with (ready / "membership.tsv.gz").open("wb") as stream:
            with gzip.GzipFile(fileobj=stream, mode="wb", mtime=0) as compressed:
                with io.TextIOWrapper(compressed, encoding="utf-8", newline="") as text:
                    writer = csv.DictWriter(text, fieldnames=columns, delimiter="\t", lineterminator="\n")
                    writer.writeheader()
                    for row in rows:
                        writer.writerow(row)
                        exported += 1
        if exported != comparison["total"]:
            raise ValueError("Membership export length disagrees with the comparison")
        receipt = {
            "schema": "multisaid-histone-public-overlap-candidate-v1",
            "release_eligible": False, "scientific_status": "HOLD",
            "source_release": RELEASE, "coordinate_system": "BED0 half-open",
            "manifest_url": PUBLIC_ROOT + "manifest.tsv", "manifest_sha256": MANIFEST_HASH,
            "catalog_url": CATALOG_URL, "catalog_sha256": CATALOG_HASH,
            "libraries": list(libraries), "sets": viewer.catalog(),
            "results": {file.name: checksum(file) for file in sorted(ready.iterdir())},
        }
        write_json(ready / "candidate-receipt.json", receipt)
        output.mkdir()
        for file in sorted(ready.iterdir(), key=lambda file: file.name == "candidate-receipt.json"):
            file.rename(output / file.name)
    return readback


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Frozen public manifest.tsv, catalog.json, and selected BED files")
    parser.add_argument("output", type=Path, help="New offline candidate directory")
    parser.add_argument("libraries", nargs="+", choices=sorted(LIBRARIES))
    args = parser.parse_args()
    print(json.dumps(build(args.source, args.output, args.libraries), allow_nan=False))


if __name__ == "__main__":
    main()
