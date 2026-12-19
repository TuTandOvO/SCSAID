#!/usr/bin/env python3
"""Audit GSE231658 controls in 250,000-pair prefixes. Read-only archive inputs.

One isolated task per library. Adapted from ops/wgbs_mask_validation/
probe_conversion_control.py with masks from internal_downstream_20261202_02.
Missing controls in this prefix do not establish absence from the whole run.
"""

import argparse
import csv
import gzip
import json
import os
import re
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

import hashlib
from collections import defaultdict


SCRIPT = Path(__file__).resolve()


def sha256(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def paired_prefix(files, dest, pairs):
    with gzip.open(files[0], "rb") as r1, gzip.open(files[1], "rb") as r2, \
            gzip.open(dest[0], "wb", compresslevel=1) as w1, gzip.open(dest[1], "wb", compresslevel=1) as w2:
        for _ in range(pairs):
            ids = []
            for source, output in ((r1, w1), (r2, w2)):
                header, seq, plus, qual = (source.readline() for _ in range(4))
                if (not header.startswith(b"@") or not plus.startswith(b"+")
                        or len(seq.rstrip()) != len(qual.rstrip()) or not seq.strip()):
                    raise ValueError("Missing or invalid FASTQ record in paired prefix")
                ids.append(re.sub(rb"/[12]$", b"", header.split()[0]))
                output.writelines((header, seq, plus, qual))
            if ids[0] != ids[1]:
                raise ValueError("Raw WGBS mates disagree in read order")


def execute(command, log, *, env=None):
    with log.open("w") as stream:
        print(" ".join(map(str, command)), file=stream, flush=True)
        subprocess.run(command, stdout=stream, stderr=subprocess.STDOUT, check=True, env=env)


def paired_align(bismark, bin_dir, reference, reads, destination, tmp, log):
    destination.mkdir()
    execute([bismark, "--bowtie2", "--path_to_bowtie2", bin_dir, "--samtools_path", bin_dir,
             "--bam", "--temp_dir", tmp, "--output_dir", destination, reference,
             "-1", reads[0], "-2", reads[1]], log)
    bam, = destination.glob("*.bam")
    return bam


def records(samtools, path):
    count = int(subprocess.check_output([samtools, "view", "-c", path]))
    if count % 2:
        raise ValueError(f"Expected complete pairs in {path}")
    return count // 2


def read_report(path):
    states = {}
    for line in path.read_text().splitlines():
        match = re.fullmatch(r"Total (methylated C's|C to T conversions) in (CpG|CHG|CHH) context:\s*(\d+)", line)
        if match:
            label, context, count = match.groups()
            state = "methylated" if label.startswith("methylated") else "unmethylated"
            counts = states.setdefault(context, {})
            value = int(count)
            if counts.setdefault(state, value) != value:
                raise ValueError(f"Inconsistent repeated counts in {path}")
    if set(states) != {"CpG", "CHG", "CHH"} or any(set(v) != {"methylated", "unmethylated"} for v in states.values()):
        raise ValueError(f"Incomplete control methylation counts in {path}")
    total = sum(sum(counts.values()) for counts in states.values())
    if total == 0:
        raise ValueError("No usable calls from the aligned control observations")
    return states, total, 100 * sum(v["unmethylated"] for v in states.values()) / total


def probe(root, reference, gsm, run, stage, pairs, tissue, trim3):
    manifest = root / "lzm/WGBS/qc_raw_20261111/raw_fastq_manifest.tsv"
    with manifest.open(newline="") as handle:
        rows = [row for row in csv.DictReader(handle, delimiter="\t") if row["run"] == run]
    rows.sort(key=lambda row: row["filename"])
    if ([row["filename"] for row in rows] != [f"{run}_1.fastq.gz", f"{run}_2.fastq.gz"]
            or any((row["gsm"], row["gse"], row["species"]) != (gsm, "GSE231658", "Mus musculus") for row in rows)):
        raise ValueError(f"Unexpected paired raw FASTQ manifest entry for {run}")
    files = [Path(row["path"]) for row in rows]
    if any(path.stat().st_size != int(row["expected_bytes"]) for path, row in zip(files, rows)):
        raise ValueError(f"Archived FASTQ size differs from verified manifest for {run}")
    tool_bin = root / "ChIP_CUT/preprocessing/software/envs/chip_cut_preprocess_v1/bin"
    samtools = tool_bin / "samtools"
    suite = root / "software/bismark-0.25.1"
    extractor = suite / "bismark_methylation_extractor"
    bismark = suite / "bismark"
    dedup = suite / "deduplicate_bismark"
    cutadapt = root / "software/cutadapt-5.2-gpfs"
    env = dict(os.environ, PYTHONPATH=str(cutadapt), LC_ALL="C")
    sample_report = {
        "gsm": gsm, "run": run, "input_prefix_pairs": pairs, "tissue": tissue,
        "planned_mask": {"r1_5prime": 5, "r2_5prime": 20, "r2_3prime": trim3},
        "probe_sha256": sha256(SCRIPT),
        "sampling": "first complete pairs from the raw FASTQ archive",
        "raw_manifest_sha256": sha256(manifest), "raw_archive_recorded_md5": [row["expected_md5"] for row in rows],
        "control_reference": "NC_001416.1", "control_reference_sha256": sha256(reference / "NC_001416.1.fa"),
        "host_reference": "mm10", "bismark_version": "0.25.1", "cutadapt_version": "5.2",
        "executables_sha256": {path.name: sha256(path) for path in (bismark, extractor, dedup, samtools, tool_bin / "bowtie2")},
    }
    if sample_report["control_reference_sha256"] != "78a78913d3585570fa28b7cec05e4fcf067c1aaa3740d37a377f2babda70618c":
        raise ValueError("Control sequence differs from the archived positive control")
    with TemporaryDirectory(prefix="multisaid-wgbs-control-", dir=str(stage)) as folder:
        work = Path(folder)
        raw = [work / "reads1.fq.gz", work / "reads2.fq.gz"]
        paired_prefix(files, raw, pairs)
        sample_report["uncompressed_input_prefix_sha256"] = [hashlib.sha256(gzip.decompress(path.read_bytes())).hexdigest() for path in raw]
        trimmed = [work / "trim1.fq.gz", work / "trim2.fq.gz"]
        execute([tool_bin / "python3", "-m", "cutadapt", "-j", "2", "-q", "20,20", "--max-n", "0.1", "-m", "20",
                 "-a", "AGATCGGAAGAGCACACGTCTGAACTCCAGTCA", "-A", "AGATCGGAAGAGCGTCGTGTAGGGAAAGAGTGT",
                 "-o", trimmed[0], "-p", trimmed[1], *raw], stage / "trim.log", env=env)
        bam = paired_align(bismark, tool_bin, reference, trimmed, work / "control", work, stage / "control.log")
        aligned = records(samtools, bam)
        sample_report["pairs_initially_aligned_to_control"] = aligned
        if aligned == 0:
            return dict(sample_report, status="control_not_observed_in_prefix")
        candidate = [work / "candidate1.fq.gz", work / "candidate2.fq.gz"]
        execute([samtools, "fastq", "-n", "-1", candidate[0], "-2", candidate[1],
                 "-0", "/dev/null", "-s", "/dev/null", bam], stage / "control-readback.log")
        host_ref = root / "lzm/WGBS/processing_20261115/reference/mm10"
        mapped_host = paired_align(bismark, tool_bin, host_ref, candidate, work / "host", work, stage / "host.log")
        mapped_names = work / "host_read_names.txt"
        with mapped_names.open("w") as output:
            with subprocess.Popen([samtools, "view", mapped_host], stdout=subprocess.PIPE, text=True) as process:
                for line in process.stdout:
                    output.write(line.split("\t", 1)[0] + "\n")
                if process.wait():
                    raise subprocess.CalledProcessError(process.returncode, process.args)
        control_only = work / "control_only.bam"
        rejected = records(samtools, mapped_host)
        if rejected:
            execute([samtools, "view", "-N", mapped_names, "-U", control_only, "-b", "-o", "/dev/null", bam],
                    stage / "exclude-host.log")
        else:
            os.link(bam, control_only)
        kept = records(samtools, control_only)
        if kept + rejected != aligned:
            raise ValueError("Control and host exclusion counts did not reconcile")
        sample_report.update(pairs_removed_due_to_host_alignment=rejected, control_specific_pairs=kept)
        if kept == 0:
            return dict(sample_report, status="no_control_specific_pairs_in_prefix")
        execute([dedup, "--bam", "--samtools_path", tool_bin, "--output_dir", work, "--outfile", "control_specific",
                 control_only], stage / "dedup.log")
        filtered, = work.glob("*.deduplicated.bam")
        sample_report["control_specific_pairs_after_dedup"] = records(samtools, filtered)
        tail_mask = ["--ignore_3prime_r2", str(trim3)] if trim3 else []
        execute([extractor, "--paired-end", "--no_overlap", "--mbias_only", "--samtools_path", tool_bin,
                 "--ignore", "5", "--ignore_r2", "20", *tail_mask, "--output_dir", stage, filtered],
                stage / "extract.log")
        report, = stage.glob("*splitting_report.txt")
        counts, measured, fraction = read_report(report)
        sample_report.update(status="control_measured_in_prefix", counts_by_context=counts, cytosine_calls=measured,
                             observed_conversion_pct=fraction, mask=sample_report['planned_mask'])
    return sample_report


def inventory(manifest, counts):
    groups = defaultdict(list)
    with manifest.open() as f:
        for r in csv.DictReader(f, delimiter='\t'):
            if r['gse'] == 'GSE231658':
                groups[r['gsm']].append(r)
    if sha256(counts) != '58b9fc754b31b5cccfd7683f211fe8a47f37274f890aa9c0f34e83f47e305ade':
        raise ValueError('Corrected manifest mismatch')
    with counts.open() as f:
        masks = {r['sample']:r for r in csv.DictReader(f,delimiter='\t') if r['tissue'] in ('dorsal', 'tail')}
    if len(groups) != 22 or groups.keys()!=masks.keys():
        raise ValueError('Inconsistent cohort')
    result = []
    for gsm in sorted(groups):
        reads = sorted(groups[gsm], key=lambda r:r['filename'])
        run = reads[0]['run']
        if (len(reads) != 2 or any(r['run'] != run or r['species'] != 'Mus musculus' for r in reads)
                or [r['filename'] for r in reads] != [f'{run}_{i}.fastq.gz' for i in (1,2)]):
            raise ValueError('Inconsistent paired-end manifest for '+gsm)
        row = masks[gsm]
        tissue = row['tissue']
        trim3 = 7 if tissue == 'dorsal' else 0
        if tuple(int(row[k]) for k in ['r1_5','r2_5','r2_3']) != (5,20,trim3):
            raise ValueError('Unexpected masks for '+gsm)
        result.append((gsm, run, tissue, trim3))
    if len({x[1] for x in result}) != 22:
        raise ValueError('Duplicate run')
    return result


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('out',type=Path, help='new scratch root for the per-library summaries')
    p.add_argument('--root',type=Path,default=Path.home()/'multiSAID')
    p.add_argument('--index',type=int,choices=range(1,23),help='1-based study index, omitted to list tasks')
    args = p.parse_args()
    root = args.root.resolve()
    wg = root/'lzm/WGBS'
    reference = wg/'conversion_control_probe_20261124_v1/reference'
    tasks = inventory(wg/'qc_raw_20261111/raw_fastq_manifest.tsv',
                      wg/'internal_downstream_20261202_02/counts/qc/manifest.tsv')
    if args.index is None:
        for i,task in enumerate(tasks,1):
            print(i,*task,sep='\t')
        return
    gsm, run, tissue, trim3 = tasks[args.index-1]
    os.umask(0o077)
    out = args.out.resolve()
    stage = out/gsm
    stage.mkdir(parents=True,exist_ok=False)
    os.chdir(stage)
    report = probe(root, reference, gsm, run, stage, 250000, tissue, trim3)
    with (stage/'summary.tmp').open('x') as f:
        json.dump(report,f,indent=2,allow_nan=False)
        f.write('\n')
    (stage/'summary.tmp').rename(stage/'summary.json')
    print(gsm, run, report['status'], report['pairs_initially_aligned_to_control'])


if __name__ == '__main__':
    main()
