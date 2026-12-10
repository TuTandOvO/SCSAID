"""Check every donor statistic, and re-read two donors' original 10x counts and selected ATAC insertions."""
import argparse
import csv
import json
from pathlib import Path

import h5py
import numpy as np
from scipy import sparse, stats

from paired_links import paired_links_query, paired_links_export
from paired_links_build import DONOR_RELEASE, PAIRED, PANEL, verify


def residual(values,groups):
    design=np.column_stack([np.ones(len(groups)),np.array(groups)=="SSc"])
    ranks=stats.rankdata(values)
    return ranks-design@np.linalg.lstsq(design,ranks,rcond=None)[0]


def direct_source(root,s,d,pairs,proof,genes=PANEL):
    src=Path(d["matrix_source"])
    verify(src,proof["source_multiome_sha256"])
    with h5py.File(root/PAIRED/(s["gex_gsm"]+".h5ad")) as h:
        passed=h["obs/rna_depth_and_mito_pass"][:]
        keep=set(h["obs/source_barcode"].asstr()[:][passed])
        tagged=set(h["obs/_index"].asstr()[:][passed])
    assert len(keep)==len(tagged)==s["cells"]
    with h5py.File(src) as h:
        m=h["matrix"]; keys=m["features/id"].asstr()[:]
        gene_types=m["features/feature_type"].asstr()[:]=="Gene Expression"
        panel=np.array([np.flatnonzero((keys==v)&gene_types).item() for v in genes.values()])
        bc=m["barcodes"].asstr()[:]
        assert len(set(bc)&keep)==len(keep)
        sel=np.isin(bc,list(keep))
        ptr=m["indptr"][:]; total=0; counts=np.zeros(len(genes),dtype=np.int64)
        for i in range(0,len(bc),128):
            j=min(len(bc),i+128);a,b=ptr[i],ptr[j]
            mat=sparse.csc_matrix((m["data"][a:b],m["indices"][a:b],ptr[i:j+1]-a),shape=(len(keys),j-i))[:,sel[i:j]]
            counts+=np.asarray(mat[panel].sum(axis=1,dtype=np.int64)).ravel()
            total+=int(mat[gene_types].sum(dtype=np.int64))
        assert total==s["rna_library"] and counts.tolist()==[s["rna_counts"][g] for g in genes]
    with h5py.File(d["common_matrix"]) as h:
        keys=h["var/_index"].asstr()[:]
        selected={}
        for pair in pairs:
            coord=f"{pair['chr']}:{pair['start']}-{pair['end']}"
            selected[pair["region"]]=np.flatnonzero(keys==coord).item()
        mask=np.isin(h["obs/_index"].asstr()[:],list(tagged))
        assert mask.sum()==len(tagged)
        group=h["X"];ptr=group["indptr"][:];totals=dict.fromkeys(selected,0);allcounts=0
        for i in range(0,len(mask),128):
            j=min(len(mask),i+128);a,b=ptr[i],ptr[j]
            cells=np.repeat(mask[i:j],np.diff(ptr[i:j+1]))
            ind=group["indices"][a:b];val=group["data"][a:b]
            allcounts+=int(val[cells].sum(dtype=np.int64))
            for accession,col in selected.items():
                totals[accession]+=int(val[cells&(ind==col)].sum(dtype=np.int64))
        assert totals=={accession:s["atac_counts"][accession] for accession in selected}
        assert allcounts==s["atac_library"]
    print("Independent raw 10x and common cCRE readback",s["donor"],s["gex_gsm"],counts.tolist(),totals,flush=True)


def main(root,result):
    z=json.loads((result/"paired_links.json").read_text())
    m=z["metadata"];rows=z["rows"];samples=z["samples"]
    assert len(rows)==m["region_count"] and len(rows)+len(z["excluded"])==m["candidate_regions"]
    assert sum(s["cells"] for s in samples)==m["cells"]==39493
    assert len(samples)==14 and set(PANEL)==set(m["genes"])
    assert set(s["condition"] for s in samples)=={"HC","SSc"}
    groups=np.array([s["condition"] for s in samples])
    permutation=np.tile(np.arange(len(groups)),(m["permutations"],1))
    rng=np.random.default_rng(m["random_seed"])
    for g in sorted(set(groups)):
        subset=np.flatnonzero(groups==g)
        permutation[:,subset]=subset[np.argsort(rng.random((len(permutation),len(subset))),axis=1)]
    for r in rows:
        raw=paired_links_query(result,{"gene":r["gene"],"region":r["region"]})["donor_values"]
        x=np.array([v["atac_log_cpm"] for v in raw]);y=np.array([v["rna_log_cpm"] for v in raw])
        ax=residual(x,groups);ay=residual(y,groups)
        rho=stats.pearsonr(ax,ay).statistic
        assert abs(rho-r["rho"])<1e-10 and abs(r["distance_tss"])<=m["window_bp"]
        expected=(1+np.count_nonzero(np.abs(np.sum(ax*ay[permutation],axis=1)/(np.linalg.norm(ax)*np.linalg.norm(ay)))>=abs(rho)-1e-12))/(m["permutations"]+1)
        assert abs(expected-r["p"])<1e-10
        loo=[]
        for i in range(len(groups)):
            take=np.arange(len(groups))!=i
            xx,yy=residual(x[take],groups[take]),residual(y[take],groups[take])
            if min(np.linalg.norm(xx),np.linalg.norm(yy))>1e-10:loo.append(stats.pearsonr(xx,yy).statistic)
        assert np.allclose([r["loo_min"],r["loo_max"]],[min(loo),max(loo)],atol=1e-10)
    from statsmodels.stats.multitest import multipletests
    expect=multipletests([row["p"] for row in rows],method="fdr_bh")[1]
    assert np.allclose(expect,[r["fdr"] for r in rows]) and sum(expect<.05)==m["significant"]
    for g in PANEL:
        page=paired_links_query(result,{"gene":g,"limit":1})
        cols,it=paired_links_export(result,{"gene":g})
        assert next(it)=={c:page["rows"][0][c] for c in cols}
    with (root/DONOR_RELEASE).open() as f:donors={r["donor"]:r for r in csv.DictReader(f,delimiter="\t")}
    proof={r["sample"]:r for r in json.loads((root/PAIRED/"summary.json").read_text())["libraries"]}
    for arm in sorted(set(groups)):
        s=next(s for s in samples if s["condition"]==arm)
        direct_source(root,s,donors[s["donor"]],[rows[0]],proof[s["gex_gsm"]])
    print("Verified all partial rank correlations, within-group permutations, BH and leave-one-donor-out ranges.",
          len(rows),"pairs;",m["significant"],"BH<0.05; smallest P, BH",min(r["p"] for r in rows),min(expect),flush=True)


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("project_root",type=Path)
    p.add_argument("result",type=Path)
    args=p.parse_args()
    main(args.project_root,args.result)
