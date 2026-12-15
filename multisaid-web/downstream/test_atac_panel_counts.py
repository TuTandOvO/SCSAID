import unittest

from downstream.atac_panel_counts import extract


class IntervalResponses(unittest.TestCase):
    def setUp(self):
        self.samples = [dict(id='A', nuclei=4, total=200), dict(id='B', nuclei=5, total=300)]
        self.targets = [dict(chr='chr1', region='a', start=1, end=3),
                        dict(chr='chr1', region='b', start=3, end=5)]
        self.pages = [dict(chrom='chr1', start0=1, end0=5, assembly='GRCh38', offset=i,
                           next_offset=1 if i == 0 else None,
                           libraries=[dict(study='GSE312129', accession=s['id'], nuclei=s['nuclei'],
                                           ccre_insertions=s['total']) for s in self.samples],
                           rows=[dict(element=r['region'], start0=r['start'], end0=r['end'],
                                      insertions=[0, 1], per_million_ccre_insertions=[0, 3333.333333])])
                      for i, r in enumerate(self.targets)]

    def test_order_zero_and_rounding(self):
        self.assertEqual(extract(self.pages, self.targets, self.samples), {'a': [0, 1], 'b': [0, 1]})

    def test_reject_inconsistent_data(self):
        page = self.pages[0]
        row = page['rows'][0]
        lib = page['libraries'][0]
        for obj, key, value in [(page, 'offset', 80), (page, 'next_offset', None),
                                (page, 'assembly', 'mm10'), (row, 'end0', 4),
                                (row, 'insertions', [False, 1]), (row, 'insertions', [0, -1]),
                                (row, 'per_million_ccre_insertions', [0, 3333.333334]),
                                (lib, 'accession', 'B'), (lib, 'ccre_insertions', 201),
                                (lib, 'nuclei', 3)]:
            with self.subTest(field=key), self.assertRaises(ValueError):
                original, obj[key] = obj[key], value
                try:
                    extract(self.pages, self.targets, self.samples)
                finally:
                    obj[key] = original

    def test_reject_missing_or_duplicate_rows(self):
        with self.assertRaises(ValueError):
            extract(self.pages[:1], self.targets, self.samples)
        self.pages[1]['rows'] = self.pages[0]['rows']
        with self.assertRaises(ValueError):
            extract(self.pages, self.targets, self.samples)
