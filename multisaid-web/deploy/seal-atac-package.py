"""Install an immutable package tree after comparison to the independently built local manifest."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

def main(receipt, stage, version):
    stage = stage.resolve(strict=True)
    manifest = receipt / 'expected-manifest.json'
    contents = json.loads(manifest.read_text())
    if (not re.fullmatch(r'[0-9]{8}-atac-downstream-v[0-9]+', version)
            or contents['release'] != version or stage.parent != Path('/srv/multisaid/public/data')
            or not stage.name.startswith('.stage-')):
        raise ValueError('Unexpected staging directory or manifest release')
    final = stage.parent / version
    if final.exists() or final.is_symlink():
        raise FileExistsError(final)
    # Compare every file against the manifest generated on the source machine.
    with tempfile.TemporaryDirectory(dir=receipt) as transient:
        inventory = Path(transient) / 'inventory.json'
        inventory.write_text(json.dumps(contents['artifacts']))
        subprocess.run([sys.executable, receipt/'build_atac_manifest.py', stage,
                        inventory, '--release', version], check=True)
    actual = (stage/'release-manifest.json').read_bytes()
    if actual != manifest.read_bytes():
        raise ValueError('Remote and local manifests differ')
    for folder, dirs, files in os.walk(stage):
        Path(folder).chmod(0o755)
        for file in files:
            (Path(folder)/file).chmod(0o644)
    stage.rename(final)
    sha = hashlib.sha256(actual).hexdigest()
    (receipt/'official-manifest.sha256').write_text(f'{sha}  {final}/release-manifest.json\n')
    print('Sealed package',version,sha,flush=True)

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('receipt',type=Path)
    parser.add_argument('stage',type=Path)
    parser.add_argument('version')
    main(**vars(parser.parse_args()))
