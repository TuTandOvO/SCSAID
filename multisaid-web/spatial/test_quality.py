"""Independent checks on geometry, conservation, signatures and confidence."""
import unittest
import numpy as np
from scipy import sparse
from scipy.optimize import nnls
from physical_qc import aggregate, geometry, metrics, panel_audit
from transfer import coefficients, norm, predictions


class AreaQuality(unittest.TestCase):
    def test_grid_and_conservation(self):
        # Boundary points must not be split. Shared genes count just once.
        x = sparse.csc_matrix([[2,1,0],[3,0,1],[1,1,3],[0,1,2]])
        xy = np.array([[0,0],[49.999,1],[50,0],[-.01,1]])
        counts, positions, members = aggregate(x,xy)
        np.testing.assert_array_equal(positions, [[-1,0],[0,0],[1,0]])
        np.testing.assert_array_equal(members, [1,2,1])
        np.testing.assert_array_equal(counts.toarray(), [[0,1,2],[5,1,1],[1,1,3]])
        summary, raw, _ = metrics(counts)
        np.testing.assert_array_equal(raw, [[2,3],[3,7],[3,5]])
        self.assertEqual((summary['genes'],summary['counts']), (3,5))

    def test_quantile_ties_and_either_metric(self):
        values = np.tile([1,1],(201,1))
        values[0]=[0,2]
        values[1]=[8,1]
        metrics_row,_,flags = metrics(sparse.csr_matrix(values))
        self.assertEqual(metrics_row['flagged'],2)
        self.assertEqual(list(np.flatnonzero(flags)), [0,1])

    def test_platforms(self):
        def coordinates(platform, unit='', obs=None, **fields):
            return geometry(dict(platform=platform,coordinate_unit=unit,**fields), [obs or {}])
        for p in ['CosMx SMI 6K','MERFISH','GeoMx DSP','Visium']:
            self.assertIsNone(coordinates(p)[1])
        xy = coordinates('Stereo-seq','1 step = 0.5 µm',dict(x=200,y=120))[1]
        np.testing.assert_array_equal(xy,[[100,60]])
        xy = coordinates('Xenium','µm',dict(x_um=19,y_um=7))[1]
        np.testing.assert_array_equal(xy,[[19,7]])
        xy = coordinates('Visium HD',obs=dict(obs_id='s_008um_00007_00003-1'),
                         nominal_bin_side_um='8',microns_per_fullres_pixel='.73')[1]
        np.testing.assert_array_equal(xy,[[28,60]])
        with self.assertRaises(ValueError):
            coordinates('Xenium','native pixels',dict(x=10,y=20))
        with self.assertRaises(ValueError):
            coordinates('Visium HD',obs=dict(obs_id='s_016um_00007_00003-1'),
                        nominal_bin_side_um='8',microns_per_fullres_pixel='.73')
        with self.assertRaises(ValueError):
            coordinates('Stereo-seq','native')

    def test_excludes_target(self):
        # Without the target only a single study per lineage remains.
        ref = dict(labels=np.repeat(['a','b','c'],2),study=np.tile(['hold','other'],3),
                   symbols=np.array([f'Gene{i}' for i in range(50)]))
        result = panel_audit(ref,'hold',ref['symbols'],None)
        self.assertEqual(result['screen'],'coverage')

    def test_fit_and_uncertainty(self):
        basis = np.repeat(np.eye(3),3,axis=0)/3
        x = np.array([[1,1,1,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0],[1,1,1,1,1,1,0,0,0]])
        calls = list(predictions(sparse.csr_matrix(x),basis,['a','b','c']))
        self.assertEqual([r[:2] for r in calls],
                         [('a','called'),('unresolved','few_markers'),('unresolved','ambiguous')])
        state = np.random.default_rng(21)
        # Input and each reference signature use unit mass. Test reconstruction
        # and the minimized objective against direct NNLS on the same scale.
        basis = norm(state.random((27,6)).T).T
        x = norm(state.random((150,27)))
        actual = coefficients(x,basis)
        expected = np.array([nnls(basis,y)[0] for y in x])
        np.testing.assert_allclose(actual@basis.T,expected@basis.T,atol=1e-5)
        np.testing.assert_allclose(np.linalg.norm(x-actual@basis.T,axis=1),
                                   np.linalg.norm(x-expected@basis.T,axis=1),atol=1e-8)
        np.testing.assert_array_equal(np.argmax(actual,axis=1),np.argmax(expected,axis=1))


if __name__=='__main__':
    unittest.main()
