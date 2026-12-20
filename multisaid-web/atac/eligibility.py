"""Recheck historical ATAC exclusions and subsequent independent receipts."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path
import re

if __package__:
    from .verify_roster import FOLLOWUP, UPDATED_PASSES, UPDATED_SHORT, audit, table
else:
    from verify_roster import FOLLOWUP, UPDATED_PASSES, UPDATED_SHORT, audit, table

# Keys refer to submitted matrices. Three of them are series-wide pooled files.
HISTORICAL_SHORT = {
    'GSM5696149': (8617, 8618), 'GSM7088428': (453152, 495588),
    'GSM8515690': (4526, 4527), 'GSM8515694': (10338, 10339),
    'GSM8881628': (551040, 602396), 'GSM8881629': (596961, 633136),
    'GSM8881630': (480243, 531872), 'GSM8881631': (381083, 437441),
}
LIMIT = {
    'GSM7108146': 'gse227783_followup_20261123/log/GSM7108146.align.470071.out',
    'GSM7244925': 'gse230842_normal_20261123/log/align.470163.1.out',
    'GSM7244926': 'gse230842_followup_20261123/log/align.470146.1.out',
}
HISTORICAL_SCRATCH = {
    'GSM8539201': ('470224', 'No space left on device'),
    'GSM8539203': ('470245', 'ATAC_LOCAL_SCRATCH_FREE_SPACE_STOP'),
}
SHORT = {k:v for k,v in {**HISTORICAL_SHORT, **UPDATED_SHORT}.items() if k not in UPDATED_PASSES}
SCRATCH = {k:v for k,v in HISTORICAL_SCRATCH.items() if k not in UPDATED_PASSES}
POOLS = {'AN': (5474, 3753), 'TE': (2585, 2042), 'UV': (6615, 6553)}
MATRIX_SHA256 = {
    'AN': '1e3fc7495fa1507ca73a56aebb324d9edca90be8004db5636f6a290941382b3d',
    'TE': '0767ac06545b9e3d1fa183cf135015300dd52567cebd4114a6a9a340d72a1244',
    'UV': '5d24e8e4a7e7bb1e4b63e02371c1631b980ec88a9d85527008a9e3e87e0ee361',
}
IDS_SHA256 = {
    'AN': '56815daa4f8defde9b0cabcd826f9a22638cb51eabcd6631178472c5c7efb096',
    'TE': 'e09a836c84b6b428939bd18a738b5265e117ad3e471a0479b7c78b25faacd3d2',
    'UV': '29db1b0fa0541d5d991276821851d85bba0744429c46aa1658d2ad172ec6080d',
}
PARENTS = {'AN': {'GSM7391740'}, 'TE': {'GSM7391740'}, 'UV': {'GSM7391741', 'GSM7391742'}}
FAMILIES = {
    'GSE189210': ['GSM5696149'], 'GSE226926': ['GSM7088428', 'GSM7088429'],
    'GSE227783': ['GSM7108146'], 'GSE230842': ['GSM7244925', 'GSM7244926'],
    'GSE232908': ['GSM7391740', 'GSM7391741', 'GSM7391742'],
    'GSE277165': ['GSM8515690', 'GSM8515694'], 'GSE278069': list(HISTORICAL_SCRATCH),
    'GSE293399': ['GSM8881628', 'GSM8881629', 'GSM8881630', 'GSM8881631'],
}


def check(ok, where):
    if not ok:
        raise ValueError('Evidence changed, review before use: ' + str(where))


def geo(directory):
    """Check organism, declared assembly and sample-to-matrix membership in GEO SOFT."""
    for gse, gsms in FAMILIES.items():
        with gzip.open(directory / (gse + '_family.soft.gz'), 'rt', encoding='latin1') as stream:
            family = stream.read()
        check('^SERIES = ' + gse + '\n' in family, gse)
        entries = re.split(r'^\^SAMPLE = (GSM\d+)\n', family, flags=re.M)
        records = dict(zip(entries[1::2], entries[2::2]))
        mouse = gse in ('GSE189210', 'GSE227783', 'GSE232908', 'GSE278069')
        species = 'Mus musculus' if mouse else 'Homo sapiens'
        for gsm in gsms:
            item = records[gsm]
            check('!Sample_organism_ch1 = ' + species + '\n' in item, gsm)
            lines = re.findall(r'^!Sample_data_processing = (?:Assembly|Genome_build): (.+)$', item, re.M | re.I)
            pattern = r'\b(?:mm10|GRCm38)\b' if mouse else r'\b(?:hg38|GRCh38)\b'
            check(len(lines) == 1 and re.search(pattern, lines[0], re.I), gsm)
        if gse == 'GSE232908':
            for pool, expected in PARENTS.items():
                for suffix in ('barcodes.tsv.gz', 'features.tsv.gz', 'matrix.mtx.gz'):
                    name = pool + '_' + suffix
                    check('/GSE232908_' + name in entries[0], name)
                    owners = {k for k, v in records.items() if '!Sample_description = ' + name + '\n' in v}
                    check(owners == expected, name)
        print(gse, len(gsms), species, 'GRCm38' if mouse else 'GRCh38')


def pooled(directory):
    for pool, expected in POOLS.items():
        prefix = 'GSE232908_' + pool + '_'
        ids, matrix = directory / (prefix + 'barcodes.tsv.gz'), directory / (prefix + 'matrix.mtx.gz')
        check(hashlib.sha256(ids.read_bytes()).hexdigest() == IDS_SHA256[pool], ids.name)
        check(hashlib.sha256(matrix.read_bytes()).hexdigest() == MATRIX_SHA256[pool], matrix.name)
        with gzip.open(ids, 'rt') as stream:
            keys = [line.strip() for line in stream]
        check(all(key.startswith(pool + '_') and key.count('#') == 1 for key in keys), pool)
        suffixes = {key.split('#')[1] for key in keys}
        check(len(keys) == len(set(keys)) and (len(keys), len(suffixes)) == expected, pool)
        feature = directory / (prefix + 'features.tsv.gz')
        check(hashlib.sha256(feature.read_bytes()).hexdigest() ==
              '2392f289f46612369df74284241274eb0a88566aa5a678b0fff3a22e3b6246c4', feature.name)
        with gzip.open(feature, 'rt') as stream:
            peaks = {row.split('\t')[0] for row in stream}
        check(len(peaks) == 315694 and all(int(x.split('-')[2]) - int(x.split('-')[1]) == 500
                                           for x in peaks), pool)
        with gzip.open(matrix, 'rt') as stream:
            shape = next(row for row in stream if not row.startswith('%')).split()
        check(list(map(int, shape[:2])) == [len(peaks), len(keys)], pool)
        print(pool, len(peaks), 'features,', len(keys), 'qualified IDs,', len(suffixes), 'unique suffixes')


def processing(root, historical=False):
    observed = {}
    for sample, row in audit(root,historical=True)['records'].items():
        if row['scope'] not in ('incomplete match', 'no strict receipt'):
            continue
        key = sample.split('_')[1] if sample.startswith('GSE232908_') else sample.split('_')[0]
        check(key not in observed, key)
        observed[key] = row
    check(set(observed) == set(HISTORICAL_SHORT) | set(LIMIT) | set(HISTORICAL_SCRATCH) | set(POOLS) | {'GSM7088429'}, 'roster')
    for key, row in observed.items():
        if key in HISTORICAL_SHORT:
            check((row.get('matched'), row.get('expected')) == HISTORICAL_SHORT[key], key)
        else:
            check(row['scope'] == 'no strict receipt', key)
    for (gse, sample), row in table(root, 'unified_release_20261123_v6/held_objects.tsv').items():
        if gse != 'GSE232908' and sample.split('_')[0] not in observed:
            continue
        sha = hashlib.sha256()
        with Path(row['source_object']).open('rb') as stream:
            for part in iter(lambda: stream.read(1 << 20), b''):
                sha.update(part)
        check(sha.hexdigest() == row['source_sha256'], sample)
    recovery = root / 'held_recovery_20261121'
    for gsm, log in LIMIT.items():
        check('TERM_RUNLIMIT' in (recovery / log).read_text(), gsm)
    for gsm, (job, reason) in HISTORICAL_SCRATCH.items():
        work = recovery / 'gse278069_source_probe_20261123/next_libraries' / gsm
        check(reason in (work / ('fragment.' + job + '.err')).read_text(), gsm)
        partial = work / 'fragments' / ('.' + gsm + '.' + job + '.tsv.gz')
        check(partial.stat().st_size == (28 if gsm == 'GSM8539201' else 0), gsm)
        check(not gzip.decompress(partial.read_bytes()), gsm)
    palm = recovery / 'gse226926_followup_20261123'
    tasks = (palm / 'tasks.tsv').read_text().splitlines()
    runs = [line.split()[1] for line in tasks if line.startswith('GSM7088429\t')]
    check(runs == ['SRR23747722', 'SRR23747723', 'SRR23747724', 'SRR23747725'], 'palm runs')
    for run in runs:
        folder = palm / 'archives/GSM7088429' / run
        record = json.loads((folder / 'archive_integrity.json').read_text())
        check(record['status'] == 'PASS' and record['run'] == run and
              (folder / (run + '.sra')).stat().st_size == record['source']['bytes'], run)
        fragments = palm / 'GSM7088429/fragments' / (run + '.raw_fragments.tsv.gz')
        check(fragments.is_file() == (run == runs[0]), run)
        if run != runs[0]:
            task = tasks.index('GSM7088429\t' + run) + 1
            check('Exited with exit code 1.' in (palm / f'log/align.470110.{task}.out').read_text(), run)
    print('Historical audit verified 17 source hashes, 8 measured shortfalls, 6 interrupted recoveries and 3 pooled holds.')
    if historical:
        return
    current = audit(root)
    short = {key.split('_')[0]:(d['matched'],d['expected']) for key,d in current['records'].items()
             if d['scope']=='incomplete match'}
    check(short==SHORT,'current shortfalls')
    print('Follow-up', FOLLOWUP, 'verified', len(UPDATED_PASSES), 'new passes,',
          len(SHORT), 'shortfalls,', len(LIMIT.keys() - UPDATED_PASSES.keys() - SHORT.keys()) + len(SCRATCH), 'incomplete and', len(POOLS), 'pooled matrices.')


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--geo', type=Path, help='GEO family SOFT directory, with original *.soft.gz names')
    cli.add_argument('--pools', type=Path, help='GSE232908 series-level matrix directory')
    cli.add_argument('--root', type=Path, help='Frozen processing root, as in verify_roster.py')
    cli.add_argument('--historical', action='store_true', help='Verify only the frozen recovery with --root')
    args = cli.parse_args()
    if not (args.geo or args.pools or args.root):
        cli.error('Supply --geo, --pools or --root.')
    if args.geo:
        geo(args.geo)
    if args.pools:
        pooled(args.pools)
    if args.root:
        processing(args.root.resolve(),historical=args.historical)
