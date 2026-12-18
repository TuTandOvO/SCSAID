"""Independently check all private unit tables. Emit aggregate totals only."""
import argparse
from collections import Counter
import csv
import gzip
import json
from math import isclose, isfinite
from pathlib import Path


def percentile(values, q):
    """Linear order statistic with integer ranks and exact handling of ties."""
    i, r = divmod((len(values)-1)*q,100)
    return values[i] + (values[i+1]-values[i])*r/100 if r else values[i]


def check(summary, units):
    grid = 'grid' in summary
    metrics = summary['grid' if grid else 'native']
    seen = set()
    rows = []
    population = multi = 0
    for r in units:
        if grid:
            key = int(r['ix']),int(r['iy'])
            members = int(r['observations'])
            population += members
            multi += members>1
            gene, signal = float(r['genes']),float(r['counts'])
            if members<=0:
                raise ValueError('Empty grid square')
        else:
            key = r['obs_id']
            gene, signal = float(r['targets']),float(r['signal'])
        if (not key or key in seen or not gene.is_integer() or gene<0 or not isfinite(signal) or signal<0
                or (summary['scale']!='area_q3' and not signal.is_integer())):
            raise ValueError('Invalid unit')
        seen.add(key)
        rows.append((gene,signal,int(r['tail_flag'])))
    if not rows or len(rows)!=metrics['n']:
        raise ValueError('Unit count')
    if grid and (population!=summary['expression'] or multi!=metrics['multi']):
        raise ValueError('Grid membership')
    limits = []
    for i, (med, bounds) in enumerate([('genes','gene_limits'),('counts','count_limits')]):
        ordered = sorted(r[i] for r in rows)
        lo, mid, hi = [percentile(ordered,q) for q in (1,50,99)]
        if not all(isclose(v,ref,rel_tol=1e-12,abs_tol=1e-12) for v,ref in
                   zip([lo,mid,hi],[metrics[bounds][0],metrics[med],metrics[bounds][1]])):
            raise ValueError('Percentile mismatch')
        limits.append((lo,hi))
    for r in rows:
        if r[2]!=int(any(r[i]<lo or r[i]>hi for i,(lo,hi) in enumerate(limits))):
            raise ValueError('Tail flag mismatch')
    if sum(r[2] for r in rows)!=metrics['flagged']:
        raise ValueError('Flag count')
    return 'grid' if grid else 'spots' if summary['scale']=='spot' else 'areas', len(rows), metrics['flagged']


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('results',type=Path)
    path = parser.parse_args().results
    counts, units, flagged = Counter(),Counter(),Counter()
    datasets = set()
    for source in sorted(path.glob('*.json')):
        summary = json.loads(source.read_text())
        datasets.add(summary['dataset'])
        with gzip.open(source.with_suffix('.tsv.gz'),'rt') as stream:
            group, n, tails = check(summary,csv.DictReader(stream,delimiter='\t'))
        counts[group] += 1
        units[group] += n
        flagged[group] += tails
    if len(datasets)!=406 or counts!={'grid':199,'spots':199,'areas':8}:
        raise ValueError('Incomplete coverage')
    print(json.dumps(dict(datasets=counts,units=units,flagged=flagged),sort_keys=True))


if __name__=='__main__':
    main()
