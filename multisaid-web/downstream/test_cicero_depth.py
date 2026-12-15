import unittest

import numpy as np
from scipy import sparse

from downstream.cicero_depth import thin


class SamplingTest(unittest.TestCase):
    def test_integer_multiplicity_and_replay(self):
        x = sparse.csr_matrix([[101, 1, 0], [0, 40, 60], [200, 0, 3]], dtype=np.uint32)
        original = x.copy()
        ids = ['a', 'b', 'c']
        y = thin(x, ids, 100, 312130)
        np.testing.assert_array_equal(y.sum(1).A1, [100] * 3)
        self.assertEqual((y > x).nnz, 0)
        self.assertEqual((x != original).nnz, 0)
        self.assertEqual((y != thin(original, ids, 100, 312130)).nnz, 0)
        np.testing.assert_array_equal(y[1].toarray(), x[1].toarray())
        self.assertGreaterEqual(y[0, 0], 99)

    def test_multiplicity_weighting(self):
        n = 3000
        x = sparse.csr_matrix(np.tile([1, 9], (n, 1)))
        y = thin(x, np.arange(n), 1, 312131)
        self.assertTrue(0.87 < y[:, 1].sum()/n < 0.93)

    def test_refuse_ineligible_and_ambiguous_inputs(self):
        x = sparse.csr_matrix([[2, 1], [1, 1]])
        for ids, target in [(['a', 'b'], 3), (['a', 'a'], 1), (['a'], 1)]:
            with self.assertRaises(ValueError):
                thin(x, ids, target, 312130)


if __name__ == "__main__":
    unittest.main()
