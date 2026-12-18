"""Render submitted Baysor outlines for two MERFISH regions without DAPI.

Use the BioImage Archive S-BIAD2376 Files/ root, a directory of public
*-overview-map.json.gz responses, and a private output directory. Supply
that directory and the public directory to build_spatial_tissue.py
--additional. Requires PyArrow, Shapely 2, NumPy and Pillow with WebP.
"""
import argparse
import csv
import gzip
import hashlib
import json
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
import pyarrow.parquet as pq
import shapely

BATCH = '202405111530_D077--6-12--05112024_VMSC02301'
# Source sample IDs from Zenodo 16795569 merfish.integrated_annotated.h5ad.
# Frozen against the BIA Cell metadata and Cell polygons files, in that order.
REGIONS = {
    4: ('D077_SKIN_NS_S11_R01', 6315,
        'a32e7e961ec523259e08f185d14d5e861c11dda44f07ef20dade168ad2c588a0',
        '55ee9a9bb3f841a2f11823cc4f34d7ae7d512d49b070f4d60d4fa0a83e9d2d0d',
        '0c82236dc97758e37918f3bbba7d6395a023a071fe3f8d80f6607a3c8287f71c'),
    5: ('D077_SKIN_NS_S07_R02', 4897,
        '639a403578092a8b24bd208cc41747347a991990bb9a7acf915da23fdc3fd263',
        '7bb3f1baf7f617c6f8fe83b348de699a238db300540679b749eaf196824bc97f',
        '0767ae1195bf721e6d93d0e1acfa46a088f6cf5ca2bceb6dd7b99c105ef2b35f'),
}


def require(condition, error):
    if not condition:
        raise ValueError(error)


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read_outlines(metadata, parquet, axis):
    # Preserve 19-digit EntityIDs as decimal strings. No float or spatial join.
    with metadata.open(newline='') as f:
        rows = {}
        for row in csv.DictReader(f):
            key = row['EntityID']
            require(key not in rows, 'duplicate metadata ID')
            rows[key] = row
    keys = axis['ids']
    require(len(keys) == len(set(keys)) and set(keys) <= rows.keys(), 'cell ID mismatch')
    for a in 'xy':
        require([float(format(float(rows[k]['center_' + a]), '.7g')) for k in keys] == axis[a],
                'source centres differ from public coordinates at API precision')
    # The source repeats a single 2D geometry at all eight z levels. Enforce
    # that invariant rather than selecting an arbitrary plane or fusing cells.
    table = pq.read_table(parquet, columns=['EntityID', 'ZIndex', 'ZLevel', 'Type', 'Geometry'])
    shapes, planes = {}, {}
    for row in table.to_pylist():
        key, z, wkb = str(row['EntityID']), row['ZIndex'], row['Geometry']
        require(row['Type'] == 'cell' and z in range(8) and row['ZLevel'] == 1.5 * (z + 1),
                'unexpected cell plane')
        require(z not in planes.setdefault(key, set()) and wkb == shapes.setdefault(key, wkb),
                'duplicate or inconsistent z-plane')
        planes[key].add(z)
    require(shapes.keys() == rows.keys() and all(len(z) == 8 for z in planes.values()),
            'missing outlines or planes')
    polygons = shapely.from_wkb([shapes[k] for k in keys])
    require(shapely.is_valid(polygons).all() and (shapely.area(polygons) > 0).all(),
            'invalid cell geometry')
    expected = np.array([[float(rows[k][a]) for a in ('min_x', 'min_y', 'max_x', 'max_y')]
                         for k in keys])
    require(np.array_equal(shapely.bounds(polygons), expected), 'cell bounds mismatch')
    centres = shapely.points([[float(rows[k]['center_' + a]) for a in 'xy'] for k in keys])
    offset = shapely.distance(centres, shapely.centroid(polygons))
    require(offset.max() < 1e-8, 'unverified polygon centroid')
    # A concave cell can have its centroid outside the polygon. Keep such
    # public points selectable but omit the corresponding outline.
    covered = shapely.covers(polygons, centres) & shapely.covers(
        polygons, shapely.points(axis['x'], axis['y']))
    excluded = {keys[i] for i in np.flatnonzero(~covered)}
    require(excluded == ({'1577516500000005423'} if axis['dataset'].endswith('S11_R01') else set()),
            'unexpected centres outside outlines')
    print(f"{axis['dataset']} {len(keys)} centres, {covered.sum()} outlines, "
          f"{len(excluded)} excluded. Maximum centroid offset {offset.max():.3g} µm.")
    return polygons[covered]


def plot(path, polygons, axis):
    # Native X/Y in microns. All parts are drawn, including disjoint components.
    scale = .75
    x0, y0, x1, y1 = shapely.total_bounds(polygons)
    left = math.floor(min(x0, min(axis['x'])) * scale) - 16
    top = math.floor(min(y0, min(axis['y'])) * scale) - 16
    w = math.ceil(max(x1, max(axis['x'])) * scale) + 16 - left
    h = math.ceil(max(y1, max(axis['y'])) * scale) + 16 - top
    canvas = Image.new('L', (w * 2, h * 2), 255)
    draw = ImageDraw.Draw(canvas)
    for part in shapely.get_parts(polygons):
        require(part.geom_type == 'Polygon' and not part.interiors, 'unexpected geometry')
        vertices = [(int((x * scale - left) * 2), int((y * scale - top) * 2))
                    for x, y in part.exterior.coords]
        draw.polygon(vertices, fill=157, outline=35)
    canvas = canvas.resize((w, h), Image.Resampling.BOX)
    canvas.save(path, 'WEBP', lossless=True)
    with Image.open(path) as check:
        require(check.size == canvas.size and check.convert('L').tobytes() == canvas.tobytes(),
                'WebP changed diagram')
    return dict(width=w, height=h, scale=scale, offsetX=-left, offsetY=-top, preview=sha256(path))


def export(root, public, dest):
    dest.mkdir(parents=True, exist_ok=True)
    for region, (name, n, axis_key, meta_sha, poly_sha) in REGIONS.items():
        dataset = 'human:S-BIAD2376:' + name
        rel = Path('nsatlas/merfish') / BATCH / f'region_{region}'
        metadata = root / rel / 'baysor_cell_metadata.csv'
        parquet = root / rel / 'baysor_micron_space.parquet'
        require(sha256(metadata) == meta_sha and sha256(parquet) == poly_sha,
                'BIA source mismatch')
        with gzip.open(public / (dataset.replace(':', '_') + '-overview-map.json.gz')) as f:
            axis = json.load(f)
        require(axis['dataset'] == dataset and axis['public_admission'] == 'public' and
                axis['axis_key'] == axis_key and len(axis['ids']) == n, 'wrong public map')
        outlines = read_outlines(metadata, parquet, axis)
        key = hashlib.sha256(dataset.encode()).hexdigest()[:20]
        record = plot(dest / (key + '.webp'), outlines, axis)
        record.update(key=key, dataset=dataset, source=parquet.relative_to(root).as_posix(),
                      region=f'{BATCH}_region_{region}', original=poly_sha, stain='Cell outlines',
                      method=f'{len(outlines):,} of {n:,} cells · no microscopy',
                      coordinate_basis='MERFISH segmentation polygons',
                      ids=axis['ids'], x=axis['x'], y=axis['y'])
        with gzip.open(dest / (key + '.json.gz'), 'wt') as stream:
            json.dump(record, stream, separators=(',', ':'))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ('root', 'public', 'dest'):
        parser.add_argument(arg, type=Path)
    args = parser.parse_args()
    export(args.root, args.public, args.dest)
