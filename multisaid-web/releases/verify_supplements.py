"""Read-only check of all existing public response bodies. Retains only digests."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import argparse
import json
import subprocess
from urllib.parse import urljoin

if __package__:
    from .supplements import BASE, BROWSER, DEST, ORIGIN, PIN, manifest
else:
    from supplements import BASE, BROWSER, DEST, ORIGIN, PIN, manifest


def check(url, size, expected):
    # Hash the decoded response, even when the web server compresses JSON.
    for _ in range(3):
        request = subprocess.run(['curl', '-qfsS', '--connect-timeout', '12', '--max-time', '120',
                                  '--proto', '=https', '--compressed', url], stdout=subprocess.PIPE)
        if (request.returncode == 0 and len(request.stdout) == size
                and sha256(request.stdout).hexdigest() == expected):
            return expected
    raise ValueError('Public response failed verification for '+url)


def verify(live):
    body = manifest()
    check(ORIGIN+BASE+'20261215-v3/manifest.json', BROWSER.stat().st_size, PIN)
    if live:
        check(ORIGIN+DEST, len(body), sha256(body).hexdigest())
    rows = json.loads(body)['artifacts']

    def validate(row):
        url = urljoin(ORIGIN+DEST, row['path'])
        if url != ORIGIN+BASE+row['id']+'.json':
            raise ValueError('Unexpected target')
        return check(url, row['bytes'], row['sha256']), row['id']

    with ThreadPoolExecutor(max_workers=3) as pool:
        for checksum, name in pool.map(validate, rows):
            print(checksum, name, flush=True)
    print('Verified', len(rows), 'files and', sum(row['bytes'] for row in rows), 'bytes.')


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--live', action='store_true', help='also verify the deployed client manifest')
    verify(cli.parse_args().live)
