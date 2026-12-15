import json
import tempfile
from types import SimpleNamespace
from unittest.mock import patch
import unittest
from pathlib import Path

import numpy as np
from scipy.sparse import csr_matrix

from paired_links_build import stats
from paired_panel_replay import coordinates, digest, pooled, validate, verify_statistics


class PairedPanel(unittest.TestCase):
    def test_axes_and_masks(self):
        pairs = [dict(chr='chr3', start=2, end=8, region='x'), dict(chr='chr1', start=1, end=2, region='y')]
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/'elements.tsv'
            axis = 'chrom\tstart0\tend0\nchr1\t1\t2\nchr2\t1\t2\nchr3\t2\t8\n'
            path.write_text(axis)
            columns = coordinates(path, pairs)
            self.assertEqual(columns, {'y': 0, 'x': 2})
            path.write_text(axis+'chr3\t2\t8\n')
            with self.assertRaises(ValueError):
                coordinates(path, pairs)
            path.write_text(axis.replace('chr3', 'chr4'))
            with self.assertRaises(ValueError):
                coordinates(path, pairs)
        counts = csr_matrix([[3, 5, 4], [7, 6, 1], [0, 8, 3]])
        self.assertEqual(pooled(counts, np.array([True, False, True]), columns),
                         (23, {'x': (8, 7), 'y': (10, 3)}))
        for bad in [np.array([1, 0, 1]), np.array([True]), np.zeros(3, dtype=bool)]:
            with self.assertRaises(ValueError):
                pooled(counts, bad, columns)

    def test_incomplete_panel_is_never_scored(self):
        design = [dict(gex_gsm='sample'+str(i), condition='HC' if i < 4 else 'SSc', cells=n)
                  for i,n in enumerate([3000]*13+[493])]
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/'manifest.json'
            path.write_text(json.dumps({r['gex_gsm']: 'missing' for r in design[:-1]}))
            args = SimpleNamespace(manifest=path, pin=digest(path), pilot=path.parent, aggregate=None)
            with patch('paired_panel_replay.load', side_effect=[design, [{}]*637]), self.assertRaisesRegex(
                    ValueError, 'entire paired cohort'):
                validate(args)
            path.write_text('{}')
            with self.assertRaisesRegex(ValueError, 'Unexpected manifest'):
                validate(args)

    def test_rank_permutation_omission_and_fdr(self):
        groups = ['SSc']*10+['HC']*4
        samples = [dict(condition=g, rna_library=100, atac_library=900,
                        rna_counts={'g': 1+i%6}, atac_counts={'a': 1+i%4, 'b': (i*7)%13, 'c': 2+i})
                   for i,g in enumerate(groups)]
        pairs, rejected = stats(samples, [dict(gene='g', region=k) for k in 'abc'])
        self.assertEqual(rejected, [])
        result = verify_statistics(samples, pairs, groups)
        self.assertEqual((result['pairs'], result['permutations'], result['omissions']), (3, 9999, 42))
        for key in ('p','rho','fdr','loo_min','loo_max'):
            corrupt = [dict(pairs[0], **{key: pairs[0][key]+1e-5}), *pairs[1:]]
            with self.subTest(key=key), self.assertRaises(ValueError):
                verify_statistics(samples, corrupt, groups)
        for sample in samples:
            sample['rna_counts']['g'] = 0
        with self.assertRaises(ValueError):
            verify_statistics(samples, pairs, groups)
