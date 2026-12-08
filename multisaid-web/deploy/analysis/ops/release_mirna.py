"""Release policy for /api/review/mirna/analysis on the frozen December review.

All samples originate in public GEO. GSE111281 and GSE174763 contribute
catalog descriptions only. Never serve source files. The worker already projects
the scientific fields for the other views. Keep reference-library credits with
exports. KEGG IDs identify the archived study statistics. Link to the source
for pathway details and do not distribute a pathway dictionary or memberships.
"""
import re

CREDITS = {
    "targets": "Haddon, Mahal & Jabbari, miRVerified v4 (CC BY 4.0, https://doi.org/10.5281/zenodo.19744622), curated with miRTarBase v11. Predictions filtered from miRDB v6 (Chen & Wang 2020, Liu & Wang 2019, https://mirdb.org/policy.html).",
    "GO": "Species-matched GO terms mapped to Entrez and analyzed from MSigDB C5/M5 2025.1 (copyright 2004-2025 Broad Institute, MIT and Regents of the University of California, https://www.gsea-msigdb.org/gsea/msigdb_license_terms.jsp). GO and these MSigDB sets are CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/).",
    "KEGG": "Study enrichment statistics. Pathway details at KEGG, Kanehisa Laboratories (https://www.kegg.jp/kegg/legal.html).",
}
AXIS = "contrast direction evidence reference"
FILTERS = AXIS + " gene mirnas score"
FIELDS = {
    "catalog": "",
    "qc": "study",
    "matrix": "layer scale",
    "differential": "contrast",
    "network": FILTERS + " offset export",
    "terms": FILTERS + " collection",
    "background": AXIS + " collection",
    "cross": "analysis",
    "wounds": "wound family metric cutoff needle start",
}


def prepare(params):
    """Accept only named worker operations. A gateway rejects duplicate keys first."""
    kind = params.get("view", "catalog")
    if kind not in FIELDS or set(params) - {"view", *FIELDS[kind].split()}:
        raise ValueError("Invalid microRNA query")
    if params.get("collection", "GO") not in ("GO", "KEGG"):
        raise ValueError("Unknown collection")
    forwarded = dict(params)
    if params.get("collection") == "KEGG":
        if kind != "terms" or params.get("reference"):
            raise PermissionError("Only archived study-level KEGG statistics are published")
        # The network can be filtered independently. KEGG statistics always
        # refer to the entire original contrast, direction and evidence family.
        for key in ("gene", "mirnas", "score"):
            forwarded.pop(key, None)
    return forwarded


def publish(params, data):
    """Return a fresh object. Never edit the worker's cached review records."""
    prepare(params)
    if params.get("collection") == "KEGG":
        if data.get("interactive"):
            raise PermissionError("Expected archived study statistics")
        columns = "direction evidence collection term overlap query_n term_n background_n fold_enrichment p bh_fdr".split()
        rows = []
        for source in data["rows"]:
            row = {k: source[k] for k in columns}
            term = row["term"]
            if row["collection"] != "KEGG" or not re.fullmatch(r"(hsa|mmu)[0-9]{5}", term):
                raise ValueError("Unexpected pathway identifier")
            row["url"] = "https://www.kegg.jp/pathway/" + term
            rows.append(row)
        summary = {k: data["summary"][k] for k in
                   ("annotated_targets", "annotated_background", "tested_terms", "terms_BH05", "reason")}
        return dict(summary=summary, rows=rows, scope="archived_full_contrast", credits=CREDITS)
    if params.get("view") == "terms":
        if any(row.get("collection", "GO") != "GO" for row in data["rows"]):
            raise ValueError("Unexpected enrichment collection")
    return dict(data, credits=CREDITS)
