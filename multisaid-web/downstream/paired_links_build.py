"""Predeclared exploratory cis association in QC-matched whole-skin donor pseudobulk."""
import argparse
import csv
import gzip
import hashlib
import json
import re
from pathlib import Path

import h5py
import numpy as np
from scipy import sparse
from scipy.stats import rankdata

PANEL = {"COL1A1":"ENSG00000108821", "COL1A2":"ENSG00000164692", "KRT14":"ENSG00000186847"}
DONOR_RELEASE = "cjh/ATAC/20261203_110156_CST_ATAC_GSE312129_DA_lypdmv/donors.tsv"
COMMON = "cjh/ATAC/common_grch38_ccres_20261124_v2"
PAIRED = "cjh/ATAC/GSE312129_scsaid_paired_annotation_20261124_v1/paired_expression"
GTF = "cjh/CHIP_CUT/analysis_ready/reference/hg38/gencode.v50.annotation.gtf.gz"
DIGEST = {DONOR_RELEASE:"02601758972790f55c50c810e7350fef05e147c29c72905f3d320b005ae603a1",
          GTF:"83fba3e9b03f0b8c958f3595c6c350adc55f468abf8b0e47b6d5284cfe13a453",
          PAIRED+"/summary.json":"0364505e25314c60d14e20543aae10ed7834ace7df8861567a747bceace79676"}
WINDOW = 50000
PERMUTATIONS = 9999
SEED = 20261203


def verify(path, expected):
    digest = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda:f.read(2**20),b""):
            digest.update(block)
    if digest.hexdigest()!=expected:
        raise ValueError("Input checksum mismatch: "+str(path))


def gene_loci(root, panel=PANEL):
    result={}
    with gzip.open(root/GTF,"rt") as f:
        for line in f:
            cols=line.rstrip().split("\t")
            if len(cols)!=9 or cols[2]!="gene": continue
            ident=re.search(r'gene_id "([^".]+)',cols[8])[1]
            if ident not in panel.values():continue
            symbol=re.search(r'gene_name "([^"]+)"',cols[8])[1]
            if panel.get(symbol)!=ident or symbol in result: raise ValueError("Ambiguous gene identity")
            strand=cols[6]
            result[symbol]=(cols[0],int(cols[3])-1 if strand=="+" else int(cols[4])-1,strand)
    if result.keys()!=panel.keys(): raise ValueError("Missing panel gene")
    return result


def lookup_regions(path,loci,*,allow_shared_regions=False):
    regions=[]
    loci_by_chrom={}
    for gene,(chrom,tss,strand) in loci.items():
        loci_by_chrom.setdefault(chrom,[]).append((gene,tss,strand))
    with path.open() as f:
        for i,r in enumerate(csv.DictReader(f,delimiter="\t")):
            start,end=int(r["start0"]),int(r["end0"])
            chrom=r["chrom"]
            mid=(start+end-1)//2
            for gene,tss,strand in loci_by_chrom.get(chrom,()):
                if abs(mid-tss)<=WINDOW:
                    regions.append(dict(gene=gene,region=r["ccre_accession"],chr=chrom,start=start,end=end,
                                        strand=strand,tss=tss,distance_tss=(mid-tss)*(1 if strand=="+" else -1),
                                        peak_index=i))
    if {r["gene"] for r in regions}!=loci.keys():
        raise ValueError("Missing panel intervals")
    selected={}
    for region in regions:
        accession,index=region["region"],region["peak_index"]
        if accession in selected and (not allow_shared_regions or selected[accession]!=index):
            raise ValueError("Overlapping panel windows or inconsistent cCRE accession")
        selected[accession]=index
    return regions


def sum_columns(matrix, cell_mask, cols, total_key=None):
    group=matrix["X"]
    nrows,ncols=(int(i) for i in group.attrs["shape"])
    if group.attrs["encoding-type"]!="csr_matrix" or len(cell_mask)!=nrows:
        raise ValueError("Incompatible sparse count representation")
    counts=np.zeros(len(cols),dtype=np.int64)
    ptr=group["indptr"][:]
    for start in range(0,nrows,256):
        stop=min(start+256,nrows)
        left,right=ptr[start],ptr[stop]
        data=group["data"][left:right]
        if np.any(data<0) or np.any(data!=np.floor(data)):raise ValueError("Invalid counts")
        part=sparse.csr_matrix((data,group["indices"][left:right],ptr[start:stop+1]-left),shape=(stop-start,ncols))
        if total_key and not np.array_equal(np.asarray(part.sum(axis=1)).ravel(),matrix[total_key][start:stop]):
            raise ValueError("Insertion library size disagrees with common cCRE counts")
        counts+=np.asarray(part[:,cols][cell_mask[start:stop]].sum(axis=0,dtype=np.int64)).ravel()
    return counts


def pool(root,donors,proof,regions,panel=PANEL):
    samples=[]
    unique_peaks={row["peak_index"]:row for row in regions}
    idx=sorted(unique_peaks)
    peaks=[unique_peaks[i] for i in idx]
    expected=[f"{row['chr']}:{row['start']}-{row['end']}" for row in peaks]
    for d in donors:
        gsm=d["gex_gsm"]
        a=Path(d["common_matrix"])
        r=root/PAIRED/(gsm+".h5ad")
        source=proof[gsm]
        verify(a,d["common_sha256"])
        verify(r,source["paired_matrix_sha256"])
        with h5py.File(a) as atac,h5py.File(r) as rna:
            aid=atac["obs/_index"].asstr()[:]
            rid=rna["obs/_index"].asstr()[:]
            if len(set(aid))!=len(aid) or not np.array_equal(aid,rid):
                raise ValueError(gsm+" inconsistent paired barcode order")
            keep=rna["obs/rna_depth_and_mito_pass"][:].astype(bool)
            if int(keep.sum())!=source["rna_depth_and_mito_pass_cells"] or keep.sum()<100:
                raise ValueError(gsm+" insufficient or mismatched RNA QC cells")
            gene_ids=rna["var/_index"].asstr()[:].tolist()
            genes=[gene_ids.index(e) for e in panel.values()]
            if not np.all(rna["var/present_in_source"][:][genes]):raise ValueError("Panel gene absent from RNA source")
            actual=atac["var/_index"].asstr()[idx]
            if not np.array_equal(actual,expected):raise ValueError("Selected cCRE axis mismatch")
            at=sum_columns(atac,keep,idx,"obs/ccre_insertions")
            ex=sum_columns(rna,keep,genes)
            ad=int(atac["obs/ccre_insertions"][:][keep].sum(dtype=np.int64))
            rd=int(rna["obs/rna_umis"][:][keep].sum(dtype=np.int64))
            if min(rd,ad)<=0:raise ValueError("Empty donor library")
            samples.append(dict(donor=d["donor"],condition=d["condition"],gex_gsm=gsm,atac_gsm=d["atac_gsm"],
                            cells=int(keep.sum()),retained=len(keep),rna_library=rd,atac_library=ad,
                            rna_counts=dict(zip(panel,ex.tolist())),atac_counts=dict(zip((x["region"] for x in peaks),at.tolist())),
                            rna_sha256=source["paired_matrix_sha256"],atac_sha256=d["common_sha256"]))
        print("Paired donor",d["donor"],gsm,"cells",samples[-1]["cells"],flush=True)
    return samples


def center_by_condition(x,condition):
    x=rankdata(x).astype(float)
    for c in np.unique(condition):
        sel=condition==c
        x[sel]-=x[sel].mean()
    norm=np.linalg.norm(x)
    return x/norm if norm>1e-12 else None


def bh(p):
    order=np.argsort(p)
    values=np.asarray(p)[order]*len(p)/np.arange(1,len(p)+1)
    out=np.empty(len(p))
    out[order]=np.minimum(1,np.minimum.accumulate(values[::-1])[::-1])
    return out


def stats(samples,regions):
    groups=np.array([d["condition"] for d in samples])
    rng=np.random.default_rng(SEED)
    perms=np.tile(np.arange(len(groups)),(PERMUTATIONS,1))
    for g in np.unique(groups):
        idx=np.flatnonzero(groups==g)
        perms[:,idx]=idx[np.argsort(rng.random((PERMUTATIONS,len(idx))),axis=1)]
    tested=[]; excluded=[]
    for region in regions:
        key,gene=region["region"],region["gene"]
        ac=np.array([s["atac_counts"][key] for s in samples])
        rc=np.array([s["rna_counts"][gene] for s in samples])
        x=np.log1p(1e6*ac/np.array([s["atac_library"] for s in samples]))
        y=np.log1p(1e6*rc/np.array([s["rna_library"] for s in samples]))
        nx=center_by_condition(x,groups);ny=center_by_condition(y,groups)
        item={k:v for k,v in region.items() if k!="peak_index"}
        if min(np.count_nonzero(ac),np.count_nonzero(rc))<8 or nx is None or ny is None:
            excluded.append(dict(**item,reason="Fewer than 8 expressing/accessibility-positive donors or constant rank residuals"))
            continue
        rho=float(np.dot(nx,ny))
        null=np.sum(nx[None,:]*ny[perms],axis=1)
        p=(1+int((np.abs(null)>=abs(rho)-1e-12).sum()))/(PERMUTATIONS+1)
        loo=[]
        for j in range(len(groups)):
            take=np.arange(len(groups))!=j
            u=center_by_condition(x[take],groups[take]);v=center_by_condition(y[take],groups[take])
            if u is not None and v is not None: loo.append(float(u@v))
        tested.append(dict(**item,donors=len(groups),rho=rho,p=p,loo_min=min(loo) if loo else None,
                           loo_max=max(loo) if loo else None,loo_count=len(loo),direction="positive" if rho>0 else "negative" if rho<0 else "zero"))
    for row,q in zip(tested,bh([x["p"] for x in tested])):row["fdr"]=float(q)
    return sorted(tested,key=lambda r:(r["fdr"],r["p"],r["region"])),excluded


def main(root,dest):
    if dest.exists(): raise FileExistsError(dest)
    for src,sha in DIGEST.items():verify(root/src,sha)
    proof=json.loads((root/PAIRED/"summary.json").read_text())
    by_gsm={r["sample"]:r for r in proof["libraries"]}
    with (root/DONOR_RELEASE).open() as f:donors=list(csv.DictReader(f,delimiter="\t"))
    if len(donors)!=14 or {d["gex_gsm"] for d in donors}!=set(by_gsm) or len({d["donor"] for d in donors})!=14:
        raise ValueError("GSE312129 identity/coverage mismatch")
    if sorted(sum(d["condition"]==c for d in donors) for c in {v["condition"] for v in donors})!=[4,10]:
        raise ValueError("GSE312129 donor arms mismatch")
    ref=root/COMMON/"reference";meta=ref/"element_metadata.tsv"
    refsha=json.loads((ref/"reference.json").read_text())["outputs_sha256"][meta.name]
    verify(meta,refsha)
    loci=gene_loci(root)
    regions=lookup_regions(meta,loci)
    samples=pool(root,donors,by_gsm,regions)
    tested,excluded=stats(samples,regions)
    if not tested:raise ValueError("No eligible cis pairs")
    metadata=dict(study="GSE312129",assembly="GRCh38",genes=list(PANEL),donors=len(samples),status="exploratory",
                  scientific_status="HOLD",scope="Internal whole-skin donor pseudobulk",window_bp=WINDOW,permutations=PERMUTATIONS,
                  random_seed=SEED,region_count=len(tested),candidate_regions=len(regions),excluded=len(excluded),
                  significant=sum(x["fdr"]<.05 for x in tested),cells=sum(s["cells"] for s in samples),
                  source="Frozen matched multiome RNA, common-GRCh38 cCRE insertion counts, GENCODE v50 gene TSS",
                  design="One pseudobulk per donor; RNA-QC-passing paired cells in whole skin. Rank correlation adjusted for SSc/control, two-sided within-condition permutations and global BH across this three-gene panel. Cell mixture can affect associations. Exploratory cis association; direct regulation requires independent evidence.",
                  source_sha256={**DIGEST,"element_metadata.tsv":refsha})
    tmp=dest.with_suffix(".tmp")
    with tmp.open("x") as f:
        json.dump(dict(metadata=metadata,rows=tested,samples=samples,excluded=excluded),f,allow_nan=False,separators=(",",":"))
        f.write("\n")
    tmp.replace(dest)
    print("Donors, cells, tested, excluded and BH<0.05:",len(samples),metadata["cells"],len(tested),len(excluded),metadata["significant"])


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project_root",type=Path)
    parser.add_argument("result",type=Path)
    args=parser.parse_args()
    main(args.project_root,args.result)
