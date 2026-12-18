# ATAC region browser

The [public catalog](https://skin-multisaid.com/assays/accessibility/) combines 76 libraries in 17 studies and 443,264 retained nuclei. The original V8 manifest remains unchanged. Recompute eligibility with `python3 verify_roster.py "$ATAC_ROOT"` on the processing host. Use the directory containing the frozen V8 and V6 releases.

| Collection | Libraries | Nuclei | Source of the selected peak |
| --- | ---: | ---: | --- |
| V8 with matching native peak axes | 62 | 391,304 | Native count query with source SHA-256, sample, build and interval checks. Up to 4,000 nuclei are plotted. |
| V8 with re-called peaks in GSE308361 | 4 | 3,641 | GEO fragment records overlapping re-called intervals. All retained nuclei are plotted. |
| Archive supplements | 7 | 41,055 | Strict singlet counts joined to public cell IDs and peak intervals. |
| Verified supplements | 3 | 7,264 | Strict singlet counts independently matched to submitted GEO matrices. |

## Eligibility audit

The 66 V8 matrices span 14 studies with 39 human and 27 mouse matrices. The earlier held list contributes 27 distinct records. Ten passed the strict checks. The remaining 17 source matrices all match their frozen SHA-256 values. The original V6 file still lists unknown builds for GSE226926 and GSE232908. The GEO records resolve both builds. Neither resolution supplies the missing fragment or singlet evidence.

### Eight measured barcode shortfalls

The fragment QC receipts below compare barcodes across the submitted matrix before singlet selection. All eight have HOLD receipts. Even one missing barcode requires reconciliation and a new passing receipt.

| Study | Sample | Matched / expected | Missing |
| --- | --- | ---: | ---: |
| [GSE189210](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE189210) | GSM5696149 | 8,617 / 8,618 | 1 |
| [GSE226926](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE226926) | GSM7088428 | 453,152 / 495,588 | 42,436 |
| [GSE277165](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE277165) | GSM8515690 | 4,526 / 4,527 | 1 |
| GSE277165 | GSM8515694 | 10,338 / 10,339 | 1 |
| [GSE293399](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE293399) | GSM8881628 | 551,040 / 602,396 | 51,356 |
| GSE293399 | GSM8881629 | 596,961 / 633,136 | 36,175 |
| GSE293399 | GSM8881630 | 480,243 / 531,872 | 51,629 |
| GSE293399 | GSM8881631 | 381,083 / 437,441 | 56,358 |

### Six incomplete recoveries

All six lack a completed strict singlet receipt. Their failed jobs leave barcode coverage unknown.

| Sample | Reference | Evidence from processing logs | Remaining work |
| --- | --- | --- | --- |
| [GSM7088429](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM7088429) | Human GRCh38, as for GSM7088428 | Four SRA inputs passed intake. Only SRR23747722 yielded a run fragment file. Job 470110 tasks 6–8 exited with code 1. | Recover SRR23747723–25 and verify the merged library. |
| [GSM7108146](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM7108146) | Mouse GRCm38 | Job 470071 reached its run-time limit. | Complete alignment of SRR23924621. |
| [GSM7244925 and GSM7244926](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE230842) | Human GRCh38 | Jobs 470163 and 470146 reached their run-time limits. | Complete alignment of SRR24332472 and SRR24332471 respectively. |
| [GSM8539201 and GSM8539203](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE278069) | Mouse GRCm38 | Job 470224 ran out of temporary disk space. Job 470245 stopped at a free-space check. Both work files contain zero decompressed bytes. | Rebuild fragments from the two source BAMs on adequate scratch storage. |

### Three pooled matrices

The [GSE232908 series](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE232908) and [published methods](https://pmc.ncbi.nlm.nih.gov/articles/PMC10794558/) identify mouse GRCm38 (mm10). [GSM7391740](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM7391740) lists both AN and TE. [GSM7391741](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM7391741) and [GSM7391742](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM7391742) both list UV from the same technical replicate group. All three matrices share the same 315,694 intervals of 500 bp each.

| Matrix | Distinct full IDs | Distinct suffixes after `#` |
| --- | ---: | ---: |
| AN | 5,474 | 3,753 |
| TE | 2,585 | 2,042 |
| UV | 6,615 | 6,553 |

Dropping the pool prefixes would merge nuclei. Preserve the full IDs. A validated demultiplexing key or equivalent fragment-level evidence is needed to link reads to the qualified matrix IDs before depth, TSS and doublet checks. The archive has no strict receipt for these matrices.

### Reproduction

Run `python3 eligibility.py --root "$ATAC_ROOT" --pools "$GEO_ATAC_ROOT/GSE232908/_series"` from this directory on the processing host. It verifies the original roster, held source hashes, terminal job records, exact match counts and pooled matrix files. It writes no identifiers. Separately run `python3 eligibility.py --geo "$SOFT_DIR"` on the eight NCBI family files listed in `FAMILIES`. Keep the original filenames when downloading from [GEO](https://ftp.ncbi.nlm.nih.gov/geo/series/GSE232nnn/GSE232908/soft/).

## Three additional mouse libraries

| Source | Submitted nuclei | Depth and TSS eligible | Doublets removed | Retained | Native peaks |
| --- | ---: | ---: | ---: | ---: | ---: |
| [GSM5397136](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM5397136) | 1,652 | 1,651 | 50 | 1,601 | 160,671 |
| [GSM8539202](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM8539202) | 18,314 | 3,047 | 45 | 3,002 | 63,143 |
| [GSM8539204](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM8539204) | 12,135 | 2,784 | 123 | 2,661 | 44,872 |

Run `python3 recovered_projection.py "$ATAC_ROOT" "$OUT/assets/atac-recovered-v1/$GSM" "$GSM"` per accession in a new output directory. Dependencies include NumPy, SciPy, h5py, scikit-learn and umap-learn. The exporter checks all input barcodes, exact peaks, all retained counts, QC metrics and doublet calls. It computes an exploratory per-library UMAP from TF-IDF and LSI components 2–31 with 15 neighbors. Cell types remain unassigned. Gene queries use the GRCm38 gene body plus 2 kb at either end.

## Eleven existing libraries

Use the [public ATAC release](https://skin-multisaid.com/data/20261204-atac-downstream-v1/release-manifest.json) and supplement tables pinned in `axis_hashes.json`. The public tables define the UMAP, cell ordering, peak ordering and candidate labels. All 73 previously browsable libraries retain their nearest-gene annotations.

1. With a new working directory, run `python3 prepare_axes.py "$AXES"`. Keep the original identifiers on the processing host.
2. For each of GSM9244046, GSM9244049, GSM9244050 and GSM9244051, compile `c++ -O3 -std=c++11 recalled_counts.cpp -lz -o recount` and run `./recount "$AXES/$GSM.ids" "$AXES/$GSM.bed" "$FRAGMENTS" "$AXES/$GSM"` with the original GEO fragments for that library.
3. For each accession in the pinned index, run `python3 archive_projection.py "$ATAC_ROOT" "$AXES" "$GSM" "$OUT/assets/atac-peaks-v1/$GSM"`.

The four re-called matrices have different peak axes from native V8. The recount examined 1,161,432,643 fragment records. Counting one record per overlapping half-open interval reproduced all 3,641 cell depths and 5,483,506 total counts. Counting endpoints, either endpoint or midpoints failed the per-cell comparison. Read-support multiplicity is excluded. The seven other supplements match all archived peak intervals, cell identifiers and per-cell totals.

## Verification and release

All 14 file-backed maps use numbered nuclei. Their gzip blocks contain exact sparse columns in little-endian format. The first array stores unsigned 32-bit column pointers. The remaining arrays hold unsigned 16-bit row deltas and counts. Cumulative deltas wrap at 65,536. Rebuilding checks every decompressed block against the matrix. The client pins the manifest bytes and verifies the decompressed index and selected block before plotting. An updated export needs updated manifest hashes in the browser asset.

Publish all data blocks before enabling updated asset references. Run `node atac/verify_regions.cjs [overlay ...]` from the web root using playwright-core and CHROME_PATH. This covers all 14 file-backed maps, a native peak, keyboard selection, spinners, cancellation and a deliberately invalid response. Run without arguments to check production.
