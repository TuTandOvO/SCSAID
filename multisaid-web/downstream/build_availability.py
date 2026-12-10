"""Inventory individual release units and their actual memberships in archived models."""

import argparse
import csv
import hashlib
import json
from collections import Counter, defaultdict
from pathlib import Path

from differential import Differential, tsv
from enrichment import enrichment_catalog


def indexed(rows, key):
    result = {}
    for row in rows:
        id_ = row[key]
        if id_ in result:
            raise ValueError(f"Duplicate {key}: {id_}")
        result[id_] = row
    return result


def verify_tsv(root, name, hashes):
    path = root / name
    if hashlib.sha256(path.read_bytes()).hexdigest() != hashes[name]:
        raise ValueError(f"Checksum mismatch: {name}")
    return tsv(path)


def donor_map(root):
    hashes = dict(
        line.rstrip().split(None, 1)[::-1]
        for line in (root / "SHA256SUMS").read_text().splitlines()
    )
    return indexed(verify_tsv(root, "donors.tsv", hashes), "donor")


def collect(root, cache, donor_dir, chip_dir):
    diff = Differential(root, cache)

    def checked(name):
        return verify_tsv(root, name, diff.hashes)

    notes = indexed(checked("review/study_notes.tsv"), "study")
    coordinates = indexed(checked("atac/coordinate_views.tsv"), "id")
    libraries = indexed(checked("histdiff/metadata/libraries.tsv"), "gsm")
    quality = indexed(checked("histdiff/metadata/quality.tsv"), "gsm")
    reviewed_low = indexed(checked("histdiff/metadata/low_FRiP_review.tsv"), "gsm")
    tss = {}
    for r in checked("preferred_index.tsv"):
        if r["feature"] == "TSS" and r["status"] == "verified_technical":
            key = r["module"], r["key"].removesuffix("_dedup")
            if key in tss:
                raise ValueError(f"Duplicate selected TSS track for {key}")
            tss[key] = r
    rows = {}
    for r in checked("atac/index.tsv"):
        study, key = r["study"], r["id"]
        view = coordinates[key]
        rows["ATAC", key] = dict(
            module="ATAC",
            study=study,
            dataset_id=key,
            unit="archive_object",
            scope=r["scope"],
            version=r["version"],
            species={"hg38": "human", "mm10": "mouse", "mm39": "mouse"}[r["build"]],
            assembly=r["build"],
            assay="ATAC",
            target="accessibility",
            status=r["scientific_status"],
            design_assessment=notes[study]["design_and_limit"],
            qc=r["warnings"],
            cells=r["cells"],
            peaks=r["peaks"],
            coordinate_cells=view["n"],
            coordinate_space=view["space"],
            cluster_cells=r["clustered"],
            clusters=r["clusters"],
            author_label_cells=r["author"],
            paired_rna_candidate_cells=r["paired_RNA"],
            concordant_candidate_cells=r["concordant_candidate"],
            unresolved_cells=r["unresolved"],
            reference_only_withheld_cells=r["reference_only_withheld"],
            cluster_marker_status=r["marker_status"],
            marker_clusters=r["marker_clusters"],
            selected_cluster_peak_pairs=r["selected_cluster_peak_pairs"],
            promoter_genes_with_peaks=r["promoter_genes_with_peaks"],
            activity_genes_with_peaks=r["activity_genes_with_peaks"],
            chromvar_activity="no_validated_table_in_release",
            footprinting="no_validated_bias_corrected_footprints",
            peak_to_gene_links="distance_mapping_only",
        )
        if not 0 <= int(view["n"]) <= int(r["cells"]):
            raise ValueError(f"Unexpected coordinate count: {key}")
    if quality.keys() != libraries.keys():
        raise ValueError("Histone quality and design rosters differ")
    from histone_regions import HistoneRegions

    panel = {r["library"]: r for r in HistoneRegions(cache).catalog()}
    for source in sorted(chip_dir.glob("GSE*.json")):
        for exp, meta in json.loads(source.read_text())["experiments"].items():
            for lib in meta["libraries"]:
                key = lib["gsm"]
                r, q = libraries[key], quality[key]
                if (r["gse"], q["experiment_id"], r["target"]) != (
                    meta["study"],
                    exp,
                    meta["target"],
                ):
                    raise ValueError(f"Experiment association differs: {key}")
                if ("Histone", key) in rows:
                    raise ValueError(f"Ambiguous experiment association: {key}")
                rows["Histone", key] = dict(
                    module="Histone",
                    study=r["gse"],
                    dataset_id=key,
                    unit="sequencing_library",
                    scope="internal",
                    version="original_QC",
                    species=r["species"],
                    assembly=r["genome"],
                    assay=r["assay"],
                    target=r["target"],
                    experiment_id=exp,
                    status="HOLD",
                    qc=q["warnings"],
                    experiment_original_peaks=meta["annotation"]["peakCount"],
                    experiment_original_peak_sha256=meta["annotation"]["sha256"],
                    frip_original=r["FRiP"],
                    low_frip_original_review=reviewed_low.get(key, {}).get("flags", ""),
                    design_assessment=r["decision"],
                    annotation_rows=meta["annotation"]["peakCount"],
                    annotation_unit="original_experiment_peaks",
                    peak_overlap="same_assembly_experiments_only",
                    tes_gene_body=(
                        "11_gene_panel" if key in panel else "index_not_staged"
                    ),
                    custom_region_profile=(
                        "registered_10kb_windows"
                        if key in panel
                        else "index_not_staged"
                    ),
                    chromatin_states="no_validated_state_model",
                )
    if {k for m, k in rows if m == "Histone"} != libraries.keys() or set(rows) != set(
        tss
    ):
        raise ValueError("Sample and TSS rosters differ")
    studies, members = defaultdict(list), defaultdict(list)
    donors = donor_map(donor_dir)
    for mod in ("ATAC", "Histone"):
        assays = enrichment_catalog(cache, mod)
        if not any(x["kind"] == "motif" for x in assays):
            raise ValueError("Missing enrichment index")
        native = {
            x["key"].removesuffix("_recall"): x
            for x in assays
            if x["feature"] in {"motif_native", "motif_original"}
        }
        annotated = {
            x["key"]: x for x in assays if x["kind"] == "annotation" and x["available"]
        }
        terms = defaultdict(Counter)
        for item in assays:
            if item["available"] and item["kind"] in {"pathway", "motif"}:
                terms[item["key"]][item["feature"].split("_")[0].lower()] += 1
        for rec in diff.catalog(mod):
            studies[mod, rec["study"]].append(rec)
            seen = set()
            for sample in diff.samples(rec):
                key = sample["sample"]
                if mod == "ATAC" and rec["id"].startswith("GSE312129_"):
                    d = donors[key]
                    if d["condition"] != sample["group"]:
                        raise ValueError("Donor arm mismatch: " + key)
                    key = d["gex_gsm"]
                    rows[mod, key]["companion_atac_gsm"] = d["atac_gsm"]
                if rows[mod, key]["study"] != rec["study"] or key in seen:
                    raise ValueError(f"Ambiguous model membership: {rec['id']} {key}")
                seen.add(key)
                members[mod, key].append(rec)
        for (m, key), row in rows.items():
            if m != mod:
                continue
            if mod == "ATAC":
                row.update(
                    annotation_rows=annotated[key]["rows"],
                    annotation_unit="archive_object_peaks",
                )
                if int(row["annotation_rows"]) != int(row["peaks"]):
                    raise ValueError("Annotation and branch peak count differ: " + key)
            motif = native[row.get("experiment_id", key)]
            fits = sorted(members[mod, key], key=lambda x: x["id"])
            counts = sum((terms[x["id"]] for x in fits), Counter())
            statuses = Counter(x["status"] for x in fits)
            track = tss[mod, key]
            row.update(
                tss_version=track["version"],
                tss_scope=track["scope"],
                tss_primary_preview=int(track["scope"] != "extra_candidate"),
                tss_status=track["status"],
                native_motif_scope=motif["scope"],
                native_motif_status=motif["status"],
                native_motif_table=int(motif["available"]),
                study_models=len(studies[mod, row["study"]]),
                member_models=len(fits),
                member_model_ids="|".join(x["id"] for x in fits),
                member_model_statuses="|".join(
                    f"{k}={v}" for k, v in sorted(statuses.items())
                ),
                member_differential_motif_tables=counts["motif"],
                member_GO_tables=counts["go"],
                member_KEGG_tables=counts["kegg"],
                member_Reactome_tables=(
                    counts["reactome"]
                    if (cache / "reactome.sqlite").is_file()
                    else "index_not_staged"
                ),
            )
    return [
        rows[key] for key in sorted(rows, key=lambda k: (k[0], rows[k]["study"], k[1]))
    ]


def save(rows, target):
    fields = list(dict.fromkeys(key for row in rows for key in row))
    first = [
        "module",
        "study",
        "dataset_id",
        "unit",
        "scope",
        "species",
        "assembly",
        "assay",
        "target",
        "experiment_id",
        "version",
        "status",
        "qc",
    ]
    with target.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(
            handle,
            first + [f for f in fields if f not in first],
            delimiter="\t",
            lineterminator="\n",
        )
        writer.writeheader()
        writer.writerows(rows)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for option in ("archive", "cache", "donor-dir", "output"):
        parser.add_argument("--" + option, type=Path, required=True)
    parser.add_argument(
        "--chip-evidence",
        type=Path,
        default=Path(__file__).resolve().parents[1] / "assets/chip-evidence",
    )
    args = parser.parse_args()
    save(
        collect(args.archive, args.cache, args.donor_dir, args.chip_evidence),
        args.output,
    )
