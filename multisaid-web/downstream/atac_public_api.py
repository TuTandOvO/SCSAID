"""Serve only the explicitly staged ATAC projections through a loopback reverse proxy."""

import argparse
import json
import re
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import BoundedSemaphore
from collections import Counter
from statistics import fmean

from downstream.api import Analysis, Handler
from downstream.cells import Cells
from downstream.differential import Differential
from downstream.marker_views import MarkerViews
from downstream.profiles import Profiles
from downstream.mirror import LocalArchive, SEAL


class PublishedAtac(Analysis):
    def __init__(
        self,
        archive,
        cache,
        native,
        scope,
        paired=False,
        tsv=False,
        donor_details=False,
        concurrency=2,
    ):
        self.root = Path(archive).resolve()
        self.cache = Path(cache).resolve()
        source = LocalArchive(self.root)
        source.require(
            [
                self.root / name
                for name in (
                    "atac/index.tsv",
                    "atac/coordinate_views.tsv",
                    "tss/Histone.tsv",
                    "review/tss_index.tsv",
                )
            ]
        )
        self.differential = Differential(self.root, self.cache)
        self.profile = Profiles(self.root, source.require, self.cache / "profile_heat")
        self.cells = Cells(self.root, source.require)
        self.marker_views = MarkerViews(self.cells, self.cache, Path(native).resolve())
        self.slots = BoundedSemaphore(concurrency)
        if (
            scope.get("schema") != 1
            or scope.get("module") != "ATAC"
            or scope.get("source_manifest_sha256") != SEAL
        ):
            raise ValueError("Incompatible public-view selection")
        self.paired = paired and scope["paired_links"] is True
        self.allow_tsv = tsv and scope["tsv"] is True
        self.donor_details = donor_details and scope.get("donor_details") is True
        catalog = super().catalog("ATAC")
        self.allowed = {}
        for field, id_field, scope_key in [
            ("contrasts", "id", "contrasts"),
            ("profiles", "library", "profile_libraries"),
            ("cell_libraries", "library", "libraries"),
            ("enrichment", "id", "enrichment_results"),
        ]:
            ids = set(scope[scope_key])
            present = {r[id_field] for r in catalog[field]}
            if not ids or not ids <= present:
                raise ValueError("Unavailable public " + scope_key)
            self.allowed[scope_key] = ids
            catalog[field] = [r for r in catalog[field] if r[id_field] in ids]
        catalog["enrichment"] = [
            self.enrichment_metadata(record) for record in catalog["enrichment"]
        ]
        catalog["studies"] = sorted({r["study"] for r in catalog["profiles"]})
        catalog["paired_links"] = (
            self.paired_metadata(catalog["paired_links"]) if self.paired else {}
        )
        catalog["exposure"] = "detailed" if self.donor_details else "aggregate"
        catalog["capabilities"] = dict(
            donor_details=self.donor_details,
            tsv=self.allow_tsv,
            paired_links=self.paired,
            group_summaries=not self.donor_details,
        )
        catalog["status"] = "Public visualization · scientific use HOLD"
        if self.donor_details:
            for group in ("contrasts", "profiles", "cell_libraries", "enrichment"):
                catalog[group] = [self.public_metadata(row) for row in catalog[group]]
            if self.paired:
                catalog["paired_links"] = self.public_metadata(catalog["paired_links"])
            catalog["status"] = "Public results · scientific review HOLD"
        self.published_catalog = catalog

    def result(self, route, module, p):
        self.check_selection(route, module, p)
        if route == "catalog":
            return self.published_catalog
        if (
            route == "differential"
            and not self.donor_details
            and p.get("view") in {"design", "heatmap"}
        ):
            return self.group_view(p)
        if route == "paired-links":
            if self.donor_details:
                result = super().result(route, module, p)
            else:
                from downstream.paired_links import COLUMNS, subset

                release, rows = subset(self.cache, p)
                offset, limit = int(p.get("offset", 0)), int(p.get("limit", 50))
                if not 0 <= offset <= 1000000 or not 1 <= limit <= 250:
                    raise ValueError("Invalid pagination")
                end = offset + limit
                result = dict(
                    metadata=release["metadata"],
                    columns=COLUMNS,
                    rows=rows[offset:end],
                    total=len(rows),
                    offset=offset,
                    next_offset=end if end < len(rows) else None,
                )
            result["metadata"] = self.paired_metadata(result["metadata"])
            if self.donor_details:
                result["metadata"] = self.public_metadata(result["metadata"])
            return result
        result = super().result(route, module, p)
        if route == "enrichment":
            result["metadata"] = self.enrichment_metadata(result["metadata"])
            if self.donor_details:
                result["metadata"] = self.public_metadata(result["metadata"])
        elif route == "profile" and self.donor_details:
            result = self.public_metadata(result)
        return result

    @staticmethod
    def public_metadata(record):
        metadata = dict(record, public_access="public")
        if "release_status" in record:
            metadata["archive_release_status"] = record["release_status"]
            metadata["release_status"] = "public"
        original = record.get("scope", "")
        if original == "internal" or original.startswith("Internal "):
            metadata["archive_scope"] = original
            metadata["scope"] = "Public" if original == "internal" else original.removeprefix("Internal ").capitalize()
        return metadata

    @staticmethod
    def enrichment_metadata(record):
        metadata = record.copy()
        for field in ("restriction", "reference_source"):
            if field in metadata and isinstance(metadata[field], str):
                metadata[field] = re.sub(
                    r"(?:/gpfsdata/|cjh/)[A-Za-z0-9_./+-]+",
                    lambda match: Path(match.group()).name,
                    metadata[field],
                )
        return metadata

    @staticmethod
    def paired_metadata(record):
        result = record.copy()
        result["source_sha256"] = {
            Path(name).name: sha for name, sha in record["source_sha256"].items()
        }
        return result

    def group_view(self, params):
        key = params["contrast"]
        model = self.differential.record("ATAC", key)
        design = self.differential.samples(model)
        counts = Counter(sample["group"] for sample in design)
        if params["view"] == "design":
            return dict(
                groups=[dict(group=group, n=n) for group, n in counts.items()],
                method=model["method"],
                restriction=model["restriction"],
                reference=model["reference"],
                comparison=model["comparison"],
                assembly=model["assembly"],
                source_sha256=model["source_sha256"],
                status=model["status"],
            )
        heat = self.differential.heatmap(model)
        groups = {sample["sample"]: sample["group"] for sample in design}
        members = {
            group: [i for i, sample in enumerate(heat["samples"]) if groups[sample] == group]
            for group in counts
            if counts[group] >= 2
        }

        def group_mean(values, indices):
            observed = [values[i] for i in indices if values[i] is not None]
            return fmean(observed) if len(observed) >= 2 else None

        heat["values"] = [
            [group_mean(row, indices) for indices in members.values()] for row in heat["values"]
        ]
        heat["samples"] = [f"{g} (n={counts[g]})" for g in members]
        heat[
            "selection"
        ] += " Each column is the mean within a comparison group. A mean requires at least two observed samples."
        return heat

    def export(self, route, module, p):
        if not self.allow_tsv:
            raise KeyError("Export is not enabled for this release")
        self.check_selection(route, module, p)
        yield from super().export(route, module, p)

    def check_selection(self, route, module, p):
        if module != "ATAC":
            raise KeyError("Module not available on this route")
        if route == "catalog" or (self.paired and route == "paired-links"):
            return
        keys = {
            "differential": ("contrast", "contrasts"),
            "enrichment": ("result", "enrichment_results"),
            "profile": ("library", "profile_libraries"),
            "activity": ("library", "libraries"),
            "markers": ("library", "libraries"),
            "marker_view": ("library", "libraries"),
        }
        if route not in keys:
            raise KeyError("Unknown public analysis route")
        key, allowed = keys[route]
        if p.get(key) not in self.allowed[allowed]:
            raise KeyError("Result is not listed in this release")


class PublicHandler(Handler):
    def do_GET(self):
        # Only the allowed nginx public locations or explicit local stage probes may access this service.
        if self.headers.get("X-MultiSAID-Public") != "1":
            self.send_error(403)
            return
        super().do_GET()

    def do_HEAD(self):
        if self.headers.get("X-MultiSAID-Public") != "1":
            self.send_error(403)
            return
        super().do_HEAD()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("archive", "cache", "native", "scope"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--port", required=True, type=int)
    parser.add_argument("--paired", action="store_true")
    parser.add_argument("--tsv", action="store_true")
    parser.add_argument("--donor-details", action="store_true")
    parser.add_argument("--concurrency", type=int, default=2, choices=range(1, 5))
    args = parser.parse_args()
    service = PublishedAtac(
        args.archive,
        args.cache,
        args.native,
        json.loads(args.scope.read_text()),
        paired=args.paired,
        tsv=args.tsv,
        donor_details=args.donor_details,
        concurrency=args.concurrency,
    )
    with ThreadingHTTPServer(("127.0.0.1", args.port), PublicHandler) as server:
        server.analysis = service
        print("ATAC public projections ready on loopback port", args.port, flush=True)
        server.serve_forever()


if __name__ == "__main__":
    main()
