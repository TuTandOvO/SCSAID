"""Replay four ATAC shortfall rosters, one author recovery and three pooled matrices.

Inputs are read-only. This check never prints cell identifiers or changes eligibility.
The HDF5 check needs h5py and numpy. Aggregate and pooled checks use the standard library.
"""

import argparse
from array import array
from collections import Counter, defaultdict
import csv
import gzip
from hashlib import sha256
from itertools import combinations
import json
import math
from pathlib import Path
import re
import xml.etree.ElementTree as ET

from eligibility import FOLLOWUP, HISTORICAL_SHORT, POOLS, SHORT, UPDATED_SHORT, pooled


def require(ok, where):
    if not ok:
        raise ValueError(f"Review changed evidence for {where}")


def inspect(root, gsm, matched, total):
    """Compare each observation to the corresponding fragment-QC row in order."""
    import h5py
    import numpy as np

    recovery = root / 'held_recovery_20261121'
    receipts = [
        p
        for folder in ('libraries/', '')
        for p in recovery.glob(f'gse*/{folder}{gsm}/strict_qc/fragment_qc_result.json')
    ]
    if gsm in UPDATED_SHORT:
        require(not receipts, gsm)
        folder = root / FOLLOWUP
        if gsm == 'GSM7244925':
            from verify_roster import HUMAN_HOLD_SAMPLE, followup, table

            held = table(root, 'unified_release_20261123_v6/held_objects.tsv')
            key = ('GSE230842', HUMAN_HOLD_SAMPLE)
            require(followup(root, gsm, *key, held[key])['scope'] == 'incomplete match', gsm)
            folder = folder / 'long'
        receipts = [folder / gsm / 'strict_qc' / 'fragment_qc_result.json']
    require(len(receipts) == 1, gsm)
    record = json.loads(receipts[0].read_bytes())
    require(
        record['sample'].split('_')[0] == gsm
        and (record['matched_barcodes'], record['matrix_barcodes']) == (matched, total),
        gsm,
    )
    with h5py.File(record['path'], 'r') as src:
        obs, x = src['obs'], src['X']
        col = obs['source_barcode']
        if isinstance(col, h5py.Dataset):
            ids = col.asstr()[:]
        else:
            cats, codes = col['categories'].asstr()[:], col['codes'][:]
            require(0 <= codes.min() and codes.max() < len(cats), gsm)
            ids = cats[codes]
        require(len(ids) == len(set(ids)) == total, gsm)
        require(x.attrs['encoding-type'] == 'csr_matrix' and x.attrs['shape'][0] == total, gsm)
        ptr = x['indptr'][:].astype('int64')
        size = np.diff(ptr)
        require(
            len(size) == total
            and ptr[0] == 0
            and ptr[-1] == len(x['data']) == len(x['indices'])
            and size.min() >= 0,
            gsm,
        )
        absent = np.zeros(total, dtype=bool)
        table = Path(record['qc_table'])
        opener = gzip.open if table.suffix == '.gz' else open
        count = 0
        with opener(table, 'rt', newline='') as stream:
            for count, row in enumerate(csv.DictReader(stream, delimiter='\t'), 1):
                fragments = float(row['fragment_records'])
                require(fragments.is_integer(), gsm)
                require(count <= total and row['source_barcode'] == ids[count - 1] and fragments >= 0, gsm)
                absent[count - 1] = fragments == 0
        require(count == total and total - absent.sum() == matched, gsm)
        missing = size[absent]
        reported = obs['n_peaks_detected'][:][absent].astype('float64')
        require(np.isfinite(reported).all() and (reported == np.floor(reported)).all(), gsm)

        if gsm == 'GSM7244925':
            require(missing.tolist() == [241, 75, 124, 68, 97] and np.array_equal(missing, reported), gsm)

        def describe(values):
            return [int(values.min()), float(np.median(values)), int(values.max())]

        return dict(
            sample=gsm,
            matched=matched,
            total=total,
            unmatched=int(absent.sum()),
            no_entries_all=int((size == 0).sum()),
            matched_empty=int((size[~absent] == 0).sum()),
            missing_empty=int((missing == 0).sum()),
            missing_entries=describe(missing),
            missing_1_entry=int((missing == 1).sum()),
            missing_under_10=int((missing < 10).sum()),
            missing_ge_500=int((missing >= 500).sum()),
            matched_ge_500=int((size[~absent] >= 500).sum()),
            missing_nonACGT=sum(not re.fullmatch(r'[ACGT]{16}(-[0-9]+)?', b) for b in ids[absent]),
            n_peaks_detected=describe(reported),
        )


def row(label, *numbers):
    return '| ' + label + ' | ' + ' | '.join(f'{n:,}' for n in numbers) + ' |'


def compare(line, summary):
    require(summary.count(line) == 1, line.split('|')[1].strip())
    print(line)


def verify_index_counts(record, matrix, sample, expected):
    """Check run totals and the partition of matrix rows, without accepting new barcode assignments."""
    runs = record['runs']
    require({r['run'] for r in runs} == set(expected) and len(runs) == len(expected), sample)
    for r in runs:
        require(r['spots'] == expected[r['run']] and re.fullmatch(r'[a-f0-9]{64}', r['checksum']), sample)
        require(0 <= r['ambiguous'] <= r['spots'] - r['hit']
                and 5 <= r['gate'] <= r['seen'] <= min(matrix['total'], r['hit']), sample)
    groups = record['by_row']
    require(set(groups) == {'has_fragments', 'no_exact_index', 'index_without_fragments'}, sample)
    matched, absent, present = (groups[k] for k in ('has_fragments', 'no_exact_index', 'index_without_fragments'))
    for group in groups.values():
        require(all(type(v) is int and v >= 0 for v in group.values()), sample)
        require(sum(group[k] for k in ('empty', 'one', 'two_to_nine', 'ten_or_more')) == group['rows'], sample)
        require(group['exact_spots'] <= group['rows'] * group['max_spots'], sample)
        require(group['peak_entries'] >= group['one'] + 2 * group['two_to_nine'] + 10 * group['ten_or_more'], sample)
    require(matched['rows'] == matrix['matched'] and matched['empty'] == matrix['matched_empty']
            and matched['exact_spots'] >= matched['rows'], sample)
    require(absent['exact_spots'] == absent['max_spots'] == 0 and present['exact_spots'] >= present['rows'], sample)
    require(matched['exact_spots'] + present['exact_spots'] == sum(r['hit'] for r in runs), sample)
    gaps = (absent, present)
    require(sum(g['rows'] for g in gaps) == matrix['unmatched']
            and sum(g['empty'] for g in gaps) == matrix['missing_empty']
            and sum(g['one'] for g in gaps) == matrix['missing_1_entry']
            and sum(g['ten_or_more'] for g in gaps) == matrix['unmatched'] - matrix['missing_under_10']
            and max(g['max_entries'] for g in gaps) == matrix['missing_entries'][-1], sample)
    return (len(runs), sum(expected.values()), absent['rows'], present['rows'],
            absent['rows'] - absent['empty'], present['rows'] - present['empty'])


def index_scans(matrices, summary):
    # The SRA run counts are fixed independently of the scan summaries.
    runs = {
        'GSM7088428': {'SRR23747726': 58043956, 'SRR23747727': 66481070,
                       'SRR23747728': 52300680, 'SRR23747729': 67880598},
        'GSM7088429': {'SRR23747722': 77675666, 'SRR23747723': 61051907,
                       'SRR23747724': 80797657, 'SRR23747725': 69122910},
        'GSM8881628': {'SRR32924719': 214315708, 'SRR32924720': 229997061},
        'GSM8881629': {'SRR32924717': 205113854, 'SRR32924718': 219820175},
        'GSM8881630': {'SRR32924715': 135302354, 'SRR32924716': 145261383},
        'GSM8881631': {'SRR32924713': 86845580, 'SRR32924714': 92418676},
    }
    payload = Path(__file__).with_name('index_scans.json').read_bytes()
    digest = 'a55885c71574a13a8e325c05d50c423ae94f50bc175678c05cea9dcb8bbb16ff'
    require(sha256(payload).hexdigest() == digest, 'archived index scans')
    scans = json.loads(payload)
    require(set(scans) == set(runs) == set(matrices), 'six scanned libraries')
    values = []
    for sample, record in scans.items():
        numbers = verify_index_counts(record, matrices[sample], sample, runs[sample])
        compare(row(sample, *numbers), summary)
        values.append(numbers)
    totals = tuple(map(sum, zip(*values)))
    compare(row('All six', *totals), summary)
    require(totals[:2] == (16, 1862429235) and sum(totals[2:4]) == 288446 and sum(totals[4:]) == 79249,
            'archived index totals')
    print('Verified 16 index scans across six libraries. All remain excluded.')


def shortfalls(args, summary):
    matrices = {}
    large = Counter()
    totals = Counter()
    max_entries = 0
    if args.historical:
        label, roster = 'Original', HISTORICAL_SHORT
    elif args.pre_author:
        label, roster = 'First follow-up', {**HISTORICAL_SHORT, 'GSM7088429': UPDATED_SHORT['GSM7088429']}
    elif args.post_author:
        label, roster = 'After author recovery', {k: v for k, v in SHORT.items() if k != 'GSM7244925'}
    else:
        label, roster = 'Current', SHORT
    for gsm, (found, total) in sorted(roster.items()):
        d = (
            inspect(args.root, gsm, found, total)
            if args.root
            else json.loads((args.receipts / (gsm + '.json')).read_bytes())
        )
        missing = total - found
        require((d['sample'], d['matched'], d['total'], d['unmatched']) == (gsm, found, total, missing), gsm)
        low, median, high = d['missing_entries']
        empty, one, small = d['missing_empty'], d['missing_1_entry'], d['missing_under_10']
        require(0 <= empty <= empty + one <= small <= missing and d['missing_nonACGT'] == 0, gsm)
        require(
            d['matched_empty'] + empty == d['no_entries_all']
            and 0 <= d['matched_empty'] <= found - d['matched_ge_500'],
            gsm,
        )
        require(0 <= low <= median <= high and d['missing_entries'] == d['n_peaks_detected'], gsm)
        if gsm == 'GSM7244925':
            require((total, found, missing) == (11480, 11475, 5) and (low, median, high) == (68, 97, 241)
                    and empty == one == small == d['missing_ge_500'] == d['matched_empty'] == 0
                    and d['matched_ge_500'] == 8987, gsm)
            compare(row(gsm, total, found, missing, low, int(median), high), summary)
        elif missing == 1:
            require(low == median == high and high > 0 and not empty, gsm)
            require(d['missing_ge_500'] == int(high >= 500), gsm)
            compare(row(gsm, total, found, high), summary)
        else:
            require(low == median == 0 and high < 500 and d['missing_ge_500'] == 0, gsm)
            matrices[gsm] = d
            bins = (empty, one, small - empty - one, missing - small)
            require(sum(bins) == missing and min(bins) >= 0, gsm)
            compare(row(gsm, missing, *bins, high), summary)
            large.update(dict(zip(('empty', 'one', 'two_to_nine', 'ten_plus'), bins)))
            large.update(missing=missing, matched=found, total=total)
            max_entries = max(max_entries, high)
        totals.update(missing=missing, matched=found, total=total, nonempty=missing - empty)
    if args.historical:
        expected = dict(
            empty=176964,
            one=49672,
            two_to_nine=9960,
            ten_plus=1358,
            missing=237954,
            matched=2462479,
            total=2700433,
        )
        all_counts = dict(matched=2485960, total=2723917, missing=237957, nonempty=60993)
    else:
        expected = dict(
            empty=209197,
            one=63405,
            two_to_nine=13646,
            ten_plus=2198,
            missing=288446,
            matched=2923314,
            total=3211760,
        )
        if args.pre_author:
            all_counts = dict(matched=2946795, total=3235244, missing=288449, nonempty=79252)
        elif args.post_author:
            all_counts = dict(matched=2938178, total=3226626, missing=288448, nonempty=79251)
        else:
            all_counts = dict(matched=2949653, total=3238106, missing=288453, nonempty=79256)
    require(large == expected, 'large shortfalls')
    require(totals == all_counts, 'all shortfalls')
    compare(row(label, len(roster), totals['total'], totals['matched'], totals['missing'],
                large['empty'], totals['nonempty']), summary)
    compare(
        row(
            'Historical' if args.historical else 'Current',
            large['missing'],
            large['empty'],
            large['one'],
            large['two_to_nine'],
            large['ten_plus'],
            max_entries,
        ),
        summary,
    )
    if not (args.historical or args.pre_author):
        index_scans(matrices, summary)
    print(len(roster), 'matrices', dict(totals))


def author(directory, summary):
    """Check the complete author fragment comparison and strict scoring in source order."""
    from verify_roster import AUTHOR_RECEIPTS, UPDATED_PASSES, file_sha256

    gsm, study = 'GSM5696149', 'GSE189210'
    for name, pin in AUTHOR_RECEIPTS.items():
        require(file_sha256(directory / name) == pin, name)
    src = json.loads((directory / 'sources.json').read_bytes())
    match = json.loads((directory / 'comparison.json').read_bytes())
    folder = directory / 'strict_qc' / 'singlets' / study / gsm
    metrics = directory / 'strict_qc' / 'GSEs' / study / gsm / 'fragment_QC_metrics.tsv.gz'
    scores = folder / 'doublet_scores.tsv.gz'
    cells = directory / (gsm + '_singlecell.csv.gz')
    barcodes = directory / (gsm + '_barcodes.tsv.gz')
    require(match['source_sha'] == AUTHOR_RECEIPTS['sources.json'] and
            file_sha256(metrics) == match['qc_sha'] and
            file_sha256(scores) == '5d5b34c2f6ee91fb9441e328b3e8b5792a3610e6e225e94936558950524acca5',
            'author strict tables')
    for path in (cells, barcodes):
        require(file_sha256(path) == src['files'][path.name]['sha256'], path.name)
    with gzip.open(cells, 'rt') as f:
        called = [r for r in csv.DictReader(f) if r['is__cell_barcode'] == '1']
    by_id = {r['barcode']: r for r in called}
    with gzip.open(barcodes, 'rt') as f:
        axis = [r.rstrip() for r in f]
    with gzip.open(metrics, 'rt') as f:
        qc = list(csv.DictReader(f, delimiter='\t'))
    with gzip.open(scores, 'rt') as f:
        scored = list(csv.DictReader(f, delimiter='\t'))
    before, eligible, removed, retained, pin = UPDATED_PASSES[gsm]
    require(len(called) == len(by_id) == len(axis) == len(qc) == before == match['exact_record_counts']
            and set(by_id) == set(axis) and match['strict_status'] == 'PASS', 'author barcode coverage')
    tested = []
    counts = Counter()
    for key, r in zip(axis, qc):
        item = by_id[key]
        total = int(r['fragment_records'])
        depth, flank = int(r['nuclear_records']), int(r['tss_flank_insertions'])
        require(r['source_barcode'] == key and r['barcode_id'] == gsm+'::'+key
                and int(item['passed_filters']) == total == depth + int(r['mito_records'])
                and total > 0, 'ordered author counts')
        counts.update(records=total, author_peaks=int(item['peak_region_fragments']),
                      union_peaks=int(r['fragments_in_peak_union']))
        if depth >= 1000 and flank >= 10:
            tss = int(r['tss_center_insertions']) / flank * (200 / 101)
            require(math.isclose(float(r['TSS_101bp_over_distal_200bp']), tss), 'TSS')
            if tss >= 4:
                tested.append(r['barcode_id'])
    require(counts['records'] == match['total_qc_records'] == match['total_author_records']
            and len(tested) == eligible and tested == [r['barcode_id'] for r in scored], 'eligible cells')
    probabilities = [float(r['doublet_probability']) for r in scored]
    require(all(0 <= x <= 1 for x in probabilities) and sum(x > .5 for x in probabilities) == removed
            and eligible - removed == retained, 'singlet counts')
    rec = json.loads((folder / 'receipt.json').read_bytes())
    require((rec['cells_before'], rec['depth_tss_eligible_cells'], rec['doublets_removed'],
             rec['cells_after'], rec['sha256']) == UPDATED_PASSES[gsm] and rec['status'] == 'PASS'
            and rec['cells_scored'] == eligible, 'singlet receipt')
    gap = qc[src['gap_row_zero_based']]
    require(int(gap['fragment_records']) == match['former_gap_records'] == 7702
            and dict(zip(tested, probabilities))[gap['barcode_id']] <= .5, 'former gap')
    compare(row(gsm, before, counts['records'], eligible, removed, retained), summary)
    compare(row(gsm, counts['author_peaks'], counts['union_peaks'],
                counts['author_peaks'] - counts['union_peaks']), summary)


def collisions(directory, summary):
    """Replay the public checksums, then compare every same-suffix column pair."""
    pooled(directory)
    suffixes = {}
    totals = Counter()
    for pool in POOLS:
        prefix = 'GSE232908_' + pool + '_'
        with gzip.open(directory / (prefix + 'barcodes.tsv.gz'), 'rt') as stream:
            ids = [s.strip().split('#') for s in stream]
        groups = defaultdict(list)
        for i, (key, barcode) in enumerate(ids, 1):
            require(re.fullmatch('[ACGT]{32}', barcode), pool)
            groups[barcode].append(i)
        suffixes[pool] = set(groups)
        repeated = [g for g in groups.values() if len(g) > 1]
        columns = {i: array('Q') for g in repeated for i in g}
        with gzip.open(directory / (prefix + 'matrix.mtx.gz'), 'rb') as stream:
            height, width, length = map(int, next(r for r in stream if not r.startswith(b'%')).split())
            count = 0
            for count, r in enumerate(stream, 1):
                peak, col, value = map(int, r.split())
                require(1 <= peak <= height and 1 <= col <= width and 0 < value < 2**32, pool)
                if col in columns:
                    seq = columns[col]
                    require(not seq or (seq[-1] >> 32) < peak, pool)
                    seq.append((peak << 32) | value)
            require(count == length, pool)
        comparisons = 0
        for group in repeated:
            for x, y in combinations(group, 2):
                a, b = columns[x], columns[y]
                require(a and b and a != b, pool)
                require(len(a) != len(b) or any((u >> 32) != (v >> 32) for u, v in zip(a, b)), pool)
                comparisons += 1
        require(
            Counter(map(len, repeated)) == {'AN': {2: 1721}, 'TE': {2: 543}, 'UV': {2: 60, 3: 1}}[pool], pool
        )
        compare(
            row(
                pool,
                len({k for k, b in ids}),
                len(ids),
                len(groups),
                len(repeated),
                len(columns),
                comparisons,
            ),
            summary,
        )
        totals.update(ids=len(ids), affected=len(columns), comparisons=comparisons)
    require(not suffixes['AN'].intersection(suffixes['TE']), 'joint AN/TE run')
    require(totals == dict(ids=14674, affected=4651, comparisons=2327), 'pooled totals')


def sra(path):
    expected = {
        'GSM7391740': ('SRX20679049', 'SRR24918261'),
        'GSM7391741': ('SRX20679050', 'SRR24918262'),
        'GSM7391742': ('SRX20679051', 'SRR24918263'),
    }
    observed = {}
    for r in ET.parse(path).iter('RUN'):
        gsm = r.get('alias').removesuffix('_r1')
        require(gsm not in observed, 'SRA roster')
        observed[gsm] = (r.find('EXPERIMENT_REF').get('accession'), r.get('accession'))
        files = [
            x.get('filename').split('_')[-2]
            for x in r.findall('SRAFiles/SRAFile')
            if x.get('supertype') == 'Original'
        ]
        require(sorted(files) == ['I1', 'I2', 'R1', 'R2'], gsm)
        require([int(x.get('average')) for x in r.findall('Statistics/Read')] == [36, 36, 16, 16], gsm)
    require(observed == expected, 'SRA roster')
    print('Three SRA runs with two 36-base reads and two 16-base indexes.')


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    group = p.add_mutually_exclusive_group()
    group.add_argument('--root', type=Path, help='ATAC root containing held_recovery_20261121')
    group.add_argument('--receipts', type=Path, help='private directory of aggregate JSON summaries')
    p.add_argument('--pools', type=Path, help='GEO series directory containing the nine GSE232908 downloads')
    p.add_argument('--sra', type=Path, help='NCBI efetch XML for the three SRA experiments')
    p.add_argument('--summary', type=Path, default=Path(__file__).with_name('HELD_EVIDENCE.md'))
    periods = p.add_mutually_exclusive_group()
    periods.add_argument('--historical', action='store_true', help='Replay the original eight shortfalls')
    periods.add_argument('--pre-author', action='store_true', help='Replay nine shortfalls before the author recovery')
    periods.add_argument('--post-author', action='store_true', help='Replay eight shortfalls before GSE230842')
    p.add_argument('--author', type=Path, help='GSM5696149 author recovery directory')
    args = p.parse_args()
    if not any([args.root, args.receipts, args.pools, args.sra, args.author]):
        p.error('Supply at least one evidence source.')
    if (args.historical or args.pre_author or args.post_author) and not (args.root or args.receipts):
        p.error('A shortfall replay needs --root or --receipts.')
    report = args.summary.read_text(encoding='utf-8')
    if args.root or args.receipts:
        shortfalls(args, report)
    if args.author:
        author(args.author, report)
    if args.pools:
        collisions(args.pools, report)
    if args.sra:
        sra(args.sra)
