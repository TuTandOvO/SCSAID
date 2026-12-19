"""Export outstanding library evidence from the reviewed release, including QC exclusions."""
import csv
import json
from pathlib import Path
import sys

from atac.eligibility import FAMILIES, LIMIT, PARENTS, POOLS, SCRATCH, SHORT, check
from metadata.build import GSE226425_CONFLICTS, GSE226425_MARK_NOTE


ROOT = Path(__file__).resolve().parent
GEO = 'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc='


def matrices():
    series = {acc: study for study, samples in FAMILIES.items() for acc in samples}
    for acc, (found, total) in SHORT.items():
        yield ('scATAC', series[acc], acc, 'Excluded',
               f'{found:,} of {total:,} barcodes matched',
               f"Reconcile {total-found:,} unmatched barcode{'s' if total-found > 1 else ''} and repeat fragment QC.", GEO+acc)
    repairs = {
        'GSM7088429': 'Recover SRR23747723–25 and verify the combined library.',
        'GSM7108146': 'Complete SRR23924621.',
        'GSM7244925': 'Complete SRR24332472.',
        'GSM7244926': 'Complete SRR24332471.',
        **{acc: 'Rebuild fragments from the source alignment with adequate temporary storage.' for acc in SCRATCH},
    }
    check(set(repairs) == set(LIMIT) | set(SCRATCH) | {'GSM7088429'}, 'Fragment recovery roster')
    for acc, repair in repairs.items():
        yield ('scATAC', series[acc], acc, 'Excluded', 'Fragment recovery incomplete',
               repair+' Verify barcodes and repeat singlet QC.', GEO+acc)
    for pool, (total, unique) in POOLS.items():
        yield ('scATAC', 'GSE232908', pool+' matrix ('+', '.join(sorted(PARENTS[pool]))+')',
               'Excluded', f'{total:,} full identifiers with {unique:,} distinct suffixes',
               'Obtain a verified mapping from pooled reads to full cell IDs. Retain the prefixes.',
               GEO+'GSE232908')


def libraries():
    script = (ROOT/'shared_web/assets/epigenomics-tracks.js').read_text()
    tracks = json.loads(script.split('window.epigenomicsTracks=', 1)[1].rstrip(';\n'))['libraries']
    wgbs = json.loads((ROOT/'assets/wgbs-qc.json').read_text())['samples']
    check(len(tracks) == 375 and len(wgbs) == 26, 'Track inventory')
    check(set(wgbs) == {acc for acc, r in tracks.items() if r['assay'] == 'WGBS'}, 'WGBS inventory')
    check({acc for acc, r in tracks.items() if r.get('excluded') == 'conflicting_histone_identity'}
          == GSE226425_CONFLICTS, 'Histone conflict roster')
    reasons = {
        'raw_mapping_below_20_percent': 'Raw mapping below 20%',
        'less_than_50_percent_reads_retained_after_trimming': 'Read retention below 50% after trimming',
    }
    for acc, record in sorted(tracks.items()):
        study, reason = record['study'], record.get('excluded')
        if acc in wgbs:
            row = wgbs[acc]
            check(row['study'] == study and len(row['uses']) == 6 and set(row['uses'].values()) == {'HOLD'}
                  and set(row['pendingTechnical']) == {'mbias_resolved','conversion_verified'}, acc)
            yield ('WGBS', study, acc, 'Exploratory display only', 'All six scientific uses on hold',
                   'Review corrected read-end bias and verify conversion evidence for this library.',
                   GEO+acc)
        elif reason == 'conflicting_histone_identity':
            check(study == 'GSE226425' and record['mark'] is None, acc)
            yield (record['assay'], study, acc, 'Excluded from comparison', GSE226425_MARK_NOTE,
                   'Keep excluded until a corrected record or library log confirms the antibody used for this sample.',
                   GEO+acc)
        elif reason:
            yield (record['assay'], study, acc, 'QC exclusion', reasons[reason],
                   'Retain the exclusion unless new quality evidence passes review.', GEO+acc)


if __name__ == '__main__':
    atac, epi = list(matrices()), list(libraries())
    check(len(atac) == 17 and len(epi) == 34 and len({r[2] for r in atac+epi}) == 51, 'Review counts')
    out = csv.writer(sys.stdout)
    out.writerow(['Assay', 'Study', 'Library or matrix', 'Status', 'Evidence', 'Disposition', 'Source'])
    out.writerows(sorted(atac+epi))
