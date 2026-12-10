#!/usr/bin/env python3
"""Match each archived ChIP/CUT series to its deposited GEO title, design and PubMed links."""

import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import re
from time import sleep
from urllib.error import URLError
from urllib.request import Request, urlopen

GEO = "https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc="
CATALOG = "https://skin-multisaid.com/api/review/chromatin/catalog"


def read(url):
    for attempt in range(3):
        try:
            request = Request(url, headers={"User-Agent": "multiSAID-study-metadata/1.0"})
            with urlopen(request, timeout=30) as response:
                return response.read().decode("utf-8")
        except (URLError, TimeoutError):
            if attempt == 2:
                raise
            sleep(2 ** attempt)


def study_record(accession):
    if not re.fullmatch(r"GSE\d+", accession):
        raise ValueError(f"Invalid GEO series: {accession}")
    url = GEO + accession
    soft = read(url + "&targ=self&form=text&view=quick")
    fields = defaultdict(list)
    for line in soft.splitlines():
        key, sep, value = line.partition(" = ")
        if sep:
            fields[key].append(value)
    if fields["^SERIES"] != [accession] or len(fields["!Series_title"]) != 1:
        raise ValueError(f"GEO series header differs for {accession}")
    pmids = sorted(set(fields["!Series_pubmed_id"]))
    if not all(pmid.isdigit() for pmid in pmids):
        raise ValueError(f"Invalid PubMed ID for {accession}")
    return accession, {
        "title": fields["!Series_title"][0],
        "design": " ".join(fields["!Series_overall_design"]) or None,
        "pmids": pmids,
        "source": url,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    catalog = json.loads(read(CATALOG))
    studies = sorted({exp["study"] for exp in catalog["experiments"]})
    with ThreadPoolExecutor(max_workers=2) as workers:
        indexed = dict(workers.map(study_record, studies))
    payload = {"archive": catalog["archive"], "studies": indexed}
    args.output.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{len(indexed)} GEO series, {sum(bool(s['pmids']) for s in indexed.values())} with PubMed links")


if __name__ == "__main__":
    main()
