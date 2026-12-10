"""Check every ATAC evidence file and a page from every live matrix against its source H5AD."""

import argparse
import csv
import hashlib
import json
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode, urlsplit
from urllib.request import urlopen

import h5py
import numpy as np

try:
    import hdf5plugin
except ImportError:
    pass


def call(origin, params):
    with urlopen(origin + "/api/atac/matrix?" + urlencode(params), timeout=20) as response:
        return json.load(response)


def verify(root, assets, origin):
    catalog = json.loads((assets / "catalog.json").read_text())
    assert hashlib.sha256((root / "manifest.tsv").read_bytes()).hexdigest() == catalog["manifestSha256"]
    with (root / "manifest.tsv").open() as stream:
        source = list(csv.DictReader(stream, delimiter="\t"))
    assert len(source) == len(catalog["samples"]) == 66
    total_cells = metrics = previews = native_pages = 0
    for num, row in enumerate(source):
        key = ":".join((row["species"], row["gse"], row["sample"]))
        listing = catalog["samples"][key]
        target = assets / listing["file"]
        assert listing["sha256"] == hashlib.sha256(target.read_bytes()).hexdigest()
        e = json.loads(target.read_text())
        assert key == e["id"] and e["sourceSha256"] == row["source_sha256"]
        file = root / "data" / row["species"] / row["gse"] / row["sample"] / "analysis_ready.h5ad"
        with h5py.File(file, "r") as h:
            x = h["X"]
            cells, peaks = map(int, x.attrs["shape"])
            assert (cells, peaks) == (e["cells"], e["peaks"])
            obsids = h["obs"][h["obs"].attrs["_index"]].asstr()
            varids = h["var"][h["var"].attrs["_index"]].asstr()
            m = e["matrix"]
            assert obsids[m["cellIndices"]].tolist() == m["cells"]
            actual_peaks = [varids[i] for i in m["peakIndices"]]
            assert actual_peaks == [r["peak"] for r in m["rows"]]

            def assert_window(cell_indices, feature_indices, rows):
                want = np.asarray([r["values"] for r in rows], dtype=np.int64).reshape(
                    len(rows), len(cell_indices)
                )
                for col, i in enumerate(cell_indices):
                    left = int(x["indptr"][i])
                    right = int(x["indptr"][i + 1])
                    ix = x["indices"][left:right]
                    val = x["data"][left:right]
                    counts = np.zeros(peaks, dtype=np.int64)
                    np.add.at(counts, ix, val)
                    np.testing.assert_array_equal(counts[feature_indices], want[:, col])
                    if "total_peak_counts" in h["obs"]:
                        assert int(np.sum(counts)) == int(h["obs"]["total_peak_counts"][i]), (key, i)

            assert_window(m["cellIndices"], m["peakIndices"], m["rows"])
            previews += len(m["cells"]) * len(m["rows"])
            for metric in e["qc"]:
                v = h["obs"][metric["field"]][:]
                v = np.sort(v[np.isfinite(v)])
                assert metric["n"] == len(v) and metric["missing"] == cells - len(v)
                for p, k in zip((0, 0.25, 0.5, 0.75, 1), ("min", "q1", "median", "q3", "max")):
                    loc = (len(v) - 1) * p
                    lo, hi = int(np.floor(loc)), int(np.ceil(loc))
                    native = float(v[lo]) + (float(v[hi]) - float(v[lo])) * (loc - lo)
                    assert np.isclose(native, metric[k]), (key, metric["field"], p)
                for j, b in enumerate(metric["bins"]):
                    stop = np.searchsorted(
                        v, b["hi"], side="right" if j + 1 == len(metric["bins"]) else "left"
                    )
                    assert int(stop - np.searchsorted(v, b["lo"])) == b["n"]
                metrics += 1
            if origin:
                row_start = m["cellIndices"][5]
                col_start = m["peakIndices"][0]
                params = {"dataset": key, "cell_offset": row_start, "peak_offset": col_start}
                if num % 12 == 0:
                    params = {"dataset": key, "cell": obsids[row_start], "peak": varids[col_start]}
                page = call(origin, params)
                assert page["id"] == key and (page["cells"], page["peaks"]) == (cells, peaks)
                assert (page["cellOffset"], page["peakOffset"]) == (row_start, col_start)
                end_cell = min(row_start + 12, cells)
                end_peak = min(col_start + 24, peaks)
                assert obsids[row_start:end_cell].tolist() == page["cellIds"]
                assert varids[col_start:end_peak].tolist() == [r["peak"] for r in page["rows"]]
                assert_window(
                    list(range(row_start, end_cell)), list(range(col_start, end_peak)), page["rows"]
                )
                last = call(origin, {"dataset": key, "cell_offset": cells - 1, "peak_offset": peaks - 1})
                assert last["cellIds"] == [obsids[cells - 1]] and len(last["rows"]) == 1
                assert last["nextPeakOffset"] is None and last["nextCellOffset"] is None
                native_pages += 2
            total_cells += cells
    if origin:
        for params, status in [
            ({"dataset": key, "cell": "missing-cell-id"}, 404),
            ({"dataset": key, "peak_offset": -1}, 400),
            ({"dataset": "missing-id"}, 404),
            ({"dataset": key, "peak_offset": 0, "peak": "x"}, 400),
        ]:
            try:
                call(origin, params)
            except HTTPError as error:
                assert error.code == status
            else:
                raise AssertionError(params)
    print(
        f"{len(source)} libraries, {total_cells:,} retained cells, {metrics} native QC distributions; "
        f"{previews:,} preview values and {native_pages} bounded live pages verified."
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("root", type=Path)
    cli.add_argument("assets", type=Path)
    cli.add_argument("--origin")
    args = cli.parse_args()
    if args.origin and urlsplit(args.origin).hostname not in ("127.0.0.1", "localhost", "skin-multisaid.com"):
        cli.error("Use the local or public MultiSAID origin")
    verify(args.root, args.assets, args.origin)
