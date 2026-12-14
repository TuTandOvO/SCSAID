"""Prepare a private, checksum-pinned WT1 epidermis panel for ChromHMM 1.28."""

import argparse
from collections import Counter
import csv
import gzip
from itertools import zip_longest
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from .chromhmm_fit import COLUMNS, digest, read_sizes, verify

# These pins identify the reviewed files, not a general authorization to fit
# other pools whose replicate numbers happen to match.
SOFT = "df5b24e40943ed4c4335b1fccf53f21312a3d457d246c31168cc9f985dd46127"
PINS = {
    "GSE302477.soft.gz": SOFT,
    "catalog.json": "1174c3d3b5ef20d9c921d3db8cecc8c6ecad9f858b6de19a626cab6145b4d8b5",
    "manifest.json": "8e73d72fd487157e6723339d972154dff2d694b3c5002ad2df66eacb4c81b2a5",
    "GSE302477.json": "35a100cc0278b5240654a5d9e84cc494ac2aea18a66c68d2bcba5dc182b57700",
    "mm10.chrom.sizes": "55463d59f400b2c8260d100f4b521800ee773fa9711fe3f6dad9c7887db2574f",
}
MARKS = {"H3K4me2": ("GSM9104763", "NKC32"), "H3K4me3": ("GSM9104764", "NKC33")}
AUTOSOMES = tuple(f"chr{i}" for i in range(1, 20))
RELEASE = "20261125-chromatin-v1"
DESIGN = ((3, 200), (2, 200), (4, 200), (3, 400))
SEED = 302477


def check(condition, reason):
    if not condition:
        raise ValueError(reason)


def check_geo(text, gsm, title, mark):
    parts = text.split("^SAMPLE = " + gsm + "\n")
    check(len(parts) == 2, f"Missing or repeated sample {gsm}")
    lines = parts[1].split("\n^", 1)[0].splitlines()
    expected = {
        "!Sample_title = " + title, "!Sample_organism_ch1 = Mus musculus",
        "!Sample_source_name_ch1 = Epidermis",
        "!Sample_characteristics_ch1 = number of_mice_pooled: 2",
        "!Sample_characteristics_ch1 = antibody: " + mark,
        "!Sample_characteristics_ch1 = treatment: Corn Oil",
        "!Sample_characteristics_ch1 = genotype: K14-CreERT +; LSD1 fl/fl",
    }
    check(expected.issubset(lines), f"WT1 identity or antibody mismatch for {gsm}")
    check(any(line.startswith("!Sample_data_processing = Assembly: Mus musculus GRCm38/mm10 ")
              for line in lines), f"Assembly mismatch for {gsm}")
    protocols = [line for line in lines if line.startswith("!Sample_treatment_protocol_ch1 = ")]
    check(len(protocols) == 1 and "WT1 contained dorsal epidermis from 2 mice" in protocols[0],
          f"No explicit WT1 pool evidence for {gsm}")
    return protocols[0]


def write_bed(native, final, bed, output, sizes):
    """Compare all source calls, including records outside the model scope."""
    by_chrom = Counter()
    with gzip.open(native, "rt") as first, gzip.open(final, "rt") as second, \
            gzip.open(bed, "rt") as third, output.open("x", encoding="ascii") as dest:
        for i, lines in enumerate(zip_longest(first, second, third), 1):
            check(None not in lines, "Different peak counts across the three files")
            a, b, c = (line.rstrip("\r\n").split("\t") for line in lines)
            # The release replaces peak names. All other narrowPeak fields must match.
            check(len(a) == len(b) == 10 and a[:3] == b[:3] == c[:3] and a[4:] == b[4:],
                  f"Peak identity or score mismatch at row {i}")
            chrom, start, end = a[:3]
            check(chrom in sizes and 0 <= int(start) < int(end) <= sizes[chrom]
                  and 0 <= int(a[9]) < int(end) - int(start), f"Bad interval or summit at row {i}")
            by_chrom[chrom] += 1
            if chrom in AUTOSOMES:
                dest.write("\t".join(a[:3]) + "\n")
    return by_chrom


def prepare(root, output):
    if output.exists():
        raise FileExistsError(output)
    for name, sha in PINS.items():
        verify(root / name, sha)
    with gzip.open(root / "GSE302477.soft.gz", "rt", encoding="utf-8") as source:
        geo = source.read()
    index = json.loads((root / "manifest.json").read_bytes())
    catalog = json.loads((root / "catalog.json").read_bytes())
    study = json.loads((root / "GSE302477.json").read_bytes())
    sizes = read_sizes(root / "mm10.chrom.sizes")
    check(index["release"] == RELEASE and index["source_release"] == catalog["archive"] ==
          study["source"]["release"] and sizes == catalog["chromosomes"]["GRCm38"],
          "Assembly or source release mismatch")
    receipt = dict(release=RELEASE, inputs=PINS, status="HOLD", release_eligible=False, libraries=[])
    protocols = set()
    with TemporaryDirectory(dir=output.parent) as tmp:
        work = Path(tmp) / "wt1"
        work.mkdir()
        lengths = work / "sizes.tsv"
        lengths.write_text("".join(f"{chrom}\t{sizes[chrom]}\n" for chrom in AUTOSOMES))
        rows = []
        for mark, (gsm, prefix) in MARKS.items():
            title = f"{prefix}_{mark}_WT1"
            protocols.add(check_geo(geo, gsm, title, mark))
            exp, = [item for item in catalog["experiments"] if gsm in item["replicates"]]
            check(exp["replicates"] == [gsm] and exp["target"] == mark and exp["assembly"] == "GRCm38"
                  and exp["study"] == "GSE302477" and exp["assay"] == "CUTRUN" and not exp["fallback"]
                  and exp["method"] == "single_replicate_passthrough" and exp["peak_type"] == "narrowPeak",
                  f"Unverified experiment for {gsm}")
            key = exp["id"]
            entry = study["experiments"][key]
            lib, = entry["libraries"]
            check(lib["gsm"] == gsm and lib["title"] == title and not lib["warnings"]
                  and lib["layout"] == "PAIRED" and lib["usableLibrarySize"] > 0,
                  f"Check the archived QC or accession for {gsm}")
            pins = {}
            for filename in (gsm + ".narrowPeak.gz", key + ".narrowPeak.gz", key + ".bed.gz"):
                item, = [r for r in index["artifacts"] if r["path"].endswith("/" + filename)]
                file = root / filename
                check(item["assembly"] == "GRCm38" and item["bytes"] == file.stat().st_size
                      and (item.get("sample") == gsm or item.get("experiment") == key),
                      f"Unexpected artifact for {gsm}")
                verify(file, item["sha256"])
                pins[filename] = item["sha256"]
            bed = work / (gsm + ".bed")
            counts = write_bed(*(root / name for name in pins), bed, sizes)
            check(counts == entry["chromosomePeaks"] and sum(counts.values()) == exp["peaks"]
                  and all(counts[ch] for ch in AUTOSOMES), "Unexpected chromosome coverage")
            retained = sum(counts[ch] for ch in AUTOSOMES)
            receipt["libraries"].append(dict(gsm=gsm, mark=mark, files=pins, peak_rows=retained,
                                              omitted=sum(counts.values()) - retained, bed_sha256=digest(bed)))
            rows.append(("WT1", "GSE302477", "WT1", "GRCm38", mark, gsm, bed.name, digest(bed),
                         f"GSE302477 SOFT {SOFT} named WT1 two-mouse epidermis pool, sample titles and treatment protocols",
                         "narrow"))
        check(len(protocols) == 1, "The source records disagree about the WT1 pool")
        with (work / "panel.tsv").open("x", newline="") as stream:
            csv.writer(stream, delimiter="\t", lineterminator="\n").writerows([COLUMNS, *rows])
        receipt.update(panel_sha256=digest(work / "panel.tsv"), sizes_sha256=digest(lengths))
        (work / "inputs.json").write_text(json.dumps(receipt, indent=2) + "\n")
        work.rename(output)
    return receipt


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    print(json.dumps(prepare(args.source, args.output), indent=2))
