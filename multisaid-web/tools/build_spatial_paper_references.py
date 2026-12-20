#!/usr/bin/env python3
"""Extract ten published H&E panels as lossless reference figures, offline.

Run "python3 build_spatial_paper_references.py PDF_DIR OUTPUT" to build and
append "--verify" to check the manifest, WebPs and decoded pixels against the
source PDFs. Requires Poppler pdftoppm and libwebp cwebp/dwebp. The reference
build used Poppler 26.02.0 and libwebp 1.5.0. Rasterizers can vary by version.

These images are publication excerpts. Do not use them as spatial overlays.
"""

import argparse
from dataclasses import dataclass
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import tempfile


@dataclass(frozen=True)
class Paper:
    accession: str
    pmc: str
    filename: str
    size: int
    digest: str
    width: int
    height: int
    species: str = "mouse"

    @property
    def url(self):
        return f"https://pmc-oa-opendata.s3.amazonaws.com/{self.pmc}.1/{self.filename}"


# PDF pins from the original download receipts. No network access is needed.
JCI = Paper(
    "GSE278431",
    "PMC11910212",
    "jci-135-172595-s008.pdf",
    51786919,
    "61009de659ec39a85170984b58c4915af51fd72d9a915edf98bdca1153f9ae00",
    2659,
    3760,
)
EMT = Paper(
    "GSE286129",
    "PMC13144478",
    "12276_2026_1692_MOESM1_ESM.pdf",
    45714834,
    "1293f7be3b91876840f437ac33212aa3cc1b04c27aecdec38ebcea5bf74f1656",
    2970,
    4200,
)

ACNE = Paper(
    "GSE301280",
    "PMC12892907",
    "jciinsight-11-198021-s115.pdf",
    9061162,
    "bf9d2e769221c943534bf7d9167a6dcca2cd6a9d6fcb650f731e51d465348f47",
    4981,
    5000,
    "human",
)

# 4x the 940 px, 1050 px and 1250 px page previews. Each clip is [x0,y0,x1,y1),
# measured from the top left of the entire rendered page. S14 D and F share
# a boundary with black cluster plots. Column 1499 can blend with the left
# plot, so the first pure H&E column is 1500. The row breaks follow the
# visible pixel seams of the stacked rasters, without duplicating a row.
# S8a and S9d are bounded by white gutters except the S9d/S9e seam at 1486.
# Keep all markings within each panel. The faint S9d scale bar remains in place.
# S5A and S5B retain the panel letters, rectangle and both original bars.
PANELS = [
    (JCI, 14, "RLKO1", "GSM8546224", "S14D row 1", (1500, 1072, 2603, 1410)),
    (JCI, 14, "RLKO2", "GSM8546225", "S14D row 2", (1500, 1410, 2603, 1749)),
    (JCI, 14, "RLKO3", "GSM8546226", "S14D row 3", (1500, 1749, 2603, 2089)),
    (JCI, 14, "WT1", "GSM8546227", "S14F row 1", (1500, 2192, 2603, 2530)),
    (JCI, 14, "WT2", "GSM8546228", "S14F row 2", (1500, 2530, 2603, 2869)),
    (JCI, 14, "WT3", "GSM8546229", "S14F row 3", (1500, 2869, 2603, 3209)),
    (EMT, 9, "E18_reseg", "GSM8718496", "S8a", (376, 441, 1481, 1109)),
    (EMT, 10, "PD2_reseg", "GSM8718497", "S9d", (384, 1299, 1486, 1967)),
    (ACNE, 7, "11629-JD-1_B3_Pustule", "GSM9079620", "S5A", (45, 70, 1975, 1787)),
    (ACNE, 7, "11629-JD-1_B3_Pustule", "GSM9079620", "S5B", (2068, 70, 4785, 1787)),
]


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def verify_sources(source, panels):
    receipts = source / "receipts.json"
    records = (
        json.loads(receipts.read_text(encoding="utf-8")) if receipts.is_file() else None
    )
    for paper in dict.fromkeys(p[0] for p in panels):
        path = source / paper.filename
        require(
            path.stat().st_size == paper.size
            and sha256(path.read_bytes()).hexdigest() == paper.digest,
            f"Incorrect source bytes for {paper.filename}",
        )
        if records is not None:
            rows = [r for r in records if r["filename"] == paper.filename]
            require(
                len(rows) == 1
                and rows[0]["sha256"] == paper.digest
                and rows[0]["bytes"] == paper.size
                and rows[0]["url"] == paper.url
                and rows[0]["accession"] == paper.accession,
                f"Unexpected receipt for {paper.filename}",
            )


def read_rgb(path, w, h):
    """Read the binary P6 output produced by pdftoppm or dwebp."""
    with path.open("rb") as stream:
        require(stream.readline().strip() == b"P6", "Expected binary RGB")
        require(
            tuple(map(int, stream.readline().split())) == (w, h), "Wrong dimensions"
        )
        require(stream.readline().strip() == b"255", "Expected 8-bit channels")
        rgb = stream.read()
    require(len(rgb) == w * h * 3, "Truncated RGB output")
    return rgb


def check_pixels(image, raster, stride, clip, scratch):
    x0, y0, x1, y1 = clip
    decoded = scratch / "decoded.ppm"
    subprocess.run(["dwebp", "-quiet", image, "-ppm", "-o", decoded], check=True)
    rgb = read_rgb(decoded, x1 - x0, y1 - y0)
    row_size = 3 * (x1 - x0)
    # Compare the decoded WebP to the corresponding bytes of a fresh, full
    # page render. Never rely on equality to the intermediate clipped PNG.
    for i, y in enumerate(range(y0, y1)):
        start = (y * stride + x0) * 3
        require(
            rgb[i * row_size : (i + 1) * row_size] == raster[start : start + row_size],
            f"Pixel mismatch in {image.name}, page row {y}",
        )
    return sha256(rgb).hexdigest()


def run(source, output, verify, study=None):
    panels = [p for p in PANELS if study is None or p[0].accession == study]
    require(panels, "No matching study")
    verify_sources(source, panels)
    manifest = output / "references.json"
    if verify:
        known = json.loads(manifest.read_text(encoding="utf-8"))
        require(
            isinstance(known, list) and len(known) == len(panels),
            f"Expected {len(panels)} references",
        )
    else:
        output.mkdir(parents=True, exist_ok=True)
    rows = []
    previous = None
    with tempfile.TemporaryDirectory(dir=output.parent) as work:
        scratch = Path(work)
        for idx, (paper, page, name, gsm, figure, clip) in enumerate(panels):
            x0, y0, x1, y1 = clip
            require(
                0 <= x0 < x1 <= paper.width and 0 <= y0 < y1 <= paper.height,
                f"Clip outside page for {name}",
            )
            width, height = x1 - x0, y1 - y0
            pdf = source / paper.filename
            command = [
                "pdftoppm",
                "-singlefile",
                "-f",
                str(page),
                "-l",
                str(page),
                "-scale-to",
                str(paper.height),
            ]
            if previous != (paper, page):
                subprocess.run([*command, pdf, scratch / "page"], check=True)
                raster = read_rgb(scratch / "page.ppm", paper.width, paper.height)
                previous = (paper, page)
            if verify:
                key = known[idx]["file"]
                require(
                    len(key) == 64 and all(c in "0123456789abcdef" for c in key),
                    f"Invalid digest for {name}",
                )
                image = output / (key + ".webp")
            else:
                subprocess.run(
                    [
                        *command,
                        "-png",
                        "-x",
                        str(x0),
                        "-y",
                        str(y0),
                        "-W",
                        str(width),
                        "-H",
                        str(height),
                        pdf,
                        scratch / "panel",
                    ],
                    check=True,
                )
                image = scratch / f"panel-{idx}.webp"
                subprocess.run(
                    [
                        "cwebp",
                        "-quiet",
                        "-lossless",
                        "-exact",
                        "-m",
                        "6",
                        scratch / "panel.png",
                        "-o",
                        image,
                    ],
                    check=True,
                )
            data = image.read_bytes()
            require(
                data[:4] == b"RIFF" and data[8:16] == b"WEBPVP8L",
                f"Expected lossless WebP for {name}",
            )
            digest = sha256(data).hexdigest()
            pixels = check_pixels(image, raster, paper.width, clip, scratch)
            rows.append(
                dict(
                    dataset=f"{paper.species}:{paper.accession}:{name}",
                    gsm=gsm,
                    figure=figure,
                    pmc=paper.pmc,
                    page=page,
                    file=digest,
                    width=width,
                    height=height,
                    sha256=digest,
                    rgbSha256=pixels,
                    bytes=len(data),
                    clip=list(clip),
                    sourceURL=paper.url,
                    sourceSha256=paper.digest,
                )
            )
            print(f"{name} {figure} {width}x{height} {digest}", flush=True)
        require(len({r["file"] for r in rows}) == len(panels), "Duplicate panel")
        if verify:
            require(rows == known, "Manifest differs from checked source and output")
        else:
            for idx, row in enumerate(rows):
                (scratch / f"panel-{idx}.webp").replace(
                    output / (row["file"] + ".webp")
                )
            result = scratch / manifest.name
            result.write_text(json.dumps(rows, indent=2) + "\n", encoding="utf-8")
            result.replace(manifest)
    print(f"Verified {len(panels)} published panel crops against the PDF page pixels.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, metavar="PDF_DIR")
    parser.add_argument("output", type=Path, metavar="OUTPUT")
    parser.add_argument(
        "--verify", action="store_true", help="Check a previously built export"
    )
    parser.add_argument(
        "--study",
        choices=sorted(set(p[0].accession for p in PANELS)),
        help="Build or verify this study only",
    )
    args = parser.parse_args()
    run(args.source.resolve(), args.output.resolve(), args.verify, args.study)
