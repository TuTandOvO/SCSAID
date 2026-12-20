#!/usr/bin/env python3
"""Reproduce and check the reviewed A03388F1 ssDNA layer in the existing outline frame.

Read the original GEO gzip and the exact source axes. Output only the reviewed
WebP, derived index and aggregate checks to a separate directory. See
spatial/REGISTRATION.md for the coordinate convention and evidence limits.
"""
import argparse
import csv
import gzip
import hashlib
import io
import json
from pathlib import Path
import subprocess

import cv2 as cv
import numpy as np
from scipy.ndimage import map_coordinates
import tifffile

from build_spatial_tissue import require
from export_stereo_outlines import AXIS, DATASET, DIGEST


def digest(data):
    return hashlib.sha256(data).hexdigest()


def source_image(path, r):
    require(path.name == r["source"] and digest(path.read_bytes()) == r["original"], "wrong scan")
    raw = gzip.decompress(path.read_bytes())
    require(digest(raw) == r["tiff"], "changed TIFF")
    with tifffile.TiffFile(io.BytesIO(raw)) as slide:
        page = slide.pages[0]
        require(
            len(slide.pages) == 1
            and page.dtype == np.uint8
            and page.shape == (r["sourceHeight"], r["sourceWidth"]),
            "wrong scan dimensions",
        )
        meta = json.loads(page.description)
        require(
            meta["bgi.ChipNo"] == r["chip"] == "A03388F1" and float(meta["Scale"]) == r["pitch"],
            "wrong chip or scale",
        )
        return page.asarray(maxworkers=2)


def coordinates(cells, borders, overview, r):
    h, b = np.load(cells, allow_pickle=False), np.load(borders, allow_pickle=False)
    require(digest(b.tobytes() + h.tobytes()) == DIGEST, "changed cellBin tables")
    with gzip.open(overview, "rt") as src:
        axis = json.load(src)
    require(
        axis["dataset"] == r["dataset"] == DATASET
        and axis["axis_key"] == r["axis"] == AXIS
        and axis["public_admission"] == "public"
        and axis["unit"].startswith("cell-bin centroid in native chip steps (1 step = 0.5 µm)"),
        "wrong public axis",
    )
    require(
        len(h) == r["count"]
        and axis["ids"] == list(map(str, h["id"]))
        and np.array_equal(h["id"], np.arange(len(h)))
        and all(np.array_equal(h[c], axis[c]) for c in "xy"),
        "observation mismatch",
    )
    return np.column_stack([h["x"], h["y"]]).astype(float)


def sample(a, A, b, w=3746, h=4036):
    # Average nine sub-samples centered on each public grid pixel.
    out = np.empty((h, w), dtype="uint8")
    xs = np.arange(w, dtype="f") + 0.5
    for top in range(0, h, 192):
        bottom = min(h, top + 192)
        ys = np.arange(top, bottom, dtype="f") + 0.5
        z = np.zeros((len(ys), w), "u2")
        for dx in [-1 / 3, 0, 1 / 3]:
            for dy in [-1 / 3, 0, 1 / 3]:
                x = (xs + 1386 + dx) / 0.32
                y = (ys + 2346 + dy) / 0.32
                u = (x * A[0, 0])[None, :] + (y * A[1, 0])[:, None] + b[0]
                v = (x * A[0, 1])[None, :] + (y * A[1, 1])[:, None] + b[1]
                z += cv.remap(a, u.astype("f"), v.astype("f"), cv.INTER_LINEAR)
        out[top:bottom] = ((z + 4) // 9).astype("uint8")
    return np.rint(np.sqrt(np.maximum(out.astype("f") - 2.0, 0.0) * 253.0)).astype("uint8")


def assess(im, points, mask):
    pix = points * 0.32 + np.array([-1386, -2346]) - 0.5
    require(np.all(pix >= 9) and np.all(pix + 9 < np.array(im.shape[::-1])), "test point out of bounds")
    keys = (points[:, 0] // 512 + 100 * (points[:, 1] // 512)).astype("i")
    tiles, idx, count = np.unique(keys[mask], return_inverse=True, return_counts=True)
    idx = idx.ravel()
    response = np.empty((17, 17, len(tiles)))
    for y in range(-8, 9):
        for x in range(-8, 9):
            strength = map_coordinates(im, (pix[mask] + [x, y]).T[::-1], order=1, output="d")
            response[y + 8, x + 8] = np.bincount(idx, weights=strength) / count
    iy, ix = np.indices((17, 17))
    stats = []
    for k, t in enumerate(tiles):
        if count[k] < 15:
            continue
        c = response[:, :, k]
        v, u = np.unravel_index(c.argmax(), c.shape)
        require(0 < v < 16 and 0 < u < 16, "unstable patch maximum")
        peak = c[v, u]
        require(
            c[v, u - 1] + c[v, u + 1] < 2 * peak and c[v - 1, u] + c[v + 1, u] < 2 * peak,
            "ambiguous peak",
        )
        dx = u - 8 + 0.5 * (c[v, u - 1] - c[v, u + 1]) / (c[v, u - 1] + c[v, u + 1] - 2 * peak)
        dy = v - 8 + 0.5 * (c[v - 1, u] - c[v + 1, u]) / (c[v - 1, u] + c[v + 1, u] - 2 * peak)
        other = c[(iy - v) ** 2 + (ix - u) ** 2 >= 4**2].max()
        stats.append(
            dict(
                column=t % 100,
                row=t // 100,
                n=count[k],
                zero=round(c[8, 8], 4),
                peak=round(peak, 4),
                secondary=round(other, 4),
                dx=round(dx, 4),
                dy=round(dy, 4),
                distance_um=round(np.hypot(dx, dy) * 0.5 / 0.32, 4),
            )
        )
    return stats


def run(args):
    cv.setNumThreads(1)
    r = json.loads((Path(__file__).resolve().parents[1] / "spatial/stereo_ssdna.json").read_text())
    index = json.loads(args.initial.read_text().split("Object.freeze(", 1)[1].rsplit(");", 1)[0])
    entry = index[DATASET]
    require(
        entry["file"] == r["outlines"]
        and entry["axes"] == [AXIS]
        and entry["basis"] == r["basis"]
        and entry["stain"] == "Cell outlines"
        and entry["gsm"] == "GSM9256713"
        and "dapi" not in entry
        and entry.get("ssDNA", r["preview"]) == r["preview"]
        and "scaleY" not in entry
        and [entry[k] for k in ("width", "height", "scale", "offsetX", "offsetY")]
        == [r[k] for k in ("width", "height", "scale", "offsetX", "offsetY")]
        == [3746, 4036, 0.32, -1386, -2346],
        "wrong reference frame",
    )
    points = coordinates(args.cells, args.borders, args.overview, r)
    matrix = np.asarray(r["matrix"], dtype=float)
    linear, offset = matrix[:, :2].T, matrix[:, 2]
    centers = points @ linear + offset
    require(
        np.all(centers >= 0) and np.all(centers < [r["sourceWidth"], r["sourceHeight"]]),
        "center outside scan",
    )
    plane = sample(source_image(args.scan, r), linear, offset)
    require(digest(plane.tobytes()) == r["pixels"], "resampled pixels differ")
    pgm = b"P5\n3746 4036\n255\n" + plane.tobytes()
    data = subprocess.check_output(
        ["cwebp", "-quiet", "-m", "6", "-q", "89", "-metadata", "none", "-o", "-", "--", "-"], input=pgm
    )
    require(digest(data) == r["preview"] and data[8:16] == b"WEBPVP8 ", "changed WebP")
    im = cv.imdecode(np.frombuffer(data, dtype="u1"), cv.IMREAD_GRAYSCALE)
    require(im.shape == (r["height"], r["width"]), "wrong decoded frame")
    test = np.arange(len(points)) % 3 == 0
    rows = assess(im, points, test)
    distances = [row["distance_um"] for row in rows]
    require(
        test.sum() == r["testCenters"]
        and len(rows) == r["patchCount"]
        and sum(row["n"] for row in rows) == r["patchCenters"]
        and all(row["peak"] > 1.1 * row["secondary"] for row in rows)
        and round(float(np.percentile(distances, 95)), 2) == r["error95"]
        and max(distances) < r["displayPitch"],
        "unverified patch alignment",
    )
    entry.update(
        ssDNA=r["preview"],
        ssError95=r["error95"],
        method="68,156 of 68,159 adjusted bins · estimated ssDNA alignment",
    )
    args.dest.mkdir(exist_ok=True, parents=True)
    (args.dest / (r["preview"] + ".webp")).write_bytes(data)
    with (args.dest / "display-checks.tsv").open("w") as stream:
        writer = csv.DictWriter(stream, list(rows[0]), delimiter="\t", lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    (args.dest / "spatial-histology-index.js").write_text(
        "// Generated by tools/build_spatial_tissue.py, tools/register_xenium_he.py and "
        "tools/register_stereo_ssdna.py from verified public axes.\n"
        "window.STTissueIndex = Object.freeze("
        + json.dumps(index, sort_keys=True, separators=(",", ":"))
        + ");\n"
    )
    print(DATASET, len(points), "positions,", len(rows), "held-out tiles, p95", r["error95"], "µm")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ("scan", "cells", "borders", "overview", "initial", "dest"):
        parser.add_argument(arg, type=Path)
    run(parser.parse_args())
