"""Independent, bounded-memory reconstruction of both GSE312129 count matrices."""

import argparse
from collections import defaultdict
import gzip
import json
from pathlib import Path

import h5py
import numpy as np
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.csv as csv
from scipy import sparse

from ssc1_fragment_counts import LIBRARIES, axes, digest, verify_fragments


def batches(path, barcodes, block_size=8 << 20):
    """Read all five columns with Arrow and retain complete file and barcode totals."""
    with gzip.open(path, "rb") as stream:
        headers = 0
        for line in stream:
            if not line.startswith(b"#"):
                break
            headers += 1
    columns = {"chrom": pa.string(), "left": pa.int64(), "right": pa.int64(),
               "cell": pa.string(), "support": pa.int64()}
    reader = csv.open_csv(
        str(path), read_options=csv.ReadOptions(block_size=block_size, skip_rows=headers, column_names=list(columns)),
        parse_options=csv.ParseOptions(delimiter="\t", quote_char=False, ignore_empty_lines=False),
        convert_options=csv.ConvertOptions(column_types=columns, null_values=[]),
    )
    targets = pa.array(barcodes, type=pa.string())
    for batch in reader:
        cells = pc.fill_null(pc.index_in(batch.column(3), value_set=targets), -1).to_numpy()
        chroms = pc.dictionary_encode(batch.column(0))
        codes = chroms.indices.to_numpy()
        edges = np.r_[0, np.flatnonzero(codes[1:] != codes[:-1]) + 1, len(cells)]
        values = [batch.column(i).to_numpy() for i in (1, 2, 4)]
        for lo, hi in zip(edges[:-1], edges[1:]):
            chrom = chroms.dictionary[int(codes[lo])].as_py()
            retained = cells[lo:hi] >= 0
            yield chrom, int(hi-lo), cells[lo:hi][retained], *(v[lo:hi][retained] for v in values)


def contribute(starts, ends, cells, left, right, fragment, insertion):
    """Find the entire range of intersected peaks by two independent binary searches."""
    if np.any(left < 0) or np.any(right <= left):
        raise ValueError("Invalid retained fragment coordinates")
    first = np.searchsorted(ends, left, side="right")
    limit = np.searchsorted(starts, right, side="left")
    multiplicity = limit - first
    if np.any(multiplicity < 0):
        raise ValueError("Unordered peak boundaries")
    # Each input row contributes once to each crossed peak, independent of PCR support.
    near = first.copy()
    while True:
        hit = near < limit
        if not np.any(hit):
            break
        np.add.at(fragment, (cells[hit], near[hit]), 1)
        near[hit] += 1
    # The released Cell Ranger ARC insertion matrix uses both recorded cut
    # coordinates. Peak membership of each point is a separate half-open test.
    for cuts in (left, right):
        idx = np.searchsorted(starts, cuts, side="right") - 1
        hit = (idx >= 0) & (cuts < ends[idx])
        np.add.at(insertion, (cells[hit], idx[hit]), 1)
    return int(np.count_nonzero(multiplicity)), int(multiplicity.sum())


def matrix(path, ids, peaks):
    with h5py.File(path, "r") as data:
        group = data["X"]
        if (not np.array_equal(data["obs/_index"].asstr()[:], ids)
                or not np.array_equal(data["var/_index"].asstr()[:], peaks)
                or tuple(group.attrs["shape"]) != (len(ids), len(peaks))
                or group.attrs["encoding-type"] != "csr_matrix"):
            raise ValueError("Unexpected count matrix axes")
        result = sparse.csr_matrix((group["data"][:], group["indices"][:], group["indptr"][:]),
                                   shape=(len(ids), len(peaks)))
        result.check_format(full_check=True)
        if not result.has_canonical_format or result.dtype.kind not in "iu" or np.any(result.data <= 0):
            raise ValueError("Invalid or noncanonical count matrix")
        return result.tocsc()


def replay(source, barcodes, intervals, fragments, insertions, block_size=8 << 20):
    by_chrom = defaultdict(list)
    for chrom, start, end, index in intervals:
        by_chrom[chrom].append((start, end, index))
    totals = dict(source_fragment_rows=0, retained_fragment_rows=0, retained_rows_with_multiple_read_support=0,
                  retained_fragments_overlapping_peaks=0, peak_fragment_assignments=0)
    shape = (len(barcodes), len(intervals))
    if fragments.shape != shape or insertions.shape != shape or sorted(r[3] for r in intervals) != list(range(shape[1])):
        raise ValueError("Incomplete comparison axes")
    seen = np.zeros(len(barcodes), dtype=bool)
    closed = set()
    differences = {"fragment": 0, "insertion": 0}
    current = None

    def finish():
        if current is None:
            return
        closed.add(current)
        if current in by_chrom:
            for kind, calculated, reference in (("fragment", frag, fragments), ("insertion", ins, insertions)):
                differences[kind] += int(np.count_nonzero(calculated != reference[:, cols].toarray()))

    for chrom, count, cells, left, right, support in batches(source, barcodes, block_size):
        if current != chrom:
            finish()
            if chrom in closed:
                raise ValueError("Fragment contigs must be contiguous")
            current = chrom
            if chrom in by_chrom:
                starts, ends, cols = np.asarray(sorted(by_chrom[chrom]), dtype=np.int64).T
                if np.any(ends <= starts) or np.any(starts[1:] < ends[:-1]):
                    raise ValueError("Peaks must be disjoint")
                frag = np.zeros((len(barcodes), len(cols)), dtype=np.int64)
                ins = np.zeros_like(frag)
        if np.any(support < 1):
            raise ValueError("Invalid retained PCR support")
        totals["source_fragment_rows"] += count
        totals["retained_fragment_rows"] += len(cells)
        totals["retained_rows_with_multiple_read_support"] += int((support > 1).sum())
        seen[cells] = True
        if chrom in by_chrom and len(cells):
            overlap, assigned = contribute(starts, ends, cells, left, right, frag, ins)
            totals["retained_fragments_overlapping_peaks"] += overlap
            totals["peak_fragment_assignments"] += assigned
    finish()
    totals["retained_fragment_barcodes_seen"] = int(seen.sum())
    if by_chrom.keys() - closed:
        raise ValueError("Missing peak chromosome in full input")
    if any(differences.values()):
        raise ValueError(f"Cell-by-peak differences {differences}")
    return totals


def verify(native, source, pin, counts, library="ssc1"):
    spec = LIBRARIES[library]
    verify_fragments(source, pin, library)
    ids, barcodes, peaks, intervals = axes(native, library)
    receipt = json.loads((counts / "fragment-counts-receipt.json").read_text())
    path = counts / f"{library}-fragment-counts.h5ad"
    if (receipt["schema"] != f"multisaid-{library}-fragment-counts-v1"
            or receipt["dataset"] != spec.dataset or receipt["fragment_source"] != spec.url
            or receipt["fragment_bytes"] != spec.size or receipt["matrix_shape"] != list(spec.shape)
            or receipt["fragment_sha256"] != pin or receipt["files"][path.name] != digest(path)
            or receipt["scientific_status"] != "HOLD" or receipt["candidate_only"] is not True
            or receipt["count_unit"] != "fragments" or receipt["original_native_matrix_sha256"] != digest(native)):
        raise ValueError("Invalid library fragment receipt")
    fragments, insertions = matrix(path, ids, peaks), matrix(native, ids, peaks)
    totals = replay(source, barcodes, intervals, fragments, insertions)
    if (totals != receipt["counts"] or totals["retained_fragment_barcodes_seen"] != len(ids)
            or totals["peak_fragment_assignments"] != fragments.sum() or fragments.nnz != receipt["output_nonzeros"]
            or insertions.nnz != spec.insertion_nnz or insertions.sum() != spec.insertions):
        raise ValueError("Count summaries disagree with the frozen inputs")
    return dict(dataset=spec.dataset, scientific_status="HOLD", release_eligible=False,
                fragment_sha256=pin, fragment_matrix_sha256=digest(path), totals=totals,
                cells=len(ids), peaks=len(peaks), entries_per_matrix=len(ids)*len(peaks),
                insertions=int(insertions.sum()), fragment_nonzero=fragments.nnz, insertion_nonzero=insertions.nnz)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("native", type=Path)
    parser.add_argument("fragments", type=Path)
    parser.add_argument("fragment_sha256")
    parser.add_argument("counts_directory", type=Path)
    parser.add_argument("--library", choices=LIBRARIES, default="ssc1")
    args = parser.parse_args()
    print(json.dumps(verify(args.native, args.fragments, args.fragment_sha256, args.counts_directory, args.library), indent=2))
