"""Plot the deposited segmentation for the public GSE314158 skin map.

Pass the directory of GEO supplements, the public overview-map JSON, and a
private output directory. Give that directory and the overview directory to
build_spatial_tissue.py --additional. Requires Pillow with lossless WebP.

Only the public QC-passing centres are eligible. Keep every centre for ROI
selection even where an outline is missing or does not enclose its centre.
The result is a diagram of submitted cell boundaries without microscopy.
"""
import argparse
import csv
import gzip
import hashlib
import json
import math
from pathlib import Path
from statistics import median

from PIL import Image, ImageDraw

STEM = 'GSE314158_Cx009_S1_TMA2_CJ_6k_CSPI_Sk_250606'
DATASET = 'human:GSE314158:CosMx_TMA2'
AXIS = '5175e634d8008e18218a4f00d8f9cf47c5306dd3f140a487178f99263bfc5bca'
UM_PER_PIXEL = 0.120280945  # physical_qc.py, from the deposited areas
SOURCES = {
    '_metadata_file': '2fb6661b229179267be7d21081cf899120860138b036e5af5f38955540c4d299',
    '_fov_positions_file': '490307b8f806d0ea4a1913059a17a85d64bdfaf3b1e01279bc889559166ad97d',
    '-polygons': 'd3fdfb3f0ce4f249413fa51dc34415f2ac2279787bb7f8d28502bfd5fc299789',
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def rows(folder, suffix):
    path = folder / (STEM + suffix + '.csv.gz')
    require(hashlib.sha256(path.read_bytes()).hexdigest() == SOURCES[suffix], path.name)
    with gzip.open(path, 'rt') as f:
        yield from csv.DictReader(f)


def global_xy(row, origins, prefix=''):
    x0, y0 = origins[row['fov']]
    x, y = (int(row[prefix + a + '_local_px']) for a in ('XY' if prefix else 'xy'))
    pos = tuple(int(row[prefix + a + '_global_px']) for a in ('XY' if prefix else 'xy'))
    require(0 <= x < 4256 and 0 <= y < 4256 and pos == (x0 + x, y0 - y),
            'field coordinates disagree')
    return pos


def registered_centres(folder, axis):
    require(axis['dataset'] == DATASET and axis['axis_key'] == AXIS and
            axis['public_admission'] == 'public' and axis['unit'] == 'source_global_pixels',
            'wrong public map')
    centres = {}
    for key, fov, x, y in zip(axis['ids'], axis['fov'], axis['x'], axis['y'], strict=True):
        require(key not in centres and key.split(':')[0] == fov, 'ambiguous ID')
        centres[key] = (x, y)
    require(len(centres) == 42581 and len(set(axis['fov'])) == 116, 'unexpected public selection')

    origins = {}
    for row in rows(folder, '_fov_positions_file'):
        field = row['FOV']
        px = tuple(int(row[a + '_global_px']) for a in 'xy')
        um = tuple(float(row[a + '_global_mm']) * 1000 for a in 'xy')
        require(field not in origins and all(abs(p * UM_PER_PIXEL - u) <= UM_PER_PIXEL / 2
                                             for p, u in zip(px, um)), 'field origin')
        origins[field] = px
    seen = set()
    for row in rows(folder, '_metadata_file'):
        key = row['fov'] + ':' + row['cell_ID']
        if key in centres:
            require(key not in seen and row['qcCellsPassed'] == 'TRUE' and
                    row['cell'] == row['cell_id'] == 'c_2_' + key.replace(':', '_') and
                    global_xy(row, origins, 'Center') == centres[key], 'unverified centre ' + key)
            seen.add(key)
    require(seen == centres.keys(), 'missing cell metadata')
    return centres, origins


def inspect_polygon(poly, centre):
    """Return point containment and distance to the polygon area centroid."""
    x, y = centre
    inside = False
    area2 = cx = cy = 0
    for (u, v), (a, b) in zip(poly, poly[1:] + poly[:1]):
        if (v > y) != (b > y) and x < u + (a - u) * (y - v) / (b - v):
            inside = not inside
        cross = u * b - a * v
        area2 += cross
        cx += (u + a) * cross
        cy += (v + b) * cross
    require(len(poly) >= 3 and area2 != 0, 'degenerate polygon')
    return inside, math.dist(centre, (cx / (3 * area2), cy / (3 * area2)))


def supported_outlines(folder, centres, origins):
    vertices = {}
    for row in rows(folder, '-polygons'):
        key = row['fov'] + ':' + row['cellID']
        if key in centres:
            require(row['cell'] == 'c_2_' + key.replace(':', '_'), 'polygon ID ' + key)
            vertices.setdefault(key, []).append(global_xy(row, origins))
    accepted, offsets = {}, []
    for key, poly in vertices.items():
        inside, offset = inspect_polygon(poly, centres[key])
        if inside:
            accepted[key] = poly
            offsets.append(offset)
    require(centres.keys() - vertices.keys() == {'113:1'} and len(accepted) == 42499,
            'unexpected outline coverage')
    print(f'{len(centres)} verified centres, {len(accepted)} supported outlines, '
          f'{len(vertices) - len(accepted)} centres outside their polygon, '
          f'{len(centres) - len(vertices)} missing polygon')
    print(f'Included centroid offsets in source pixels, median {median(offsets):.3f}, '
          f'max {max(offsets):.3f}')
    return accepted


def plot(dest, centres, polygons, *, scale=1 / 20):
    # Uniform native axes with a margin for negative global Y coordinates.
    # Plot boundaries in neutral ink. Intensity encodes no assay value.
    pad = 16
    lo, hi = [], []
    for i in range(2):
        values = [p[i] for p in centres.values()]
        values.extend(p[i] for poly in polygons.values() for p in poly)
        lo.append(math.floor(min(values) * scale) - pad)
        hi.append(math.ceil(max(values) * scale) + pad)
    w, h = hi[0] - lo[0], hi[1] - lo[1]
    canvas = Image.new('L', (w * 2, h * 2), 255)
    draw = ImageDraw.Draw(canvas)
    for poly in polygons.values():
        points = [(int((x * scale - lo[0]) * 2), int((y * scale - lo[1]) * 2))
                  for x, y in poly]
        draw.polygon(points, fill=157, outline=35)
    canvas = canvas.resize((w, h), Image.Resampling.BOX)
    canvas.save(dest, 'WEBP', lossless=True)
    with Image.open(dest) as check:
        require(check.size == canvas.size and check.convert('L').tobytes() == canvas.tobytes(),
                'WebP changed diagram')
    return dict(width=w, height=h, scale=scale, offsetX=-lo[0], offsetY=-lo[1],
                preview=hashlib.sha256(dest.read_bytes()).hexdigest())


def export(folder, overview, dest):
    with (gzip.open if overview.suffix == '.gz' else open)(overview, 'rt') as stream:
        axis = json.load(stream)
    centres, origins = registered_centres(folder, axis)
    outlines = supported_outlines(folder, centres, origins)
    dest.mkdir(parents=True, exist_ok=True)
    key = hashlib.sha256(DATASET.encode()).hexdigest()[:20]
    record = plot(dest / (key + '.webp'), centres, outlines)
    record.update(key=key, dataset=DATASET, source=STEM + '-polygons.csv.gz',
                  original=SOURCES['-polygons'], stain='Cell outlines',
                  method=f'{len(outlines):,} of {len(centres):,} cells · no microscopy',
                  coordinate_basis='CosMx segmentation polygons',
                  ids=axis['ids'], x=axis['x'], y=axis['y'])
    with gzip.open(dest / (key + '.json.gz'), 'wt') as stream:
        json.dump(record, stream, separators=(',', ':'))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ('folder', 'overview', 'dest'):
        parser.add_argument(arg, type=Path)
    args = parser.parse_args()
    export(args.folder, args.overview, args.dest)
