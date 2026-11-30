"""Join the frozen WGBS decisions to the native Bismark read-position counts."""
import argparse
from hashlib import sha256
import json
from math import isclose
from pathlib import Path

DECISIONS = "b66d70b8324fbe3ba679c6762ce24ac303f9a4517e4d1e6ae3ecd15132ab6329"
SOURCE_ROOT = Path("/gpfsdata/home/renyixiang/multiSAID")


def read_cycles(raw):
    mates = {}
    mate = None
    for line in raw.decode("utf-8").splitlines():
        if " context" in line:
            mate = {"CpG context": "R1", "CpG context (R1)": "R1", "CpG context (R2)": "R2"}.get(line)
            if mate is not None:
                if mate in mates:
                    raise ValueError("Duplicate CpG read section")
                mates[mate] = []
        elif mate and line.split("\t", 1)[0].isdigit():
            cycle, methylated, unmethylated, _, total = line.split("\t")
            pos, m, u = int(cycle), int(methylated), int(unmethylated)
            if pos != len(mates[mate]) + 1 or min(m, u) < 0 or m + u != int(total):
                raise ValueError(f"Invalid {mate} cycle {pos}")
            mates[mate].append([m, u])
    if "R1" not in mates or any(len(rows) < 30 for rows in mates.values()):
        raise ValueError("Incomplete Bismark cycle table")
    return mates


def weighted(rows):
    total = sum(m + u for m, u in rows)
    return 100 * sum(m for m, _ in rows) / total if total else None


def build(decisions, mirror):
    raw_decisions = decisions.read_bytes()
    if sha256(raw_decisions).hexdigest() != DECISIONS:
        raise ValueError("Wrong harmonized release decisions")
    result = {}
    for row in map(json.loads, raw_decisions.splitlines()):
        if row["assay"] != "wgbs":
            continue
        sample = row["sample"]
        path, = [Path(p) for block in row["provenance"] for p in block["source_paths"] if p.endswith(".M-bias.txt")]
        raw = (mirror / path.relative_to(SOURCE_ROOT)).read_bytes()
        mates = read_cycles(raw)
        expected_mates = {"PE": {"R1", "R2"}, "SE": {"R1"}}[row["stratum"]["layout"]]
        if set(mates) != expected_mates:
            raise ValueError(f"Sequencing layout differs from the CpG report for {sample}")
        signed = {}
        for mate, cycles in mates.items():
            middle = weighted(cycles[14:29])
            differences = {}
            for end, subset in (("first5", cycles[:5]), ("last5", cycles[-5:])):
                value = weighted(subset)
                delta = None if value is None or middle is None else value - middle
                archived = row["metrics"].get(f"wgbs_{mate.lower()}_{end}_signed_pp")
                if (archived is None) != (delta is None) or (delta is not None and not isclose(archived, delta, abs_tol=1e-8)):
                    raise ValueError(f"Cycle counts do not reproduce QC decision for {sample} {mate} {end}")
                differences[end] = delta
            signed[mate] = differences
        hard = [x["code"] for x in row["findings"]["technical"] if x["category"] == "hard_gate"]
        if sample in result:
            raise ValueError("Duplicate WGBS library")
        result[sample] = {"study": row["study"], "archiveQC": row["original_qc_status"],
                          "technicalFlags": hard, "uses": {k: v["status"] for k, v in row["analysis_eligibility"].items()},
                          "pendingTechnical": [f["code"] for f in row["findings"]["technical"]
                                               if f["category"] == "required_evidence" and f["status"] == "HOLD"],
                          "countsByCycle": mates, "signedDeltaPP": signed, "reportSha256": sha256(raw).hexdigest()}
    if len(result) != 26:
        raise ValueError("Incomplete release")
    return {"release": "strict_release_20261120", "decisionSha256": DECISIONS, "samples": result}


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("decisions", type=Path)
    cli.add_argument("source_root", type=Path)
    cli.add_argument("output", type=Path)
    args = cli.parse_args()
    data = build(args.decisions, args.source_root)
    args.output.write_text(json.dumps(data, separators=(",", ":"), allow_nan=False) + "\n")
    samples = data["samples"]
    print(len(samples), "Bismark reports;", sum("UNRESOLVED_R2_MBIAS" in r["technicalFlags"] for r in samples.values()),
          "with unresolved R2 M-bias;", sum(len(c) for r in samples.values() for c in r["countsByCycle"].values()),
          "CpG read positions; signed first/last five-cycle differences match the frozen QC metrics.")
