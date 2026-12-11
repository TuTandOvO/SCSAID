"""Fit a candidate ChromHMM model offline from verified native histone data."""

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
BAM_COLUMNS = (*COLUMNS[:6], "bam", "sha256", "matching_evidence", "control_accession",
               "control_study", "control_specimen", "control_assembly", "control_bam",
               "control_sha256", "control_evidence")
CHROMHMM_VERSION = "1.28"
CHROMHMM_SOURCE = "419d249bfb4ab4daee77255ea220c27ec3dd2bff"
CHROMHMM_JAR_SHA256 = "4f87091329df1148db1f3c53286efcae2502e95ca9e2310d9fb88762a1baab6d"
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


def read_panel(path, assembly, *, paired_bam=False):
    columns = BAM_COLUMNS if paired_bam else COLUMNS
    with path.open(encoding="utf-8", newline="") as source:
        reader = csv.DictReader(source, delimiter="\t")
        if reader.fieldnames != list(columns):
            raise ValueError(f"Panel columns must be {' '.join(columns)}")
        rows = list(reader)
    contexts = defaultdict(list)
    accessions = set()
    for row in rows:
        if (None in row or not all(value and value.strip() for value in row.values())
                or not TOKEN.fullmatch(row["context"]) or not TOKEN.fullmatch(row["accession"])
                or not MARK.fullmatch(row["mark"])
                or row["assembly"] != assembly or row["accession"] in accessions):
            raise ValueError("Each row needs one unique library, a histone mark and the selected assembly")
        if not paired_bam and row["peak_kind"] != "narrow":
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
            raise ValueError(f"{name} needs at least two distinct marks with one native library each")
        mark_sets.append(marks)
    if any(marks != mark_sets[0] for marks in mark_sets):
        raise ValueError("Contexts in a joint model must contain the same histone marks")
    if paired_bam:
        verify_control_manifest(rows, accessions)
    return rows, tuple(contexts), mark_sets[0]


def verify_control_manifest(rows, accessions):
    ip_hashes = {row["sha256"] for row in rows}
    if len(ip_hashes) != len(rows):
        raise ValueError("Each paired BAM mark must have a distinct alignment file")
    controls = {}
    by_hash = {}
    for row in rows:
        accession = row["control_accession"]
        scope = (row["study"], row["specimen"], row["assembly"])
        control_scope = (row["control_study"], row["control_specimen"], row["control_assembly"])
        checksum = row["control_sha256"]
        if (not TOKEN.fullmatch(accession) or accession in accessions or scope != control_scope
                or checksum in ip_hashes):
            raise ValueError("Each control must be a distinct library from the same study, specimen and assembly")
        identity = (*scope, row["control_bam"], checksum)
        if controls.setdefault(accession, identity) != identity or by_hash.setdefault(checksum, accession) != accession:
            raise ValueError(f"Inconsistent identity for control library {accession}")


def input_path(root, relative):
    path = (root / relative).resolve(strict=True)
    if not path.is_relative_to(root) or not path.is_file():
        raise ValueError("Inputs must resolve to regular files inside the provided input directory")
    return path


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


def bam_reference_lengths(header):
    sizes = {}
    for line in header.splitlines():
        if not line.startswith("@SQ\t"):
            continue
        fields = dict(field.split(":", 1) for field in line.split("\t")[1:])
        name, size = fields.get("SN", ""), fields.get("LN", "")
        if not name or name in sizes or not size.isdecimal() or int(size) < 1:
            raise ValueError("Invalid or repeated BAM reference sequence")
        sizes[name] = int(size)
    return sizes


def stage_bam(source, destination, expected, sizes):
    if source.suffix.lower() != ".bam":
        raise ValueError(f"Expected a paired BAM file for {source.name}")
    # Copy before verification so the bytes passed to ChromHMM are the pinned bytes.
    shutil.copyfile(source, destination)
    verify(destination, expected)
    with gzip.open(destination, "rb") as stream:
        if stream.read(4) != b"BAM\x01":
            raise ValueError(f"{source.name} is not a BAM file")
    path = str(destination)
    subprocess.run(["samtools", "quickcheck", "-v", path], check=True, capture_output=True)
    header = subprocess.run(["samtools", "view", "-H", path], check=True, capture_output=True, text=True)
    references = bam_reference_lengths(header.stdout)
    if any(references.get(chrom) != size for chrom, size in sizes.items()):
        raise ValueError(f"BAM reference names or lengths differ from the verified assembly in {source.name}")
    unpaired = subprocess.run(["samtools", "view", "-c", "-F", "0x1", path],
                              check=True, capture_output=True, text=True)
    if int(unpaired.stdout) != 0:
        raise ValueError(f"{source.name} includes reads without the paired-end flag")
    proper = subprocess.run(["samtools", "view", "-c", "-f", "0x43", "-F", "0x90c", path],
                            check=True, capture_output=True, text=True)
    count = int(proper.stdout)
    if count < 1:
        raise ValueError(f"{source.name} has no primary, properly paired mapped first reads")
    return count


def stage_inputs(panel, root, work, sizes, *, paired_bam):
    inputs = work / ("bam" if paired_bam else "beds")
    inputs.mkdir()
    controls = work / "controls"
    if paired_bam:
        controls.mkdir()
    control_files = {}
    table = work / "cellmark.tsv"
    records = []
    with table.open("w", encoding="ascii") as stream:
        for index, row in enumerate(panel):
            fields = [row["context"], row["mark"]]
            if paired_bam:
                name = f"{index:04d}.bam"
                source = input_path(root, row["bam"])
                reads = stage_bam(source, inputs / name, row["sha256"], sizes)
                accession = row["control_accession"]
                if accession not in control_files:
                    control_name = f"{len(control_files):04d}.bam"
                    source = input_path(root, row["control_bam"])
                    control_reads = stage_bam(source, controls / control_name, row["control_sha256"], sizes)
                    control_files[accession] = control_name, control_reads
                control_name, control_reads = control_files[accession]
                fields.extend([name, control_name])
                records.append(dict(row, proper_primary_first_reads=reads,
                                    control_proper_primary_first_reads=control_reads))
            else:
                name = f"{index:04d}.bed"
                source = input_path(root, row["bed"])
                verify(source, row["sha256"])
                count = stage_peaks(source, inputs / name, sizes)
                fields.append(name)
                records.append(dict(row, peak_rows=count))
            stream.write("\t".join(fields) + "\n")
    mode = ["BinarizeBam", "-paired", "-c", str(controls)] if paired_bam else ["BinarizeBed", "-peaks", "-e", "1"]
    return inputs, table, mode, records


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
    paired_bam = getattr(args, "input_mode", "narrow-peaks") == "paired-bam"
    input_root = args.peaks.resolve(strict=True)
    output = args.output.resolve()
    if output.exists():
        raise ValueError("Choose a new output directory")
    if args.states < 2 or args.bin_size < 1 or args.threads < 1:
        raise ValueError("Use at least two states, a positive bin size and a positive thread count")
    if paired_bam and args.jar_sha256 != CHROMHMM_JAR_SHA256:
        raise ValueError(f"Paired BAM mode requires the pinned official ChromHMM {CHROMHMM_VERSION} JAR")
    verify(args.jar, args.jar_sha256)
    verify(args.sizes, args.sizes_sha256)
    sizes = read_sizes(args.sizes)
    fitted_sizes = {chrom: size - size % args.bin_size for chrom, size in sizes.items()}
    if not all(fitted_sizes.values()):
        raise ValueError("Each supplied chromosome needs at least one full bin")
    omitted_ends = {chrom: [fitted_sizes[chrom], size] for chrom, size in sizes.items() if size != fitted_sizes[chrom]}
    panel, contexts, marks = read_panel(args.panel, args.assembly, paired_bam=paired_bam)
    with TemporaryDirectory(prefix=".chromhmm-", dir=output.parent) as temporary:
        work = Path(temporary)
        result = work / "candidate"
        result.mkdir()
        inputs, table, binarize, input_records = stage_inputs(panel, input_root, work, sizes, paired_bam=paired_bam)
        java = ["java", "-Djava.awt.headless=true", "-jar", str(args.jar.resolve())]
        bin_size = str(args.bin_size)
        binary = work / "binary"
        model = result / "model"
        with (result / "chromhmm.log").open("w", encoding="utf-8") as log:
            subprocess.run(java + binarize + ["-b", bin_size, str(args.sizes.resolve()),
                                              str(inputs), str(table), str(binary)],
                           check=True, stdout=log, stderr=subprocess.STDOUT)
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
        candidate = {
            "schema": 1, "status": "scientific review required", "assembly": args.assembly,
            "method": "ChromHMM from paired native BAMs with matched input controls" if paired_bam
                      else "ChromHMM from native narrow peaks",
            "states": args.states, "marks": sorted(marks),
            "bin_size": args.bin_size, "seed": args.seed, "threads": args.threads,
            "unsegmented_chromosome_tails": omitted_ends,
            "jar_sha256": args.jar_sha256, "sizes_sha256": args.sizes_sha256,
            "emissions_sha256": digest(emissions), "inputs": input_records, "segments": outputs,
        }
        if paired_bam:
            candidate.update(chromhmm_version=CHROMHMM_VERSION, chromhmm_source_revision=CHROMHMM_SOURCE,
                             binarization="BinarizeBam -paired with matched input controls")
        (result / "candidate.json").write_text(json.dumps(candidate, indent=2) + "\n", encoding="utf-8")
        result.rename(output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("panel", type=Path, help="Tab-separated panel with verified specimen and library provenance")
    parser.add_argument("peaks", type=Path, metavar="inputs", help="Root of pinned native BED/BED.gz or BAM inputs")
    parser.add_argument("sizes", type=Path, help="Tab-separated chromosome lengths for the selected assembly")
    parser.add_argument("jar", type=Path, help="Locally installed official ChromHMM executable")
    parser.add_argument("output", type=Path, help="New candidate output directory outside the website root")
    parser.add_argument("--assembly", choices=ASSEMBLIES, required=True)
    parser.add_argument("--input-mode", choices=("narrow-peaks", "paired-bam"), default="narrow-peaks")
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
        command = error.cmd[4] if error.cmd[0] == "java" else " ".join(error.cmd[:2])
        parser.error(f"{command} exited with status {error.returncode}. Check the vetted input set and tool versions.")


if __name__ == "__main__":
    main()
