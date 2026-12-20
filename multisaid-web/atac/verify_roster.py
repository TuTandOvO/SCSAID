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


FOLLOWUP = 'ai_minutes_recovery_20261219_01'
UPDATED_SHORT = {'GSM7088429': (460835, 511327), 'GSM7244925': (11475, 11480)}
HUMAN_HOLD_SAMPLE = 'GSM7244925_ATAC_NORMAL_matrix.mtx_processed'
# Input, depth/TSS eligible, excluded doublets, retained and singlet checksum.
UPDATED_PASSES = {
    'GSM7244926': (20054, 17195, 332, 16863, '1e8a25b0949a2384dcf8593d099c30f41e8dd134dbd90b001824f48de1125e81'),
    'GSM7108146': (9248, 8139, 443, 7696, '27c6f0165f70df79f2420fb7d36bc10705f45a6ea7110a6a40e61dc3a82d0a56'),
    'GSM8539203': (20007, 1548, 14, 1534, '38540fba4beb3304e42af1580cf62964bb75fc4560f84a9af1425a0539f6d564'),
    'GSM5696149': (8618, 8611, 1171, 7440, 'a8555f92337dd20092950589884e11ae5495b670bc30c4c1a578fcc641663874'),
    'GSM8539201': (9858, 2697, 95, 2602, '28db61f2e19725bd6925a930257660fffdca090e4467f6f829a81a92521c3e69'),
}


HUMAN_QC = {
    'GSM7244926': {
        'sample': 'GSM7244926_ATAC_PSORIASIS_matrix.mtx_processed',
        'receipt': '868d5ec86fd2bea411d08d6b1d99016464810fbfad90a080d2310bac386abd44',
        'qc': 'b8e953f63f18293cdebb83c75b34e48a5b258fc77d12fcf48dd22fb9adde28bf',
        'probabilities': '152edb60ad4efdfd57343c489a81002c99d0134f6aabb120963d06df3e9e158c',
        'metrics': 'e518402cfad0d5e75bbea8bb4ad82a04874e0a81e67f46eef4a1c5a12d9db032',
    },
}


def archived(root):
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


def file_sha256(path):
    digest = hashlib.sha256()
    with path.open('rb') as source:
        for chunk in iter(lambda: source.read(1 << 20), b''):
            digest.update(chunk)
    return digest.hexdigest()


AUTHOR_RECEIPTS = {
    'sources.json': '1bbdde98501d6f2b8d47ec2fa361bbfcd236bebf1e2e19840220d38efef8faf1',
    'comparison.json': 'f54acc0370fc8ef0e096e5096862fa764cbf62c5ade98591e95de2424504caab',
    'strict_qc/fragment_qc_result.json': 'b355b7619ebe8dfea7cca649cf594a41a5c3df7b9b01d0faae17f541b551a1dd',
    'strict_qc/singlets/GSE189210/GSM5696149/receipt.json': 'af4cde68122651f8c5dec4e163c34602dd189a95d53a227c8ba55d73a4ae8c3f',
}


def verify_author_files(work, source_sha):
    """Check the pinned independent comparison and its deposited files in place."""
    for name, expected in AUTHOR_RECEIPTS.items():
        if file_sha256(work/name) != expected:
            raise ValueError('Changed author receipt '+name)
    sources = json.loads((work/'sources.json').read_bytes())
    comparison = json.loads((work/'comparison.json').read_bytes())
    qc = json.loads((work/'strict_qc/fragment_qc_result.json').read_bytes())
    fragment = work/'fragments'/'GSM5696149.fragments.tsv.gz'
    metrics = work/'strict_qc/GSEs/GSE189210/GSM5696149/fragment_QC_metrics.tsv.gz'
    if (sources['source_matrix_sha256'] != source_sha or comparison['source_sha'] != AUTHOR_RECEIPTS['sources.json']
            or comparison['strict_status'] != 'PASS' or sources['matched_author_axes'] is not True
            or not (comparison['exact_record_counts'] == comparison['matched_rows'] == comparison['author_n'] == 8618)
            or not (comparison['total_author_records'] == comparison['total_qc_records'] == 299275586)
            or comparison['former_gap_records'] != 7702 or qc['fragment_input'] != str(fragment)
            or qc['qc_table'] != str(metrics) or file_sha256(metrics) != comparison['qc_sha']
            or file_sha256(Path(str(fragment)+'.tbi')) != sources['index_sha256']):
        raise ValueError('Author files and strict QC disagree for GSM5696149')
    for name, entry in sources['files'].items():
        path = fragment if name == 'GSM5696149_fragments.tsv.gz' else work/name
        if path.stat().st_size != entry['bytes'] or file_sha256(path) != entry['sha256']:
            raise ValueError('Changed author file '+name)


def followup(root, gsm, study, sample, original):
    """Verify an independent recovery against the same pinned historical source."""
    recovery = root/FOLLOWUP
    if gsm in HUMAN_QC or gsm == 'GSM7244925':
        name = HUMAN_HOLD_SAMPLE if gsm == 'GSM7244925' else HUMAN_QC[gsm]['sample']
        if (study, sample) != ('GSE230842', name):
            raise ValueError('Unexpected GSE230842 recovery identity')
        recovery = recovery/'long'
    elif gsm == 'GSM7108146':
        if (study, sample) != ('GSE227783', 'GSM7108146_12month_Ctrl_matrix.mtx_processed'):
            raise ValueError('Unexpected GSE227783 recovery identity')
        recovery = recovery/'long'
    qc_root = recovery/gsm/'strict_qc'
    receipt = qc_root/'singlets'/study/sample/'receipt.json'
    record = json.loads(receipt.read_bytes())
    qc = json.loads((qc_root/'fragment_qc_result.json').read_bytes())
    if gsm == 'GSM7108146':
        checked = {
            receipt: 'b4388bb422fb03e94799b7efa442b617455d5c40df66519a1d7af35697815ffb',
            qc_root/'fragment_qc_result.json': '1cd1b07b13f1a0559e9637504ac78538aa448d2dad78033e4d59155a3b275a43',
            receipt.parent/'doublet_scores.tsv.gz': '9d09eda994e890e99133720a3e8a126a2b838d0674da4e0eced2456eeda13326',
            qc_root/'GSEs'/study/sample/'fragment_QC_metrics.tsv.gz': 'be9b7c47f390c7aef5e1f0248a35c2c080e3a82b5c5ede303eaaafbcf4e83f43',
        }
        if any(file_sha256(path) != expected for path, expected in checked.items()):
            raise ValueError('Changed GSE227783 recovery checksums')
    if gsm == 'GSM7244925':
        metrics = qc_root/'GSEs'/study/sample/'fragment_QC_metrics.tsv.gz'
        checked = {
            receipt: '4e6a64388b92271f4df3761ba13ce80ca647cfd78d8ed6ab16e6f6daa97cb263',
            qc_root/'fragment_qc_result.json': '09f80967c1170451d1b33019334f45bebfa75619bc940dc02760a436b0890eb7',
            metrics: '97a389e0c7c854cd12ade52d6436f2786527097ec43a17ad611f8b95162ad576',
        }
        if (Path(qc['qc_table']) != metrics or record.get('result') != qc or qc['doublets'] != 'not_computed'
                or 'release_object' in record or any(file_sha256(p) != v for p, v in checked.items())):
            raise ValueError('Changed GSE230842 hold evidence')
    if gsm in HUMAN_QC:
        pins = HUMAN_QC[gsm]
        metrics = qc_root/'GSEs'/study/sample/'fragment_QC_metrics.tsv.gz'
        checked = {
            receipt: pins['receipt'],
            qc_root/'fragment_qc_result.json': pins['qc'],
            receipt.parent/'doublet_scores.tsv.gz': pins['probabilities'],
            metrics: pins['metrics'],
        }
        if (Path(qc['qc_table']) != metrics or any(file_sha256(p) != v for p, v in checked.items())):
            raise ValueError('Changed GSE230842 recovery checksums')
    source = Path(original['source_object'])
    build = 'hg38' if gsm in UPDATED_SHORT or gsm in HUMAN_QC else 'mm10'
    species = 'human' if build == 'hg38' else 'mouse'
    if (any((row['gse'],row['sample'])!=(study,sample) for row in (record,qc))
            or qc['input_status']!='fragment_metrics_completed' or qc['reference_build']!=build
            or qc['reference_status']!='verified_source_metadata' or Path(qc['path']).resolve()!=source.resolve()
            or file_sha256(source)!=original['source_sha256']):
        raise ValueError('Updated source or identity changed for '+gsm)
    if gsm == 'GSM5696149':
        if (study,sample) != ('GSE189210',gsm):
            raise ValueError('Unexpected author recovery identity')
        verify_author_files(qc_root.parent, original['source_sha256'])
    found, total = qc['matched_barcodes'], qc['matrix_barcodes']
    result = dict(matched=found,expected=total,recovery=FOLLOWUP)
    if gsm in UPDATED_SHORT:
        if record['status']!='HOLD' or found>=total or (found,total)!=UPDATED_SHORT[gsm]:
            raise ValueError('Review updated shortfall for '+gsm)
        return dict(result,scope='incomplete match')
    before, eligible, removed, retained, pin = UPDATED_PASSES[gsm]
    obj = Path(record['release_object'])
    if (record['status']!='PASS' or found!=total or total!=before
            or record['cells_before']!=before or record['cells_scored']!=eligible
            or record['depth_tss_eligible_cells']!=eligible or record['doublets_removed']!=removed
            or record['cells_after']!=retained or removed+retained!=eligible
            or record['species']!=species or record['assembly']!=build
            or record['fragment_qc_table']!=qc['qc_table'] or record['source_object']!=qc['path']
            or obj.parent.resolve()!=receipt.parent.resolve() or obj.stat().st_size!=record['bytes']
            or record['sha256']!=pin or file_sha256(obj)!=pin):
        raise ValueError('Review updated singlet receipt for '+gsm)
    return dict(result,scope='verified supplement',retained=retained,matrix=pin)


def audit(root, historical=False):
    report = archived(root)
    if historical:
        return report
    held = table(root,'unified_release_20261123_v6/held_objects.tsv')
    expected = set(UPDATED_SHORT) | set(UPDATED_PASSES)
    updated = set()
    for (study,sample),original in held.items():
        gsm = sample.split('_')[0]
        if gsm not in expected:
            continue
        detail = report['records'][sample]
        old = detail['scope']
        if gsm == 'GSM5696149':
            if old!='incomplete match' or (detail['matched'],detail['expected'])!=(8617,8618):
                raise ValueError('Unexpected historical shortfall for '+gsm)
        elif old!='no strict receipt':
            raise ValueError('Review historical status for '+gsm)
        if gsm in updated:
            raise ValueError('Review historical status for '+gsm)
        detail.update(historicalScope=old,**followup(root,gsm,study,sample,original))
        updated.add(gsm)
    if updated!=expected:
        raise ValueError('Missing independent follow-up')
    report['historicalCounts'] = report['counts']
    report['counts'] = dict(Counter(row['scope'] for row in report['records'].values()))
    core = table(root,'unified_release_20261123_v8/manifest.tsv')
    studies = {study for study,_ in core}
    studies.update(row['study'] for row in report['records'].values()
                   if row['scope'] in ('archive supplement','verified supplement'))
    report['studies'] = len(studies)
    if report['counts']!={'archive supplement':7,'verified supplement':8,
                         'incomplete match':9,'no strict receipt':3}:
        raise ValueError('Review follow-up eligibility')
    return report


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('root',type=Path)
    cli.add_argument('--historical',action='store_true',help='Use the frozen recovery only')
    args=cli.parse_args()
    print(json.dumps(audit(args.root.resolve(),historical=args.historical),indent=2))
