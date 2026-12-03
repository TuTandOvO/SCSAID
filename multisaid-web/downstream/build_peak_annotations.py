"""Index native ATAC peaks against assembly-matched GENCODE GTFs."""
import argparse
import bisect
import collections
import gzip
import re
from pathlib import Path

from build_enrichment import ASSEMBLY, Archive, database, digest, identifier, save_metadata, tsv

REFS = {
    "hg38": ("cjh/CHIP_CUT/analysis_ready/reference/hg38/gencode.v50.annotation.gtf.gz",
             "83fba3e9b03f0b8c958f3595c6c350adc55f468abf8b0e47b6d5284cfe13a453"),
    "mm10": ("cjh/CHIP_CUT/analysis_ready/reference/mm10/gencode.vM25.annotation.gtf.gz",
             "e6c9704cb5832b8a1c71431ecac9ea30057377c72cdc9a12dc5d0405ab066d5a"),
    "mm39": ("cjh/ATAC/20261108_143339_ATAC_GSE287431_mm39QC_fd1a8e/gencode.vM36.annotation.gtf.gz",
             "9bf166bf85bec4324159e959f143c744354a1559e2a9532a64aabfda20872d1e"),
}
FEATURES=["Promoter","UTR","Exon","Intron","Distal intergenic","No reference model"]
DISTANCES=["< -100 kb","-100 to -10 kb","-10 to -1 kb","-1 to <0 kb","0 to 1 kb",">1 to 10 kb",">10 to 100 kb",">100 kb","No reference model"]
COLUMNS="peak_index peak_id chr start end feature gene gene_id distance_tss nearest_ties assembly".split()
ATTR=re.compile(r'(?:^|; )(?P<key>gene_id|gene_name) "(?P<value>[^"]+)"')


def union(intervals):
    merged=[]
    for lo,hi in sorted(intervals):
        if merged and lo<=merged[-1][1]:
            merged[-1]=(merged[-1][0],max(hi,merged[-1][1]))
        else: merged.append((lo,hi))
    return ([a for a,b in merged],[b for a,b in merged])


def reference(gtf):
    features=collections.defaultdict(lambda:collections.defaultdict(list))
    genes=collections.defaultdict(list)
    with gzip.open(gtf,"rt") as f:
        for line in f:
            if line.startswith("#"):continue
            chrom,source,kind,start,end,score,strand,phase,attrs=line.rstrip().split("\t")
            if kind not in ("gene","exon","UTR","five_prime_utr","three_prime_utr"):continue
            lo,hi=int(start)-1,int(end)
            if kind=="gene":
                attr=dict(ATTR.findall(attrs))
                if strand not in ("+","-"):continue
                pos=lo if strand=="+" else hi-1
                genes[chrom].append((pos,attr["gene_id"],attr.get("gene_name",""),strand))
                left,right=(2000,500) if strand=="+" else (500,2000)
                features[chrom]["Promoter"].append((max(0,pos-left),pos+right+1))
                features[chrom]["Intron"].append((lo,hi))
            elif kind=="exon":features[chrom]["Exon"].append((lo,hi))
            else:features[chrom]["UTR"].append((lo,hi))
    out={}
    for chrom,entries in genes.items():
        entries.sort()
        out[chrom]=([x[0] for x in entries],entries,
                    [(key,*union(features[chrom].pop(key,[]))) for key in FEATURES[:4]])
    return out


def classify(refs,chrom,lo,hi):
    if chrom not in refs:return FEATURES[-1],None,None,None,0
    coords,genes,spans=refs[chrom]
    mid=(lo+hi-1)//2
    j=bisect.bisect_left(coords,mid)
    best=min(abs(coords[k]-mid) for k in (j-1,j) if 0<=k<len(coords))
    lo_index=bisect.bisect_left(coords,mid-best)
    hi_index=bisect.bisect_right(coords,mid+best)
    # No TSS lies closer than this distance. Choose one deterministic representative
    # for the signed distance; expose tie count to avoid claiming a unique mapping.
    pos,ident,name,strand=genes[lo_index]
    feat="Distal intergenic"
    for label,starts,ends in spans:
        k=bisect.bisect_left(starts,hi)-1
        if k>=0 and ends[k]>lo:
            feat=label
            break
    return feat,name,ident,(mid-pos)*(1 if strand=="+" else -1),hi_index-lo_index


def distance_bin(distance):
    if distance is None:return DISTANCES[-1]
    if distance<0:
        index=bisect.bisect_right([-100000,-10000,-1000],distance)
    else:
        index=4+bisect.bisect_left([1000,10000,100000],distance)
    return DISTANCES[index]


def sample(db, archive, gene_model, source, source_hash, info):
    key,build,version=info["id"],info["build"],info["version"]
    ident=identifier("ann","ATAC",key,version,build)
    rel=archive.rel(info["directory"])+"/peaks.tsv.gz"
    path=archive.file(rel)
    features=collections.Counter()
    distances=collections.Counter()
    assembly=ASSEMBLY[build]
    def data():
        for row in tsv(path):
            chrom=row["chrom"]
            lo,hi=int(row["start"]),int(row["end"])
            if lo<0 or hi<=lo:raise ValueError("Invalid peak coordinate")
            feat,name,gene_id,dist,ties=classify(gene_model,chrom,lo,hi)
            features[feat]+=1
            distances[distance_bin(dist)]+=1
            yield (ident,int(row["peak_row"]),f"{chrom}:{lo}-{hi}",chrom,lo,hi,feat,name,
                   gene_id,dist,ties,assembly)
    n=db.executemany("INSERT INTO annotation VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",data()).rowcount
    if n!=int(info["peaks"]) or sum(distances.values())!=n:raise ValueError("Annotation count mismatch")
    species="human" if build=="hg38" else "mouse"
    scope="internal" if info["scope"]=="V8" else "extra_candidate"
    summary=dict(features=[dict(name=f,count=features[f]) for f in FEATURES],
                 distance=[dict(name=f,count=distances[f]) for f in DISTANCES])
    meta=dict(id=ident,module="ATAC",kind="annotation",key=key,study=info["study"],feature="peak_annotation",
              direction="",version=version,scope=scope,preferred=scope=="internal",status="verified_technical",
              scientific_status="HOLD",source=rel,sha256=archive.checks[rel],reference_source=source,
              reference_sha256=source_hash,archive_sha256=archive.manifest_sha,columns=COLUMNS,sorts=COLUMNS,
              default_sort="peak_index",rows=n,available=True,reason="",assembly=assembly,reference=build,
              dataset_id=f"{species}:{info['study']}:{info['sample']}" if scope=="internal" else None,
              method="0-based half-open native peak intervals. Overlap priority: strand-aware promoter (−2000 to +500 bp inclusive), UTR, exon, remaining gene body (intron), then distal intergenic. Nearest gene-level TSS by peak midpoint; signed distance follows gene strand.",
              restriction="Nearest-gene proximity is a positional annotation. Equidistant TSSs are counted; the leftmost TSS then gene ID deterministically breaks ties. Recalled peaks and extra libraries carry their separate scope.",
              supports_fdr=False,has_logos=False,categories=FEATURES,summary=summary)
    save_metadata(db,meta)
    print(key,build,scope,n,flush=True)


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("archive",type=Path)
    ap.add_argument("references",type=Path,help="Project root or mirror containing relative GTF paths")
    ap.add_argument("destination",type=Path)
    args=ap.parse_args()
    archive=Archive(args.archive)
    index=list(tsv(archive.file("atac/index.tsv")))
    selected=[r for r in index if r["preferred"]=="1"]
    with database(args.destination/"annotation.sqlite") as db:
        db.execute("""CREATE TABLE annotation(id TEXT,peak_index INTEGER,peak_id TEXT,chr TEXT,start INTEGER,
            end INTEGER,feature TEXT,gene TEXT,gene_id TEXT,distance_tss INTEGER,nearest_ties INTEGER,assembly TEXT)""")
        for build,(rel,sha) in REFS.items():
            p=args.references/rel
            if digest(p)!=sha:raise ValueError("GENCODE checksum mismatch: "+rel)
            ref=reference(p)
            for r in selected:
                if r["build"]==build: sample(db,archive,ref,rel,sha,r)
            del ref
        if db.execute("SELECT count(*) FROM catalog").fetchone()[0] != len(selected):
            raise ValueError("Unresolved assembly in native peak manifest")
        db.execute("CREATE UNIQUE INDEX annotation_native ON annotation(id,peak_index)")
        db.execute("CREATE INDEX annotation_class ON annotation(id,feature)")
    print("Validated and indexed",args.destination/"annotation.sqlite")


if __name__=="__main__":main()

