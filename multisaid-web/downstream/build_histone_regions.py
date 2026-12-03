"""Precompute strand-aware TES, gene body, and genomic windows from preferred BigWigs."""
import argparse
import csv
import hashlib
import json
import os
import platform
import sqlite3
from pathlib import Path

import numpy as np
import pyBigWig

# Selected skin panel from the project's ATAC/ChIP demo. Keep species-native symbols.
PANEL = "KRT14 KRT5 KRT16 KRT17 FLG IVL S100A8 STAT3 TP63 COL1A1 MKI67".split()


def digest(path):
    sha = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(2**22), b""):
            sha.update(block)
    return sha.hexdigest()


def read(path):
    with path.open() as f:
        return list(csv.DictReader(f, delimiter="\t"))


def genes_for(path):
    found = {}
    for r in read(path):
        sym = r["symbol"]
        target = "TP63" if sym == "Trp63" else sym.upper()
        if target not in PANEL or "_" in r["chrom"] or r["biotype"] != "protein_coding":
            continue
        if target in found:
            raise ValueError("Ambiguous panel symbol " + sym)
        lo, hi = int(r["start"]), int(r["end"])
        tss = lo if r["strand"] == "+" else hi - 1
        window = (tss // 100) * 100
        found[target] = dict(id=r["gene_id"], symbol=sym, chrom=r["chrom"], start=lo+1, end=hi,
                             strand=r["strand"], window_start=window-5000+1, window_end=window+5000)
    if set(found) != set(PANEL):
        raise ValueError("Incomplete panel: " + str(sorted(set(PANEL)-set(found))))
    return [found[s] for s in PANEL]


def bounds(g, mode):
    lo, hi = g["start"]-1, g["end"]
    reverse = g["strand"] == "-"
    if mode == "tes":
        anchor = lo if reverse else hi
        edges = np.arange(anchor-3000, anchor+3001, 100)
    elif mode == "body":
        edges = lo + np.arange(51, dtype=int)*(hi-lo)//50
    elif mode == "region":
        edges = np.arange(g["window_start"]-1, g["window_end"]+1, 100)
    else:
        raise ValueError(mode)
    return edges, reverse and mode != "region"


def pack(values, widths, reverse, corrected):
    chunks = np.split(values, np.cumsum(widths)[:-1])
    covered = [int(np.count_nonzero(np.isfinite(part))) for part in chunks]
    means = [float(np.nansum(part, dtype="float64")/(len(part) if corrected else n))
             if corrected or n else None for part, n in zip(chunks, covered)]
    if reverse:
        means.reverse()
        covered.reverse()
    return means, covered


def check_bin(bw, chrom, lo, hi, mean, covered, corrected):
    intervals = bw.intervals(chrom, lo, hi) or []
    total, n = 0.0, 0
    for start, end, signal in intervals:
        if not np.isfinite(signal):
            continue
        width = max(0, min(end, hi)-max(start,lo))
        total += width*signal
        n += width
    denominator = hi-lo if corrected else n
    expected = total/denominator if denominator else None
    if n != covered or (expected is None) != (mean is None):
        raise ValueError("Independent interval coverage/readback differs")
    if expected is not None and not np.isclose(expected, mean, atol=1e-9, rtol=1e-8):
        raise ValueError("Independent interval signal readback differs")


def build(root, output):
    if output.exists() or output.with_suffix(".building").exists():
        raise FileExistsError("Use a new destination or attempt directory")
    manifest = dict(line.rstrip().split(None, 1)[::-1] for line in (root/"SHA256SUMS").read_text().splitlines())
    def checked(name):
        path = root/name
        if digest(path) != manifest[name]:
            raise ValueError("Input manifest differs " + name)
        return path

    catalog = [r for r in read(checked("review/tss_index.tsv")) if r["module"]=="Histone" and
               r["branch"] in ("original_track","preferred_corrected")]
    quality = {r["gsm"]:r for r in read(checked("histdiff/metadata/quality.tsv"))}
    refs = {k:genes_for(checked("atac/meta/"+k+".tsv")) for k in ("hg38","mm10")}
    if len(catalog) != len(quality) or len(catalog) != 349:
        raise ValueError("Expected all 349 preferred libraries")
    temp = output.with_suffix(".building")
    db = sqlite3.connect(temp)
    db.executescript("""
    CREATE TABLE library(id TEXT PRIMARY KEY,meta TEXT NOT NULL);
    CREATE TABLE genes(build TEXT PRIMARY KEY,genes TEXT NOT NULL);
    CREATE TABLE track(library TEXT,gene TEXT,mode TEXT,signal TEXT NOT NULL,covered TEXT NOT NULL,
                       PRIMARY KEY(library,gene,mode)) WITHOUT ROWID;
    """)
    print(json.dumps(dict(python=platform.python_version(),numpy=np.__version__,pyBigWig=pyBigWig.__version__)),flush=True)
    with db:
        for build, genes in refs.items():
            db.execute("INSERT INTO genes VALUES(?,?)",(build,json.dumps(genes)))
        for row in sorted(catalog, key=lambda x:x["library"]):
            key = row["library"].removesuffix("_dedup")
            q, build = quality[key], row["build"]
            source = Path(row["source"])
            corrected = row["branch"] == "preferred_corrected"
            initial = source.stat()
            sha = digest(source)
            if corrected and sha != manifest[source.relative_to(root).as_posix()]:
                raise ValueError("Corrected track digest differs " + key)
            meta = dict(library=key, study=q["gse"], build=build, target=q["target"], assay=q["assay"],
                        branch=row["branch"], source_sha256=sha,
                        source=source.relative_to(root.parent).as_posix(),
                        gene_reference_sha256=manifest["atac/meta/"+build+".tsv"])
            if q["gse"] != row["study"] or q["genome"]!={"hg38":"GRCh38","mm10":"GRCm38"}[build]:
                raise ValueError("Assembly/study mismatch " + key)
            db.execute("INSERT INTO library VALUES(?,?)", (key,json.dumps(meta)))
            with pyBigWig.open(str(source)) as bw:
                for gene in refs[build]:
                    chrom = gene["chrom"]
                    for mode in ("tes", "body", "region"):
                        edges, reverse = bounds(gene,mode)
                        lo, hi = int(edges[0]), int(edges[-1])
                        if chrom not in bw.chroms() or lo < 0 or hi > bw.chroms(chrom):
                            raise ValueError(f"Gene exceeds recorded chromosome: {key} {chrom}:{lo}-{hi}")
                        values = np.asarray(bw.values(chrom,lo,hi,numpy=True))
                        if len(values)!=hi-lo or np.isinf(values).any():
                            raise ValueError("Invalid BigWig interval")
                        means, coverage = pack(values,np.diff(edges),reverse,corrected)
                        # Independent checks at the first & middle genomic bins for every series.
                        for j in (0, len(means)//2):
                            i = -j-1 if reverse else j
                            check_bin(bw,chrom,int(edges[j]),int(edges[j+1]),means[i],coverage[i],corrected)
                        db.execute("INSERT INTO track VALUES(?,?,?,?,?)",
                                   (key,gene["id"],mode,json.dumps(means,allow_nan=False),json.dumps(coverage)))
            final = source.stat()
            if (initial.st_size,initial.st_mtime_ns)!=(final.st_size,final.st_mtime_ns):
                raise ValueError("BigWig changed during extraction: " + str(source))
            print(json.dumps(dict(**meta,source_bytes=final.st_size,genes=len(refs[build]))),flush=True)
    if db.execute("PRAGMA integrity_check").fetchone()!=("ok",):
        raise ValueError("SQLite integrity check failed")
    db.close()
    os.replace(temp,output)


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("archive",type=Path)
    p.add_argument("output",type=Path)
    args=p.parse_args()
    build(args.archive.resolve(), args.output.resolve())
