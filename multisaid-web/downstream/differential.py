"""Read-only differential views of the sealed multiSAID epigenomics review archive."""
import csv
import io
import itertools
import json
import math
import re
import sqlite3
import struct
from collections import defaultdict
from contextlib import closing
from pathlib import Path


MODULES = ("ATAC", "Histone")
SORT_COLUMNS = {
    "region": "region", "chrom": "chrom", "start": "start0", "end": "end0",
    "logFC": "logFC", "p": "p", "fdr": "FDR",
}
PLOT_LIMIT = 1200
MEAN_LABEL = "Mean log2 counts per million (model AveExpr)"
METHOD = "TMM normalization, limma-voom, robust empirical Bayes, BH adjustment within this contrast."
REUSED_METHOD = "Donor pseudobulk, TMM normalization, voomWithQualityWeights, robust empirical Bayes, within-model BH."
# Match the archived wording so a revised design never inherits a stale translation.
STUDY_NOTE_ENGLISH = {
    "6 库中仅供者 3、4 同时有小腿和耻骨上样本。按论文 Table S2 配对，部位与日晒混杂。另 2 库只作描述。": (
        "Of the six libraries, only donors 3 and 4 provided both lower-leg and suprapubic samples. "
        "The analysis pairs samples as in Table S2 of the paper. Anatomical site and sun exposure "
        "are confounded. The other two libraries are descriptive only."
    ),
    "纳入 AA 3 库、健康活检 2 库、健康手术 3 库。主比较限定活检。另做取材对照、异来源对比和混合对照敏感性。": (
        "The analysis includes three alopecia areata libraries, two healthy biopsy libraries and three "
        "healthy surgical libraries. The primary comparison uses biopsies only. Additional analyses "
        "compare collection methods in healthy controls, compare groups across collection methods "
        "and assess sensitivity to combining the two control sources."
    ),
    "E18.5、PD0、PD2、PD4 各两个提交重复，较晚时期对较早时期共六组。独立动物、混池与建库批次无法逐项确认，限文库层面探索。": (
        "Two replicates were submitted at each stage (E18.5, PD0, PD2 and PD4). The six contrasts "
        "compare later stages with earlier stages. Animal independence, pooling and library "
        "preparation batch could not be verified for each replicate. These comparisons are "
        "exploratory at the library level."
    ),
    "BCC 内 IS 2 对 IC 4 为主比较。IS 内 SCC 2 对 BCC 2 为组织学比较。全队列另给加组织学与未加组织学两套敏感性。没有 IC 的 SCC，无法识别完整交互。": (
        "The primary comparison uses two immunosuppressed (IS) and four immunocompetent (IC) basal "
        "cell carcinoma (BCC) libraries. Within IS, the histology comparison uses two squamous cell "
        "carcinoma (SCC) and two BCC libraries. Whole-cohort sensitivity analyses were fitted with "
        "and without histology adjustment. There are no IC SCC libraries, so the full interaction "
        "cannot be estimated."
    ),
    "复用 SSc 对 HC 供者模型。全皮肤 10 对 4，候选成纤维细胞 8 对 4。7 个模型共用同队列，另有删供者验证。": (
        "The archived models compare donors with systemic sclerosis (SSc) and healthy controls (HC). "
        "The whole-skin analysis includes 10 SSc donors and 4 controls. The candidate fibroblast "
        "analysis includes 8 SSc donors and 4 controls. All seven models use the same cohort. "
        "Additional sensitivity checks omit individual donors."
    ),
}
REGION_SELECT = """SELECT r.region, r.chrom, r.start0 AS start, r.end0 AS end,
 r.logFC, r.p, r.FDR AS fdr, r.lo AS ci_low, r.hi AS ci_high,
 (SELECT group_concat(gene, '; ') FROM (
   SELECT DISTINCT CASE WHEN g.symbol IS NULL OR g.symbol IN ('','NA') THEN g.gene_id ELSE g.symbol END AS gene
   FROM genes g WHERE g.region=r.region ORDER BY gene
 )) AS genes FROM regions r"""
RESULT_FIELDS = ("region", "chrom", "start", "end", "genes", "logFC", "p", "fdr",
                 "ci_low", "ci_high", "direction")


def tsv(path):
    with path.open(encoding="utf-8", newline="") as handle:
        yield from csv.DictReader(handle, delimiter="\t")


def open_db(path):
    con = sqlite3.connect(path.resolve().as_uri() + "?mode=ro&immutable=1", uri=True)
    con.row_factory = sqlite3.Row
    return con


def number(params, key, default, lower, upper):
    try:
        value = float(params.get(key, default))
    except (TypeError, ValueError) as exc:
        raise ValueError("Invalid " + key) from exc
    if not math.isfinite(value) or not lower <= value <= upper:
        raise ValueError("Invalid " + key)
    return value


def integer(params, key, default, lower, upper):
    raw = str(params.get(key, default))
    if not re.fullmatch(r"\d{1,10}", raw) or not lower <= int(raw) <= upper:
        raise ValueError("Invalid " + key)
    return int(raw)


def bounded_query(params):
    terms, args = [], []
    fdr = number(params, "fdr", 1, 0, 1)
    effect = number(params, "min_abs_logfc", 0, 0, 1e6)
    if fdr < 1:
        terms.append("r.FDR <= ?")
        args.append(fdr)
    if effect > 0:
        terms.append("abs(r.logFC) >= ?")
        args.append(effect)
    key = params.get("q", "").strip()
    if len(key) > 200 or any(ord(char) < 32 for char in key):
        raise ValueError("Invalid search term")
    if key:
        terms.append("""r.region IN (SELECT region FROM regions WHERE region=?
          UNION SELECT region FROM genes WHERE gene_id=? UNION SELECT region FROM genes WHERE symbol=?)""")
        args.extend([key] * 3)
    sort = SORT_COLUMNS.get(params.get("sort", "fdr"))
    order = params.get("order", "asc").upper()
    if not sort or order not in ("ASC", "DESC"):
        raise ValueError("Invalid sort column or order")
    where = " WHERE " + " AND ".join(terms) if terms else ""
    return where, args, f" ORDER BY r.{sort} {order}, r.region"


def shape_row(record):
    row = dict(record)
    score = row["logFC"]
    row["direction"] = "higher" if score > 0 else "lower" if score < 0 else "unchanged"
    row["genes"] = row["genes"] or ""
    return row


def atac_arms(contrast):
    # These suffixes identify a model variant; the archived design supplies its members.
    names = contrast.split("_", 1)[1]
    for suffix in ("_paired", "_adjust_histology", "_BCC", "_IS", "_mixed"):
        if names.endswith(suffix):
            names = names[:-len(suffix)]
            break
    numerator, denominator = names.split("_vs_", 1)
    return denominator.replace("_", " "), numerator.replace("_", " ")


def sidecar_base(cache, module, key, database_hash):
    return cache / "differential" / module / (key + "." + database_hash)


class Differential:
    def __init__(self, root, cache_root=None):
        self.root = Path(root).resolve()
        self.cache = (Path(cache_root).resolve() if cache_root else
                      self.root.parent / "downstream-preview-20261203")
        archive_hashes = {}
        with (self.root / "SHA256SUMS").open(encoding="utf-8") as checksum:
            for line in checksum:
                digest, name = line.rstrip("\n").split(None, 1)
                archive_hashes[name.lstrip("*").removeprefix("./")] = digest
        self.hashes = archive_hashes
        preferred = {(r["module"], r["key"]): r for r in tsv(self.root / "preferred_index.tsv")
                     if r["feature"] == "regional_query"}
        study_notes = {r["study"]: r["design_and_limit"] for r in tsv(self.root / "review/study_notes.tsv")}
        self.designs = defaultdict(list)
        for module, file in (("ATAC", "atac_da/design.tsv"), ("Histone", "histdiff/metadata/design.tsv")):
            for item in tsv(self.root / file):
                self.designs[module, item["contrast"]].append(item)
        self.records = {}
        for source in tsv(self.root / "review/contrast_index.tsv"):
            module, key = source["module"], source["contrast"]
            if module not in MODULES or not re.fullmatch(r"GSE[0-9]+_[A-Za-z0-9_.+-]+", key):
                raise ValueError("Invalid archive contrast identity")
            if (module, key) in self.records:
                raise ValueError("Duplicate contrast")
            review = preferred[module, key]
            design = self.designs[module, key]
            reused = module == "ATAC" and key.startswith("GSE312129_")
            study = key.split("_", 1)[0]
            interaction = module == "Histone" and key.endswith("IMQtimeInteraction")
            if reused:
                reference, comparison = "HC", "SSc"
                assembly = "hg38"
            elif module == "ATAC":
                reference, comparison = atac_arms(key)
                assembly = design[0]["build"]
            else:
                assembly = design[0]["assembly"]
                names = lambda arm: " + ".join(sorted({r["condition"] for r in design if r["arm"] == arm}))
                reference, comparison = names("control"), names("case")
                if interaction:
                    reference, comparison = "D6 IMQ effect (IMQ − control)", "D30 IMQ effect (IMQ − control)"
            flags = [part.strip() for part in review["restriction"].split("|") if part.strip()
                     and "/" not in part]
            if module == "Histone":
                flags.insert(0, design[0]["basis"])
            else:
                note = study_notes.get(study, "")
                flags.append(STUDY_NOTE_ENGLISH.get(note, note))
            digest = self.hashes[f"review/query/{module}/{key}.sqlite"]
            self.records[module, key] = {
                "id": key, "study": study, "module": module, "status": review["status"],
                "preferred": review["preferred"] == "1", "release_status": "internal / HOLD",
                "version": source["version"], "tested": int(source["tested"]),
                "reference": reference, "comparison": comparison,
                "cell_type": "Fibroblast (paired RNA candidate)" if key.startswith("GSE312129_fibro_") else "",
                "assembly": assembly, "target": design[0]["target"] if module == "Histone" else "",
                "assay": design[0]["assay"] if module == "Histone" else "ATAC",
                "method": REUSED_METHOD if reused else METHOD,
                "restriction": " | ".join(dict.fromkeys(filter(None, flags))),
                "source_sha256": digest,
            }

    def catalog(self, module, study=None):
        if module not in MODULES:
            raise ValueError("Unknown module")
        return [rec.copy() for (m, _), rec in self.records.items()
                if m == module and (not study or study == rec["study"])]

    def record(self, module, key):
        try:
            return self.records[module, key]
        except KeyError as exc:
            raise ValueError("Unknown precomputed contrast for this module") from exc

    def db_path(self, rec):
        return self.root / "review/query" / rec["module"] / (rec["id"] + ".sqlite")

    def side_base(self, rec):
        return sidecar_base(self.cache, rec["module"], rec["id"], rec["source_sha256"])

    def samples(self, rec):
        module, key = rec["module"], rec["id"]
        if module == "ATAC" and key.startswith("GSE312129_"):
            path = self.cache / "differential" / "reused_samples" / (key + ".tsv")
            if not path.is_file():
                raise FileNotFoundError("This contrast's archived donor design has not been staged.")
            return [{"sample": row["donor"], "group": row["condition"], "block": "",
                     "nuclei": int(row["nuclei_used"])} for row in tsv(path)]
        result = []
        for row in self.designs[module, key]:
            is_reference = row["arm"] in ("control", "0")
            result.append({"sample": row["gsm"] if module == "Histone" else row["id"],
                           "group": row["condition"] if module == "Histone" else
                           rec["reference" if is_reference else "comparison"],
                           "block": "" if row["block"] == "none" else row["block"],
                           "title": row.get("geo_sample_title", row.get("title", ""))})
        return result

    def heatmap(self, rec):
        key, module = rec["id"], rec["module"]
        if key.startswith("GSE312129_") and module == "ATAC":
            path = self.root / "atac_da/reused_views" / (key.split("_", 1)[1] + ".heatmap.tsv")
            axis = "element"
            unit = "log2(1 + TMM-normalized CPM)"
        else:
            folder = "atac_da" if module == "ATAC" else "histdiff"
            filename = "heatmap_logCPM.tsv" if module == "ATAC" else "heatmap.tsv"
            path = self.root / folder / "results" / key / filename
            axis, unit = "region_id", "TMM-normalized log2 CPM"
        rows = list(tsv(path))
        if not rows:
            raise ValueError("Archived heatmap is empty")
        samples = [s["sample"] for s in self.samples(rec)]
        if set(samples) - set(rows[0]) or not samples or len(set(samples)) != len(samples):
            raise ValueError("Archived heatmap does not match model sample design")
        return {"regions": [r[axis] for r in rows], "samples": samples,
                "values": [[None if r[s] == "NA" else float(r[s]) for s in samples] for r in rows],
                "unit": unit, "selection": "Top regions by nominal P; includes nonsignificant regions. Frozen model selection."}

    def query(self, module, contrast, params):
        rec = self.record(module, contrast)
        view = params.get("view", "table")
        if view == "heatmap":
            return self.heatmap(rec)
        if view == "design":
            return {"samples": self.samples(rec), "method": rec["method"],
                    "restriction": rec["restriction"], "comparison": rec["comparison"],
                    "reference": rec["reference"], "assembly": rec["assembly"],
                    "source_sha256": rec["source_sha256"], "status": rec["status"]}
        where, args, sort = bounded_query(params)
        if view not in ("plot", "table"):
            raise ValueError("Invalid differential view")
        with closing(open_db(self.db_path(rec))) as db:
            total = (rec["tested"] if not where else
                     db.execute("SELECT count(*) FROM regions r" + where, args).fetchone()[0])
            if view == "plot":
                return self.plot(db, rec, where, args, total)
            offset = integer(params, "offset", 0, 0, 100000000)
            limit = integer(params, "limit", 50, 1, 100)
            result = db.execute(REGION_SELECT + where + sort + " LIMIT ? OFFSET ?", [*args, limit, offset])
            return {"rows": [shape_row(r) for r in result],
                    "offset": offset, "limit": limit, "total": total}

    def plot(self, db, rec, where, args, total):
        step = max(1, math.ceil(total / PLOT_LIMIT))
        cols = "r.rowid AS rid, r.region, r.logFC, r.p, r.FDR AS fdr"
        if not where:
            sql = "SELECT " + cols + " FROM regions r WHERE (r.rowid-1)%?=0 ORDER BY r.rowid LIMIT ?"
            params = [step, PLOT_LIMIT]
        elif step == 1:
            sql = "SELECT " + cols + " FROM regions r" + where + " ORDER BY r.rowid LIMIT ?"
            params = [*args, PLOT_LIMIT]
        else:
            sql = ("SELECT rid,region,logFC,p,fdr FROM (SELECT " + cols +
                   ",row_number() OVER (ORDER BY r.rowid) AS n FROM regions r" + where +
                   ") WHERE (n-1)%?=0 ORDER BY rid LIMIT ?")
            params = [*args, step, PLOT_LIMIT]
        points = [dict(r) for r in db.execute(sql, params)]
        side_path = Path(str(self.side_base(rec)) + ".f64")
        available = side_path.is_file() and side_path.stat().st_size == 8 * rec["tested"]
        if available:
            with side_path.open("rb") as staged:
                for point in points:
                    staged.seek(8 * (point["rid"] - 1))
                    point["mean"], = struct.unpack("<d", staged.read(8))
        for point in points:
            del point["rid"]
            point.setdefault("mean", None)
        return {"points": points, "total": total, "sampling": f"Every {step}th matching region in archived row order.",
                "mean_label": MEAN_LABEL, "mean_available": available}

    def export(self, module, contrast, params):
        rec = self.record(module, contrast)
        where, args, sort = bounded_query(params)
        # Validate before the HTTP response is started, then stream until consumed or closed.
        db = open_db(self.db_path(rec))
        try:
            cursor = db.execute(REGION_SELECT + where + sort, args)
        except Exception:
            db.close()
            raise

        def stream():
            prefix = ("module", "contrast", "assembly", "model_status")
            buf = io.StringIO()
            writer = csv.writer(buf, delimiter="\t", lineterminator="\n")
            with closing(db):
                writer.writerow((*prefix, *RESULT_FIELDS))
                yield buf.getvalue()
                for row in cursor:
                    buf.seek(0)
                    buf.truncate()
                    data = shape_row(row)
                    writer.writerow((module, contrast, rec["assembly"], rec["status"],
                                     *(data[key] for key in RESULT_FIELDS)))
                    yield buf.getvalue()
        return stream()
