"""Freeze a verified GSE312129 count directory and the fixed pilot references for chromVAR."""
import argparse
import csv
import json
from pathlib import Path

from ssc1_fragment_counts import LIBRARIES, SOURCE_REFERENCE, axes, digest
from ssc1_fragment_verify import check_totals, matrix, read_counts

REFERENCE = {
    "fasta": ("genome.fa", "fb7421217e7058120cd60a5277445198e8deef2dff1edc46cd1e98b31fe64cbb"),
    "fasta_index": ("genome.fa.fai", "24bf2065650006f4d8e08897dcae433d50addcd7f342e566bbc6fd9145f64798"),
    "pfm": ("motifs.pfm", "4005b5449ba07d9b58495f51143186e7e3959efd0ad670770fbddf57bf941e8f"),
}


def reference_files(root):
    files = {}
    for key, (name, pin) in REFERENCE.items():
        path = root / "inputs" / name
        if not path.resolve().is_relative_to(root.resolve()) or digest(path) != pin:
            raise ValueError(f"Unexpected reference file: {name}")
        files[key] = dict(path=str(path.relative_to(root)), sha256=pin)
    return files


def sidecar(path, expected):
    with path.open(newline="") as stream:
        rows = csv.reader(stream, delimiter="\t")
        if any(next(rows, None) != row for row in expected) or next(rows, None) is not None:
            raise ValueError(f"Unexpected annotation or axis in {path.name}")


def freeze(root, native, library, recount, pin):
    spec = LIBRARIES[library]
    if digest(recount) != pin:
        raise ValueError("Unexpected independent replay report")
    evidence = json.loads(recount.read_text())
    counts = root / "counts"
    ids, _, peaks, intervals = axes(native, library)
    fragments, receipt = read_counts(native, counts, library, spec.fragment_sha, ids, peaks)
    insertions = matrix(native, ids, peaks)
    if check_totals(receipt, library, evidence["totals"], fragments, insertions) != evidence:
        raise ValueError("Independent replay does not describe the selected counts")
    paths = {key: counts / f"{library}-{suffix}" for key, suffix in
             (("h5ad", "fragment-counts.h5ad"), ("peaks", "peaks.tsv"), ("cells", "cells.tsv"))}
    if any(not path.resolve().is_relative_to(root.resolve()) for path in paths.values()):
        raise ValueError("Count files must be in the working directory")
    sidecar(paths["cells"], [["cell_id", "dataset", "assembly", "qc_pass"]] +
            [[cell, spec.dataset, "GRCh38", "1"] for cell in ids])
    sidecar(paths["peaks"], [["peak_id", "chrom", "start0", "end0"]] +
            [[peaks[i], chrom, str(start), str(end)] for chrom, start, end, i in intervals])
    files = {k: dict(path=str(f.relative_to(root)), sha256=receipt["files"][f.name]) for k, f in paths.items()}
    files.update(reference_files(root))
    name = library.upper().replace("SSC", "SSc")
    qc = ("archived per-cell depth and TSS QC with singlet calls" if spec.per_cell_qc else
          "archived depth and TSS QC and removal of predicted doublets")
    result = dict(
        schema="multisaid-chromvar-input-v1", mode="native", dataset=spec.dataset,
        assembly="GRCh38", count_unit="fragments",
        count_provenance=(
            f"{spec.source.split('_')[0]} {name} Cell Ranger ARC {spec.pipeline.split('-')[-1]} fragments on V8 "
            f"{spec.accession} native peaks. One contribution per deduplicated row per overlapping BED0 peak. "
            "PCR support is excluded. Require a complete archive verified against fragment-counts-receipt.json. "
            f"Receipt SHA256 {digest(counts / 'fragment-counts-receipt.json')}"),
        qc_provenance=(f"V8 {spec.accession} after {qc}. All {len(ids)} retained barcodes. "
                       "Additional thresholds below are specific to this exploratory internal run."),
        reference_release=f"Cell Ranger ARC GRCh38 2020-A, plain FASTA SHA1 {SOURCE_REFERENCE}",
        motif_release=f"JASPAR 2026 CORE vertebrates non-redundant, 1019 profiles, SHA256 {REFERENCE['pfm'][1]}",
        parameters=dict(min_cell_fragments=100, min_peak_fragments=10, min_motif_peaks=50, seed=312129),
        scientific_status="HOLD", release_eligible=False, files=files,
    )
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("native", type=Path)
    parser.add_argument("library", choices=LIBRARIES)
    parser.add_argument("recount", type=Path)
    parser.add_argument("recount_sha256")
    args = parser.parse_args()
    document = freeze(args.root, args.native, args.library, args.recount, args.recount_sha256)
    output = args.root / "receipt.json"
    with output.open("x") as handle:
        handle.write(json.dumps(document, indent=2, allow_nan=False) + "\n")
    print(digest(output))
