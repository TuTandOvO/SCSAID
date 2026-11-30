"""Check the direction of the published COL1A2-proximal ATAC enrichment using paired candidate labels."""

import argparse
import csv
import gzip
import hashlib
import json
from pathlib import Path

import h5py
import numpy as np


def checksum(path):
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(8 << 20), b""):
            h.update(block)
    return h.hexdigest()


def group_counts(mask, detected, has_feature):
    n = int(mask.sum())
    if not has_feature:
        return {"assigned": n, "assessed": 0, "detected": None, "fraction": None}
    hits = int(np.count_nonzero(detected & mask))
    return {"assigned": n, "detected": hits, "assessed": n, "fraction": hits / n if n else None}


def check(root, assets, paired):
    refs = assets / "chip-evidence" / "GRCh38-genes.tsv.gz"
    assert checksum(refs) == "40613e42bbddf18d73fc31ce5d287a8a99737bf16173a3a28db960942e3265fa"
    with gzip.open(refs, "rt") as f:
        (gene,) = (r for r in csv.DictReader(f, delimiter="\t") if r["symbol"] == "COL1A2")
    chrom = gene["chrom"]
    start, end = 94_394_191 - 1, 94_394_994
    assert chrom == "chr7" and start <= int(gene["tss0"]) < end
    emb = assets / "atac-embeddings"
    cat = json.loads((emb / "index.json").read_text())
    native = json.loads((assets / "atac-evidence/catalog.json").read_text())
    answer = {
        "study": "GSE312129",
        "figure": "1F",
        "paper": "https://doi.org/10.1172/jci.insight.198954",
        "gene": gene["symbol"],
        "ensembl": gene["id"],
        "reference": "GRCh38, GENCODE v50",
        "tss0": int(gene["tss0"]),
        "window": [chrom, start, end],
        "coordinates": "0-based, right-exclusive. Using either 94394190 or 94394191 as the left boundary selects identical native features in every library.",
        "authorTable": {
            "url": "https://df6sxcketz7bb.cloudfront.net/manuscripts/198000/198954/jci.insight.198954.sdval.xlsx",
            "sha256": "e5d2c09e25b265afb0e67a2a64bd6532dc7e123dc8a0d6dcec8cdf933b3eb60c",
            "sheet": "TableS2_All_DA_peaks",
            "excelRows": [72730, 72732],
            "query_region": "chr7-94394191-94394994",
            "cluster": "Fibroblasts",
            "pct.1": 0.19,
            "pct.2": 0.026,
        },
        "readout": "Fraction of retained, exact-barcode-paired candidate gross-labeled nuclei with any positive native peak count at an overlapping feature.",
        "libraries": [],
    }
    for key, e in cat["samples"].items():
        if e["study"] != "GSE312129":
            continue
        gsm = e["sample"]
        labels_path = emb / e["file"]
        assert checksum(labels_path) == e["sha256"] and e["shown"] == e["matched"] <= e["retained"]
        payload = json.loads(labels_path.read_text())
        assert payload["columns"] == ["barcode", "x", "y", "gross", "fine"]
        label = {r[0]: r[3] for r in payload["points"]}
        source = paired / (gsm + ".labels.tsv.gz")
        assert checksum(source) == payload["source"]["labelSha256"]
        with gzip.open(source, "rt") as f:
            pairs = list(csv.DictReader(f, delimiter="\t"))
        paired_labels = {
            r["barcode_id"]: r["Gross_Map"] if r["gross_review"] == "candidate" else None for r in pairs
        }
        assert len(pairs) == len(paired_labels)
        assert all(paired_labels.get(gsm + "::" + bc) == group for bc, group in label.items())
        assert len(label) == len(payload["points"])
        h5 = root / "data/human/GSE312129" / gsm / "analysis_ready.h5ad"
        stored = json.loads((assets / "atac-evidence" / native["samples"][key]["file"]).read_text())
        assert checksum(h5) == stored["sourceSha256"]
        with h5py.File(h5, "r") as h:
            obs = h["obs"][h["obs"].attrs["_index"]].asstr()[:]
            barcodes = [cell.removeprefix(gsm + "::") for cell in obs]
            assert all(cell.startswith(gsm + "::") for cell in obs)
            assert (
                len(set(barcodes)) == len(barcodes)
                and label.keys() <= set(barcodes)
                and paired_labels.keys() <= set(obs)
            )
            groups = np.array([paired_labels.get(cell) for cell in obs], dtype=object)
            peaks = h["var"][h["var"].attrs["_index"]].asstr()[:]
            chosen = np.zeros(len(peaks), dtype=bool)
            for i, peak in enumerate(peaks):
                c, pos = peak.split(":")
                a, b = map(int, pos.split("-"))
                chosen[i] = c == chrom and a < end and b > start
                assert chosen[i] == (c == chrom and a < end and b > start + 1)
            x = h["X"]
            assert x.attrs["encoding-type"] == "csr_matrix"
            detected = np.zeros(len(groups), dtype=bool)
            p = x["indptr"][:]
            for first in range(0, len(groups), 256):
                stop = min(first + 256, len(groups))
                begin, finish = int(p[first]), int(p[stop])
                ix = x["indices"][begin:finish]
                hit = chosen[ix] & (x["data"][begin:finish] > 0)
                # Prefix sums work for retained cells whose sparse source rows are empty.
                cumulative = np.empty(len(hit) + 1, np.int64)
                cumulative[0] = 0
                np.cumsum(hit, out=cumulative[1:])
                detected[first:stop] = np.diff(cumulative[p[first : stop + 1] - begin]) > 0
            fibroblast = groups == "Fibroblast"
            other = (groups != None) & ~fibroblast
            evidence = {
                "sample": gsm,
                "sourceSha256": stored["sourceSha256"],
                "embeddingSha256": e["sha256"],
                "pairedLabelSha256": payload["source"]["labelSha256"],
                "retained": len(groups),
                "pairedRNA": len(paired_labels),
                "embeddingMatched": len(label),
                "excludedUnassigned": int(np.count_nonzero(groups == None)),
                "nativePeaks": peaks[chosen].tolist(),
                "candidateFibroblast": group_counts(fibroblast, detected, chosen.any()),
                "otherAssigned": group_counts(other, detected, chosen.any()),
            }
            answer["libraries"].append(evidence)
    assert len(answer["libraries"]) == 14
    return answer


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("release", type=Path)
    cli.add_argument("assets", type=Path)
    cli.add_argument("paired_labels", type=Path)
    args = cli.parse_args()
    print(json.dumps(check(args.release, args.assets, args.paired_labels), indent=2))
