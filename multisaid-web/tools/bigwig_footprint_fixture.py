"""Build temporary synthetic BigWig inputs and independent TOBIAS reference tables."""
import io
import json
from pathlib import Path
import sys

import numpy as np
import pyBigWig

from reference_differential_footprints import reference

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from downstream.footprinting_integration import CHROM, KEPT, verify_native


def write(path, values, mode, length=200000, gap=None):
    start = 5970
    with pyBigWig.open(str(path), 'w') as bw:
        bw.addHeader([('other', 20000), (CHROM, length)])
        if mode == 1:
            bw.addEntries(CHROM, start, values=values, span=1, step=1)
        elif mode == 2:
            bw.addEntries(CHROM, list(range(start, start+len(values))), values=values, span=1)
        else:
            seq = [i for i in range(len(values)) if i != gap]
            bw.addEntries([CHROM]*len(seq), [start+i for i in seq],
                          ends=[start+i+1 for i in seq], values=[values[i] for i in seq])


def build(root, executable):
    verify_native(root, executable)
    cases = []
    with pyBigWig.open(str(root/'atacorrect/library_corrected.bw')) as signal, \
            pyBigWig.open(str(root/'footprints.bw')) as scores:
        for start, end in KEPT:
            signal_values = signal.values(CHROM, start-30, end+30)
            assert np.isfinite(signal_values).all()
            scored = np.nan_to_num(scores.values(CHROM, start, end))
            cases.append(dict(start=start, end=end, values=signal_values, scores=scored.tolist()))
    rows = ['donor\tgroup\tassembly\tchrom\tposition0\tcorrected']
    for i in range(5):
        rng = np.random.default_rng(20261216+i)
        values = rng.normal(size=660).astype('float32')
        values[30] = values[80:85] = 0
        values[150:180] -= i * 0.42
        values = values.tolist()
        write(root/f'D{i}.bw', values, i % 3)
        with pyBigWig.open(str(root/f'D{i}.bw')) as f:
            assert f.values(CHROM, 5970, 6630) == values
        group = 'Group-A' if i < 2 else 'Group-B'
        rows.extend(f'D{i}\t{group}\tSynthetic\t{CHROM}\t{5970+j}\t{v}' for j, v in enumerate(values))
    write(root/'short.bw', values, 0, length=100000)
    # Cross multiple compressed blocks, with another chromosome preceding the target.
    long_values = (np.arange(20060) % 17 - 8).astype('float32').tolist()
    write(root/'long.bw', long_values, 0)
    with pyBigWig.open(str(root/'long.bw')) as f:
        assert f.values(CHROM, 5970, 26030) == long_values
    for i in [0, 30, 659]:
        write(root/f'gap{i}.bw', values, 0, gap=i)
    (root/'cohort.tsv').write_text('\n'.join(rows)+'\n')
    comparison = reference(io.StringIO((root/'cohort.tsv').read_text()))
    (root/'reference.json').write_text(json.dumps(dict(cases=cases, comparison=comparison), allow_nan=False))


if __name__ == '__main__':
    build(Path(sys.argv[1]), Path(sys.argv[2]).resolve(strict=True))
