"""Prepare frozen GSE312129 fragment-count H5ADs for the offline chromVAR pilot."""

import argparse
import csv
import gzip
import hashlib
import json
import re
import shutil
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path

import h5py
import numpy as np
from scipy import sparse

SOURCE_REFERENCE = "b6f131840f9f337e7b858c3d1e89d7ce0321b243"


@dataclass(frozen=True)
class Library:
    accession: str
    source: str
    pipeline: str
    native_sha: str
    fragment_sha: str
    size: int
    shape: tuple
    insertion_nnz: int
    insertions: int
    per_cell_qc: bool = False

    @property
    def dataset(self):
        return "human:GSE312129:" + self.accession

    @property
    def url(self):
        gsm = self.source.split("_")[0]
        return (f"https://ftp.ncbi.nlm.nih.gov/geo/samples/GSM9338nnn/{gsm}/"
                f"suppl/{self.source}_atac_fragments.tsv.gz")


# HC3 remains excluded until the fragment and deposited insertion counts reconcile.
LIBRARIES = {
    "ssc1": Library(
        "GSM9338143", "GSM9338144_SSC1", "cellranger-arc-2.0.0",
        "fc26936fb64787895b27cc25005d239278c907fee7576b9b254d9858b20b3b8f",
        "02287eaccbf0404b88883f9d700578c7e04f49bd5df92ae9aec687c7e9deb95a",
        2_504_226_756, (5_299, 62_956), 9_421_829, 20_155_869,
    ),
    "ssc2": Library(
        "GSM9338145", "GSM9338146_SSC2", "cellranger-arc-2.0.1",
        "1b3f9db3ca77c3b21cf49741c159cdc2cc702f5d74beb913f6fa3d7ac99d7f3c",
        "af01f64db336484138973ffd31520eb8e1e8e0ba8991510b1d818bd7dd008d11",
        1_573_679_632, (3_608, 67_804), 6_874_880, 15_722_683,
    ),
    "ssc3": Library(
        "GSM9338147", "GSM9338148_SSC3", "cellranger-arc-2.0.1",
        "09ac58d1c8e3ab4b1771ffeb3259acd73d588d8d05087172b9c72ba7b697e783",
        "e8fb31c23a9bf6e53bf385dd89a013022c7c0787db06d11cb6681e6e810350e1",
        1_743_428_580, (2_054, 37_162), 2_918_607, 6_360_492,
    ),
    "ssc4": Library(
        "GSM9338149", "GSM9338150_SSC4", "cellranger-arc-2.0.1",
        "3ef6efb4cb5b8608c75fdd567616f8744ea3bc8b0089143b8ef80c61fc97bd9b",
        "11df9484db8594b2a145415b36580ce0a9d6270bd239e345d5cfb72ed25ed9c6",
        1_720_493_143, (3_720, 39_883), 3_731_947, 7_643_163,
    ),
    "ssc5": Library(
        "GSM9338151", "GSM9338152_SSC5", "cellranger-arc-2.0.2",
        "1fb192d086181f6f4f634ec3617e69526501005036b4370ecfc13c989e5421bc",
        "2694603562c07352332bae3b59ed531077eaeb1b48670b8de9373aaccdc10238",
        5_255_024_719, (5_147, 43_196), 9_062_847, 19_067_960,
    ),
    "ssc6": Library(
        "GSM9338153", "GSM9338154_SSC6", "cellranger-arc-2.0.2",
        "8014399cb0ef1f292b3ea5991adf6564c9ca34dbdbeb753a1ed03cb7277e99fe",
        "448c8f7b414a11beef571f7128c84825a32f5fb057ad3e2700dcb830ec808239",
        1_922_886_307, (1_697, 87_525), 6_723_192, 16_280_801,
    ),
    "ssc7": Library(
        "GSM9338155", "GSM9338156_SSC7", "cellranger-arc-2.0.2",
        "ef6cb1103480bbe33cde15fcf82689ef7460bef9b3c5c890339090578d3e10ce",
        "bfc1c4de32b667918c11da3ae6024328ed4672e3ea8893a4f3f2947c6fb7bc32",
        7_407_332_946, (283, 53_915), 639_581, 1_338_932,
    ),
    "ssc8": Library(
        "GSM9338157", "GSM9338158_SSC8", "cellranger-arc-2.0.2",
        "8e0459cf573dd8d6e71f7c6546e312f8b1ef98701ba65f9f17c96bfe9bf0f4bf",
        "fcfb8a07249a5fdd187fcbdce3558b8c3e9213fb27c1604084b70fa46b9a4d64",
        3_486_296_133, (3_048, 57_176), 10_309_447, 23_711_816,
    ),
    "ssc9": Library(
        "GSM9338159", "GSM9338160_SSC9", "cellranger-arc-2.0.2",
        "7b88bf5923df1046ab83fb8b2342fb1de0893cbab460f32d26160114b2722a14",
        "902bb806e38fa9d682ed00f278f195cbcfcecf18cfe5bf2cb5e62fb425023e22",
        6_733_773_307, (5_810, 54_796), 8_610_983, 17_256_942,
    ),
    "ssc10": Library(
        "GSM9338161", "GSM9338162_SSC10", "cellranger-arc-2.0.2",
        "8c0c3d831f9f07b78556339addc99e74a81c666e30e69c0db3bdc29126d5433d",
        "da1e0f1b21cc42219bdec8f594b12af01e6b37e37970e541f96b75336eeaf060",
        3_299_282_023, (5_365, 78_210), 21_377_457, 49_034_314, per_cell_qc=True,
    ),
    "hc1": Library(
        "GSM9338163", "GSM9338164_HC1", "cellranger-arc-2.0.1",
        "a18477538baef7ae50905a50c2e836f6e9c55ac31c85d58b92caeb0b881d11fd",
        "351bce1f26fe560c68bfcd3d8cebbfbe74887205a4ce3a29f6b1b73f2072e1ce",
        4_689_991_440, (5_440, 64_858), 11_136_173, 23_595_133,
    ),
    "hc2": Library(
        "GSM9338165", "GSM9338166_HC2", "cellranger-arc-2.0.1",
        "e20acc872d5c9e5c524573522fe053a0d1b8337f9349a8e081443ce318db6e82",
        "4675fffe8503aae8a1ce5f33ec395f891ca4d762ff6c81e4a4264514bfe39d50",
        6_098_308_917, (3_944, 92_404), 9_658_233, 19_785_473, per_cell_qc=True,
    ),
    "hc4": Library(
        "GSM9338169", "GSM9338170_HC4", "cellranger-arc-2.0.1",
        "d7cf1a296cda1300b72f5c600079e810d5666e7e37ffacce3c5ef78ea06366dd",
        "904c6efd9949305af2007ca1990c7d439606ab54d09d1d76829d58377a8fdef7",
        3_872_179_912, (6_041, 63_890), 9_276_324, 19_139_272,
    ),
}

# The original SSc1 preparation scripts import these names directly.
DATASET = LIBRARIES["ssc1"].dataset
NATIVE_SHA = LIBRARIES["ssc1"].native_sha
FRAGMENT_SHA = LIBRARIES["ssc1"].fragment_sha
FRAGMENT_BYTES = LIBRARIES["ssc1"].size
FRAGMENT_URL = LIBRARIES["ssc1"].url


def digest(path):
    sha = hashlib.sha256()
    with path.open("rb") as stream:
        for data in iter(lambda: stream.read(2**20), b""):
            sha.update(data)
    return sha.hexdigest()


def axes(native, library="ssc1"):
    spec = LIBRARIES[library]
    if digest(native) != spec.native_sha:
        raise ValueError(f"Expected the frozen {spec.accession} MultiSAID V8 H5AD")
    with h5py.File(native) as handle:
        ids = handle["obs/_index"].asstr()[:]
        barcodes = handle["obs/source_barcode"].asstr()[:]
        peaks = handle["var/_index"].asstr()[:]
        release = handle["uns/multisaid_atac_release"]
        if spec.per_cell_qc:
            # This source records per-cell depth and TSS QC instead of the two removal totals.
            policy = release["release_policy"].asstr()[()]
            depth = handle["obs/qc_nuclear_records"][:]
            tss = handle["obs/qc_TSS_101bp_over_distal_200bp"][:]
            valid_qc = (
                policy == "existing ATAC depth/TSS rules and source-matched doublet calls"
                and depth.shape == tss.shape == ids.shape
                and np.all(np.isfinite(tss) & (tss >= 4))
                and np.all(np.isfinite(depth) & (depth >= 1000))
            )
        else:
            cells_before = release["cells_before_doublet_filter"][()]
            removed = release["predicted_doublets_removed"][()]
            valid_qc = int(cells_before) - int(removed) == len(ids)
        group = handle["obs/qc_doublet_call"]
        categories = group["categories"].asstr()[:]
        codes = group["codes"][:]
        if (codes.shape != ids.shape or codes.dtype.kind not in "iu"
                or np.any((codes < 0) | (codes >= len(categories)))):
            raise ValueError("Missing or invalid native doublet call code")
        calls = categories[codes]
        if (
            (len(ids), len(peaks)) != spec.shape
            or len(set(barcodes)) != len(ids)
            or len(set(peaks)) != len(peaks)
            or any(cell != spec.accession + "::" + barcode for cell, barcode in zip(ids, barcodes))
            or any(call != "singlet" for call in calls)
            or release["assembly"].asstr()[()] != "hg38"
            or not valid_qc
        ):
            raise ValueError("Unexpected native library QC or matrix axis")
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


def verify_fragments(file, expected, library="ssc1"):
    spec = LIBRARIES[library]
    if expected != spec.fragment_sha or file.stat().st_size != spec.size or digest(file) != expected:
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
        spec.pipeline, "2020-A", SOURCE_REFERENCE
    ):
        raise ValueError("Unexpected Cell Ranger ARC GRCh38-2020-A provenance")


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


def count_probes(fragments, barcodes, intervals):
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
    return [index for _, _, index in probes], recomputed


def direct_readback(fragments, barcodes, intervals, matrix):
    return compare_probes(count_probes(fragments, barcodes, intervals), matrix)


def compare_probes(probes, matrix):
    indices, recomputed = probes
    if not np.array_equal(recomputed, matrix[:, indices].toarray()) or not np.all(recomputed.sum(axis=0)):
        raise ValueError("Independent raw fragment count readback disagrees")
    return [{"peak_row": index, "fragments": int(total)} for index, total in zip(indices, recomputed.sum(axis=0))]


def archive(native, fragments, expected, counter, output, library="ssc1"):
    spec = LIBRARIES[library]
    verify_fragments(fragments, expected, library)
    ids, barcodes, peaks, intervals = axes(native, library)
    output.mkdir()
    temporary = Path(tempfile.mkdtemp(prefix=".prepare-", dir=output))
    try:
        # Read the prefix first so temporary sources need not be reopened after the full pass.
        probes = count_probes(fragments, barcodes, intervals)
        matrix, summary = tally(counter, fragments, barcodes, intervals, temporary)
        readback = compare_probes(probes, matrix)
        h5ad = temporary / f"{library}-fragment-counts.h5ad"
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
            (f"{library}-peaks.tsv", ("peak_id", "chrom", "start0", "end0"),
             ((peaks[index], chrom, start, end) for chrom, start, end, index in intervals)),
            (f"{library}-cells.tsv", ("cell_id", "dataset", "assembly", "qc_pass"),
             ((cell, spec.dataset, "GRCh38", 1) for cell in ids)),
        ):
            with (temporary / filename).open("w") as stream:
                writer = csv.writer(stream, delimiter="\t", lineterminator="\n")
                writer.writerow(columns)
                writer.writerows(rows)
        receipt = {
            "schema": f"multisaid-{library}-fragment-counts-v1", "dataset": spec.dataset,
            "candidate_only": True, "scientific_status": "HOLD", "count_unit": "fragments",
            "count_method": "One deduplicated fragment row per overlapping half-open native peak",
            "fragment_source": spec.url, "fragment_bytes": spec.size,
            "fragment_sha256": expected, "fragment_reference_fasta_hash": SOURCE_REFERENCE,
            "original_native_matrix_sha256": spec.native_sha, "counter_executable_sha256": digest(counter),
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
    parser.add_argument("--library", choices=LIBRARIES, default="ssc1")
    args = parser.parse_args()
    print(json.dumps(archive(args.native, args.fragments, args.fragment_sha256, args.counter, args.output, args.library)))


if __name__ == "__main__":
    main()
