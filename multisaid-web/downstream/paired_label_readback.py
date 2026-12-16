"""Private GSE312129 label and accessibility checks. Never emit cell-level assignments."""
import argparse
from collections import Counter
import csv
import gzip
import hashlib
import json
from math import log2
from pathlib import Path
from statistics import median

import h5py
import numpy as np
from scipy.stats import rankdata
from sklearn.preprocessing import normalize

from cicero_hc_inputs import MANIFEST, digest, matrix, require, strings, verify_source
from paired_fragment_replay import DIGEST, PAIRED, REPORT, selected_cells

PINS = {
    'paired-expression': DIGEST[PAIRED+'/summary.json'],
    'scsaid-reference-audit': 'aa9c3ed2cfd0227cdc41d215456a217807a04f0c897c51361f2d2c62ae60014d',
    'scsaid-annotation-readback': '39d7bda36079d43ed382a908962cbad317f010481d925234710b0e98ae454968',
    'paired-accessibility-review': '1b42b1965a60de55e6ac8b2c08408c57a85cf0bc7596a5f5d275e65085fc63b8'
}
UNRESOLVED = 'Unresolved'
HC3 = 'GSM9338167'
WINDOWS = (2000, 10000, 50000)
MINIMUM = 30


def pinned(path, expected):
    require(digest(path) == expected, 'Unexpected input '+path.name)
    return json.loads(path.read_text())


def supported(ref, level):
    rows = ref['validation'][level]['by_prediction']
    labels = [r['label'] if level == 'gross' else tuple(r['label']) for r in rows]
    axis = ref['native_gross_labels'] if level == 'gross' else list(map(tuple, ref['native_fine_paths']))
    require(labels == axis and len(set(labels)) == len(axis), 'Reference axis differs')
    return {label for label, r in zip(labels, rows) if r['called_cells'] >= 60 and
            r['study_count'] >= 2 and r['correct_calls'] * 10 >= 9 * r['called_cells']}


def assignments(rows, ids, depth, keep, support, receipt, review):
    require(len(rows) == len(ids) == len(depth) == len(keep) == receipt['rows'] == review['nuclei'],
            'Label cohort differs')
    broad, fine = [], []
    substitutions = Counter()
    for row, identity, total, passed in zip(rows, ids, depth, keep):
        require(row['cell_id'] == identity and int(row['peak_depth']) == total and
                row['external_source'] == 'paired_RNA_candidate', 'Invalid label provenance')
        parent, child = [UNRESOLVED if row[key] == 'unresolved' else row[key]
                         for key in ('external_label', 'external_fine')]
        require(parent == UNRESOLVED or (passed and parent in support[0]), 'Unsupported parent')
        require(child == UNRESOLVED or (parent != UNRESOLVED and (parent, child) in support[1]),
                'Unsupported child')
        broad.append(parent)
        fine.append(child)
        if row['preferred_label'] != row['external_label']:
            require(parent == UNRESOLVED and row['label_evidence'] == 'reference_and_panel',
                    'Unexpected label substitution')
            substitutions[row['preferred_label']] += 1
    paths = Counter(zip(broad, fine))
    expected = [{'gross': p, 'fine': c, 'count': n} for (p, c), n in sorted(paths.items())]
    require(expected == sorted(receipt['fine_path_counts'], key=lambda x: (x['gross'], x['fine'])) and
            dict(Counter(broad)) == receipt['gross_counts'] == review['broad_counts'], 'Label totals differ')
    gross, detail = receipt['gross_review'], receipt['fine_review']
    require(gross == review['broad_review'] and detail == review['fine_review'] and
            sum(gross.values()) == sum(detail.values()) == len(rows) and
            gross['paired_rna_qc'] == int((~keep).sum()) and
            gross['candidate'] == len(rows)-broad.count(UNRESOLVED) and
            detail['unresolved_parent'] == broad.count(UNRESOLVED) and
            detail['candidate'] == len(rows)-fine.count(UNRESOLVED), 'Review totals differ')
    return np.array(broad), np.array(fine), dict(substitutions)


def loci(counts, chrom, start, end, broad, anchors):
    total = counts.sum(axis=1, dtype=np.int64).A1
    rows = []
    for gene, anchor in anchors.items():
        target = broad == anchor['expected_gross_label']
        other = ~target & (broad != UNRESOLVED)
        tss = anchor['tss0']
        for width in WINDOWS:
            peaks = (chrom == anchor['chrom']) & (start <= tss + width) & (end > tss - width)
            row = dict(gene=gene, window_either_side_bp=width, overlapping_peaks=int(peaks.sum()),
                       expected_label_nuclei=int(target.sum()), other_broad_label_nuclei=int(other.sum()))
            if peaks.any() and min(target.sum(), other.sum()) >= MINIMUM:
                local = counts[:, peaks].sum(axis=1, dtype=np.int64).A1
                a, b = int(local[target].sum()), int(local[other].sum())
                x, y = int(total[target].sum()), int(total[other].sum())
                require(min(x, y) > 0 and np.all(local <= total), 'Invalid local depth')
                row.update(expected_label_hits=a, other_label_hits=b, expected_label_total_counts=x,
                           other_label_total_counts=y,
                           log2_fold_depth_normalized=log2(((a+.5)/(x+1))/((b+.5)/(y+1))))
            rows.append(row)
    return rows


def compare(rows, expected):
    key = lambda r: (r['gene'], r['window_either_side_bp'])
    require(len(rows) == len(expected) == len(set(map(key, rows))), 'Missing or duplicate window')
    for a, b in zip(sorted(rows, key=key), sorted(expected, key=key)):
        require(a.keys() == b.keys(), 'Window eligibility differs')
        for field, value in a.items():
            if isinstance(value, float):
                require(abs(value-b[field]) < 1e-12, 'Window statistic differs')
            else:
                require(value == b[field], 'Window field differs: '+field)


def summarize(rows, anchors):
    summary = []
    for gene in anchors:
        for width in WINDOWS:
            scores = [r['log2_fold_depth_normalized'] for r in rows if r['gene'] == gene and
                      r['window_either_side_bp'] == width and 'log2_fold_depth_normalized' in r]
            summary.append(dict(gene=gene, window_either_side_bp=width, eligible_libraries=len(scores),
                                positive_libraries=sum(x > 0 for x in scores),
                                median_log2_fold_depth_normalized=median(scores) if scores else None))
    return summary


def auc(scores, target):
    n = int(target.sum())
    return float((rankdata(scores)[target].sum() - n*(n+1)/2) / (n*(len(target)-n)))


def screen(counts, ids, broad, fine, support):
    """Two-way held-out descriptive discrimination on native peaks within one library."""
    x = counts.astype(float)
    x.data[:] = 1
    x = normalize(x)
    depth = counts.sum(axis=1, dtype=np.int64).A1
    order = sorted(range(len(ids)), key=lambda i: hashlib.sha256(ids[i].encode()).digest())
    fold = np.zeros(len(ids), dtype=bool)
    strata = Counter()
    for i in order:
        path = (broad[i], fine[i])
        fold[i] = strata[path] % 2
        strata[path] += 1
    results = []
    for p, c in [(p, None) for p in sorted(support[0])] + sorted(support[1]):
        if c is None:
            called, inside = broad != UNRESOLVED, broad == p
        else:
            called = (broad == p) & (fine != UNRESOLVED)
            inside = called & (fine == c)
        outside = called & ~inside
        row = dict(gross=p, fine=c, target=int(inside.sum()), other=int(outside.sum()))
        results.append(row)
        if min(row['target'], row['other']) < MINIMUM:
            row['status'] = 'insufficient_support'
            continue
        scores = []
        for test in (fold, ~fold):
            a, b = inside & ~test, outside & ~test
            held = test & called
            require(a.any() and b.any() and (inside & held).any() and (outside & held).any(),
                    'Empty fold')
            centroids = normalize(np.vstack([x[a].sum(axis=0).A1, x[b].sum(axis=0).A1]))
            similarity = x[held] @ (centroids[0] - centroids[1])
            direction = 1 if depth[a].mean() >= depth[b].mean() else -1
            scores.append(dict(auc=auc(similarity, inside[held]),
                               depth_auc=auc(direction * depth[held], inside[held]),
                               test_target=int(inside[held].sum()), test_other=int(outside[held].sum())))
        row.update(status='exploratory', folds=scores)
    return results


def library(native, entry, record, calls, review, common, support, anchors):
    gsm = record['sample']
    require(calls['atac_matrix_sha256'] == common['matrix_sha256'] and
            record['canonical_atac_sha256'] in common['inputs_sha256'].values() and
            common['cells'] == record['matched_retained_atac_cells'] == calls['rows'] and
            common['ordered_barcode_sha256'] ==
            calls['ordered_barcodes_sha256'] == record['ordered_barcode_sha256'], 'Pairing axis differs')
    barcodes, keep, _ = selected_cells(native, record, common)
    ids = [gsm+'::'+bc for bc in barcodes]
    with h5py.File(native/'native/human/GSE312129'/(gsm+'.h5ad')) as h:
        peaks = strings(h['var/_index'])
        chrom = strings(h['var/chrom'])
        start, end = (h['var/'+k][:].astype(np.int64) for k in ('start', 'end'))
        require(np.array_equal(peaks, [f'{c}:{a}-{b}' for c, a, b in zip(chrom, start, end)]),
                'Coordinate mismatch')
        x = matrix(h['X'], (len(ids), len(peaks)))
        depth = x.sum(axis=1, dtype=np.int64).A1
        require(np.array_equal(depth, h['obs/total_peak_counts'][:]) and np.all(depth > 0),
                'Depth mismatch')
    geo = native/'geo'/Path(record['source_multiome_path']).name
    patch = 0 if gsm == 'GSM9338143' else 2 if 'GSM9338151' <= gsm <= 'GSM9338161' else 1
    producer = f'cellranger-arc-2.0.{patch}'
    require(verify_source(geo, x, barcodes, peaks, producer=producer) == record['source_multiome_barcodes'],
            'GEO barcode count differs')
    path = native/entry['path']
    require(entry['scientific_status'] == 'HOLD' and entry['study'] == 'GSE312129' and
            entry['library'] == gsm and digest(path) == entry['sha256'], 'Wrong label input')
    with gzip.open(path, 'rt') as f:
        rows = list(csv.DictReader(f, delimiter='\t'))
    broad, fine, substitutions = assignments(rows, ids, depth, keep, support, calls, review)
    replay = loci(x, chrom, start, end, broad, anchors)
    compare(replay, review['loci'])
    return dict(sample=gsm, producer=producer, labels_sha256=entry['sha256'], cells=len(ids),
                gross_review=calls['gross_review'], fine_review=calls['fine_review'],
                ignored_fallbacks=substitutions, loci=replay,
                screen_status='source_discrepancy' if gsm == HC3 else 'exploratory',
                contrasts=[] if gsm == HC3 else screen(x, ids, broad, fine, support))


def audit(native, receipts, inventory):
    common = pinned(inventory, REPORT)
    catalog = pinned(native/'atac.json', MANIFEST)
    reports = {k: pinned(receipts/f'atac-GSE312129-{k}.json', pin) for k, pin in PINS.items()}
    expression = reports['paired-expression']
    ref = reports['scsaid-reference-audit']
    calls = reports['scsaid-annotation-readback']
    review = reports['paired-accessibility-review']
    require(all(x['admission'] == 'evidence_only' for x in reports.values()) and
            calls['ccre_aggregate_report_sha256'] == REPORT and
            calls['native_hierarchy'] == ['Gross_Map', 'Fine_Map'] and
            ref['paired_expression_receipt_sha256'] == calls['paired_expression_sha256'] ==
            review['paired_expression_sha256'] == PINS['paired-expression'] and
            ref['model_sha256'] == calls['reference_model_sha256'] and
            calls['reference_sha256'] == review['scsaid_reference_sha256'] == PINS['scsaid-reference-audit'] and
            review['minimum_called_nuclei_per_group'] == MINIMUM, 'Unlinked receipts')
    support = supported(ref, 'gross'), supported(ref, 'fine')
    anchors = review['expected_lineages']
    expected = {f'GSM{i}' for i in range(9338143, 9338170, 2)}
    for report in (expression, calls, review):
        require(len(report['libraries']) == 14 and {r['sample'] for r in report['libraries']} == expected,
                'Incomplete study')
    results = []
    for gsm in sorted(expected):
        entry, = [r for r in catalog['artifacts'] if r['path'] == f'libraries/{gsm}/final_cells.tsv.gz']
        inputs = [next(r for r in report['libraries'] if r['sample'] == gsm)
                  for report in (expression, calls, review)]
        item, = [r for r in common['libraries'] if r['study'] == 'GSE312129' and r['sample'] == gsm]
        result = library(native, entry, *inputs, item, support, anchors)
        results.append(result)
        print(gsm, result['cells'], result['screen_status'], flush=True)
    summary = summarize([row for item in results for row in item['loci']], anchors)
    compare(summary, review['summary'])
    require(sum(r['cells'] for r in results) == 56853, 'Incorrect study size')
    return dict(schema='multisaid-paired-label-readback-v1', scientific_status='HOLD',
                release_eligible=False, admission='evidence_only', manifest_sha256=MANIFEST,
                receipts=PINS, inventory_sha256=REPORT, archived_summary=summary, libraries=results)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for field in ('native', 'receipts', 'inventory', 'output'):
        parser.add_argument(field, type=Path)
    args = parser.parse_args()
    result = audit(args.native, args.receipts, args.inventory)
    with args.output.open('x') as out:
        out.write(json.dumps(result, indent=2, allow_nan=False)+'\n')
    print('Private readback', digest(args.output))
