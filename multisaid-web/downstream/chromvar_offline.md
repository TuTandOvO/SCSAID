# Offline chromVAR pilot

> MultiSAID retired the browser workflows below on 18 December 2026. Their instructions and browser tests describe revision `1f3b015`. The offline verification routines remain in `tools/offline/`.

The driver accepts one frozen, single-library GRCh38 fragment-count dataset. The first library uses human GSE312129 GSM9338144 fragments on the native disjoint GSM9338143 peak axis from the same multiome specimen. The common cCRE insertion-count product and the previously selected-pair JASPAR enrichment scan use a different input or universe.

## Freeze the inputs

Archive a JSON receipt and its independently recorded SHA-256 before running either command. The receipt describes the dataset, count production, native QC gate, genome and motif provenance. Every input has a path and SHA-256. Paths can be absolute or relative to the receipt. The FASTA uses native peak chromosome names. Use an uncompressed or indexed BGZF FASTA. Archive the matching adjacent `.fai` and, for BGZF, the adjacent `.gzi`. Validate the reference against the frozen assembly source and preserve the exact sequence bytes. The driver checks the 24 UCSC primary nuclear chromosome sizes and peak bounds.

| Receipt field | Value or format |
| --- | --- |
| `schema` | `multisaid-chromvar-input-v1` |
| `mode` | `native` |
| `dataset`, `assembly` | For example `human:GSE312129:GSM9338143`, `GRCh38` |
| `count_unit`, `count_provenance` | `fragments` and the archived native producer, matrix layer and processing receipt identity |
| `qc_provenance` | Archived per-cell QC workflow and threshold identity |
| `reference_release`, `motif_release` | Exact assembly/reference and versioned motif publication identity |
| `parameters` | Positive integers `min_cell_fragments`, `min_peak_fragments`, `min_motif_peaks` (at least 2), `seed`. Declare thresholds before comparing motifs or browsing deviations. |
| `files` | Keys `h5ad`, `peaks`, `cells`, `fasta`, `fasta_index`, `pfm`. Each maps to an object with string fields `path` and `sha256`. An indexed BGZF FASTA also requires `fasta_gzindex`. |

Use the native H5AD `X` cells-by-peaks CSR count layer. Export the following sidecars from the same frozen native build. Maintain exact row order and identifiers from `var/_index` and `obs/_index`.

- `peaks` is a TSV with `peak_id`, `chrom`, `start0`, `end0`, in that order. Coordinates are zero-based and half-open, including a zero start where valid. Use the source peak BED ranges.
- `cells` is a TSV with `cell_id`, `dataset`, `assembly`, `qc_pass`, in that order. Use `1` or `0` from the frozen per-cell native QC decision.
- `pfm` uses JASPAR-format frequency matrices with unique versioned accessions. The [JASPAR 2026 CORE vertebrate non-redundant download](https://jaspar.elixir.no/download/data/2026/CORE/JASPAR2026_CORE_vertebrates_non-redundant_pfms_jaspar.txt) was verified with 1,019 profiles and SHA-256 `4005b5449ba07d9b58495f51143186e7e3959efd0ad670770fbddf57bf941e8f`. Keep the profile file separate from the earlier MEME-format enrichment input.

## Run and verify

Use native R 4.4 and Bioconductor 3.20. The fixture was tested with chromVAR and motifmatchr 1.28.0. Install dependencies in an isolated R library and capture the environment in the internal attempt directory. The driver records package versions in the result. Use an output directory outside the repository.

```sh
/usr/local/bin/Rscript --vanilla chromvar_fixture.R
/usr/local/bin/Rscript --vanilla chromvar_offline.R check "$RECEIPT" "$RECEIPT_SHA256" "$ATTEMPT_DIR/input-check.rds"
/usr/local/bin/Rscript --vanilla chromvar_offline.R run "$RECEIPT" "$RECEIPT_SHA256" "$ATTEMPT_DIR/chromvar-candidate.rds"
```

The fixture exercises both commands using 418 eligible synthetic peaks and 14 cells. It independently reconstructs native dimensions, sequences, GC, expectation, and all cells' corrected deviations and Z-scores for a motif. It checks known motif hits and deterministic background draws. Failed hashes, axis mismatches, out-of-bounds peaks, insertion counts and fixture receipts in native mode fail before scoring.

The run uses all eligible native primary-contig peaks above the fixed fragment threshold, excluding peaks with ambiguous sequence. The driver checks the eligible peak set is disjoint. It reports all omissions and both native and eligible fragments per retained cell. [motifmatchr](https://greenleaflab.github.io/motifmatchr/reference/matchMotifs.html) evaluates all retained peak sequences with a motif-level p-value cutoff of 0.00005. The PWM uses a 0.8 pseudocount and pooled nucleotide frequencies from the retained sequences. Fractional PFM frequencies are retained. There is a separate fixed minimum matched-peak count per motif.

[chromVAR](https://greenleaflab.github.io/chromVAR/articles/Introduction.html) computes GC from the frozen reference and uses its native matched background procedure with 50 draws per peak, `w=0.1`, `bs=50`, and the predeclared seed. It matches on GC and pooled fragment accessibility within the library. It computes pooled peak expectation and then reports bias-corrected deviations and Z-scores. The internal RDS includes identities, motif incidence, background indices, peak expectation and both score matrices for independent readback. Unscored entries can remain missing. There is no sample or donor contrast in this pilot.

Archive input, software and result checksums with the candidate and native source validation record. The synthetic and single-library outputs have scientific HOLD and are ineligible for release. Test native fragment readback and motif deviation reproducibility in source-backed data, and use independent donors before interpreting or publishing group-level activity. Motif-associated accessibility is an indirect signal, and closely related transcription factors can share motifs.

## SSc1 native input and fragment reconstruction

GSE312129 SSc1 is [GSM9338143 GEX](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM9338143) with the joint filtered Cell Ranger ARC feature matrix, and [GSM9338144 ATAC](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM9338144) with the fragment records. The MultiSAID [versioned public release](https://skin-multisaid.com/data/20261204-atac-downstream-v1/release-manifest.json) provides the matching V8 H5AD and released cell/peak tables. Its native H5AD SHA-256 is `fc26936fb64787895b27cc25005d239278c907fee7576b9b254d9858b20b3b8f`. Cell Ranger provided 6,836 called barcodes. V8 archived 5,930 approved depth/TSS cells and retained 5,299 after removing 631 predicted doublets.

Independent source readback matched all 5,299 retained barcodes and 62,956 native peaks, including their ordered public sidecars. The entire retained sparse block equals the original [GEO filtered feature H5](https://ftp.ncbi.nlm.nih.gov/geo/samples/GSM9338nnn/GSM9338143/suppl/GSM9338143_SSC1_filtered_feature_bc_matrix.h5), which has SHA-256 `d0f412a317d9c71394f5a28571e25039350f6a334449db84cd5ac991c381dd58`. The matching block has 9,421,829 nonzero entries and 20,155,869 counts. The [Cell Ranger ARC 2.0 algorithm](https://www.10xgenomics.com/support/cn/software/cell-ranger-arc/2.0/algorithms-overview/algorithms-overview) defines those peak-matrix counts as transposition cut sites. The input for the fragment-count chromVAR pilot is generated separately.

The [official fragment gzip](https://ftp.ncbi.nlm.nih.gov/geo/samples/GSM9338nnn/GSM9338144/suppl/GSM9338144_SSC1_atac_fragments.tsv.gz) is 2,504,226,756 bytes. The SHA-256 recorded after gzip verification and confirmed by the independent matrix replay is `02287eaccbf0404b88883f9d700578c7e04f49bd5df92ae9aec687c7e9deb95a`. The SSc1 counter requires this exact input. Its header identifies Cell Ranger ARC 2.0.0 and the 2020-A GRCh38 reference FASTA identifier `b6f131840f9f337e7b858c3d1e89d7ce0321b243`. Verify full size and gzip integrity, then record the SHA-256 before building. A resumed HTTPS read should preserve the source Last-Modified value and total byte length. Archive the transfer and checksum receipt in a private analysis directory. The [reference package metadata archived by Broad](https://personal.broadinstitute.org/bjames/ref/refdata-cellranger-arc-GRCh38-2020-A-2.0.0/reference.json) declares the same FASTA identifier. Verify the exact FASTA SHA-1 to that identifier before pinning its plain or BGZF bytes for the candidate.

```sh
c++ -std=c++17 -O2 -Wall -Wextra ssc1_fragment_counter.cpp -lz -o "$ATTEMPT_DIR/fragment-counter"
python ssc1_fragment_fixture.py "$ATTEMPT_DIR/fragment-counter"
python ssc1_fragment_counts.py "$NATIVE_H5AD" "$OFFICIAL_FRAGMENT_GZIP" "$FRAGMENT_SHA256" \
  "$ATTEMPT_DIR/fragment-counter" "$ATTEMPT_DIR/ssc1-input"
```

The counter reads the native barcode order and disjoint BED0 peak axis, then counts each deduplicated record once per overlapping peak. A fragment can overlap multiple disjoint peaks, with each peak receiving one contribution. The fifth TSV column is duplicate read support and is recorded for QC rather than used as a count multiplier. Touching endpoints do not overlap. The builder checks the full source size and checksum, validates sort order and unique retained fragment records, checks sparse totals and all retained barcode identities, and independently re-reads three chr1 intervals for every cell. A truncated transfer cannot enter this stage. The completed input archive includes the R-ready H5AD, both sidecars and a checksum receipt for the offline pilot. Use these three files and the separately frozen indexed reference and PFM in the chromVAR receipt above.

## Verify every matrix entry and score

Use PyArrow, SciPy, NumPy and h5py for the second count pass. Run it against the original complete gzip, the independently recorded SHA-256, the pinned native V8 insertion matrix, and the archived fragment-count directory. Run from this directory.

```sh
python -B -m unittest -v test_ssc1_fragment_verify
python -B ssc1_fragment_verify.py "$NATIVE_H5AD" "$OFFICIAL_FRAGMENT_GZIP" \
  "$FRAGMENT_SHA256" "$ATTEMPT_DIR/ssc1-input" > "$ATTEMPT_DIR/recount.json"
```

### Additional frozen libraries

Both count commands accept `--library` with `ssc1` through `ssc10`, `hc1`, `hc2`
or `hc4`. The default is `ssc1`. HC3 remains excluded pending [fragment
reconciliation](cicero_offline.md#check-deposited-control-fragments-before-recounting-on-shared-peaks).
Select the same library for construction and verification.
Each entry in `ssc1_fragment_counts.py` binds the two accessions to the exact
native and fragment SHA-256 digests, pipeline version, archive size, matrix
dimensions and native insertion totals. Use an empty output path per library.
The output filenames use the selected library prefix.

| Library | V8 matrix | Fragment source | Retained cells | Peaks | Insertions |
| --- | --- | --- | ---: | ---: | ---: |
| SSc1 | GSM9338143 | GSM9338144 | 5,299 | 62,956 | 20,155,869 |
| SSc2 | GSM9338145 | GSM9338146 | 3,608 | 67,804 | 15,722,683 |
| SSc3 | GSM9338147 | GSM9338148 | 2,054 | 37,162 | 6,360,492 |
| SSc10 | GSM9338161 | GSM9338162 | 5,365 | 78,210 | 49,034,314 |

These four count replays matched their original insertion matrices. The
other input definitions have verified native axes and insertion totals.
Full fragment agreement must be checked separately in each library. The
chromVAR inputs use fragment assignments. Keep all study outputs private
until scientific review.

SSc10 and HC2 use the archived per-cell QC fields. Require at least 1,000
nuclear records and a TSS score of at least 4 in each cell. Other libraries
record the before-filter count and number of removed doublets. All libraries
require a singlet call for every retained barcode.

The reader streams one batch at a time and accumulates one chromosome at a time. Two binary searches identify every peak crossed by each retained half-open fragment. For the separate Cell Ranger ARC insertion check, each recorded boundary is tested as a point against half-open peaks. The check compares all cells and peaks in both matrices, including empty entries. Changing the source, dropping a chromosome, swapping cells or changing counts fails verification.

### Build and verify concurrently

For short-lived archives, run the C++ counter and independent Arrow replay
during the same transfer window. Use an empty private attempt directory
with the pinned GRCh38 2020-A FASTA, its index and JASPAR file under
`inputs/genome.fa`, `inputs/genome.fa.fai` and `inputs/motifs.pfm`. Keep
the complete verified gzip available throughout the count command.

```sh
python3 -B ssc1_fragment_verify.py "$NATIVE_H5AD" "$OFFICIAL_FRAGMENT_GZIP" \
  "$FRAGMENT_SHA256" "$ATTEMPT_DIR/counts" --library "$LIBRARY" \
  --build-with-counter "$COUNTER" > "$ATTEMPT_DIR/recount.json"
shasum -a 256 "$ATTEMPT_DIR/recount.json"
```

The replay compares every insertion and records a SHA-256 digest of each
chromosome's fragment counts in row-major little-endian int64 order. It
requires every peak column exactly once. Only after matching the independent
matrix, both axes, counts and sidecar checksums does it move the count
directory into place. Without `--build-with-counter`, the same command
checks a previously prepared directory directly.

Use the recorded digest for `RECOUNT_SHA256`. The following command checks
the native matrix, replay totals, ordered cell and peak annotations and the
reference files. It writes a new `receipt.json` using the original pilot
thresholds and prints the digest for the R check. It refuses to overwrite
an existing receipt.

```sh
python3 -B chromvar_freeze.py "$ATTEMPT_DIR" "$NATIVE_H5AD" "$LIBRARY" \
  "$ATTEMPT_DIR/recount.json" "$RECOUNT_SHA256"
```

### Verify the native candidate

Use native R with Rcpp and a C++ compiler for score replay. Record the candidate digest separately when archiving it. Only open a locally produced RDS whose checksum is already known.

```sh
/usr/local/bin/Rscript --vanilla chromvar_replay.R "$RECEIPT" "$RECEIPT_SHA256" \
  "$ATTEMPT_DIR/chromvar-candidate.rds" "$CANDIDATE_SHA256"
```

The verifier checks the frozen inputs and ordered axes, repeats motif matching in reversed batches of up to 128 profiles and regenerates the entire background matrix from the original seed. A separate integer counter reconstructs each foreground and background total. It uses the pooled fragment fraction and online sample variance to check every deviation and Z-score. Missing values must agree exactly and the maximum absolute error for finite values must be at most 1e-8. The fixture checks missing scores below one expected count and deliberately corrupts a score to exercise rejection. A successful replay verifies implementation and reproducibility. The single-library candidate stays on scientific HOLD.

## SSc1 native verification on 15 December 2026

The complete gzip contained 222,136,208 fragment rows. All 5,299 retained
barcodes were observed, with 44,935,040 records. Of those records, 10,607,379
overlapped at least one native peak. This produced 10,630,285 assignments across
9,419,525 nonzero entries. The separate insertion count was 20,155,869 across
9,421,829 nonzero entries. The independent recount agreed for all 333,603,844
entries per matrix, including the zeroes.

The frozen internal pilot used 100 fragment assignments per nucleus, 10 per
peak and 50 matched peaks per motif as minimums, with seed 312129. Preflight
retained 5,294 nuclei and 62,494 disjoint nuclear peaks. The comparison uses
the same specimen for both matrix reconstructions. Independent donor validation
and scientific review remain open.

Native R 4.4.0 with chromVAR 1.28.0 and motifmatchr 1.28.0 retained all 1,019
profiles. Five cells failed the initial depth screen. The procedure excluded
419 peaks by contig or depth and a further 43 for ambiguous reference bases.
The minimum of 100 fragment assignments was applied before peak filtering.
The smallest remaining cell depth after filtering was 99. The minimum expected
count across motif and nucleus combinations was 1.05664. The synthetic fixture
provides the low-expectation omission check.

| Native replay | Entries | Result |
| --- | ---: | --- |
| Peak by motif | 63,681,386 | All matches and absences agreed, including 8,873,569 positive entries |
| Matched backgrounds | 3,124,700 | Identical peak indices on all 50 draws |
| Corrected deviations | 5,394,586 | Maximum absolute difference 1.8401947e-14 |
| Z-scores | 5,394,586 | Maximum absolute difference 2.2843949e-12 |

The native matrix had no missing or infinite scores. The independent integer
replay passed the 1e-8 tolerance. A separate R check rebuilt the sparse counts,
GC fractions and expected values and repeated the arithmetic for nine motifs
across all 5,294 nuclei. The internal input receipt SHA-256 was
`be0178f996261d5d3a62d862779b831f46355eae764a4dac808b2b69e8c0ab34`.
The local candidate SHA-256 was
`a4fca73c77cf41e747998fd18bb3e5b49573df8459cde298de87f1fe78024fdb`.
No candidate score matrix is included in the public build.

## Archived browser workflow — Score a local library in the ATAC viewer

Open **chromVAR Deviations**
under Local analysis. Select **Try synthetic example** or open **Prepare a
library in R** and download the example TSV and R helper. The displayed
sample supplies no data to this tool. Files and calculations stay in the
browser tab.

After loading a library, choose **Rank all motifs**. The viewer calculates
the sample standard deviation of each motif's Z-scores over scored cells,
as in the variability column of chromVAR's computeVariability. A motif
with fewer than two scored cells has no rank. Exact ties share a rank
and keep file order. The search box filters the displayed ranking.
**Export all motifs** includes every row, with mean Z, scored and missing
counts, matching peaks and draw count. Select any motif for its histogram
and per-cell results. Cancelling the ranking preserves the individual
motif view. Variability describes one library. Neither significance
tests nor bootstrap intervals are computed here.

The helper takes one filtered library with counts of assigned fragments
(peaks by cells), a binary motif incidence matrix (peaks by motifs), and the
matched background indices produced for that exact peak order. Keep all
eligible peaks, including peaks without motif matches. All cells and peaks
must have positive depth. Remove motifs with fewer than two hits. For
example, with the three inputs already prepared in R, use

```r
source("write_motif_input.R")
write_motif_input(counts, matches, background, "library.tsv")
```

The first two tab-separated rows start with `cells` and `motifs` and name
each axis. Each subsequent peak row after the column headings carries its
one-based index, ID, comma-separated motif indices or `-`, comma-separated
background peak indices in draw order, and comma-separated
`cell_index:count` entries sorted by increasing cell index. All indices
start at one. The helper preserves repeated draws. Identifiers must begin
with an ASCII letter or digit and contain at most 150 characters. Letters,
digits, dots, underscores, colons, plus signs and hyphens are allowed.

For each selected motif the browser computes the expected count per cell as
cell depth times the fraction of all fragments assigned to matched peaks.
It calculates observed over expected minus one for the motif and each
background draw, counting repeated indices with their full multiplicity.
The corrected deviation subtracts the mean background value. The Z-score
uses the sample standard deviation across draws. Below one expected
assignment, both scores are missing. Without background variation, Z is
missing and the deviation is retained. The histogram includes all scored
cells. Table filters and sort order apply to the TSV export.

The tool relies on the supplied motif scans and matched backgrounds. It
cannot audit their biological provenance, infer occupancy, or test a
donor-level contrast. All native pilot results remain on scientific HOLD.

Run `node tools/check_atac_chromvar.cjs` from `multisaid-web` with
`CHROME_PATH`, `playwright-core`, and native `Rscript` with chromVAR,
Matrix and BiocParallel. Pass a built web directory to test staging.
The check compares the downloaded R helper to the tracked code before
running it, round-trips the synthetic TSV, computes the native reference,
and verifies exported scores, missing values and interactive controls.
It compares the ranking against chromVAR 1.28.0 computeVariability with
bootstrap intervals disabled. Use `node --test tools/check_motif_ranking.cjs`
for ties, zero and undefined variability, cancellation and error handling.

For an independently verified, checksum-pinned native run, check the
browser calculation against every eligible motif and cell offline. Use
Node 22+ and the same native R packages as the pilot.

```sh
node tools/check_chromvar_library.cjs "$RECEIPT" "$RECEIPT_SHA256" "$CANDIDATE" "$CANDIDATE_SHA256"
```

The test reopens the frozen counts, retains the original peak order, and
assigns temporary cell identifiers. It checks all scores, including
missing values, against the saved native result with absolute tolerance
1e-8. It also compares the variability and mean of every motif against
independent R calculations from the native score matrix. Temporary files remain outside the website. Run the independent
native replay first to verify the motif and background inputs themselves.

### SSc2 numerical replay on 16 December 2026

The complete second donor archive matched the retained matrix over
3,608 cells and 67,804 peaks. Native replay recovered 3,244,500 background
indices and 66,122,910 peak–motif entries. The JavaScript library check
above compared 1,019 motifs over 64,890 eligible peaks with native R.
All 3,676,552 cell–motif combinations agreed within 1e-8, including
205 missing values. Maximum absolute errors were below 5.06e-12 for
Z-scores and 1.46e-14 for deviations. Sample-specific outputs remain on
HOLD pending scientific review.

### SSc3 numerical replay on 16 December 2026

Both complete count matrices agreed for all 76,330,748 cell–peak positions.
The eligible set had 1,998 cells, 35,572 peaks and 1,019 motifs. Independent
replay matched all 1,778,600 background indices and 36,247,868 motif entries.
The browser engine matched 2,035,962 scores, with maximum errors below
9.87e-13 for Z and 1.17e-14 for deviations. Study results remain on HOLD.

## Archived browser workflow — Compare motif variability

Open **chromVAR Deviations**.
Choose **Try synthetic example**, **Rank all motifs**, then **Save as reference**.
Choose **Try second example** and **Rank all motifs** again. For local data,
calculate and rank each library from its own input TSV. The reference retains
summary statistics in the current tab. **Remove reference** discards those
statistics and **Clear** also removes the active library and its scores.

Rows match on the exact, case-sensitive motif identifier, including its
version. Use the same assembly, motif definitions and preprocessing in both
inputs. The calculator checks the background draw count and rejects mixing
a recognized synthetic example with local data. It cannot verify the genome
or the upstream motif definitions in a user-supplied file.

The signed difference is current minus reference sample SD of Z over
scored cells. A constant score has SD zero. A motif needs at least two
scored cells for an SD. The export uses NA for unavailable statistics and
Absent for a motif missing from one input. Export includes every motif,
even when a search is active. Cell composition, peak choice and depth can
affect variability. A difference does not establish binding or a group effect.

From multisaid-web run `node --test tools/check_motif_ranking.cjs` and
`node tools/check_motif_comparison.cjs`. The latter uses CHROME_PATH,
Playwright and native R with chromVAR. Pass a staged site root as the first
argument for local checks. Both synthetic examples are verified against R.

## Archived browser workflow — Compare two cell groups within one library

Open **chromVAR Deviations**.
Choose **Try synthetic example**, **Compare cell groups**, **Try example groups**
and **Compare all motifs**. The two artificial groups split the 36 example
cells in file order. They have no biological interpretation.

For your own library, calculate deviations first. Choose **Download cell list**.
Keep the two tab-separated columns `cell` and `group`. Assign one label per
cell using the original, case-sensitive ID. Omit cells without an assignment
or leave the group column empty. Only blank or omitted assignments count
as unassigned. A label such as "Unknown" becomes its own group. Save as
UTF-8 TSV up to 8 MiB. Load the file, choose two groups and compare.

The calculation keeps all cells in the original library expectation and
uses the same matched backgrounds. It summarizes only the selected groups.
The signed change is mean Z in B minus mean Z in A. The bars show this change
on a common scale, ordered by absolute magnitude. Missing scores do not
contribute to the mean. At least two scores are required for a sample SD.
A missing group mean leaves the change unavailable. **Export group TSV**
includes all motifs, cell counts, scored counts, means, SDs and differences.
Click a motif to inspect individual scores across the full library.

This is a descriptive within-library comparison. Cells from the same donor
are not independent biological replicates. The tool cannot validate supplied
labels or establish binding, significance or disease effects. Files remain
on the device.

Run `node tools/check_motif_groups.cjs` from multisaid-web with Playwright,
CHROME_PATH, R and chromVAR. Pass a local build path to test staging.

### Check depth sensitivity

After comparing groups, choose **Check depth sensitivity**. Compare the raw
B minus A difference with the weighted difference on the same scale. The
sort order stays fixed by absolute raw difference. **Depth result** filters
the displayed rows. **Export depth TSV** includes all motifs and settings.

Depth is the total fragment count across input peaks for each cell. For
one or two bands per doubling, the band index is
`floor(bands_per_doubling * log2(depth))`. Within each motif, count only
cells with a finite Z score. Keep bands with at least 5, 10 (default) or
20 scored cells in each group. Average the within-band mean differences
using the smaller scored group count per band as the weight. All scored
cells in each retained band contribute to its means. The weight does not
represent matched pairs.

No qualifying bands yields NA. An exact zero in either contrast is marked
separately. Opposite signs can occur with small changes near zero. This
check neither tests significance nor controls for donor effects.

### Compare cell groups across donors

For each independent donor, save **Export depth TSV** with the same
group order and depth settings. In **chromVAR Donors**, select 2–32 files
together and choose **Compare donors**. Each file may contain up to 8 MiB.
The combined limit is 64 MiB and 5,000 distinct motif IDs. The tool rejects
duplicate results, incompatible settings and mixed synthetic and local
inputs. Verify donor identity, preprocessing, genome and motif definitions
yourself. A second library from one donor is a technical replicate.

Each donor with shared depth support has equal weight. Both means use the
same donors. Missing motifs and insufficient support are separate categories.
A measured zero counts in the mean and median. These summaries require at
least two contributing donors. With three or more, the chart also shows
the mean after excluding each supported donor in turn. Direction changes
include transitions to or from zero.

The exact two-sided sign test asks whether a positive or negative weighted
difference is equally likely across independent donors. It requires at least
two nonzero differences. Benjamini–Hochberg adjustment uses the full union
of motifs, including untestable ones in the family size. Small differences
can change sign near zero. Interpret the magnitude and support alongside
the sign test. These comparisons cannot establish binding or a disease effect.

Both exports include all motifs regardless of filters. Use **Donor order**
to map donor numbers to files locally. Neither TSV contains filenames.

Run `node --test tools/test_motif_donors.cjs` with RSCRIPT set to an Rscript
executable for an independent R comparison. Run `node tools/check_motif_donors.cjs`
with CHROME_PATH and playwright-core to test production, or append the staged
site root to test offline against a local build.
