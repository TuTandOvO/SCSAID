"""Reuse the sealed ATAC files already on the website host in a fresh package stage."""
import argparse
import json
import shutil
from pathlib import Path

def confined(base, member):
    if not member or Path(member).is_absolute() or any(p in {'.', '..', ''} for p in member.split('/')):
        raise ValueError(f'Invalid relative release path {member!r}')
    path = base / member
    if path.resolve() != path:
        raise ValueError(f'Unexpected link in release path {member!r}')
    return path

def stage(archive, native, package, plan):
    bases = {'archive': archive.resolve(strict=True), 'native': native.resolve(strict=True)}
    package = package.resolve(strict=True)
    records = json.loads(plan.read_text())
    if len({r['path'] for r in records}) != len(records):
        raise ValueError('Duplicate package path')
    total = 0
    for row in records:
        src = confined(bases[row['root']], row['source'])
        dest = confined(package, row['path'])
        if not src.is_file() or dest.exists():
            raise ValueError(f'Missing source or occupied destination {row["path"]}')
        dest.parent.mkdir(exist_ok=True, parents=True)
        with src.open('rb') as reader, dest.open('xb') as writer:
            shutil.copyfileobj(reader, writer, length=4 << 20)
        dest.chmod(0o644)
        total += dest.stat().st_size
    print(f'Copied {len(records)} prior release objects ({total} bytes) to independent package inodes')

if __name__=='__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ('archive', 'native', 'package', 'plan'):
        parser.add_argument(arg, type=Path)
    stage(**vars(parser.parse_args()))
