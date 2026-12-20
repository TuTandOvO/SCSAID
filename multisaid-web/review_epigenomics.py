"""Export outstanding library evidence from the reviewed release, including QC exclusions."""
import csv
import json
from pathlib import Path
import sys

from atac.eligibility import FAMILIES, LIMIT, PARENTS, POOLS, SCRATCH, SHORT, check
from atac.verify_roster import UPDATED_PASSES
from wgbs.build_control_review import ASSET, PREFIX, validate
from metadata.build import GSE226425_CONFLICTS, GSE226425_MARK_NOTE


ROOT = Path(__file__).resolve().parent
GEO = 'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc='


def matrices():
    series = {acc: study for study, samples in FAMILIES.items() for acc in samples}
    for acc, (found, total) in SHORT.items():
        yield ('scATAC', series[acc], acc, 'Excluded',
               f'{found:,} of {total:,} barcodes matched',
               f"Reconcile {total-found:,} unmatched barcode{'s' if total-found > 1 else ''} and repeat fragment QC.", GEO+acc)
    check(not SCRATCH and LIMIT.keys() <= (UPDATED_PASSES.keys() | SHORT.keys()), 'Unresolved fragment recovery')
    for pool, (total, unique) in POOLS.items():
        yield ('scATAC', 'GSE232908', pool+' matrix ('+', '.join(sorted(PARENTS[pool]))+')',
               'Excluded', f'{total:,} full identifiers with {unique:,} distinct suffixes',
               'Obtain a verified mapping from pooled reads to full cell IDs. Retain the prefixes.',
               GEO+'GSE232908')


def libraries():
    script = (ROOT/'shared_web/assets/epigenomics-tracks.js').read_text()
    tracks = json.loads(script.split('window.epigenomicsTracks=', 1)[1].rstrip(';\n'))['libraries']
    original = json.loads((ROOT/'assets/wgbs-qc.json').read_text())
    wgbs = original['samples']
    corrected = json.loads((ROOT/'shared_web/assets/wgbs-corrected-qc.js').read_text()
                           .removeprefix('window.wgbsCorrectedQC=').rstrip(';\n'))
    review = json.loads(ASSET.read_text().removeprefix(PREFIX).rstrip(';\n'))
    validate(review, corrected)
    check(corrected['decisionSha256'] == original['decisionSha256']
          and set(corrected['samples']) == set(wgbs), 'Corrected QC roster')
    with (ROOT/'chromatin/identity/GSE226425-library-review.csv').open(encoding='utf-8-sig') as f:
        conflicts = {r['GEO']: r for r in csv.DictReader(f)}
    check(set(conflicts) == GSE226425_CONFLICTS, 'Antibody verification roster')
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
            data = corrected['samples'][acc]
            check(data['study'] == study and data['technical']['endpointScreen'] == 'PASS', acc)
            control = data['conversion']
            if control['scope'] == 'external_library':
                evidence = f"ENCODE {control['library']} control {control['pct']:.3f}%."
                action = 'Review corrected read ends and the matched library control for each intended use.'
            elif 'prefixPct' in control:
                evidence = (f"Sampled control {control['prefixPct']:.3f}% from "
                            f"{control['prefixCalls']:,} cytosine calls.")
                audit = review['samples'][acc]
                units = 'pairs' if control.get('prefixPairs') else 'reads'
                if audit['discarded']:
                    lost = audit['discarded']
                    unit = units if lost > 1 else units[:-1]
                    evidence += f" Control extraction discarded {lost:,} {unit} in the sample."
                if audit['ambiguous']:
                    evidence += (f" After excluding {audit['excluded']:,} unique mouse matches, "
                                 f"{control['prefixSpecific']:,} reads remained including "
                                 f"{audit['ambiguous']:,} ambiguous mouse matches.")
                action = 'Review corrected read ends and confirm conversion across the full library.'
                if full := audit.get('full'):
                    before, after = full['before'], full['after']
                    evidence += (f" Full-input check partial. Of {full['input']:,} {units}, control extraction "
                                 f"discarded {full['discarded']:,}. Conversion before and after duplicate removal "
                                 f"was {100*before[0]/before[1]:.3f}% and {100*after[0]/after[1]:.3f}% "
                                 f"across {before[1]:,} and {after[1]:,} calls respectively.")
                    action = 'Review corrected read ends, extraction losses and sensitivity to duplicate removal.'
            else:
                check(study == 'GSE231658' and control['prefixMatches'] == 0, acc)
                evidence = 'Only mouse-aligned reads were deposited. Conversion unverified.'
                action = 'Obtain unfiltered reads or a library control report and review corrected read ends.'
            yield ('WGBS', study, acc, 'All six scientific uses on hold',
                   'Corrected read ends passed the technical screen. ' + evidence, action, GEO+acc)
        elif reason == 'conflicting_histone_identity':
            check(study == 'GSE226425' and record['mark'] is None, acc)
            yield (record['assay'], study, acc, 'Excluded from comparison', GSE226425_MARK_NOTE,
                   conflicts[acc]['Requested evidence'],
                   GEO+acc)
        elif reason:
            yield (record['assay'], study, acc, 'QC exclusion', reasons[reason],
                   'Retain the exclusion unless new quality evidence passes review.', GEO+acc)


if __name__ == '__main__':
    atac, epi = list(matrices()), list(libraries())
    check(len(atac) == 12 and len(epi) == 34 and len({r[2] for r in atac+epi}) == 46, 'Review counts')
    out = csv.writer(sys.stdout)
    out.writerow(['Assay', 'Study', 'Library or matrix', 'Status', 'Evidence', 'Disposition', 'Source'])
    out.writerows(sorted(atac+epi))
