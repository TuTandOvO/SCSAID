"""Independent checks of boundary conventions, deduplication units and paired cell filtering."""
import gzip
import tempfile
import unittest
from collections import defaultdict
from pathlib import Path

import numpy as np

from paired_fragment_replay import endpoint_keys, recount, regions


class RegulatoryReplay(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.file = self.root / 'source.tsv.gz'
        self.rows = ['chr1 3 6 A 7', 'chr1 5 10 A 2', 'chr1 6 9 B 1', 'chr1 8 9 A 1',
                     'chr1 9 12 C 2', 'chr1 9 12 skipped 1', 'chr2 2 7 C 1', 'chrM 3 5 A 2']
        self.features = {'chr1': (np.array([3, 6, 9]), np.array([6, 8, 12]), {0:'one',1:'two',2:'three'}),
                         'chr2': (np.array([1]), np.array([7]), {0:'four'})}

    def run_check(self):
        with gzip.open(self.file, 'wt') as f:
            f.write('# fixture\n'+'\n'.join(x.replace(' ', '\t') for x in self.rows)+'\n')
        return recount(self.file, ['A','B','C'], np.array([True,False,True]), self.features)

    def test_exclusive_end_gaps_and_rna_subset(self):
        # chr1 starts 3,5,6,8,9 with final included bases 5,9,8,8,11.
        observed, denominator, info = self.run_check()
        self.assertEqual(observed, dict(one=(3,3), two=(1,0), three=(3,3), four=(2,2)))
        self.assertEqual(denominator, 8)
        self.assertEqual(info['nonzero_entries'], 5)
        self.assertEqual(info['detected_elements'], 4)
        self.assertEqual(info['assigned_ccre_insertions'], 9)
        self.assertEqual(info['primary_nuclear_fragments'], 6)
        self.assertEqual(info['source_nuclear_fragments'], 7)
        self.assertAlmostEqual(info['median_cell_ccre_insertion_fraction'], 4/6)

    def test_reject_bad_coordinates(self):
        with self.assertRaises(ValueError):
            list(endpoint_keys(*self.features['chr1'][:2], np.array([0]), np.array([5]), np.array([5])))

    def test_reject_missing_or_split_chromosome(self):
        self.rows.append('chr1 12 15 C 1')
        with self.assertRaisesRegex(ValueError, 'Noncontiguous'):
            self.run_check()
        self.rows = self.rows[:6]
        with self.assertRaisesRegex(ValueError, 'Missing primary'):
            self.run_check()

    def test_multi_section_registry(self):
        file = self.root/'registry.bed'
        file.write_text('chr2\t10\t20\ta\te\tc\nchr1\t5\t9\ta\td\tc\nchr2\t3\t9\ta\tb\tc\n')
        self.assertEqual(list(regions(file, defaultdict(list))),
                         [('chr1',5,9,'d'), ('chr2',3,9,'b'), ('chr2',10,20,'e')])

    def test_exclusion_overlap_and_order(self):
        file = self.root/'registry.bed'
        file.write_text('chr1\t1\t5\ta\tb\tc\nchr1\t5\t9\ta\td\tc\nchr1\t9\t11\ta\te\tc\n')
        blocked = defaultdict(list, chr1=[(5,9)])
        self.assertEqual(list(regions(file, blocked)), [('chr1',1,5,'b'),('chr1',9,11,'e')])
        file.write_text(file.read_text()+'chr1\t10\t20\ta\td\tc\n')
        with self.assertRaisesRegex(ValueError, 'order'):
            list(regions(file, blocked))


if __name__ == '__main__':
    unittest.main()
