"""Read raw GSE312129 Multiome RNA independently of the stored paired RNA layers."""
import argparse
import csv
import hashlib
import json
import math
import re
from pathlib import Path

import h5py
import numpy as np

if __package__:
    from .cicero_hc_inputs import digest, matrix, require, strings
    from .paired_links_build import DIGEST, DONOR_RELEASE, PAIRED
else:
    from cicero_hc_inputs import digest, matrix, require, strings
    from paired_links_build import DIGEST, DONOR_RELEASE, PAIRED

# Identity mapping used by the published 20261214-v1 eight-gene viewer.
GENES = {
    "COL1A1": "ENSG00000108821", "COL1A2": "ENSG00000164692", "KRT14": "ENSG00000186847",
    "KRT5": "ENSG00000186081", "KRT10": "ENSG00000186395", "IVL": "ENSG00000163207",
    "ACTA2": "ENSG00000107796", "DCN": "ENSG00000011465",
}


def rna_summary(counts, ids, names, genes):
    """Counts are all RNA features of retained ATAC cells in ATAC row order."""
    require(counts.shape[1] == len(ids) == len(names) and len(set(ids)) == len(ids),
            "Duplicate or mismatched RNA features")
    require(counts.has_canonical_format and counts.dtype.kind in "ui" and np.all(counts.data > 0),
            "Expected canonical sparse RNA counts")
    index = {ident: j for j, ident in enumerate(ids)}
    require(all(ident in index and names[index[ident]] == gene for gene, ident in genes.items()),
            "Missing or discordant panel gene")
    mitochondrial = [i for i, name in enumerate(names) if name.startswith("MT-")]
    require(mitochondrial, "Missing mitochondrial feature axis")
    depth = counts.sum(axis=1, dtype=np.int64).A1
    detected = counts.getnnz(axis=1)
    mito = counts[:, mitochondrial].sum(axis=1, dtype=np.int64).A1
    # Strict boundary. Compare integer counts so exactly 15% never passes.
    keep = (depth >= 500) & (detected >= 200) & (mito * 100 < depth * 15)
    features = [index[ident] for ident in genes.values()]
    totals = counts[:, features][keep].sum(axis=0, dtype=np.int64).A1
    return keep, dict(cells=int(keep.sum()), retained=len(keep),
                      rna_library=int(depth[keep].sum()), rna_counts=dict(zip(genes, totals.tolist())),
                      rna_median_umis=float(np.median(depth)), rna_median_detected_genes=float(np.median(detected)))


def compare_sample(sample, proof, observed):
    require(sample.get("gex_gsm") == proof["sample"] and sample.get("rna_sha256") == proof["paired_matrix_sha256"],
            "Candidate uses a different RNA source")
    for name in ("cells", "retained", "rna_library"):
        require(type(sample.get(name)) is int and sample[name] == observed[name], "Candidate mismatch in " + name)
    counts = sample.get("rna_counts")
    require(isinstance(counts, dict) and all(type(v) is int for v in counts.values()) and
            counts == observed["rna_counts"], "Candidate RNA counts disagree")


AGGREGATE = "271e16f35c0047279682c4cc6d02562e0c428936e2ef6f4eb0b1f48b59ba1ac6"


def published_regions(published, rows):
    # Match by identity, never by row order or rounded presentation values.
    pairs = {(r["gene"], r["region"]): r for r in rows}
    require(len(pairs) == len(rows) == len(published) > 0, "Incomplete or duplicate tested pairs")
    seen, coordinates = set(), {}
    for row in published:
        key = row["gene"], row["region"]
        require(key in pairs and key not in seen, "Wrong published pair")
        seen.add(key)
        other = pairs[key]
        require(all(row[field] == other[field] for field in ("chr", "start", "end", "distance_tss")) and
                all(math.isclose(row[field], other[field], rel_tol=0, abs_tol=1e-10)
                    for field in ("rho", "p", "fdr", "loo_min", "loo_max")), "Published statistics differ")
        coord = f"{row['chr']}:{row['start']}-{row['end']}"
        require(coordinates.setdefault(row["region"], coord) == coord, "Ambiguous cCRE")
    require(len(set(coordinates.values())) == len(coordinates), "Duplicated cCRE interval")
    return coordinates


def compare_common(h, tags, keep, coordinates, sample):
    """Use the independently reconstructed RNA mask and sum each CSR row once."""
    require(np.array_equal(strings(h["obs/_index"]), tags) and len(tags) == len(keep) and
            len(set(tags)) == len(tags), "Common matrix barcode mismatch")
    columns = strings(h["var/_index"])
    select = {coord: k for k, coord in enumerate(coordinates.values())}
    target = np.fromiter((select.get(coord, -1) for coord in columns), dtype=np.int64)
    require(np.array_equal(np.sort(target[target >= 0]), np.arange(len(coordinates))),
            "Missing or duplicate target interval")
    x = h["X"]
    require(x.attrs["encoding-type"] == "csr_matrix" and
            tuple(x.attrs["shape"]) == (len(tags), len(columns)), "Unexpected common matrix")
    ptr = x["indptr"][:].astype(np.int64)
    require(len(ptr) == len(tags)+1 and ptr[0] == 0 and (np.diff(ptr) >= 0).all() and
            ptr[-1] == len(x["data"]) == len(x["indices"]), "Invalid common row pointers")
    depth = h["obs/ccre_insertions"][:]
    require(len(depth) == len(tags), "Wrong cCRE depth axis")
    counts = np.zeros(len(coordinates), dtype=np.int64)
    total = 0
    for first in range(0, len(tags), 128):
        last = min(len(tags), first + 128)
        block = slice(ptr[first], ptr[last])
        values, indices = x["data"][block], x["indices"][block]
        require(indices.dtype.kind in "ui" and ((indices >= 0) & (indices < len(columns))).all() and
                np.all(np.isfinite(values)) and np.all(values >= 0) and np.all(values == np.floor(values)),
                "Bad cCRE counts or indices")
        for i in range(first, last):
            row = slice(ptr[i] - ptr[first], ptr[i+1] - ptr[first])
            cols, data = indices[row], values[row].astype(np.int64)
            require(len(np.unique(cols)) == len(cols), "Duplicate cCRE within a cell")
            n = int(data.sum())
            require(n == depth[i], "Wrong cCRE depth")
            if keep[i]:
                total += n
                local = target[cols]
                take = local >= 0
                counts[local[take]] += data[take]
    require(type(sample["atac_library"]) is int and total == sample["atac_library"] > 0, "Wrong ATAC denominator")
    for name, count in zip(coordinates, counts):
        value = sample["atac_counts"].get(name)
        require(type(value) is int and value == count, "Common cCRE count mismatch")


def audit_library(root, proof, sample=None, common=None):
    accession = proof["sample"]
    native = root / "native" / "human" / "GSE312129" / (accession + ".h5ad")
    source = root / "geo" / Path(proof["source_multiome_path"]).name
    require(digest(native) == proof["canonical_atac_sha256"] and digest(source) == proof["source_multiome_sha256"],
            accession + " input checksum mismatch")
    with h5py.File(native, "r") as h:
        barcodes, peaks = strings(h["obs/source_barcode"]), strings(h["var/_index"])
        require(np.array_equal(strings(h["obs/_index"]), [accession+"::"+b for b in barcodes]) and
                len(barcodes) == proof["matched_retained_atac_cells"] and len(peaks) == proof["source_atac_features"] and
                h["X"].attrs["encoding-type"] == "csr_matrix", "Native identity or axis mismatch")
        observed = matrix(h["X"], (len(barcodes), len(peaks)))
    # The pinned cases and controls span multiple Cell Ranger ARC versions.
    # Verify the format and every retained count directly in the same H5 read.
    with h5py.File(source, "r") as h:
        producer = str(h.attrs["software_version"])
        require(re.fullmatch(r"cellranger-arc-2[.]0[.][0-9]+", producer) and h.attrs["version"] == 2,
                "Unexpected 10x matrix format")
        m = h["matrix"]
        native_ids = strings(m["barcodes"])
        columns = {bc: i for i, bc in enumerate(native_ids)}
        require(len(columns) == len(native_ids) == proof["source_multiome_barcodes"] and
                len(set(barcodes)) == len(barcodes) and all(bc in columns for bc in barcodes),
                "GEO barcode mismatch")
        types = strings(m["features/feature_type"])
        rna, atac = types == "Gene Expression", types == "Peaks"
        require(np.all(rna | atac) and np.all(strings(m["features/genome"])[atac] == "GRCh38") and
                np.array_equal(strings(m["features/id"])[atac], peaks) and
                np.array_equal(strings(m["features/interval"])[atac], peaks), "GEO peak mismatch")
        require(int(rna.sum()) == proof["source_rna_features"] and
                np.all(strings(m["features/genome"])[rna] == "GRCh38"), "Unexpected RNA axis")
        ids, names = strings(m["features/id"])[rna], strings(m["features/name"])[rna]
        # The feature-by-barcode CSC arrays are also the transpose's CSR arrays.
        x = matrix(m, tuple(m["shape"][:][::-1]))
        paired = x[[columns[bc] for bc in barcodes]]
        require((paired[:, atac] != observed).nnz == 0, "GEO peak counts disagree")
        del x, observed
        retained = paired[:, rna]
        keep, summary = rna_summary(retained, ids, names, GENES)
    require(summary["cells"] == proof["rna_depth_and_mito_pass_cells"] and
            all(summary[k] == proof[k] for k in ("rna_median_umis", "rna_median_detected_genes")),
            accession + " RNA quality checks differ from the release")
    if sample is not None:
        compare_sample(sample, proof, summary)
    if common:
        donor, coordinates = common
        require(sample is not None and all(sample[k] == donor[k] for k in ("donor", "condition", "atac_gsm")) and
                sample["atac_sha256"] == donor["common_sha256"], "Wrong ATAC sample mapping")
        filename = Path(donor["common_matrix"])
        require(digest(filename) == donor["common_sha256"], "Common matrix checksum changed")
        with h5py.File(filename, "r") as h:
            compare_common(h, [accession+"::"+b for b in barcodes], keep, coordinates, sample)
    # Keep donor counts and individual barcodes out of the report.
    payload = json.dumps(summary, sort_keys=True, separators=(",", ":")).encode()
    return dict(sample=accession, producer=producer, retained=len(barcodes), eligible=summary["cells"],
                native_atac_peaks=len(peaks), rna_features=len(ids), panel_genes=len(GENES),
                eligible_axis_sha256=hashlib.sha256("\n".join(barcodes[keep]).encode()).hexdigest(),
                summary_sha256=hashlib.sha256(payload).hexdigest(), candidate_rna_checked=sample is not None)


def candidate_samples(candidate, accessions):
    meta = candidate["metadata"]
    require(meta["study"] == "GSE312129" and meta["assembly"] == "GRCh38" and
            meta["gene_ids"] == GENES and meta["scientific_status"] == "HOLD" and
            meta["release_eligible"] is False and meta["cells"] == 39493 and meta["donors"] == 14,
            "Expected the internal GSE312129 eight-gene candidate")
    samples = {s["gex_gsm"]: s for s in candidate["samples"]}
    require(len(candidate["samples"]) == len(samples) == 14 and set(samples) == accessions,
            "Duplicate or missing candidate libraries")
    return samples


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inputs", type=Path)
    parser.add_argument("proof", type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--candidate", type=Path, help="Compare the internal candidate across all 14 donors")
    mode.add_argument("--sample", action="append", help="Diagnostic only. May be repeated.")
    parser.add_argument("--donor-map", type=Path, help="Frozen donors.tsv. Requires --candidate and --aggregate")
    parser.add_argument("--aggregate", type=Path, help="Published eight-gene atac.json. Requires --donor-map")
    args = parser.parse_args()
    if bool(args.donor_map) != bool(args.aggregate) or (args.donor_map and not args.candidate):
        parser.error("Use --donor-map and --aggregate together with --candidate")
    require(digest(args.proof) == DIGEST[PAIRED+"/summary.json"], "Unexpected pairing receipt")
    libraries = json.loads(args.proof.read_text())["libraries"]
    ids = {r["sample"] for r in libraries}
    require(len(ids) == len(libraries) == 14, "Wrong cohort")
    wanted = set(args.sample or ids)
    require(wanted and wanted <= ids, "Unknown accession")
    data = json.loads(args.candidate.read_bytes()) if args.candidate else None
    candidate = candidate_samples(data, ids) if args.candidate else {}
    common = {}
    if args.donor_map:
        require(digest(args.donor_map) == DIGEST[DONOR_RELEASE] and digest(args.aggregate) == AGGREGATE,
                "Unexpected donor map or public aggregate")
        with args.donor_map.open() as f:
            donors = list(csv.DictReader(f, delimiter="\t"))
        require(len(donors) == 14 and {d["gex_gsm"] for d in donors} == ids, "Donor axis mismatch")
        coordinates = published_regions(json.loads(args.aggregate.read_bytes())["rows"], data["rows"])
        common = {d["gex_gsm"]: (d, coordinates) for d in donors}
    checks = [audit_library(args.inputs, r, candidate.get(r["sample"]), common.get(r["sample"]))
              for r in libraries if r["sample"] in wanted]
    total, eligible = sum(c["retained"] for c in checks), sum(c["eligible"] for c in checks)
    if not args.sample:
        require((total, eligible) == (56853, 39493), "Unexpected QC totals")
    print(json.dumps(dict(study="GSE312129", scientific_status="HOLD", release_eligible=False,
                          scope="diagnostic" if args.sample else "all_libraries",
                          retained=total, eligible=eligible, checks=checks,
                          candidate_sha256=digest(args.candidate) if args.candidate else None,
                          common_ccre_checked=bool(common), tested_ccres=len(coordinates) if common else None), indent=2))


if __name__ == "__main__":
    main()
