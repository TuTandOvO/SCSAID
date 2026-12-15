"""Replay the archived three-gene statistics offline from published donor tables."""
import argparse
from collections import Counter
import csv
import gzip
import hashlib
import json
import math
from pathlib import Path

import numpy as np

PINS = {
    "donor-design.tsv.gz": "ff01521e73c1a888d161d71f40ae65cb442c14cecd6be0efeba86f539ac93cb1",
    "donor-values.tsv.gz": "c6adf7acbb616451bb3234e62e5535c10164bbf81936c33437abe0ed54b4fff1",
    "associations.tsv.gz": "c39d2c6a9f5a9b4fe200902e9e9b4969d3287556d85de832cb74447d2349043d",
    "atac.json": "271e16f35c0047279682c4cc6d02562e0c428936e2ef6f4eb0b1f48b59ba1ac6",
}


def check(test, message):
    if not test:
        raise ValueError(message)


def load(path):
    raw = path.read_bytes()
    check(hashlib.sha256(raw).hexdigest() == PINS[path.name], "Checksum mismatch for " + path.name)
    if path.name == "atac.json":
        return json.loads(raw)["rows"]
    return list(csv.DictReader(gzip.decompress(raw).decode().splitlines(), delimiter="\t"))


def residuals(values, groups, drop=None):
    """Compute tied ranks by counting strict and equal comparisons after omission."""
    ids = [i for i in range(len(groups)) if i != drop]
    ranks = [sum((values[j] < values[i]) + .5 * (values[j] == values[i]) for j in ids) for i in ids]
    centered = np.asarray(ranks, dtype=float)
    for group in set(groups):
        where = [k for k, i in enumerate(ids) if groups[i] == group]
        if where:
            centered[where] -= centered[where].mean()
    length = math.sqrt(math.fsum(centered * centered))
    return centered / length if length > 1e-12 else None


def permutations(groups):
    rng = np.random.Generator(np.random.PCG64(20261203))
    indices = np.zeros((9999, len(groups)), dtype=int)
    for group in sorted(set(groups)):
        ids = [i for i, g in enumerate(groups) if g == group]
        for i in range(len(indices)):
            indices[i, ids] = [k for _, k in sorted(zip(rng.random(len(ids)), ids))]
    check(np.all(np.sort(indices, axis=1) == np.arange(len(groups))) and
          np.all(np.asarray(groups)[indices] == groups), "Invalid within-condition permutation")
    return indices


def key(row):
    return row["gene"], row["region"]


def index_values(design, pairs, values):
    donors = {row["donor"]: row for row in design}
    by_pair = {key(row): {} for row in pairs}
    check(len(donors) == len(design) and len(by_pair) == len(pairs), "Duplicate design or association")
    rna = {}
    for row in values:
        d, k = row["donor"], key(row)
        check(d in donors and k in by_pair and d not in by_pair[k], "Unknown or repeated observation")
        check(all(row[f] == donors[d][f] for f in ("condition", "cells", "rna_library", "atac_library")),
              "Inconsistent donor metadata")
        for assay, field in (("rna", "rna_umi"), ("atac", "atac_insertions")):
            n, depth = int(row[field]), int(row[assay + "_library"])
            check(0 <= n <= depth and depth > 0 and
                  abs(math.log1p(1e6 * n / depth) - float(row[assay + "_log_cpm"])) < 1e-12,
                  "Invalid count or normalization")
        check(rna.setdefault((d, k[0]), row["rna_umi"]) == row["rna_umi"], "RNA changed across regions")
        by_pair[k][d] = row
    check(all(set(sample) == set(donors) for sample in by_pair.values()), "Incomplete donor coverage")
    return by_pair


def replay(source, expanded):
    design, pairs = load(source / "donor-design.tsv.gz"), load(source / "associations.tsv.gz")
    values = index_values(design, pairs, load(source / "donor-values.tsv.gz"))
    extended = {key(row): row for row in load(expanded)}
    groups = [row["condition"] for row in design]
    check(len(pairs) == 357 and len(extended) == 637 and sorted(Counter(groups).values()) == [4, 10]
          and sum(int(row["cells"]) for row in design) == 39493, "Unexpected study size")
    shuffle = permutations(groups)
    errors = dict.fromkeys(("rho", "p", "loo_min", "loo_max", "fdr"), 0.)
    pvalues, omissions, changes = [], 0, 0
    for pair in pairs:
        rows = [values[key(pair)][item["donor"]] for item in design]
        # Log1p is monotonic. Reconstruct ranks directly from the two count fractions.
        rna = [int(r["rna_umi"]) / int(r["rna_library"]) for r in rows]
        atac = [int(r["atac_insertions"]) / int(r["atac_library"]) for r in rows]
        x, y = residuals(atac, groups), residuals(rna, groups)
        check(x is not None and y is not None and min(np.count_nonzero(rna), np.count_nonzero(atac)) >= 8,
              "Ineligible association")
        rho = math.fsum(x * y)
        null = np.einsum("ij,j->i", y[shuffle], x)
        p = (1 + int(np.count_nonzero(abs(null) >= abs(rho) - 1e-12))) / (1 + len(shuffle))
        pvalues.append(p)
        loo = []
        for i in range(len(groups)):
            u, v = residuals(atac, groups, i), residuals(rna, groups, i)
            if u is not None and v is not None:
                loo.append(math.fsum(u * v))
        check(loo and len(loo) == int(pair["loo_count"]), "Incorrect omission count")
        omissions += len(loo)
        shared = extended[key(pair)]
        for name, value in dict(rho=rho, p=p, loo_min=min(loo), loo_max=max(loo)).items():
            errors[name] = max(errors[name], abs(float(pair[name]) - value))
            check(abs(float(shared[name]) - value) < 1e-12, "Different shared statistic " + name)
        changes += (float(pair["fdr"]) < .05) != (shared["fdr"] < .05)
    # Only the pilot family contributes to its own BH adjustment.
    q = 1.
    for rank, i in reversed(list(enumerate(sorted(range(len(pairs)), key=pvalues.__getitem__), 1))):
        q = min(q, pvalues[i] * len(pairs) / rank)
        errors["fdr"] = max(errors["fdr"], abs(q - float(pairs[i]["fdr"])))
    check(max(errors.values()) < 1e-12, "Pilot statistic mismatch")
    return dict(study="GSE312129", scientific_status="HOLD", release_eligible=False,
                scope="published summaries only", pairs=len(pairs), donors=len(groups),
                permutations=len(shuffle), omissions=omissions, maximum_errors=errors,
                changed_at_fdr_005=changes, common_matrix_verified=False)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("expanded", type=Path)
    args = parser.parse_args()
    print(json.dumps(replay(args.source, args.expanded), indent=2, allow_nan=False))
