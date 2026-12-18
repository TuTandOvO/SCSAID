"""Regression checks for aliases, missing observations and separate spatial resolutions."""
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'ops'))
import release_composition as c


class Composition(unittest.TestCase):
    def setUp(self):
        self.table = {'mapping': [['obs_id', 'x', 'y', 'support', 'label'],
                                  ['a', 1, 4, 1, 'A'], ['b', 2, 6, 0, 'unresolved']],
                      'niche': [['obs_id', 'i', 'group'], ['a', 0, 'N']]}
        self.meta = dict(info=dict(kind='rna', scale='native_visium', coordinate_units='pixels',
                                   niche_count=1, method='candidate', reason='mixed'),
                         routes={'23': 'mapping', '24': ''}, options={'23': [], '24': []})
        self.response = dict(dataset='x', ids=['b', 'a'], layers={'fine': {}, 'domain': {}}, notes={})
        for p in (patch.object(c, 'tables', return_value=self.table),
                  patch.object(c, 'registry', return_value={'x': self.meta})):
            p.start()
            self.addCleanup(p.stop)

    def test_ids_and_missing_assignments(self):
        c.update_map(self.response, self.meta)
        layers = self.response['layers']
        self.assertEqual(set(layers), {'cell','domain','niche'})
        self.assertEqual(layers['cell']['labels'], ['unresolved','A'])
        self.assertEqual(layers['niche']['codes'], [-1,0])
        for ids in (['b','b'], ['b','c']):
            with self.assertRaises(ValueError):
                c.update_map(dict(self.response,ids=ids), self.meta)

    def test_pooled_never_attaches_to_native(self):
        self.meta['info']['scale'] = 'connected_visium_pool'
        self.response['ids'] = ['native_a', 'native_b', 'native_c']
        c.update_map(self.response, self.meta)
        self.assertEqual(self.response['ids'], ['native_a', 'native_b', 'native_c'])
        for name in ('cell','niche'):
            axis = self.response['layers'][name]['axis']
            self.assertEqual(axis['ids'], ['a','b'])
            self.assertEqual(axis['x'], [1,2])

    def test_no_alias_or_retired_table_fallback(self):
        q = dict(view='review-table', dataset='x', id='23')
        for args in (dict(id='023'),dict(id='24'),dict(sort='scSAID_level_1'),dict(offset='-1')):
            with self.assertRaises(ValueError):
                c.query(dict(q,**args), self.fail,'base')
        d = c.query(dict(q,offset='1',limit='1'), self.fail,'base')
        self.assertEqual(d['rows'], [self.table['mapping'][2]])

    def test_retired_columns_removed_from_all_projections(self):
        d = dict(columns=['a','scSAID_level_1'], projection=['scSAID_level_2','a'],
                 rows=[[1,'historical']], chart=[['historical',1]], facets={'scSAID_level_2': ['historical']})
        c.clean_table(d)
        self.assertEqual(d,dict(columns=['a'],projection=['a'],rows=[[1]],chart=[[1]],facets={}))
