"""Fit a candidate ChromHMM model from verified, specimen-matched native peak sets."""

import argparse
from collections import defaultdict
import csv
import gzip
import json
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory

from .chromatin_states import digest

ASSEMBLIES = {"GRCh37": "hg19", "GRCh38": "hg38", "GRCm38": "mm10", "GRCm39": "mm39"}
COLUMNS = ("context", "study", "specimen", "assembly", "mark", "accession", "bed", "sha256",
           "matching_evidence", "peak_kind")
TOKEN = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}")
MARK = re.compile(r"H[1-4][A-Za-z0-9]+")
CHECKSUM = re.compile(r"[0-9a-f]{64}")


def verify(path, expected):
    if not CHECKSUM.fullmatch(expected) or digest(path) != expected:
        raise ValueError(f"Checksum mismatch for {path.name}")


def read_sizes(path):
    sizes = {}
    with path.open(encoding="ascii") as source:
        for number, line in enumerate(source, 1):
            fields = line.rstrip("\r\n").split("\t")
            if (len(fields) != 2 or not fields[0] or fields[0] in sizes
                    or not fields[1].isdecimal() or int(fields[1]) < 1):
                raise ValueError(f"Invalid or repeated chromosome in sizes row {number}")
            sizes[fields[0]] = int(fields[1])
    if not sizes:
        raise ValueError("Chromosome sizes are empty")
    return sizes


def read_panel(path, assembly):
    with path.open(encoding="utf-8", newline="") as source:
        reader = csv.DictReader(source, delimiter="\t")
        if reader.fieldnames != list(COLUMNS):
            raise ValueError(f"Panel columns must be {' '.join(COLUMNS)}")
        rows = list(reader)
    contexts = defaultdict(list)
    accessions = set()
    for row in rows:
        if (None in row or not all(value and value.strip() for value in row.values())
                or not TOKEN.fullmatch(row["context"]) or not TOKEN.fullmatch(row["accession"])
                or not MARK.fullmatch(row["mark"])
                or row["assembly"] != assembly or row["accession"] in accessions):
            raise ValueError("Each row needs one unique library, a histone mark and the selected assembly")
        if row["peak_kind"] != "narrow":
            raise ValueError("ChromHMM peak binarization requires reviewed narrow peak calls")
        contexts[row["context"]].append(row)
        accessions.add(row["accession"])
    if not contexts:
        raise ValueError("The panel has no contexts")
    mark_sets = []
    for name, tracks in contexts.items():
        origins = {(t["study"], t["specimen"], t["matching_evidence"]) for t in tracks}
        if len(origins) != 1:
            raise ValueError(f"{name} needs documented matching from one specimen or one shared pool")
        marks = {track["mark"] for track in tracks}
        if len(marks) < 2 or len(marks) != len(tracks):
            raise ValueError(f"{name} needs at least two distinct marks with one native peak set each")
        mark_sets.append(marks)
    if any(marks != mark_sets[0] for marks in mark_sets):
        raise ValueError("Contexts in a joint model must contain the same histone marks")
    return rows, tuple(contexts), mark_sets[0]


def stage_peaks(source, destination, sizes):
    opener = gzip.open if source.suffix == ".gz" else open
    count = 0
    with opener(source, "rt", encoding="ascii") as inp, destination.open("w", encoding="ascii") as out:
        for number, line in enumerate(inp, 1):
            fields = line.rstrip("\r\n").split("\t")
            if len(fields) < 3:
                raise ValueError(f"Expected BED coordinates in {source.name}, row {number}")
            chrom, start, end = fields[:3]
            if (chrom not in sizes or not start.isdecimal() or not end.isdecimal()
                    or not 0 <= int(start) < int(end) <= sizes[chrom]):
                raise ValueError(f"Peak is outside the verified assembly in {source.name}, row {number}")
            out.write(f"{chrom}\t{start}\t{end}\n")
            count += 1
    if count == 0:
        raise ValueError(f"Empty peak set {source.name}")
    return count


def verify_segments(path, fitted_sizes, bin_size, state_count):
    ends = {}
    used_states = set()
    with path.open(encoding="ascii") as source:
        for number, line in enumerate(source, 1):
            chrom, start, end, state = line.rstrip("\r\n").split("\t")
            start, end = int(start), int(end)
            if (chrom not in fitted_sizes or start != ends.get(chrom, 0)
                    or not 0 <= start < end <= fitted_sizes[chrom] or start % bin_size or end % bin_size
                    or not re.fullmatch(r"E[1-9][0-9]*", state) or int(state[1:]) > state_count):
                raise ValueError(f"Invalid chromatin-state segment in {path.name}, row {number}")
            ends[chrom] = end
            used_states.add(state)
    if ends != fitted_sizes:
        raise ValueError(f"Segmentation does not cover the full-width bins in {path.name}")
    return len(used_states)


def verify_emissions(path, marks, state_count):
    with path.open(encoding="ascii", newline="") as stream:
        reader = csv.reader(stream, delimiter="\t")
        columns = next(reader, [])
        if len(columns) != len(marks) + 1 or not columns[0].startswith("State (") or set(columns[1:]) != marks:
            raise ValueError("Emission columns differ from the fitted panel")
        rows = list(reader)
    if len(rows) != state_count:
        raise ValueError("Emission rows differ from the requested states")
    for number, row in enumerate(rows, 1):
        if (len(row) != len(columns) or row[0] != str(number)
                or not all(0 <= float(value) <= 1 for value in row[1:])):
            raise ValueError(f"Invalid probabilities for state {number}")


def fit(args):
    peaks_root = args.peaks.resolve(strict=True)
    output = args.output.resolve()
    if output.exists():
        raise ValueError("Choose a new output directory")
    if args.states < 2 or args.bin_size < 1 or args.threads < 1:
        raise ValueError("Use at least two states, a positive bin size and a positive thread count")
    verify(args.jar, args.jar_sha256)
    verify(args.sizes, args.sizes_sha256)
    sizes = read_sizes(args.sizes)
    fitted_sizes = {chrom: size - size % args.bin_size for chrom, size in sizes.items()}
    if not all(fitted_sizes.values()):
        raise ValueError("Each supplied chromosome needs at least one full bin")
    omitted_ends = {chrom: [fitted_sizes[chrom], size] for chrom, size in sizes.items() if size != fitted_sizes[chrom]}
    panel, contexts, marks = read_panel(args.panel, args.assembly)
    with TemporaryDirectory(prefix=".chromhmm-", dir=output.parent) as temporary:
        work = Path(temporary)
        beds = work / "beds"
        beds.mkdir()
        result = work / "candidate"
        result.mkdir()
        table = work / "cellmark.tsv"
        input_records = []
        with table.open("w", encoding="ascii") as stream:
            for i, row in enumerate(panel):
                source = (peaks_root / row["bed"]).resolve(strict=True)
                if not source.is_relative_to(peaks_root) or not source.is_file():
                    raise ValueError("Peak files must resolve inside the provided peak directory")
                verify(source, row["sha256"])
                name = f"{i:04d}.bed"
                count = stage_peaks(source, beds / name, sizes)
                stream.write(f'{row["context"]}\t{row["mark"]}\t{name}\n')
                input_records.append(dict(row, peak_rows=count))
        java = ["java", "-Djava.awt.headless=true", "-jar", str(args.jar.resolve())]
        bin_size = str(args.bin_size)
        binary = work / "binary"
        model = result / "model"
        with (result / "chromhmm.log").open("w", encoding="utf-8") as log:
            subprocess.run(java + ["BinarizeBed", "-peaks", "-e", "1", "-b", bin_size, str(args.sizes.resolve()),
                                   str(beds), str(table), str(binary)], check=True, stdout=log, stderr=subprocess.STDOUT)
            subprocess.run(java + ["LearnModel", "-b", bin_size, "-l", str(args.sizes.resolve()), "-r", "200",
                                   "-p", str(args.threads), "-s", str(args.seed), "-noautoopen", "-nobrowser",
                                   "-noimage", "-noenrich",
                                   str(binary), str(model), str(args.states), ASSEMBLIES[args.assembly]],
                           check=True, stdout=log, stderr=subprocess.STDOUT)
        outputs = []
        for context in contexts:
            segment = model / f"{context}_{args.states}_segments.bed"
            observed = verify_segments(segment, fitted_sizes, args.bin_size, args.states)
            outputs.append({"context": context, "path": segment.relative_to(result).as_posix(),
                            "sha256": digest(segment), "states_observed": observed})
        emissions = model / f"emissions_{args.states}.txt"
        verify_emissions(emissions, marks, args.states)
        shutil.copyfile(args.panel, result / "panel.tsv")
        (result / "candidate.json").write_text(json.dumps({
            "schema": 1, "status": "scientific review required", "assembly": args.assembly,
            "method": "ChromHMM from native narrow peaks", "states": args.states, "marks": sorted(marks),
            "bin_size": args.bin_size, "seed": args.seed, "threads": args.threads,
            "unsegmented_chromosome_tails": omitted_ends,
            "jar_sha256": args.jar_sha256, "sizes_sha256": args.sizes_sha256,
            "emissions_sha256": digest(emissions), "inputs": input_records, "segments": outputs,
        }, indent=2) + "\n", encoding="utf-8")
        result.rename(output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("panel", type=Path, help="Tab-separated panel with verified specimen and library provenance")
    parser.add_argument("peaks", type=Path, help="Root of pinned native BED or BED.gz inputs")
    parser.add_argument("sizes", type=Path, help="Tab-separated chromosome lengths for the selected assembly")
    parser.add_argument("jar", type=Path, help="Locally installed official ChromHMM executable")
    parser.add_argument("output", type=Path, help="New candidate output directory outside the website root")
    parser.add_argument("--assembly", choices=ASSEMBLIES, required=True)
    parser.add_argument("--sizes-sha256", required=True)
    parser.add_argument("--jar-sha256", required=True)
    parser.add_argument("--states", type=int, required=True)
    parser.add_argument("--bin-size", type=int, default=200)
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--threads", type=int, default=2)
    args = parser.parse_args()
    try:
        fit(args)
    except (OSError, ValueError) as error:
        parser.error(str(error))
    except subprocess.CalledProcessError as error:
        parser.error(f"{error.cmd[4]} exited with status {error.returncode}. Check the vetted input set and ChromHMM version.")


if __name__ == "__main__":
    main()
