"""Synthetic BigWigs, native TOBIAS profiles and exact donor permutations."""
from itertools import combinations, product
import json
from pathlib import Path
import sys

import numpy as np
import pyBigWig
import tobias
from tobias.utils.signals import tobias_footprint_array


def compare(scores, paired):
    size = len(scores) // 2
    if paired:
        change = scores[size:] - scores[:size]
        draws = [np.mean(change * np.array(signs)[:, None, None], axis=0)
                 for signs in product([-1, 1], repeat=size)]
    else:
        draws = []
        for subset in combinations(range(2 * size), size):
            mask = np.zeros(2 * size, dtype=bool)
            mask[list(subset)] = True
            draws.append(scores[mask].mean(axis=0) - scores[~mask].mean(axis=0))
    absolute = np.abs(draws)
    observed = absolute[0] - 1e-12
    raw = np.mean(absolute >= observed, axis=0)
    adjusted = np.mean(absolute.max(axis=(1, 2))[:, None, None] >= observed, axis=0)
    assert np.any(adjusted > raw)
    return dict(p=raw.tolist(), adjusted=adjusted.tolist(), n=len(draws))


def build(folder):
    assert tobias.__version__ == '0.17.5'
    folder.mkdir(exist_ok=True, parents=True)
    rng = np.random.default_rng(6241)
    names = ['Beta', 'Alpha', 'Gamma']
    sites = []
    for chrom in ['chrA', 'chrB']:
        for j in range(9):
            a = 600 + j*600
            sites.append((chrom, a, a+8+j%3, names[j%3], '.', '+' if j%2 else '-'))
    with (folder/'sites.bed').open('w') as out:
        for site in sites:
            print(*site, sep='\t', file=out)
    native, signal = [], []
    for d in range(8):
        data = {}
        with pyBigWig.open(str(folder/f'T{d}.bw'), 'w') as track:
            track.addHeader([('chrA', 6000), ('chrB', 6000)])
            for chrom in ['chrA', 'chrB']:
                values = rng.normal(0, 1.5, 6000).astype('f')
                values[::7] = 0.
                if d >= 4:
                    for c, a, _, name, _, _ in sites:
                        if c == chrom and name == names[0]:
                            values[a-9:a+15] -= 3
                track.addEntries(chrom, 0, values=values.tolist(), span=1, step=1)
                data[chrom] = (values, tobias_footprint_array(values.astype('d'), 10, 30, 20, 50).astype('f'))
        donor = []
        for group in names:
            rows = []
            for chrom, a, b, name, _, strand in sites:
                if group != name:
                    continue
                bases = list(range(a, b))
                if strand == '-':
                    bases.reverse()
                middle = bases[(len(bases)-1)//2]
                offsets = np.arange(middle-60, middle+61)
                if strand == '-':
                    offsets = offsets[::-1]
                rows.append([x[offsets] for x in data[chrom]])
            donor.append(np.mean(rows, axis=0, dtype=np.float64))
        raw, scores = np.array(donor).transpose(1, 0, 2)
        native.append(scores)
        signal.append(raw)
    scores = np.asarray(native)
    ref = dict(names=names, scores=scores.tolist(), signal=np.array(signal).tolist(),
               paired=compare(scores, True), independent=compare(scores, False))
    (folder/'expected.json').write_text(json.dumps(ref, allow_nan=False))
    for file, size in [('short', 5900), ('gap', 6000)]:
        with pyBigWig.open(str(folder/(file+'.bw')), 'w') as track:
            track.addHeader([('chrA', size), ('chrB', 6000)])
            track.addEntries('chrA', 0, values=[0.]*(size if file == 'short' else 450), span=1, step=1)
            track.addEntries('chrB', 0, values=[0.]*6000, span=1, step=1)


if __name__ == '__main__':
    build(Path(sys.argv[1]))
