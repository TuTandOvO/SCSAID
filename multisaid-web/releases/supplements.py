"""Expose the published v1/v2 browser index in the shared R/Python manifest schema."""
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import re

BROWSER = Path(__file__).with_name('assay-supplement-20261215-v3.json')
PIN = '4b31f885c68bf5d3f826269e4edf9b96b43aab02936294b3ffdee53d8e2745cf'
MANIFEST_PIN = '5bdfceabe39ae25074ddab286d36fb757f72d7fd5acd8e046ba39576696d97f9'
ORIGIN = 'https://skin-multisaid.com'
BASE = '/data/assay-supplement/'
DEST = '/assay-supplements-20261220-v1.json'
RELEASE = '20261220-assay-supplement-v1'
GROUPS = {'ATAC': 15, 'Histone': 1, 'ST': 196, 'WGBS': 1, 'microRNA': 1}
COLUMNS = {'assay', 'description', 'study', 'sample', 'path', 'bytes', 'sha256'}


def convert(index):
    if (not isinstance(index, dict) or set(index) != {'version', 'origin', 'scope', 'files'}
            or index['version'] != '20261215-v3' or index['origin'] != ORIGIN
            or not isinstance(index['scope'], str) or not index['scope'].strip()
            or not isinstance(index['files'], list)):
        raise ValueError('Unexpected public supplement release')
    artifacts, seen = [], set()
    for item in index['files']:
        if (not isinstance(item, dict) or set(item) != COLUMNS
                or not all(isinstance(item[k], str) for k in COLUMNS if k != 'bytes')
                or not item['description'].strip() or not item['path'].startswith(BASE)
                or not re.fullmatch('[a-f0-9]{64}', item['sha256'])
                or type(item['bytes']) is not int or not 0 < item['bytes'] < 2**53):
            raise ValueError('Invalid file record')
        path = item['path'][len(BASE):]
        if (not re.fullmatch(r'20261215-v[12]/(?:spatial/)?[a-zA-Z0-9]+\.json', path)
                or path in seen):
            raise ValueError('Unexpected or duplicate supplement path')
        seen.add(path)
        artifacts.append({**item, 'path': item['path'][1:], 'id': path[:-5]})
    if Counter(item['assay'] for item in artifacts) != GROUPS:
        raise ValueError('Unexpected assay totals')
    return {'schema_version': '1', 'release': RELEASE, 'source_release': index['version'],
            'source_manifest_sha256': PIN, 'scope': index['scope'], 'artifacts': artifacts}


def manifest():
    raw = BROWSER.read_bytes()
    if sha256(raw).hexdigest() != PIN:
        raise ValueError('The frozen public supplement index changed')
    result = convert(json.loads(raw))
    body = (json.dumps(result, ensure_ascii=False, sort_keys=True, separators=(',', ':'))+'\n').encode()
    if sha256(body).hexdigest() != MANIFEST_PIN:
        raise ValueError('The frozen client manifest changed')
    return body


def install(web):
    body = manifest()
    dest = web / DEST.lstrip('/')
    dest.parent.mkdir(parents=True, exist_ok=True)
    with dest.open('xb') as stream:
        stream.write(body)


if __name__ == '__main__':
    data = manifest()
    print(ORIGIN + DEST, len(data), sha256(data).hexdigest())
