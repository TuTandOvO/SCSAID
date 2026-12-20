"""Offline tests for the frozen browser-to-client manifest and its public verification."""
from contextlib import redirect_stdout
from hashlib import sha256
from io import StringIO
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from urllib.parse import urljoin

if __package__:
    from . import supplements as release, verify_supplements as verifier
else:
    import supplements as release
    import verify_supplements as verifier


WEB = Path(__file__).resolve().parents[1]
SOURCE = '4b31f885c68bf5d3f826269e4edf9b96b43aab02936294b3ffdee53d8e2745cf'
OUTPUT = '1ea98ae101958750a7a9386b5c9f090b3e6bda70fa0c7e1c2010b193c5159682'
PATH = '/data/assay-supplement/release-manifest-20261220-v1.json'
HOST = 'https://skin-multisaid.com'


class SupplementRelease(unittest.TestCase):
    def setUp(self):
        self.raw = release.BROWSER.read_bytes()
        self.index = json.loads(self.raw)

    def test_frozen_bytes_and_metadata(self):
        self.assertEqual(sha256(self.raw).hexdigest(), SOURCE)
        output = release.manifest()
        self.assertEqual(sha256(output).hexdigest(), OUTPUT)
        self.assertEqual(len(output), 61032)
        doc = json.loads(output)
        self.assertEqual(doc['schema_version'], '1')
        self.assertEqual(doc['release'], '20261220-assay-supplement-v1')
        self.assertEqual(doc['source_release'], '20261215-v3')
        self.assertEqual(doc['source_manifest_sha256'], SOURCE)
        self.assertEqual(doc['scope'], self.index['scope'])
        self.assertEqual(len(doc['artifacts']), 214)
        self.assertEqual(sum(r['bytes'] for r in doc['artifacts']), 44077052)
        self.assertEqual(len({r['id'] for r in doc['artifacts']}), 214)
        for old, new in zip(self.index['files'], doc['artifacts']):
            path = old['path'].removeprefix('/data/assay-supplement/')
            self.assertEqual(new, dict(old, path=path, id=path.removesuffix('.json')))
            self.assertEqual(urljoin(HOST + PATH, path), HOST + old['path'])

    def test_bad_headers(self):
        for bad in (None, [], {}, {'version': 'other'}, {'origin': 'https://example.org'},
                    {'scope': ''}, {'scope': None}, {'files': None}, {'files': [{}]},
                    {'files': [None]}, {'files': self.index['files'][1:]}):
            with self.subTest(change=str(bad)[:50]), self.assertRaises(ValueError):
                release.convert({**self.index, **bad} if bad and isinstance(bad, dict) else bad)

    def test_bad_records(self):
        first, second, *_ = self.index['files']
        for change in (
            {'assay': 'other'}, {'description': ''}, {'sample': 0}, {'study': None},
            {'sha256': None}, {'sha256': 'a'*63}, {'sha256': 'A'*64}, {'extra': 'field'},
            {'bytes': True}, {'bytes': 0}, {'bytes': -1}, {'bytes': 1.5}, {'bytes': 2**53},
            {'path': None}, {'path': second['path']}, {'path': 'https://example.org/result.json'},
            {'path': '/data/assay-supplement/20261215-v3/output.json'},
            {'path': '/data/assay-supplement/20261215-v1/../atac.json'},
            {'path': first['path'] + '?override=1'},
        ):
            with self.subTest(change=change), self.assertRaises(ValueError):
                release.convert(dict(self.index, files=[dict(first, **change), *self.index['files'][1:]]))
        del first['description']
        with self.assertRaises(ValueError):
            release.convert(self.index)

    def test_both_pins_fail_before_install(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            for name in ('PIN', 'MANIFEST_PIN'):
                with self.subTest(name=name), patch.object(release, name, '0'*64):
                    with self.assertRaisesRegex(ValueError, 'frozen'):
                        release.install(root)
                    self.assertFalse((root / PATH.lstrip('/')).exists())

    def test_install_preserves_existing_file(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            release.install(root)
            dest = root / PATH.lstrip('/')
            self.assertEqual(sha256(dest.read_bytes()).hexdigest(), OUTPUT)
            with self.assertRaises(FileExistsError):
                release.install(root)
            self.assertEqual(sha256(dest.read_bytes()).hexdigest(), OUTPUT)

    def test_request_digest_size_and_retry(self):
        ok = subprocess.CompletedProcess([], 0, self.raw)
        fail = subprocess.CompletedProcess([], 1, b'')
        with patch.object(verifier.subprocess, 'run', side_effect=[fail, ok]) as call:
            self.assertEqual(verifier.check(HOST + PATH, len(self.raw), SOURCE), SOURCE)
            self.assertIn('--compressed', call.call_args.args[0])
        for size, pin in ((len(self.raw) + 1, SOURCE), (len(self.raw), '0'*64)):
            with patch.object(verifier.subprocess, 'run', return_value=ok) as call:
                with self.assertRaises(ValueError):
                    verifier.check(HOST + PATH, size, pin)
                self.assertEqual(call.call_count, 3)

    def test_preflight_and_live_urls_without_network(self):
        targets = [(HOST + '/data/assay-supplement/20261215-v3/manifest.json', len(self.raw), SOURCE)]
        targets.extend((HOST + row['path'], row['bytes'], row['sha256']) for row in self.index['files'])
        for live in (False, True):
            with self.subTest(live=live), patch.object(verifier, 'check', return_value='ok') as mock:
                with redirect_stdout(StringIO()):
                    verifier.verify(live)
                expected = targets + ([(HOST + PATH, 61032, OUTPUT)] if live else [])
                self.assertCountEqual([c.args for c in mock.call_args_list], expected)

    def test_import_and_direct_cli(self):
        for invocation in (['-m', 'releases.verify_supplements'], ['releases/verify_supplements.py']):
            run = subprocess.run([sys.executable, '-B', *invocation, '--help'], cwd=WEB,
                                 text=True, capture_output=True, check=True)
            self.assertIn('--live', run.stdout)

    def test_build_from_repository_root(self):
        with TemporaryDirectory() as directory:
            site = Path(directory) / 'web'
            subprocess.run([sys.executable, '-B', 'multisaid-web/build_site.py', str(site),
                            '--public-data', '--with-public-histone-overlap'], cwd=WEB.parent,
                           stdout=subprocess.PIPE, check=True)
            self.assertEqual(sha256((site / PATH.lstrip('/')).read_bytes()).hexdigest(), OUTPUT)


if __name__ == '__main__':
    unittest.main()
