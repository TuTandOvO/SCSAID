"""Project the sealed TSS matrices onto bounded genomic-order heatmaps offline."""

import argparse
import hashlib
from pathlib import Path

import h5py
import numpy as np

from .mirror import LocalArchive
from .profiles import Profiles, HEAT_POSITIONS, read_table


def prepare(root, output, module):
    output.mkdir(parents=True, exist_ok=False)
    verification = LocalArchive(root)
    profiles = Profiles(root, verification.require)
    bins = (np.array(HEAT_POSITIONS) + 3000) // 50
    gene_indexes = {}
    receipt = []
    for meta in profiles.catalog(module):
        build = meta["build"]
        if build not in gene_indexes:
            table = root / "tss" / (build + ".genes.tsv")
            verification.require([table])
            genes = read_table(table)
            gene_indexes[build] = (
                [r["gene_id"] for r in genes],
                np.array([r["type"] == "protein_coding" for r in genes]),
            )
        ids, coding = gene_indexes[build]
        source = root / "tss/demo3kb" / module / (meta["version"] + ".h5")
        verification.require([source])
        with h5py.File(source, "r") as h:
            if h["gene_id"].asstr()[:].tolist() != ids or list(h["left_bp"][:]) != list(
                range(-3050, 3050, 50)
            ):
                raise ValueError("TSS axes differ from the gene annotation or 50-bp source grid")
            if module == "ATAC":
                counts = h["insertions"][:]
                assert h.attrs["denominator"] > 0
                signal = (
                    (counts[:, bins].astype(float) + counts[:, bins + 1]) * 1e6 / h.attrs["denominator"]
                )
            else:
                coverage = h["covered_bp"][:]
                means = np.nan_to_num(h["mean_CPM"][:])
                weights = coverage[:, bins].astype(float) + coverage[:, bins + 1]
                total = (
                    means[:, bins].astype(float) * coverage[:, bins]
                    + means[:, bins + 1].astype(float) * coverage[:, bins + 1]
                )
                signal = np.divide(total, weights, where=weights > 0, out=np.full(total.shape, np.nan))
        results = {
            "positions": HEAT_POSITIONS,
            "source_sha256": verification.hashes[source.relative_to(root).as_posix()],
        }
        for key, indices in (("all", np.arange(len(ids))), ("coding", np.flatnonzero(coding))):
            blocks = np.array_split(indices, 40)
            values, measured, sizes = [], [], []
            for block in blocks:
                z = signal[block]
                n = np.isfinite(z).sum(axis=0)
                values.append(np.divide(np.nansum(z, axis=0), n, where=n > 0, out=np.full(n.shape, np.nan)))
                measured.append(n)
                sizes.append(len(block))
            results[key + "_values"] = values
            results[key + "_measured"] = measured
            results[key + "_sizes"] = sizes
            # Independently check that the blocks recover the entire measured gene mean.
            n = np.sum(measured, axis=0)
            summed = np.nansum(np.asarray(values) * measured, axis=0)
            np.testing.assert_allclose(
                summed[n > 0] / n[n > 0],
                np.nansum(signal[indices], axis=0)[n > 0] / n[n > 0],
                rtol=1e-11,
                atol=1e-12,
            )
        name = meta["version"] + ".npz"
        np.savez_compressed(output / name, **results)
        receipt.append(hashlib.sha256((output / name).read_bytes()).hexdigest() + "  " + name)
    (output / "SHA256SUMS").write_text("\n".join(receipt) + "\n")
    print(module, "preferred matrices verified and heatmaps built:", len(receipt))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("root", type=Path)
    p.add_argument("output", type=Path)
    p.add_argument("module", choices=("ATAC", "Histone"))
    a = p.parse_args()
    prepare(a.root, a.output, a.module)
