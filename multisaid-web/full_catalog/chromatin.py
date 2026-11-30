#!/usr/bin/env python3
"""Build private chromatin catalog rows from the native indexed reviewer catalog."""

import argparse
from collections import Counter
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from urllib.parse import urlencode


ASSEMBLIES = {"GRCh38": "human", "GRCm38": "mouse"}
ASSAYS = {"CHIP": "ChIP-seq", "CUTTAG": "CUT&Tag", "CUTRUN": "CUT&RUN"}
PEAK_TYPES = {"broadPeak", "narrowPeak"}
EXPERIMENT_ID = re.compile(r"[A-Za-z0-9_.-]{1,180}")
ACCESSION = re.compile(r"GSM[0-9]+")
STUDY_ID = re.compile(r"GSE[0-9]+")
RELEASE_ID = re.compile(r"[A-Za-z0-9_.-]{1,100}")
CONTROL_POLICIES = {"archive_policy": "Archive duplicate policy",
                    "deduplicated_sensitivity": "Deduplicated sensitivity check"}
CONTROL_ARMS = {"no_control", "matched_control"}
PROFILE_MODES = {(policy, arm) for policy in CONTROL_POLICIES for arm in CONTROL_ARMS}


def positive_integer(value):
    return type(value) is int and value > 0


def control_rows(experiment):
    """Report only the alternate peak sets that the native reviewer serves."""
    samples = experiment["replicates"]
    native_type = experiment["peak_type"]
    rows = []
    matched = experiment.get("matched_input")
    if matched is not None:
        if (len(samples) != 1 or not ACCESSION.fullmatch(matched["input"]) or matched["input"] in samples
                or not RELEASE_ID.fullmatch(matched["release"]) or not positive_integer(matched["peaks"])):
            raise ValueError(f"Invalid matched input for {experiment['id']}")
        rows.append(["matched_input", samples[0], matched["input"], None, native_type,
                     matched["peaks"], None, matched["release"]])
    seen_samples = set()
    for comparison in experiment.get("control_comparisons", []):
        sample, control, release = (comparison[key] for key in ("sample", "control", "release"))
        profiles = comparison["profiles"]
        modes = {(row["policy"], row["arm"]) for row in profiles}
        if (sample not in samples or sample in seen_samples or not ACCESSION.fullmatch(control) or control in samples
                or not RELEASE_ID.fullmatch(release) or modes != PROFILE_MODES or len(profiles) != len(PROFILE_MODES)):
            raise ValueError(f"Invalid control comparison for {experiment['id']}")
        seen_samples.add(sample)
        for profile in profiles:
            policy, arm = profile["policy"], profile["arm"]
            if (profile["id"] != f"{sample}_{policy}_{arm}" or profile["peak_type"] != native_type
                    or not positive_integer(profile["peaks"]) or not positive_integer(profile["covered_bp"])):
                raise ValueError(f"Invalid peak profile for {experiment['id']}")
            rows.append([profile["id"], sample, control if arm == "matched_control" else None,
                         CONTROL_POLICIES[policy], native_type, profile["peaks"], profile["covered_bp"], release])
    return rows


def validate_experiment(experiment, chromosomes, max_window):
    experiment_id, study, assembly, species, assay, target, peak_type = (
        experiment[key] for key in ("id", "study", "assembly", "species", "assay", "target", "peak_type"))
    samples, contigs = experiment["replicates"], experiment["contigs"]
    example = experiment["example"]
    if (not EXPERIMENT_ID.fullmatch(experiment_id) or not STUDY_ID.fullmatch(study) or assembly not in ASSEMBLIES
            or ASSEMBLIES[assembly] != species or assay not in ASSAYS or peak_type not in PEAK_TYPES
            or not isinstance(target, str) or not target.strip() or not positive_integer(experiment["peaks"])
            or not samples or len(set(samples)) != len(samples) or not all(ACCESSION.fullmatch(gsm) for gsm in samples)
            or not contigs or len(set(contigs)) != len(contigs) or set(contigs) - chromosomes[assembly].keys()
            or example["chrom"] not in contigs or type(example["start0"]) is not int
            or type(example["end0"]) is not int
            or not 0 <= example["start0"] < example["end0"] <= chromosomes[assembly][example["chrom"]]
            or example["end0"] - example["start0"] > max_window):
        raise ValueError(f"Invalid native peak experiment: {experiment_id}")


def records(catalog):
    """Convert the pinned, private native catalog to the shared catalog schema."""
    archive, summary, chromosomes, experiments = (catalog[key] for key in (
        "archive", "summary", "chromosomes", "experiments"))
    max_window = catalog["max_window"]
    if (catalog["mode"] != "archive_evidence_only" or summary["public_status"] != "HOLD"
            or not RELEASE_ID.fullmatch(archive) or catalog["assays"] != ASSAYS or set(chromosomes) != ASSEMBLIES.keys()
            or not positive_integer(max_window) or max_window > 500_000 or not experiments
            or any(not sizes or not all(positive_integer(length) for length in sizes.values())
                   for sizes in chromosomes.values())):
        raise ValueError("Expected the private indexed chromatin catalog")
    result = []
    for experiment in experiments:
        validate_experiment(experiment, chromosomes, max_window)
        experiment_id = experiment["id"]
        samples = experiment["replicates"]
        platform = ASSAYS[experiment["assay"]]
        profiles = control_rows(experiment)
        tools = [{"id": "source_libraries", "title": "Source libraries", "kind": "table",
                  "description": "GEO libraries used to build the archived experiment.",
                  "columns": ["GEO accession"], "rows": [[sample] for sample in samples]}]
        if profiles:
            tools.append({"id": "control_profiles", "title": "Alternate peak sets", "kind": "table",
                          "description": "Indexed alternate peak sets for the source libraries.",
                          "columns": ["Peak set", "Source library", "Control", "Duplicate policy", "Peak format",
                                      "Peaks", "Covered bases", "Evidence release"], "rows": profiles})
        result.append({
            "id": experiment_id, "sample": ", ".join(samples), "label": f"{experiment['target']} {platform}",
            "study": experiment["study"], "species": experiment["species"], "reference": experiment["assembly"],
            "platform": platform,
            "metrics": {"Target": experiment["target"], "Target class": experiment["target_class"],
                        "Archived peaks": experiment["peaks"], "Peak format": experiment["peak_type"],
                        "Source libraries": len(samples), "Archive": archive,
                        "Archive method": experiment["method"], "Archive controls": experiment["control_policy"],
                        "Alternate peak sets": len(profiles)},
            "review_url": "/review/chromatin/?" + urlencode({"dataset": experiment_id}),
            "tools": tools,
        })
    libraries = [gsm for experiment in experiments for gsm in experiment["replicates"]]
    if (len(result) != summary["experiments"] or len({row["id"] for row in result}) != len(result)
            or len(libraries) != summary["libraries"] or len(set(libraries)) != len(libraries)
            or sum(experiment["peaks"] for experiment in experiments) != summary["peak_rows"]
            or Counter(experiment["assay"] for experiment in experiments) != summary["by_assay"]):
        raise ValueError("Chromatin inventory totals do not match the archived peak catalog")
    return result


def build(input_path, output_dir):
    result = records(json.loads(input_path.read_text(encoding="utf-8")))
    output_dir.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix=".chromatin-", dir=output_dir) as tmp:
        stage = Path(tmp) / "records.json"
        stage.write_text(json.dumps(result, ensure_ascii=False, allow_nan=False, separators=(",", ":")) + "\n",
                         encoding="utf-8")
        stage.replace(output_dir / "records.json")
    return len(result)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("catalog", type=Path, help="Captured /api/review/chromatin/catalog JSON")
    parser.add_argument("output", type=Path, help="Private chromatin directory")
    args = parser.parse_args()
    print(f"Wrote {build(args.catalog, args.output)} chromatin experiments.")


if __name__ == "__main__":
    main()
