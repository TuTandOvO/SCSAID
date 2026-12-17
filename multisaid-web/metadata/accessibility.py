"""Curate GEO metadata at the granularity of the public ATAC matrix.

Evidence codes: 1 overlooked characteristic, 2 mapped/normalized field,
3 sample title, source, protocol, design or publication, 4 unresolved.
The caller retains the deposited JSON separately, including null pooled rows.
"""
import json
from pathlib import Path
import re


_LINKS = json.loads(Path(__file__).with_name("atac_members.json").read_text(encoding="utf-8"))
_PAIRS = _LINKS["GSE312129"]["pairs"]
_POOL = _LINKS["GSE254758"]["samples"]
_ARCHIVE = "human:GSE254758:GSE254758_Multiome"
_BCC = "Basal cell carcinoma"
_SCC = "Cutaneous squamous cell carcinoma"


def members(dataset_id, raw):
    """Matrix GSM first, then paired ATAC. For a series, list only ATAC libraries."""
    species, study, sample = dataset_id.split(":")
    if dataset_id == _ARCHIVE:
        if raw is not None:
            raise ValueError("A pooled series cannot have a single submitted specimen")
        return [gsm for gsm, entry in _POOL.items() if entry["strategy"] == "ATAC-seq"]
    if not raw or sample.split("_", 1)[0] != raw["gsm"]:
        raise ValueError(f"Matrix and GEO sample disagree for {dataset_id}")
    gsm = raw["gsm"]
    if study == "GSE312129":
        pair = _PAIRS.get(gsm)
        if species != "human" or not pair:
            raise ValueError(f"No verified ATAC / GEX pair for {dataset_id}")
        return [gsm, pair["atac"]]
    if gsm in _PAIRS or gsm in _POOL:
        raise ValueError(f"Unexpected study for {gsm}")
    return [gsm]


def _pooled(gsms):
    # The zip contains one feature matrix and no per-nucleus sample assignment.
    items = [_POOL[g] for g in gsms]
    if (len(items) != 2 or not all("tissue: Skin" in s["characteristics"] for s in items)
            or {t for s in items for t in s["characteristics"] if t.startswith("treatment:")}
            != {"treatment: Radiotherapy", "treatment: Non-irradiated"}):
        raise ValueError("Unreviewed GSE254758 series composition")
    supplement = _LINKS["GSE254758"]["supplement"]
    sites = f"{supplement['RT-']} (RT−) and {supplement['RT+'].lower()} (RT+)"
    basis = "GSE254758 series ATAC members only. " + " / ".join(
        f"{g} {s['title']} ({', '.join(s['characteristics'])})" for g, s in zip(gsms, items))
    return {
        "tissue": ("Skin", 2, basis),
        "condition": ("Mixed (RT− and RT+ skin)", 2, basis),
        "treatment": ("Non-irradiated and irradiated sites (series)", 2, basis),
        "site": (sites, 3,
                 "PMID 39468077 Supplementary Data 1, row 47, only multiome entry. RT− abdomen, RT+ right breast."),
        "composition": ("Paired RT− and RT+ skin from one donor. No nucleus-to-site assignment.", 3,
                        "PMID 39468077 multiome results and Supplementary Data 1. " + basis),
        "disease": (None, 4, "Paired sites from a cancer survivor do not establish a skin diagnosis."),
    }


def _paired(gsm, series):
    pair = _PAIRS[gsm]
    donor = pair["library"]
    condition = "Healthy control" if donor.startswith("HC") else "Systemic sclerosis"
    basis = (f"{gsm} filtered matrix and {pair['atac']} fragments share library label {donor}. "
             f"ATAC title: {pair['title']}. GSE312129 design: 10 SSc and 4 controls.")
    if donor == "SSc6":
        basis += " GEX title SS62 retained. Both supplementary filenames use SSC6."
    values = {
        "condition": (condition, 2, basis),
        "disease": (condition, 2, basis),
        "composition": (f"{donor} · paired GEX matrix and ATAC fragments", 2, basis),
        "site": ("Forearm", 3, "PMID 41411065 Methods: forearm punch biopsies for study participants. "
                 "The multiome cohort comprises 10 SSc and 4 healthy controls."),
    }
    if donor.startswith("SSc") and "treatment-naïve" in series["summary"]:
        values["treatment"] = ("Treatment-naïve", 3, basis + " Series summary: treatment-naïve dcSSc patients.")
    return values


def _stage(title, chars, design):
    """Match stage tokens, never an arbitrary chronological age or POD after surgery."""
    match = re.search(r"(?<![A-Za-z0-9])(E\d+(?:\.\d+)?|PD?\d+)(?![A-Za-z0-9.])", title, re.I)
    submitted = chars.get("developmental stage") or chars.get("age")
    if submitted and not re.fullmatch(r"E\d+(?:\.\d+)?|PD?\d+", submitted, re.I):
        submitted = None
    if not submitted and not match:
        return {}
    def canonical(token):
        return token.upper().replace("PD", "P")
    if submitted and match and canonical(submitted) != canonical(match[1]):
        conflict = (None, 4, f"Stage conflict between characteristics {submitted} and title {title}.")
        return {"stage": conflict, "condition": conflict}
    if submitted:
        evidence = f"Characteristics {'developmental stage' if 'developmental stage' in chars else 'age'}: {submitted}."
        code = 1
    else:
        evidence = f"Title: {title}. Series design distinguishes embryonic and postnatal days."
        code = 3
    value = canonical(submitted or match[1])
    if "PD" in title and "postnatal" in design:
        evidence += f" Postnatal day abbreviated {value}."
    return {"stage": (value, code, evidence), "condition": (value, code, evidence)}


def _wound(title):
    result = {"genotype": (None, 4, "Submitted genotype 'Splinted excisional wound healing' describes a procedure.")}
    match = re.fullmatch(r"scATAC-seq (Inner|Outer) POD(\d+)", title)
    if match:
        zone, day = match.groups()
        basis = f"Title: {title}. Tissue: Dorsal wound. Design defines POD as postoperative day."
        result.update(
            condition=(f"{zone} wound · POD{day}", 3, basis),
            site=(f"Back ({zone.lower()} wound)", 3, basis),
            treatment=("Splinted excisional wound", 2, "GSM genotype: Splinted excisional wound healing. "
                       "Design and sample source confirm the wound procedure, not a genetic variant."),
        )
    return result


def _scalp(code):
    labels = {
        "AA": ("Alopecia areata", "Alopecia areata", "clinically active alopecia areata"),
        "C_PB": ("Healthy control (punch biopsy)", "Healthy control", "healthy control punch biopsy"),
        "C_SD": ("Normal peripheral surgical tissue", "Normal tissue", "normal peripheral surgical tissue"),
    }
    if code not in labels:
        return {}
    label, status, meaning = labels[code]
    basis = f"Characteristics disease state: {code}. GSE212448 design: {meaning}."
    return {"condition": (label, 3, basis), "disease": (status, 3, basis),
            "site": ("Scalp", 2, "Characteristics tissue: scalp.")}


def _human_tumor(title, chars, design):
    cancer = {"BCC": _BCC, "SCC": _SCC}.get(chars.get("cell type"))
    immune = {"IS": "Immunosuppressed", "IC": "Immunocompetent"}.get(chars.get("treatment"))
    if (not cancer or not immune or "8 untreated patients" not in design
            or f"_{chars['cell type']}_{chars['treatment']}_" not in title):
        raise ValueError("Review discordant GSE308361 tumor type or immune status")
    basis = (f"Title: {title}. Cell type: {chars['cell type']}. Treatment: {chars['treatment']}. "
             "GSE308361 design identifies untreated tumors and IS/IC immune status.")
    return {
        "condition": (f"{cancer} · {immune.lower()}", 3, basis),
        "disease": (cancer, 2, basis),
        "treatment": ("Untreated tumor", 3, basis),
    }


def _memory(title, treatment):
    point, exposure, _ = title.split("_")
    if point not in {"D30", "Y1"} or not ((exposure == "Naive" and treatment == "non-treated")
            or (exposure == "PIMQ" and "Imiquimod" in treatment)):
        raise ValueError("Review GSE301537 time point and treatment")
    label = "Untreated" if exposure == "Naive" else "Imiquimod (6 days)"
    basis = f"Title: {title}. Characteristics treatment: {treatment}."
    composition = ("Epidermal stem cells and immune cells (1:1 input)" if point == "D30"
                   else "Epidermal stem cells")
    evidence = ("PMID 41886579 Methods, scATAC sample preparation. D30 used mixed input despite the GSM "
                "cell type listing epidermal stem cells alone. Y1 used epidermal stem cells.")
    return {
        "treatment": (label, 2, basis), "condition": (f"{label} · {point}", 3, basis),
        "composition": (composition, 3, evidence + f" Title: {title}."),
        "site": ("Back", 2, basis) if "backskin" in treatment else (
            "Back", 3, "PMID 41886579 Methods: mouse back skin used for epidermal stem and immune cell isolation."),
    }


def _characteristics(raw):
    chars = {}
    for item in raw["characteristics"]:
        key, _, value = item.partition(":")
        key = key.strip().lower().replace("_", " ")
        value = value.strip()
        if not value:
            continue
        if key in chars and chars[key] != value:
            raise ValueError(f"Conflicting {key} for {raw['gsm']}")
        chars[key] = value
    return chars


def _protocol(study, gsm):
    evidence = _LINKS[study]
    if gsm not in evidence["samples"]:
        raise ValueError(f"Unverified protocol for {gsm}")
    return f"{gsm} {evidence['source']}: " + " / ".join(evidence["phrases"])


def curate(dataset_id, raw, series):
    species, study, _ = dataset_id.split(":")
    gsms = members(dataset_id, raw)
    if series.get("url", "").split("=")[-1] != study:
        raise ValueError(f"Wrong GEO series for {dataset_id}")
    if dataset_id == _ARCHIVE:
        return _pooled(gsms)

    gsm = raw["gsm"]
    title, source, design = raw["title"], raw["source"], series["design"]
    chars = _characteristics(raw)
    row = {}
    tissue = raw.get("tissue")
    if tissue:
        normalized = {"scalp": "Scalp", "ear skin": "Ear skin", "skin": "Skin",
                      "Healthy epidermis": "Epidermis"}.get(tissue, tissue)
        row["tissue"] = (normalized, 2, f"Characteristics tissue: {tissue}.")
    if chars.get("genotype", "").lower() in {"wildtype", "wild type", "wt", "wild type c57bl/6j"}:
        row["genotype"] = ("Wild type", 1, f"Characteristics genotype: {chars['genotype']}.")

    if study == "GSE140203" and source.lower() == "mouse skin late anagen":
        evidence = f"Source name: {source}. " + _protocol(study, gsm)
        row.update(tissue=("Skin", 3, evidence), site=("Back", 3, evidence),
                   stage=("P32", 3, evidence), condition=("Late anagen · P32", 3, evidence))
    elif study == "GSE178758" and tissue == "Dorsal wound":
        row.update(_wound(title))
        row["composition"] = ("Wound fibroblasts", 1, f"Characteristics cell type: {chars['cell type']}.")
    elif study == "GSE184462" and source in {"skin non sun exposed", "skin sun exposed"}:
        # Exposure is a sampling attribute, not a treatment or an exact body site.
        location = "Non-sun-exposed" if "non sun" in source else "Sun-exposed"
        row["tissue"] = ("Skin", 3, f"Source name: {source}.")
        if chars.get("sample type") == "normal":
            row.update(disease=("Normal tissue", 1, "Characteristics sample type: normal."),
                       condition=(f"Normal · {location.lower()} skin", 1,
                                  f"Characteristics sample type: normal. Source name: {source}."))
        row["site"] = (None, 4, f"Source name: {source}. Sun exposure alone does not locate a biopsy.")
    elif species == "mouse" and study in {"GSE201213", "GSE233161", "GSE286328"}:
        row.update(_stage(title, chars, design))
        evidence = _protocol(study, gsm)
        if "dorsal skin" in design.lower():
            row["site"] = ("Back", 3, "Series design: dorsal skin for the specified scATAC stages.")
        if study == "GSE201213":
            detail = "Hair follicles" if chars.get("developmental stage") == "P0" else "Skin"
            row["composition"] = (f"{detail} · ≥3 mice pooled within stage", 3, evidence)
        elif study == "GSE286328":
            row["composition"] = ("Epidermal and dermal cells (1:1 input)", 3, evidence)
        elif study == "GSE233161":
            row["composition"] = ("Mixed cells", 1, "Characteristics cell type: Mixed. " + evidence)
            if "Wild Type mice" in design:
                row["genotype"] = ("Wild type", 3, "Series design specifies Wild Type mice at E14.5 and E18.5.")
    elif study == "GSE204863" and source == "mouse BCC" and "_BCC_CD45+_Primary_Tumor_" in title:
        basis = f"Title: {title}. Source name: {source}. Series title expands BCC as basal cell carcinoma."
        row.update(condition=(_BCC, 3, basis), disease=(_BCC, 3, basis), tissue=("Tumor", 3, basis),
                   composition=("CD45+ tumor immune cells", 3, basis),
                   treatment=("No additional treatment", 3, _protocol(study, gsm)))
        match = re.fullmatch("Mouse tumor from (.+) model", chars.get("genotype", ""))
        if match:
            row["genotype"] = (match[1], 1, f"Characteristics genotype: {chars['genotype']}.")
    elif study == "GSE207335" and tissue == "Healthy epidermis":
        row["condition"] = row["disease"] = ("Healthy", 2, f"Characteristics tissue: {tissue}.")
        if "inguinoiliac" in design and title.endswith(("_S1_ATAC", "_S2_ATAC")):
            row["site"] = ("Inguinoiliac region", 3, f"Title: {title}. Design: both S1 and S2 from inguinoiliac region.")
    elif study == "GSE212448":
        row.update(_scalp(chars.get("disease state")))
    elif study == "GSE287431" and source == "ear skin":
        diet = re.match(r"(low|high)-fat diet \((10|60)% kcal fat\) during IMQ treatment", chars["treatment"], re.I)
        if not diet or "recovered" not in title.lower():
            raise ValueError(f"Unverified dietary exposure or recovery for {gsm}")
        basis = f"Title: {title}. Characteristics treatment: {chars['treatment']}."
        label = f"{diet[1].capitalize()}-fat diet ({diet[2]}% kcal fat)"
        row.update(condition=(f"{label} · recovered after IMQ", 2, basis),
                   treatment=(f"{label} and imiquimod (IMQ)", 2, basis),
                   site=("Ear", 2, f"Source name: {source}."),
                   composition=("CD4+ T cells", 1, f"Characteristics cell type: {chars['cell type']}."))
    elif study == "GSE301537":
        row.update(_memory(title, chars["treatment"]))
    elif study == "GSE308361":
        row.update(_human_tumor(title, chars, design))
    elif study == "GSE312129":
        row.update(_paired(gsm, series))
    if "condition" not in row and raw.get("condition"):
        row["condition"] = (raw["condition"], 2, f"Original GEO mapping: {raw['condition']}.")
    return row
