"""Exercise TOBIAS on synthetic reads only. No candidate manifests or study data."""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import random
import subprocess
import tempfile

from . import footprinting_offline as workflow

CHROM = 'synthetic'
LENGTH = 200000
PEAKS = [(6000, 6600), (6850, 7400), (7724, 8200), (42000, 43200), (80000, 80500)]
KEPT = PEAKS[:-1]


def inputs(root, pysam):
    rng = random.Random(147)
    sequence = ''.join(rng.choices('ACGT', k=LENGTH))
    fasta = root/'reference.fa'
    fasta.write_text(f'>{CHROM}\n{sequence}\n')
    pysam.faidx(str(fasta))
    header = {'HD': {'VN': '1.6', 'SO': 'coordinate'}, 'SQ': [
        {'SN': CHROM, 'LN': LENGTH, 'M5': hashlib.md5(sequence.encode()).hexdigest()}]}
    # The first two fragments share one cut. Include a cut in the 250-base gap.
    fragments = [(6100, 6270), (6100, 6210), (6720, 6880)]
    used = set(fragments)
    while len(fragments) < 50000:
        start = rng.randrange(200, LENGTH-500)
        if len(fragments) < 6000:
            lo, hi = rng.choice(KEPT)
            start = rng.randrange(lo, hi-80)
        pair = start, start+rng.randrange(85, 225)
        if pair not in used:
            fragments.append(pair)
            used.add(pair)
    records, anchors, cuts = [], [], Counter()
    for i, (lo, hi) in enumerate(fragments):
        name = f'fixture_{i}'
        for mate, start, other, flag, span, cut in [
                (1, lo, hi-40, 99, hi-lo, lo+4), (2, hi-40, lo, 147, lo-hi, hi-5)]:
            record = pysam.AlignedSegment()
            record.query_name = name
            record.query_sequence = sequence[start:start+40]
            record.flag, record.reference_id, record.reference_start = flag, 0, start
            record.mapping_quality, record.cigar = 60, ((0, 40),)
            record.next_reference_id, record.next_reference_start = 0, other
            record.template_length = span
            records.append(record)
            cuts[cut] += 1
            if i < 2:
                anchors.append(dict(query_name=name, mate=mate, chrom=CHROM, start0=start, end0=start+40,
                                    reverse=mate == 2, cutsite0=cut))
    bam = root/'reads.bam'
    with pysam.AlignmentFile(str(bam), 'wb', header=header) as out:
        for record in sorted(records, key=lambda r: r.reference_start):
            out.write(record)
    pysam.index(str(bam))
    peaks, blacklist = root/'peaks.bed', root/'exclude.bed'
    peaks.write_text(''.join(f'{CHROM}\t{a}\t{b}\n' for a, b in PEAKS))
    blacklist.write_text(f'{CHROM}\t80050\t80250\n')
    receipt = root/'anchors.json'
    receipt.write_text(json.dumps(dict(
        schema=1, library='synthetic', alignment_convention=workflow.ALIGNMENT_CONVENTION,
        bam_sha256=workflow.sha256(bam), alignment_reference_sha256=workflow.sha256(fasta),
        reference_source='Synthetic fixture', alignment_evidence='Generated fragment ends', anchors=anchors)))
    files = dict(bam=bam, bai=root/'reads.bam.bai', fasta=fasta, fai=root/'reference.fa.fai',
                 peaks=peaks, blacklist=blacklist, coordinate_receipt=receipt)
    pins = {key: workflow.PinnedFile(path, workflow.sha256(path)) for key, path in files.items()}
    return pins, cuts


def verify_native(root, exe):
    import numpy as np
    import pyBigWig
    import pysam

    version = subprocess.check_output([str(exe), '--version'], text=True).strip()
    workflow.require(version == workflow.TOBIAS_VERSION, 'TOBIAS version mismatch')
    files, cuts = inputs(root, pysam)
    data = dict(library='synthetic', gates=dict(minimum_mapq=30, nuclear_pairs=50000, peak_cuts=1000,
                                              background_forward_cuts=1000, background_reverse_cuts=1000))
    lengths, regions, qc, anchors = workflow.preflight(data, files, root, pysam, 2)
    workflow.require(qc['nuclear_pairs'] == 50000 and qc['excluded_merged_peaks'] == 1 and
                     list(regions.records()) == [(CHROM, a, b) for a, b in KEPT], 'Unexpected retained inputs')
    bed = root/'scoring.bed'
    bed.write_text(''.join(f'{CHROM}\t{a}\t{b}\n' for a, b in KEPT))
    for command in workflow.commands(exe, files, bed, root, 2):
        print('Running', command[1], flush=True)
        subprocess.run(command, check=True, timeout=300)
    totals = workflow.result_summary(root, lengths, regions, anchors, pyBigWig)
    observed = root/'atacorrect/library_uncorrected.bw'
    with pyBigWig.open(str(observed)) as track:
        counts = np.nan_to_num(track.values(CHROM, 0, LENGTH, numpy=True))
        expected = np.zeros(LENGTH)
        # First two context windows overlap. The next two touch and stay separate.
        for a, b in [(5900, 7500), (7624, 8300), (41900, 43300)]:
            expected[a:b] = [cuts[pos] for pos in range(a, b)]
        np.testing.assert_array_equal(counts, expected)
    # Compare the actual command-line track with the website calculator.
    panel = Path(__file__).resolve().parent.parent/'shared_web/assets/atac-samples.js'
    js = panel.read_text()
    program = js[js.index('function footprintExample('):js.index('function footprintCalculator(')] + """
const values=parseFootprint(require('fs').readFileSync(0,'utf8')).values;
scoreFootprint(values,new AbortController().signal,async()=>{}).then(scores=>
    process.stdout.write(JSON.stringify(Array.from(scores))));
"""
    scored = 0
    with pyBigWig.open(str(root/'atacorrect/library_corrected.bw')) as signal, \
            pyBigWig.open(str(root/'footprints.bw')) as scores:
        for a, b in KEPT:
            values = np.nan_to_num(signal.values(CHROM, a-30, b+30, numpy=True))
            text = 'assembly\tchrom\tposition0\tcorrected\n' + ''.join(
                f'Synthetic\t{CHROM}\t{i}\t{float(x)}\n' for i, x in enumerate(values, a-30))
            actual = json.loads(subprocess.check_output(['node', '-e', program], text=True, input=text))
            expected_scores = np.nan_to_num(scores.values(CHROM, a, b, numpy=True))
            np.testing.assert_array_equal(actual, expected_scores)
            scored += len(actual)
    for pin in files.values():
        pin.check()
    print(json.dumps(dict(fixture='synthetic', tobias=version, nonzero=totals, qc=qc,
                          positions_checked=LENGTH, scores_checked=scored, reads=int(counts.sum()), release_eligible=False)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('executable', type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='synthetic-footprint-') as work:
        verify_native(Path(work), args.executable.resolve(strict=True))


if __name__ == '__main__':
    main()
