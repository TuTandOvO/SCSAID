"""Check reproducibility of individual ChromHMM inputs within each treatment.

GSE302477 narrow peaks only. Never infer that marks share a pool from their
sample titles. This check does not fit, annotate or approve chromatin states.
"""
import argparse
from collections import Counter, defaultdict
import gzip
from itertools import combinations
import json
from pathlib import Path

from .chromhmm_fit import read_sizes, verify
from .chromhmm_wt1 import AUTOSOMES, PINS, RELEASE, check

POOLS = ("WT1", "WT2", "KO1", "KO2", "KO3")
MARKS = ("H3K4me2", "H3K4me3")
WIDTHS = (200, 400)


def sample_metadata(geo, gsm, title, mark, group):
    sections = geo.split(f"^SAMPLE = {gsm}\n")
    check(len(sections) == 2, f"Missing or repeated sample {gsm}")
    lines = sections[1].split("\n^", 1)[0].splitlines()
    treatment = "Corn Oil" if group.startswith("WT") else "Tamoxifen"
    mice = 1 if group == "KO3" else 2
    expected = {
        "!Sample_title = ": title,
        "!Sample_organism_ch1 = ": "Mus musculus",
        "!Sample_source_name_ch1 = ": "Epidermis",
        "!Sample_characteristics_ch1 = number of_mice_pooled: ": str(mice),
        "!Sample_characteristics_ch1 = antibody: ": mark,
        "!Sample_characteristics_ch1 = treatment: ": treatment,
        "!Sample_characteristics_ch1 = genotype: ": "K14-CreERT +; LSD1 fl/fl",
    }
    for prefix, value in expected.items():
        check([s for s in lines if s.startswith(prefix)] == [prefix + value],
              f"Missing or conflicting {prefix} for {gsm}")
    check(any(s.startswith("!Sample_data_processing = Assembly: Mus musculus GRCm38/mm10")
              for s in lines), f"Unverified assembly for {gsm}")
    return treatment, mice


def load_peaks(path, sizes, expected):
    counts = Counter()
    peaks = defaultdict(list)
    with gzip.open(path, "rt") as source:
        for line in source:
            fields = line.rstrip("\r\n").split("\t")
            check(len(fields) == 10, "Expected narrowPeak records")
            chrom = fields[0]
            start, end = map(int, fields[1:3])
            check(chrom in sizes and 0 <= start < end <= sizes[chrom] and
                  0 <= int(fields[9]) < end - start, f"Invalid interval or summit in {path.name}")
            counts[chrom] += 1
            if chrom in AUTOSOMES:
                peaks[chrom].append((start, end))
    check(counts == expected and set(peaks) == set(AUTOSOMES), f"Chromosome mismatch for {path.name}")
    return peaks


def occupied(intervals, length, width):
    """Return merged half-open runs of occupied complete bins."""
    runs = []
    limit = length // width
    for start, end in sorted(intervals):
        left, right = start // width, min(limit, (end + width - 1) // width)
        if left >= right:
            continue
        if runs and left <= runs[-1][1]:
            runs[-1] = runs[-1][0], max(right, runs[-1][1])
        else:
            runs.append((left, right))
    return runs


def overlap(a, b):
    i = j = count = 0
    while i < len(a) and j < len(b):
        left = max(a[i][0], b[j][0])
        right = min(a[i][1], b[j][1])
        count += max(0, right - left)
        if a[i][1] == right:
            i += 1
        if b[j][1] == right:
            j += 1
    return count


def compare(left, right, sizes, width):
    check(left["treatment"] == right["treatment"] and left["mark"] == right["mark"]
          and left["gsm"] != right["gsm"], "Require distinct libraries of one mark and treatment")
    a = b = common = 0
    for chrom in AUTOSOMES:
        x, y = [occupied(sample["peaks"][chrom], sizes[chrom], width) for sample in (left, right)]
        a += sum(end - start for start, end in x)
        b += sum(end - start for start, end in y)
        common += overlap(x, y)
    check(a and b, "No complete bins for a library")
    union = a + b - common
    return dict(left=left["gsm"], right=right["gsm"], width=width, left_bins=a, right_bins=b,
                shared=common, union=union, jaccard=common / union, left_supported=common / a,
                right_supported=common / b)


def audit(root):
    for name, digest in PINS.items():
        verify(root / name, digest)
    with gzip.open(root / "GSE302477.soft.gz", "rt") as source:
        geo = source.read()
    manifest, catalog, study = [json.loads((root / name).read_bytes()) for name in
                                ("manifest.json", "catalog.json", "GSE302477.json")]
    sizes = read_sizes(root / "mm10.chrom.sizes")
    check(manifest["release"] == RELEASE and sizes == catalog["chromosomes"]["GRCm38"] and
          manifest["source_release"] == catalog["archive"] == study["source"]["release"],
          "Assembly or source mismatch")
    samples = []
    comparisons = []
    for offset, mark in enumerate(MARKS):
        libraries = []
        for i, group in enumerate(POOLS):
            index = 3 * i + offset
            gsm, title = f"GSM{9104763 + index}", f"NKC{32 + index}_{mark}_{group}"
            treatment, mice = sample_metadata(geo, gsm, title, mark, group)
            exp, = [r for r in catalog["experiments"] if gsm in r["replicates"]]
            check(exp["replicates"] == [gsm] and exp["target"] == mark and exp["study"] == "GSE302477"
                  and exp["assembly"] == "GRCm38" and exp["assay"] == "CUTRUN" and not exp["fallback"]
                  and exp["method"] == "single_replicate_passthrough" and exp["peak_type"] == "narrowPeak",
                  f"Unexpected experiment {gsm}")
            item = study["experiments"][exp["id"]]
            lib, = item["libraries"]
            check(lib["gsm"] == gsm and lib["title"] == title and lib["layout"] == "PAIRED"
                  and not lib["warnings"] and lib["usableLibrarySize"] > 0
                  and sum(item["chromosomePeaks"].values()) == exp["peaks"], f"Unverified QC for {gsm}")
            path = root / (gsm + ".narrowPeak.gz")
            artifact, = [r for r in manifest["artifacts"] if r["path"].endswith("/" + path.name)]
            check(artifact["sample"] == gsm and artifact["assembly"] == "GRCm38" and
                  artifact["bytes"] == path.stat().st_size and "/peaks/replicates/" in artifact["path"],
                  f"Unverified source for {gsm}")
            verify(path, artifact["sha256"])
            peaks = load_peaks(path, sizes, item["chromosomePeaks"])
            record = dict(gsm=gsm, mark=mark, label=group, treatment=treatment, mice=mice,
                          sha256=artifact["sha256"], usable_library_size=lib["usableLibrarySize"],
                          autosomal=sum(map(len, peaks.values())), total=exp["peaks"])
            samples.append(record)
            libraries.append(dict(record, peaks=peaks))
        for a, b in combinations(libraries, 2):
            if a["treatment"] == b["treatment"]:
                comparisons.extend(compare(a, b, sizes, w) for w in WIDTHS)
    return dict(study="GSE302477", status="HOLD", release_eligible=False, release=RELEASE,
                assembly="GRCm38", metadata=PINS, libraries=samples, comparisons=comparisons)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    args = parser.parse_args()
    print(json.dumps(audit(args.source), indent=2, allow_nan=False))
