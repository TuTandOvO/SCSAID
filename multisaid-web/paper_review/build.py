"""Package the frozen ATAC / ChIP paper comparisons for the sample browsers."""
import argparse
import csv
import gzip
import hashlib
import io
import json
from pathlib import Path

REVIEW = "20261202_195419_CST_ATAC_CHIP_CUT_review_0bceb6"
ASSAYS = {
    "ATAC": {
        "GSE140203": ["label-QC"],
        "GSE201213": ["QC", "rule-bounds"],
        "GSE312129": ["window-sensitivity"],
        "GSE178758": ["marker-scope"],
    },
    "CHIP_CUT": {
        "GSE226425": ["caller-comparison", "evidence-partition"],
        "GSE111009": ["GDNF-unique-peaks"],
        "GSE212824": ["metric-specific"],
        "GSE84657": ["HOPX-direction"],
    },
}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def build(root, output, comparison):
    output.mkdir(parents=True, exist_ok=True)
    inputs, assets = {}, {}

    def save(name, data):
        (output / name).write_bytes(data)
        assets[name] = sha(data)

    for assay, studies in ASSAYS.items():
        source = root / assay / REVIEW
        checks = dict(line.split("  ", 1)[::-1] for line in (source / "SHA256SUMS").read_text().splitlines())

        def verified(name):
            path = comparison if comparison and name == "GSE226425-caller-comparison.tsv" else source / name
            data = path.read_bytes()
            if sha(data) != checks[name]:
                raise ValueError("Source checksum mismatch: " + name)
            inputs[name] = checks[name]
            return data

        for study, tables in studies.items():
            data = {}
            for table in tables:
                raw = verified(f"{study}-{table}.tsv").decode()
                data[table] = list(csv.DictReader(io.StringIO(raw), delimiter="\t"))
            if study == "GSE226425":
                for row in data["caller-comparison"]:
                    if row["arm"] != "macs2_dedup":
                        continue
                    gsm = row["sample"]
                    peaks = verified(f"{gsm}.macs2_dedup/{gsm}_peaks.narrowPeak")
                    lines = [line.split(b"\t") for line in peaks.splitlines()]
                    window = {(p[1], p[2]) for p in lines if p[0] == b"chr1" and int(p[1]) < 153392573 and int(p[2]) > 153389573}
                    assert len(lines) == int(row["all_contig_rows"]) and len(window) == int(row["S100A8_unique_peaks"])
                    save(f"{gsm}.narrowPeak.gz", gzip.compress(peaks, mtime=0))
                    for part in ("author-and-recall-supported", "other-project-intervals"):
                        name = f"{gsm}.{part}.bed.gz"
                        save(name, verified(name))
            if study in ("GSE140203", "GSE201213"):
                suffix = "author-labels" if study == "GSE140203" else "barcodes"
                name = f"{study}-{suffix}.tsv.gz"
                save(name, verified(name))
            save(study + ".json", json.dumps(data, separators=(",", ":"), allow_nan=False).encode())
    (output / "manifest.json").write_text(json.dumps(dict(scientificRun=REVIEW, inputs=inputs, assets=assets),
                                                     indent=2, sort_keys=True) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path, help="Parent of ATAC and CHIP_CUT result directories")
    parser.add_argument("output", type=Path)
    parser.add_argument("--comparison", type=Path, help="Checksum-matched archival copy of the caller comparison")
    args = parser.parse_args()
    build(args.root, args.output, args.comparison)
