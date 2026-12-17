"""Read-only census of public inventory pages and details. No sequencing downloads."""
import argparse
from time import sleep
from hashlib import sha256
import json
from pathlib import Path
import subprocess
from urllib.parse import urlencode, unquote

ROOT = Path(__file__).resolve().parents[1]
BASE = 'https://skin-multisaid.com'


def get(route):
    sleep(0.55)
    payload = subprocess.check_output([
        'curl', '--compressed', '--fail', '--silent', '--show-error', '--retry', '3',
        '--retry-delay', '12', '--max-time', '30', BASE + route])
    return json.loads(payload)


def inventory(assay, cache):
    prefix = '/api/inventory/' + assay + '/'
    rows = {}
    offset = 0
    while offset is not None:
        data = get(prefix + 'datasets?offset=' + str(offset))
        assert offset == data['offset'] == len(rows)
        for row in data['rows']:
            assert row['id'] not in rows
            rows[row['id']] = row
        offset = data['next_offset']
    assert len(rows) == data['total']
    cache.mkdir(exist_ok=True, parents=True)
    (cache / 'inventory.json').write_text(json.dumps(list(rows.values()), indent=2))

    def check(row):
        dest = cache / (sha256(row['id'].encode()).hexdigest() + '.json')
        record = json.loads(dest.read_text()) if dest.exists() else get(
            prefix + 'detail?' + urlencode({'dataset': row['id']}))
        for field in ('id', 'sample', 'study', 'species', 'platform', 'reference'):
            assert record[field] == row[field], (field, row['id'])
        if not dest.exists():
            dest.write_text(json.dumps(record))
        return row['id']

    assert set(map(check, rows.values())) == set(rows)
    print(assay, len(rows), 'unique public detail records matched', flush=True)
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path, help='Use a fresh directory for each census.')
    args = parser.parse_args()
    for assay in ('atac', 'chromatin'):
        rows = inventory(assay, args.cache / assay)
        if assay == 'atac':
            studies = json.loads((ROOT / 'assets/atac-studies.json').read_text())
            assert studies == get('/assets/atac-studies.json')
            assert rows.keys() == studies['samples'].keys()
            assert all(unquote(r["id"]) == ':'.join([r['species'], r['study'], r['sample']]) for r in rows.values())
        else:
            catalog = get('/api/review/chromatin/catalog')
            (args.cache / 'catalog.json').write_text(json.dumps(catalog))
            archive = json.loads((ROOT / 'assets/chip-evidence/catalog.json').read_text())
            assert archive == get('/assets/chip-evidence/catalog.json')
            assert len(rows) == len(catalog['experiments']) == len(archive['experiments'])
            for exp in catalog['experiments']:
                meta = archive['experiments'][exp['id']]
                assert all(meta[k] == exp[k] for k in ('study','species','target','assay','assembly'))
                assert exp['replicates'] == meta['samples']
                assert all(rows[exp['id']][k] == exp[k] for k in ('study','species'))
            print(catalog['summary'])


if __name__ == '__main__':
    main()
