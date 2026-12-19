# WGBS window audit

The [browser inventory](../EPIGENOMICS.md) uses `internal_downstream_20261202_02`. To check every tested window, run the following against the private analysis archive with the 57 chromosome model files present.

```sh
Rscript --vanilla wgbs/verify_dmr.R "$WGBS_ARCHIVE"
```

The script recomputes both genome-wide BH corrections using the full denominators and checks direction, leave-one-animal-out stability, blacklist exclusions and exported coordinates. All 5,607,382 tested windows reconciled, including 192,995 calls. The models themselves were not refitted.

## Public data checks

All 26 corrected BED files and their indexes matched the frozen checksums. The public service matched 555 chromosome summaries and 2,504 sampled CpG records from 64 library intervals. Each library contributed one chr1 interval at 1,000,000–1,010,000 for humans or 3,200,000–3,210,000 for mice. Four additional intervals used every mouse in the respective contrast.

| Mouse interval, GRCm38, 0-based half-open | Common CpGs | Recomputed Δβ |
| --- | ---: | ---: |
| Dorsal Dox vs old, chr3 36534000–36535000 | 4 | +0.296521 |
| Dorsal Dox vs old, chr18 30267000–30268000 | 49 | −0.219536 |
| Tail old vs young, chr1 3001000–3002000 | 4 | −0.110050 |
| Tail old vs young, chr1 5108000–5109000 | 17 | +0.127363 |

Use sites with 5–100 reads in every participating mouse. Divide summed methylated reads by summed depth per mouse, then subtract the two group means. All four effects matched the public primary and strict calls. The dorsal age contrast returned `no_calls`. A call-free interval of the dorsal treatment contrast returned `empty_filter`.

## Corrected read ends

The original harmonized check flagged every paired library. For an unmasked extraction, the trigger was an absolute difference of at least 5 percentage points between either five-cycle R2 endpoint and cycles 15–29. Each percentage uses pooled CpG counts, 100 × Σm / Σ(m + u). GSM1051162 is single-end.

The replay reconciled 7,606 original and 7,487 corrected cycle rows, 102 endpoint summaries and 555 chromosome totals. Twenty libraries used deduplicated BAM tags, five reused full Bismark extractions and GSM1051162 was unchanged. Masks below give the bases removed from the R1 start, R2 start and R2 end. The final exclusion follows each read's own length.

| Material | Libraries | Mask | Maximum corrected endpoint deviation, pp |
| --- | ---: | --- | ---: |
| Dorsal skin, GSM7295273–GSM7295284 | 12 | 5 / 20 / 7 | 2.19 |
| Tail epidermis, GSM8800284–GSM8800293 | 10 | 5 / 20 / 0 | 2.62 |
| Human skin, ENCODE | 3 | 0 / 5 / 0 | 3.70 |
| Mouse skin, GSM1051162 | 1 | 0 / — / — | 3.24 |

All 51 read profiles passed for both endpoints. The corrected extraction uses original cycles 31–50 as its center because a 20-base mask overlaps the original reference. The worst absolute deviation was 3.704907 pp. Repeating the check with original cycles 15–29 yielded 4.414294 pp. Using retained cycles 15–29 yielded 3.839328 pp. These tests concern the ends of the reads only.

## Conversion evidence

The GEO sample, ENCODE experiment, library, replicate, paired input files, alignment and gemBS report agree for three human libraries. Each reported rate belongs to the indicated library.

| Sample | Library | Control reads | Conversion |
| --- | --- | ---: | ---: |
| [GSM3633635](https://www.encodeproject.org/gembs-alignment-quality-metrics/45b9e0f9-4e9b-440a-a94a-360b517cbe7f/) | ENCLB672LGT | 6,620,502 | 99.384249% |
| [GSM3633681](https://www.encodeproject.org/gembs-alignment-quality-metrics/d8eca0a1-0a44-4074-8c4a-1b4cb751a613/) | ENCLB852KRZ | 8,466,686 | 99.279999% |
| [GSM3633992](https://www.encodeproject.org/gembs-alignment-quality-metrics/b2b9a39f-ea5e-4125-a614-ea78b469bd33/) | ENCLB460MSR | 21,684,596 | 99.340456% |

The mouse papers give study means of [99.5% for GSE231658](https://pmc.ncbi.nlm.nih.gov/articles/PMC13144388/) and [99.4% for GSE42836](https://pmc.ncbi.nlm.nih.gov/articles/PMC4095776/). The archived CHH estimate is a separate proxy.

We tested the first 250,000 archived pairs in each GSE231658 library. In the ten tail libraries, all 1,057 matching pairs survived host exclusion. Deduplication left 783 pairs. The masked measurements ranged from 99.544% to 99.790% across 3,048–5,087 cytosine calls per library. Each prefix estimate pools CpG, CHG and CHH calls on the control. A prefix samples the start of a run and cannot establish whole-library conversion.

**Why the 12 dorsal libraries still lack controls.** Their prefixes had no matching pairs. The [SRA submission records](https://www.ncbi.nlm.nih.gov/sra/?term=PRJNA967261) and [ENA project](https://www.ebi.ac.uk/ena/browser/view/PRJNA967261) reconcile to all 44 archived FASTQ checksums. The ten tail submissions were paired FASTQs. The 12 dorsal submissions (SRR24442243–SRR24442254) were mm10 BAMs. Across 1,485,389,832 spots, SRA records 2,970,779,664 primary alignments covering all submitted bases. Its alignment references contain only mouse chromosomes 1–19, X, Y and M. Sampling additional positions in those files would still select only mouse-aligned reads. The authors report adding 1% unmethylated lambda DNA. [Dataset EV1](https://pmc-oa-opendata.s3.amazonaws.com/PMC13144388.1/44320_2026_195_MOESM3_ESM.xlsx) records CpG coverage and depth. Independent conversion estimates require the original pre-alignment reads or per-library control reports.

For **GSM1051162**, the 15 single-end runs contributed 250,000 reads each. All runs contained control matches. Of 53,402 matches, 40 also mapped to the host. Joint deduplication across runs left 38,440 reads. The 730,108 converted cytosines among 733,936 calls yield **99.478429%** in this pooled sample. The published 99.4% remains a study mean.

## Scientific status

The technical checks describe the corrected outputs. The archived decisions describe the original extractions. Their 25 R2 hard flags remain in the archive. Both harmonized reviews retain `mbias_resolved` and `conversion_verified` as pending. Policy 1.0.0 also requires protocol and reference verification, credible target signal, methylation measurement verification, coverage characterization and evidence for each intended use. **All six scientific uses remain on HOLD in every library.** A new assessment must reference the corrected files and document the reviewer, rationale, date and evidence checksums.

## Reproduce the audit

Run `python3 -B wgbs/test_corrected_qc.py` from the web project for offline tests. On the processing host, use the archived WGBS tool environment and a fresh private scratch location. Run one paired task per index from 1 to 22. Omitting the index lists the tasks. The single-end job processes all 15 runs together.

```sh
python3 -B wgbs/probe_gse231658.py "$SCRATCH/paired" --index "$INDEX"
python3 -B wgbs/probe_gsm1051162.py "$SCRATCH/single"
```

The builder accepts the harmonized decisions JSONL or its complete WGBS subset. It verifies the 26 rows in canonical sample order. Supply the archive receipts and the two private probe outputs. Add `--fetch` once to populate a fresh public metadata cache. Add `--check` to compare the output byte for byte without rewriting it.

```sh
wgbs_root="$HOME/multiSAID/lzm/WGBS"
python3 -B wgbs/build_corrected_qc.py \
  --archive "$wgbs_root/internal_downstream_20261202_02" \
  --conversion "$wgbs_root/internal_downstream_20261201_01/conversion/conversion_evidence.tsv" \
  --decisions "$WGBS_DECISIONS" --sources "$SCRATCH/public" \
  --probes "$SCRATCH/paired" --single "$SCRATCH/single/GSM1051162/summary.json" \
  --out "$SCRATCH/corrected_qc.json"
```

Use `--out shared_web/assets/wgbs-corrected-qc.js --check` to verify the published aggregate. For a reviewed update, omit `--check` and refresh the SHA-384 integrity attribute in the methylation page. Only aggregate counts and control information go on the website. Keep primary reads, probe logs and local receipts in the private analysis workspace.
