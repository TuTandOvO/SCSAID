"""Build and query the published Roadmap skin chromatin-state reference tracks."""

import argparse
from collections import Counter, defaultdict
from contextlib import closing
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
from tempfile import TemporaryDirectory

ASSEMBLY = "GRCh38"
MODEL = "Roadmap 15-state core-marks model"
METHODS = "https://egg2.wustl.edu/roadmap/web_portal/chr_state_learning.html"
SOURCE = (
    "https://egg2.wustl.edu/roadmap/data/byFileType/chromhmmSegmentations/"
    "ChmmModels/coreMarks/jointModel/final/"
)
TRACKS = {
    "E057": "Foreskin keratinocytes, Roadmap E057",
    "E058": "Foreskin keratinocytes, Roadmap E058",
}
CHECKSUMS = {
    "E057": "f0e7fda9a80ca911312315e852f2ac04c669397939710998d87a1cae5bde7317",
    "E058": "6109653d8cbbadcaaf27850d801539feee330ce81d5b7e957fd3bbf0f73dd2d9",
}
MARKS = ("H3K4me3", "H3K4me1", "H3K36me3", "H3K27me3", "H3K9me3")
STATES = {
    "1_TssA": "Active TSS",
    "2_TssAFlnk": "Flanking active TSS",
    "3_TxFlnk": "Transcription at gene ends",
    "4_Tx": "Strong transcription",
    "5_TxWk": "Weak transcription",
    "6_EnhG": "Genic enhancers",
    "7_Enh": "Enhancers",
    "8_ZNF/Rpts": "Zinc-finger genes and repeats",
    "9_Het": "Heterochromatin",
    "10_TssBiv": "Bivalent or poised TSS",
    "11_BivFlnk": "Flanking bivalent TSS or enhancer",
    "12_EnhBiv": "Bivalent enhancer",
    "13_ReprPC": "Repressed Polycomb",
    "14_ReprPCWk": "Weak repressed Polycomb",
    "15_Quies": "Quiescent or low signal",
}
MAX_WINDOW = 500_000
SCHEMA = 1


def source_name(epigenome):
    return f"{epigenome}_15_coreMarks_hg38lift_mnemonics.bed.gz"


def digest(path):
    checksum = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            checksum.update(block)
    return checksum.hexdigest()


def bed_rows(path, sizes):
    with gzip.open(path, "rt", encoding="ascii") as stream:
        for number, line in enumerate(stream, 1):
            columns = line.rstrip("\n").split("\t")
            if len(columns) != 4:
                raise ValueError(f"Expected four BED columns in {path.name} row {number}")
            chrom, start, end, state = columns
            if (
                chrom not in sizes or state not in STATES
                or not start.isdecimal() or not end.isdecimal()
                or not 0 <= int(start) < int(end) <= sizes[chrom]
            ):
                raise ValueError(f"Invalid chromosome, interval, or state in {path.name} row {number}")
            yield chrom, int(start), int(end), state


def build_reference(source_dir, output):
    sizes = json.loads(
        (Path(__file__).resolve().parents[1] / "chromatin/reference_sizes.json").read_text()
    )["chromosomes"][ASSEMBLY]
    source_dir, output = Path(source_dir), Path(output).resolve()
    with TemporaryDirectory(prefix=".chromatin-states-", dir=output.parent) as stage:
        pending = Path(stage) / "states.sqlite"
        with closing(sqlite3.connect(pending)) as db, db:
            db.execute(f"PRAGMA user_version = {SCHEMA}")
            db.execute("CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
            db.execute(
                """CREATE TABLE segment (
                    track TEXT, chrom TEXT, start INTEGER, end INTEGER, state TEXT,
                    PRIMARY KEY (track, chrom, start, end, state)
                ) WITHOUT ROWID"""
            )
            tracks = {}
            for epigenome, label in TRACKS.items():
                path = source_dir / source_name(epigenome)
                expected = CHECKSUMS[epigenome]
                if digest(path) != expected:
                    raise ValueError(f"Reference checksum mismatch for {path.name}")
                max_span = 0
                count = 0

                def entries():
                    nonlocal count, max_span
                    for chrom, start, end, state in bed_rows(path, sizes):
                        count += 1
                        max_span = max(max_span, end - start)
                        yield epigenome, chrom, start, end, state

                # Projected BEDs can contain identical rows. Store one copy while
                # retaining conflicting assignments for the locus query.
                db.executemany("INSERT OR IGNORE INTO segment VALUES (?, ?, ?, ?, ?)", entries())
                if count == 0:
                    raise ValueError(f"Empty state track {epigenome}")
                tracks[epigenome] = {
                    "id": epigenome, "label": label, "sha256": expected,
                    "source_url": SOURCE + path.name, "max_span": max_span,
                }
            db.executemany("INSERT INTO metadata VALUES (?, ?)", (
                ("tracks", json.dumps(tracks)), ("chromosomes", json.dumps(sizes)),
            ))
        os.link(pending, output)


def partition(rows, start, end):
    """Return a disjoint partition of the requested interval, including lift-over gaps."""
    changes = defaultdict(Counter)
    changes[start]
    changes[end]
    for left, right, state in rows:
        changes[max(left, start)][state] += 1
        changes[min(right, end)][state] -= 1
    active = Counter()
    segments = []
    previous = start
    for point, updates in sorted(changes.items()):
        if previous < point:
            states = sorted(active, key=lambda state: int(state.split("_", 1)[0]))
            if segments and segments[-1]["states"] == states:
                segments[-1]["end"] = point
            else:
                segments.append({"start": previous, "end": point, "states": states})
        active.update(updates)
        active = +active
        previous = point
    return segments


class ChromatinStates:
    def __init__(self, index):
        self.path = Path(index).resolve(strict=True)
        try:
            with closing(self.connect()) as db:
                schema = db.execute("PRAGMA user_version").fetchone()[0]
                if schema != SCHEMA:
                    raise ValueError(f"Unexpected chromatin-state index schema {schema}")
                metadata = dict(db.execute("SELECT key, value FROM metadata"))
            self.tracks = json.loads(metadata["tracks"])
            self.chromosomes = json.loads(metadata["chromosomes"])
        except (sqlite3.Error, KeyError) as error:
            raise ValueError("Invalid chromatin-state index") from error
        if {key: track["sha256"] for key, track in self.tracks.items()} != CHECKSUMS:
            raise ValueError("Unexpected chromatin-state tracks or source checksums")

    def connect(self):
        return sqlite3.connect(self.path.as_uri() + "?mode=ro&immutable=1", uri=True)

    def catalog(self):
        return {
            "assembly": ASSEMBLY, "model": MODEL, "methods_url": METHODS, "marks": MARKS,
            "tracks": [{k: v for k, v in record.items() if k != "max_span"} for record in self.tracks.values()],
            "states": STATES, "max_window": MAX_WINDOW,
        }

    def query(self, params):
        if set(params) != {"track", "chrom", "start", "end", "assembly"} or params["assembly"] != ASSEMBLY:
            raise ValueError("Specify a GRCh38 reference track and interval")
        track, chrom = params["track"], params["chrom"]
        if track not in self.tracks or chrom not in self.chromosomes:
            raise ValueError("Unknown reference track or chromosome")
        if not all(re.fullmatch(r"[0-9]{1,9}", params[coord]) for coord in ("start", "end")):
            raise ValueError("Use integer, zero-based half-open coordinates")
        start, end = int(params["start"]), int(params["end"])
        if not 0 <= start < end <= self.chromosomes[chrom] or end - start > MAX_WINDOW:
            raise ValueError(f"Choose an interval of at most {MAX_WINDOW:,} bp within the chromosome")
        with closing(self.connect()) as db:
            rows = db.execute(
                """SELECT start, end, state FROM segment
                   WHERE track = ? AND chrom = ? AND start >= ? AND start < ? AND end > ?
                   ORDER BY start, end""",
                (track, chrom, max(0, start - self.tracks[track]["max_span"]), end, start),
            )
            segments = partition(rows, start, end)
        return {
            "track": track, "assembly": ASSEMBLY, "chrom": chrom, "start": start, "end": end,
            "segments": segments,
            "unmapped_bases": sum(s["end"] - s["start"] for s in segments if not s["states"]),
            "ambiguous_bases": sum(s["end"] - s["start"] for s in segments if len(s["states"]) > 1),
        }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Directory containing the two official Roadmap BED gzip files")
    parser.add_argument("output", type=Path, help="New SQLite index outside the public document root")
    args = parser.parse_args()
    try:
        build_reference(args.source, args.output)
    except (OSError, ValueError, sqlite3.Error) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
