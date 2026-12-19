"""Offline checks for all retained ChIP/CUT experiments and their GSM members."""
from collections import Counter
import unittest

if __package__:
    from . import build, histone
else:
    import build
    import histone


class HistoneTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.release = build.read(build.HERE / 'release.json')
        cls.audit, cls.before = [], {'GSM': {}, 'Histone': {}}
        cls.rows = build.histone_rows(cls.release, cls.audit, cls.before)
        cls.lib = {g: r for row in cls.rows.values() for g, r in row['libraries'].items()}

    def test_release_membership(self):
        self.assertEqual(len(self.rows), 324)
        self.assertEqual(len(self.lib), 349)
        self.assertEqual(len({r['study'] for r in self.rows.values()}), 45)
        self.assertEqual(Counter(len(r['members']) for r in self.rows.values()), {1: 305, 2: 13, 3: 6})
        self.assertEqual(sum(not x['condition'] for x in self.before['Histone'].values()), 107)
        self.assertEqual(sum(not x['tissue'] for x in self.before['Histone'].values()), 183)
        self.assertTrue(all(r['condition'] for r in self.lib.values()))
        self.assertEqual({g for g, x in self.lib.items() if not x['tissue']}, {'GSM4761824', 'GSM4761825'})
        self.assertEqual(len(self.audit), len(build.FIELDS) * 349)
        for key, row in self.rows.items():
            self.assertEqual(list(row['libraries']), row['members'])
            for gsm, library in row['libraries'].items():
                entry = self.release['libraries'][gsm]
                self.assertEqual(entry['dataset'], key)
                self.assertEqual(library['replicate'], entry['replicate'])
                self.assertEqual(library['identity'], self.before['GSM'][gsm]['identity'])
                self.assertEqual(library['assay'], self.before['GSM'][gsm]['assay'])
                self.assertIn(library['condition'], row['condition'])

    def test_identity_guards(self):
        with self.assertRaises(ValueError):
            histone.curate('GSE64298', 'GSM1568244', {'gse': 'GSE64298', 'gsm': 'GSM1568248'}, {})
        with self.assertRaises(ValueError):
            histone.curate('GSE64298', 'GSM1568244', {'gse': 'GSE98483', 'gsm': 'GSM1568244'}, {})

    def test_unresolved_conflicts(self):
        marks = {gsm for gsm, row in self.lib.items() if not row['mark']}
        self.assertEqual(marks, {f'GSM{i}' for i in range(7074762, 7074767)})
        for gsm in marks:
            key = self.release['libraries'][gsm]['dataset']
            self.assertEqual(self.rows[key]['target'], 'H3K4me3')
            self.assertIsNone(self.rows[key]['mark'])
        self.assertIsNone(self.lib['GSM9494003']['stage'])
        self.assertEqual(self.lib['GSM9494001']['stage'], 'E16.5')
        self.assertEqual(self.lib['GSM3020122']['treatment'], 'Nutlin-3A')
        self.assertIsNone(self.lib['GSM7074762']['site'])

    def test_conflict_export_preserves_archived_identifiers_and_null_marks(self):
        data, export, _, _ = build.compile_metadata()
        conflicts = {f'GSM{i}' for i in range(7074762, 7074767)}
        observed = set()
        for row in export:
            if row['module'] != 'chromatin':
                self.assertEqual(row['mark'], '')
                continue
            gsm = row['gsm']
            experiment = data['chromatin'][row['dataset']]
            library = experiment['libraries'][gsm]
            self.assertEqual(row['identity'], library['identity'])
            self.assertEqual(row['archived_target'], experiment['target'])
            if gsm in conflicts:
                self.assertEqual(row['study'], 'GSE226425')
                self.assertEqual(row['archived_target'], 'H3K4me3')
                self.assertIsNone(experiment['mark'])
                self.assertIsNone(library['mark'])
                self.assertEqual(row['mark'], 'Unresolved (GEO title H3K4me3, antibody anti-H3K27me3, Invitrogen MA5-11198)')
                observed.add(gsm)
            else:
                self.assertEqual(row['mark'], library['mark'])
        self.assertEqual(observed, conflicts)
        self.assertEqual(build.tsv(export).encode(), (build.ASSETS / 'epigenomics-metadata-tsv.txt').read_bytes())

    def test_separate_axes(self):
        # Patient P1, postnatal P0, in-vitro differentiation and IP are distinct.
        self.assertEqual(self.lib['GSM4889301']['condition'], 'Psoriasis (lesional)')
        self.assertIsNone(self.lib['GSM4889301']['stage'])
        self.assertEqual(self.lib['GSM5501696']['stage'], 'P0')
        self.assertIsNone(self.lib['GSM5501696']['treatment'])
        self.assertEqual(self.lib['GSM5501699']['treatment'], 'TSA')
        self.assertIsNone(self.lib['GSM5501699']['disease'])
        self.assertEqual(self.lib['GSM2496165']['treatment'], 'EHF siRNA')
        self.assertIsNone(self.lib['GSM2496165']['genotype'])
        self.assertIsNone(self.lib['GSM2496165']['stage'])
        self.assertEqual(self.lib['GSM8405736']['stage'], 'P0')
        self.assertEqual(self.lib['GSM7079767']['stage'], 'P30')
        for library in self.lib.values():
            self.assertNotRegex(library['treatment'] or '', r'(?i)^(?:IP$|H[234]A?K\d+|antibody)')
            self.assertNotRegex(library['genotype'] or '', r'^C57BL')

    def test_restricted_protocol_scope(self):
        group = [r for r in self.rows.values() if r['study'] == 'GSE279014']
        self.assertEqual(len(group), 4)
        for row in group:
            wt = row['genotype'] == 'Wild type'
            self.assertEqual(row['stage'], 'P56' if wt else None)
            self.assertEqual(row['site'], 'Back' if wt else None)
        self.assertEqual(self.lib['GSM6605784']['composition'], 'Three sequencing runs combined')

    def test_pools_and_literature(self):
        self.assertEqual(self.lib['GSM9104763']['composition'], '2 mice pooled')
        self.assertEqual(self.lib['GSM9104775']['composition'], '1 mouse')
        self.assertIn('Pooled', self.lib['GSM4261161']['composition'])
        self.assertIn('4624 and 4625', self.lib['GSM3912144']['composition'])
        self.assertEqual(self.lib['GSM2597292']['disease'], 'Healthy control')
        self.assertIsNone(self.lib['GSM4761824']['disease'])
        self.assertEqual(self.lib['GSM7078954']['tissue'], 'Dermis')
        self.assertEqual(self.lib['GSM7078957']['stage'], 'E18.5')
        self.assertNotEqual(self.lib['GSM7078954']['genotype'], self.lib['GSM7078957']['genotype'])
        sources = {r['gsm'] for r in self.audit if r['source'] == 'Literature'}
        self.assertEqual(len(sources), 13)


if __name__ == '__main__':
    unittest.main()
