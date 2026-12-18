"""Run with Python, NumPy and SciPy from the spatial directory."""
import unittest

import numpy as np
from scipy import sparse

from reference_mapping import calibration, classify, lower, signatures, spatial_support, symbols, validate
from reference_challenge import HOLDOUT


class ReferenceTests(unittest.TestCase):
    def test_disjoint_studies_markers_and_omissions(self):
        types = ['Immune','Epithelial','Neural']
        studies = ['second','third','fourth','target',HOLDOUT['human'][0]]
        profiles = []
        for n in range(len(types)):
            genes = np.zeros(24)
            genes[8*n:8*(n+1)] = .125
            profiles.extend([genes]*len(studies))
        ref = dict(symbols=[f'Gene{x}' for x in range(24)],labels=np.repeat(types,len(studies)),
                   study=np.tile(studies,len(types)),profiles=np.array(profiles))
        classes,fit,test,*_ = signatures(ref,'target','human',ref['symbols'])
        self.assertEqual(len(classes),3)
        self.assertTrue(set(sum(fit,[])).isdisjoint(sum(test,[])))
        for i,study in enumerate(ref['study']):
            if study=='target' or study in HOLDOUT['human']:
                ref['profiles'][i] = .5
        self.assertEqual((classes,fit,test),tuple(signatures(ref,'target','human',ref['symbols'])[:3]))
        self.assertEqual(symbols(['Gm42418','GM42418','abc','ABC','Xist','Krt1']),{'KRT1':5})

    def test_top_gene_cannot_decide(self):
        x = sparse.csc_matrix([[1000,0,0,0],[2,2,1,0],[4,1,1,0],[1,1,1,1]])
        self.assertEqual(classify(x,[[0,1],[2,3]]).tolist(),[-1,0,-1,-1])

    def test_held_out_studies_and_precision(self):
        matrix = sparse.csc_matrix(np.tile([2,2,0,0],(40,1)))
        gold = np.repeat('Immune',40)
        def check(studies):
            return calibration(matrix,['Immune','Neural'],[[0,1],[2,3]],gold,studies)['Immune']['calibrated']
        self.assertFalse(check(np.repeat('one',40)))
        self.assertTrue(check(np.repeat(['one','two'],20)))
        self.assertLess(lower(9,9),.75)

    def test_depth_matching(self):
        group = np.arange(200)<100
        depth = np.ones(200)*80
        data = sparse.csc_matrix(np.tile(np.where(group,12,1)[:,None],(1,3)))
        self.assertTrue(spatial_support(group,data,depth)['supported'])
        self.assertFalse(spatial_support(group,data,np.where(group,960,80))['supported'])

    def test_qualification(self):
        active = np.ones(40,bool)
        proof = dict(calibrated=True,supported=True)
        self.assertEqual(validate('Immune',active,proof,(8,8)),'discordance')
        self.assertEqual(validate('Immune',active,proof,(17,40)),'discordance')
        self.assertEqual(validate('Immune',active,proof,(39,40)),'accepted')
        self.assertEqual(validate('Immune',active,dict(proof,supported=False),None),'markers')


if __name__=='__main__':
    unittest.main()
