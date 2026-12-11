"""Bounded, assembly-matched genomic overlap of validated Histone peak calls."""
import gzip
import json
import sqlite3
import zlib
from collections import defaultdict
from contextlib import closing
from functools import lru_cache
from pathlib import Path

import numpy as np

PAPER = Path(__file__).resolve().parents[1] / "assets" / "paper-review-20261202"
COLUMNS = ["chrom", "start", "end", "bp", "membership", "experiment_ids"]


def membership(intervals):
    """Return maximal 0-based half-open spans of constant set membership on one contig."""
    if not any(len(a) for a in intervals):
        return np.empty((0, 3), dtype=np.int64)
    events = np.unique(np.concatenate([a.ravel() for a in intervals if len(a)]))
    mask = np.zeros(len(events)-1, dtype=np.uint8)
    for idx, spans in enumerate(intervals):
        if len(spans):
            starts = np.searchsorted(np.sort(spans[:,0]), events[:-1], side="right")
            ends = np.searchsorted(np.sort(spans[:,1]), events[:-1], side="right")
            mask |= ((starts>ends).astype(np.uint8) << idx)
    cuts = np.r_[0, np.nonzero(mask[1:] != mask[:-1])[0]+1]
    stop = np.r_[cuts[1:], len(mask)]
    covered = mask[cuts]!=0
    return np.column_stack((events[cuts[covered]], events[stop[covered]], mask[cuts[covered]]))


class Overlap:
    def __init__(self, release):
        self.release = Path(release)
        self.index = self.release / "index-v1"
        self.records = {}
        if not (self.index/"manifest.json").is_file():
            return
        from chromatin.annotation_api import CATALOG_SHA, EVIDENCE, registry

        native = registry(self.release)
        manifest = json.loads((self.index/"manifest.json").read_text())
        if manifest["version"]!=1 or manifest["sourceCatalogSHA"]!=CATALOG_SHA or manifest["experiments"].keys()!=native.keys():
            raise ValueError("Incomplete native peak index")
        corrected = json.loads((PAPER/"manifest.json").read_text())["assets"]
        reviewed = {k.split(".")[0]:v for k,v in corrected.items() if k.endswith(".narrowPeak.gz")}
        for file in sorted(EVIDENCE.glob("GSE*.json")):
            for key, meta in json.loads(file.read_text())["experiments"].items():
                rec = native[key]
                item = manifest["experiments"][key]
                if (any(item[k]!=v for k,v in rec.items()) or rec["sha256"]!=meta["annotation"]["sha256"]
                        or item["rows"]!=meta["annotation"]["peakCount"] or item["assembly"]!=meta["assembly"]):
                    raise ValueError("Native peak index and published sample disagree")
                libraries = [v["gsm"] for v in meta["libraries"]]
                is_reviewed = len(libraries)==1 and libraries[0] in reviewed
                sha = reviewed[libraries[0]] if is_reviewed else rec["sha256"]
                self.records[key] = dict(id=key, module="Histone", study=meta["study"], target=meta["target"],
                    assembly=meta["assembly"], libraries=libraries, conditions=sorted({v["condition"] for v in meta["libraries"] if v["condition"]}),
                    source=libraries[0]+".narrowPeak.gz" if is_reviewed else rec["path"],
                    version="reviewed narrowPeak 20261202" if is_reviewed else "native ChIP/CUT 20260919",
                    sha256=sha, status="HOLD", reviewed=is_reviewed, index_sha=item["indexSHA"], native_rows=item["rows"])
        if self.records.keys() != native.keys():
            raise ValueError("Missing native experiment")

    def catalog(self):
        return [{k:v for k,v in e.items() if k not in {"index_sha","native_rows"}} for e in self.records.values()]

    @lru_cache(maxsize=8)
    def _peaks(self, key):
        from chromatin.annotation_api import digest

        rec = self.records[key]
        grouped = defaultdict(list)
        if rec["reviewed"]:
            path = PAPER / rec["source"]
            if digest(path)!=rec["sha256"]:
                raise ValueError("Reviewed peak file failed validation")
            with gzip.open(path, "rt", encoding="utf-8") as f:
                for line in f:
                    chrom, lo, hi, _ = line.split("\t", 3)
                    grouped[chrom].append((int(lo), int(hi)))
        else:
            path = self.index / (key + ".sqlite3")
            if digest(path)!=rec["index_sha"]:
                raise ValueError("Native peak index failed validation")
            with closing(sqlite3.connect(path.as_uri()+"?mode=ro&immutable=1", uri=True)) as db:
                for chrom, payload in db.execute("SELECT chrom,payload FROM block"):
                    for line in zlib.decompress(payload).splitlines():
                        lo, hi, _ = line.split(b"\t", 2)
                        grouped[chrom].append((int(lo), int(hi)))
            if sum(map(len,grouped.values())) != rec["native_rows"]:
                raise ValueError("Native peak count mismatch")
        result = {c:np.asarray(rows,dtype=np.int64) for c,rows in grouped.items()}
        if any(np.any((a[:,0]<0)|(a[:,1]<=a[:,0])) for a in result.values()):
            raise ValueError("Invalid genomic interval")
        return result

    @lru_cache(maxsize=2)
    def _compare(self, ids):
        peaks = [self._peaks(key) for key in ids]
        chromosomes = sorted(set.union(*(set(peak) for peak in peaks)))
        unique_records = [0]*len(ids)
        nrecords = [sum(map(len,peak.values())) for peak in peaks]
        membership_bp = defaultdict(int)
        membership_regions = defaultdict(int)
        result = {}
        empty = np.empty((0,2),dtype=np.int64)
        for chrom in chromosomes:
            intervals = [a.get(chrom,empty) for a in peaks]
            seg = membership(intervals)
            result[chrom] = seg
            masks = seg[:,2]
            lengths = seg[:,1]-seg[:,0]
            for m in np.unique(masks):
                same = masks==m
                membership_bp[int(m)] += int(lengths[same].sum())
                membership_regions[int(m)] += int(same.sum())
            for i,records in enumerate(intervals):
                # A native peak is unique if it shares zero bases with the union of every other set.
                other = seg[(masks & ~(1<<i))!=0]
                crossed = np.searchsorted(other[:,0],records[:,1],side="left")-np.searchsorted(other[:,1],records[:,0],side="right")
                unique_records[i] += int((crossed==0).sum())
        sets = [dict(id=key,index=i+1,peaks=nrecords[i],unique_peaks=unique_records[i],shared_peaks=nrecords[i]-unique_records[i],
                     covered_bp=sum(n for mask,n in membership_bp.items() if mask&(1<<i))) for i,key in enumerate(ids)]
        matrix = []
        for i in range(len(ids)):
            row = []
            for j in range(len(ids)):
                union = sum(n for m,n in membership_bp.items() if m&(1<<i) or m&(1<<j))
                shared = sum(n for m,n in membership_bp.items() if m&(1<<i) and m&(1<<j))
                row.append(shared/union if union else None)
            matrix.append(row)
        counts = [dict(mask=m,sets=[i+1 for i in range(len(ids)) if m&(1<<i)],
                       bp=membership_bp[m],regions=membership_regions[m]) for m in range(1,2**len(ids))]
        return sets, matrix, counts, result

    def _selection(self, module, p):
        ids = tuple(p.get("sets","").split(","))
        if module!="Histone" or not 2<=len(ids)<=4 or len(set(ids))!=len(ids):
            raise ValueError("Select two to four distinct Histone experiment peak sets")
        if any(key not in self.records for key in ids):
            raise KeyError("Unknown peak set")
        if len({self.records[key]["assembly"] for key in ids})!=1:
            raise ValueError("Peak sets must use the same assembly")
        mask = int(p.get("mask","0"))
        if not 0<=mask<2**len(ids):
            raise ValueError("Invalid exact intersection")
        return ids, mask

    @staticmethod
    def _rows(ids, blocks, mask, offset=0, limit=None):
        shown=0
        for chrom, block in blocks.items():
            spans = block[block[:,2]==mask] if mask else block
            if offset>=len(spans):
                offset-=len(spans)
                continue
            stop=len(spans) if limit is None else offset+limit-shown
            for lo,hi,m in spans[offset:stop]:
                selected = [i for i in range(len(ids)) if int(m)&(1<<i)]
                yield dict(chrom=chrom,start=int(lo),end=int(hi),bp=int(hi-lo),membership=" & ".join(str(i+1) for i in selected),
                           experiment_ids=",".join(ids[i] for i in selected))
                shown+=1
            if limit is not None and shown>=limit:
                return
            offset=0

    def query(self, module, p):
        ids, mask = self._selection(module,p)
        limit,offset = int(p.get("limit","40")),int(p.get("offset","0"))
        if not 1<=limit<=100 or offset<0:
            raise ValueError("Invalid overlap page")
        sets, jaccard, counts, blocks = self._compare(ids)
        total = sum(x["regions"] for x in counts if not mask or x["mask"]==mask)
        return dict(assembly=self.records[ids[0]]["assembly"],sets=sets,jaccard=jaccard,intersections=counts,
                    total=total,offset=offset,limit=limit,rows=list(self._rows(ids,blocks,mask,offset,limit)),
                    method="Genome-wide comparison of 0-based, half-open called peaks. An original peak is shared if it overlaps another set by at least one base. Intersections report maximal contiguous spans with identical membership. Jaccard uses shared bases divided by union bases.")

    def export(self, module, p):
        ids, mask = self._selection(module,p)
        _,_,_,blocks = self._compare(ids)
        return COLUMNS, self._rows(ids,blocks,mask)
