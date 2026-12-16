"""Private feasibility check before fitting shared-element models. No cell IDs are exported."""
import argparse
import json
from pathlib import Path

import numpy as np

from cicero_hc_inputs import digest, require
from cicero_shared_counts import COHORT, design, extension
from cicero_shared_inputs import annotations
from paired_fragment_replay import DIGEST, PAIRED, REPORT, selected_cells


def summarize(candidate, rna_pass, minimum, excluded=False):
    require(candidate.dtype == rna_pass.dtype == np.dtype(bool) and candidate.ndim == 1 and
            candidate.shape == rna_pass.shape and candidate.size > 0, 'Invalid candidate or RNA axis')
    count = int(candidate.sum())
    overlap = int((candidate & rna_pass).sum())
    if excluded:
        status = 'source_discrepancy'
    elif count < minimum:
        status = 'too_few_candidates'
    else:
        status = 'needs_depth_and_support_checks'
    return dict(retained=len(candidate), candidates=count, rna_qc=int(rna_pass.sum()),
                candidates_passing_rna_qc=overlap, candidates_outside_rna_qc=count-overlap,
                status=status)


def audit(native, proof, inventory):
    require(digest(proof) == DIGEST[PAIRED+'/summary.json'] and digest(inventory) == REPORT,
            'Unexpected source or proof')
    base, cohort, extra = design(), design(COHORT), extension()
    libraries = {**base['libraries'], **cohort['libraries'], **extra['excluded']}
    require(len(libraries) == len(set(libraries.values())) == 14, 'Incomplete or duplicated study design')
    records = json.loads(proof.read_text())['libraries']
    sources = [item for item in json.loads(inventory.read_text())['libraries']
               if item['study'] == cohort['study']]
    require(all(item['assembly'] == cohort['assembly'] for item in sources), 'Wrong study assembly')
    require(len(records) == len(sources) == len(libraries) and
            {r['sample'] for r in records} == {s['sample'] for s in sources} == set(libraries.values()),
            'Library sets differ')
    results = {}
    for donor, gsm in libraries.items():
        record, = [r for r in records if r['sample'] == gsm]
        item, = [s for s in sources if s['sample'] == gsm]
        labels, keep, summary = selected_cells(native, record, item)
        require(len(labels) == record['matched_retained_atac_cells'] == item['cells'] and
                summary['cells'] == int(keep.sum()), 'Cell totals differ')
        mask, pin = annotations(native, gsm, [gsm+'::'+b for b in labels], cohort)
        counts = summarize(mask, keep, cohort['parameters']['min_cells'], donor in extra['excluded'])
        results[donor] = dict(sample=gsm, labels_sha256=pin, **counts)
        print(donor, counts['candidates'], counts['candidates_passing_rna_qc'], counts['status'], flush=True)
    require(sum(r['retained'] for r in results.values()) == 56853 and
            sum(r['rna_qc'] for r in results.values()) == 39493, 'Wrong cohort totals')
    return dict(schema='multisaid-cicero-cohort-screen-v1', scientific_status='HOLD',
                release_eligible=False, protocol_sha256=COHORT, inventory_sha256=REPORT,
                pairing_sha256=digest(proof), libraries=results)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for field in ('native', 'proof', 'inventory', 'output'):
        parser.add_argument(field, type=Path)
    args = parser.parse_args()
    result = audit(args.native, args.proof, args.inventory)
    with args.output.open('x') as out:
        out.write(json.dumps(result, indent=2)+'\n')
    print('Private report', digest(args.output))
