"""Export complete ATAC tables offline, preserving their frozen axes and source checksums."""

import argparse
import csv
import gzip
import io
import json
import os
import struct
from concurrent.futures import ProcessPoolExecutor
from contextlib import closing
from pathlib import Path

from atac.sample_evidence import pinned_records
from downstream.atac_public_api import PublishedAtac
from downstream.differential import Differential, open_db
from downstream.enrichment import selection
from downstream.paired_links import RELEASE_SHA256, paired_links_query, subset
from downstream.prepare_atac import digest


def write_table(root, key, columns, values, **meta):
    path = root / (key + ".tsv.gz")
    path.parent.mkdir(parents=True, exist_ok=True)
    count = 0
    with (
        path.open("xb") as raw,
        gzip.GzipFile(fileobj=raw, filename="", mode="wb", mtime=0, compresslevel=3) as compressed,
        io.TextIOWrapper(compressed, encoding="utf-8", newline="") as handle,
    ):
        writer = csv.writer(handle, delimiter="\t", lineterminator="\n")
        writer.writerow(columns)
        for count, row in enumerate(values, 1):
            writer.writerow(row)
    return dict(
        id=key,
        path=path.relative_to(root).as_posix(),
        rows=count,
        family=key.split("/")[0],
        scientific_status="HOLD",
        **meta,
    )


def write_records(root, key, records, **meta):
    cols = list(dict.fromkeys(field for row in records for field in row))
    if not cols:
        raise ValueError("Missing table schema: " + key)
    return write_table(root, key, cols, ([r.get(c) for c in cols] for r in records), **meta)


def export_enrichment(args):
    cache, out, record = args
    key = record["id"]
    with selection(cache, "ATAC", {"result": key}) as (db, meta, table, where, binds, columns, *_unused):
        # Catalog-owned column names and table names, zero UI filters and no page limit.
        cursor = db.execute(
            "SELECT " + ",".join(columns) + " FROM " + table + where + " ORDER BY rowid", binds
        )
        result = write_table(
            out,
            record["kind"] + "/" + key,
            columns,
            cursor,
            study=record["study"],
            version=record["version"],
            source_key=meta["key"],
            direction=meta.get("direction", ""),
            evidence=meta["status"],
            analysis=meta["feature"],
            source_sha256=meta.get("sha256"),
        )
    if result["rows"] != record["rows"]:
        raise ValueError("Incomplete enrichment table: " + key)
    return [result]


def export_contrast(args):
    archive, cache, out, meta = args
    ds = Differential(archive, cache)
    key = meta["id"]
    prefix = "differential/" + key
    path = ds.db_path(meta)
    if digest(path) != meta["source_sha256"]:
        raise ValueError("Changed regional index: " + key)
    base = ds.side_base(meta)
    receipt = json.loads(Path(str(base) + ".json").read_text())
    means = Path(str(base) + ".f64")
    if (
        digest(means) != receipt["mean_sha256"]
        or means.stat().st_size != meta["tested"] * 8
        or receipt["database_sha256"] != meta["source_sha256"]
        or receipt["rows"] != meta["tested"]
    ):
        raise ValueError("Changed regional abundance vector: " + key)
    info = {
        "study": meta["study"],
        "contrast": key,
        "evidence": meta["status"],
        "assembly": meta["assembly"],
        "source_sha256": meta["source_sha256"],
    }
    with means.open("rb") as mean, closing(open_db(path)) as db:
        columns = [
            "region",
            "chrom",
            "start",
            "end",
            "logFC",
            "p",
            "fdr",
            "ci_low",
            "ci_high",
            "mean_logCPM",
        ]
        query = "SELECT region,chrom,start0,end0,logFC,p,FDR,lo,hi FROM regions ORDER BY rowid"
        records = ((*row, struct.unpack("<d", mean.read(8))[0]) for row in db.execute(query))
        regions = write_table(out, prefix + "/regions", columns, records, **info)
        if regions["rows"] != meta["tested"] or mean.read(1):
            raise ValueError("Unexpected differential row count: " + key)
        genes = write_table(
            out,
            prefix + "/region-gene-links",
            ["region", "gene_id", "symbol", "method"],
            db.execute("SELECT region,gene_id,symbol,method FROM genes ORDER BY rowid"),
            **info,
        )
    design = write_records(out, prefix + "/design", ds.samples(meta), **info)
    heat = ds.heatmap(meta)
    heatmap = write_table(
        out,
        prefix + "/heatmap",
        ["region", *heat["samples"]],
        ([key, *values] for key, values in zip(heat["regions"], heat["values"], strict=True)),
        unit=heat["unit"],
        description=heat["selection"],
        **info,
    )
    return [regions, genes, design, heatmap]


def materialize(archive, cache, native, scope_file, run, workers):
    scope = json.loads(scope_file.read_text())
    out = run / "package-files"
    out.mkdir(parents=True, exist_ok=False)
    ds = PublishedAtac(archive, cache, native, scope, paired=True)
    cat = ds.published_catalog
    manifests = []
    links = []

    def link(source_root, origin, path, expected, **metadata):
        relative = path.relative_to(origin).as_posix()
        public = out / metadata.pop("public_path")
        public.parent.mkdir(parents=True, exist_ok=True)
        os.link(path, public)
        key = public.relative_to(out).as_posix()
        manifests.append(
            dict(
                id=key,
                path=key,
                family=key.split("/")[0],
                scientific_status="HOLD",
                sha256=expected,
                **metadata,
            )
        )
        links.append({"root": source_root, "source": relative, "path": key})

    for lib in cat["cell_libraries"]:
        row, coords, base = ds.cells.source("ATAC", lib)
        key = lib["library"]
        expected = ["final_cells.tsv.gz", "query.h5", "gene_index.tsv.gz", "peaks.tsv.gz"]
        if row["marker_status"] not in ("not_testable", "not_applicable"):
            expected.append("markers.h5")
        for name in set(expected + [Path(coords["view"]).name]):
            path = base / name
            link(
                "archive",
                archive,
                path,
                ds.differential.hashes[path.relative_to(archive).as_posix()],
                public_path="libraries/" + key + "/" + name,
                study=lib["study"],
                library=key,
            )
    for ref in cat["profiles"]:
        prefix = "tss/" + ref["library"] + "/"
        for name in (ref["version"] + ".h5", ref["version"] + ".curve.tsv"):
            path = archive / "tss/demo3kb/ATAC" / name
            link(
                "archive",
                archive,
                path,
                ds.differential.hashes[path.relative_to(archive).as_posix()],
                public_path=prefix + name,
                study=ref["study"],
                library=ref["library"],
            )
    for build in sorted({r["build"] for r in cat["profiles"]}):
        path = archive / "tss" / (build + ".genes.tsv")
        link(
            "archive",
            archive,
            path,
            ds.differential.hashes[path.relative_to(archive).as_posix()],
            public_path="tss/reference/" + path.name,
            assembly=build,
        )
    for rw, path in pinned_records(native, rehash=False).values():
        key = (
            "native/"
            + rw["species"]
            + "/"
            + rw["gse"]
            + "/"
            + rw["sample"].replace("+", "-positive-")
            + ".h5ad"
        )
        link(
            "native",
            native,
            path,
            rw["source_sha256"],
            public_path=key,
            study=rw["gse"],
            library=rw["sample"],
        )
    (run / "package-links.json").write_text(
        json.dumps(sorted(links, key=lambda r: r["path"]), indent=1) + "\n"
    )

    # One result per file; unavailable statistical tests remain explicit catalog rows.
    selection_status = [
        {
            k: r.get(k)
            for k in (
                "id",
                "study",
                "key",
                "kind",
                "feature",
                "version",
                "direction",
                "scope",
                "status",
                "available",
                "reason",
                "rows",
                "scientific_status",
            )
        }
        for r in cat["enrichment"]
    ]
    manifests.append(write_records(out, "catalog/enrichment-and-annotation", selection_status))
    manifests.append(write_records(out, "catalog/contrasts", cat["contrasts"]))
    manifests.append(
        write_records(
            out,
            "catalog/cell-libraries",
            [{**r, "clusters": ",".join(map(str, r["clusters"]))} for r in cat["cell_libraries"]],
        )
    )
    manifests.append(write_records(out, "catalog/tss-profiles", cat["profiles"]))
    release, pairs = subset(cache, {})
    pair_meta = {
        "study": "GSE312129",
        "evidence": "exploratory",
        "source_sha256": RELEASE_SHA256,
        "description": release["metadata"]["design"],
    }
    manifests.append(write_records(out, "paired/GSE312129/associations", pairs, **pair_meta))
    measurements = []
    for pair in pairs:
        p = {k: pair[k] for k in ("gene", "region")}
        donors = paired_links_query(cache, p)["donor_values"]
        measurements.extend([{**p, **donor} for donor in donors])
    if len(measurements) != len(pairs) * release["metadata"]["donors"]:
        raise ValueError("Unexpected paired donor coverage")
    manifests.append(write_records(out, "paired/GSE312129/donor-values", measurements, **pair_meta))
    manifests.append(
        write_records(
            out,
            "paired/GSE312129/donor-design",
            [
                {k: v for k, v in s.items() if k not in ("atac_counts", "rna_counts")}
                for s in release["samples"]
            ],
            **pair_meta,
        )
    )
    with ProcessPoolExecutor(max_workers=workers) as pool:
        jobs = [pool.submit(export_contrast, (archive, cache, out, r)) for r in cat["contrasts"]]
        jobs += [
            pool.submit(export_enrichment, (cache, out, r)) for r in cat["enrichment"] if r["available"]
        ]
        for future in jobs:
            manifests.extend(future.result())
    (run / "package-inventory.json").write_text(
        json.dumps(sorted(manifests, key=lambda r: r["id"]), ensure_ascii=False, indent=1) + "\n"
    )
    print(
        len(manifests),
        "ATAC artifacts;",
        len(links),
        "unchanged sealed files;",
        len(pairs),
        "paired results.",
        flush=True,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("archive", "cache", "native", "scope", "run"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--workers", type=int, default=2, choices=range(1, 9))
    args = parser.parse_args()
    materialize(
        *(value.resolve() for value in (args.archive, args.cache, args.native, args.scope, args.run)),
        args.workers,
    )
