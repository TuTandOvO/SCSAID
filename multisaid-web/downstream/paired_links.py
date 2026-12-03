"""Local, bounded read-only queries of the traceable GSE312129 donor pilot."""
import hashlib
import json
import math
from functools import lru_cache
from pathlib import Path

COLUMNS = ["gene","region","chr","start","end","distance_tss","donors","rho","p","fdr","loo_min","loo_max","direction"]
RELEASE_SHA256 = "7f0bcf3a62f306a1e63e791db505283093cc728a29f7911ed93b22e15525c738"


@lru_cache(maxsize=4)
def _load(path,inode,mtime,size):
    data=path.read_bytes()
    if hashlib.sha256(data).hexdigest()!=RELEASE_SHA256:
        raise ValueError("Paired-link file differs from the validated GSE312129 release")
    return json.loads(data)


def _read(root):
    path=Path(root)/"paired_links.json"
    stat=path.stat()
    return _load(path,stat.st_ino,stat.st_mtime_ns,stat.st_size)


def paired_links_catalog(root):
    try:
        return _read(root)["metadata"]
    except FileNotFoundError:
        return {}


def subset(root,params):
    release=_read(root)
    gene=params.get("gene","")
    region=params.get("region","")
    if gene and gene not in release["metadata"]["genes"]:
        raise ValueError("Unknown panel gene")
    if region and not gene:
        raise ValueError("Select a gene for a region detail")
    rows=[r for r in release["rows"] if (not gene or r["gene"]==gene) and (not region or r["region"]==region)]
    if region and not rows:
        raise ValueError("Unknown tested gene and region pair")
    if params.get("fdr","")!="":
        fdr=float(params["fdr"])
        if not math.isfinite(fdr) or not 0<=fdr<=1: raise ValueError("Invalid FDR")
        rows=[r for r in rows if r["fdr"]<=fdr]
    sort=params.get("sort") or "fdr"
    order=params.get("order") or "asc"
    if sort not in COLUMNS or order not in ("asc","desc"):
        raise ValueError("Invalid sort or order")
    rows.sort(key=lambda r:(r[sort] is not None,r[sort]),reverse=order=="desc")
    return release,rows


def paired_links_query(root,params):
    release,rows=subset(root,params)
    offset,limit=int(params.get("offset",0)),int(params.get("limit",50))
    if not 0<=offset<=1000000 or not 1<=limit<=250:
        raise ValueError("Invalid pagination")
    end=offset+limit
    response=dict(metadata=release["metadata"],columns=COLUMNS,rows=rows[offset:end],total=len(rows),offset=offset,
                  next_offset=end if end<len(rows) else None)
    if params.get("region") and rows:
        pair=rows[0]
        details=[]
        for s in release["samples"]:
            rna,atac=s["rna_counts"][pair["gene"]],s["atac_counts"][pair["region"]]
            details.append(dict(donor=s["donor"],condition=s["condition"],cells=s["cells"],rna_umi=rna,atac_insertions=atac,
                                rna_library=s["rna_library"],atac_library=s["atac_library"],
                                rna_log_cpm=math.log1p(1e6*rna/s["rna_library"]),atac_log_cpm=math.log1p(1e6*atac/s["atac_library"])))
        response["donor_values"]=details
    return response


def paired_links_export(root,params):
    release,rows=subset(root,params)
    return COLUMNS,({c:r[c] for c in COLUMNS} for r in rows)
