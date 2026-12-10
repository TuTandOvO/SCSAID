"""Validate real source coverage, API bounds and exported Histone panel tables."""

import argparse
import json
import math
from collections import Counter
from contextlib import closing
from pathlib import Path

from histone_regions import HistoneRegions


def validate(cache):
    api = HistoneRegions(cache)
    catalog = api.catalog()
    status = Counter(r["branch"] for r in catalog)
    assert status == {"preferred_corrected": 5, "original_track": 344}, status
    assert len({r["study"] for r in catalog}) == 45
    assert len({r["library"] for r in catalog}) == 349
    assert len({r["source_sha256"] for r in catalog}) == 349
    with closing(api.connect()) as db:
        assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)
        assert db.execute("SELECT count(*) FROM track").fetchone() == (349 * 11 * 3,)
    reads = Counter()
    for r in catalog:
        gene = r["genes"][0]
        source = r["library"]
        for mode in ("tes", "body", "region"):
            params = dict(
                library=source,
                mode=mode,
                genes=gene["id"],
                window="1000",
                locus=f"{gene['chrom']}:{gene['window_start']}-{gene['window_start'] + 399}",
            )
            response = api.query(params)
            s = response["series"][0]
            g = s["genes"][0]
            fields, iterator = api.export(response)
            exported = list(iterator)
            assert (
                len(fields) == 13
                and len(exported) == {"tes": 20, "body": 50, "region": 4}[mode]
            )
            assert s["mean"] == g["values"] and all(
                row["symbol"] == gene["symbol"] for row in exported
            )
            for i, row in enumerate(exported):
                assert row["explicitly_covered_bp"] == g["covered"][i] >= 0
                assert (
                    row["mean_cpm"] == g["values"][i]
                    and row["bin"] == response["labels"][i]
                )
                if g["values"][i] is not None:
                    assert math.isfinite(g["values"][i])
                if g["covered"][i] == 0:
                    expected = 0 if r["branch"] == "preferred_corrected" else None
                    assert g["values"][i] == expected
                    reads[r["branch"] + "_uncovered_bins"] += 1
            reads[mode] += 1
    disease = api.query(
        dict(library="GSM7074767", compare="GSM7074769", mode="tes", genes="S100A8")
    )
    assert [x["library"] for x in disease["series"]] == ["GSM7074767", "GSM7074769"]
    for invalid in [
        dict(library="bad"),
        dict(library="GSM7074767", compare="GSM3020119"),
        dict(library="GSM7074767", genes="DEMO"),
        dict(library="GSM7074767", window="17"),
        dict(library="GSM7074767", mode="region", locus="chr1:1-211"),
    ]:
        try:
            api.query(invalid)
        except (ValueError, KeyError):
            pass
        else:
            raise AssertionError(f"Invalid request accepted {invalid}")
    return dict(
        libraries=len(catalog),
        studies=45,
        branches=status,
        readbacks=reads,
        rows=349 * 11 * 3,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path)
    print(json.dumps(validate(parser.parse_args().cache), sort_keys=True))
