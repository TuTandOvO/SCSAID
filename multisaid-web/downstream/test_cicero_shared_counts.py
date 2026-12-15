"""Offline fixtures for independent shared-element replay, including preserved margins."""
import gzip
from pathlib import Path
import subprocess
import tempfile
import unittest

import numpy as np
from scipy import sparse

from cicero_shared_counts import Chromosomes, design
from cicero_shared_verify import check_counts


class SharedCounts(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        folder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(folder.cleanup)
        cls.counter = Path(folder.name)/'verify-ccre'
        source = Path(__file__).with_name('cicero_shared_verify.cpp')
        subprocess.run(['c++','-std=c++17','-O2',str(source),'-lz','-o',str(cls.counter)], check=True)

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        (self.root/'cells.tsv').write_text('cell_id\tsource_barcode\nGSM1::X\tX\nGSM1::Y\tY\n')
        (self.root/'elements.tsv').write_text('chrom\tstart0\tend0\nchr1\t3\t6\nchr1\t6\t8\nchr2\t1\t2\n')
        self.archive = self.root/'example.gz'
        self.lines = ['chr1 1 3 Y 1','chr1 3 6 X 7','chr1 4 8 missing 1','chr1 6 8 Y 1',
                      'chr2 0 2 X 1','chr2 1 4 Y 1','chrM 1 2 X 1']
        self.x = sparse.csr_matrix([[2,0,1],[0,2,1]])

    def validate(self, x):
        with gzip.open(self.archive,'wt') as out:
            out.write('# test\n'+'\n'.join(self.lines).replace(' ','\t')+'\n')
        return check_counts(self.root, x, 'GSM1', self.archive, self.counter)

    def test_half_open_bases_and_support(self):
        result = self.validate(self.x)
        self.assertEqual(result, dict(source_rows=7,retained_rows=6,insertions=6,nonzero_entries=4,
                                     elements=3,cells=2,logical_entries=6))

    def test_swap_preserves_cell_and_element_margins(self):
        wrong = self.x[[1,0]]
        for axis in (0,1):
            np.testing.assert_array_equal(self.x.sum(axis),wrong.sum(axis))
        with self.assertRaises(subprocess.CalledProcessError):
            self.validate(wrong)

    def test_duplicate_and_bad_support(self):
        old = self.lines[:]
        for line in ['chr1 3 6 X 1','chr1 3 6 X 0','chr1 7 7 X 1','chr1 7 9 X 2 extra']:
            self.lines = old[:2]+[line]+old[2:]
            with self.subTest(line=line), self.assertRaises(subprocess.CalledProcessError):
                self.validate(self.x)

    def test_bad_cell_axis_or_repeated_chromosome(self):
        blocks = Chromosomes()
        args = [np.array([3,6]),np.array([6,8]),np.array(['X','Y']),np.array([0,3]),np.array([2,2])]
        blocks.capture('chr1',*args)
        with self.assertRaisesRegex(ValueError, 'repeated'):
            blocks.capture('chr1',*args)
        args[2] = args[2][::-1]
        with self.assertRaisesRegex(ValueError, 'Barcode order'):
            blocks.capture('chr2',*args)
        self.assertIs(design()['release_eligible'],False)


if __name__=='__main__':
    unittest.main()
