"""Validate archived whole-matrix ATAC audits before exposing aggregate QC only."""
import json
from .cicero_hc_inputs import digest, require

AUDITS = {
    "hc1": "c796b3d2e39a8d1c7710f20ecd04290751dc8aa528c23147fb52adc488fd428c",
    "hc2": "78cba3092a874e0cf40818c82d1cbf73cd99ddb09b7906392a070a4e0a702dbb",
    "hc3": "5b68b17807f8b62f3a2df1abf223a1fb63c92eff93e061adefaf955f79612a1f",
    "hc4": "280bcbaece9a93f19e041bcb6280c87bdc51ac02ea87e512c744d296455ebe7f",
    "ssc1": "033c8d1e2174384d908872d07df5ee0eb04867a7f1438a11143cb5a79c166eba",
    "ssc10": "f06a86a4257e312a0558370935fb4e4bea9313518383686c736af1ff49d3740e",
    "ssc2": "c04e5d24b5bef480a2a36ea59d5871427147ac226bfe4f448eda08c991736eff",
    "ssc3": "e8cdd72e2c5391e6ae1d3395eca46853ac994872f26612650cf3214b77005538",
    "ssc4": "4c0cc40c2a2fabaf6f0f25b25c0a6b8bad7eb1c1b7d645646af89c41d65c5249",
    "ssc5": "94871ab2e75d8753743226552d7fecc3fb2b3c9e3c9973541f5beeccc0333523",
    "ssc6": "4a640e61bd1c8c0a3f846dbdafa59cc3f21e9086917efa51bcb5cb54bb2c05f3",
    "ssc7": "15e48da89ab41a7f880939474c7e718f336ff308f2265ed82c44cd3127035b29",
    "ssc8": "9d9a354e3f1958f16d885c95eb38a2a8270a7d3dd5d8baa021ca7b69503c623e",
    "ssc9": "0a3357737600ff6b2120bfc36526e3c99b5830724cd77b26baf3ab06b99241c5",
}
HC3 = "48aa4aacec35f22f5e6ba5d95ffebf5149dfb7c83cd91d93107fb44ae8c92cd9"
TOTALS = ("entries", "deposited", "recount", "higher", "lower")
FIELDS = TOTALS + ("changed_cells", "changed_peaks")


def check_counts(counts, nuclei, peaks):
    require(all(type(counts[k]) is int and counts[k] >= 0 for k in (*FIELDS, "nuclei", "peaks")),
            "Invalid audit count")
    require((counts["nuclei"], counts["peaks"], counts["entries"]) == (nuclei, peaks, nuclei * peaks),
            "Mismatched audit axes")
    changed = counts["higher"] + counts["lower"]
    cells, affected = counts["changed_cells"], counts["changed_peaks"]
    require(cells <= nuclei and affected <= peaks and max(cells, affected) <= changed <= cells * affected,
            "Inconsistent differences")
    delta = counts["recount"] - counts["deposited"]
    require(counts["higher"] <= counts["recount"] and counts["lower"] <= counts["deposited"] and
            (counts["lower"] or delta >= counts["higher"]) and
            (counts["higher"] or -delta >= counts["lower"]), "Inconsistent totals")


def audit_summary(row, audit):
    from .ssc1_fragment_counts import LIBRARIES
    tag = row["label"].lower()
    if tag == "hc3":
        fragment = HC3
        require((row["matrix"], row["fragments"]) == ("GSM9338167", "GSM9338168"), "Wrong HC3 source")
    else:
        spec = LIBRARIES[tag]
        fragment = spec.fragment_sha
        require((row["matrix"], row["fragments"], audit["retained"]["deposited"]) ==
                (spec.accession, spec.source.split("_")[0], spec.insertions), "Library mismatch")
    require(audit["status"] == "HOLD" and audit["release_eligible"] is False and
            (audit["sample"], audit["native_sha256"], audit["source_sha256"], audit["fragment_sha256"]) ==
            (row["matrix"], row["sourceSha256"], row["geoSha256"], fragment), "Invalid source or review status")
    n, p, kept = row["geoNuclei"], row["nativePeaks"], row["retained"]
    for scope, size in (("retained", kept), ("all", n), ("excluded", n - kept)):
        check_counts(audit[scope], size, p)
    region = audit["region"]
    check_counts(region, n, row["peaksChecked"])
    require([region[k] for k in ("deposited", "recount", "higher", "lower", "changed_cells")] ==
            [row["geo" + k] for k in ("MatrixInsertions", "FragmentInsertions", "HigherEntries",
                                     "LowerEntries", "ChangedCells")], "Regional comparison differs")
    full, retained = audit["all"], audit["retained"]
    for part in audit["chromosomes"].values():
        check_counts(part, n, part["peaks"])
    require(all(sum(c[k] for c in audit["chromosomes"].values()) == full[k]
                for k in (*TOTALS, "peaks", "changed_peaks")), "Chromosome totals differ")
    require(all(retained[k] + audit["excluded"][k] == full[k] for k in (*TOTALS, "changed_cells")) and
            all(region[k] <= full[k] for k in FIELDS) and
            full["recount"] == audit["stats"]["peak_insertion_assignments"], "Subset totals differ")
    if row["allPeakEntries"] is not None:
        require((retained["entries"], retained["deposited"], fragment, retained["changed_cells"]) ==
                (row["allPeakEntries"], row["allPeakInsertions"], row["fullFragmentSha256"], 0),
                "Earlier retained replay differs")
    return {"sha256": fragment, **{s: {k: audit[s][k] for k in FIELDS}
                                  for s in ("retained", "all", "excluded")}}


def native_snippet(rows, directory):
    require(len(rows) == len(AUDITS) > 0, "Incomplete audit coverage")
    reports = {}
    for row in rows:
        tag = row["label"].lower()
        require(tag in AUDITS and row["matrix"] not in reports, "Unexpected library")
        path = directory / (tag + ".json")
        require(digest(path) == AUDITS[tag], "Native audit drift")
        audit = json.loads(path.read_bytes())
        if audit["all"]["changed_cells"]:
            receipt = (directory / (tag + ".pass")).read_text().strip()
            require(receipt == f"PASS {tag} {AUDITS[tag]} {len(audit['chromosomes'])} {audit['all']['entries']} HOLD",
                    "Missing independent mismatch confirmation")
        reports[row["matrix"]] = audit_summary(row, audit)
    body = ",\n".join(f'        "{k}":' + json.dumps(v, separators=(",", ":")) for k, v in reports.items())
    return "    const nativeChecks = {\n" + body + "\n    };"
