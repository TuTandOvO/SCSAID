# ATAC region browser

The [public catalog](https://skin-multisaid.com/assays/accessibility/) combines 76 libraries in 17 studies and 443,264 retained nuclei. The original V8 manifest remains unchanged. Recompute eligibility with `python3 verify_roster.py "$ATAC_ROOT"` on the processing host. Use the directory containing the frozen V8 and V6 releases.

| Collection | Libraries | Nuclei | Source of the selected peak |
| --- | ---: | ---: | --- |
| V8 with matching native peak axes | 62 | 391,304 | Native count query with source SHA-256, sample, build and interval checks. Up to 4,000 nuclei are plotted. |
| V8 with re-called peaks in GSE308361 | 4 | 3,641 | GEO fragment records overlapping re-called intervals. All retained nuclei are plotted. |
| Archive supplements | 7 | 41,055 | Strict singlet counts joined to public cell IDs and peak intervals. |
| Verified supplements | 3 | 7,264 | Strict singlet counts independently matched to submitted GEO matrices. |

The 66 V8 libraries span 14 studies with 39 human and 27 mouse matrices. The earlier held list contributes 27 distinct records. Ten passed strict checks. Eight others have measured barcode shortfalls and nine have no completed strict singlet receipt. All 17 stay out. The two GSE277165 shortfalls are one barcode each, with 4,526 of 4,527 and 10,338 of 10,339 matched.

| Evidence for continued exclusion | Matrices |
| --- | --- |
| Measured barcode shortfall in fragment QC | GSM5696149, GSM7088428, GSM8515690, GSM8515694, GSM8881628–GSM8881631 |
| Incomplete processing without a strict receipt | GSM7088429, GSM7108146, GSM7244925, GSM7244926, GSM8539201, GSM8539203 |
| Unresolved species and assembly in the held list, without a strict receipt | GSE232908 AN, TE and UV |

The two remaining GSE278069 fragment work files each yielded zero decompressed bytes. GSM7108146 had an interrupted alignment. These observations do not establish a barcode discrepancy.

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
