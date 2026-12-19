"""Register the ten released GSE312932 color scans on their existing DAPI axes.

Extract once on the data host, then reproduce the reviewed global affine fit and
validate all rendered WebPs before writing an updated index. See REGISTRATION.md.
"""
import argparse
from collections import defaultdict
import csv
import gzip
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile

import cv2 as cv
import numpy as np

from build_spatial_tissue import coordinates, require


def digest(data):
    return hashlib.sha256(data).hexdigest()


def extract(src, dest, receipt, number):
    import tifffile
    from PIL import Image

    gsm = 'GSM' + str(9357154 + number)
    prefix = gsm + '_SSc' + str(number)
    name = prefix + ('_0041183' if number <= 5 else '_0041181') + '.ome.tif.gz'
    require(receipt['slide'] == name, 'Color slide mismatch')
    region = [1, 3, 6, 7, 11, 15, 20, 22, 23, 24][number - 1]
    with gzip.open(src/gsm/(prefix + '_experiment.xenium.gz')) as f:
        require(json.load(f)['region_name'] == 'DOD_' + str(region), 'Region mismatch')
    # Reading to EOF also checks gzip integrity. Never rely on the color slide
    # pixel pitch in the OME header. Three slides have inconsistent unit tags.
    checksum = hashlib.sha256()
    with tempfile.TemporaryFile(dir=dest) as raw:
        with gzip.open(src/gsm/name) as f:
            while chunk := f.read(1 << 22):
                checksum.update(chunk)
                raw.write(chunk)
        require(checksum.hexdigest() == receipt['ome'], 'Uncompressed slide checksum')
        raw.seek(0)
        with tifffile.TiffFile(raw, name='source.ome.tif', is_ome=False) as scan:
            h, w = scan.pages[0].shape
            require(len(scan.pages) == 3 and all(p.shape == (h, w) for p in scan.pages), name)
            layers = [p.pages[2] for p in scan.pages]
            require(all(p.shape == (h//8, w//8) and p.dtype == np.uint8 for p in layers), name)
            rgb = np.stack([p.asarray(maxworkers=1) for p in layers], axis=-1)
            require(digest(rgb[:, :, ::-1].tobytes()) == receipt['pixels'], 'Decoded levels')
            Image.fromarray(rgb).save(dest/(gsm + '.png'), compress_level=2)


def signal(image):
    return np.sqrt(np.maximum(image.astype('float32') - 3., 0.))


def bandpass(image, sigma):
    high = image - cv.GaussianBlur(image, (0, 0), 6)
    return cv.GaussianBlur(high, (0, 0), sigma)


def coarse(rotated, dapi, pitch):
    """Initialize with tissue texture across the section, never expression bounds."""
    def thumbnail(x, scale):
        low = cv.resize(x, None, fx=scale, fy=scale, interpolation=cv.INTER_AREA)
        y = cv.GaussianBlur(low.astype('float32'), (0, 0), 1)
        return np.maximum(0, y - cv.GaussianBlur(y, (0, 0), 7))**.65

    stain = thumbnail(255 - rotated[:, :, 2], 1/16)
    target = thumbnail(dapi, 1/(16*pitch))
    h, w = target.shape
    y, x = stain.shape

    def candidate(scale, angle):
        matrix = cv.getRotationMatrix2D((x/2, y/2), angle, scale)
        moving = cv.warpAffine(stain, matrix, (x, y))
        padded = cv.copyMakeBorder(moving, h-1, h-1, w-1, w-1, cv.BORDER_CONSTANT)
        norm = np.linalg.norm(target)*np.linalg.norm(moving)
        match = cv.matchTemplate(padded, target, cv.TM_CCORR)/norm
        _, score, _, (dx, dy) = cv.minMaxLoc(match)
        matrix[:, 2] -= np.array([dx-w+1, dy-h+1])
        return round(score, 5), scale, angle, matrix

    options = [candidate(k, t) for k in np.arange(.65, 1.36, .04) for t in (-10,-5,0,5,10)]
    _, k, t, _ = max(options, key=lambda v:v[0])
    options.extend(candidate(z, a) for z in np.arange(k-.035, k+.036, .01) for a in np.arange(t-3, t+4))
    score, _, _, matrix = max(options, key=lambda v:v[0])
    require(score > .5, 'Insufficient tissue texture agreement')
    matrix[:, 2] *= 16
    return matrix*pitch


def patches(dapi, stain, size, parity, coverage=None):
    """Alternate fit and check patches. Exclude low-texture and ambiguous peaks."""
    radius = 22
    eligible = 0
    matches = []
    for iy, y in enumerate(range(24, dapi.shape[0]-size-24, size)):
        for ix, x in enumerate(range(24, dapi.shape[1]-size-24, size)):
            tile = dapi[y:y+size, x:x+size]
            if (ix+iy)%2 != parity or tile.std() < .38:
                continue
            if coverage is not None and np.any(coverage[y:y+size, x:x+size] != 255):
                continue
            eligible += 1
            search = stain[y-radius:y+size+radius, x-radius:x+size+radius]
            scores = cv.matchTemplate(search, tile, cv.TM_CCOEFF_NORMED)
            _, peak, _, (i, j) = cv.minMaxLoc(scores)
            if not (0 < i < 2*radius and 0 < j < 2*radius) or peak <= .25:
                continue

            def offset(a, b):
                return (b-a)/max(1e-6, 2*(2*peak-a-b))

            dx = i + offset(scores[j,i-1], scores[j,i+1]) - radius
            dy = j + offset(scores[j-1,i], scores[j+1,i]) - radius
            scores[max(j-4,0):j+5, max(i-4,0):i+5] = -1
            if peak-float(scores.max()) > .05:
                matches.append([x+size/2, y+size/2, dx, dy])
    require(len(matches) >= 6, 'Too few unambiguous tissue patches')
    return np.asarray(matches), eligible


def refit(rotated, dapi, pitch):
    matrix = coarse(rotated, dapi, pitch)
    stain = signal(255 - rotated[:, :, 2])
    target = signal(dapi)
    for sigma in (2.5, 1.5, 1., .7):
        source = cv.warpAffine(stain, matrix, dapi.shape[::-1])
        matches, _ = patches(bandpass(target, sigma), bandpass(source, sigma), int(128*pitch), 0)
        points = matches[:, :2].copy()
        affine, _ = cv.estimateAffine2D(points+matches[:, 2:], points, ransacReprojThreshold=4*pitch)
        require(affine is not None, 'Unstable affine fit')
        matrix = affine @ np.vstack([matrix, [0,0,1]])
    return matrix


def render(image, matrix, shape, exclusions):
    rgb = cv.warpAffine(image, matrix, shape[::-1])
    coverage = cv.warpAffine(np.full(image.shape[:2], 255, np.uint8), matrix, shape[::-1])
    for outline in exclusions:
        cv.fillPoly(coverage, [np.asarray(outline, np.int32)], 0)
    # Do not extrapolate tissue into the missing margins.
    y, x = np.where(coverage != 255)
    rgb[y,x] = [213,205,197]
    accent = (x+y)%20 < 4
    rgb[y[accent],x[accent]] = [237,232,228]
    ok, encoded = cv.imencode('.webp', rgb, [cv.IMWRITE_WEBP_QUALITY, 101])
    require(ok, 'WebP encoding failed')
    decoded = cv.imdecode(encoded, cv.IMREAD_COLOR)
    require(np.array_equal(decoded, rgb), 'Lossy re-encoding')
    return encoded.tobytes(), decoded, coverage


def read_outlines(path, record, ids):
    require(digest(path.read_bytes()) == record['polygons'], 'Nucleus polygon checksum')
    polygons = defaultdict(list)
    with gzip.open(path, 'rt') as f:
        rows = csv.reader(f)
        require(next(rows) == ['cell_id','vertex_x','vertex_y','label_id'], 'Unexpected nucleus table')
        for cell, x, y, label in rows:
            if cell in ids:
                polygons[(cell, label)].append((float(x), float(y)))
    return polygons


def hematoxylin(color):
    vectors = np.array([[.65,.704,.286],[.072,.990,.105]], float)
    vectors /= np.linalg.norm(vectors, axis=1)[:,None]
    weights = np.linalg.pinv(vectors)[:,0]
    od = -np.log((np.arange(256, dtype=np.float32)+1.)/256.)
    return np.maximum(0, sum(od[color[:,:,2-i]]*float(w) for i,w in enumerate(weights)))


def check_nuclei(path, record, axis, scale, color, coverage, covered):
    """The independent polygon centers never participate in fitting the transform."""
    polygons = read_outlines(path, record, set(axis['ids']))
    centers = []
    for vertices in polygons.values():
        require(vertices[0] == vertices[-1], 'Open polygon')
        moment = cv.moments(np.asarray(vertices, np.float32))
        if moment['m00'] >= 1e-5:
            centers.append([moment['m10']/moment['m00'], moment['m01']/moment['m00']])
    shifts = np.asarray([(0,0)]+[(np.cos(t)*r, np.sin(t)*r)
                        for r in (12.,24.) for t in np.arange(8)*np.pi/4])
    xy = np.asarray(centers)
    positions = (xy[:,None,:]+shifts)*scale-.5
    # Require all four bilinear neighbors for every location and control.
    x, y = np.floor(positions).astype(int).T
    h, w = coverage.shape
    valid = (x >= 0) & (x < w-1) & (y >= 0) & (y < h-1)
    for dx, dy in [(0,0), (0,1), (1,0), (1,1)]:
        valid &= coverage[(y+dy).clip(0,h-1), (x+dx).clip(0,w-1)] == 255
    eligible = valid.all(axis=0)
    xy, positions = xy[eligible], positions[eligible].astype(np.float32)
    require(len(xy) >= .9*covered, 'Insufficient nuclear coverage')
    density = hematoxylin(color)
    intensities = cv.remap(density.astype('float32'), positions, None, cv.INTER_LINEAR)
    control, at_center = intensities[:,1:].mean(axis=1), intensities[:,0]
    ratio = at_center.mean()/control.mean()
    require(ratio > 1.1 and at_center.mean() > intensities[:,1:].mean(axis=0).max(),
            'No enrichment against translated controls')
    quadrants = (xy > np.median(xy,axis=0)).astype(int) @ [1,2]
    require(all(at_center[quadrants==i].mean() > control[quadrants==i].mean() for i in range(4)),
            'Inconsistent quadrant registration')
    _, index, n = np.unique(np.floor(xy/250).astype(int), axis=0, return_inverse=True, return_counts=True)
    changes = np.bincount(index, weights=at_center-control)
    require((changes[n>=25] > 0).all(), 'Check local stain alignment')
    return dict(nuclei=len(xy), enrichment=round(float(ratio), 3), blocks=int((n>=25).sum()))


def check_interiors(path, record, ids, scale, source, matrix, coverage):
    """Check original RGB pixels inside newly visible nuclei against shifted footprints."""
    outlines = read_outlines(path, record, ids)
    inverse = cv.invertAffineTransform(matrix)
    offsets = np.asarray([(0, 0)] + [(r*np.cos(t), r*np.sin(t))
                         for r in (10., 20.) for t in np.arange(8)*np.pi/4 + np.pi/8])
    shifts = (offsets * scale) @ inverse[:, :2].T
    points, xy, sizes = [], [], []
    height, width = coverage.shape
    for vertices in outlines.values():
        require(vertices[0] == vertices[-1], 'Open polygon')
        boundary = ((np.asarray(vertices)*scale-.5) @ inverse[:,:2].T + inverse[:,2]).astype(np.float32)
        low = boundary.min(axis=0).astype(int)
        high = np.ceil(boundary.max(axis=0)).astype(int)
        pixels = [(x,y) for x in range(int(low[0]), int(high[0]))
                  for y in range(int(low[1]), int(high[1]))
                  if cv.pointPolygonTest(boundary, (x,y), False) > 0]
        if not pixels:
            continue
        source_xy = np.asarray(pixels)[:,None,:] + shifts
        p = (source_xy @ matrix[:,:2].T) + matrix[:,2]
        x, y = np.floor(p).astype(int).T
        if x.min() < 0 or y.min() < 0 or x.max() >= width-1 or y.max() >= height-1:
            continue
        if any(np.any(coverage[y+j,x+i] != 255) for i,j in ((0,0), (0,1), (1,0), (1,1))):
            continue
        moments = cv.moments(np.asarray(vertices, np.float32))
        require(moments['m00'] > 1e-5, 'Degenerate polygon')
        xy.append([moments['m10']/moments['m00'], moments['m01']/moments['m00']])
        points.append(source_xy)
        sizes.append(len(source_xy))
    require(len(xy) > 0 and len(xy) >= len(ids)/2, 'Insufficient support in recovered nuclei')
    points = np.concatenate(points)
    # Limit conversion to the participating RGB area. No resampling of the nuclear interior.
    x0, y0 = np.floor(points.min(axis=(0,1))).astype(int)
    x1, y1 = np.ceil(points.max(axis=(0,1))).astype(int)+2
    require(x0 >= 0 and y0 >= 0 and x1 <= source.shape[1] and y1 <= source.shape[0],
            'Invalid original-pixel support')
    density = hematoxylin(source[y0:y1,x0:x1])
    local = (points - [x0,y0]).astype(np.float32)
    samples = np.concatenate([cv.remap(density.astype('float32'), chunk, None, cv.INTER_LINEAR)
                              for chunk in np.array_split(local, len(local)//30000+1)])
    scores = np.add.reduceat(samples.astype(float), np.cumsum([0]+sizes[:-1]), axis=0)/np.array(sizes)[:,None]
    center, controls = scores[:,0], scores[:,1:].mean(axis=1)
    xy = np.array(xy)
    quadrant = (xy > np.median(xy,axis=0)).astype(int) @ [1,2]
    counts = np.bincount(quadrant, minlength=4)
    require((counts > 0).all(), 'Insufficient quadrant support')
    delta = np.bincount(quadrant, weights=center-controls)/counts
    _, index, n = np.unique(np.floor(xy/250).astype(int), axis=0, return_inverse=True, return_counts=True)
    positive = np.bincount(index, weights=center)
    negative = np.bincount(index, weights=controls)
    # Resample whole 250 µm blocks so nearby nuclei remain together.
    random = np.random.default_rng(312932)
    draw = random.integers(len(n), size=(5000, len(n)))
    ratios = positive[draw].sum(axis=1)/negative[draw].sum(axis=1)
    diff = ((positive-negative)/n)[n>=25]
    ratio = center.mean()/controls.mean()
    peak = center.mean()/scores[:,1:].mean(axis=0).max()
    result = dict(positions=len(ids), outlineCount=len(outlines), nuclei=len(xy), pixels=len(samples),
                  enrichment=round(float(ratio),4), minimumRatio=round(float(peak),4),
                  quadrantChanges=np.round(delta,5).tolist(), blockChanges=np.round(diff,5).tolist(),
                  blocks=int(len(n)), bootstrap95=np.round(np.percentile(ratios,[2.5,97.5]),4).tolist())
    require(ratio > 1.1 and peak > 1, 'Unconfirmed interior stain in recovered area')
    require((delta > 0).all() and len(diff) > 0 and (diff > 0).all(),
            'Inconsistent alignment in recovered tissue')
    return result


def register(args, key, receipt, entry, number):
    """Re-check provenance, geometry, final tissue texture and nuclear signal."""
    gsm = 'GSM' + str(9357154 + number)
    prefix = gsm + '_SSc' + str(number)
    require(entry['gsm'] == gsm and receipt['slide'].startswith(prefix+'_'), 'Wrong accession')
    require(entry['stain'] == 'DAPI' and entry['axes'] == [receipt['axis']], 'Unreviewed axis')
    with gzip.open(args.public/(key.replace(':', '_')+'-overview-map.json.gz')) as f:
        axis = json.load(f)
    require(axis['dataset'] == key and axis['public_admission'] == 'public'
            and axis['axis_key'] == receipt['axis'] and len(coordinates(axis)) == receipt['count'],
            'Public axis mismatch')
    preview = args.previews/(entry['file']+'.webp')
    require(digest(preview.read_bytes()) == receipt['dapi'] == entry['file'], 'Changed DAPI')
    dapi = cv.imread(str(preview), cv.IMREAD_GRAYSCALE)
    h, w = dapi.shape
    require((h,w) == (entry['height'],entry['width']), 'Preview size changed')
    scale = entry['scale']
    pitch = 1.7*scale
    require(pitch in (.5, 1.) and not {'scaleY','offsetX','offsetY'}.intersection(entry),
            'Unexpected Xenium geometry')
    image = cv.imread(str(args.rgb/(gsm+'.png')))
    require(digest(image.tobytes()) == receipt['pixels'], 'Decoded source mismatch')
    rotated = np.ascontiguousarray(np.rot90(image))
    matrix = np.asarray(receipt['affine'])
    if args.refit:
        estimate = refit(rotated, dapi, pitch)
        height, width = rotated.shape[:2]
        corners = np.array([[x,y,1] for x in (0,width) for y in (0,height)])
        drift = np.linalg.norm(corners @ (estimate-matrix).T, axis=1).max()
        require(drift < .05, f'Affine changed by {drift} px on {key}')
    data, color, mask = render(rotated, matrix, dapi.shape, receipt.get('exclude', []))
    x,y = np.floor(np.asarray([axis['x'], axis['y']])*scale).astype(int)
    require((x>=0).all() and (y>=0).all() and (x<w).all() and (y<h).all(), 'Off-map position')
    missing = int(np.count_nonzero(mask[y,x] != 255))
    covered = receipt['count']-missing
    require(covered >= .8*receipt['count'], 'Insufficient coverage')
    file = digest(data)
    require(file == receipt['webp'], 'Lossless digest changed')
    master = args.dest/(file+'.webp')
    master.write_bytes(data)
    polygons = args.nuclei/(prefix+'_nucleus_boundaries.csv.gz')
    full = validate(key, receipt, axis, polygons, scale, pitch, covered, dapi, color, mask)
    extra = {}
    if 'recovery' in receipt:
        # Require new support strictly within the previously masked area.
        prior = receipt['recovery']
        excluded = np.zeros_like(mask)
        for outline in prior['priorExclusions']:
            cv.fillPoly(excluded, [np.asarray(outline, np.int32)], 255)
        for outline in receipt['exclude']:
            current = np.zeros_like(excluded)
            cv.fillPoly(current, [np.asarray(outline, np.int32)], 255)
            require(not np.any((current == 255) & (excluded == 0)), 'Exclusion grew')
        restored = (excluded[y,x] == 255) & (mask[y,x] == 255)
        ids = set(np.asarray(axis['ids'])[restored])
        require(len(ids) == prior['positions'], 'Unexpected recovery count')
        extra['recovery'] = check_interiors(polygons, receipt, ids, scale, rotated, matrix, mask)
    # Preserve RGB detail on SSc7. Even high-quality YUV encoding failed
    # the local nuclear checks in several collagen-rich patches there.
    flags = (['-m', '5', '-near_lossless', '10'] if number == 7 else
             ['-sharp_yuv', '-m', '6', '-q', '78'])
    compact = subprocess.check_output(['cwebp', '-quiet', *flags, str(master), '-o', '-'])
    preview = digest(compact)
    require(preview == receipt['preview'], 'Display preview digest changed')
    decoded = cv.imdecode(np.frombuffer(compact, np.uint8), cv.IMREAD_COLOR)
    require(decoded.shape == color.shape, 'Display geometry changed')
    display = validate(key, receipt, axis, polygons, scale, pitch, covered, dapi, decoded, mask)
    (args.dest/(preview+'.webp')).write_bytes(compact)
    entry.update(stain='H&E', method='H&E registered to Xenium DAPI', file=preview,
                 lossless=file, dapi=entry['file'], missingHE=missing,
                 error95=round(display['errors'][1], 1))
    return dict(webp=file, preview=preview, covered=covered, missing=missing, full=full, **display, **extra)


def validate(key, receipt, axis, polygons, scale, pitch, covered, dapi, color, mask):
    a = bandpass(signal(dapi), .7)
    b = bandpass(signal(255-color[:,:,2]), .7)
    matches, eligible = patches(a, b, int(128*pitch), 1, mask)
    shifts = np.linalg.norm(matches[:,2:], axis=1)/scale
    median, p95, largest = np.percentile(shifts, [50,95,100])
    require(len(matches) >= .9*eligible and median < 1 and p95 <= 1/scale,
            f'Check tissue registration for {key} ({len(matches)}/{eligible}, {median}, {p95})')
    check = check_nuclei(polygons, receipt,
                         axis, scale, color, mask, covered)
    return dict(eligible=eligible, matches=len(matches),
                errors=np.round([median,p95,largest],3).tolist(), **check)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='action', required=True)
    source = sub.add_parser('extract')
    source.add_argument('--src', type=Path, required=True)
    source.add_argument('--dest', type=Path, required=True)
    build = sub.add_parser('build')
    for arg in ('rgb', 'public', 'previews', 'nuclei', 'initial', 'dest'):
        build.add_argument('--'+arg, type=Path, required=True)
    build.add_argument('--refit', action='store_true')
    args = parser.parse_args()
    args.dest.mkdir(parents=True, exist_ok=True)
    records = json.loads((Path(__file__).resolve().parents[1]/'spatial/xenium_affines.json').read_text())
    if args.action == 'build':
        cv.setNumThreads(1)
        index = json.loads(args.initial.read_text().split('Object.freeze(',1)[1].rsplit(');',1)[0])
        report = {}
    for number in range(1,11):
        key = f'human:GSE312932:SSc{number}'
        if args.action == 'extract':
            extract(args.src, args.dest, records[key], number)
        else:
            report[key] = register(args, key, records[key], index[key], number)
            print(key, report[key], flush=True)
    if args.action == 'build':
        (args.dest/'verification.json').write_text(json.dumps(report, indent=2)+'\n')
        (args.dest/'spatial-histology-index.js').write_text(
            '// Generated by tools/build_spatial_tissue.py and tools/register_xenium_he.py from verified public axes.\n'
            'window.STTissueIndex = Object.freeze(' + json.dumps(index, sort_keys=True, separators=(',',':')) + ');\n')


if __name__ == '__main__':
    main()
