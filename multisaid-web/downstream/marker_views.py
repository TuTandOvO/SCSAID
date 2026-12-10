"""ATAC cluster detection and UMAP views with explicit native feature/cell joins."""
from contextlib import closing
from functools import lru_cache
from pathlib import Path

import h5py
import numpy as np

from atac.sample_evidence import digest, native_axis, pinned_records, shape
from .build_enrichment import identifier
from .cells import records, optional_number
from .enrichment import connect


class MarkerViews:
    def __init__(self, cells, cache, release):
        self.cells = cells
        self.cache = Path(cache)
        self.release = Path(release)

    @lru_cache(maxsize=1)
    def _native_records(self):
        return pinned_records(self.release, rehash=False)

    @lru_cache(maxsize=66)
    def _native_path(self, key):
        record, path = self._native_records()[key]
        if digest(path) != record["source_sha256"]:
            raise ValueError("Native cell count matrix failed its source checksum")
        return path,record["source_sha256"]

    @lru_cache(maxsize=4)
    def _column(self, key, chrom, lo, hi):
        path,sha = self._native_path(key)
        peak_id=f"{chrom}:{lo}-{hi}"
        with h5py.File(path,"r") as handle:
            cells,npeaks = shape(handle)
            names = native_axis(handle,"var")[:]
            matches = np.flatnonzero(names==peak_id)
            if len(matches)!=1 or len(names)!=npeaks:
                raise ValueError("Peak is missing or ambiguous on the native count axis")
            matrix=handle["X"]
            indptr=matrix["indptr"][:]
            if len(indptr)!=cells+1 or indptr[-1]!=len(matrix["indices"]):
                raise ValueError("Invalid native CSR cell pointer axis")
            values=np.zeros(cells,dtype=np.int64)
            for offset in range(0,int(indptr[-1]),1<<20):
                stop=min(offset+(1<<20),int(indptr[-1]))
                local=np.flatnonzero(matrix["indices"][offset:stop]==matches[0])
                if len(local):
                    count=matrix["data"][offset:stop][local]
                    if np.any(count<0):
                        raise ValueError("Negative native peak counts")
                    row=np.searchsorted(indptr,local+offset,side="right")-1
                    np.add.at(values,row,count)
            ids=native_axis(handle,"obs")[:]
            if len(ids)!=cells or len(set(ids))!=cells:
                raise ValueError("Invalid or non-unique native cell IDs")
            return dict(zip(ids,map(int,values))),sha

    def _annotations(self, row, peaks):
        if not peaks or not (self.cache/"annotation.sqlite").is_file():
            return
        ident=identifier("ann","ATAC",row["id"],row["version"],row["build"])
        ids=[r["peak_row"] for r in peaks]
        by_id={r["peak_row"]:r for r in peaks}
        placeholders=",".join("?" for _ in ids)
        columns="peak_index,chr,start,end,feature,gene,distance_tss,nearest_ties"
        with closing(connect(self.cache,"annotation.sqlite")) as db:
            for rec in db.execute(f"SELECT {columns} FROM annotation WHERE id=? AND peak_index IN ({placeholders})",[ident,*ids]):
                peak=by_id[rec["peak_index"]]
                if (peak["chrom"],peak["start"],peak["end"])!=(rec["chr"],rec["start"],rec["end"]):
                    raise ValueError("Annotation interval disagrees with the release marker")
                peak.update({k:rec[k] for k in ("feature","gene","distance_tss","nearest_ties")})

    def _matrix(self, module, params):
        report=self.cells.markers(module,params)
        row,_,folder=self.cells.source(module,params)
        peaks=report["rows"]
        self._annotations(row,peaks)
        clusters=list(range(int(row["clusters"])))
        report.update(clusters=clusters,values=[],unit="fraction of cluster nuclei with at least one native peak count")
        species="human" if row["build"]=="hg38" else "mouse"
        report["dataset_id"]=f"{species}:{row['study']}:{row['sample']}"
        if not peaks:return report
        with h5py.File(folder/"markers.h5","r") as hf:
            positions={int(p):j for j,p in enumerate(hf["peak_row"][:])}
            axis=np.array([positions[r["peak_row"]] for r in peaks])
            ix=np.argsort(axis)
            reorder=np.argsort(ix)
            values=[]
            for cluster in clusters:
                name="C"+str(cluster)
                if name not in hf or hf[name].attrs["n_cluster"]<=0:
                    values.append([None]*len(peaks))
                    continue
                block=hf[name]
                fractions=block["in_detected"][axis[ix]][reorder]/float(block.attrs["n_cluster"])
                if np.any((fractions<0)|(fractions>1)):
                    raise ValueError("Marker detection fraction outside its possible range")
                values.append(fractions.tolist())
            report["values"]=[list(seq) for seq in zip(*values)]
        return report

    def _feature(self,module,params):
        row,coord,folder=self.cells.source(module,params)
        native_key=":".join(("human" if row["build"]=="hg38" else "mouse",row["study"],row["sample"]))
        idx=int(params.get("peak_row","-1"))
        if not 0<=idx<int(row["peaks"]):
            raise ValueError("Invalid peak index")
        result=dict(study=row["study"],library=row["id"],build=row["build"],scope=row["scope"],version=row["version"],
                    unit="native peak counts per nucleus",status=row["scientific_status"],points=[])
        if "recall" in row["version"].lower():
            return dict(result,reason="Recalled peak calls use a different feature axis from the V8 matrix.")
        if not (self.release/"manifest.tsv").is_file():
            return dict(result,reason="The original count matrix is unavailable in this preview.")
        if native_key not in self._native_records():
            return dict(result,reason="Library has no exact native matrix match.")
        self.cells.require([folder/"peaks.tsv.gz",folder/"final_cells.tsv.gz"])
        peak=next((r for r in records(folder/"peaks.tsv.gz") if int(r["peak_row"])==idx),None)
        if peak is None:
            raise KeyError("Peak index is absent from the retained feature axis")
        table,sha=self._column(native_key,peak["chrom"],int(peak["start"]),int(peak["end"]))
        base=list(records(folder/"final_cells.tsv.gz"))
        ids=[c["cell_id"] for c in base]
        if len(set(ids))!=len(ids) or any(i not in table for i in ids):
            raise ValueError("Native count cell IDs and retained coordinates have an incomplete or ambiguous join")
        path=Path(coord["view"])
        actual=self.cells.base/"samples"/path.parent.name/path.name
        self.cells.require([actual])
        coords=base if actual==folder/"final_cells.tsv.gz" else list(records(actual))
        view={c["cell_id"]:c for c in coords}
        if len(view)!=len(coords):
            raise ValueError("UMAP cell IDs must be unique")
        visible=[c for c in base if c["cell_id"] in view and all(optional_number(view[c["cell_id"]].get(k)) is not None for k in ("UMAP1","UMAP2"))]
        points=[]
        for pos in np.linspace(0,len(visible)-1,min(4000,len(visible)),dtype=int):
            c=visible[pos];key=c["cell_id"];v=view[key]
            points.append(dict(cell_id=key,x=float(v["UMAP1"]),y=float(v["UMAP2"]),value=table[key],
                               cluster=int(c["cluster"]),label=c["preferred_label"],evidence=c["label_evidence"]))
        return dict(result,symbol=f"{peak['chrom']}:{peak['start']}-{peak['end']}",peak_row=idx,points=points,
                    total_cells=len(base),plotted_cells=len(points),source_sha256=sha,source=native_key,
                    method="Exact native interval and cell-ID matches. Integer counts are from the V8 count matrix. UMAP points use a deterministic sample of retained coordinates.",
                    detected_cells=sum(table[i]>0 for i in ids))

    def query(self, module, params):
        if params.get("view","heatmap")=="feature":
            return self._feature(module,params)
        if params.get("view","heatmap")=="heatmap":
            if int(params.get("limit",40))>100:
                raise ValueError("At most 100 marker peaks per heatmap")
            return self._matrix(module,params)
        raise ValueError("Choose heatmap or feature")
