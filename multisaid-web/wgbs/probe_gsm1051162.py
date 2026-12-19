#!/usr/bin/env python3
"""Check one GSM1051162 prefix per run with joint single-end deduplication.

The read-only raw archive contains 15 runs for one library. Pool equal
prefixes before control alignment so that deduplication spans all runs.
"""
import argparse
from collections import Counter
import csv
import gzip
from hashlib import sha256 as digest
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from probe_gse231658 import execute, read_report, sha256, SCRIPT as HELPERS


SCRIPT = Path(__file__).resolve()
GSM = 'GSM1051162'
READS = 250000
MANIFEST = 'd0015d28b70c25c3b9b038692977a999da10c978c296239b31f138a4daf89dd4'
CONTROL = '78a78913d3585570fa28b7cec05e4fcf067c1aaa3740d37a377f2babda70618c'


def inventory(manifest):
    with manifest.open() as f:
        rows = [r for r in csv.DictReader(f, delimiter='\t') if r['gsm']==GSM]
    rows.sort(key=lambda r:r['run'])
    if [r['run'] for r in rows] != ['SRR'+str(i) for i in range(630336,630351)]:
        raise ValueError('Expected all 15 GSM1051162 runs')
    for r in rows:
        if (r['gse'], r['srx'], r['species'], r['filename']) != (
                'GSE42836', 'SRX209460', 'Mus musculus', r['run']+'.fastq.gz'):
            raise ValueError('Unexpected single-end record')
    return rows


def prefix(row, target, n):
    path = Path(row['path'])
    if path.stat().st_size != int(row['expected_bytes']):
        raise ValueError('Archived FASTQ size differs from manifest')
    h = digest()
    with gzip.open(path, 'rb') as source:
        for i in range(n):
            header, seq, plus, quality = (source.readline() for _ in range(4))
            if (not header.startswith(b'@') or not plus.startswith(b'+')
                    or len(seq.rstrip())!=len(quality.rstrip()) or not seq.strip()):
                raise ValueError('Incomplete FASTQ record')
            h.update(header+seq+plus+quality)
            # Preserve provenance and guarantee unique read IDs across runs.
            target.writelines((f"@{row['run']}.{i+1}\n".encode(),seq,b'+\n',quality))
    return dict(run=row['run'],recorded_md5=row['expected_md5'],input_prefix_sha256=h.hexdigest(),
                reads=n)


def read_counts(samtools, bam, names=None):
    counts = Counter()
    with subprocess.Popen([samtools,'view',bam], stdout=subprocess.PIPE, text=True) as process:
        for line in process.stdout:
            name = line.split('\t',1)[0]
            counts[name.split('.',1)[0]] += 1
            if names is not None:
                names.write(name+'\n')
        if process.wait():
            raise subprocess.CalledProcessError(process.returncode, process.args)
    return counts


def probe(root, stage, work):
    wgbs = root/'lzm/WGBS'
    manifest = wgbs/'qc_raw_20261111/raw_fastq_manifest.tsv'
    reference = wgbs/'conversion_control_probe_20261124_v1/reference'
    host = wgbs/'processing_20261115/reference/mm10'
    if sha256(manifest)!=MANIFEST or sha256(reference/'NC_001416.1.fa')!=CONTROL:
        raise ValueError('Changed manifest or control reference')
    tools = root/'ChIP_CUT/preprocessing/software/envs/chip_cut_preprocess_v1/bin'
    samtools = tools/'samtools'
    suite = root/'software/bismark-0.25.1'
    extractor = suite/'bismark_methylation_extractor'
    bismark = suite/'bismark'
    dedup = suite/'deduplicate_bismark'
    env = dict(os.environ,PYTHONPATH=str(root/'software/cutadapt-5.2-gpfs'),LC_ALL='C')
    raw, trimmed = work/'prefix.fq.gz', work/'trim.fq.gz'
    rows = inventory(manifest)
    with gzip.open(raw,'wb',compresslevel=1) as target:
        runs = [prefix(r,target,READS) for r in rows]
    report = dict(gsm=GSM,runs=runs,input_prefix_reads=READS*len(rows),
                  probe_sha256=sha256(SCRIPT),helper_sha256=sha256(HELPERS),
                  raw_manifest_sha256=MANIFEST,control_reference_sha256=CONTROL,
                  control_reference='NC_001416.1',host_reference='mm10',mask={'r1_5prime':0},
                  bismark_version='0.25.1',cutadapt_version='5.2',
                  executables_sha256={p.name:sha256(p) for p in (bismark,extractor,dedup,samtools,tools/'bowtie2')})
    execute([tools/'python3','-m','cutadapt','-j','2','-q','20,20','--max-n','0.1','-m','20',
             '-a','AGATCGGAAGAGCACACGTCTGAACTCCAGTCA','-o',trimmed,raw],stage/'trim.log',env=env)

    def align(ref, reads, name):
        out = work/name
        out.mkdir()
        execute([bismark,'--bowtie2','--path_to_bowtie2',tools,'--samtools_path',tools,
                 '--bam','--temp_dir',work,'--output_dir',out,ref,reads],stage/(name+'.log'))
        bam, = out.glob('*.bam')
        subprocess.run([samtools,'quickcheck','-v',bam], check=True)
        return bam

    matched = align(reference,trimmed,'control')
    initial = read_counts(samtools,matched)
    if set(initial)-{r['run'] for r in runs}:
        raise ValueError('Unknown run in alignment')
    for r in runs:
        r['matched'] = initial[r['run']]
    report['reads_initially_aligned_to_control'] = sum(initial.values())
    if not initial:
        return dict(report,status='control_not_observed_in_prefix')
    candidates = work/'candidate.fq'
    with candidates.open('wb') as f, (stage/'readback.log').open('w') as log:
        subprocess.run([samtools,'fastq','-n',matched],stdout=f,stderr=log,check=True)
    mapped = align(host,candidates,'host')
    rejected = work/'host_names.txt'
    with rejected.open('w') as f:
        removed = read_counts(samtools,mapped,f)
    kept = work/'control_only.bam'
    if removed:
        execute([samtools,'view','-N',rejected,'-U',kept,'-b','-o','/dev/null',matched],stage/'exclude.log')
    else:
        os.link(matched,kept)
    specific = read_counts(samtools,kept)
    if removed+specific!=initial:
        raise ValueError('Control and host counts disagree')
    report.update(reads_removed_due_to_host_alignment=sum(removed.values()),
                  control_specific_reads=sum(specific.values()))
    for r in runs:
        r['specific'] = specific[r['run']]
    if not specific:
        return dict(report,status='no_control_specific_reads_in_prefix')
    execute([dedup,'--bam','--samtools_path',tools,'--output_dir',work,'--outfile','control_specific',
             kept],stage/'dedup.log')
    unique, = work.glob('*.deduplicated.bam')
    counts = read_counts(samtools,unique)
    if counts-specific or not counts:
        raise ValueError('Deduplication counts disagree')
    for r in runs:
        r['dedup'] = counts[r['run']]
    execute([extractor,'--single-end','--mbias_only','--samtools_path',tools,'--output_dir',stage,
             unique],stage/'extract.log')
    splitting, = stage.glob('*splitting_report.txt')
    context, calls, rate = read_report(splitting)
    return dict(report,status='control_measured_in_prefix',control_specific_reads_after_dedup=sum(counts.values()),
                counts_by_context=context,cytosine_calls=calls,observed_conversion_pct=rate)


if __name__=='__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('out',type=Path)
    p.add_argument('--root',type=Path,default=Path.home()/'multiSAID')
    args = p.parse_args()
    root = args.root.resolve()
    os.umask(0o077)
    stage = args.out.resolve()/GSM
    stage.mkdir(parents=True,exist_ok=False)
    os.chdir(stage)
    with TemporaryDirectory(prefix='se-',dir=str(stage)) as tmp:
        result = probe(root,stage,Path(tmp))
    summary = stage/'summary.tmp'
    summary.write_text(json.dumps(result,indent=2,allow_nan=False)+'\n')
    summary.rename(stage/'summary.json')
    print(GSM,result['status'],result['reads_initially_aligned_to_control'])
