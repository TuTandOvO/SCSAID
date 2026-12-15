"""Prepare a frozen SSc1 fragment-count H5AD for the offline chromVAR pilot."""

import argparse
import csv
import gzip
import hashlib
import json
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

import h5py
import numpy as np
from scipy import sparse

DATASET = "human:GSE312129:GSM9338143"
NATIVE_SHA = "fc26936fb64787895b27cc25005d239278c907fee7576b9b254d9858b20b3b8f"
FRAGMENT_BYTES = 2_504_226_756
FRAGMENT_SHA = "02287eaccbf0404b88883f9d700578c7e04f49bd5df92ae9aec687c7e9deb95a"
FRAGMENT_URL = (
    "https://ftp.ncbi.nlm.nih.gov/geo/samples/GSM9338nnn/GSM9338144/"
    "suppl/GSM9338144_SSC1_atac_fragments.tsv.gz"
)
SOURCE_REFERENCE = "b6f131840f9f337e7b858c3d1e89d7ce0321b243"


def digest(path):
    sha = hashlib.sha256()
    with path.open("rb") as stream:
        for data in iter(lambda: stream.read(2**20), b""):
            sha.update(data)
    return sha.hexdigest()


def axes(native):
    if digest(native) != NATIVE_SHA:
        raise ValueError("Expected the frozen GSM9338143 MultiSAID V8 H5AD")
    with h5py.File(native) as handle:
        ids = handle["obs/_index"].asstr()[:]
        barcodes = handle["obs/source_barcode"].asstr()[:]
        peaks = handle["var/_index"].asstr()[:]
        release = handle["uns/multisaid_atac_release"]
        cells_before = release["cells_before_doublet_filter"][()]
        removed = release["predicted_doublets_removed"][()]
        group = handle["obs/qc_doublet_call"]
        categories = group["categories"].asstr()[:]
        codes = group["codes"][:]
        if (codes.shape != ids.shape or codes.dtype.kind not in "iu"
                or np.any((codes < 0) | (codes >= len(categories)))):
            raise ValueError("Missing or invalid native doublet call code")
        calls = categories[codes]
        if (
            (len(ids), len(peaks)) != (5_299, 62_956)
            or len(set(barcodes)) != len(ids)
            or len(set(peaks)) != len(peaks)
            or any(cell != "GSM9338143::" + barcode for cell, barcode in zip(ids, barcodes))
            or any(call != "singlet" for call in calls)
            or release["assembly"].asstr()[()] != "hg38"
            or int(cells_before - removed) != len(ids)
        ):
            raise ValueError("Unexpected native SSc1 QC or matrix axis")
        intervals = []
        for index, peak in enumerate(peaks):
            match = re.fullmatch(r"([A-Za-z0-9_.-]+):([0-9]+)-([0-9]+)", peak)
            if not match:
                raise ValueError("Invalid BED0 native peak name")
            chrom, start, end = match.groups()
            intervals.append((chrom, int(start), int(end), index))
        if not (
            np.array_equal([row[1] for row in intervals], handle["var/start"][:])
            and np.array_equal([row[2] for row in intervals], handle["var/end"][:])
        ):
            raise ValueError("Native peak names and coordinate fields disagree")
    return ids, barcodes, peaks, intervals


def verify_fragments(file, expected):
    if expected != FRAGMENT_SHA or file.stat().st_size != FRAGMENT_BYTES or digest(file) != expected:
        raise ValueError("Expected full official fragment size and the separately recorded SHA-256")
    fields = {}
    with gzip.open(file, "rt") as stream:
        for line in stream:
            if not line.startswith("#"):
                break
            key, sep, value = line[1:].strip().partition("=")
            if sep:
                fields[key] = value
    if (fields.get("pipeline_version"), fields.get("reference_version"), fields.get("reference_fasta_hash")) != (
        "cellranger-arc-2.0.0", "2020-A", SOURCE_REFERENCE
    ):
        raise ValueError("Unexpected Cell Ranger ARC 2.0.0 GRCh38-2020-A provenance")


def tally(counter, fragments, barcodes, intervals, temporary):
    peaks_file = temporary / "counter-peaks.tsv"
    barcodes_file = temporary / "counter-barcodes.tsv"
    counts_file = temporary / "counter-counts.tsv"
    with peaks_file.open("w") as stream:
        csv.writer(stream, delimiter="\t", lineterminator="\n").writerows(intervals)
    with barcodes_file.open("w") as stream:
        stream.write("\n".join(barcodes) + "\n")
    process = subprocess.run(
        [counter.resolve(), fragments, peaks_file, barcodes_file, counts_file], check=True,
        stdout=subprocess.PIPE, text=True,
    )
    summary = {key: int(value) for key, value in (line.split("\t") for line in process.stdout.splitlines())}
    records = np.loadtxt(counts_file, dtype=np.int64, ndmin=2)
    if records.shape[1] != 3 or np.any(records[:, 2] <= 0):
        raise ValueError("Expected positive sparse fragment contributions")
    shape = (len(barcodes), len(intervals))
    counts = sparse.coo_matrix((records[:, 2], (records[:, 0], records[:, 1])), shape=shape).tocsr()
    if (
        counts.nnz != len(records)
        or counts.sum(dtype=np.int64) != summary["peak_fragment_assignments"]
        or summary["retained_fragment_barcodes_seen"] != len(barcodes)
        or np.any(np.asarray(counts.sum(axis=1)).ravel() <= 0)
    ):
        raise ValueError("Sparse totals or retained barcode readback disagree")
    for file in (peaks_file, barcodes_file, counts_file):
        file.unlink()
    return counts, summary


def direct_readback(fragments, barcodes, intervals, matrix):
    # Count every retained barcode independently for three complete chr1 peaks.
    probes = sorted((start, end, index) for chrom, start, end, index in intervals if chrom == "chr1")[:3]
    if len(probes) != 3:
        raise ValueError("Missing independent chr1 readback peaks")
    found_chromosome = False
    stop = max(end for _, end, _ in probes)
    by_barcode = {barcode: index for index, barcode in enumerate(barcodes)}
    recomputed = np.zeros((len(barcodes), len(probes)), dtype=np.int64)
    with gzip.open(fragments, "rt") as stream:
        for line in stream:
            if line.startswith("#"):
                continue
            chrom, start, end, barcode, _support = line.rstrip("\n").split("\t")
            if chrom != "chr1":
                if found_chromosome:
                    break
                continue
            found_chromosome = True
            start, end = int(start), int(end)
            if start >= stop:
                break
            cell = by_barcode.get(barcode)
            if cell is None:
                continue
            for column, (lo, hi, _index) in enumerate(probes):
                if start < hi and end > lo:
                    recomputed[cell, column] += 1
    indices = [index for _, _, index in probes]
    if not np.array_equal(recomputed, matrix[:, indices].toarray()) or not np.all(recomputed.sum(axis=0)):
        raise ValueError("Independent raw fragment count readback disagrees")
    return [{"peak_row": index, "fragments": int(total)} for index, total in zip(indices, recomputed.sum(axis=0))]


def archive(native, fragments, expected, counter, output):
    verify_fragments(fragments, expected)
    ids, barcodes, peaks, intervals = axes(native)
    output.mkdir()
    temporary = Path(tempfile.mkdtemp(prefix=".prepare-", dir=output))
    try:
        matrix, summary = tally(counter, fragments, barcodes, intervals, temporary)
        readback = direct_readback(fragments, barcodes, intervals, matrix)
        h5ad = temporary / "ssc1-fragment-counts.h5ad"
        string = h5py.string_dtype("utf-8")
        with h5py.File(h5ad, "x") as handle:
            handle.attrs["encoding-type"] = "anndata"
            handle.attrs["encoding-version"] = "0.1.0"
            section = handle.create_group("X")
            section.attrs["shape"] = matrix.shape
            section.attrs["encoding-type"] = "csr_matrix"
            section.attrs["encoding-version"] = "0.1.0"
            for key in ("data", "indices", "indptr"):
                section.create_dataset(key, data=getattr(matrix, key), compression="gzip")
            for key, axis in (("obs", ids), ("var", peaks)):
                frame = handle.create_group(key)
                frame.attrs["_index"] = "_index"
                frame.attrs["column-order"] = np.array([], dtype=string)
                frame.attrs["encoding-type"] = "dataframe"
                frame.attrs["encoding-version"] = "0.2.0"
                index = frame.create_dataset("_index", data=axis, dtype=string)
                index.attrs["encoding-type"] = "string-array"
                index.attrs["encoding-version"] = "0.2.0"
        for filename, columns, rows in (
            ("ssc1-peaks.tsv", ("peak_id", "chrom", "start0", "end0"),
             ((peaks[index], chrom, start, end) for chrom, start, end, index in intervals)),
            ("ssc1-cells.tsv", ("cell_id", "dataset", "assembly", "qc_pass"),
             ((cell, DATASET, "GRCh38", 1) for cell in ids)),
        ):
            with (temporary / filename).open("w") as stream:
                writer = csv.writer(stream, delimiter="\t", lineterminator="\n")
                writer.writerow(columns)
                writer.writerows(rows)
        receipt = {
            "schema": "multisaid-ssc1-fragment-counts-v1", "dataset": DATASET,
            "candidate_only": True, "scientific_status": "HOLD", "count_unit": "fragments",
            "count_method": "One deduplicated fragment row per overlapping half-open native peak",
            "fragment_source": FRAGMENT_URL, "fragment_bytes": FRAGMENT_BYTES,
            "fragment_sha256": expected, "fragment_reference_fasta_hash": SOURCE_REFERENCE,
            "original_native_matrix_sha256": NATIVE_SHA, "counter_executable_sha256": digest(counter),
            "counter_source_sha256": digest(Path(__file__).with_name("ssc1_fragment_counter.cpp")),
            "matrix_shape": list(matrix.shape), "output_nonzeros": matrix.nnz, "counts": summary,
            "independent_chr1_readback": readback,
            "files": {file.name: digest(file) for file in temporary.iterdir()},
        }
        for file in temporary.iterdir():
            file.rename(output / file.name)
        temporary.rmdir()
        (output / "fragment-counts-receipt.json").write_text(json.dumps(receipt, indent=2, allow_nan=False) + "\n")
    except BaseException:
        shutil.rmtree(output)
        raise
    return receipt


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("native", type=Path)
    parser.add_argument("fragments", type=Path)
    parser.add_argument("fragment_sha256")
    parser.add_argument("counter", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    print(json.dumps(archive(args.native, args.fragments, args.fragment_sha256, args.counter, args.output)))


if __name__ == "__main__":
    main()
