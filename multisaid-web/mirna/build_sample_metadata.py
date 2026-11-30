#!/usr/bin/env python3
"""Join the published sample inventory to submitter annotations in GEO series matrix headers."""

import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
import csv
from datetime import date
from gzip import GzipFile
import json
from pathlib import Path
import re
from time import sleep
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


INVENTORY = "https://skin-multisaid.com/api/inventory/mirna/datasets"
GEO = "https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc="
TISSUE_KEYS = ("tissue", "tissue type", "tissue of origin", "organ", "tissue compartment")
CONDITION_KEYS = ("disease state", "disease status", "diagnosis", "disease", "condition",
                  "tumor type", "indication", "experimental group", "groups", "group", "treatment/timepoint", "treatment")
# These submitters use study-specific characteristic names for the specimen phenotype.
STUDY_CONDITIONS = {"GSE107065": "agent", "GSE266413": "sample type", "GSE33665": "cell type",
                    "GSE84192": "cell type", "GSE84193": "cell type"}
SPECIES = {"human": "Homo sapiens", "mouse": "Mus musculus"}
MISSING = {"", "na", "n/a", "not available", "unknown", "not applicable", "not provided"}
INVENTORY_FIELDS = ("id", "sample", "label", "study", "species", "platform", "reference")


def open_url(url):
    for attempt in range(3):
        try:
            return urlopen(Request(url, headers={"User-Agent": "multiSAID-metadata/1.0"}), timeout=30)
        except HTTPError as exc:
            if exc.code not in (429, 500, 502, 503, 504) or attempt == 2:
                raise
        except (URLError, TimeoutError):
            if attempt == 2:
                raise
        sleep(2 ** attempt)


def get_catalog():
    samples = {}
    offset = 0
    while offset is not None:
        with open_url(f"{INVENTORY}?{urlencode({'offset': offset})}") as response:
            page = json.load(response)
        for record in page["rows"]:
            key = record["sample"]
            if not re.fullmatch(r"GSM\d+", key) or record["id"] != key or key in samples:
                raise ValueError(f"Invalid or duplicate inventory identifier: {key}")
            if record["species"] not in SPECIES or not re.fullmatch(r"GSE\d+", record["study"]):
                raise ValueError(f"Invalid inventory species or series for {key}")
            samples[key] = {field: record[field] for field in INVENTORY_FIELDS}
        previous, offset = offset, page["next_offset"]
        if offset is not None and offset <= previous:
            raise ValueError("Non-advancing inventory pagination")
    if not samples or len(samples) != page["total"]:
        raise ValueError("Incomplete published inventory")
    return samples


def normalize_key(value):
    return " ".join(value.lower().replace("_", " ").split())


def first_value(fields, keys):
    for key in keys:
        value = fields.get(key)
        if value and value.casefold() not in MISSING:
            return value, key
    return None, None


def read_matrix(url, study, samples):
    series = defaultdict(list)
    sample_ids = []
    selected = {}
    species = {}
    annotations = defaultdict(dict)
    allowed = set(TISSUE_KEYS + CONDITION_KEYS) | {STUDY_CONDITIONS.get(study)}
    with open_url(url) as response, GzipFile(fileobj=response) as source:
        for line in source:
            if line.startswith(b"!series_matrix_table_begin"):
                break
            if not line.startswith((b"!Series_", b"!Sample_")):
                continue
            key, _, _ = line.partition(b"\t")
            if key not in (b"!Series_geo_accession", b"!Series_title", b"!Series_summary",
                           b"!Series_overall_design", b"!Series_pubmed_id", b"!Sample_geo_accession",
                           b"!Sample_organism_ch1", b"!Sample_source_name_ch1", b"!Sample_characteristics_ch1"):
                continue
            try:
                decoded = line.decode("utf-8")
            except UnicodeDecodeError:
                decoded = line.decode("cp1252")
            # GEO sometimes stores the Windows-1252 en dash as UTF-8 U+0096.
            key, *values = next(csv.reader([decoded.replace("\u0096", "–")], delimiter="\t"))
            if key.startswith("!Series_"):
                series[key[8:]].extend(v.strip() for v in values if v.strip())
            elif key == "!Sample_geo_accession":
                sample_ids = values
                selected = {i: gsm for i, gsm in enumerate(values) if gsm in samples}
            else:
                if not sample_ids or len(values) != len(sample_ids):
                    raise ValueError(f"Sample column mismatch in {url}")
                for i, gsm in selected.items():
                    if key == "!Sample_organism_ch1":
                        species[gsm] = values[i]
                    elif key == "!Sample_source_name_ch1":
                        # A source name may contain a donor identifier. Only take a standalone tissue name.
                        if values[i].strip().lower() in {"skin", "dorsal skin", "dermis", "epidermis"}:
                            annotations[gsm]["source name"] = values[i].strip()
                    else:
                        label, sep, value = values[i].partition(":")
                        field = normalize_key(label)
                        if sep and field in allowed and value.strip():
                            if field in annotations[gsm] and annotations[gsm][field] != value.strip():
                                raise ValueError(f"Conflicting {field} annotations for {gsm}")
                            annotations[gsm][field] = value.strip()
    if series["geo_accession"] != [study]:
        raise ValueError(f"Series mismatch in {url}")
    records = {}
    for gsm in selected.values():
        if species.get(gsm) != SPECIES[samples[gsm]["species"]]:
            raise ValueError(f"Species mismatch for {gsm}")
        fields = annotations[gsm]
        tissue, tissue_field = first_value(fields, (*TISSUE_KEYS, "source name"))
        condition, condition_field = first_value(fields, (*CONDITION_KEYS, STUDY_CONDITIONS.get(study)))
        records[gsm] = dict(tissue=tissue, tissue_field=tissue_field, condition=condition,
                            condition_field=condition_field, source=GEO + gsm)
    study_info = {k: " ".join(series[k]) for k in ("title", "summary", "overall_design")}
    study_info.update(pmids=sorted({v for v in series["pubmed_id"] if v.isdecimal()}), source=GEO + study)
    return study_info, records


def enrich_study(item):
    study, samples = item
    base = f"https://ftp.ncbi.nlm.nih.gov/geo/series/{study[:-3]}nnn/{study}/matrix/"
    with open_url(base) as response:
        listing = response.read().decode("utf-8")
    files = sorted(set(re.findall(r'href="(' + study + r'(?:-GPL\d+)?_series_matrix\.txt\.gz)"', listing)))
    if not files:
        raise ValueError(f"No published GEO series matrix for {study}")
    records = {}
    info = None
    for filename in files:
        metadata, annotations = read_matrix(base + filename, study, samples)
        if info is not None and metadata != info:
            raise ValueError(f"Inconsistent study metadata for {study}")
        info = metadata
        for gsm, values in annotations.items():
            if gsm in records and records[gsm] != values:
                raise ValueError(f"Inconsistent sample metadata for {gsm}")
            records[gsm] = values
    if set(records) != set(samples):
        raise ValueError(f"{study} missing GEO sample records for {sorted(set(samples) - set(records))}")
    info["matrix_urls"] = [base + name for name in files]
    print(f"{study}: verified {len(records)} samples", flush=True)
    return study, info, records


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path,
                        default=Path(__file__).resolve().parents[1] / "assets/mirna-sample-metadata.js")
    parser.add_argument("--date", type=date.fromisoformat, default=date.today())
    args = parser.parse_args()
    samples = get_catalog()
    groups = defaultdict(dict)
    for gsm, record in samples.items():
        groups[record["study"]][gsm] = record
    studies = {}
    with ThreadPoolExecutor(max_workers=3) as pool:
        for study, info, annotations in pool.map(enrich_study, sorted(groups.items())):
            studies[study] = info
            for gsm, fields in annotations.items():
                samples[gsm].update(fields)
    payload = {"as_of": args.date.isoformat(), "inventory_url": INVENTORY,
               "studies": studies, "samples": dict(sorted(samples.items()))}
    text = json.dumps(payload, ensure_ascii=False, indent=2)
    args.output.write_text("// Generated by mirna/build_sample_metadata.py from GEO and the published inventory.\n"
                           + "window.MultiSAIDMirnaMetadata = " + text + ";\n", encoding="utf-8")
    for field in ("tissue", "condition"):
        print(f"{field}: {sum(row[field] is not None for row in samples.values())}/{len(samples)} reported")


if __name__ == "__main__":
    main()
