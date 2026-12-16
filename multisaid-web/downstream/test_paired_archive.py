"""The streamed route must preserve every input record and every sparse count."""
import gzip
import hashlib
import io
from pathlib import Path
import subprocess
import tempfile
import unittest

import numpy as np

from cicero_shared_counts import Chromosomes
from cicero_shared_verify import check_counts
from paired_archive import chromosome_archives
from paired_fragment_replay import recount
from paired_panel_replay import StreamCheck


class StreamedPanel(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.counter = Path(tmp.name)/'count'
        source = Path(__file__).with_name('cicero_shared_verify.cpp')
        subprocess.run(['c++', '-std=c++17', '-O2', str(source), '-lz', '-o', str(cls.counter)], check=True)

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.lines = (b'# sample\nchrUn\t8\t10\tX\t1\nchr1\t1\t3\tY\t1\nchr1\t3\t6\tX\t7\n'
                      b'chr1\t4\t8\tskipped\t1\nchr1\t6\t8\tY\t1\nchrM\t1\t2\tX\t1\n'
                      b'chr10\t0\t2\tX\t1\nchr10\t1\t4\tY\t1\nchrZ\t3\t4\tX\t1\n')
        # A compressed member can end in the middle of a record.
        self.archive = b''.join(gzip.compress(self.lines[i:i+19]) for i in range(0, len(self.lines), 19))
        self.axes = {'chr1': (np.array([3, 6]), np.array([6, 8]), {0: 'A', 1: 'B'}),
                     'chr10': (np.array([1]), np.array([2]), {0: 'C'})}
        self.labels = ['X', 'Y']
        self.keep = np.array([True, False])

    def split(self, archive, block=8, pin=None):
        parts = []
        for chrom, path in chromosome_archives(io.BytesIO(archive), pin or hashlib.sha256(archive).hexdigest(),
                                               self.axes, self.folder, block):
            self.assertEqual(list(path.parent.iterdir()), [path])
            with gzip.open(path, 'rb') as f:
                parts.append((chrom, f.read()))
        return parts

    def test_all_record_boundaries(self):
        for block in (1, 2, 3, 5, 9, 12, 24, 56, 1024):
            parts = self.split(self.archive, block)
            self.assertEqual([c for c, _ in parts], ['chr1', 'chr10'])
            self.assertEqual(b''.join(data for _, data in parts), self.lines)
            self.assertEqual(list(self.folder.iterdir()), [])

    def test_bad_member_partial_line_wrong_pin_missing_and_repeated_chromosome(self):
        for archive in (self.archive[:-5], self.archive+b'bad', gzip.compress(self.lines[:-1]),
                        gzip.compress(self.lines.replace(b'chr10', b'chr1')),
                        self.archive+gzip.compress(b'chr1\t7\t9\tX\t2\n')):
            with self.assertRaises((ValueError, EOFError, gzip.BadGzipFile)):
                self.split(archive)
            self.assertEqual(list(self.folder.iterdir()), [])
        with self.assertRaisesRegex(ValueError, 'Incorrect input archive'):
            self.split(self.archive, pin=hashlib.sha256(self.lines).hexdigest())

    def test_independent_counts_include_off_axis_rows(self):
        full = self.folder/'input.gz'
        full.write_bytes(self.archive)
        baseline = Chromosomes()
        expected = recount(full, self.labels, self.keep, self.axes, baseline.capture)
        (self.folder/'elements.tsv').write_text('chrom\tstart0\tend0\nchr1\t3\t6\nchr1\t6\t8\nchr10\t1\t2\n')
        (self.folder/'cells.tsv').write_text('cell_id\tsource_barcode\nGSM1::X\tX\nGSM1::Y\tY\n')
        from scipy.sparse import hstack
        matrix = hstack([baseline.parts[c][2] for c in self.axes], format='csr')
        totals = check_counts(self.folder, matrix, 'GSM1', full, self.counter)
        blocks = Chromosomes()
        checker = StreamCheck(self.folder, blocks, 'GSM1', self.counter)
        parts = checker.parts(io.BytesIO(self.archive), hashlib.sha256(self.archive).hexdigest(), self.axes, self.labels)
        actual = recount(None, self.labels, self.keep, self.axes, blocks.capture, parts=parts)
        self.assertEqual(actual, expected)
        self.assertEqual(checker.totals, totals)
        self.assertEqual(totals['source_rows'], 9)
        self.assertEqual(totals['retained_rows'], 8)
        for chrom in self.axes:
            self.assertEqual((blocks.parts[chrom][2] != baseline.parts[chrom][2]).nnz, 0)

    def test_counter_rejects_duplicate_records(self):
        row = b'chr1\t3\t6\tX\t7\n'
        data = gzip.compress(self.lines.replace(row, row+row))
        blocks = Chromosomes()
        checker = StreamCheck(self.folder, blocks, 'GSM1', self.counter)
        parts = checker.parts(io.BytesIO(data), hashlib.sha256(data).hexdigest(), self.axes, self.labels)
        with self.assertRaises(subprocess.CalledProcessError):
            recount(None, self.labels, self.keep, self.axes, blocks.capture, parts=parts)
        self.assertEqual(list(self.folder.iterdir()), [])
