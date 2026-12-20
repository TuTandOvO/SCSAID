"""Rebuild only the ten GSE306130 standalone H&E previews. No coordinates.

Moran Amit and Shorook Na’ara, Zenodo 22675354, CC BY 4.0.
Only the explicitly pinned, single-plane uncompressed TIFFs are supported.
See spatial/REGISTRATION.md for public URLs and usage.
"""
import argparse
import hashlib
from pathlib import Path
import subprocess
import tempfile

import numpy as np
from PIL import Image


# Width, height, box width, full TIFF SHA-256, reduced RGB SHA-256, final WebP SHA-256.
SLIDES = {
    'TMA1_36606.tif': (
        42076, 30546, 8, 'e427d3828bfe1c7091678ae543fb1520c7e07884fc60963c1f6dfa6fd20cda71',
        '93c34bb78c180f31a0643128a1156181390572d23b9a1d6db281f2992e7e9c92', 'ed06e9e4e57c3e5e0987719743fa3825cf2c48bf0b04baabe11baaba2f1c0376'),
    'TMA2_41305.tif': (
        44767, 36562, 8, 'd2b53fc23762e46231e710feb0689ba5095275aef8eb1f7a6b9299d3a3c84a63',
        'f5176705771a57aa5148d1d6cf9d6ae753ecafd66beae894f6cef2524e13b036', 'c5f928636276fe1f522d7f50df6df7e5dd42f90082439b2f1e1bf97aa80cc108'),
    '23_SCC.tif': (
        12630, 18485, 4, '7200331e1279c67ccb98034b5be0c9e19107fb4ba9c4c8d1d0203a2fb02f21a9',
        'd5c2a82843bf97b00b77062b634d3d6c8cf00091f2f29981ed5e97bc84b45700', 'bbac106e216aecbf7697d3934ef405f507d39a008531941a72caef78681c8ca0'),
    '218_SCC.tif': (
        19297, 12463, 4, '80e89464b952e04e7ffe04485f7911d68bfafa82d279fbcd3a278d631c61751e',
        '3cb265c8656a127d72849115efb1b585603359585bf1247e422b57f64504e09d', '05be0f696146e949ac021d2955b0e681bfc68cfbb2d8d4dfa3a86d61681229bf'),
    '336_SCC.tif': (
        17991, 13462, 4, 'f6c1501013a9180cc9a0a094b4904f2562cd678a5985a60ab29ef0d343bd8b68',
        '2b9cabbad35551d51a68401627d7a42d0a82d44ca82f10da3993dca7eab900b8', 'f68665ef30201a3fec6b374f50f3189a70c534193127f793d8a1a8f03880821b'),
    '564_BCC.tif': (
        23392, 17484, 4, 'e9d15a0e1cade3a37a753854d2fb5b32ec9a14f118a9c479e77674055f3ede3d',
        'b7a88629e77d49a08d21f8e30216736fba9ec5b2d17c3a50465cb05e3034a919', '9323dcc8e9eca223b26d3133bffcb8a6909749bbc3401240a73f48c5a1d9934f'),
    '654_BCC.tif': (
        16689, 24540, 4, 'e31fc40bc65b26a442f71dce576ed28d5711fdf998a574445c06a660c8b251ae',
        'cfbc413915a62afda40ccb844c224ea39abefb09d28ad16643564e1bf2ecef6a', '0b48a5cd0b47081f443e039b51012a15c3c84e6384850a4015d259dc694616d0'),
    '723_SCC.tif': (
        13995, 14479, 4, 'd9c5a63e8231379bc13a50a4f9c5d17a4cd28c3e5d78ce51cecc8e2806785c44',
        'a1efc1e0aad3aad16494d02a5292c1ceacb7ed669fddcaadd6bd9d784b172347', '194fc45f7d1ea0dda934981adc5701676efe9c2d3bbe14ab955ffe1e077fa1b0'),
    '738_SCC.tif': (
        23471, 21414, 4, '523e44130f6e8ebdf1a7ea63457bdf0878c21244a6899129c251aaeca7ee9904',
        '54be9b28eb36ae7341bc5ce122d754289c922fcede39a1783ab8fa00e8a0fbd4', '8ddf359aad5e1361acb2921b36d0ffd7b885ef891bd79a6b5b1a61b8f73ad233'),
    '813_SCC.tif': (
        27375, 18556, 4, 'ecd79beba2a4e08ef11bc2f4ab6ec8ba5116fe1b47fe9f9e166f7e75a788e524',
        '38efc712b8dc928463ddc28df4807945f35fd9f4875861231ec268e1a7160c36', '0f0565f99cb9b4002da2b13ec170ba6828962b81855be1266dc9fc1737f29e6c'),
}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def reduce_slide(path, width, height, factor, expected):
    """Read the reviewed strip/tile layouts in bounded, 512-row groups."""
    tiled = path.name == 'TMA2_41305.tif'
    result = np.empty((height // factor, width // factor, 3), dtype=np.uint8)
    with path.open('rb') as handle:
        checksum = hashlib.sha256()
        for chunk in iter(lambda: handle.read(4 * 1024**2), b''):
            checksum.update(chunk)
        require(checksum.hexdigest() == expected, f'Unreviewed TIFF {path.name}')
        # These ten checksummed KEYENCE RGB images contain no other scenes.
        # Pixels begin after the 8-byte TIFF or 16-byte BigTIFF header.
        handle.seek(16 if tiled else 8)
        end = height // factor * factor
        for y in range(0, end, 512):
            n = min(512, end - y)
            if tiled:
                columns = (width + 511) // 512
                data = np.frombuffer(handle.read(columns * 512 * 512 * 3), np.uint8)
                band = data.reshape(columns, 512, 512, 3).transpose(1, 0, 2, 3)
                band = band.reshape(512, columns * 512, 3)[:n]
            else:
                data = np.frombuffer(handle.read(width * n * 3), np.uint8)
                band = data.reshape(n, width, 3)
            # Only complete boxes. Identical rounding for strip and tiled images.
            boxes = band[:, :width // factor * factor].reshape(
                n // factor, factor, width // factor, factor, 3)
            total = boxes.sum(axis=(1, 3), dtype=np.uint16)
            area = factor**2
            result[y // factor:(y + n) // factor] = (total + area // 2) // area
    return Image.fromarray(result)


def build(source, output, reduced=False):
    dest = output / 'assets' / 'st-adjacent'
    dest.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        for name, (w, h, factor, original, rgb, webp) in SLIDES.items():
            if reduced:
                plane = Image.open((source / name).with_suffix('.png'))
            else:
                plane = reduce_slide(source / name, w, h, factor, original)
            with plane:
                require(plane.size == (w // factor, h // factor) and plane.mode == 'RGB',
                        f'Wrong overview dimensions or channels for {name}')
                require(hashlib.sha256(plane.tobytes()).hexdigest() == rgb, f'Changed RGB for {name}')
                file = Path(tmp) / 'tissue.png'
                plane.save(file, compress_level=1)
            dims = ['720', '0'] if w >= h else ['0', '720']
            data = subprocess.check_output(['cwebp', '-quiet', '-metadata', 'none', '-resize',
                                            *dims, '-m', '6', '-q', '86', str(file), '-o', '-'])
            require(hashlib.sha256(data).hexdigest() == webp, f'Check cwebp version or review {name}')
            (dest / (webp + '.webp')).write_bytes(data)
            print(name, webp)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--reduced', action='store_true',
                        help='Use previously extracted RGB PNGs with the pinned pixel checksums')
    args = parser.parse_args()
    build(args.source, args.output, args.reduced)
