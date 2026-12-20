"""Rebuild the public reporter lookup using only GEO platform annotations."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path

from physical_geomx import PKC, confirmed, platform_lookup


def annotations(folder):
    out = {}
    for study, pin in sorted(PKC.items()):
        path, = folder.glob(study + '_*.pkc*.gz')
        with gzip.open(confirmed(path, pin), 'rt') as source:
            targets = json.load(source)['Targets']
        rows = {}
        for target in targets:
            if not target['CodeClass'].startswith('Endogenous'):
                continue
            for probe in target['Probes']:
                key = probe['RTS_ID']
                if key in rows:
                    raise ValueError('Duplicate reporter')
                rows[key] = target['DisplayName']
        out[study] = rows
    out['GSE168013'] = {k: v for k, v in platform_lookup(folder).items() if not v.startswith('NegProbe')}
    for rows in out.values():
        if len(set(rows.values())) != len({v.lower() for v in rows.values()}) or '' in rows.values():
            raise ValueError('Ambiguous label')
    return out


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('folder', type=Path, help='directory containing the four GEO reference files')
    payload = (json.dumps(annotations(cli.parse_args().folder), sort_keys=True, separators=(',', ':'))+'\n').encode()
    output = Path(__file__).resolve().parents[1] / 'shared_web/assets/spatial-area-probes.txt'
    output.write_bytes(payload)
    print(output.name, len(payload), hashlib.sha256(payload).hexdigest())
