#!/usr/bin/env python3
"""Prepare the checksum-pinned MultiSAID psoSpotter worker outside scSAID."""

import argparse
from hashlib import sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory


SOURCE_SHA256 = {
    "runner.py": "da064bd55fae8aabd1135e943c73f0e6b937f80789e41b38bf6a949155777ccd",
    "psospotter/__init__.py": "ca1b7aea55a533e65ee70d42b7ec0a7cd1afe3160da6667288dfd329d52956dd",
    "psospotter/config.py": "ab78a27b6287a8ad061edf3088238f31011b7fbc4aaa82b607bd5f6772081f71",
    "psospotter/metadata.py": "1b2b6ef421afc556a83c7f960d351a44bff470c8b751ae3debe1d23e0cb466f0",
    "psospotter/metrics.py": "6d35fef52efa6da5477671c9a957b0a57a8f692955a5b47746dd688481853633",
    "psospotter/model.py": "434483c83d1898a500fc1906328a9fdbdac6eff70d00cc9f79fe4f2642cb2380",
    "psospotter/ortholog.py": "81b48515d5a2b043a13c22e85476b29481986e235c6bf8e4cc1ee33a58ff1732",
    "psospotter/pipeline.py": "fae197ec5d84cf54d7531ec7e51d7340bd7b4fba524ef32ce4af563e8888441c",
    "psospotter/preprocess.py": "b017c7ad985b69e01448b1b6be796dc2ba496d7d4590b4f52c4d1b15c0f2329d",
    "psospotter/selection.py": "9e9644241c411588964e3c35a84559a52ba16c0138e0f270e468cd6455f0294b",
    "psospotter/simulate.py": "7666ffce5ec18b2f948f30540bd6ca1645f6262f74d229f826aaf773d31e7b9e",
    "psospotter/splits.py": "ebc8291cbaf39c36b61795499632dc55d6884d9bd9ac201e3a43fc289f60f346",
    "psospotter/py.typed": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
}


def replace_once(source, before, after):
    if source.count(before) != 1:
        raise ValueError("The pin-matched cross-species worker layout is unexpected")
    return source.replace(before, after, 1)


def prepare_worker(source, output):
    source, output = source.resolve(strict=True), output.resolve()
    if output.exists() or output.is_relative_to(source):
        raise ValueError("Choose a new candidate directory outside the original worker")
    contents = {}
    for name, expected in SOURCE_SHA256.items():
        contents[name] = (source / name).read_bytes()
        if sha256(contents[name]).hexdigest() != expected:
            raise ValueError(f"Unexpected psoSpotter source SHA-256 for {name}")

    runner = replace_once(contents["runner.py"].decode(),
        '    info, payload = prepare_cross(request)\n',
        '    info, payload = prepare_cross(request)\n'
        '    test_config = psospotter_config(info["test_species"], mode="cross")\n')
    runner = replace_once(runner, "        cfg,\n        cfg,\n", "        cfg,\n        test_config,\n")
    contents["runner.py"] = runner.encode()

    pipeline_name = "psospotter/pipeline.py"
    before_cross, separator, cross = contents[pipeline_name].decode().partition("\ndef fit_cross_species_panel(")
    if not separator:
        raise ValueError("The pin-matched cross-species pipeline is missing")
    cross = replace_once(cross,
        "    panel_mask = np.isin(pruned_names.astype(object), panel_train)\n"
        "    panel_cols = np.where(panel_mask)[0].astype(np.int32)\n"
        "    if panel_cols.size == 0:\n",
        "    # Keep training features and their moments in reported ortholog-pair order.\n"
        "    panel_cols = pd.Index(pruned_names).get_indexer(panel_train).astype(np.int32)\n"
        "    if panel_cols.size == 0 or np.any(panel_cols < 0):\n")
    contents[pipeline_name] = (before_cross + separator + cross).encode()

    with TemporaryDirectory(prefix=".psospotter-", dir=output.parent) as scratch:
        candidate = Path(scratch) / "worker"
        (candidate / "psospotter").mkdir(parents=True)
        for name, body in contents.items():
            if name.endswith(".py"):
                compile(body, name, "exec")
            (candidate / name).write_bytes(body)
        receipt = {
            "schema": 1,
            "source_sha256": SOURCE_SHA256,
            "worker_sha256": {name: sha256(body).hexdigest() for name, body in contents.items()},
        }
        (candidate / "worker-receipt.json").write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
        candidate.rename(output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Read-only psospotter-src directory from the deployed source")
    parser.add_argument("output", type=Path, help="New MultiSAID worker candidate directory")
    args = parser.parse_args()
    try:
        prepare_worker(args.source, args.output)
    except (OSError, ValueError, SyntaxError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
