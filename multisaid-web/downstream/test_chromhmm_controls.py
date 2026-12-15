"""Check accession joins and paired control file validation on synthetic records."""
import gzip
import hashlib
import io
from pathlib import Path
import tempfile
import unittest

from .chromhmm_controls import canonical, check_mates, fastqs, one_field, verify_run

RUN = 'SRR34556507'
LEFT = b'@SRR34556507.1 a/1\nAC\n+\n!!\n@SRR34556507.2 b/1\nT\n+\n!\n'
RIGHT = LEFT.replace(b'/1\n', b'/2\n').replace(b'AC\n+\n!!', b'G\n+\n!')


class ControlChecks(unittest.TestCase):
    def test_canonical(self):
        rows = [dict(run_accession=run, bases=10) for run in ('b', 'a')]
        self.assertEqual(canonical(rows), canonical(rows[::-1]))
        self.assertNotEqual(canonical(rows), canonical(rows + rows[:1]))
        self.assertNotEqual(canonical(rows), canonical([dict(r, bases=11) for r in rows]))

    def test_identity(self):
        self.assertEqual(one_field(['sample ABC'], 'sample ', '[A-Z]+'), 'ABC')
        for lines in ([], ['sample ABC', 'sample ABC'], ['sample ABC?']):
            with self.assertRaises(ValueError):
                one_field(lines, 'sample ', '[A-Z]+')

    def test_urls(self):
        prefix = f'ftp.sra.ebi.ac.uk/vol1/fastq/SRR345/007/{RUN}/{RUN}'
        urls = prefix + '_1.fastq.gz;' + prefix + '_2.fastq.gz'
        r = dict(run_accession=RUN, fastq_ftp=urls, fastq_bytes='1;3', fastq_md5='a'*32+';'+'b'*32)
        self.assertEqual(fastqs(r)[1]['file'], RUN + '_2.fastq.gz')
        for key, bad in [('fastq_ftp', urls.replace('_2.', '_1.')), ('fastq_bytes', '0;20'),
                         ('fastq_ftp', urls.replace('ebi.ac.uk', 'example.org')), ('fastq_md5', 'a;b'),
                         ('fastq_bytes', '1'), ('run_accession', 'SRR12345678')]:
            with self.assertRaises(ValueError):
                fastqs(dict(r, **{key: bad}))

    def test_pairs(self):
        self.assertEqual(check_mates(io.BytesIO(LEFT), io.BytesIO(RIGHT), RUN), (2, 5))
        for a, b in [(RIGHT, LEFT), (LEFT, RIGHT[:-1]), (b'', b''), (LEFT, b''),
                     (LEFT, RIGHT.replace(b' b/', b' a/')), (LEFT, RIGHT.replace(b'.2 ', b'.1 ')),
                     (LEFT.replace(b'+', b'-'), RIGHT), (LEFT.replace(b'!!', b'!'), RIGHT)]:
            with self.assertRaises(ValueError):
                check_mates(io.BytesIO(a), io.BytesIO(b), RUN)

    def test_compressed(self):
        with tempfile.TemporaryDirectory() as d:
            folder = Path(d)
            mates = []
            for i, data in enumerate([LEFT, RIGHT], 1):
                p = folder / f'{RUN}_{i}.fastq.gz'
                payload = gzip.compress(data)
                p.write_bytes(payload)
                mates.append(dict(file=p.name, bytes=len(payload), md5=hashlib.md5(payload).hexdigest()))
            row = dict(run=RUN, records=2, bases=5, mates=mates)
            self.assertEqual(verify_run(folder, row), dict(run=RUN, verified_pairs=2, bases=5))
            for key in ('bases', 'records'):
                with self.assertRaisesRegex(ValueError, 'total'):
                    verify_run(folder, dict(row, **{key: 6}))
            p.write_bytes(payload[::-1])
            with self.assertRaisesRegex(ValueError, 'MD5'):
                verify_run(folder, row)
            p.write_bytes(payload[:-1])
            with self.assertRaisesRegex(ValueError, 'size'):
                verify_run(folder, row)
