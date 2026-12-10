"""Verify bounded queries and streaming exports against actual frozen source rows."""
import argparse
import itertools
import math
from collections import Counter
from contextlib import closing
from decimal import Decimal
from pathlib import Path

from build_enrichment import Archive, tsv
from enrichment import enrichment_catalog, enrichment_export, enrichment_query


def check(root, archive, refs, require_annotations=True):
    frozen=Archive(archive)
    for module in ("ATAC","Histone"):
        entries=enrichment_catalog(root,module)
        print(module,"catalog",len(entries),Counter((m["kind"],m["available"]) for m in entries))
        for kind in ("motif","pathway"):
            m=next(m for m in entries if m["kind"]==kind and m["preferred"] and m["available"] and not m["id"].startswith("react-"))
            params={"result":m["id"],"limit":"2"}
            response=enrichment_query(root,module,params)
            rows=response["rows"]
            assert response["total"]==m["rows"] and rows and len(rows)<=2
            if kind=="pathway":
                record=rows[0]
                source=next(x for x in tsv(frozen.file(m["source"])) if x["term"]==record["term"])
                assert float(source["degree_BH"])==record["fdr"]
                assert record["genes"]==source["genes"]
                assert math.isclose(int(source["k"])/int(source["n"]),record["gene_ratio"])
                filtered=enrichment_query(root,module,{**params,"q":record["term"],"fdr":"1"})
                assert any(r["term"]==record["term"] for r in filtered["rows"])
            else:
                first=rows[0]
                info=enrichment_query(root,module,{**params,"logo":first["motif"]})["logo"]
                assert info["motif"]==first["motif"] and all(abs(sum(p)-1)<.002 for p in info["probabilities"])
                if module=="Histone":
                    original=next(x for x in tsv(refs/m["ame_source"]) if x["motif_ID"]==first["motif"])
                    assert Decimal(first["adj_p"])==Decimal(original["adj_p-value"])
                    assert int(original["TP"])==first["target_hits"]
                else:
                    original=next(x for x in tsv(frozen.file(m["source"])) if x["motif"]==first["motif"])
                    assert first["fdr"]==float(original["BH"]) and first["pairs"]==int(original["pairs"])
            columns,it=enrichment_export(root,module,params)
            with closing(it):
                assert columns==response["columns"] and list(itertools.islice(it,2))==rows
            if response["next_offset"] is not None:
                later=enrichment_query(root,module,{**params,"offset":"2"})
                assert set(tuple(x.values()) for x in rows).isdisjoint(tuple(x.values()) for x in later["rows"])
            for invalid in ({**params,"sort":"no-such-column"},{**params,"limit":"50000"}):
                try: enrichment_query(root,module,invalid)
                except ValueError:pass
                else:raise AssertionError("Unbounded or invalid parameter accepted")
            print("SOURCE MATCH",module,kind,m["key"],m["rows"])
    annotations=[m for m in enrichment_catalog(root,"ATAC") if m["kind"]=="annotation"]
    if require_annotations:
        assert annotations
    for m in annotations:
        for counts in m["summary"].values():
            assert sum(r["count"] for r in counts)==m["rows"]
        actual=enrichment_query(root,"ATAC",dict(result=m["id"],limit="1",sort="peak_index"))["rows"][0]
        src=next(tsv(frozen.file(m["source"])))
        assert actual["chr"]==src["chrom"] and actual["end"]==int(src["end"]) and actual["start"]==int(src["start"])
        assert (actual["distance_tss"] is None)==(actual["feature"]=="No reference model")
        assert actual["assembly"]==m["assembly"]
    if annotations:
        print("All annotation sample axes matched",len(annotations),"sources;",sum(m["rows"] for m in annotations),"peaks")


def independent_annotations(root, refs):
    """Cross-check representative annotation classes against the actual GTF by direct overlap."""
    from build_peak_annotations import REFS
    import gzip
    import re
    entries=[x for x in enrichment_catalog(root,"ATAC") if x["kind"]=="annotation" and x["preferred"]]
    for build,(rel,_) in REFS.items():
        m=next(x for x in entries if x["reference"]==build)
        examples=[]
        for feature in ("Promoter","UTR","Exon","Intron","Distal intergenic"):
            page=enrichment_query(root,"ATAC",{"result":m["id"],"category":feature,"limit":"1"})
            if page["rows"]: examples.extend(page["rows"])
        by_chrom={}
        for row in examples:by_chrom.setdefault(row["chr"],[]).append((row,{},[]))
        with gzip.open(refs/rel,"rt") as f:
            for line in f:
                chrom,sep,tail=line.partition("\t")
                if chrom not in by_chrom:continue
                _,typ,a,b,_,strand,_,attrs=tail.rstrip().split("\t")
                start,end=int(a)-1,int(b)
                for row,overlaps,closest in by_chrom[chrom]:
                    left,right=row["start"],row["end"]
                    if start<right and end>left:overlaps[typ]=True
                    if typ!="gene" or strand not in ("+","-"):continue
                    tss=start if strand=="+" else end-1
                    up,down=(2000,500) if strand=="+" else (500,2000)
                    if tss-up<right and tss+down>=left:overlaps["promoter"]=True
                    mid=(left+right-1)//2
                    absolute=abs(mid-tss)
                    if closest and absolute>closest[0][0]:continue
                    if closest and absolute<closest[0][0]:closest.clear()
                    gene_match=re.search(r'gene_id "([^"]+)"',attrs)
                    closest.append((absolute,tss,gene_match[1],(mid-tss)*(1 if strand=="+" else -1)))
        for group in by_chrom.values():
            for row,ov,closest in group:
                expect=next((label for label,classes in [("Promoter",("promoter",)),("UTR",("UTR","five_prime_utr","three_prime_utr")),("Exon",("exon",)),("Intron",("gene",))] if any(x in ov for x in classes)),"Distal intergenic")
                assert expect==row["feature"] and len(closest)==row["nearest_ties"]
                assert min(closest)[2:]==(row["gene_id"],row["distance_tss"])
        print("Independent assembly/interval overlap and signed TSS checks",build,len(examples),flush=True)


def verify_reactome(root, addon):
    """Check counts, eligible foreground, adjusted discoveries and a source row for each model/map/direction."""
    import json
    archive=Archive(addon,addon=True)
    module=json.loads(archive.file("provenance.json").read_text())["module"]
    items={(m["key"],m["mapping"],m["direction"]):m for m in enrichment_catalog(root,module)
           if m.get("collection")=="Reactome"}
    total=tested=unavailable=0
    for r in tsv(archive.file(module+"_summary.tsv")):
        m=items.pop((r["contrast"],r["map"],r["direction"]))
        assert m["rows"]==int(r["tests"]) and m["target_count"]==int(r["foreground"])
        assert m["background_count"]==int(r["universe"]) and m["analysis_state"]==r["state"]
        if m["available"]:
            assert m["rows"] and r["state"]=="tested"
            params={"result":m["id"],"limit":"1"}
            page=enrichment_query(root,module,params)
            actual=page["rows"][0]
            src=next(x for x in tsv(archive.file(m["source"])) if x["term"]==actual["term"])
            assert int(src["N"])==m["background_count"] and int(src["n"])==m["target_count"]
            assert actual["genes"]==src["genes"] and actual["fdr"]==float(src["degree_BH"])
            filtered=enrichment_query(root,module,{**params,"fdr":"0.05"})
            # The archived threshold uses strict inequality. Count exact threshold ties separately.
            ties=sum(float(x["degree_BH"])==0.05 for x in tsv(archive.file(m["source"])))
            assert page["total"]==m["rows"] and filtered["total"]==int(r["degree_BH05"])+ties
            total+=page["total"]
            tested+=1
        else:
            assert not m["rows"] and m["status"]=="not_testable" and m["reason"]
            unavailable+=1
    assert not items
    print("Reactome source verification",module,tested,"tested",unavailable,"not testable",total,"terms",flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    for key in ("root","archive","references"):parser.add_argument(key,type=Path)
    parser.add_argument("--skip-annotation",action="store_true")
    parser.add_argument("--verify-gtf",action="store_true")
    parser.add_argument("--reactome",type=Path,action="append",help="Check every supplementary Reactome scope against its summary and result")
    args=parser.parse_args()
    if args.reactome:
        for extra in args.reactome: verify_reactome(args.root,extra)
    else:
        check(args.root,args.archive,args.references,not args.skip_annotation)

    if args.verify_gtf:independent_annotations(args.root,args.references)
