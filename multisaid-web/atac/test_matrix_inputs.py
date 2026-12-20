"""Exercise the original-count check with independent, synthetic ordered axes."""
import gzip
import hashlib
import json
from pathlib import Path
import tempfile
import unittest

import h5py

if __package__:
    from .verify_matrix_inputs import check_source, LIMIT
else:
    from verify_matrix_inputs import check_source, LIMIT


class InputEvidence(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name) / 'work' / 'ATAC'
        self.gsm = 'GSM7244925'
        study = 'GSE230842'
        self.folder = Path(tmp.name) / 'ATAC' / study / self.gsm
        self.folder.mkdir(parents=True)
        self.manifest = (self.root / 'held_recovery_20261121' / Path(LIMIT[self.gsm]).parts[0] /
                         'libraries' / self.gsm / 'manifest.json')
        self.manifest.parent.mkdir(parents=True)
        self.h5 = self.root / 'test.h5ad'
        self.manifest.write_text(json.dumps(dict(source_matrix=str(self.h5), gsms=[self.gsm],
                                                 study=study, prior_assembly='hg38')))
        prefix = self.gsm + '_ATAC_NORMAL'
        for name, content in (
                ('_barcodes.tsv.gz', 'A\nB\nC\n'),
                ('l_peaks.bed.gz', 'chr1\t0\t10\nchr1\t12\t25\n'),
                ('_matrix.mtx.gz', '%%MatrixMarket matrix coordinate integer general\n'
                                   '2 3 3\n1 1 1\n2 1 2\n2 3 3\n')):
            with gzip.open(self.folder / (prefix + name), 'wt') as out:
                out.write(content)
        with h5py.File(self.h5, 'w') as dst:
            for axis, labels in [('obs', [self.gsm + '::' + c for c in 'ABC']),
                                 ('var', ['chr1:0-10', 'chr1:12-25'])]:
                group = dst.create_group(axis)
                group.attrs['_index'] = 'ids'
                group['ids'] = labels
            x = dst.create_group('X')
            x.attrs.update({'encoding-type': 'csr_matrix', 'shape': [3, 2]})
            x['indices'] = [1, 0, 1]
            x['indptr'] = [0, 2, 2, 3]
            x['data'] = [2, 1, 3]
        self.pin = dict(study=study, assembly='hg38', shape=[3, 2], min=1, max=3, entries=3, total=6,
                        emptyRows=1, manifest_sha256=self.digest(self.manifest),
                        geo_sha256={p.name: self.digest(p) for p in self.folder.iterdir()})

    @staticmethod
    def digest(file):
        return hashlib.sha256(file.read_bytes()).hexdigest()

    def test_counts_and_axes(self):
        self.pin['input_sha256'] = self.digest(self.h5)
        check_source(self.root, self.gsm, self.pin)
        for key, change in [
            ('X/data', [1, 2, 3]), ('X/indices', [1, 0, 0]), ('X/indices', [1, 1, 1]),
            ('X/indptr', [0, 1, 2, 3]), ('X/data', [2, 1, 0]),
            ('obs/ids', [self.gsm + '::' + c for c in 'BAC']), ('var/ids', ['chr1:12-25', 'chr1:0-10']),
        ]:
            with self.subTest(key=key, change=change):
                with h5py.File(self.h5, 'r+') as h:
                    saved = h[key][:]
                    h[key][:] = change
                self.pin['input_sha256'] = self.digest(self.h5)
                with self.assertRaises(ValueError):
                    check_source(self.root, self.gsm, self.pin)
                with h5py.File(self.h5, 'r+') as h:
                    h[key][:] = saved

    def test_changed_evidence(self):
        self.pin['input_sha256'] = self.digest(self.h5)
        for key, invalid in [('study', 'x'), ('assembly', 'mm10'), ('manifest_sha256', ''),
                             ('input_sha256', ''), ('geo_sha256', {}), ('total', 7), ('emptyRows', 0)]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                check_source(self.root, self.gsm, {**self.pin, key: invalid})


if __name__ == '__main__':
    unittest.main()
