# ATAC region browser

The [ATAC catalog](https://skin-multisaid.com/assays/accessibility/) combines 81 libraries in 19 studies and 479,399 retained nuclei. The original V8 manifest remains unchanged. Recompute eligibility with `python3 verify_roster.py "$ATAC_ROOT"` on the processing host. Use the directory containing the frozen V8 and V6 releases and the independent recovery.

| Collection | Libraries | Nuclei | Source of the selected peak |
| --- | ---: | ---: | --- |
| V8 with matching native peak axes | 62 | 391,304 | Native count query with source SHA-256, sample, build and interval checks. Up to 4,000 nuclei are plotted. |
| V8 with re-called peaks in GSE308361 | 4 | 3,641 | GEO fragment records overlapping re-called intervals. All retained nuclei are plotted. |
| Archive supplements | 7 | 41,055 | Strict singlet counts joined to public cell IDs and peak intervals. |
| Verified supplements | 8 | 43,399 | Strict singlet counts independently matched to submitted GEO matrices. |

## Eligibility audit

The 66 V8 matrices span 14 studies with 39 human and 27 mouse matrices. The earlier held list contributes 27 distinct records. The historical recovery admitted ten. All 17 remaining source matrices matched their frozen SHA-256 values. The original V6 file lists unknown builds for GSE226926 and GSE232908. GEO resolves both builds. Each matrix still requires fragment and singlet evidence.

The independent recovery in `ai_minutes_recovery_20261219_01` verified five more libraries, GSM5696149, GSM7108146, GSM7244926, GSM8539201 and GSM8539203. It also completed the fragment comparison for GSM7088429, which remains on HOLD. The current roster therefore has 15 supplements and 12 exclusions. The [barcode audit](HELD_EVIDENCE.md) details the nine measured shortfalls and three pooled matrices.

### Nine measured barcode shortfalls

The fragment QC receipts below compare barcodes across the submitted matrix before singlet selection. All nine have HOLD receipts. Even one missing barcode requires reconciliation and a new passing receipt.

| Study | Sample | Matched / expected | Missing |
| --- | --- | ---: | ---: |
| [GSE226926](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE226926) | GSM7088428 | 453,152 / 495,588 | 42,436 |
| GSE226926 | [GSM7088429](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM7088429) | 460,835 / 511,327 | 50,492 |
| [GSE230842](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE230842) | GSM7244925 | 11,475 / 11,480 | 5 |
| [GSE277165](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE277165) | GSM8515690 | 4,526 / 4,527 | 1 |
| GSE277165 | GSM8515694 | 10,338 / 10,339 | 1 |
| [GSE293399](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE293399) | GSM8881628 | 551,040 / 602,396 | 51,356 |
| GSE293399 | GSM8881629 | 596,961 / 633,136 | 36,175 |
| GSE293399 | GSM8881630 | 480,243 / 531,872 | 51,629 |
| GSE293399 | GSM8881631 | 381,083 / 437,441 | 56,358 |

The historical GSM7088429 check verified four human GRCh38 SRA inputs. Only SRR23747722 yielded fragments. Job 470110 tasks 6–8 exited with code 1 for SRR23747723–25. The independent recovery completed the comparison across the combined library. Its 50,492 unmatched rows include 18,259 with peak entries.

### Human skin in GSE230842

The original alignment jobs 470163 and 470146 reached their time limits. The follow-up covered all 26 segments across the two runs. Fragment QC matched all 20,054 submitted barcodes in the psoriasis library. For the normal skin library, SRR24332472 yielded fragment matches for 11,475 of 11,480 barcodes. No singlet map was released for this library. The [study](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE230842) contains one ATAC library per condition. Neither disease effects nor within-person changes can be established with these libraries.

| KRT14 map | Skin | Run | Submitted | Depth and TSS eligible | Doublets removed | Retained | Native peaks | Retained nonzero entries | Retained counts | Trustworthiness |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [GSM7244926](https://skin-multisaid.com/assays/accessibility/?dataset=human%3AGSE230842%3AGSM7244926&atacGene=KRT14#gene-regions) | Psoriasis | SRR24332471 | 20,054 | 17,195 | 332 | 16,863 | 103,354 | 17,864,141 | 37,408,154 | 0.6589 |

We checked the GRCh38 peaks and counts against the original GEO matrices in order. The UMAP shows retained nuclei from the psoriasis library. Trustworthiness measures local agreement with the LSI representation at 15 neighbors. Higher values indicate better agreement. Use these projections to inspect individual peaks. Positions alone cannot establish cell identity or regulatory effects.

### Input checks for the three time-limited runs

The [nine original files](matrix_inputs.json) matched the corresponding GEO downloads by SHA-256. In all three pre-QC objects every barcode and interval matched in order. All 92,664,574 nonzero entries matched by position and value after transposing the deposited peak-by-cell matrices. No input row was empty.

| GEO sample | Input barcodes | Peaks | Nonzero entries | Total counts |
| --- | ---: | ---: | ---: | ---: |
| [GSM7108146](https://ftp.ncbi.nlm.nih.gov/geo/samples/GSM7108nnn/GSM7108146/suppl/) | 9,248 | 172,155 | 51,403,677 | 125,402,462 |
| [GSM7244925](https://ftp.ncbi.nlm.nih.gov/geo/samples/GSM7244nnn/GSM7244925/suppl/) | 11,480 | 41,134 | 19,875,080 | 44,306,536 |
| [GSM7244926](https://ftp.ncbi.nlm.nih.gov/geo/samples/GSM7244nnn/GSM7244926/suppl/) | 20,054 | 103,354 | 21,385,817 | 44,808,386 |

The deposited GSM7244925 peak file uses the spelling `ATAC_NORMALl_peaks.bed.gz`. The barcode and matrix names use `ATAC_NORMAL_`. The verifier uses the exact file names in the source record.

Run `python3 -B verify_matrix_inputs.py "$ATAC_ROOT"` in the ATAC code directory with h5py, NumPy, SciPy and threadpoolctl. The [regression test](test_matrix_inputs.py) exercises the ordered axes, an empty row, a duplicate coordinate and permutations that preserve counts. The input check covers all three historical timeouts. GSM7108146 and GSM7244926 passed the separate fragment and singlet checks. GSM7244925 has five unmatched barcodes.

### Three pooled matrices

The [GSE232908 series](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE232908) and [published methods](https://pmc.ncbi.nlm.nih.gov/articles/PMC10794558/) identify mouse GRCm38 (mm10). [GSM7391740](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM7391740) lists both AN and TE. [GSM7391741](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM7391741) and [GSM7391742](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM7391742) both list UV from the same technical replicate group. All three matrices share the same 315,694 intervals of 500 bp each.

| Matrix | Distinct full IDs | Distinct suffixes after `#` |
| --- | ---: | ---: |
| AN | 5,474 | 3,753 |
| TE | 2,585 | 2,042 |
| UV | 6,615 | 6,553 |

Dropping the pool prefixes would collapse distinct matrix columns. Preserve the full IDs. A validated demultiplexing key or equivalent fragment-level evidence is needed to link reads to the qualified matrix IDs before depth, TSS and doublet checks. The archive has no strict receipt for these matrices.

### Reproduction

Run `python3 eligibility.py --root "$ATAC_ROOT" --pools "$GEO_ATAC_ROOT/GSE232908/_series"` from this directory on the processing host. It verifies the original roster, held source hashes, terminal job records, independent follow-up receipts, exact match counts and pooled matrix files. Add `--historical` to this command or the roster command to replay only the frozen recovery. Run `python3 verify_held_evidence.py --root "$ATAC_ROOT"` for the per-row comparisons. These checks report aggregates. Separately run `python3 eligibility.py --geo "$SOFT_DIR"` on the eight NCBI family files listed in `FAMILIES`. Keep the original filenames when downloading from [GEO](https://ftp.ncbi.nlm.nih.gov/geo/series/GSE232nnn/GSE232908/soft/).

## Seven additional mouse libraries

| Source | Submitted nuclei | Depth and TSS eligible | Doublets removed | Retained | Native peaks |
| --- | ---: | ---: | ---: | ---: | ---: |
| [GSM5397136](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM5397136) | 1,652 | 1,651 | 50 | 1,601 | 160,671 |
| [GSM5696149](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM5696149) | 8,618 | 8,611 | 1,171 | 7,440 | 92,285 |
| [GSM7108146](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM7108146) | 9,248 | 8,139 | 443 | 7,696 | 172,155 |
| [GSM8539201](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM8539201) | 9,858 | 2,697 | 95 | 2,602 | 48,410 |
| [GSM8539202](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM8539202) | 18,314 | 3,047 | 45 | 3,002 | 63,143 |
| [GSM8539203](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM8539203) | 20,007 | 1,548 | 14 | 1,534 | 65,962 |
| [GSM8539204](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM8539204) | 12,135 | 2,784 | 123 | 2,661 | 44,872 |

[GSE189210](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE189210) describes one pool of trunk skin from four newborn littermates, with separate RNA and ATAC assays. The original read reconstruction matched 8,617 of 8,618 barcodes. Using the deposited fragments alone reproduced all 8,618 individual barcode counts in the authors’ table, totaling 299,275,586 passing fragment records. The [barcode audit](HELD_EVIDENCE.md) describes a separate, unresolved difference in fragment overlap counts. The 46 exported blocks preserve 186,150,455 counts, and the peak sum of every retained nucleus agrees with the authors’ cutsite count. All 7,440 nuclei have a projection. The first [Krt14 interval](https://skin-multisaid.com/assays/accessibility/?dataset=GSM5696149&atacGene=Krt14#gene-regions) at chr11:100207374-100207925 has 291 positive nuclei. The manifest SHA-256 is `7c50ab55767c0abce1137c927aee0e9811ae140ea3e886050efee3d06f577ff3`.

Job 470071 for GSM7108146 reached its time limit. The recovery of SRR23924621 matched all 9,248 barcodes from 12-month control mouse skin in [GSE227783](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE227783). Job 474592 scored 8,139 nuclei that passed depth and TSS checks. SnapATAC2 Scrublet identified 443 with doublet probability above 0.5. The project retained 7,696 singlets.

Job 474634 verified the complete GEO matrix and every retained count. The 85 exported blocks preserve 44,456,733 nonzero entries totaling 107,543,968 counts. All retained nuclei appear in the [Krt14 map](https://skin-multisaid.com/assays/accessibility/?dataset=mouse%3AGSE227783%3AGSM7108146&atacGene=Krt14#gene-regions). The first Krt14 interval, chr11:100207181-100208064, has 1,250 positive nuclei. The manifest SHA-256 is `45548cf978df6910ccfbcba6b48b48240bfe251353feea50c6253a111fc2237e`.

The original GSM8539201 job 470224 exhausted temporary disk space. Its historical fragment file contains zero decompressed bytes. The independent recovery matched all 9,858 submitted barcodes. The exported 24 blocks contain 41,509,680 counts across 48,410 peaks. The [unwounded skin library](https://skin-multisaid.com/assays/accessibility/?dataset=GSM8539201&atacGene=Col1a2#gene-regions) has 120 positive nuclei at the first Col1a2 peak, chr6:4504945-4505852.

The original GSM8539203 job stopped at a storage limit. A new run matched all 20,007 barcodes. Of these, 1,548 passed the depth and TSS checks, and 14 had doublet scores above 0.5. All 1,534 retained nuclei appear in the [day 21 skin map](https://skin-multisaid.com/assays/accessibility/?dataset=GSM8539203&atacGene=Col1a2#gene-regions). The 33 blocks preserve 9,183,926 counts across 65,962 original peaks. The first Col1a2 interval at chr6:4504788-4505865 has 158 positive nuclei. The manifest SHA-256 is `5057ba1e760c46ea243e34e4246ba444a95071169fbb3e7ba92df02363eac521`.

Run `python3 recovered_projection.py "$ATAC_ROOT" "$OUT/assets/atac-recovered-v1/$GSM" "$GSM"` per accession in a new output directory. Dependencies include NumPy, SciPy, h5py, scikit-learn and umap-learn. The exporter checks all input barcodes, exact peaks, all retained counts, QC metrics and doublet calls. It computes an exploratory per-library UMAP from TF-IDF and LSI components 2–31 with 15 neighbors. Cell types remain unassigned. Queries cover the gene body plus 2 kb at either end. Human libraries use GRCh38 and these mouse libraries use GRCm38.

## Eleven existing libraries

Use the [public ATAC release](https://skin-multisaid.com/data/20261204-atac-downstream-v1/release-manifest.json) and supplement tables pinned in `axis_hashes.json`. The public tables define the UMAP, cell ordering, peak ordering and candidate labels. All 73 previously browsable libraries retain their nearest-gene annotations.

1. With a new working directory, run `python3 prepare_axes.py "$AXES"`. Keep the original identifiers on the processing host.
2. For each of GSM9244046, GSM9244049, GSM9244050 and GSM9244051, compile `c++ -O3 -std=c++11 recalled_counts.cpp -lz -o recount` and run `./recount "$AXES/$GSM.ids" "$AXES/$GSM.bed" "$FRAGMENTS" "$AXES/$GSM"` with the original GEO fragments for that library.
3. For each accession in the pinned index, run `python3 archive_projection.py "$ATAC_ROOT" "$AXES" "$GSM" "$OUT/assets/atac-peaks-v1/$GSM"`.

The four re-called matrices have different peak axes from native V8. The recount examined 1,161,432,643 fragment records. Counting one record per overlapping half-open interval reproduced all 3,641 cell depths and 5,483,506 total counts. Counting endpoints, either endpoint or midpoints failed the per-cell comparison. Read-support multiplicity is excluded. The seven other supplements match all archived peak intervals, cell identifiers and per-cell totals.

## Verification and release

All 19 file-backed maps use numbered nuclei. Their gzip blocks contain exact sparse columns in little-endian format. The first array stores unsigned 32-bit column pointers. The remaining arrays hold unsigned 16-bit row deltas and counts. Cumulative deltas wrap at 65,536. Rebuilding checks every decompressed block against the matrix. The client pins the manifest bytes and verifies the decompressed index and selected block before plotting. An updated export needs updated manifest hashes in the browser asset.

From the web root, run `python3 -B atac/verify_recovered_assets.py --genes assets/chip-evidence/GRCm38-genes.tsv.gz "$OUT/assets/atac-recovered-v1/$GSM"` to check the exported matrix totals, hashes, plotted nuclei and first-peak counts. Use the matching reference for each run. For GSE230842, pass `--genes assets/chip-evidence/GRCh38-genes.tsv.gz`. The verified GSM8539201 manifest SHA-256 is `91ab4fe79772f95d00f62b5a6732cd2b9eb2f603a6c654ff2d37a874ac004eca`.

Publish all data blocks before enabling updated asset references. Run `node atac/verify_regions.cjs [overlay ...]` from the web root using playwright-core and CHROME_PATH. This covers all 19 file-backed maps, a native peak, keyboard selection, spinners, cancellation and a deliberately invalid response. Run without arguments to check production.
