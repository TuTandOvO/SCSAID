"""Plot verified cell boundaries for the GSE301280 sample GSM9079629.

Requires PyArrow and Pillow. Pass the directory containing the two GEO
Parquet supplements, the public overview-map JSON, and a private output
directory. Run build_spatial_tissue.py --additional on the private result
and public maps to authenticate both released axes.

This sample's morphology TIFF lacks usable OME metadata and complete tiles.
Use only the deposited micron coordinates. No image alignment is inferred.
"""
import argparse
import gzip
import hashlib
import json
import math
from pathlib import Path

import pyarrow as pa
import pyarrow.parquet as pq

from export_cosmx_outlines import inspect_polygon, plot, require

DATASET = 'human:GSE301280:11629-JD-1_C1'
AXIS = '16a7a0d8f1fa289c6a3a5b9c0b65cc6f85b7158f6efb9e57fe47af43fd636211'
GSM = 'GSM9079629'
STEM = GSM + '_11629-JD-1_C1_'
SOURCES = {
    'cells': 'afd880c5220ad83710c6b3a2af55a24b1d97cc045d4c1b61e0af9ec251ce5999',
    'cell_boundaries': '689a0a7c645e979204989ca1ea6db2b77879c87b73cf069a0389ffd109946139',
}


def rows(folder, name, columns):
    path = folder / (STEM + name + '.parquet.gz')
    data = path.read_bytes()
    require(hashlib.sha256(data).hexdigest() == SOURCES[name], path.name)
    table = pq.read_table(pa.BufferReader(gzip.decompress(data)), columns=columns)
    return zip(*(col.to_pylist() for col in table.columns), strict=True)


def registered_centres(folder, axis):
    require(axis['dataset'] == DATASET and axis['axis_key'] == AXIS and
            axis['public_admission'] == 'public' and axis['unit'] == 'micron', 'wrong map')
    cells = {}
    for key, x, y in rows(folder, 'cells', ['cell_id', 'x_centroid', 'y_centroid']):
        require(key not in cells and math.isfinite(x) and math.isfinite(y), 'invalid cell')
        cells[key] = (x, y)
    centres = {}
    for key, x, y in zip(axis['ids'], axis['x'], axis['y'], strict=True):
        # The public overview uses seven significant digits. Retain native
        # precision here for the separate spatially variable gene map.
        require(key in cells and key not in centres and
                all(abs(u - v) <= 0.000501 for u, v in zip((x, y), cells[key])),
                'unverified centre ' + key)
        centres[key] = cells[key]
    require(len(cells) == 10450 and len(centres) == 10126, 'unexpected public selection')
    return centres, {key: i for i, key in enumerate(cells, start=1)}


def supported_outlines(folder, centres, labels):
    vertices = {}
    fields = ['cell_id', 'label_id', 'vertex_x', 'vertex_y']
    for key, i, x, y in rows(folder, 'cell_boundaries', fields):
        require(labels.get(key) == i and math.isfinite(x) and math.isfinite(y),
                'invalid vertex ' + key)
        if key in centres:
            vertices.setdefault(key, []).append((x, y))
    require(vertices.keys() == centres.keys(), 'missing cell boundary')
    polygons = {}
    for key, points in vertices.items():
        require(points[0] == points[-1], 'open cell boundary')
        inside, _ = inspect_polygon(points, centres[key])
        if inside:
            polygons[key] = points
    require(len(polygons) == 10121, 'unexpected outline coverage')
    return polygons


def export(folder, overview, dest):
    with (gzip.open if overview.suffix == '.gz' else open)(overview, 'rt') as stream:
        axis = json.load(stream)
    centres, labels = registered_centres(folder, axis)
    polygons = supported_outlines(folder, centres, labels)
    dest.mkdir(parents=True, exist_ok=True)
    key = hashlib.sha256(DATASET.encode()).hexdigest()[:20]
    # 0.8 display pixels per micron keeps the diagram under 4,096 px wide.
    record = plot(dest / (key + '.webp'), centres, polygons, scale=0.8)
    x, y = zip(*centres.values())
    record.update(key=key, dataset=DATASET, gsm=GSM, source=STEM + 'cell_boundaries.parquet.gz',
                  original=SOURCES['cell_boundaries'], stain='Cell outlines',
                  method=f'{len(polygons):,} of {len(centres):,} cells · no microscopy',
                  coordinate_basis='Xenium segmentation polygons', ids=list(centres), x=x, y=y)
    with gzip.open(dest / (key + '.json.gz'), 'wt') as stream:
        json.dump(record, stream, separators=(',', ':'))
    print(record['method'])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ('folder', 'overview', 'dest'):
        parser.add_argument(arg, type=Path)
    args = parser.parse_args()
    export(args.folder, args.overview, args.dest)
