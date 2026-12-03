"""Cross-check scientific plot values against independently read original peak and cell counts."""
import argparse
import gzip
import json
from itertools import islice
from pathlib import Path

import numpy as np

from .cells import Cells, records
from .marker_views import MarkerViews
from .overlap import Overlap, PAPER


def check_markers(service):
    p = {"library":"GSE254758","cluster":"0","fdr":"0.05","limit":"2"}
    heat = service.query("ATAC",p)
    row,_,folder = service.cells.source("ATAC",p)
    cells = list(records(folder/"final_cells.tsv.gz"))
    assert len(heat["rows"])==2 and all(r.get("feature") for r in heat["rows"])
    matched = 0
    for pos,r in enumerate(heat["rows"]):
        counts,_ = service._column("human:GSE254758:"+row["sample"],r["chrom"],r["start"],r["end"])
        for j,cluster in enumerate(heat["clusters"]):
            observed = [counts[c["cell_id"]]>0 for c in cells if int(c["cluster"])==cluster]
            assert np.isclose(np.mean(observed),heat["values"][pos][j])
            matched += 1
        pointview = service.query("ATAC",dict(p,view="feature",peak_row=r["peak_row"]))
        assert pointview["detected_cells"]==sum(counts[c["cell_id"]]>0 for c in cells)
        assert all(counts[point["cell_id"]]==point["value"] for point in pointview["points"])
    excluded = service.query("ATAC",dict(view="feature",library="GSM9244046",peak_row=0))
    assert excluded.get("reason") and not excluded["points"]
    return dict(exact_peak_cluster_fractions=matched,nuclei=len(cells),view_points=len(pointview["points"]))


def check_overlap(service):
    catalog = service.catalog()
    reviewed = [r for r in catalog if r["reviewed"]]
    assert (len(catalog),len(reviewed))==(324,5)
    selected = reviewed[:2]
    p = {"sets":",".join(r["id"] for r in selected),"mask":"3","offset":"5","limit":"4"}
    report = service.query("Histone",p)
    columns,rows = service.export("Histone",p)
    assert report["rows"]==list(islice(rows,5,9))
    # Independent per-base reference: read all original BED records intersecting
    # a 12-kb window anchored on a real overlap row and calculate exact memberships.
    region = report["rows"][0]
    chrom,start = region["chrom"],region["start"]
    end = start+12000
    coverage = np.zeros((2,end-start),dtype=bool)
    for i,entry in enumerate(selected):
        with gzip.open(PAPER/entry["source"],"rt") as f:
            for line in f:
                c,a,b,_ = line.split("\t",3)
                lo,hi = max(start,int(a)),min(end,int(b))
                if c==chrom and lo<hi:
                    coverage[i,lo-start:hi-start]=True
    expected = coverage[0].astype(int) + 2*coverage[1].astype(int)
    observed = np.zeros(end-start,dtype=int)
    for seg in service._compare(tuple(r["id"] for r in selected))[3][chrom]:
        lo,hi = max(start,int(seg[0])),min(end,int(seg[1]))
        if lo<hi:
            observed[lo-start:hi-start]=int(seg[2])
    np.testing.assert_array_equal(observed,expected)
    for s in report["sets"]:
        assert s["unique_peaks"]+s["shared_peaks"]==s["peaks"]
        assert s["covered_bp"]==sum(r["bp"] for r in report["intersections"] if s["index"] in r["sets"])
    union=sum(r["bp"] for r in report["intersections"])
    assert np.isclose(report["jaccard"][0][1],report["intersections"][2]["bp"]/union)
    mouse=next(r for r in catalog if r["assembly"]!=selected[0]["assembly"])
    try:
        service.query("Histone",{"sets":selected[0]["id"]+","+mouse["id"]})
    except ValueError as error:
        assert "assembly" in str(error)
    else:
        raise AssertionError("Cross-assembly peak sets were accepted")
    return dict(catalog_sets=len(catalog),reviewed_sets=len(reviewed),independent_bases=end-start,
                measured_memberships=sorted(set(map(int,expected))),jaccard=report["jaccard"][0][1])


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache",type=Path,help="Parent of pinned ATAC and Histone releases and analysis sidecars")
    root=parser.parse_args().cache
    service=MarkerViews(Cells(root/"epigenomics_internal_20261203"),root/"downstream-preview-20261203",root/"atac-v8-20261123")
    print(json.dumps({"markers":check_markers(service),"overlap":check_overlap(Overlap(root/"chromatin-annotations-20260919"))},indent=2))
