"""Plot submitted adjusted cell-bin boundaries for GSM9256713.

Pass the public GEO adjusted.cellbin.gef, public overview-map JSON and a
private output directory. Requires h5py, NumPy and Pillow. Verify this
result with build_spatial_tissue.py --additional and the public maps.

The STOmics SAW File Format Manual defines cellBorder as relative vertex
coordinates in the same chip units as each cell centre.
https://cdn-newfile.stomics.tech/Stereo-seq_Analysis_Workflow_File_Format_A4.2.pdf#page=15
No transform to the separate ssDNA scan is assumed.
"""
import argparse
import gzip
import hashlib
import json
from pathlib import Path

import h5py
import numpy as np

from export_cosmx_outlines import inspect_polygon, plot, require

DATASET = 'mouse:GSE308952:GSM9256713'
AXIS = '23895bdbb4ffc47178410533fa1e30b395355efe89d2e8480cdc7750342e1f68'
GSM = 'GSM9256713'
SOURCE = GSM + '_A03388F1.adjusted.cellbin.gef'
# Only these two uncompressed GEF datasets are used. Check their exact
# contiguous bytes, in file order (offsets 6144 through 10638947).
DIGEST = '4d7f74cb77f23dca9e7728a75be106e8bfac7d73a98005848348e40473d75799'


def registered_centres(gef, axis):
    require(axis['dataset'] == DATASET and axis['axis_key'] == AXIS and
            axis['public_admission'] == 'public' and
            axis['unit'].startswith('cell-bin centroid in native chip steps (1 step = 0.5 µm)'),
            'wrong map or units')
    require(gef.attrs['sn'] == 'A03388F1' and gef.attrs['resolution'].item() == 500,
            'wrong chip or resolution')
    borders = gef['cellBin/cellBorder'][:]
    cells = gef['cellBin/cell'][:]
    require(hashlib.sha256(borders.tobytes() + cells.tobytes()).hexdigest() == DIGEST,
            'changed GEF input')
    require(borders.shape == (68159, 32, 2) and cells.shape == (68159,) and
            np.array_equal(cells['id'], np.arange(len(cells))) and
            axis['ids'] == list(map(str, cells['id'])) and
            all(np.array_equal(cells[a], axis[a]) for a in 'xy'), 'axes disagree')
    centres = dict(zip(axis['ids'], zip(axis['x'], axis['y'])))
    return centres, borders


def supported_outlines(centres, borders):
    # Ignore only trailing int16 padding. A cell centre exactly on an
    # edge is inside the closed polygon, including on a stored vertex.
    valid = borders[:, :, 0] != 32767
    require(np.array_equal(valid, borders[:, :, 1] != 32767) and
            not (valid[:, 1:] & ~valid[:, :-1]).any(), 'invalid polygon padding')
    polygons = {}
    for (key, (x, y)), row, mask in zip(centres.items(), borders, valid, strict=True):
        offsets = row[mask].tolist()
        inside, _ = inspect_polygon(offsets, (0, 0))
        on_edge = any(u * b == v * a and u * a + v * b <= 0
                      for (u, v), (a, b) in zip(offsets, offsets[1:] + offsets[:1]))
        if inside or on_edge:
            polygons[key] = [(x + dx, y + dy) for dx, dy in offsets]
    require(centres.keys() - polygons.keys() == {'24206', '33358', '64269'},
            'unexpected boundary coverage')
    return polygons


def export(gef, axis, dest):
    centres, borders = registered_centres(gef, axis)
    polygons = supported_outlines(centres, borders)
    dest.mkdir(parents=True, exist_ok=True)
    key = hashlib.sha256(DATASET.encode()).hexdigest()[:20]
    record = plot(dest / (key + '.webp'), centres, polygons, scale=0.32)
    record.update(key=key, dataset=DATASET, gsm=GSM,
                  source=SOURCE + '#cellBin/{cellBorder,cell}', original=DIGEST,
                  stain='Cell outlines', coordinate_basis='Adjusted Stereo-seq cell-bin boundaries',
                  method=f'{len(polygons):,} of {len(centres):,} adjusted bins · no microscopy',
                  ids=axis['ids'], x=axis['x'], y=axis['y'])
    with gzip.open(dest / (key + '.json.gz'), 'wt') as stream:
        json.dump(record, stream, separators=(',', ':'))
    print(record['method'])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ('gef', 'overview', 'dest'):
        parser.add_argument(arg, type=Path)
    args = parser.parse_args()
    with (gzip.open if args.overview.suffix == '.gz' else open)(args.overview, 'rt') as f:
        axis = json.load(f)
    with h5py.File(args.gef, 'r') as gef:
        export(gef, axis, args.dest)
