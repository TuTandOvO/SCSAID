#!/usr/bin/env python3
"""Verify one native ATAC library and run a private TOBIAS candidate."""
from __future__ import annotations

import argparse
from bisect import bisect_right
from collections import defaultdict, Counter
from dataclasses import dataclass
import hashlib
from itertools import groupby
import json
import math
import os
from pathlib import Path
import re
import subprocess
import tempfile

TOBIAS_VERSION = "0.17.5"
TOBIAS_SOURCE = "https://github.com/loosolab/TOBIAS/tree/v0.17.5"
ASSEMBLY_SPECIES = {"GRCh38": "human", "GRCm38": "mouse"}
MITOCHONDRIAL = {"chrM", "chrMT", "M", "MT", "Mito"}
INPUT_NAMES = {"bam", "bai", "fasta", "fai", "peaks", "blacklist", "coordinate_receipt"}
ALIGNMENT_CONVENTION = "native_unshifted_paired_end_bam"
EXTENSION = 100
CORRECTION_FLANK = 12 + 100 // 2
REGION_GUARD = EXTENSION + CORRECTION_FLANK
DROP_FLAGS = 0x4 | 0x8 | 0x100 | 0x200 | 0x400 | 0x800
DEPTH_NAMES = ("nuclear_pairs", "peak_cuts", "background_forward_cuts", "background_reverse_cuts")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha256(path):
    with path.open("rb") as stream:
        digest = hashlib.sha256()
        for chunk in iter(lambda: stream.read(2**20), b""):
            digest.update(chunk)
        return digest.hexdigest()


def json_object(path):
    record = json.loads(path.read_text())
    require(isinstance(record, dict), f"Expected a JSON object in {path}")
    return record


def object_field(obj, key):
    value = obj.get(key)
    require(isinstance(value, dict), f"Expected an object for {key}")
    return value


def label(obj, key):
    value = obj.get(key)
    require(isinstance(value, str) and value.strip(), f"Missing {key}")
    return value


@dataclass(frozen=True)
class PinnedFile:
    path: Path
    digest: str

    @classmethod
    def load(cls, record, base):
        require(isinstance(record, dict), "Each pinned artifact needs a file record")
        value = label(record, "path")
        require("://" not in value, "Use a local path for each pinned artifact")
        path = (base / value).resolve(strict=True)
        digest = label(record, "sha256")
        require(path.is_file() and re.fullmatch(r"[0-9a-f]{64}", digest),
                f"Use a regular local file and SHA-256 for {path}")
        pinned = cls(path, digest)
        pinned.check()
        return pinned

    def check(self):
        require(sha256(self.path) == self.digest, f"SHA-256 mismatch for {self.path}")


def cutsite0(start0, end0, reverse):
    """Unclipped alignments. pysam reference_end excludes the terminal base."""
    require(0 <= start0 < end0, "Invalid alignment interval")
    return end0 - 5 if reverse else start0 + 4


@dataclass(frozen=True)
class IntervalIndex:
    spans: dict
    starts: dict

    @classmethod
    def make(cls, intervals):
        spans = defaultdict(list)
        for chrom, start, end in sorted(intervals):
            current = spans[chrom]
            if current and start <= current[-1][1]:
                current[-1] = current[-1][0], max(end, current[-1][1])
            else:
                current.append((start, end))
        return cls(dict(spans), {chrom: [start for start, _ in v] for chrom, v in spans.items()})

    def overlaps(self, chrom, start, end):
        intervals = self.spans.get(chrom, ())
        i = bisect_right(self.starts.get(chrom, ()), end - 1) - 1
        return i >= 0 and intervals[i][1] > start

    def records(self):
        for chrom, spans in self.spans.items():
            for start, end in spans:
                yield chrom, start, end


def read_bed(path, chrom_lengths):
    intervals = []
    with path.open() as stream:
        for row_number, line in enumerate(stream, 1):
            if not line.strip() or line.startswith("#"):
                continue
            fields = line.rstrip("\r\n").split("\t")
            require(len(fields) >= 3, f"Expected tab-separated BED fields at {path}:{row_number}")
            chrom, start, end = fields[0], int(fields[1]), int(fields[2])
            require(0 <= start < end <= chrom_lengths.get(chrom, -1),
                    f"Out-of-bounds or unmatched BED interval at {path}:{row_number}")
            intervals.append((chrom, start, end))
    require(intervals, f"Empty BED: {path}")
    return IntervalIndex.make(intervals)


def scored_peaks(peaks, blacklist, lengths):
    kept = [
        (chrom, start, end) for chrom, start, end in peaks.records()
        if chrom not in MITOCHONDRIAL and start >= REGION_GUARD
        and end + REGION_GUARD <= lengths[chrom]
        and not blacklist.overlaps(chrom, start - REGION_GUARD, end + REGION_GUARD)
    ]
    require(kept, "No peak has complete correction and scoring flanks outside the blacklist")
    return IntervalIndex.make(kept)


def make_manifest(manifest):
    manifest = manifest.resolve(strict=True)
    data = json_object(manifest)
    require(data.get("schema") == 1, "Unsupported footprint manifest schema")
    for key in ("sample", "study", "library", "source_release", "mapping_provenance",
                "duplicate_policy", "qc_review_receipt"):
        label(data, key)
    require(ASSEMBLY_SPECIES.get(data.get("assembly")) == data.get("species")
            and data.get("species") in ASSEMBLY_SPECIES.values(),
            "The candidate supports assembly-matched human GRCh38 or mouse GRCm38")
    require(data.get("alignment_convention") == ALIGNMENT_CONVENTION,
            "A native unshifted paired BAM is required. Fragment tables, shifted BAMs and signal tracks are ineligible.")
    require(data.get("disposition") == "candidate_only", "Use the candidate-only disposition")
    gates = object_field(data, "gates")
    require(all(type(gates.get(k)) is int and gates[k] > 0 for k in DEPTH_NAMES),
            "Provide reviewed, positive library depth gates")
    require(type(gates.get("minimum_mapq")) is int and 1 <= gates["minimum_mapq"] <= 254,
            "Provide a reviewed minimum mapped-read MAPQ")
    inputs = object_field(data, "inputs")
    require(inputs.keys() == INPUT_NAMES, "Provide exactly the seven named pinned input artifacts")
    files = {key: PinnedFile.load(value, manifest.parent) for key, value in inputs.items()}
    require(files["bam"].path.suffix == ".bam"
            and files["bai"].path == Path(str(files["bam"].path) + ".bai")
            and files["fai"].path == Path(str(files["fasta"].path) + ".fai"),
            "Use a native .bam and canonical adjacent .bam.bai and FASTA .fai indices")
    tool = object_field(data, "tobias")
    require(tool.get("version") == TOBIAS_VERSION, f"This protocol targets TOBIAS {TOBIAS_VERSION}")
    for key in ("environment_receipt", "pysam_version", "pybigwig_version"):
        label(tool, key)
    executable = PinnedFile.load(tool, manifest.parent)
    require(os.access(executable.path, os.X_OK), "The reviewed TOBIAS entry point is not executable")
    return data, files, executable


def expected_anchors(data, files):
    receipt = json_object(files["coordinate_receipt"].path)
    require(receipt.get("schema") == 1 and receipt.get("library") == data["library"]
            and receipt.get("alignment_convention") == ALIGNMENT_CONVENTION
            and receipt.get("bam_sha256") == files["bam"].digest
            and receipt.get("alignment_reference_sha256") == files["fasta"].digest,
            "The independent coordinate receipt does not match the library, BAM or mapping reference")
    label(receipt, "reference_source")
    label(receipt, "alignment_evidence")
    anchors = {}
    by_pair = defaultdict(list)
    rows = receipt.get("anchors")
    require(isinstance(rows, list) and all(isinstance(row, dict) for row in rows), "Invalid cutsite anchor list")
    for row in rows:
        name, chrom = label(row, "query_name"), label(row, "chrom")
        read, start, end, position = (row[k] for k in ("mate", "start0", "end0", "cutsite0"))
        group = row.get("read_group", "")
        reverse = row.get("reverse")
        require(isinstance(group, str) and type(reverse) is bool
                and all(type(x) is int for x in (read, start, end, position))
                and read in (1, 2) and position == cutsite0(start, end, reverse),
                "An audited anchor violates native alignment or TOBIAS coordinates")
        key = name, group, read
        require(key not in anchors, "Duplicate anchor read identity")
        anchors[key] = chrom, start, end, reverse, position
        by_pair[name, group].append((read, reverse))
    require(len(by_pair) >= 2 and all({a[0] for a in v} == {1, 2} and {a[1] for a in v} == {False, True}
                                     for v in by_pair.values()),
            "Record both orientations and mates of at least two independently audited read pairs")
    return anchors


def read_group(read):
    return read.get_tag("RG") if read.has_tag("RG") else ""


def verify_read(read, mapq):
    require(read.flag & 0x3 == 0x3 and not (read.flag & DROP_FLAGS)
            and (read.is_read1 != read.is_read2)
            and read.reference_id == read.next_reference_id and read.template_length
            and read.is_reverse != read.mate_is_reverse
            and mapq <= read.mapping_quality < 255
            and (not read.has_tag("NH") or read.get_tag("NH") == 1),
            f"Ineligible alignment in the approved input BAM: {read.query_name}")
    ends = read.cigartuples
    require(ends and ends[-1 if read.is_reverse else 0][0] == 0,
            f"TOBIAS bias estimation requires an unclipped 5′ match: {read.query_name}")
    return cutsite0(read.reference_start, read.reference_end, read.is_reverse)


def verify_pair(reads):
    require(len(reads) == 2, "Expected exactly two retained alignments per library read pair")
    first, second = reads
    require(first.is_read1 != second.is_read1
            and first.is_reverse != second.is_reverse
            and first.reference_id == second.reference_id
            and first.next_reference_start == second.reference_start
            and second.next_reference_start == first.reference_start
            and first.template_length == -second.template_length,
            f"Nonreciprocal alignments for {first.query_name}")
    span = max(first.reference_end, second.reference_end) - min(first.reference_start, second.reference_start)
    require(abs(first.template_length) == span, f"Template span disagrees with aligned ends for {first.query_name}")


def verify_reference_md5(fasta, sequence_records):
    for contig in sequence_records:
        if "M5" not in contig:
            continue
        digest = hashlib.md5(usedforsecurity=False)
        for start in range(0, contig["LN"], 2**20):
            sequence = fasta.fetch(contig["SN"], start, min(start + 2**20, contig["LN"]))
            digest.update(sequence.upper().encode("ascii"))
        require(digest.hexdigest() == contig["M5"].lower(),
                f"BAM @SQ M5 differs from the pinned FASTA for {contig['SN']}")


def preflight(data, files, work, pysam, cores):
    bam_path, fasta_path = files["bam"].path, files["fasta"].path
    anchors = expected_anchors(data, files)
    wanted = {(value[0], value[4]) for value in anchors.values()}
    observed = set()
    counts = Counter()
    anchor_counts = Counter()
    with pysam.FastaFile(str(fasta_path)) as fasta, pysam.AlignmentFile(str(bam_path), "rb") as bam:
        header = bam.header.to_dict()
        require(bam.has_index() and header.get("HD", {}).get("SO") == "coordinate",
                "BAM must be indexed and coordinate-sorted")
        bam.check_index()
        fasta_lengths = dict(zip(fasta.references, fasta.lengths))
        lengths = dict(zip(bam.references, bam.lengths))
        require(lengths and all(fasta_lengths.get(k) == v for k, v in lengths.items()),
                "BAM @SQ names and lengths must agree with the pinned mapping FASTA")
        verify_reference_md5(fasta, header.get("SQ", ()))
        peaks = read_bed(files["peaks"].path, lengths)
        blacklist = read_bed(files["blacklist"].path, fasta_lengths)
        regions = scored_peaks(peaks, blacklist, lengths)
        require(all(regions.overlaps(chrom, pos, pos + 1) for chrom, pos in wanted),
                "All independent cutsite anchors must lie inside retained scoring peaks")
        previous = (-1, -1)
        for read in bam.fetch(until_eof=True):
            position = verify_read(read, data["gates"]["minimum_mapq"])
            coordinate = read.reference_id, read.reference_start
            require(coordinate >= previous, "BAM read order disagrees with the coordinate-sort header")
            previous = coordinate
            chrom = read.reference_name
            require(0 <= position < lengths[chrom], "A TOBIAS cut site falls outside its reference contig")
            key = read.query_name, read_group(read), 1 if read.is_read1 else 2
            if key in anchors:
                require(key not in observed and anchors[key] ==
                        (chrom, read.reference_start, read.reference_end, read.is_reverse, position),
                        "BAM anchor alignment disagrees with the independent receipt")
                observed.add(key)
            if (chrom, position) in wanted:
                anchor_counts[chrom, position] += 1
            if chrom in MITOCHONDRIAL:
                counts["mitochondrial_reads"] += 1
            elif not blacklist.overlaps(chrom, position, position + 1):
                counts["usable_cuts"] += 1
                if regions.overlaps(chrom, position, position + 1):
                    counts["peak_cuts"] += 1
                elif (position >= REGION_GUARD and position + REGION_GUARD < lengths[chrom]
                      and not peaks.overlaps(chrom, position, position + 1)
                      and not blacklist.overlaps(chrom, position - REGION_GUARD, position + REGION_GUARD + 1)):
                    strand = "reverse" if read.is_reverse else "forward"
                    counts[f"background_{strand}_cuts"] += 1

    require(observed == anchors.keys(), "Not all audited anchor mates exist in the BAM")
    # Name sorting to scratch verifies exact mates without keeping a genome-sized name table.
    name_sorted = work / "preflight-pairs.bam"
    pysam.sort("-n", "-@", str(cores), "-T", str(work / "pair-sort"),
               "-o", str(name_sorted), str(bam_path))
    try:
        with pysam.AlignmentFile(str(name_sorted), "rb") as bam:
            for _, by_name in groupby(bam.fetch(until_eof=True), key=lambda read: read.query_name):
                lanes = defaultdict(list)
                for read in by_name:
                    lanes[read_group(read)].append(read)
                for pair in lanes.values():
                    verify_pair(pair)
                    if pair[0].reference_name not in MITOCHONDRIAL:
                        counts["nuclear_pairs"] += 1
    finally:
        name_sorted.unlink(missing_ok=True)
    for key in DEPTH_NAMES:
        require(counts[key] >= data["gates"][key],
                f"Observed {key}={counts[key]} is below the reviewed gate {data['gates'][key]}")
    counts["retained_peaks"] = sum(1 for _ in regions.records())
    counts["excluded_merged_peaks"] = sum(1 for _ in peaks.records()) - counts["retained_peaks"]
    return lengths, regions, dict(counts), anchor_counts


def commands(executable, files, regions, root, cores):
    executable = str(executable)
    corrected = root / "atacorrect" / "library_corrected.bw"
    return (
        [executable, "ATACorrect", "--bam", str(files["bam"].path),
         "--genome", str(files["fasta"].path), "--peaks", str(files["peaks"].path),
         "--regions-out", str(regions), "--blacklist", str(files["blacklist"].path), "--prefix", "library",
         "--outdir", str(root / "atacorrect"), "--read_shift", "4", "-5",
         "--extend", str(EXTENSION), "--norm-off", "--cores", str(cores)],
        [executable, "ScoreBigwig", "--signal", str(corrected), "--regions", str(regions),
         "--output", str(root / "footprints.bw"), "--score", "footprint", "--extend", "0",
         "--cores", str(cores)],
    )


def audit_track(track, lengths, allowed):
    header = track.chroms()
    require(header and all(lengths.get(chrom) == n for chrom, n in header.items())
            and all(chrom in header for chrom in allowed.spans),
            "Unexpected bigWig reference axis")
    observed = 0
    for chrom, start, end in allowed.records():
        for left in range(start, end, 100000):
            right = min(left + 100000, end)
            for low, high, value in track.intervals(chrom, left, right) or ():
                require(left <= low < high <= right and high - low == 1 and math.isfinite(value),
                        "A bigWig value is invalid or not stored at single-base resolution")
                observed += 1
    require(0 < observed == track.header()["nBasesCovered"],
            "A bigWig is empty or has stored signal outside its allowed intervals")
    return observed


def correction_regions(regions):
    """Match ATACorrect 0.17.5 expansion, strict overlap merge and context trim."""
    merged = []
    for chrom, start, end in regions.records():
        left, right = start - REGION_GUARD, end + REGION_GUARD
        if merged and merged[-1][0] == chrom and left < merged[-1][2]:
            merged[-1] = chrom, merged[-1][1], max(merged[-1][2], right)
        else:
            merged.append((chrom, left, right))
    return IntervalIndex.make((chrom, start + CORRECTION_FLANK, end - CORRECTION_FLANK)
                              for chrom, start, end in merged)


def result_summary(root, lengths, regions, anchor_counts, pybigwig):
    padded = correction_regions(regions)
    n_values = {}
    files = {kind: root / "atacorrect" / f"library_{kind}.bw"
             for kind in ("uncorrected", "bias", "expected", "corrected")}
    files["footprints"] = root / "footprints.bw"
    for kind, path in files.items():
        with pybigwig.open(str(path)) as track:
            n_values[kind] = audit_track(track, lengths, regions if kind == "footprints" else padded)
            if kind == "uncorrected":
                for (chrom, pos), expected in anchor_counts.items():
                    value = track.values(chrom, pos, pos + 1)[0]
                    require(value == expected, f"Raw TOBIAS count at {chrom}:{pos} differs from the native BAM")
    return n_values


def run(args):
    data, files, tobias = make_manifest(args.manifest)
    manifest_digest = sha256(args.manifest)
    output = args.output.resolve() if args.output else None
    require(output is None or not output.exists(), "Choose a new output directory")

    import pysam

    require(pysam.__version__ == data["tobias"]["pysam_version"], "pysam does not match the reviewed environment")
    with tempfile.TemporaryDirectory(prefix=".footprinting-", dir=output.parent if output else None) as work:
        root = Path(work)
        lengths, regions, qc, anchors = preflight(data, files, root, pysam, args.cores)
        if output is None:
            print(json.dumps({"disposition": "candidate_only", "review": "HOLD", "qc": qc,
                              "manifest_sha256": manifest_digest, "independent_anchor_positions": len(anchors)}, indent=2))
            return

        import pyBigWig

        require(pyBigWig.__version__ == data["tobias"]["pybigwig_version"],
                "pyBigWig does not match the reviewed environment")
        version = subprocess.check_output([str(tobias.path), "--version"], text=True).strip()
        require(version == TOBIAS_VERSION, "Installed TOBIAS does not match the pinned release")
        work_output = root / "candidate"
        work_output.mkdir()
        bed = work_output / "scoring-peaks.bed"
        bed.write_text("".join(f"{chrom}\t{start}\t{end}\n" for chrom, start, end in regions.records()))
        cli = commands(tobias.path, files, bed, work_output, args.cores)
        for command in cli:
            with (work_output / f"{command[1]}.log").open("wb") as log:
                subprocess.run(command, stdout=log, stderr=subprocess.STDOUT, check=True)
        readback = result_summary(work_output, lengths, regions, anchors, pyBigWig)
        for entry in [*files.values(), tobias]:
            entry.check()
        require(sha256(args.manifest) == manifest_digest, "The reviewed manifest changed during processing")
        # The official tool emits a debug pickle. It is not needed for review or recomputation.
        (work_output / "atacorrect" / "library_AtacBias.pickle").unlink(missing_ok=True)
        outputs = {str(p.relative_to(work_output)): sha256(p)
                   for p in sorted(work_output.rglob("*")) if p.is_file()}
        receipt = {"schema": 1, "disposition": "candidate_only", "scientific_review": "HOLD",
                   "manifest_sha256": manifest_digest, "study": data["study"], "sample": data["sample"], "library": data["library"],
                   "species": data["species"], "assembly": data["assembly"],
                   "source_release": data["source_release"], "mapping_provenance": data["mapping_provenance"],
                   "duplicate_policy": data["duplicate_policy"], "alignment_convention": ALIGNMENT_CONVENTION,
                   "qc_review_receipt": data["qc_review_receipt"], "gates": data["gates"], "qc": qc,
                   "cutsite_shift": [4, -5], "anchor_counts": [
                       {"chrom": c, "pos0": p, "reads": n} for (c, p), n in sorted(anchors.items())],
                   "tobias": {"version": version, "source": TOBIAS_SOURCE, "sha256": tobias.digest,
                              "environment_receipt": data["tobias"]["environment_receipt"]},
                   "pysam_version": pysam.__version__, "pybigwig_version": pyBigWig.__version__,
                   "commands": cli, "input_sha256": {k: f.digest for k, f in files.items()},
                   "nonzero_base_counts": readback, "output_sha256": outputs}
        (work_output / "candidate-receipt.json").write_text(json.dumps(receipt, indent=2) + "\n")

        lock = output.with_name(f".{output.name}.footprinting-lock")
        lock.mkdir()
        try:
            require(not output.exists(), "The output directory was already created")
            work_output.rename(output)
        finally:
            lock.rmdir()
        print(output / "candidate-receipt.json")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path, help="Reviewed local input manifest with SHA-256 pins")
    parser.add_argument("--output", type=Path, help="New private directory for a run. Omit to perform preflight only.")
    parser.add_argument("--cores", type=int, default=2)
    args = parser.parse_args()
    try:
        require(args.cores >= 1, "Use at least one core")
        run(args)
    except (ImportError, ValueError, OSError, KeyError, TypeError, subprocess.CalledProcessError) as exc:
        parser.exit(1, f"Footprinting candidate unavailable: {exc}\n")


if __name__ == "__main__":
    main()
