# ATAC barcode evidence

**Twelve source matrices remain excluded** from the [region browser](REGION_BROWSER.md). Nine lack exact fragment matches for every barcode and three use pooled identifiers with unresolved assignments. A separate check of deposited author files resolved the historical shortfall for GSM5696149. [GSM7108146](REGION_BROWSER.md#seven-additional-mouse-libraries) and GSM7244926 passed after alignment resumed. Their original runs had timed out before barcode coverage could be measured. Neither appears in the shortfall tables below.

## Historical and current comparisons

Each comparison follows the original matrix row order. A positive fragment record count establishes a match before singlet selection. A recorded peak alone cannot establish fragment depth, enrichment at transcription start sites (TSS) or doublet status.

| Comparison | Matrices | Rows | Matched | Unmatched | Unmatched with no peak entries | Unmatched with peak entries |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Original | 8 | 2,723,917 | 2,485,960 | 237,957 | 176,964 | 60,993 |
| First follow-up | 9 | 3,235,244 | 2,946,795 | 288,449 | 209,197 | 79,252 |
| After author recovery | 8 | 3,226,626 | 2,938,178 | 288,448 | 209,197 | 79,251 |
| Current | 9 | 3,238,106 | 2,949,653 | 288,453 | 209,197 | 79,256 |

The first follow-up added [GSM7088429](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM7088429), which had lacked a completed receipt. Its 50,492 unmatched rows remain on hold. The author recovery resolved GSM5696149. The current comparison adds GSM7244925 after its alignment completed. All three earlier comparisons remain reproducible.

### Five unmatched rows in GSE230842

For [GSM7244925](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM7244925), the normal skin ATAC library, the original matrix contains five rows without a matching fragment record. In matrix order these rows have 241, 75, 124, 68 and 97 nonzero peak entries. The last three columns summarize the number of peak entries in those five rows.

| Sample | Matrix rows | Matched | Unmatched | Minimum | Median | Maximum |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| GSM7244925 | 11,480 | 11,475 | 5 | 68 | 97 | 241 |

The five rows contain 605 nonzero entries totaling 1,149 counts in the deposited matrix. The alignment for SRR24332472 yielded 40,110,366 distinct fragment records. Recounting all of them confirmed the same five gaps. The [GEO sample](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM7244925) lists barcodes, a peak file and the count matrix. A matching fragment file or an alignment with the original barcode tags would allow an independent check.

Use the original filename prefix `3_11_Nor_210323NA_S12_L003` when requesting the authors’ fragment assignments. For SRR24332472, [NCBI](https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=sra&id=27538654,27538653&retmode=xml) reports 326 bases per spot across four reads. [ENA](https://www.ebi.ac.uk/ena/browser/api/xml/SRR24332472) reports 24 bases per spot. The recorded input size and MD5 checksum match NCBI’s full normalized archive. The difference in reported totals does not explain the five gaps.

Strict QC stopped before doublet scoring. The entire library remains excluded pending verified fragment assignments and a repeat of strict QC. The independently verified psoriasis library GSM7244926 cannot supply a normal control.

### Single-row gaps

The original checks found one unmatched barcode in each of three matrices. The table preserves those results. The two [GSE277165](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE277165) samples, GSM8515690 and GSM8515694, remain on hold. Recover the original corrected fragment labels or equivalent exact evidence and repeat strict QC. Neither row can be dropped.

| Sample | Matrix rows | Matched | Peak entries in the missing row |
| --- | ---: | ---: | ---: |
| GSM5696149 | 8,618 | 8,617 | 1,802 |
| GSM8515690 | 4,527 | 4,526 | 299 |
| GSM8515694 | 10,339 | 10,338 | 226 |

### GSM8515690 index comparison

For [GSM8515690](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM8515690), all four archived runs used 24-base index reads. Each reproduced the logged number of distinct matches in the first 4,096 observations. The historical lookup uses the reverse complement of the first 16 bases. Of 445,321,794 spots, 259,783,416 matched a submitted barcode, 104,346 had ambiguous first-16 bases and the remaining 185,434,032 had no exact match.

| Archived run | Spots | Exact matches to the missing row | One substitution from that row |
| --- | ---: | ---: | ---: |
| [SRR30664191](https://www.ebi.ac.uk/ena/browser/view/SRR30664191) | 114,750,436 | 0 | 190 |
| [SRR30664192](https://www.ebi.ac.uk/ena/browser/view/SRR30664192) | 119,767,732 | 0 | 211 |
| [SRR30664193](https://www.ebi.ac.uk/ena/browser/view/SRR30664193) | 119,748,322 | 0 | 214 |
| [SRR30664194](https://www.ebi.ac.uk/ena/browser/view/SRR30664194) | 91,055,304 | 0 | 190 |

The same 4,526 of 4,527 submitted identifiers occurred in each run. Even before alignment, no exact index supported the missing row. Checking the first 16 bases in forward orientation and the last 16 in both orientations also returned zero for that row. The 805 spots at a distance of one substitution do not establish ownership of any read. The missing row has 299 nonzero peak entries. Keep the matrix excluded pending a verified correction record or the authors’ exact fragments.

### GSM8515694 index comparison

For [GSM8515694](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM8515694), all four runs used 16-base index reads. Each contained exact matches to the same 10,338 of 10,339 deposited identifiers. Among 891,535,302 spots, 399,951,795 matched submitted barcodes and 3,260,094 had ambiguous index bases. Neither orientation yielded an exact match for the missing row. Its 226 peak entries require source evidence. The 969 one-substitution observations cannot be assigned to that row.

| Archived run | Spots | Exact matches to the missing row | One substitution from that row |
| --- | ---: | ---: | ---: |
| [SRR30664175](https://www.ebi.ac.uk/ena/browser/view/SRR30664175) | 286,523,830 | 0 | 500 |
| [SRR30664176](https://www.ebi.ac.uk/ena/browser/view/SRR30664176) | 165,160,770 | 0 | 79 |
| [SRR30664177](https://www.ebi.ac.uk/ena/browser/view/SRR30664177) | 237,738,662 | 0 | 191 |
| [SRR30664178](https://www.ebi.ac.uk/ena/browser/view/SRR30664178) | 202,112,040 | 0 | 199 |

A separate discrepancy concerns MM10, [GSM8515692](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM8515692). The authors’ Table S3 estimates 7,833 cells. The archive contains 7,883 unique identifiers, all 7,883 match the fragment receipt, and the export retains 6,160. The reason for the difference of 50 remains unknown.

### GSM5696149 author recovery

[GSM5696149](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM5696149) is a neonatal mouse skin library on mm10 (GRCm38). We used the [GSE189210 archive](https://ftp.ncbi.nlm.nih.gov/geo/series/GSE189nnn/GSE189210/suppl/GSE189210_RAW.tar) for the complete sample. The [deposited files](https://ftp.ncbi.nlm.nih.gov/geo/samples/GSM5696nnn/GSM5696149/suppl/) include indexed fragments, the single-cell table, barcodes, peaks and the matrix. The count axis uses `GSM5696149_peaks.bed.gz`. Historical reconstructed fragments stayed separate.

Every barcode in the original matrix matched a unique author-called barcode. Each individual fragment record count equaled the author's `passed_filters` value. The previously unmatched row had 7,702 nuclear fragments, 190 flanking insertions and a TSS score of 8.494. Its doublet score of 0.1715 passed the singlet threshold.

| Sample | Matched barcodes | Fragment records | Scored | Doublets removed | Retained |
| --- | ---: | ---: | ---: | ---: | ---: |
| GSM5696149 | 8,618 | 299,275,586 | 8,611 | 1,171 | 7,440 |

Seven barcodes failed the depth or TSS gates. The workflow required at least 1,000 nuclear records, 10 flanking insertions, TSS enrichment of 4 and 10 peak counts. SnapATAC2 2.9.0 Scrublet scored all 8,611 eligible nuclei. Scores above 0.5 were excluded. These model calls do not establish donor identity, pairing with RNA cells or cell types.

Peak overlap is a separate measurement. The author field `peak_region_fragments` exceeded the count from the union of the deposited peak intervals by 27,048 records across all 8,618 barcodes. The cause of this difference remains unresolved. The fraction of reads in peaks did not determine eligibility.

| Sample | Author peak-overlap records | QC interval-union records | Difference |
| --- | ---: | ---: | ---: |
| GSM5696149 | 131,250,054 | 131,223,006 | 27,048 |

### Six larger gaps

Of 3,211,760 rows, 2,923,314 had matching fragments. The four middle columns classify all 288,446 unmatched rows by their number of stored peak entries. The historical subtotal excludes GSM7088429. The six larger gaps are identical in the first follow-up and current comparisons.

| Sample | Unmatched | Empty | 1 | 2–9 | 10 or more | Maximum |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| GSM7088428 | 42,436 | 26,839 | 12,409 | 2,514 | 674 | 283 |
| GSM8881628 | 51,356 | 35,408 | 12,463 | 3,128 | 357 | 349 |
| GSM8881629 | 36,175 | 31,210 | 4,264 | 664 | 37 | 56 |
| GSM8881630 | 51,629 | 38,431 | 10,926 | 2,101 | 171 | 79 |
| GSM8881631 | 56,358 | 45,076 | 9,610 | 1,553 | 119 | 175 |
| Historical | 237,954 | 176,964 | 49,672 | 9,960 | 1,358 | 349 |
| GSM7088429 | 50,492 | 32,233 | 13,733 | 3,686 | 840 | 306 |
| Current | 288,446 | 209,197 | 63,405 | 13,646 | 2,198 | 349 |

In these six libraries, 286,248 unmatched rows have fewer than ten entries (99.24%). None reach 500 entries. These descriptive cutoffs do not establish eligibility. Removing all unmatched rows would discard 79,249 rows with recorded peaks. The archive checks below identify where an exact index exists. The original correction and fragment records are still needed for QC.

### Archived index evidence for the six larger gaps

We compared the [GSE226926](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE226926) and [GSE293399](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE293399) matrix identifiers against the archived indexes within each library. The 16 run totals matched the processing logs, including the three later Palm logs. We used the same index orientation recorded in each library’s original processing. A row counts once across its runs. The two columns on the right count only unmatched rows with recorded peaks, split by the same index categories.

| Library | Runs | Archived pairs | No exact index | Exact index without retained fragments | With peaks, no exact index | With peaks, exact index |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| GSM7088428 | 4 | 244,706,304 | 25,923 | 16,513 | 9,382 | 6,215 |
| GSM7088429 | 4 | 288,648,140 | 28,655 | 21,837 | 11,154 | 7,105 |
| GSM8881628 | 2 | 444,312,769 | 31,502 | 19,854 | 9,891 | 6,057 |
| GSM8881629 | 2 | 424,934,029 | 20,782 | 15,393 | 2,775 | 2,190 |
| GSM8881630 | 2 | 280,563,737 | 33,362 | 18,267 | 8,639 | 4,559 |
| GSM8881631 | 2 | 179,264,256 | 36,194 | 20,164 | 7,319 | 3,963 |
| All six | 16 | 1,862,429,235 | 176,418 | 112,028 | 49,160 | 30,089 |

Of the 79,249 unmatched rows with peaks, 49,160 have no exact observation in the archived index. The remaining 30,089 have at least one exact observation without a retained fragment. An exact observation alone cannot reconstruct a corrected barcode or establish why a fragment was lost. Keep all six libraries excluded pending the original assignments and strict QC.

[Aggregate results by run and sample](index_scans.json) contain counts and checksums only. The verifier checks these against the independent matrix summaries and the public run totals. It does not rerun raw processing.

## Three pooled matrices

[GEO GSE232908](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE232908) provides 14,674 full column IDs on a common axis of 315,694 peaks. The column totals agree with [Lee et al.](https://pmc.ncbi.nlm.nih.gov/articles/PMC10794558/). Within each matrix, we compared every pair of columns that shares the same 32-base suffix after the hash separator.

| Pool | Prefixes | Full IDs | Distinct suffixes | Reused suffixes | IDs affected | Pairs compared |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| AN | 11 | 5,474 | 3,753 | 1,721 | 3,442 | 1,721 |
| TE | 12 | 2,585 | 2,042 | 543 | 1,086 | 543 |
| UV | 24 | 6,615 | 6,553 | 61 | 123 | 63 |

All 2,327 pairs differ in their nonzero peaks and count vectors. The 4,651 affected IDs cannot be collapsed safely. The [SRA metadata](https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=sra&id=28108721,28108722,28108723&retmode=xml) show two 36-base reads and two 16-base indexes per spot. The AN and TE suffix sets are disjoint, but both matrices share SRR24918261. Within those two matrices, 4,528 IDs share a suffix with another column from the same run. UV has 60 two-way collisions and one three-way collision across only two technical runs, SRR24918262 and SRR24918263.

The checked sources do not establish the missing assignments. Obtain fragments carrying the full prefixes or the original demultiplexing rule and plate assignments. Reconcile the peak counts and technical replicates before calculating QC. The [original supplementary document](https://onlinelibrary.wiley.com/doi/abs/10.1111/pcmr.13112) could not be retrieved. The manuscript references and the four related figures in [Lee’s 2022 dissertation, pp. 122–126](https://doi.org/10.7298/w7e7-kv88) provide no read-to-prefix key. The thesis agrees on the cell totals but differs in mouse totals. Obtain the final study records before assigning prefixes.

## Reproduction

Run from the ATAC code directory. The default command checks the current nine shortfalls against individual matrix and fragment rows. It requires h5py and NumPy. Substitute `--receipts "$SUMMARIES"` for `--root "$ATAC_ROOT"` in the first four commands to replay the aggregate counts using the nine original JSON summaries and the additional GSM7244925 summary.

```sh
python3 -B verify_held_evidence.py --root "$ATAC_ROOT"
python3 -B verify_held_evidence.py --root "$ATAC_ROOT" --historical
python3 -B verify_held_evidence.py --root "$ATAC_ROOT" --pre-author
python3 -B verify_held_evidence.py --root "$ATAC_ROOT" --post-author
python3 -B verify_held_evidence.py --author "$ATAC_ROOT/ai_minutes_recovery_20261219_01/GSM5696149"
python3 -B verify_held_evidence.py --pools "$GEO_ATAC_ROOT/GSE232908/_series" --sra "$SRA_XML"
```

The author check reads the pinned comparison and source receipts, original cell and barcode tables, strict fragment metrics and model scores. It replays the ordered fragment counts, depth and TSS gates, model threshold and peak-overlap difference. Run `python3 -B verify_roster.py "$ATAC_ROOT"` to check the full deposited file hashes, fragment index and retained matrix against the frozen source. The [export check](REGION_BROWSER.md) independently compares the peak matrices. These checks report aggregates and leave every historical receipt intact.
