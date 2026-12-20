"""Check human and mouse release boundaries without archived reads or server access."""
import ast
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

if __package__:
    from .eligibility import SHORT, LIMIT, UPDATED_PASSES
else:
    from eligibility import SHORT, LIMIT, UPDATED_PASSES

HERE = Path(__file__).resolve().parent


class RecoveredAssets(unittest.TestCase):
    def test_display_eligibility(self):
        source = ast.parse((HERE / 'recovered_projection.py').read_text())
        pins, = [ast.literal_eval(n.value) for n in source.body
                 if isinstance(n, ast.Assign) and isinstance(n.targets[0], ast.Name) and n.targets[0].id == 'PINS']
        self.assertEqual(SHORT['GSM7244925'], (11475, 11480))
        self.assertEqual(set(LIMIT) - set(SHORT), {'GSM7108146', 'GSM7244926'})
        self.assertTrue(SHORT.keys().isdisjoint(pins))
        self.assertEqual(pins['GSM7244926'], ('GSE230842', UPDATED_PASSES['GSM7244926'][-1]))
        self.assertEqual(UPDATED_PASSES['GSM7244926'][:4], (20054, 17195, 332, 16863))
        self.assertEqual(pins['GSM7108146'], ('GSE227783', UPDATED_PASSES['GSM7108146'][-1]))

    def test_cross_species_lookup_stops_before_reading_blocks(self):
        with tempfile.TemporaryDirectory() as tmp:
            for library, wrong in [('GSM7244926', 'GRCm38'), ('GSM7108146', 'GRCh38')]:
                with self.subTest(library=library):
                    path = HERE.parent / 'assets/chip-evidence' / (wrong + '-genes.tsv.gz')
                    proc = subprocess.run([sys.executable, '-B', str(HERE / 'verify_recovered_assets.py'),
                                           '--genes', str(path), str(Path(tmp) / library)],
                                          capture_output=True, text=True)
                    self.assertNotEqual(proc.returncode, 0)
                    self.assertIn('Use the pinned gene reference', proc.stderr)


if __name__ == '__main__':
    unittest.main()
