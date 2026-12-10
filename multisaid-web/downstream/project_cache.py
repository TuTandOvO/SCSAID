"""Create an immutable public-query cache containing just the catalog's authorized ATAC IDs."""

import argparse
import json
import os
import sqlite3
from pathlib import Path
from downstream.prepare_atac import digest, write_lines


def copy_scoped_db(source, destination, allowed):
    con = sqlite3.connect(destination.as_uri(), uri=True)
    try:
        con.execute("ATTACH DATABASE ? AS frozen", (source.as_uri() + "?mode=ro&immutable=1",))
        con.execute("PRAGMA synchronous=FULL")
        con.execute("CREATE TEMP TABLE selected(id TEXT PRIMARY KEY)")
        con.executemany("INSERT INTO selected VALUES(?)", ((v,) for v in allowed))
        ddl = con.execute(
            "SELECT name,sql FROM frozen.sqlite_schema WHERE type=? ORDER BY name", ("table",)
        ).fetchall()
        for name, sql in ddl:
            if name not in {"catalog", "motif", "pathway", "logos", "annotation"}:
                raise ValueError("Unexpected source schema")
            con.execute(sql)
        tables = {name for name, sql in ddl}
        other = tables - {"catalog", "logos"}
        for name in ["catalog", *sorted(other), *(["logos"] if "logos" in tables else [])]:
            if name == "logos":
                where = "motif IN (SELECT DISTINCT motif FROM main.motif)"
            elif name == "catalog":
                where = "id IN (SELECT id FROM selected) AND module='ATAC'"
            else:
                where = "id IN (SELECT id FROM main.catalog)"
            # Preserve original rowids so tie ordering and pagination are identical.
            columns = ",".join(
                '"' + c[1] + '"' for c in con.execute("PRAGMA frozen.table_info(" + name + ")")
            )
            con.execute(
                f"INSERT INTO main.{name}(rowid,{columns}) SELECT rowid,{columns} FROM frozen.{name} WHERE {where}"
            )
            count = con.execute(f"SELECT count(*) FROM main.{name}").fetchone()[0]
            reference = con.execute(f"SELECT count(*) FROM frozen.{name} WHERE {where}").fetchone()[
                0
            ]
            if count != reference:
                raise ValueError("Incomplete copy of " + name)
        for (sql,) in con.execute(
            "SELECT sql FROM frozen.sqlite_schema WHERE type=? AND sql IS NOT NULL ORDER BY name",
            ("index",),
        ).fetchall():
            con.execute(sql)
        con.commit()
        if con.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
            raise ValueError("Invalid cache")
        if con.execute("SELECT COUNT(*) FROM main.catalog WHERE module != 'ATAC'").fetchone()[0]:
            raise ValueError("Unexpected module in public projection")
        return con.execute("SELECT COUNT(*) FROM main.catalog").fetchone()[0]
    finally:
        con.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("source_cache", "manifest", "output"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    source = args.source_cache.resolve()
    manifests = args.manifest.resolve()
    dest = args.output.resolve()
    dest.mkdir(parents=True, exist_ok=False)
    scope = json.loads((manifests / "atac-public-scope.json").read_text())
    allowed = set(scope["enrichment_results"])
    origin_hash = {
        n: sha
        for sha, n in (
            line.split(None, 1) for line in (manifests / "cache.sha256").read_text().splitlines()
        )
    }
    output_checks = []
    attestation = []
    for name in (manifests / "cache.files").read_text().splitlines():
        native = source / name
        if digest(native) != origin_hash[name]:
            raise ValueError("Unexpected input content " + name)
        target = dest / name
        target.parent.mkdir(parents=True, exist_ok=True)
        if name in ("enrichment.sqlite", "reactome.sqlite", "annotation.sqlite"):
            with sqlite3.connect(native.as_uri() + "?mode=ro&immutable=1", uri=True) as r:
                ids = {row[0] for row in r.execute("SELECT id FROM catalog")}
            if not ids.issubset(allowed):
                count = copy_scoped_db(native, target, allowed)
                attestation.append(
                    dict(
                        name=name,
                        source_sha256=origin_hash[name],
                        projected_count=count,
                        output_sha256=digest(target),
                    )
                )
            else:
                os.link(native, target)
        else:
            os.link(native, target)
        output_checks.append(digest(target) + "  " + name)
    write_lines(dest.parent / (dest.name + ".sha256"), output_checks)
    (dest.parent / (dest.name + ".provenance.json")).write_text(
        json.dumps(attestation, indent=2) + "\n"
    )
    print(
        dest,
        len(output_checks),
        "files",
        sum((dest / n).stat().st_size for n in origin_hash),
        "bytes",
        flush=True,
    )


if __name__ == "__main__":
    main()
