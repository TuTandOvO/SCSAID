"""Offline contract checks. The subprocess stand-in never executes a JAR or samtools."""

from argparse import Namespace
import csv
import gzip
import json
from pathlib import Path
from subprocess import CompletedProcess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from . import chromhmm_fit as chromhmm


class ChromHMMFitTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        self.inputs = self.root / "inputs"
        self.inputs.mkdir()
        self.panel = self.root / "panel.tsv"
        self.sizes = self.root / "sizes.tsv"
        self.sizes.write_text("chr1\t425\n", encoding="ascii")
        self.jar = self.root / "never-executed.jar"
        self.jar.write_text("stub engine", encoding="ascii")
        self.args = Namespace(
            peaks=self.inputs, panel=self.panel, output=self.root / "candidate",
            jar=self.jar, jar_sha256=chromhmm.digest(self.jar), sizes=self.sizes,
            sizes_sha256=chromhmm.digest(self.sizes), assembly="GRCh38",
            input_mode="paired-bam", states=2, bin_size=200, threads=2, seed=1,
        )
        self.calls = []
        self.unpaired = "0\n"
        self.header = "@HD\tVN:1.6\n@SQ\tSN:chr1\tLN:425\n"
        self.segments = "chr1\t0\t200\tE1\nchr1\t200\t400\tE2\n"
        self.emissions = "State (emission order)\tH3K27ac\tH3K27me3\n1\t0.1\t0.9\n2\t0.8\t0.2\n"
        self.source_pin = patch.object(chromhmm, "CHROMHMM_JAR_SHA256", self.args.jar_sha256)
        self.source_pin.start()
        self.addCleanup(self.source_pin.stop)
        commands = patch.object(chromhmm.subprocess, "run", side_effect=self.command)
        commands.start()
        self.addCleanup(commands.stop)

    def alignment(self, name):
        path = self.inputs / name
        path.write_bytes(gzip.compress(b"BAM\x01" + name.encode(), mtime=0))
        return chromhmm.digest(path)

    def bam_panel(self):
        control = dict(control_accession="INPUT1", control_study="study", control_specimen="sample",
                       control_assembly="GRCh38", control_bam="input.bam", control_evidence="receipt-input",
                       control_sha256=self.alignment("input.bam"))
        return [
            dict(context="ctx", study="study", specimen="sample", assembly="GRCh38",
                 mark=mark, accession=f"IP{index}", bam=f"ip{index}.bam",
                 sha256=self.alignment(f"ip{index}.bam"), matching_evidence="receipt-model", **control)
            for index, mark in enumerate(("H3K27ac", "H3K27me3"))
        ]

    def write_panel(self, rows, columns=chromhmm.BAM_COLUMNS):
        with self.panel.open("w", newline="", encoding="utf-8") as stream:
            writer = csv.DictWriter(stream, fieldnames=columns, delimiter="\t")
            writer.writeheader()
            writer.writerows(rows)

    def command(self, command, **options):
        self.assertTrue(options["check"])
        self.calls.append(command)
        if command[0] == "samtools":
            stdout = {
                ("quickcheck", "-v"): "",
                ("view", "-H"): self.header,
                ("view", "-c", "-F", "0x1"): self.unpaired,
                ("view", "-c", "-f", "0x43", "-F", "0x90c"): "12\n",
            }[tuple(command[1:-1])]
            return CompletedProcess(command, 0, stdout=stdout)
        self.assertEqual(command[:4], ["java", "-Djava.awt.headless=true", "-jar", str(self.jar)])
        self.assertFalse(self.args.output.exists())
        if command[4] in {"BinarizeBam", "BinarizeBed"}:
            self.table = Path(command[-2]).read_text()
            self.staged_inputs = sorted(path.name for path in Path(command[-3]).iterdir())
            if command[4] == "BinarizeBam":
                self.staged_controls = sorted(path.name for path in Path(command[7]).iterdir())
            Path(command[-1]).mkdir()
        else:
            self.assertEqual(command[4], "LearnModel")
            self.assertEqual(command[-2:], ["2", "hg38"])
            model = Path(command[-3])
            model.mkdir()
            (model / "ctx_2_segments.bed").write_text(self.segments, encoding="ascii")
            (model / "emissions_2.txt").write_text(self.emissions, encoding="ascii")
        return CompletedProcess(command, 0)

    def candidate(self):
        return json.loads((self.args.output / "candidate.json").read_text())

    def test_paired_mark_and_control_contract(self):
        self.write_panel(self.bam_panel())
        chromhmm.fit(self.args)
        binarize = self.calls[-2]
        self.assertEqual(binarize[4:7], ["BinarizeBam", "-paired", "-c"])
        self.assertEqual(binarize[8:11], ["-b", "200", str(self.sizes)])
        self.assertEqual(self.table, "ctx\tH3K27ac\t0000.bam\t0000.bam\nctx\tH3K27me3\t0001.bam\t0000.bam\n")
        self.assertEqual(self.staged_controls, ["0000.bam"])
        self.assertEqual(self.staged_inputs, ["0000.bam", "0001.bam"])
        self.assertEqual(sum(c[:2] == ["samtools", "quickcheck"] for c in self.calls), 3)
        result = self.candidate()
        self.assertEqual(result["status"], "scientific review required")
        self.assertEqual(result["chromhmm_version"], "1.28")
        self.assertEqual(result["unsegmented_chromosome_tails"], {"chr1": [400, 425]})
        self.assertEqual(result["inputs"][0]["control_proper_primary_first_reads"], 12)
        self.assertEqual(result["inputs"][0]["control_sha256"], chromhmm.digest(self.inputs / "input.bam"))
        self.assertEqual(result["segments"][0]["sha256"],
                         chromhmm.digest(self.args.output / "model" / "ctx_2_segments.bed"))
        self.assertEqual(result["emissions_sha256"],
                         chromhmm.digest(self.args.output / "model" / "emissions_2.txt"))

    def test_requires_matching_and_distinct_controls(self):
        for field, bad in (("control_specimen", "different"), ("control_assembly", "GRCh37"),
                           ("control_accession", "IP0"), ("matching_evidence", "different")):
            with self.subTest(field=field):
                rows = self.bam_panel()
                rows[0][field] = bad
                self.write_panel(rows)
                with self.assertRaises(ValueError):
                    chromhmm.fit(self.args)
        rows = self.bam_panel()
        rows[0]["control_sha256"] = rows[1]["sha256"]
        self.write_panel(rows)
        with self.assertRaisesRegex(ValueError, "distinct library"):
            chromhmm.fit(self.args)
        self.assertFalse(self.calls)

    def test_preflight_blocks_invalid_sources(self):
        rows = self.bam_panel()
        self.write_panel(rows)
        self.header = "@SQ\tSN:chr1\tLN:400\n"
        with self.assertRaisesRegex(ValueError, "reference names or lengths"):
            chromhmm.fit(self.args)
        self.header = "@SQ\tSN:chr1\tLN:425\n"
        self.unpaired = "1\n"
        with self.assertRaisesRegex(ValueError, "paired-end flag"):
            chromhmm.fit(self.args)
        (self.inputs / "ip0.bam").write_bytes(b"checksum changed")
        with self.assertRaisesRegex(ValueError, "Checksum mismatch"):
            chromhmm.fit(self.args)
        outside = self.root / "outside.bam"
        outside.write_bytes(b"elsewhere")
        (self.inputs / "escaped.bam").symlink_to(outside)
        rows[0]["bam"] = "escaped.bam"
        self.write_panel(rows)
        with self.assertRaisesRegex(ValueError, "inside the provided input"):
            chromhmm.fit(self.args)
        self.assertFalse(any(c[0] == "java" for c in self.calls))
        self.assertFalse(self.args.output.exists())

    def test_refuses_inexact_output(self):
        self.write_panel(self.bam_panel())
        self.emissions = self.emissions.replace("0.8", "1.8")
        with self.assertRaisesRegex(ValueError, "Invalid probabilities"):
            chromhmm.fit(self.args)
        self.assertFalse(self.args.output.exists())
        self.emissions = self.emissions.replace("1.8", "0.8")
        self.segments = "chr1\t0\t200\tE1\n"
        with self.assertRaisesRegex(ValueError, "Segmentation does not cover"):
            chromhmm.fit(self.args)
        self.assertFalse(self.args.output.exists())

    def test_preserves_narrow_peak_mode(self):
        self.args.input_mode = "narrow-peaks"
        rows = []
        for index, mark in enumerate(("H3K27ac", "H3K27me3")):
            bed = self.inputs / f"peak{index}.bed"
            bed.write_text("chr1\t100\t200\n", encoding="ascii")
            rows.append(dict(context="ctx", study="study", specimen="sample", assembly="GRCh38", mark=mark,
                             accession=f"PEAK{index}", bed=bed.name, sha256=chromhmm.digest(bed),
                             matching_evidence="receipt-model", peak_kind="narrow"))
        self.write_panel(rows, chromhmm.COLUMNS)
        chromhmm.fit(self.args)
        self.assertEqual(self.calls[0][4:10], ["BinarizeBed", "-peaks", "-e", "1", "-b", "200"])
        self.assertEqual(self.table, "ctx\tH3K27ac\t0000.bed\nctx\tH3K27me3\t0001.bed\n")
        self.assertEqual(self.candidate()["inputs"][0]["peak_rows"], 1)
