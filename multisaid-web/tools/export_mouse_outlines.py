"""Plot public mouse Xenium segmentation as a fallback while microscopy is unavailable.

Run with the directory of GEO supplements, directory of overview-map JSON
responses, a private output folder and only the sample accessions needing
the fallback. Requires NumPy, PyArrow and Pillow. Pass the output to
build_spatial_tissue.py --additional for the final public registration.

GSE320484 supplies cell boundaries. GSE295061 only supplies nuclear outlines.
ROI selection always uses original cell centres. A cell centre need not be
inside its nucleus. Both are measured in µm in the same top-left coordinate
system. These simplified polygons are for display only.
https://www.10xgenomics.com/support/software/xenium-onboard-analysis/latest/analysis/outputs/xoa-output-understanding-outputs
"""
import argparse
import csv
import gzip
import hashlib
import itertools
import json
import math
from pathlib import Path

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq

from export_cosmx_outlines import inspect_polygon, plot, require

# GEO source stem, study, cell count, boundary count, public axis key,
# compressed cells.csv.gz SHA-256 and compressed boundary SHA-256.
SOURCES = {
    'GSM8941357': ('GSM8941357_WT', 'GSE295061', 40102, 40102,
        '9f1e390d08bafab5581b1a38d4a0d6d9bc84765278aefb153cf86d5044403ca5',
        'ab436a7e1ae4ca6d514db3b42a3dbd833dd0ed4d24ae0510af6d5cb5db8ecf9d',
        '39575316497aad5c562090bf8819df33359a1b5ed9150a0b4b69fb1fa552d59d'),
    'GSM8941358': ('GSM8941358_Utx-cKO', 'GSE295061', 52052, 52052,
        '7e6caf8c6fc78efd99b7f385c6e35a8f03c478e8fd39dd45ca9e7b6898f01ea5',
        '9a5d0e83dc406bf059fdaaddb40c1c83de47361d498ccaa49f5fd2e750143e1e',
        '4703d850f7299e468a78bf2501cce0e6a1731c9f462bb2b69605fb7ba9983785'),
    'GSM9544115': ('GSM9544115_B0095', 'GSE320484', 120324, 120277,
        'a5c9c47c3671e4ceeabbb1a4874feb8d304a87aa0dcecca8769b77ce3b476584',
        'e06257804d46bfef19da69e29363078f7adab285c00a2bd69b939ebf2a042b0f',
        '06c8aaae69f89db3c0dabbf56ee57dca2f91f1967f5284bdf25ca1e2ef2c82fb'),
    'GSM9544116': ('GSM9544116_B0098', 'GSE320484', 70346, 70310,
        'fd29140dea76da5ca0d9c498775f2abeeccf5e87a3f797049750b800e6c08cb0',
        '29410ce127d4c8c823b0102b6a827f8b512b539cbea0eadd0c511c264a5bd6db',
        'fdaf8660fe5357327d76c1fa29ff9e3eda724b1affb4497709cc85f73b480955'),
    'GSM9712817': ('GSM9712817_B0095_IMQ', 'GSE320484', 108447, 108403,
        '0138e768d289e390f7d4eb7499e5be0459302152e9b1a0449b8701e9aa571e6c',
        '5359c39c5b41ddc6d01b4839d1f3bfff091b4ae6ffc9b26be20b66e9376edd2a',
        '6dfbee3c08520417f16ce34cb6a991d6453a702a23ff3dbd725a7f7782d3fabd'),
    'GSM9712818': ('GSM9712818_B0098_IMQ', 'GSE320484', 102681, 102642,
        '2035745c11b8e86e6edd9f56f635c8941469cd26e798fa3d2dc25d9eb819132b',
        'a4d973a867971a5a8a5c64aba3bd9529b655509677ab0ff978569a2a06fe448d',
        'c3c898b1a88071fac318c2b8d2226cd01bbea34c2cca00dd783d2d8c5e40dddc'),
}


def vertices(path, nuclear):
    fields = ['cell_id', 'vertex_x', 'vertex_y', 'label_id']
    if nuclear:
        with gzip.open(path, 'rt') as stream:
            reader = csv.reader(stream)
            require(next(reader) == fields, 'nucleus boundary schema')
            for key, x, y, label in reader:
                yield key, float(x), float(y), int(label)
    else:
        reader = pq.ParquetFile(pa.BufferReader(gzip.decompress(path.read_bytes())))
        for batch in reader.iter_batches(batch_size=10000, columns=fields):
            yield from zip(*(col.to_pylist() for col in batch.columns), strict=True)


def registered_centres(path, axis, nuclear):
    cells = {}
    with gzip.open(path, 'rt') as stream:
        for i, row in enumerate(csv.DictReader(stream), 1):
            key = row['cell_id']
            centre = float(row['x_centroid']), float(row['y_centroid'])
            area = float(row['cell_area'])
            require(key not in cells and all(map(math.isfinite, centre)) and area > 0, 'cell metadata')
            if nuclear:
                require(0 < float(row['nucleus_area']) <= area, 'invalid nuclear area')
                area = float(row['nucleus_area'])
            cells[key] = i, centre, area
    centres = {}
    for key, x, y in zip(axis['ids'], axis['x'], axis['y'], strict=True):
        # The overview rounds to seven significant digits, up to 0.005 µm
        # at this slide extent. Preserve the full submitted cell centres.
        require(key not in centres and key in cells and
                max(abs(x - cells[key][1][0]), abs(y - cells[key][1][1])) <= 0.005001,
                'unverified centre ' + key)
        centres[key] = cells[key][1]
    return cells, centres


def supported_outlines(path, cells, centres, nuclear):
    polygons = {}
    seen = set()
    areas = []
    for key, group in itertools.groupby(vertices(path, nuclear), key=lambda row: row[0]):
        require(key in cells and key not in seen, 'polygon ID mismatch')
        seen.add(key)
        label, centre, source_area = cells[key]
        points = []
        for _, x, y, i in group:
            require(label == i and math.isfinite(x) and math.isfinite(y), 'unverified vertex')
            points.append((x, y))
        if key not in centres:
            continue
        require(len(points) >= 4 and points[0] == points[-1], 'open polygon')
        inside, _ = inspect_polygon(points, centre)
        # Compare the area of each simplified polygon to the matching
        # source area field. Nuclear and whole-cell areas are distinct.
        area = abs(sum(u * b - v * a for (u, v), (a, b) in zip(points, points[1:]))) / 2
        areas.append((area, source_area))
        if nuclear or inside:
            polygons[key] = points
    require(seen == cells.keys(), 'boundary set differs from cell table')
    correlation = np.corrcoef(np.asarray(areas).T)[0, 1]
    require(correlation > .999, 'submitted and simplified areas disagree')
    print(path.name, 'area correlation', correlation)
    return polygons


def export(folder, public, dest, gsm):
    stem, study, count, supported, revision, cell_hash, boundary_hash = SOURCES[gsm]
    dataset = f'mouse:{study}:{gsm}'
    native = public / (dataset.replace(':', '_') + '-overview-map.json')
    if native.exists():
        axis = json.loads(native.read_bytes())
    else:
        with gzip.open(str(native) + '.gz') as f:
            axis = json.load(f)
    require(axis['dataset'] == dataset and axis['axis_key'] == revision and
            axis['unit'] == 'Xenium centroid coordinates (micrometers)' and
            axis['public_admission'] == 'public' and len(axis['ids']) == count, 'wrong public map')
    nuclear = study == 'GSE295061'
    source = folder / (stem + '_cells.csv.gz')
    boundary = folder / (stem + ('_nucleus_boundaries.csv.gz' if nuclear else '_cell_boundaries.parquet.gz'))
    for path, expected in ((source, cell_hash), (boundary, boundary_hash)):
        require(hashlib.sha256(path.read_bytes()).hexdigest() == expected, path.name)
    cells, centres = registered_centres(source, axis, nuclear)
    polygons = supported_outlines(boundary, cells, centres, nuclear)
    require(len(polygons) == supported, 'unexpected outline coverage')
    key = hashlib.sha256(dataset.encode()).hexdigest()[:20]
    dest.mkdir(parents=True, exist_ok=True)
    record = plot(dest / (key + '.webp'), centres, polygons, scale=0.33 if nuclear else 0.34)
    x, y = zip(*centres.values())
    record.update(key=key, dataset=dataset, gsm=gsm, source=boundary.name, original=boundary_hash,
                  stain='Nuclear outlines' if nuclear else 'Cell outlines',
                  method=(f'{supported:,} of {count:,} nuclei · no microscopy' if nuclear else
                          f'{supported:,} of {count:,} cells · no microscopy'),
                  coordinate_basis='Xenium nuclear boundaries' if nuclear else 'Xenium cell boundaries',
                  ids=list(centres), x=x, y=y)
    with gzip.open(dest / (key + '.json.gz'), 'wt') as stream:
        json.dump(record, stream, separators=(',', ':'))
    print(gsm, record['method'])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ('folder', 'public', 'dest'):
        parser.add_argument(arg, type=Path)
    parser.add_argument('gsm', choices=SOURCES, nargs='+')
    args = parser.parse_args()
    for gsm in args.gsm:
        export(args.folder, args.public, args.dest, gsm)
