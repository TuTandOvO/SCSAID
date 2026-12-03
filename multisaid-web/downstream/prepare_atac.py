"""Make a release-specific ATAC transfer inventory and ID allowlist without copying data."""

import argparse
import csv
import hashlib
import json
import sqlite3
from pathlib import Path

SEAL = "2bf0fd35c27e25900a5dde78c1ea2cf4e0e1b4fe69ab312ac88583c3f806c2d2"


def table(file):
    with file.open() as f:
        return list(csv.DictReader(f, delimiter="\t"))


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(8 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def write_lines(file, lines):
    file.write_text("".join(line + "\n" for line in lines))


def prepare(args):
    archive, cache, out = args.archive.resolve(), args.cache.resolve(), args.output.resolve()
    out.mkdir(exist_ok=True, parents=True)
    seal = archive / "SHA256SUMS"
    if digest(seal) != SEAL:
        raise ValueError("Source archive SHA256SUMS does not match its recorded seal")
    frozen = dict(
        (path.removeprefix("./"), sha)
        for sha, path in (line.split(None, 1) for line in seal.read_text().splitlines())
    )
    at = {
        archive / n
        for n in [
            "SHA256SUMS",
            "atac/index.tsv",
            "atac/coordinate_views.tsv",
            "tss/Histone.tsv",
            "review/tss_index.tsv",
            "preferred_index.tsv",
            "review/study_notes.tsv",
            "atac_da/design.tsv",
            "histdiff/metadata/design.tsv",
            "review/contrast_index.tsv",
        ]
    }
    derived = {
        cache / n
        for n in [
            "annotation.sqlite",
            "enrichment.sqlite",
            "reactome.sqlite",
            "profile_heat/ATAC/SHA256SUMS",
        ]
    }
    libs = {
        r["id"]: r
        for r in table(archive / "atac/index.tsv")
        if r["scope"] == "V8" and r["preferred"] == "1"
    }
    views = {r["id"]: r for r in table(archive / "atac/coordinate_views.tsv")}
    profiles = [
        r
        for r in table(archive / "review/tss_index.tsv")
        if r["module"] == "ATAC" and r["branch"] not in ("extra", "historical_only")
    ]
    contrasts = [
        r["contrast"] for r in table(archive / "review/contrast_index.tsv") if r["module"] == "ATAC"
    ]
    for lib, r in libs.items():
        folder = archive / "atac/samples" / Path(r["directory"]).name
        for n in [
            "gene_index.tsv.gz",
            "final_cells.tsv.gz",
            "markers.h5",
            "query.h5",
            "peaks.tsv.gz",
        ]:
            if (folder / n).relative_to(archive).as_posix() in frozen:
                at.add(folder / n)
        v = Path(views[lib]["view"])
        at.add(archive / "atac/samples" / v.parent.name / v.name)
    for row in profiles:
        key = row["library"]
        at.update(archive / "tss/demo3kb/ATAC" / (key + ext) for ext in [".curve.tsv", ".h5"])
        at.add(archive / "tss" / (row["build"] + ".genes.tsv"))
        derived.add(cache / "profile_heat/ATAC" / (key + ".npz"))
    for key in contrasts:
        db = Path("review/query/ATAC") / (key + ".sqlite")
        at.add(archive / db)
        base = key + "." + frozen[db.as_posix()]
        derived.update(cache / "differential/ATAC" / (base + ext) for ext in [".json", ".f64"])
        if key.startswith("GSE312129_"):
            at.add(archive / "atac_da/reused_views" / (key.split("_", 1)[1] + ".heatmap.tsv"))
            derived.add(cache / "differential/reused_samples" / (key + ".tsv"))
        else:
            at.add(archive / "atac_da/results" / key / "heatmap_logCPM.tsv")
    if args.paired:
        derived.add(cache / "paired_links.json")
    enrich = []
    for name in ["annotation.sqlite", "enrichment.sqlite", "reactome.sqlite"]:
        with sqlite3.connect((cache / name).as_uri() + "?mode=ro&immutable=1", uri=True) as db:
            for ident, meta in db.execute(
                "SELECT id, metadata FROM catalog WHERE module='ATAC' ORDER BY id"
            ):
                record = json.loads(meta)
                if record.get("scope") == "extra_candidate" and not args.extra:
                    continue
                enrich.append(ident)
    manifest = {
        "schema": 1,
        "module": "ATAC",
        "source_manifest_sha256": SEAL,
        "libraries": sorted(libs),
        "contrasts": sorted(contrasts),
        "profile_libraries": sorted(r["library"].removesuffix("_dedup") for r in profiles),
        "enrichment_results": sorted(enrich),
        "paired_links": args.paired,
        "tsv": args.tsv,
        "donor_details": args.donor_details,
    }
    if len(libs) != 66 or len(profiles) != 66 or len(contrasts) != 22:
        raise ValueError("Unexpected catalog cardinality")
    (out / "atac-public-scope.json").write_text(json.dumps(manifest, indent=2) + "\n")
    for root, files, tag in [(archive, at, "archive"), (cache, derived, "cache")]:
        files = sorted(files)
        for file in files:
            if not file.is_file():
                raise FileNotFoundError(file)
        write_lines(out / (tag + ".files"), [str(p.relative_to(root)) for p in files])
        print(tag, len(files), "files", sum(p.stat().st_size for p in files), "bytes", flush=True)
        if tag == "archive":
            checks = [
                (SEAL if p == seal else frozen[p.relative_to(root).as_posix()])
                + "  "
                + p.relative_to(root).as_posix()
                for p in files
            ]
        else:
            checks = [digest(p) + "  " + p.relative_to(root).as_posix() for p in files]
        write_lines(out / (tag + ".sha256"), checks)
    print("allowlisted enrichment IDs", len(enrich), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ["archive", "cache", "output"]:
        parser.add_argument(key, type=Path)
    for key in ["paired", "extra", "tsv", "donor-details"]:
        parser.add_argument("--" + key, action="store_true")
    prepare(parser.parse_args())
