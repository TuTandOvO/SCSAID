"""Generate local motif profile fixtures and gold values with native TOBIAS 0.17.5."""
from pathlib import Path
import json
import sys

import numpy as np
import pyBigWig
import tobias
from tobias.utils.signals import tobias_footprint_array


sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from downstream.footprinting_integration import CHROM, KEPT, verify_native


def check_regions(folder, executable):
    import tempfile
    import shutil
    with tempfile.TemporaryDirectory() as temp:
        base = Path(temp)
        verify_native(base, executable)
        track = base / 'atacorrect/library_corrected.bw'
        shutil.copyfile(track, folder / 'library.bw')
        expected = []
        with pyBigWig.open(str(track)) as signal, pyBigWig.open(str(base / 'footprints.bw')) as scores:
            for left, right in KEPT:
                for strand in ('+', '-'):
                    anchor = left + 190 if strand == '+' else right - 191
                    interval = (CHROM, anchor - 60, anchor + 61)
                    values = signal.values(*interval)
                    native = scores.values(*interval)
                    assert np.isfinite(values).all() and np.isfinite(native).all()
                    expected.append(dict(bed=[CHROM, anchor-5, anchor+6, 'TF', 0, strand],
                                         values=values, scores=native))
        (folder / 'library.json').write_text(json.dumps(expected, allow_nan=False))


def build(folder):
    assert tobias.__version__ == '0.17.5'
    folder.mkdir(exist_ok=True, parents=True)
    rng = np.random.default_rng(2412)
    lengths = {'chrA': 42000, 'chrB': 31000}
    sites, reference = [], []
    with pyBigWig.open(str(folder / 'corrected.bw'), 'w') as bw:
        bw.addHeader(list(lengths.items()))
        for chrom, length in lengths.items():
            values = rng.normal(0, 2, size=length).astype('f')
            values[::9] = 0
            bw.addEntries(chrom, 0, values=values.tolist(), span=1, step=1)
            scores = tobias_footprint_array(values.astype('d'), 10, 30, 20, 50).astype('f')
            for i, left in enumerate(range(450, length - 550, 460)):
                right = left + 8 + i % 5
                reverse = i % 2 == 1
                motif = ('Alpha', 'Beta', 'Alpha')[i % 3]
                sites.append([chrom, left, right, motif, '.', '-' if reverse else '+'])
                positions = list(range(left, right))
                if reverse:
                    positions.reverse()
                center = positions[(len(positions) - 1) // 2]
                idx = np.arange(center - 200, center + 201)
                if reverse:
                    idx = idx[::-1]
                reference.append([center, values[idx].tolist(), scores[idx].tolist()])
    with (folder / 'sites.bed').open('w') as out:
        for site in sites:
            print(*site, sep='\t', file=out)
    (folder / 'expected.json').write_text(json.dumps(reference, allow_nan=False))
    with pyBigWig.open(str(folder / 'gap.bw'), 'w') as bw:
        bw.addHeader([('chrA', 2000)])
        for start in (0, 600):
            bw.addEntries('chrA', start, values=[0.] * 500, span=1, step=1)
    print('Scored', len(reference), 'motif sites on two full synthetic chromosomes')


if __name__ == '__main__':
    build(Path(sys.argv[1]))
    check_regions(Path(sys.argv[1]), Path(sys.argv[2]).resolve())
