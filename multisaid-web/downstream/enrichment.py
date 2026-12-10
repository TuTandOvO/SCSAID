"""Read-only, bounded queries for internal peak-annotation and enrichment indexes."""
import json
import math
import sqlite3
from contextlib import closing, contextmanager
from pathlib import Path


def connect(root, filename):
    path = (Path(root) / filename).resolve()
    if not path.is_file():
        raise FileNotFoundError("The validated analysis index has not been installed")
    db = sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)
    db.row_factory = sqlite3.Row
    return db


def enrichment_catalog(root, module):
    if module not in ("ATAC", "Histone"):
        raise ValueError("Unknown module")
    items = []
    for filename in ("enrichment.sqlite", "reactome.sqlite", "annotation.sqlite"):
        if (Path(root) / filename).is_file():
            with closing(connect(root, filename)) as db:
                items.extend(json.loads(r[0]) for r in db.execute(
                    "SELECT metadata FROM catalog WHERE module=? ORDER BY id", (module,)))
    return items


def bounded_int(params, key, default, lo, hi):
    try:
        number = int(params.get(key, default))
    except (TypeError, ValueError):
        raise ValueError("Invalid " + key) from None
    if not lo <= number <= hi:
        raise ValueError("Invalid " + key)
    return number


@contextmanager
def selection(root, module, params):
    ident = params.get("result", "")
    filename = {"ann":"annotation.sqlite", "enr":"enrichment.sqlite", "react":"reactome.sqlite"}.get(ident.split("-",1)[0])
    if filename is None:
        raise ValueError("Unknown result")
    with closing(connect(root, filename)) as db:
        found = db.execute("SELECT metadata FROM catalog WHERE id=? AND module=?", (ident, module)).fetchone()
        if not found:
            raise ValueError("Unknown result in this module")
        meta = json.loads(found[0])
        if not meta["available"]:
            raise ValueError(meta["reason"])
        table = {"motif": "motif", "pathway": "pathway", "annotation": "annotation"}[meta["kind"]]
        sort = params.get("sort") or meta["default_sort"]
        order = params.get("order") or ("desc" if sort == "neg_log10_adj_p" else "asc")
        if sort not in meta["sorts"] or order not in ("asc", "desc"):
            raise ValueError("Invalid sort order")
        offset = bounded_int(params, "offset", 0, 0, 100000000)
        limit = bounded_int(params, "limit", 50, 1, 250)
        clauses = ["id=?"]
        binds = [ident]
        query = params.get("q", "").strip()
        if len(query) > 160:
            raise ValueError("Search must be at most 160 characters")
        if query:
            cols = {"motif": ("motif", "tf"), "pathway": ("term", "description", "genes"),
                    "annotation": ("peak_id", "gene", "gene_id", "chr")}[table]
            clauses.append("(" + " OR ".join("instr(lower("+c+"),lower(?))>0" for c in cols) + ")")
            binds.extend([query]*len(cols))
        fdr = params.get("fdr", "")
        if fdr != "":
            if not meta["supports_fdr"]:
                raise ValueError("BH FDR is unavailable for this result")
            threshold = float(fdr)
            if not math.isfinite(threshold) or not 0 <= threshold <= 1:
                raise ValueError("FDR must be within [0,1]")
            clauses.append("fdr<=?")
            binds.append(threshold)
        category = params.get("category", "")
        if category:
            if category not in meta.get("categories", []):
                raise ValueError("Unknown category")
            clauses.append(("ontology" if table == "pathway" else "feature") + "=?")
            binds.append(category)
        where = " WHERE "+" AND ".join(clauses)
        columns = meta["columns"]
        order_sql=" ORDER BY "+sort+" "+order+", rowid"
        yield db,meta,table,where,binds,columns,order_sql,offset,limit


def enrichment_query(root, module, params):
    with selection(root,module,params) as (db,meta,table,where,binds,columns,order_sql,offset,limit):
        total = meta["rows"] if len(binds) == 1 else db.execute(
            "SELECT count(*) FROM "+table+where,binds).fetchone()[0]
        statement="SELECT "+",".join(columns)+" FROM "+table+where+order_sql+" LIMIT ? OFFSET ?"
        rows=[dict(r) for r in db.execute(statement,[*binds,limit,offset])]
        ident=meta["id"]
        data = dict(metadata=meta, columns=columns, rows=rows, total=total, offset=offset,
                    next_offset=offset+len(rows) if offset+len(rows)<total else None)
        if table=="annotation":
            data["summary"] = meta["summary"]
        logo_id = params.get("logo", "")
        if logo_id:
            if table != "motif" or not db.execute(
                    "SELECT 1 FROM motif WHERE id=? AND motif=? LIMIT 1", (ident,logo_id)).fetchone():
                raise ValueError("Motif does not belong to this result")
            row = db.execute("SELECT metadata FROM logos WHERE motif=?", (logo_id,)).fetchone()
            if row: data["logo"] = json.loads(row[0])
        return data


def enrichment_export(root, module, params):
    """Return column order and a streaming row iterator; close the iterator on disconnect."""
    def stream():
        with selection(root,module,params) as (db,meta,table,where,binds,columns,order_sql,offset,limit):
            cursor=db.execute("SELECT "+",".join(columns)+" FROM "+table+where+order_sql,binds)
            yield columns
            for row in cursor:
                yield dict(row)
    rows=stream()
    return next(rows),rows
