"""Offline checks for the corrected read-end and conversion audit."""

import gzip
import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import build_corrected_qc as audit
from probe_gse231658 import paired_prefix, read_report
from probe_gsm1051162 import prefix


def rows(counts):
    return [dict(cycle=i, m=m, u=u) for i, (m, u) in enumerate(counts, 1)]


def receipt(counts):
    v = audit.ends(counts, (31, 50))
    return dict(
        first_cycle=v['start'],
        last_cycle=v['end'],
        n_first=v['firstCalls'],
        n_last=v['lastCalls'],
        n_center=v['centerCalls'],
        first5_delta_pp=v['firstPP'],
        last5_delta_pp=v['lastPP'],
        center_pct=v['centerPct'],
        passes_5pp=int(audit.peak(v) < 5),
    )


class Endpoints(unittest.TestCase):
    def test_weighted_windows(self):
        counts = [[10, 90]] * 50
        counts[0] = [100, 0]
        counts[1:5] = [[0, 1]] * 4
        delta = audit.ends(counts, (31, 50))
        self.assertAlmostEqual(delta['firstPP'], 100 * 100 / 104 - 10)
        self.assertAlmostEqual(delta['lastPP'], 0)
        self.assertEqual(delta['firstCalls'], 104)
        self.assertRaises(ValueError, audit.ends, [[0, 0]] * 50, (31, 50))
        self.assertRaises(ValueError, audit.ends, counts[:30], (31, 50))

    def test_exact_cutoff_fails(self):
        counts = [[55, 45]] * 5 + [[50, 50]] * 45
        data = receipt(counts)
        self.assertEqual(data['passes_5pp'], 0)
        audit.check_endpoints(counts, data)
        with self.assertRaisesRegex(ValueError, 'decision mismatch'):
            audit.check_endpoints(counts, dict(data, passes_5pp=1))
        with self.assertRaisesRegex(ValueError, 'count mismatch'):
            audit.check_endpoints(counts, dict(data, n_first=501))

    def test_omissions_and_malformed_cycles(self):
        data = rows([[1, 2]] * 5)
        self.assertEqual(audit.series(data[2:-1], 5), [[0, 0], [0, 0], [1, 2], [1, 2], [0, 0]])
        for bad in (data + data, data[:1] + data[2:], rows([[-1, 3]]), [], [dict(cycle=0, m=1, u=1)]):
            with self.subTest(bad=bad):
                self.assertRaises(ValueError, audit.series, bad, 5)

    def test_mask_replay(self):
        for group, mask in audit.MASKS.items():
            with self.subTest(group=group):
                mate = 'R1' if group == 'SE' else 'R2'
                start, tail = (0, 0) if mate == 'R1' else mask[1:]
                base = [[50, 50]] * 80
                if mate == 'R2':
                    base[:5] = [[20, 80]] * 5
                kept = [[0, 0]] * start + base[start : 80 - tail] + [[0, 0]] * tail
                baseline, masked = ('GSM', 'baseline', mate[1]), ('GSM', 'masked', mate[1])
                tables = {baseline: rows(base), masked: rows(kept)[start : 80 - tail]}
                stats = {baseline: receipt(base), masked: receipt(kept)}
                metrics = {
                    f'wgbs_{mate.lower()}_first5_signed_pp': -30 if mate == 'R2' else 0,
                    f'wgbs_{mate.lower()}_last5_signed_pp': 0,
                }
                cycles, result = audit.corrected(tables, stats, 'GSM', mate, base, mask, metrics)
                self.assertEqual(cycles, kept)
                self.assertEqual(result['fixed15to29PeakPP'], 0)
                self.assertEqual(result['retained15to29PeakPP'], 0)
                tables[masked][0]['m'] += 1
                self.assertRaises(
                    ValueError, audit.corrected, tables, stats, 'GSM', mate, base, mask, metrics
                )

    def test_original_public_record(self):
        original = json.loads(audit.ARCHIVED_QC.read_bytes())
        self.assertEqual(audit.digest(audit.ARCHIVED_QC), audit.ORIGINAL_SHA)
        gates = []
        profiles = []
        for gsm, s in original['samples'].items():
            self.assertEqual(set(s['uses'].values()), {'HOLD'})
            self.assertEqual(len(s['uses']), 6)
            for mate, cycles in s['countsByCycle'].items():
                profiles.append(mate)
                delta = audit.ends(cycles, (15, 29))
                self.assertAlmostEqual(s['signedDeltaPP'][mate]['first5'], delta['firstPP'])
                self.assertAlmostEqual(s['signedDeltaPP'][mate]['last5'], delta['lastPP'])
                if audit.peak(delta) >= 5:
                    self.assertEqual(mate, 'R2')
                    self.assertEqual(s['technicalFlags'], ['UNRESOLVED_R2_MBIAS'])
                    gates.append(gsm)
        self.assertEqual((len(original['samples']), len(profiles), len(gates)), (26, 51, 25))
        self.assertEqual(set(original['samples']) - set(gates), {'GSM1051162'})


class Conversion(unittest.TestCase):
    def test_prefix_denominators(self):
        data = dict(
            gsm='GSM',
            input_prefix_pairs=250000,
            pairs_initially_aligned_to_control=10,
            pairs_removed_due_to_host_alignment=3,
            control_specific_pairs=7,
            control_specific_pairs_after_dedup=5,
            cytosine_calls=100,
            observed_conversion_pct=98,
            status='control_measured_in_prefix',
            counts_by_context={
                'CpG': dict(unmethylated=1, methylated=2),
                'CHG': dict(unmethylated=3, methylated=0),
                'CHH': dict(unmethylated=94, methylated=0),
            },
        )
        result = audit.prefix_counts(data, 'pairs')
        self.assertEqual(
            result,
            dict(
                prefixPairs=250000,
                prefixMatches=10,
                prefixSpecific=7,
                prefixDedup=5,
                prefixCalls=100,
                prefixPct=98,
            ),
        )
        for bad in [
            dict(cytosine_calls=99),
            dict(observed_conversion_pct=99),
            dict(control_specific_pairs_after_dedup=9),
            dict(pairs_removed_due_to_host_alignment=2),
        ]:
            self.assertRaises(ValueError, audit.prefix_counts, dict(data, **bad), 'pairs')

    def test_negative_prefix_does_not_imply_zero_conversion(self):
        data = dict(
            gsm='GSM',
            input_prefix_reads=3750000,
            reads_initially_aligned_to_control=0,
            status='control_not_observed_in_prefix',
        )
        self.assertEqual(audit.prefix_counts(data, 'reads'), dict(prefixReads=3750000, prefixMatches=0))
        self.assertRaises(ValueError, audit.prefix_counts, dict(data, observed_conversion_pct=0), 'reads')

    def test_reject_unrelated_sources(self):
        with TemporaryDirectory() as tmp:
            cache = audit.Sources(Path(tmp))
            (cache.directory / 'GSM1.txt').write_text(
                '!Sample_geo_accession = GSM2\n!Sample_series_id = GSE1'
            )
            self.assertRaises(ValueError, cache.human, 'GSM1', dict(GSE='GSE1'))
            self.assertRaises(ValueError, cache.encode, '/files/../../wrong/')
            self.assertRaises(
                ValueError,
                cache.mouse,
                'GSM1',
                dict(
                    GSE='GSE42836', external_evidence_scope='study_mean', external_sample_control_pct='99.4'
                ),
            )

    def test_readback(self):
        with TemporaryDirectory() as tmp:
            text = Path(tmp) / 'report.txt'
            text.write_text(
                ''.join(
                    f"Total {x} in {context} context: {n}\n"
                    for context in ('CpG', 'CHG', 'CHH')
                    for x, n in [("methylated C's", 1), ('C to T conversions', 99)]
                )
            )
            _, calls, pct = read_report(text)
            self.assertEqual((calls, pct), (300, 99))
            text.write_text(text.read_text() + "Total methylated C's in CpG context: 2\n")
            self.assertRaises(ValueError, read_report, text)

    def test_fastq_receipts(self):
        with TemporaryDirectory() as tmp:
            reads = [Path(tmp) / f'{i}.fq.gz' for i in (1, 2)]
            outputs = [Path(tmp) / f'out{i}.fq.gz' for i in (1, 2)]
            for i, r in enumerate(reads, 1):
                r.write_bytes(gzip.compress(f'@record/{i}\nGCTA\n+\nIIII\n'.encode()))
            paired_prefix(reads, outputs, 1)
            for r, out in zip(reads, outputs):
                self.assertEqual(gzip.decompress(r.read_bytes()), gzip.decompress(out.read_bytes()))
            reads[1].write_bytes(gzip.compress(b'@different/2\nGCTA\n+\nIIII\n'))
            self.assertRaises(ValueError, paired_prefix, reads, outputs, 1)
            se = dict(path=reads[0], expected_bytes=reads[0].stat().st_size, run='SRR', expected_md5='test')
            target = io.BytesIO()
            prefix(se, target, 1)
            self.assertEqual(target.getvalue(), b'@SRR.1\nGCTA\n+\nIIII\n')
            self.assertRaises(ValueError, prefix, se, io.BytesIO(), 2)


if __name__ == '__main__':
    unittest.main()
