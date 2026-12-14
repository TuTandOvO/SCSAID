"""Independent bin and state readback for the private GSE302477 WT1 pilot."""

import argparse
from collections import defaultdict
import json
import math
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from numba import njit
import numpy as np

from .chromhmm_fit import (CHROMHMM_JAR_SHA256, CHROMHMM_VERSION, digest, fit, read_panel,
                            read_sizes, verify, verify_segments)
from .chromhmm_wt1 import AUTOSOMES, DESIGN, MARKS, SEED, check, prepare


@njit
def decode(flags, initial, transition, likelihood):
    """Scaled forward/backward posterior modes. A new pass starts at each chromosome."""
    n = len(initial)
    length = len(flags)
    alpha = np.empty((length, n))
    beta = np.ones(n)
    work = np.empty(n)
    labels = np.empty(length, dtype=np.uint8)
    for i in range(length):
        scale = 0.0
        for j in range(n):
            if i == 0:
                weight = initial[j]
            else:
                weight = 0.0
                for k in range(n):
                    weight += alpha[i - 1, k] * transition[k, j]
            alpha[i, j] = weight * likelihood[flags[i], j]
            scale += alpha[i, j]
        if not scale > 0.0:
            raise ValueError("Impossible observation in forward pass")
        for j in range(n):
            alpha[i, j] /= scale
    for i in range(length - 1, -1, -1):
        mode = 0
        for j in range(1, n):
            if alpha[i, j] * beta[j] > alpha[i, mode] * beta[mode]:
                mode = j
        labels[i] = mode
        if i:
            scale = 0.0
            for j in range(n):
                work[j] = 0.0
                for k in range(n):
                    work[j] += transition[j, k] * likelihood[flags[i], k] * beta[k]
                scale += work[j]
            if not scale > 0.0:
                raise ValueError("Impossible observation in backward pass")
            for j in range(n):
                beta[j] = work[j] / scale
    return labels


def read_model(directory, n):
    """Check the complete parameter file against both published parameter tables."""
    model = directory / f"model_{n}.txt"
    lines = iter(model.read_text(encoding="ascii").splitlines())
    header = next(lines).split("\t")
    check(len(header) == 5 and header[:3] == [str(n), "2", "E"] and
          math.isfinite(float(header[3])) and 0 < int(header[4]) <= 200, "Invalid model header")
    initial = np.full(n, np.nan)
    transition = np.full((n, n), np.nan)
    emission = np.full((n, 2, 2), np.nan)
    marks = list(MARKS)
    for line in lines:
        kind, state, *fields = line.split("\t")
        j = int(state) - 1
        check(0 <= j < n, "Unknown state")
        if kind == "probinit" and len(fields) == 1:
            array, key = initial, j
        elif kind == "transitionprobs" and len(fields) == 2:
            k = int(fields[0]) - 1
            check(0 <= k < n, "Invalid destination state")
            array, key = transition, (j, k)
        elif kind == "emissionprobs" and len(fields) == 4:
            mark, name, symbol, _ = fields
            check(mark in ("0", "1") and marks[int(mark)] == name and symbol in ("0", "1"),
                  "Invalid emission ordering")
            array, key = emission, (j, int(mark), int(symbol))
        else:
            raise ValueError("Unexpected model parameter")
        value = float(fields[-1])
        check(np.isnan(array[key]) and 0 <= value <= 1, "Repeated or invalid parameter")
        array[key] = value
    for array in (initial, transition, emission):
        check(np.allclose(array.sum(axis=-1), 1, atol=1e-10, rtol=0), "Non-normalized model")
    states = [str(i + 1) for i in range(n)]
    for label, columns, matrix in (("emissions", marks, emission[:, :, 1]), ("transitions", states, transition)):
        table = [row.split("\t") for row in (directory / f"{label}_{n}.txt").read_text().splitlines()]
        check(table[0][1:] == columns and [r[0] for r in table[1:]] == states
              and np.array_equal(np.array([r[1:] for r in table[1:]], dtype=float), matrix),
              f"{label} table disagrees with model")
    likelihood = np.stack([emission[:, 0, code & 1] * emission[:, 1, code >> 1] for code in range(4)])
    return initial, transition, likelihood


def bin_flags(intervals, size, width):
    """A peak touches every bin from start // width through (end - 1) // width."""
    count = size // width
    flags = np.zeros(count, dtype=np.uint8)
    for bit, mark in enumerate(MARKS):
        for start, end in intervals[mark]:
            check(0 <= start < end <= size, "Out-of-bounds peak")
            flags[start // width:min(count, (end - 1) // width + 1)] |= 1 << bit
    return flags


def read_bins(path, chrom, expected):
    with path.open("rb") as stream:
        check(stream.readline().decode().strip() == "WT1\t" + chrom, "Wrong pool or chromosome")
        check(stream.readline().decode().strip().split("\t") == list(MARKS), "Wrong bin column order")
        raw = np.frombuffer(stream.read(), dtype=np.uint8)
    check(raw.size == 4 * len(expected), "Incorrect number of bins")
    table = raw.reshape((-1, 4))
    check(np.all(table[:, 1] == 9) and np.all(table[:, 3] == 10), "Invalid binary delimiters")
    bits = table[:, ::2] - ord("0")
    check(np.all(bits <= 1) and np.array_equal(expected, bits[:, 0] + bits[:, 1] * 2),
          f"ChromHMM binarization differs on {chrom}")


def rebuild_bins(root, jar, width, work, lengths, panel):
    beds = work / "beds"
    beds.mkdir()
    table = work / "tracks.tsv"
    binary = work / "binary"
    intervals = defaultdict(lambda: defaultdict(list))
    with table.open("x") as manifest:
        for row in panel:
            bed = root / row["bed"]
            verify(bed, row["sha256"])
            (beds / bed.name).write_bytes(bed.read_bytes())
            manifest.write(f"WT1\t{row['mark']}\t{bed.name}\n")
            for line in bed.read_text().splitlines():
                chrom, start, end = line.split("\t")
                intervals[chrom][row["mark"]].append((int(start), int(end)))
    subprocess.run(["java", "-Xmx1500m", "-Djava.awt.headless=true", "-jar", str(jar),
                    "BinarizeBed", "-peaks", "-e", "1", "-b", str(width), str(root / "sizes.tsv"),
                    str(beds), str(table), str(binary)], check=True, stdout=subprocess.DEVNULL)
    check(set(intervals) == set(lengths) == set(AUTOSOMES), "Missing autosome")
    result = {}
    for chrom, length in lengths.items():
        expected = bin_flags(intervals[chrom], length, width)
        read_bins(binary / f"WT1_{chrom}_binary.txt", chrom, expected)
        result[chrom] = expected
    return result


def readback(root, inputs, lengths, panel, flags, n, width):
    fit = root / f"model-{n}-{width}"
    manifest = json.loads((fit / "candidate.json").read_bytes())
    check(manifest["status"] == "scientific review required" and manifest["assembly"] == "GRCm38"
          and manifest["marks"] == list(MARKS) and manifest["states"] == n
          and manifest["bin_size"] == width and manifest["seed"] == SEED and manifest["threads"] == 1
          and manifest["jar_sha256"] == CHROMHMM_JAR_SHA256
          and manifest["sizes_sha256"] == inputs["sizes_sha256"], "Candidate scope mismatch")
    verify(fit / "panel.tsv", inputs["panel_sha256"])
    records = [dict(row, peak_rows=lib["peak_rows"]) for row, lib in zip(panel, inputs["libraries"])]
    check(manifest["inputs"] == records, "Candidate inputs differ from verified WT1 records")
    fitted = {name: size - size % width for name, size in lengths.items()}
    tails = {name: [fitted[name], size] for name, size in lengths.items() if fitted[name] < size}
    check(manifest["unsegmented_chromosome_tails"] == tails, "Wrong partial-bin exclusions")
    directory = fit / "model"
    verify(directory / f"emissions_{n}.txt", manifest["emissions_sha256"])
    model = read_model(directory, n)
    segment, = manifest["segments"]
    rel = f"model/WT1_{n}_segments.bed"
    check(segment["context"] == "WT1" and segment["path"] == rel, "Wrong segment file")
    path = fit / rel
    verify(path, segment["sha256"])
    check(verify_segments(path, fitted, width, n) == segment["states_observed"] == n,
          "Incomplete state representation")
    calls = {chrom: np.full(len(vector), 255, dtype=np.uint8) for chrom, vector in flags.items()}
    with path.open() as stream:
        for line in stream:
            chrom, start, end, state = line.split()
            calls[chrom][int(start) // width:int(end) // width] = int(state[1:]) - 1
    counts = np.zeros((n, 4), dtype=np.int64)
    for chrom, observed in calls.items():
        expected = decode(flags[chrom], *model)
        mismatch = np.count_nonzero(observed != expected)
        check(mismatch == 0, f"{n} states at {width} bp: {mismatch} label differences on {chrom}")
        counts += np.bincount(observed * 4 + flags[chrom], minlength=n * 4).reshape(n, 4)
    return calls, dict(states=n, width=width, bins=int(counts.sum()), label_differences=0,
                       pattern_counts_by_state=counts.tolist(), segments_sha256=digest(path),
                       model_sha256=digest(directory / f"model_{n}.txt"),
                       transitions_sha256=digest(directory / f"transitions_{n}.txt"),
                       emissions_sha256=manifest["emissions_sha256"], candidate_sha256=digest(fit / "candidate.json"))


def adjusted_rand(table):
    """Compare partitions without assuming that state numbers align across models."""
    def pairs(counts):
        return sum(int(x) * (int(x) - 1) // 2 for x in counts)

    total = pairs([table.sum()])
    a, b = pairs(table.sum(axis=0)), pairs(table.sum(axis=1))
    denominator = (a + b) * total - 2 * a * b
    if not denominator:
        return None
    return 2 * (pairs(table.ravel()) * total - a * b) / denominator


def sensitivity(primary, other, flags, n, width):
    # Restrict to shared full bins. Split each wider state into 200 bp units.
    cross = np.zeros((3, n), dtype=np.int64)
    touched = np.zeros_like(cross)
    for chrom, fitted in other.items():
        repeated = np.repeat(fitted, width // 200)
        labels = primary[chrom][:len(repeated)] * n + repeated
        cross += np.bincount(labels, minlength=3 * n).reshape(3, n)
        occupied = flags[chrom][:len(repeated)] > 0
        touched += np.bincount(labels[occupied], minlength=3 * n).reshape(3, n)
    return {"all": cross.tolist(), "with_peak_at_200bp": touched.tolist(),
            "adjusted_rand": adjusted_rand(cross), "adjusted_rand_with_peak": adjusted_rand(touched)}


def verify_wt1(source, jar, root):
    verify(jar, CHROMHMM_JAR_SHA256)
    result = dict(status="HOLD", release_eligible=False, context="GSE302477 WT1", engine=CHROMHMM_VERSION,
                  patterns=["neither", "H3K4me2 only", "H3K4me3 only", "both"], models=[])
    with TemporaryDirectory() as tmp:
        scratch = Path(tmp)
        prepared = scratch / "verified"
        inputs = prepare(source, prepared)
        result["inputs"] = inputs
        lengths = read_sizes(prepared / "sizes.tsv")
        panel, _, _ = read_panel(prepared / "panel.tsv", "GRCm38")
        bins = {}
        for n, width in DESIGN:
            if width not in bins:
                work = scratch / str(width)
                work.mkdir()
                bins[width] = rebuild_bins(prepared, jar, width, work, lengths, panel)
            calls, report = readback(root, inputs, lengths, panel, bins[width], n, width)
            if (n, width) == DESIGN[0]:
                primary = calls
            else:
                report["vs_primary"] = sensitivity(primary, calls, bins[200], n, width)
            result["models"].append(report)
            print(f"PASS {n} states at {width} bp, {report['bins']:,} verified bins", flush=True)
    return result


def run_wt1(source, jar, output):
    """Fit the frozen design into a new private directory and verify before promotion."""
    if output.exists():
        raise FileExistsError(output)
    verify(jar, CHROMHMM_JAR_SHA256)
    with TemporaryDirectory(dir=output.parent) as tmp:
        root = Path(tmp) / "wt1"
        root.mkdir()
        prepared = root / "inputs"
        inputs = prepare(source, prepared)
        for states, width in DESIGN:
            print(f"Fitting {states} states at {width} bp", flush=True)
            fit(argparse.Namespace(
                panel=prepared / "panel.tsv", peaks=prepared, sizes=prepared / "sizes.tsv",
                sizes_sha256=inputs["sizes_sha256"], jar=jar, jar_sha256=CHROMHMM_JAR_SHA256,
                assembly="GRCm38", input_mode="narrow-peaks", states=states, bin_size=width,
                seed=SEED, threads=1, output=root / f"model-{states}-{width}"))
        summary = verify_wt1(source, jar, root)
        (root / "readback.json").write_text(json.dumps(summary, indent=2, allow_nan=False) + "\n")
        root.rename(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Directory containing the pinned WT1 sources")
    parser.add_argument("jar", type=Path, help="Official ChromHMM 1.28 JAR")
    parser.add_argument("root", type=Path, help="Private directory outside the site and repository")
    parser.add_argument("--verify-only", type=Path, metavar="NEW_REPORT",
                        help="Read existing fits and write a new verification report without refitting")
    args = parser.parse_args()
    if args.verify_only:
        summary = verify_wt1(args.source, args.jar, args.root)
        with args.verify_only.open("x") as handle:
            json.dump(summary, handle, indent=2, allow_nan=False)
            handle.write("\n")
    else:
        run_wt1(args.source, args.jar, args.root)
