"""Reconcile all 93 source matrices without altering the historical release."""
import argparse
import csv
import hashlib
import json
from collections import Counter
from pathlib import Path

BASE = Path(__file__).resolve().parent
PINS = {
    'unified_release_20261123_v6/held_objects.tsv': '0a3f207cc57fdd2ac3bc6e2531907a480707042280a96d023de979ab2f3d66c9',
    'unified_release_20261123_v8/manifest.tsv': 'f0bf1528fa299ba60a345ffe6ca4d96420c899bc822c55a2fda24b611ba4e709'
}


def table(root, name):
    path = root / name
    if hashlib.sha256(path.read_bytes()).hexdigest() != PINS[name]:
        raise ValueError('Input manifest changed')
    with path.open() as source:
        rows = list(csv.DictReader(source, delimiter='\t'))
    entries = {(r['gse'], r['sample']):r for r in rows}
    if len(entries) != len(rows):
        raise ValueError('Repeated matrix key')
    return entries


def audit(root):
    held, core = [table(root, name) for name in PINS]
    if len(core) != 66 or len(held) != 27 or set(core).intersection(held):
        raise ValueError('Unexpected matrix roster')
    axis = json.loads((BASE/'axis_hashes.json').read_text())
    archive = {k for k,v in axis.items() if v['scope']=='extra_exploratory'}
    supplements = {'GSM5397136', 'GSM8539202', 'GSM8539204'}
    recovery = root/'held_recovery_20261121'
    counts, labels = Counter(), {}
    studies = {study for study,_ in core}
    for study, sample in sorted(held):
        gsm = sample.split('_')[0]
        receipts = list(recovery.glob('**/singlets/'+study+'/'+sample+'/receipt.json'))
        detail = {'study':study}
        if not receipts:
            scope = 'no strict receipt'
        else:
            file, = receipts
            record = json.loads(file.read_text())
            qc = json.loads((file.parents[3]/'fragment_qc_result.json').read_text())
            if (study,sample) != (record['gse'],record['sample']) or (study,sample) != (qc['gse'],qc['sample']):
                raise ValueError('Identity mismatch for '+sample)
            detail.update(matched=qc['matched_barcodes'], expected=qc['matrix_barcodes'])
            if record['status']=='PASS' and detail['matched']==detail['expected']:
                if gsm not in archive | supplements:
                    raise ValueError('New validated receipt '+gsm)
                studies.add(study)
                detail.update(retained=record['cells_after'], matrix=record['sha256'])
                scope = 'archive supplement' if gsm in archive else 'verified supplement'
            elif record['status']=='HOLD' and detail['matched']<detail['expected']:
                scope = 'incomplete match'
            else:
                raise ValueError('Check the receipt for '+sample)
        counts[scope] += 1
        labels[sample] = dict(scope=scope,**detail)
    if counts != {'archive supplement':7,'verified supplement':3,'incomplete match':8,'no strict receipt':9}:
        raise ValueError('Review changed eligibility')
    return dict(core=len(core),coreStudies=len({s for s,_ in core}),coreBySpecies=dict(Counter(r['species'] for r in core.values())),
                studies=len(studies),counts=dict(counts),records=labels)


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('root',type=Path)
    print(json.dumps(audit(cli.parse_args().root.resolve()),indent=2))
