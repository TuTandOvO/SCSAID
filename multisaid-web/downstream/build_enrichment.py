"""Materialize validated, local-only views of versioned analysis result tables."""
import argparse
import csv
import gzip
import hashlib
import json
import math
import os
import re
import sqlite3
from contextlib import contextmanager
from decimal import Decimal
from pathlib import Path
from tempfile import TemporaryDirectory


ASSEMBLY = {"hg38":"GRCh38","mm10":"GRCm38","mm39":"GRCm39"}
PATH_COLUMNS = "term description ontology effect fdr p unstratified_fdr unstratified_p gene_ratio foreground_hits foreground_size term_size universe_size genes".split()
MOTIF_COLUMNS = "motif tf effect fdr p pairs target_hits background_hits target_only background_only".split()
AME_COLUMNS = "motif tf effect adj_p p neg_log10_adj_p target_count background_count target_hits background_hits".split()


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024*1024), b""):
            h.update(block)
    return h.hexdigest()


def tsv(path):
    opener = gzip.open if path.suffix==".gz" else open
    with opener(path, "rt", encoding="utf-8", newline="") as f:
        yield from csv.DictReader(f, delimiter="\t")


class Archive:
    def __init__(self, root, addon=False):
        self.root = root.resolve()
        manifest = self.root/"SHA256SUMS"
        self.manifest_sha = digest(manifest)
        if not addon:
            if "SHA256SUMS "+self.manifest_sha not in (self.root/"VERIFIED.txt").read_text().splitlines():
                raise ValueError("Sealed archive receipt does not match its manifest")
        self.checks = {}
        for line in manifest.read_text().splitlines():
            sha, rel = line.split(maxsplit=1)
            self.checks[rel.lstrip('*').removeprefix("./")] = sha
        self.verified = set()

    def rel(self, archived):
        path = Path(archived)
        if path.is_absolute():
            # Resolve an archived absolute path only within the named release.
            return path.relative_to(Path("/gpfsdata/home/renyixiang/multiSAID")/"epigenomics_internal_20261203").as_posix()
        return path.as_posix()

    def file(self, rel):
        if rel not in self.checks or Path(rel).is_absolute() or ".." in Path(rel).parts:
            raise ValueError("Unlisted archive source: "+rel)
        path = self.root/rel
        if rel not in self.verified:
            if digest(path)!=self.checks[rel]:
                raise ValueError("Source checksum mismatch: "+rel)
            self.verified.add(rel)
        return path


@contextmanager
def database(destination):
    destination.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=destination.parent) as temp:
        p = Path(temp)/"build.sqlite"
        db = sqlite3.connect(p)
        try:
            db.execute("PRAGMA journal_mode=OFF")
            db.execute("PRAGMA synchronous=OFF")
            db.execute("CREATE TABLE catalog(id TEXT PRIMARY KEY,module TEXT NOT NULL,metadata TEXT NOT NULL)")
            yield db
            db.commit()
            if db.execute("PRAGMA quick_check").fetchone()[0] != "ok":
                raise ValueError("SQLite integrity check failed")
        finally:
            db.close()
        os.replace(p,destination)


def identifier(prefix, *parts):
    k=json.dumps(parts,separators=(",",":")).encode()
    return prefix+"-"+hashlib.sha256(k).hexdigest()[:24]


def save_metadata(db, m):
    db.execute("INSERT INTO catalog VALUES(?,?,?)",(m["id"],m["module"],json.dumps(m,allow_nan=False)))


def number(x):
    if x in ("","NA","NaN","nan",None): return None
    v=float(x)
    if not math.isfinite(v): raise ValueError("Nonfinite scientific result")
    return v


def probability(x):
    n=number(x)
    if n is not None and not 0 <= n <= 1: raise ValueError("Invalid probability")
    return n


def pathway_rows(path, collection):
    for r in tsv(path):
        n,k=int(r["n"]),int(r["k"])
        yield (r["term"],r["description_or_URL"],
               {"GOBP":"BP","GOCC":"CC","GOMF":"MF"}.get(r["term"].split("_",1)[0],collection),
               number(r["fold"]),probability(r["degree_BH"]),probability(r["degree_p"]),
               probability(r["BH"]),probability(r["p"]),k/n,k,n,int(r["K"]),int(r["N"]),r["genes"])


def motif_rows(path):
    for r in tsv(path):
        if r["status"]!="tested": continue
        yield (r["motif"],r["TF"],number(r["paired_OR_continuity"]),probability(r["BH"]),
               probability(r["p"]),int(r["pairs"]),int(r["target_hits"]),int(r["control_hits"]),
               int(r["target_only"]),int(r["control_only"]))


def ame_rows(path, raw):
    native = {r["motif_ID"]:r for r in tsv(raw) if r["rank"].isdigit()}
    for r in tsv(path):
        orig = native.pop(r["motif_id"])
        if (r["TF"] != orig["motif_alt_ID"] or Decimal(r["adjusted_P_value"]) != Decimal(orig["adj_p-value"])
                or Decimal(r["P_value"]) != Decimal(orig["p-value"])):
            raise ValueError("Normalized AME export disagrees with the sealed AME output")
        adjusted,p = Decimal(r["adjusted_P_value"]),Decimal(r["P_value"])
        if not (0<=adjusted<=1 and 0<=p<=1): raise ValueError("Invalid AME probability")
        # Preserve source precision, including values smaller than a binary64 can represent.
        score = float(-adjusted.log10()) if adjusted else None
        yield (r["motif_id"],r["TF"],number(r["enrichment_odds_ratio"]),str(adjusted),str(p),
               score,int(r["number_target_regions"]),int(r["number_background_regions"]),int(orig["TP"]),int(orig["FP"]))
    if native: raise ValueError("Incomplete normalized AME export")


def import_logos(db, path, expected):
    if digest(path)!=expected: raise ValueError("Motif reference hash mismatch")
    count=0
    with path.open() as f:
        lines=iter(f)
        for line in lines:
            if not line.startswith("MOTIF "): continue
            _, motif, *names = line.strip().split()
            header=next((s for s in lines if s.startswith("letter-probability matrix:")),None)
            if not header: raise ValueError("Missing probability matrix")
            width=int(re.search(r"\bw=\s*(\d+)",header)[1])
            matrix=[list(map(float,next(lines).split())) for _ in range(width)]
            if any(len(pos)!=4 or any(not 0<=x<=1 for x in pos) or abs(sum(pos)-1)>.002 for pos in matrix):
                raise ValueError("Malformed motif probability matrix")
            meta=dict(motif=motif,tf=" ".join(names),alphabet="ACGT",probabilities=matrix,
                      source=path.name,sha256=expected)
            db.execute("INSERT INTO logos VALUES(?,?)",(motif,json.dumps(meta)))
            count+=1
    return count


def schema(db):
    db.execute("CREATE TABLE logos(motif TEXT PRIMARY KEY, metadata TEXT NOT NULL)")
    db.execute("""CREATE TABLE pathway(id TEXT, term TEXT, description TEXT, ontology TEXT,
        effect REAL,fdr REAL,p REAL,unstratified_fdr REAL,unstratified_p REAL,gene_ratio REAL,
        foreground_hits INTEGER,foreground_size INTEGER,term_size INTEGER,universe_size INTEGER,genes TEXT)""")
    db.execute("""CREATE TABLE motif(id TEXT, motif TEXT,tf TEXT,effect REAL,fdr REAL,p,
        pairs INTEGER,target_hits INTEGER, background_hits INTEGER,target_only INTEGER,background_only INTEGER,
        adj_p TEXT,neg_log10_adj_p REAL,target_count INTEGER,background_count INTEGER)""")


def setup_meta(row, kind, columns, addon):
    module,key=row["module"],row["key"]
    prefix="react" if addon else "enr"
    ident=identifier(prefix,module,row["feature"],key,row["direction"],row["version"])
    study=re.search(r"GSE\d+",key)
    return dict(id=ident,module=module,kind=kind,key=key,study=study[0] if study else "",
                feature=row["feature"],direction=row["direction"],version=row["version"],
                status=row["status"],preferred=row["preferred"]=="1",scope=row["scope"],
                restriction=row["restriction"],available=False,reason=row["restriction"],rows=0,
                columns=columns,default_sort="fdr",sorts=[c for c in columns if c!="genes"],
                supports_fdr="fdr" in columns,has_logos=False,scientific_status="HOLD")


def add_tables(db, archive, rows, refs, addon=False):
    ora_summary={}
    native={}
    original_sha={}
    experiments={}
    if addon:
        provenance=json.loads(archive.file("provenance.json").read_text())
        module=provenance["module"]
        for r in tsv(archive.file(module+"_summary.tsv")):
            index=(r["module"],r["contrast"],r["map"],r["direction"],r["collection"])
            if index in ora_summary or r["module"]!=module or r["collection"]!="Reactome":
                raise ValueError("Unexpected or duplicate Reactome summary row")
            ora_summary[index]=r
    if not addon:
        for rec in tsv(archive.file("enrich/reference/sources.tsv")):
            if rec["path"].endswith("/tables/experiments.tsv"):
                catalog=refs/Path(rec["path"]).relative_to("/gpfsdata/home/renyixiang/multiSAID")
                if digest(catalog)!=rec["sha256"]:raise ValueError("Legacy experiment catalog mismatch")
                experiments={r["experiment_id"]:r for r in tsv(catalog)}
            if rec["path"].endswith("/native/ame/ame.tsv"):
                original_sha[Path(rec["path"]).parts[-4]]=rec["sha256"]
        for mod in ("ATAC","Histone"):
            for r in tsv(archive.file("enrich/"+mod+"/ORA_summary.tsv")):
                ora_summary[(mod,r["contrast"],r["map"],r["direction"],r["collection"])]=r
        for r in tsv(archive.file("enrich/ATAC/motif_summary.tsv")):
            native[r["contrast"],r["direction"]]=r
    for row in rows:
        feat,key = row["feature"],row["key"]
        is_ora=feat in {coll+"_"+mapping for coll in ("GO","KEGG","Reactome") for mapping in ("nearest50k","promoter")}
        if not is_ora and feat not in ("motif_native","motif_motif","motif_original"): continue
        legacy=feat=="motif_original"
        cols=PATH_COLUMNS if is_ora else AME_COLUMNS if legacy else MOTIF_COLUMNS
        m=setup_meta(row,"pathway" if is_ora else "motif",cols,addon)
        m["archive_sha256"]=archive.manifest_sha
        if is_ora:
            collection,mapping=feat.split("_",1)
            m.update(collection=collection, mapping=mapping,categories=["BP","MF","CC"] if collection=="GO" else [collection],
                     method="Region-to-gene over-representation; one-sided enrichment stratified by each gene's number of tested regions, BH per contrast, direction, collection and mapping.",
                     background="Unique genes linked to tested regions by the selected rule and represented in this organism's collection. Target genes are linked to regions with differential BH FDR < 0.05 in the selected direction.",
                     effect_label="Fold enrichment")
            index=(m["module"],key,mapping,row["direction"],collection)
            info=ora_summary.pop(index) if addon else ora_summary.get(index,{})
            if info: m.update(target_count=int(info["foreground"]),background_count=int(info["universe"]),reference=info["build"],assembly=ASSEMBLY[info["build"]],reason=info["state"])
            if addon:
                tested=info["state"]=="tested" and int(info["tests"])>0
                if tested!=(row["status"]!="not_testable"):
                    raise ValueError("Reactome index disagrees with testability in its summary")
                m.update(reference_url=provenance["url"],reference_sha256=provenance["original_sha256"],
                         reference_version=provenance["release"],analysis_state=info["state"])
        elif legacy:
            m.update(method="Original AME Fisher exact enrichment; adjusted P is the archived AME multiplicity correction.",effect_label="Archived odds ratio",default_sort="neg_log10_adj_p",
                     background="Same-length chromosome-matched shuffled regions excluding assembly blacklist; GC matching unconfirmed.")
        else:
            info=native.get((key,row["direction"]),{})
            m.update(reference=info.get("build",""),assembly=ASSEMBLY.get(info.get("build",""),""),
                     method="JASPAR 2026 motif scan; paired target vs matched background, BH across tested motifs.",
                     background=("Local same-chromosome length/GC-matched genomic windows." if feat=="motif_native"
                                else "Matched tested regulatory regions with sequence, length, GC and baseline-signal controls; see source pairs table."),
                     effect_label="Paired continuity-corrected odds ratio",study=info.get("study") or m["study"])
            if info:
                m.update(target_count=int(info.get("used_pairs") or 0),background_count=int(info.get("used_pairs") or 0),
                         target_gc=number(info.get("target_gc")),background_gc=number(info.get("control_gc")))
        if legacy: m["sorts"]=["motif","tf","neg_log10_adj_p","target_hits","background_hits"]
        if legacy: rel="cjh/CHIP_CUT/analysis_ready/motifs/"+key+"/known_motifs.tsv.gz"
        else: rel=archive.rel(row["path"])
        m["source"]=rel
        # Original-only results for the five corrected experiments are deliberately excluded.
        if row["status"] in ("not_applicable","not_testable","insufficient","historical_only") or (
                legacy and not m["preferred"]):
            if legacy and row["status"]=="original_only":
                m["reason"]="Superseded peak set; original motif statistics do not describe the corrected peaks."
            if addon: m["sha256"]=archive.checks[rel]
            save_metadata(db,m)
            continue
        if legacy:
            if "/" in key or key in (".",".."): raise ValueError("Invalid experiment identity")
            path=refs/rel
            meta=json.loads((path.parent/"metadata.json").read_text())
            if meta["experiment_id"]!=key: raise ValueError("Experiment mismatch")
            m.update(target_count=int(meta["target_regions"]),background_count=int(meta["background_regions"]),
                     target_window_bp=int(meta["window_bp"]),sha256=digest(path))
            raw=path.parent/"native"/"ame"/"ame.tsv"
            if digest(raw)!=original_sha[key]: raise ValueError("Original AME checksum mismatch: "+key)
            m.update(ame_sha256=original_sha[key], ame_source=str(raw.relative_to(refs)),
                     reference=experiments[key]["reference_id"], assembly=experiments[key]["assembly"],
                     study=experiments[key]["gse"], dataset_id=key)
            values=ame_rows(path,raw)
        else:
            path=archive.file(rel)
            m["sha256"]=archive.checks[rel]
            values=pathway_rows(path,collection) if is_ora else motif_rows(path)
        table="pathway" if is_ora else "motif"
        fields=["id",*cols]
        cursor=db.executemany("INSERT INTO "+table+" ("+",".join(fields)+") VALUES ("+
                              ",".join("?" for _ in fields)+")",((m["id"],*rec) for rec in values))
        m.update(rows=cursor.rowcount,available=cursor.rowcount>0,
                 reason="" if cursor.rowcount else "No tested rows in the frozen table.",has_logos=not is_ora)
        if is_ora and info and int(info["tests"])!=m["rows"]: raise ValueError("ORA denominator mismatch: "+rel)
        if legacy and int(meta["known_motifs_reported"])!=m["rows"]: raise ValueError("AME row count mismatch")
        if is_ora and not info and m["rows"]:
            n,N=db.execute("SELECT foreground_size,universe_size FROM pathway WHERE id=? LIMIT 1",(m["id"],)).fetchone()
            m.update(target_count=n,background_count=N)
        save_metadata(db,m)
    if addon and ora_summary: raise ValueError("Reactome index omits outcomes in its summary")


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive",type=Path)
    parser.add_argument("references",type=Path)
    parser.add_argument("destination",type=Path)
    parser.add_argument("--addon",type=Path,action="append",help="Independently frozen Reactome index and SHA256SUMS")
    args=parser.parse_args()
    release=Archive(args.archive)
    if args.addon:
        with database(args.destination/"reactome.sqlite") as db:
            schema(db)
            for root in args.addon:
                addition=Archive(root,addon=True)
                provenance=json.loads(addition.file("provenance.json").read_text())
                if provenance["source_index_sha256"]!=digest(release.file("preferred_index.tsv")):
                    raise ValueError("Reactome addon was derived from a different release")
                for r in tsv(addition.file("sources.tsv")):
                    if r["sha256"]!=release.checks.get(r["source"]):
                        raise ValueError("Reactome universe differs from the sealed release")
                add_tables(db,addition,tsv(addition.file("index.tsv")),args.references,addon=True)
            db.execute("CREATE INDEX pathway_order ON pathway(id,fdr)")
        return
    refs=list(tsv(release.file("enrich/reference/sources.tsv")))
    pwm=next(r for r in refs if r["path"].endswith("JASPAR2026_CORE_vertebrates_non-redundant.meme"))
    rel=Path(pwm["path"]).relative_to("/gpfsdata/home/renyixiang/multiSAID")
    with database(args.destination/"enrichment.sqlite") as db:
        schema(db)
        import_logos(db,args.references/rel,pwm["sha256"])
        add_tables(db,release,tsv(release.file("preferred_index.tsv")),args.references)
        db.execute("CREATE INDEX motif_order ON motif(id,fdr)")
        db.execute("CREATE INDEX ame_order ON motif(id,neg_log10_adj_p)")
        db.execute("CREATE INDEX pathway_order ON pathway(id,fdr)")
    print("Validated and indexed",args.destination/"enrichment.sqlite")


if __name__=="__main__":
    main()

