"""Check the review CSV against the independent section lists in this directory."""
import csv
import io
import json
from pathlib import Path
import subprocess
import unittest
from urllib.parse import quote


HERE = Path(__file__).resolve().parent
FIELDS = ('Author sample', 'Author accession', 'Author region source', 'Author region source link',
          'Spots with author region', 'Spots without author region', 'Author region map')
SOURCES = {
    'GSE202011': ('Data File S3', 'https://www.ebi.ac.uk/biostudies/files/S-EPMC10502701/NIHMS1915255-supplement-data_file_S3.xlsx'),
    'GSE206391': ('Supplementary Fig. 3A', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC9747967/#MOESM4'),
    'GSE241124': ('GEO AnnoType', 'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE241124'),
}


def sections():
    with (HERE / 'author_sections.csv').open(encoding='utf-8', newline='') as stream:
        for row in csv.DictReader(stream):
            yield row['dataset'], row['sample'], row['gsm'], int(row['spots']), int(row['labeled'])
    for study in ('GSE206391', 'GSE241124'):
        data = json.loads((HERE / f'author_sections_{study}.json').read_bytes())
        for dataset, row in data['sections'].items():
            n = len(row['codes'])
            yield dataset, row['sample'], row['gsm'], n, n - row['codes'].count('.')


class ReviewRegister(unittest.TestCase):
    def test_author_regions(self):
        raw = subprocess.check_output(['node', 'review_status.cjs'], cwd=HERE)
        records = list(csv.DictReader(io.StringIO(raw.decode('utf-8-sig'))))
        rows = {r['Dataset']: r for r in records}
        self.assertEqual(len(records), 406)
        self.assertEqual(len(rows), 406)
        expected = set()
        totals = {study: [0, 0, 0] for study in SOURCES}
        for dataset, sample, gsm, spots, labeled in sections():
            self.assertNotIn(dataset, expected)
            expected.add(dataset)
            row = rows[dataset]
            study = row['Study']
            self.assertEqual(int(row['Map positions or areas']), spots)
            link = ('https://skin-multisaid.com/assays/spatial/details.html?dataset=' +
                    quote(dataset, safe='') + '&layer=authorRegions#spatial-map')
            self.assertEqual(tuple(row[f] for f in FIELDS),
                             (sample, gsm, *SOURCES[study], str(labeled), str(spots - labeled), link), dataset)
            totals[study][0] += 1
            totals[study][1] += int(row['Spots with author region'])
            totals[study][2] += int(row['Spots without author region'])
        self.assertEqual(totals, {'GSE202011': [25, 14892, 4892], 'GSE206391': [61, 13395, 43370],
                                  'GSE241124': [16, 22915, 3054]})
        for dataset in rows.keys() - expected:
            self.assertTrue(all(rows[dataset][f] == '' for f in FIELDS), dataset)
        rna = ('Spots with author RNA estimate', 'Spots without author RNA estimate',
               'Author RNA map', 'Author RNA source')
        for dataset, row in rows.items():
            if row['Study'] != 'GSE202011':
                self.assertTrue(all(row[field] == '' for field in rna), dataset)
                continue
            self.assertEqual(tuple(row[field] for field in rna),
                             (row['Spots with author region'], row['Spots without author region'],
                              row['Author region map'].replace('authorRegions', 'authorFractions'),
                              'https://doi.org/10.5281/zenodo.7562864'))
        # No assignment can be inferred from author regions, even with many named spots.
        self.assertEqual(sum(rows[i]['Named direct label or agreement'] == 'No' for i in expected), 15)
        self.assertEqual(sum(rows[i]['Annotation units'] != rows[i]['Map positions or areas'] for i in expected), 4)


if __name__ == '__main__':
    unittest.main()
