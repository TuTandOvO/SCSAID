"""Validate the differential reader against each sealed contrast and the source figures' numeric matrices."""
import argparse
import csv
import io
import json
import math
import time
from contextlib import closing
from pathlib import Path

from differential import Differential, open_db


def validate(store, item):
    module, key = item["module"], item["id"]
    started = time.perf_counter()
    first = store.query(module, key, {"limit": "3"})
    assert first["total"] == item["tested"] and first["rows"]
    plot = store.query(module, key, {"view": "plot"})
    assert plot["mean_available"] and len(plot["points"]) <= 1200
    assert all(math.isfinite(p["mean"]) and 0 <= p["fdr"] <= 1 for p in plot["points"])
    sample = first["rows"][0]
    heat = store.query(module, key, {"view": "heatmap"})
    design = store.query(module, key, {"view": "design"})
    assert heat["samples"] == [row["sample"] for row in design["samples"]]
    assert all(len(values) == len(heat["samples"]) for values in heat["values"])
    assert len(heat["regions"]) == len(heat["values"]) and 0 < len(heat["regions"]) <= 50
    params = {"q": sample["region"], "fdr": "1", "min_abs_logfc": "0"}
    result = store.query(module, key, params)
    with closing(open_db(store.db_path(item))) as db:
        original = db.execute("SELECT region,chrom,start0,end0,logFC,p,FDR FROM regions "
                              "WHERE region=?", [sample["region"]]).fetchone()
        assert tuple(original) == tuple(sample[k] for k in ("region","chrom","start","end","logFC","p","fdr"))
        # Cross-check a paginated adjusted-P/effect filter against the original archive.
        filt = {"fdr": "0.2", "min_abs_logfc": "0.25", "sort": "logFC",
                "order": "desc", "offset": "1", "limit": "7"}
        page = store.query(module, key, filt)
        where = " WHERE FDR <= 0.2 AND abs(logFC) >= 0.25"
        ranked = list(db.execute("SELECT region FROM regions" + where +
                                 " ORDER BY logFC DESC, region LIMIT 7 OFFSET 1"))
        assert page["total"] == db.execute("SELECT count(*) FROM regions" + where).fetchone()[0]
        assert [x["region"] for x in page["rows"]] == [r[0] for r in ranked]
        gene_row = db.execute("SELECT gene_id FROM genes WHERE gene_id NOT IN ('','NA') LIMIT 1").fetchone()
        if gene_row:
            gene = gene_row[0]
            count = db.execute("SELECT count(DISTINCT region) FROM genes WHERE gene_id=? OR symbol=?",
                               (gene, gene)).fetchone()[0]
            selected = {"q": gene, "sort": "start", "order": "desc"}
            gene_hits = store.query(module, key, selected)
            assert gene_hits["total"] == count and gene_hits["rows"]
            with closing(store.export(module, key, selected)) as stream:
                all_hits = list(csv.DictReader(stream, delimiter="\t"))
            assert len(all_hits) == count
            positions = [int(x["start"]) for x in all_hits]
            assert positions == sorted(positions, reverse=True)
        # An empty result must stay empty in both the table and plotted subset.
        for view, data in (("table", "rows"), ("plot", "points")):
            no_hits = store.query(module, key, {"view": view, "q": "NO_SUCH_EXPECTED_ARCHIVED_PEAK"})
            assert not no_hits[data] and no_hits["total"] == 0
    assert result["total"] == 1 and result["rows"][0] == sample
    with closing(store.export(module, key, params)) as stream:
        exported = list(csv.DictReader(io.StringIO("".join(stream)), delimiter="\t"))
    assert len(exported) == 1 and exported[0]["region"] == sample["region"]
    assert exported[0]["model_status"] == item["status"] and float(exported[0]["fdr"]) == sample["fdr"]
    return {"module": module, "contrast": key, "tested": item["tested"], "points": len(plot["points"]),
            "heat_rows": len(heat["regions"]), "samples": len(heat["samples"]),
            "seconds": round(time.perf_counter() - started, 4), "status": item["status"]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("cache", type=Path)
    parser.add_argument("--contrast", action="append")
    args = parser.parse_args()
    store = Differential(args.archive, args.cache)
    keys = set(args.contrast or (key for _, key in store.records))
    if keys - {k for _, k in store.records}:
        raise ValueError("Unknown contrast")
    for (_, key), item in store.records.items():
        if key in keys:
            print(json.dumps(validate(store, item), sort_keys=True), flush=True)


if __name__ == "__main__":
    main()

