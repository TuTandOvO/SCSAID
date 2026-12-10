"""Package the frozen within-library ATAC UMAP and ChIP/CUT library pair QC for the sample pages."""
import argparse
import csv
import gzip
import hashlib
import io
import itertools
import json
import math
from pathlib import Path

RUN = "20261201_221505_CST_ATAC_CHIP_CUT_followup_116f6f"
ASSETS = Path(__file__).resolve().parents[1] / "assets"
NATIVE = "atac-native-qc-20261202"
CHIP = "chip-library-qc-20261202.json"


def sha(data):
    return hashlib.sha256(data).hexdigest()


def write_json(path, value):
    path.write_text(json.dumps(value, separators=(",", ":"), allow_nan=False) + "\n")


class Archive:
    def __init__(self, root):
        self.root = root
        lines = (root / "SHA256SUMS").read_text().splitlines()
        self.checks = dict(line.split("  ", 1)[::-1] for line in lines)

    def read(self, name):
        raw = (self.root / name).read_bytes()
        if sha(raw) != self.checks[name]:
            raise ValueError("Checksum mismatch for " + name)
        return raw

    def rows(self, name):
        return list(csv.DictReader(io.StringIO(self.read(name).decode()), delimiter="\t"))


def pack_atac(source, output):
    dest = output / NATIVE
    dest.mkdir(parents=True, exist_ok=True)
    index = json.loads((ASSETS / "atac-embeddings/index.json").read_bytes())
    index["scientificRun"] = RUN
    samples = index["samples"]
    missing = {r["sample"]: key for key, r in samples.items() if not r["file"]}
    axis = json.loads((ASSETS / "atac-evidence/catalog.json").read_bytes())["samples"]
    rows = source.rows("validated-libraries.tsv")
    assert set(missing) == {r["sample"] for r in rows} and len(rows) == len(missing) == 34
    for r in rows:
        name = r["sample"]
        key = missing[name]
        record = axis[key]
        evidence = json.loads((ASSETS / "atac-evidence" / record["file"]).read_bytes())
        assert (r["study"], r["assembly"], int(r["source_cells"]), r["sha256_source"]) == (
            record["study"], record["assembly"], record["cells"], evidence["sourceSha256"])
        raw = source.read(name + "/embedding.tsv")
        assert sha(raw) == r["sha256_embedding"]
        data = list(csv.DictReader(io.StringIO(raw.decode()), delimiter="\t"))
        excluded = source.rows(name + "/excluded.tsv")
        ids = {p["cell_id"] for p in data}
        assert len(ids) == len(data) == int(r["coordinates"])
        assert all(p["cell_id"] and math.isfinite(float(p["UMAP1"])) and math.isfinite(float(p["UMAP2"]))
                   and int(p["native_peak_count"]) >= 0 for p in data)
        assert len(excluded) == int(r["excluded"]) and not ids.intersection(x["cell_id"] for x in excluded)
        entry = samples[key]
        assert len(data) + len(excluded) == entry["retained"]
        entry.update(kind="native", matched=len(data), shown=len(data), excluded=excluded,
                     assembly=record["assembly"], matrixSha256=r["sha256_source"], embeddingSha256=sha(raw),
                     modeledPeaks=int(r["modeled_peaks"]), dimensions=int(r["lsi_dimensions"]),
                     trust15=float(r["trust15"]), trust10=float(r["trust10_independent"]), status="HOLD")
        entry.pop("reason", None)
        if r["study"] == "GSE140203":
            # The reviewed page already serves these coordinates together with author labels.
            assert name == "GSM4156597_skin.late.anagen.counts.txt_processed" and len(data) == 27985
            entry["kind"] = "author-labels"
        else:
            file = r["sha256_embedding"][:24] + ".tsv.gz"
            (dest / file).write_bytes(gzip.compress(raw, mtime=0))
            entry["file"] = file
    assert len(samples) == 66 and sum(r["shown"] for r in samples.values() if r.get("kind") == "native") == 222323
    write_json(dest / "index.json", index)


def pack_chip(source, output):
    eligible = source.rows("experiment-eligibility.tsv")
    whole = source.rows("library-pairs.tsv")
    restricted = source.rows("peak-mask-pairs.tsv")
    assert len(eligible) == 324 and len(whole) == len(restricted) == 31

    def pair_key(row):
        return row["experiment"], row["library_a"], row["library_b"]

    masks = {pair_key(r): r for r in restricted}
    evidence = {}
    for path in (ASSETS / "chip-evidence").glob("GSE*.json"):
        evidence.update(json.loads(path.read_bytes())["experiments"])
    experiments = {}
    for r in eligible:
        exp = r["experiment"]
        libs = sorted(r["libraries"].split(","))
        assert libs == sorted(x["gsm"] for x in evidence[exp]["libraries"]) and len(libs) == int(r["library_count"])
        assert (len(libs) > 1) == (r["eligible_for_pair_comparison"] == "True") and r["status"] == "HOLD"
        if len(libs) > 1:
            experiments[exp] = dict(study=r["study"], assembly=evidence[exp]["assembly"], libraries=libs, pairs=[])
    for row in whole:
        key = pair_key(row)
        mask = masks.pop(key)
        exp = experiments[key[0]]
        assert exp["study"] == row["study"] == mask["study"] and row["assembly"] == exp["assembly"]
        assert mask["group_regions"] == row["regions"] and mask["rho_group_either_positive"] == row["spearman_either_positive"]
        assert row["status"] == "HOLD" and row["library_a"] in exp["libraries"] and row["library_b"] in exp["libraries"]
        exp["pairs"].append(dict(a=key[1], b=key[2], unit=row["count_unit"],
                                 group={k: int(row[k]) for k in ("regions","positive_a","positive_b","either_positive","both_positive")},
                                 jaccard=float(row["positive_jaccard"]), rhoAll=float(row["spearman_all"]),
                                 rhoPositive=float(row["spearman_either_positive"]), pearson=float(row["pearson_log_cpm_either_positive"]),
                                 peak={k: int(mask[k]) for k in ("native_peaks","overlap_regions","either_positive","both_positive")},
                                 peakRhoAll=float(mask["rho_native_mask_all"]), peakRhoPositive=float(mask["rho_native_mask_either_positive"]),
                                 annotationSha256=mask["annotation_sha256"]))
    assert not masks and len(experiments) == 19
    for exp in experiments.values():
        expected = set(itertools.combinations(sorted(exp["libraries"]), 2))
        actual = {tuple(sorted((p["a"], p["b"]))) for p in exp["pairs"]}
        assert actual == expected and len(actual) == len(exp["pairs"])
    write_json(output / CHIP, dict(scientificRun=RUN, status="HOLD", experiments=experiments,
                                   sourceSha256={k: source.checks[k] for k in ("experiment-eligibility.tsv","library-pairs.tsv","peak-mask-pairs.tsv")}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path)
    parser.add_argument("--output", type=Path, default=ASSETS)
    params = parser.parse_args()
    pack_atac(Archive(params.project / "ATAC" / RUN), params.output)
    pack_chip(Archive(params.project / "CHIP_CUT" / RUN), params.output)
