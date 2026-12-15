"""Check the first megabase of deposited HC2/HC3 ATAC fragments against native counts."""
import argparse
import gzip
import json
from bisect import bisect_right
from pathlib import Path

import h5py
import numpy as np

if __package__:
    from .cicero_hc_inputs import MANIFEST, SOURCE, digest, matrix, require, strings, verify_source
else:
    from cicero_hc_inputs import MANIFEST, SOURCE, digest, matrix, require, strings, verify_source

PREFIX = {
    "HC2": ("GSM9338166", "caffba13a3030db7bd88c2e3ae85ce4c9a2c9dfe9aec9a5b0cfb1db366e1ce8b"),
    "HC3": ("GSM9338168", "4f0fa8a9f74a85c73ca210b15ebc745a4a6a88698cba74517bc25c9236920700"),
}
REFERENCE = "b6f131840f9f337e7b858c3d1e89d7ce0321b243"
STOP = 1_000_000


def recount(lines, intervals, barcodes, stop):
    """Use both reported cut coordinates once per fragment, irrespective of support."""
    starts = [a for a, _ in intervals]
    cells = {barcode: i for i, barcode in enumerate(barcodes)}
    require(len(cells) == len(barcodes) and len(cells) > 0, "Ambiguous barcodes")
    require(intervals and all(0 <= a < b <= stop for a, b in intervals) and
            all(b <= a for (_, b), (a, _) in zip(intervals, intervals[1:])), "Invalid peak axis")
    counts = np.zeros((len(cells), len(intervals)), dtype=np.int64)
    previous, reference, seen = -1, None, set()
    for line in lines:
        if line.startswith("#"):
            require(previous == -1, "Unexpected second header")
            if line.startswith("# reference_fasta_hash="):
                require(reference is None, "Ambiguous reference")
                reference = line.strip().split("=", 1)[1]
            continue
        chrom, a, b, barcode, support = line.split()
        a, b = int(a), int(b)
        require(reference == REFERENCE and chrom == "chr1" and 0 <= a < b and
                a >= previous and int(support) >= 1, "Invalid fragment or reference")
        # Only complete windows count. A short prefix must contain a sentinel row.
        if a >= stop:
            return counts
        if a != previous:
            seen.clear()
        previous = a
        if barcode not in cells:
            continue
        key = (b, barcode)
        require(key not in seen, "Duplicate retained fragment")
        seen.add(key)
        for pos in (a, b):
            col = bisect_right(starts, pos) - 1
            if col >= 0 and pos < intervals[col][1]:
                counts[cells[barcode], col] += 1
    raise ValueError("Incomplete interval")


def compare_window(x, peaks, barcodes, prefix):
    selected = []
    for i, peak in enumerate(peaks):
        chrom, span = peak.split(":")
        a, b = map(int, span.split("-"))
        if chrom == "chr1" and b <= STOP:
            selected.append(((a, b), i))
    selected.sort()
    intervals = [pair for pair, i in selected]
    expected = x[:, [i for pair, i in selected]].toarray()
    with gzip.open(prefix, "rt") as stream:
        actual = recount(stream, intervals, barcodes, STOP)
    return expected, actual


def audit(root, donor):
    accession, geo_pin = SOURCE[donor]
    source, pin = PREFIX[donor]
    manifest = root / "atac.json"
    require(digest(manifest) == MANIFEST, "Unexpected release")
    path = f"native/human/GSE312129/{accession}.h5ad"
    entry, = [x for x in json.loads(manifest.read_text())["artifacts"] if x["path"] == path]
    native = root / path
    geo = root / "geo" / f"{accession}_{donor}_filtered_feature_bc_matrix.h5"
    prefix = root / "fragment_sources" / f"{source}.first"
    require(digest(native) == entry["sha256"] and digest(geo) == geo_pin, "Matrix drift")
    require(prefix.stat().st_size == 2**20 and digest(prefix) == pin, "Fragment prefix drift")
    with h5py.File(native, "r") as h:
        require(h["uns/multisaid_atac_release/assembly"].asstr()[()] == "hg38", "Wrong assembly")
        barcodes, peaks = strings(h["obs/source_barcode"]), strings(h["var/_index"])
        x = matrix(h["X"], (len(barcodes), len(peaks)))
    verify_source(geo, x, barcodes, peaks)
    expected, actual = compare_window(x, peaks, barcodes, prefix)
    changed = actual != expected
    return dict(donor=donor, matrix=accession, fragments=source, full_matrix_matches_geo=True,
                cells=len(barcodes), peaks=expected.shape[1], native_insertions=int(expected.sum()),
                fragment_insertions=int(actual.sum()), changed_cells=int(changed.any(axis=1).sum()),
                higher_entries=int((actual > expected).sum()), lower_entries=int((actual < expected).sum()),
                prefix_matches=not changed.any(), scientific_status="HOLD", release_eligible=False)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inputs", type=Path)
    args = parser.parse_args()
    results = [audit(args.inputs, donor) for donor in PREFIX]
    print(json.dumps({"interval": f"chr1:0-{STOP}", "checks": results}, indent=2))
    if not all(r["prefix_matches"] for r in results):
        raise SystemExit("Fragment discordance. Do not substitute these inputs for the deposited matrices.")
