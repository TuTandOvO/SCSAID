"""Rebuild ATAC v8 source checks for the GSE312129 sample viewer."""
import argparse
import json
from pathlib import Path

import h5py
import numpy as np

from .cicero_fragment_audit import compare_window
from .cicero_hc_inputs import digest, matrix, require, strings
from .paired_rna_readback import audit_library
from .paired_links_build import DIGEST, PAIRED

SOURCES = "4106124991a37d23e8035877da28cc4edea10d9410e6ff408d01ec313b174a1b"
PREFIXES = {
    "GSM9338144": "1939b761cf88dd38f29e9088ea44b5496005374854f84c4f268b54c710e86c6c",
    "GSM9338146": "ba870fba3aeb9d7b504f3c4569ef941da6460749c78c5035d88bfa64888a207a",
    "GSM9338148": "77a159a8d4ed7b41bc2ea0d0cfce1046225f42ccac5994698d94c01e94eb1f5f",
    "GSM9338150": "4939a3c4ebaf283f078afd5fe1c0af088f5d5a3dda00cfb20589cf9ecd817d67",
    "GSM9338152": "c3585dfb78a68f0d66c27c64612cf885fb047ec048366cba2082e4dc8b980149",
    "GSM9338154": "a1c71e3773f158bf8154da3829d42ce02c44d56b611c1e4df56127b48515f2d8",
    "GSM9338156": "98a3434b5a7a50b8d4c16edfd811646627f182c3650694ae1e6901752e2b1030",
    "GSM9338158": "6ec1447fa2d9cb9d64b44a20dec980a84d19537825a171bec0a15f43f867bd45",
    "GSM9338160": "3c91fa8a92130b8ea813f5b532315f38825aeb592c370328cedb561f55fe5e1b",
    "GSM9338162": "d713052f616ace5c3951cd69e7459d97b1fd0ec813ab6646bfd9cc17becef923",
    "GSM9338164": "0c49408fa03c67fe2904cab60aa9217ad4dee6e44746788d7fe43d203b973401",
    "GSM9338166": "caffba13a3030db7bd88c2e3ae85ce4c9a2c9dfe9aec9a5b0cfb1db366e1ce8b",
    "GSM9338168": "4f0fa8a9f74a85c73ca210b15ebc745a4a6a88698cba74517bc25c9236920700",
    "GSM9338170": "b9cecd09934fd663c5d9f62d278cf899a6a3a2510c53e740c55067de1802670e",
}


def summarize(expected, observed):
    require(expected.shape == observed.shape and expected.size, "Invalid count comparison")
    return dict(peaksChecked=expected.shape[1], matrixInsertions=int(expected.sum()),
                fragmentInsertions=int(observed.sum()), higherEntries=int((observed > expected).sum()),
                lowerEntries=int((observed < expected).sum()),
                changedCells=int((observed != expected).any(axis=1).sum()))


def verify_prefix(path, accession):
    require(path.stat().st_size == 2**20 and digest(path) == PREFIXES[accession],
            accession + " fragment prefix drift")


def deposited_counts(root, proof, cells, peaks, prefix, retained):
    """Check all barcodes in the filtered 10x matrix, including those outside ATAC v8."""
    source = root / "geo" / Path(proof["source_multiome_path"]).name
    require(digest(source) == proof["source_multiome_sha256"], "Filtered matrix drift")
    with h5py.File(source, "r") as h:
        m = h["matrix"]
        ids = strings(m["barcodes"])
        take = strings(m["features/feature_type"]) == "Peaks"
        require(len(set(ids)) == len(ids) == proof["source_multiome_barcodes"] and
                np.array_equal(strings(m["features/id"])[take], peaks), "Filtered matrix axes differ")
        x = matrix(m, tuple(m["shape"][:][::-1]))[:, take]
    keep = np.isin(ids, cells)
    expected, actual = compare_window(x, peaks, ids, prefix)
    require(keep.sum() == len(set(cells)) == len(cells) and
            summarize(expected[keep], actual[keep]) == retained, "Retained regional check differs")
    # All fields except peak count are additive across disjoint barcode subsets.
    fields = summarize(expected, actual)
    fields.pop("peaksChecked")
    return dict(geoNuclei=len(ids), geoSha256=proof["source_multiome_sha256"],
                **{"geo" + key[0].upper() + key[1:]: value for key, value in fields.items()})


def collect(root, proof):
    sources = root / "fragment_sources" / "sources.json"
    require(digest(sources) == SOURCES and digest(proof) == DIGEST[PAIRED + "/summary.json"],
            "Unexpected source manifest")
    entries = json.loads(sources.read_text())["libraries"]
    paired = json.loads(proof.read_text())["libraries"]
    by_id = {r["sample"]: r for r in paired}
    require(len(entries) == len(paired) == len(by_id) == len(PREFIXES) and
            {r["source_atac_accession"] for r in entries} == set(PREFIXES) and
            {r["catalog_sample"] for r in entries} == set(by_id), "Incomplete cohort")
    for entry in entries:
        accession, fragment = entry["catalog_sample"], entry["source_atac_accession"]
        prefix = root / "fragment_sources" / (fragment + ".first")
        verify_prefix(prefix, fragment)
        require(entry["canonical_matrix_sha256"] == by_id[accession]["canonical_atac_sha256"],
                "Inconsistent matrix sources")
        full = audit_library(root, by_id[accession])
        native = root / "native" / "human" / "GSE312129" / (accession + ".h5ad")
        with h5py.File(native, "r") as h:
            require(h["uns/multisaid_atac_release/assembly"].asstr()[()] == "hg38", "Wrong assembly")
            cells, peaks = strings(h["obs/source_barcode"]), strings(h["var/_index"])
            x = matrix(h["X"], (len(cells), len(peaks)))
        counts = summarize(*compare_window(x, peaks, cells, prefix))
        del x
        yield dict(matrix=accession, fragments=fragment, label=entry["source_specimen"],
                   retained=full["retained"], nativePeaks=full["native_atac_peaks"],
                   rnaEligible=full["eligible"], producer=full["producer"],
                   sourceSha256=entry["canonical_matrix_sha256"], fragmentPrefixSha256=PREFIXES[fragment],
                   **counts, **deposited_counts(root, by_id[accession], cells, peaks, prefix, counts))


# These SHA-256 values pin the reports produced by the independent full-archive
# replay. A registered library or successful regional check alone is insufficient.
FULL_REPLAYS = {
    "ssc1": "12ff5a42ca368963db1e56925a4a75042e8dbb80443d806d27f69dce9111b3a6",
    "ssc2": "299c4dc3e1678ef15102a56390b33c16fdb4be5c9dfcc993b4e0053c1beecab1",
    "ssc3": "9509c5e1118228ba09f18cd5f21fc4afd9165c61c39a54c9ba8c999f0e2b67fe",
    "ssc8": "3e7f48170b0188f0dffe3a1391b340cbdef98faf7e73d8ea9e14677015f16bb3",
    "ssc10": "72ce4736f1b5ceb280d0567e9930a16041b4281501b364d22b0f7f7fda0cae97",
}


def archive_summary(row, spec, evidence):
    """Expose only source QC, never the fragment matrix or biological results."""
    require((row["matrix"], row["fragments"], row["sourceSha256"], row["retained"],
             row["nativePeaks"], row["producer"]) ==
            (spec.accession, spec.source.split("_")[0], spec.native_sha, *spec.shape, spec.pipeline),
            "Source mismatch in full peak replay")
    require(not any(row[k] for k in ("changedCells", "higherEntries", "lowerEntries")) and
            row["matrixInsertions"] == row["fragmentInsertions"], "Conflicting regional check")
    require(evidence["dataset"] == spec.dataset and evidence["fragment_sha256"] == spec.fragment_sha and
            (evidence["cells"], evidence["peaks"]) == spec.shape and
            evidence["entries_per_matrix"] == row["retained"] * row["nativePeaks"] and
            evidence["insertions"] == spec.insertions and evidence["insertion_nonzero"] == spec.insertion_nnz and
            evidence["scientific_status"] == "HOLD" and evidence["release_eligible"] is False,
            "Invalid full peak replay")
    return dict(allPeakEntries=evidence["entries_per_matrix"], allPeakInsertions=spec.insertions,
                fullFragmentSha256=spec.fragment_sha)


def verified_archives(rows, root, counts):
    from .ssc1_fragment_counts import LIBRARIES, axes
    from .ssc1_fragment_verify import check_totals, matrix as read_matrix, read_counts

    found = set()
    for row in rows:
        key = row["label"].lower()
        if key not in FULL_REPLAYS:
            yield dict(row, allPeakEntries=None, allPeakInsertions=None, fullFragmentSha256=None)
            continue
        require(key not in found, "Repeated full peak replay")
        found.add(key)
        folder = counts if key == "ssc1" else counts / key
        report = folder / "recount.json"
        require(digest(report) == FULL_REPLAYS[key], "Independent full peak replay drift for " + key)
        evidence = json.loads(report.read_bytes())
        spec = LIBRARIES[key]
        summary = archive_summary(row, spec, evidence)
        native = root / "native" / "human" / "GSE312129" / (spec.accession + ".h5ad")
        ids, _, peaks, _ = axes(native, key)
        fragments, receipt = read_counts(native, folder / "counts", key, spec.fragment_sha, ids, peaks)
        insertions = read_matrix(native, ids, peaks)
        require(check_totals(receipt, key, evidence["totals"], fragments, insertions) == evidence,
                "Replay and archived inputs disagree")
        del fragments, insertions
        yield dict(row, **summary)
    require(found == set(FULL_REPLAYS), "Incomplete full peak replay coverage")


def snippet(rows):
    body = ",\n".join("        " + json.dumps(row, separators=(",", ":")) for row in rows)
    return "    const sourceChecks = [\n" + body + "\n    ];"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("proof", type=Path)
    parser.add_argument("--verify-js", type=Path)
    parser.add_argument("--count-root", type=Path, help="Verify pinned whole-archive replays and count matrices")
    parser.add_argument("--native-root", type=Path, help="Verify whole filtered-matrix fragment audits")
    args = parser.parse_args()
    rows = list(collect(args.root, args.proof))
    if args.count_root:
        rows = list(verified_archives(rows, args.root, args.count_root))
    elif args.verify_js:
        parser.error("--verify-js requires --count-root to check the entire snapshot")
    js = snippet(rows)
    if args.native_root:
        from .atac_native_checks import native_snippet
        if not args.count_root:
            parser.error("--native-root requires --count-root")
        js += "\n\n" + native_snippet(rows, args.native_root)
    elif args.verify_js:
        parser.error("--verify-js requires --native-root")
    if args.verify_js:
        content = args.verify_js.read_text()
        require(content.count("const sourceChecks =") == 1 and js in content, "Viewer check drift")
    else:
        print(js)
