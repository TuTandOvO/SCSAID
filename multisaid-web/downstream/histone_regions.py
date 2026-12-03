"""Bounded read-only regional Histone profiles from a hashed BigWig projection."""

import json
import re
import sqlite3
from contextlib import closing
from pathlib import Path


class HistoneRegions:
    def __init__(self, cache):
        self.path = Path(cache).resolve() / "histone-regions.sqlite"
        self.records = {}
        self.panels = {}
        if self.path.is_file():
            with closing(self.connect()) as db:
                self.records = {
                    k: json.loads(v)
                    for k, v in db.execute("SELECT id,meta FROM library ORDER BY id")
                }
                self.panels = {
                    k: json.loads(v)
                    for k, v in db.execute("SELECT build,genes FROM genes")
                }

    def connect(self):
        return sqlite3.connect(self.path.as_uri() + "?mode=ro&immutable=1", uri=True)

    def catalog(self):
        return [dict(r, genes=self.panels[r["build"]]) for r in self.records.values()]

    def query(self, params):
        library = self.records.get(params.get("library", ""))
        if library is None:
            raise KeyError("Unknown Histone library for region profiles")
        selection = [library]
        if params.get("compare"):
            other = self.records.get(params["compare"])
            if other is None or other == library:
                raise ValueError("Select a different indexed comparison library")
            if any(other[k] != library[k] for k in ("study", "assay", "build")):
                raise ValueError(
                    "Regional profile comparison requires the same study, assembly and assay"
                )
            selection.append(other)
        mode = params.get("mode", "tes")
        panel = self.panels[library["build"]]
        sl = slice(None)
        if mode == "region":
            region = params.get("locus", "").replace(",", "")
            match = re.fullmatch(r"(chr[0-9A-Za-z]+):(\d{1,12})-(\d{1,12})", region)
            if not match:
                raise ValueError(
                    "Enter chromosome:start-end in 1-based inclusive coordinates"
                )
            chrom, start, end = match[1], int(match[2]), int(match[3])
            hits = [
                g
                for g in panel
                if g["chrom"] == chrom
                and g["window_start"] <= start <= end <= g["window_end"]
            ]
            if not hits or (start - 1) % 100 or end % 100:
                raise ValueError(
                    "Choose a full 100-bp-bin interval inside a registered genomic window"
                )
            genes = hits[:1]
            start0 = genes[0]["window_start"]
            sl = slice((start - start0) // 100, (end - start0 + 1) // 100)
            labels = [f"{chrom}:{p:,}-{p + 99:,}" for p in range(start, end + 1, 100)]
        elif mode in {"tes", "body"}:
            keys = {
                part.strip()
                for part in params.get("genes", "").split(",")
                if part.strip()
            }
            if keys - set(g[k] for g in panel for k in ("symbol", "id")):
                raise ValueError("Gene is outside this assembly's measured panel")
            genes = [
                g
                for g in panel
                if not keys or keys.intersection((g["symbol"], g["id"]))
            ]
            if mode == "tes":
                window = int(params.get("window", 3000))
                if window not in (1000, 2000, 3000):
                    raise ValueError("TES window must be 1000, 2000 or 3000 bp")
                sl = slice((3000 - window) // 100, (3000 + window) // 100)
                labels = [
                    f"{i:+d} to {i + 100:+d} bp" for i in range(-window, window, 100)
                ]
            else:
                labels = [f"{i}–{i + 2}%" for i in range(0, 100, 2)]
        else:
            raise ValueError("Mode must be tes, body or region")
        output = []
        with closing(self.connect()) as db:
            for source in selection:
                reads = []
                for gene in genes:
                    track = db.execute(
                        "SELECT signal,covered FROM track WHERE library=? AND gene=? AND mode=?",
                        (source["library"], gene["id"], mode),
                    ).fetchone()
                    if not track:
                        raise ValueError("Regional index lacks a selected measurement")
                    vals, covered = (json.loads(column)[sl] for column in track)
                    if len(vals) != len(labels) or len(vals) != len(covered):
                        raise ValueError(
                            "Regional bin count differs from the registered axis"
                        )
                    reads.append(
                        dict(
                            id=gene["id"],
                            symbol=gene["symbol"],
                            values=vals,
                            covered=covered,
                        )
                    )
                bins = [
                    [r["values"][i] for r in reads if r["values"][i] is not None]
                    for i in range(len(labels))
                ]
                output.append(
                    dict(
                        source,
                        mean=[sum(b) / len(b) if b else None for b in bins],
                        measured_genes=[len(b) for b in bins],
                        genes=reads,
                    )
                )
        return dict(
            mode=mode,
            unit="CPM",
            labels=labels,
            series=output,
            limitations=[
                "Original tracks use means over covered bases. Empty original bins remain missing. "
                "Corrected deduplicated fragment tracks include implicit zeroes. The covered column "
                "counts explicitly stored finite BigWig bases in both branches.",
                "TES and gene-body bins follow transcription direction. Custom regions use forward "
                "genomic coordinates. Gene-panel averages weight each measured gene equally.",
                "Within-study sample comparisons are descriptive; different antibodies and marks can "
                "have different signal scales. Scientific release status: HOLD.",
            ],
        )

    def export(self, result):
        fields = [
            "library",
            "study",
            "build",
            "assay",
            "target",
            "branch",
            "mode",
            "gene_id",
            "symbol",
            "bin",
            "mean_cpm",
            "explicitly_covered_bp",
            "source_sha256",
        ]

        def rows():
            for s in result["series"]:
                for g in s["genes"]:
                    for i, label in enumerate(result["labels"]):
                        yield dict(
                            library=s["library"],
                            study=s["study"],
                            build=s["build"],
                            assay=s["assay"],
                            target=s["target"],
                            branch=s["branch"],
                            mode=result["mode"],
                            gene_id=g["id"],
                            symbol=g["symbol"],
                            bin=label,
                            mean_cpm=g["values"][i],
                            explicitly_covered_bp=g["covered"][i],
                            source_sha256=s["source_sha256"],
                        )

        return fields, rows()
