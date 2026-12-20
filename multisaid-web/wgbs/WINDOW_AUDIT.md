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

## Human inputs and shared CpGs

The European Nucleotide Archive reports for [SRR8659888](https://www.ebi.ac.uk/ena/browser/view/SRR8659888), [SRR8659892](https://www.ebi.ac.uk/ena/browser/view/SRR8659892) and [SRR8659927](https://www.ebi.ac.uk/ena/browser/view/SRR8659927) match all six mate filenames, compressed sizes and MD5 values in the processing manifest. They cover 2,614,634,619 read pairs of 2 × 151 bases and 371,323,552,309 compressed bytes. Reading all six stored FASTQs reproduced the ENA sizes and MD5 values. Their modification times precede the respective trimming completion times. All six unmasked and corrected CpG files and their six indexes matched the recorded SHA-256 values. The ENCODE records agree on run accessions and read counts. Their compressed FASTQ checksums differ from ENA's. Assessing sequence and quality equivalence across repositories would require comparing mate-specific content.

We independently checked 15 archived processing receipts across trimming, alignment, deduplication, extraction and QC. They document Cutadapt 5.2 and paired hg38 alignment with Bismark 0.25.1 and Bowtie2 2.5.5. The deduplicated BAM sizes match the corrected count manifest. All three original QC receipt hashes match the archived native evidence. The trimming receipts identify runs and outputs but contain no raw input checksums. The manifest comparison and processing history therefore establish separate parts of the evidence chain.

The [ENCODE comparison](paper_checks/README.md) covers ten consecutive 10 kb windows per library on the first chromosome in each source file, GRCh38 [1,000,000, 1,100,000). The archived comparison applied depth ≥5 per strand. For the corrected comparison we combined both strands at the positive-strand C, retained dyads with at least five reads in each source and compared only the shared sites. Each source keeps its own depth weights. The table gives absolute differences in percentage points across the ten windows per library.

| Library and source | Chromosome | Shared CpGs | Median | Maximum |
| --- | --- | ---: | ---: | ---: |
| GSM3633635 · [ENCFF219GCQ](https://www.encodeproject.org/files/ENCFF219GCQ/) | chr12 | 1,066 | 0.90 | 1.32 |
| GSM3633681 · [ENCFF649IEY](https://www.encodeproject.org/files/ENCFF649IEY/) | chr1 | 1,812 | 1.65 | 2.96 |
| GSM3633992 · [ENCFF121VIX](https://www.encodeproject.org/files/ENCFF121VIX/) | chrX | 2,265 | 0.79 | 1.75 |

For GSM3633681, the original 10.30-point gap at chr1 [1,070,000, 1,080,000) was 2.50 points on 90 shared dyads. The internal estimate rose from 61.32% to 61.83% after masking and reapplying the coverage filter, a shift of 0.52 points before rounding. The largest shared-site gap was 2.96 points in the preceding window. The 5,143 shared dyads in these selected windows cannot establish genome-wide agreement. Three libraries from two donors provide no independent disease contrast. All 18 human scientific-use decisions remain **HOLD**.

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

The GEO sample, ENCODE experiment, library, replicate, paired input files, alignment and gemBS report agree for three human libraries. Each reported rate belongs to the indicated library. The control read counts describe sampling depth. The rates come directly from the external gemBS reports. Separate ENCODE Bismark reports for [GSM3633635](https://www.encodeproject.org/bismark-quality-metrics/de267998-f9b2-4daf-a9f1-b0406b162161/) and [GSM3633992](https://www.encodeproject.org/bismark-quality-metrics/b10cbba5-77ac-411d-8127-41ed1a12d043/) give 0.4% methylation on lambda in each context, corresponding to about 99.6% conversion.

| Sample | Library | Control reads | Conversion |
| --- | --- | ---: | ---: |
| [GSM3633635](https://www.encodeproject.org/gembs-alignment-quality-metrics/45b9e0f9-4e9b-440a-a94a-360b517cbe7f/) | ENCLB672LGT | 6,620,502 | 99.384249% |
| [GSM3633681](https://www.encodeproject.org/gembs-alignment-quality-metrics/d8eca0a1-0a44-4074-8c4a-1b4cb751a613/) | ENCLB852KRZ | 8,466,686 | 99.279999% |
| [GSM3633992](https://www.encodeproject.org/gembs-alignment-quality-metrics/b2b9a39f-ea5e-4125-a614-ea78b469bd33/) | ENCLB460MSR | 21,684,596 | 99.340456% |

The mouse papers give study means of [99.5% for GSE231658](https://pmc.ncbi.nlm.nih.gov/articles/PMC13144388/) and [99.4% for GSE42836](https://pmc.ncbi.nlm.nih.gov/articles/PMC4095776/). The archived CHH estimate is a separate proxy.

We tested the first 250,000 archived pairs in each GSE231658 library. The ten tail libraries yielded 1,062 unique control hits in the alignment logs. Five pairs were discarded during sequence extraction, one each in GSM8800284, GSM8800285 and GSM8800287 and two in GSM8800292. None of the remaining 1,057 pairs mapped to the host. The 20 control splitting reports reproduced 53,362 calls before duplicate removal and 38,694 after. Deduplication left 783 pairs. The masked measurements ranged from 99.544% to 99.790% across 3,048–5,087 cytosine calls per library. Each prefix estimate pools CpG, CHG and CHH calls on the control. A prefix samples the start of a run and cannot establish whole-library conversion.

**Why the 12 dorsal libraries still lack controls.** Their prefixes had no matching pairs. The [SRA submission records](https://www.ncbi.nlm.nih.gov/sra/?term=PRJNA967261) and [ENA project](https://www.ebi.ac.uk/ena/browser/view/PRJNA967261) reconcile to all 44 archived FASTQ checksums. The ten tail submissions were paired FASTQs. The 12 dorsal submissions (SRR24442243–SRR24442254) were mm10 BAMs. Across 1,485,389,832 spots, SRA records 2,970,779,664 primary alignments covering all submitted bases. Its alignment references contain only mouse chromosomes 1–19, X, Y and M. Sampling additional positions in those files would still select only mouse-aligned reads. The authors report adding 1% unmethylated lambda DNA. [Dataset EV1](https://pmc-oa-opendata.s3.amazonaws.com/PMC13144388.1/44320_2026_195_MOESM3_ESM.xlsx) records CpG coverage and depth. Independent conversion estimates require the original pre-alignment reads or per-library control reports.

For **GSM1051162**, the 15 single-end runs contributed 250,000 reads each. All runs contained control matches. Of 53,419 unique hits, 17 were discarded during control sequence extraction. The host check on 53,402 retained matches excluded 40 unique host hits. The remaining 53,362 reads include 123 nonunique host hits. In a separate sensitivity check, removing those 123 hits before deduplication dropped 83 previously retained reads and selected 15 other representatives. The stricter sample retained 38,372 reads and 729,778 conversions in 733,599 calls (99.479143%). The original joint deduplication across runs left 38,440 reads. The 730,108 converted cytosines among 733,936 calls yield **99.478429%** in this pooled sample. The stricter result differs by just 0.000715 percentage points. Both measurements cover sampled prefixes. The published 99.4% remains a study mean.

## Replication and corrected group summaries

The 26 libraries represent 22 tail or dorsal mice in GSE231658, one additional mouse sequenced in 15 runs in [GSM1051162](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM1051162), and two human donors across three ENCODE libraries. [GSM3633681](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM3633681) and [GSM3633992](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM3633992) share a donor. The two dorsal contrasts reuse four aged controls.

The [published-data comparison](paper_checks/README.md) preserves the original inventory. In the table below, the two dyad columns combine strands and require five reads per CpG in the corresponding extraction. For each mouse, divide total methylated calls by total calls across covered reference CpGs. Average the resulting percentages equally across mice. Masking can change the included CpGs.

| Tissue and group | Mice | Inventory | Unmasked dyads | Corrected dyads |
| --- | ---: | ---: | ---: | ---: |
| Dorsal, young | 3 | 71.12% | 71.55% | 72.24% |
| Dorsal, aged | 4 | 69.50% | 69.75% | 70.36% |
| Dorsal, aged OSKM | 5 | 70.47% | 70.89% | 71.71% |
| Tail, young | 5 | 72.96% | 73.28% | 74.51% |
| Tail, aged | 5 | 69.89% | 70.27% | 71.41% |

All three comparisons preserve direction. These are descriptive summaries. [Camacho et al.](https://doi.org/10.1038/s44320-026-00195-9) use informME windows. The original differential analysis found no significant dorsal age windows among 1,841,130 tested. A change in the global average alone cannot establish an effect at a particular locus.

## Full-input control review

The QC panel and library register separate sampled estimates from full-input checks. The follow-up compared the complete input counts, trimming and alignment reports, control extraction discards, duplicate removal and call totals. All five reports are **partial** because control extraction discarded some alignments. Host extraction discarded none. Scientific use remains on hold for every library.

| Library | Input | Control discards | Control-specific before duplicate removal | Retained | Observed conversion after duplicate removal |
| --- | ---: | ---: | ---: | ---: | ---: |
| [GSM1051162](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM1051162) | 511,802,540 reads across 15 runs | 2,370 | 7,160,298 | 96,776 | 99.337% |
| [GSM8800284](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM8800284) | 440,201,694 pairs | 473 | 176,914 | 118,683 | 99.749% |
| [GSM8800285](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM8800285) | 331,190,657 pairs | 399 | 154,533 | 111,052 | 99.743% |
| [GSM8800286](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM8800286) | 388,933,009 pairs | 433 | 179,935 | 126,976 | 99.742% |
| [GSM8800287](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM8800287) | 421,595,657 pairs | 606 | 204,951 | 155,988 | 99.820% |

The first of the 15 single-end runs contributed 3.91% of the input and 85.54% of the retained control reads. Review sensitivity to duplicate selection and the extraction losses before interpreting any estimate. Six paired libraries, GSM8800288 through GSM8800293, still need full-input reports.

The GSM8800284 report covers all 111 chunks. It recorded 9,316,517 control calls before duplicate removal and 6,034,969 afterward. The GSM8800287 report covers 106 chunks, with 10,020,713 control calls before duplicate removal and 7,452,707 afterward.

The boundary review across all five full-input reports reconciled 4,281 control extraction warnings in 490 of 508 alignment logs. These represent 2,370 single reads and 1,911 pairs. The reported coordinates were position 1 for 3,914 warnings, position 2 for 182, position 3 for three, and positions 48,352–48,474 for the remaining 182. The two additional reports contributed 1,079 warnings, including a new position at 48,355 in GSM8800287. The earlier synthetic boundary checks covered the first three reports. The warnings omit the strand, alignment operations and mate identity, so the coordinates alone cannot establish the cause or recover missing calls.

For GSM8800284 and GSM8800287, duplicate removal raised observed conversion by 0.002833 and 0.001435 percentage points respectively. These small shifts are sensitive to the unknown discarded calls. In GSM1051162 conversion declined in all 15 runs. The changing mix of retained calls partly offset that decline in the aggregate. No missing calls were imputed. All five reports remain partial and all scientific decisions remain on hold.

For all 12 dorsal libraries in [GSE231658](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE231658), the authors’ post-deduplication counts in Table EV1 match the archived paired spots and ENA counts by library, totaling 1,485,389,832 pairs. The earlier reported total of 2,822,240,624 pairs needs independent confirmation. The difference spans several processing stages. Counts alone cannot prove read identity or provide missing conversion controls.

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

## Cohort display and export checks

We independently recalculated the current corrected comparison tables from the 25 archived count tables and verified their indexes. The single specimen GSM1051162 has no cohort comparison. Each cohort uses the autosomal positions with 5–100 calls in every member. Site means weight each common position equally. Window statistics use the mean of those site fractions in each 10 kb window with at least 20 common positions.

| Cohort | Libraries | Common positions | Windows | Library pairs |
| --- | ---: | ---: | ---: | ---: |
| Human | 3 | 23,774,628 | 270,329 | 3 |
| Dorsal | 12 | 11,732,004 | 226,789 | 66 |
| Tail | 10 | 15,903,907 | 236,223 | 45 |

Direct Pearson correlations, root mean square differences, site means and a singular value decomposition of the centred windows reproduced all 309 displayed statistics. We aligned the sign of each component across the entire cohort. At ten significant digits, one dorsal RMS difference and four tail PC2 scores rounded differently. The largest absolute difference among those five was below 5.014 × 10⁻¹⁰. The TSVs preserve the archived numbers. Pair exports give each library its own study and identify the page separately. All scientific decisions remain on hold.

### Verify the control supplement

Use the archived review directory and a snapshot from the verified aggregate replay. From this directory, check the December 20 release against v27 without writing files.

```sh
python3 -B build_control_review.py "$REVIEW" --batch "$SNAPSHOT" \
  --sha256 9cd62a4ed90b23172a9350c3de06a8bc5a4b899a5a25f64dbdbc493b335b48ad --check
python3 -B -m unittest test_control_review
```

For a new batch, use its verified digest. The [builder](build_control_review.py) checks all eight library identities and counts, separates retired attempts and omits unfinished results. It rejects missing or changed published reports. Omit `--check` to add new reports, then repeat the read-only check to verify the script and its integrity tag. All scientific holds remain in effect.
