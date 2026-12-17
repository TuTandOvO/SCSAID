# Offline donor-stratified Cicero

The runner computes exploratory co-accessibility for one GRCh38 study with a frozen discovery/validation split by biological donor. The proposed GSE312129 pilot can use the common GRCh38 cCRE insertion-count axis once specimen identities, count provenance, and within-donor coordinates are verified against the native archives. Positive native counts are binarized to accessibility per cell and peak. The output records whether the source unit was fragments or insertions.

## Frozen receipt

Archive a JSON receipt and its independent SHA-256 before scoring. Declare discovery and validation donors by explicit specimen identity. Use comparably processed samples with biologically comparable cell populations, and freeze the independent split and the intended comparisons in the partition provenance. Paths may be absolute or relative to the receipt. Each file descriptor has string fields `path` and `sha256`.

| Receipt field | Value or format |
| --- | --- |
| `schema`, `mode`, `assembly`, `study` | `multisaid-cicero-input-v1`, `native`, `GRCh38`, for example `GSE312129` |
| `count_unit` | `fragments` or `insertions` from the frozen native H5AD `X` layer |
| `count_provenance`, `qc_provenance`, `coordinate_provenance`, `genome_release`, `partition_provenance` | Exact matrix, native QC, donor-specific reduction, assembly and independent specimen/split receipts |
| `files` | Genome and peak descriptors under `genome` and `peaks`. Use TSVs `chrom\tlength` and `peak_id\tchrom\tstart0\tend0`. |
| `donors` | Array of objects with `donor_id`, `library_id` (GSM accession), `partition` (`discovery` or `validation`), and `files` containing `h5ad`, `cells`, and `coordinates`. |
| `parameters` | Integer fields `k`, `min_cells`, `min_cell_peaks`, `min_peak_cells`, `min_aggregates`, `window_bp`, `distance_constraint_bp`, `sample_num`, `min_fit_windows`, `max_sample_windows`, `max_peaks_per_window`, `seed`. Set both `discovery_abs_min` and `validation_abs_min` in (0, 1]. |

Use the 24 GRCh38 UCSC nuclear primary chromosome lengths and one disjoint BED0 peak table shared across donors. Each `h5ad` is cells-by-peaks CSR. The runner verifies byte checksums and exact `var/_index` identities and order across donors. Per-donor `cells` TSV columns are `cell_id`, `donor_id`, `library_id`, `assembly`, `qc_pass`. Use the original `obs/_index` order and `1` or `0` QC flags. The coordinate TSV contains `cell_id` followed by `component_1`, `component_2`, and additional sequential components. Use a within-donor cell similarity reduction of the eligible population, such as native ATAC LSI or within-donor UMAP. Archive the reduction method and axis separately. Both sidecars must match the matrix cell IDs and order exactly.

## Run and verify

Use native R 4.4 with Monocle 3 and [Cicero for Monocle 3](https://cole-trapnell-lab.github.io/cicero-release/docs_m3/). The fixture used Cicero 1.3.9 from [official commit 495ef0d](https://github.com/cole-trapnell-lab/cicero-release/tree/495ef0da13cc9ffe55516bfd34f48b671ad55aba) and Monocle 3 1.3.7. The upstream source tarball SHA-256 was `d41628ccbfe763714e0d22362a1633a8602bbd07ae6edbad6b390195c97164a0`. Install the pinned source into an isolated R library when absent. Archive the tarball verification and package versions with the run.

```sh
/usr/local/bin/Rscript --vanilla cicero_fixture.R
/usr/local/bin/Rscript --vanilla cicero_offline.R check "$RECEIPT" "$RECEIPT_SHA256" "$ATTEMPT_DIR/input-check.rds"
/usr/local/bin/Rscript --vanilla cicero_offline.R run "$RECEIPT" "$RECEIPT_SHA256" "$ATTEMPT_DIR/cicero-candidate.rds"
```

Choose model and support thresholds before inspecting edges. The official defaults are 50 neighboring cells per aggregate, 500,000 bp windows, a 250,000 bp calibration constraint, and 100 sampled windows. The constraint must be at or below three quarters of the model window. Declare the minimum successful calibration count and maximum number of sampled windows based on expected coverage. The fixed polymer exponent is 0.75. Window exclusions, eligible cells and peaks, aggregate counts, calibration values and distance penalty are archived per donor.

The fixture runs two independent synthetic donors with 159 retained cells and 180 eligible shared peaks each. It checks the sparse matrix, peak and coordinate alignment, donor partitions and the archived edge scores against the full official `run_cicero` wrapper. It independently checks concordance, opposite direction, measured zero and missing validation edges. These are software checks. Native source runs still require the frozen count and coordinate artifacts and additional biological review.

## Output

Each donor is fit separately with official `make_cicero_cds`, `estimate_distance_parameter`, `generate_cicero_models` and `assemble_connections`. The archive keeps unscored model reconciliations as missing and preserves measured zero scores. It stores one entry for each unordered endpoint pair using the common peak IDs. The discovery set requires the predeclared minimum absolute score with consistent signs in every discovery donor. Held-out evidence reports numbers of concordant, opposite, measured below threshold and unscored donors for each discovery edge. Validation scores do not participate in discovery selection.

Keep candidates, logs, checksums and software receipts in an internal attempt directory outside the repository. The output retains scientific HOLD and is ineligible for release. Co-accessibility alone does not establish a physical contact, target gene or causal regulatory interaction.

## Independent native peak axes in GSE312129

HC2 and HC3 use different peak calls. Only 13 peak intervals match exactly in
the released matrices. A shared-axis discovery and validation run would therefore
lose nearly all observations. The separate `multisaid-cicero-library-v1` receipt
permits exactly one independent fit. It does not create a shared-axis result.
The original two-partition contract still requires matching peaks.

The [frozen protocol](cicero_hc_protocol.json) uses whole-skin controls as an
exploratory test of the software. The samples may differ in depth and composition.
A score from either library cannot establish a physical interaction. Neither the
candidate nor the sensitivity analysis is eligible for publication.

### Reproduce the inputs

Use Python 3.11 or later with NumPy, h5py, SciPy and scikit-learn. In an internal
working directory outside the checkout and the web root, preserve these files.

- Save the [ATAC manifest](https://skin-multisaid.com/data/20261204-atac-downstream-v1/release-manifest.json)
  as `atac.json`. Use its paths under that release for
  `native/human/GSE312129/{GSM}.h5ad`, `libraries/{GSM}/final_cells.tsv.gz` and
  `libraries/{GSM}/peaks.tsv.gz` for both accessions. Keep these relative paths.
- Under `geo/`, save the original filtered matrices
  [GSM9338165_HC2_filtered_feature_bc_matrix.h5](https://ftp.ncbi.nlm.nih.gov/geo/samples/GSM9338nnn/GSM9338165/suppl/GSM9338165_HC2_filtered_feature_bc_matrix.h5)
  and [GSM9338167_HC3_filtered_feature_bc_matrix.h5](https://ftp.ncbi.nlm.nih.gov/geo/samples/GSM9338nnn/GSM9338167/suppl/GSM9338167_HC3_filtered_feature_bc_matrix.h5).
- Save the [chromosome catalog](https://skin-multisaid.com/api/review/atac/catalog)
  as `catalog.json`. The R reader checks all 24 primary nuclear chromosome lengths.

The preparer verifies the frozen hashes, peak order, retained barcodes, complete
sparse count block, per-cell totals and QC. [Cell Ranger ARC](https://www.10xgenomics.com/support/cn/software/cell-ranger-arc/2.0/algorithms-overview/algorithms-overview)
peak counts represent insertions. Each library gets its own binary TF-IDF
transform, truncated SVD and standardized components 2 through 30. No label,
other library or shared study embedding enters that fit. The prepared H5AD is
a restricted CSR input to the R reader. The original archive remains intact.

From `multisaid-web`, set `WORK` to that internal directory. Keep the pinned
Cicero installation in `R_LIBS` and use native R 4.4. Save checksums immediately
after each verified stage. Every output path must be new.

```sh
set -eu
export VECLIB_MAXIMUM_THREADS=1 OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1
python3 -m unittest downstream.test_cicero_hc_inputs
/usr/local/bin/Rscript --vanilla downstream/cicero_fixture.R
/usr/local/bin/Rscript --vanilla downstream/cicero_hc_fixture.R
for sample in HC2 HC3; do
    dest="$WORK/$sample"
    python3 downstream/cicero_hc_inputs.py "$WORK" "$WORK/catalog.json" "$sample" "$dest"
    shasum -a 256 "$dest/receipt.json" > "$dest/receipt.sha256"
    pin=$(cut -d' ' -f1 "$dest/receipt.sha256")
    /usr/local/bin/Rscript --vanilla downstream/cicero_offline.R check "$dest/receipt.json" "$pin" "$dest/preflight.rds"
    /usr/local/bin/Rscript --vanilla downstream/cicero_offline.R run "$dest/receipt.json" "$pin" "$dest/candidate.rds" --indexed
    shasum -a 256 "$dest/candidate.rds" > "$dest/candidate.sha256"
    result=$(cut -d' ' -f1 "$dest/candidate.sha256")
    /usr/local/bin/Rscript --vanilla downstream/cicero_hc_verify.R "$dest/candidate.rds" "$result"
done
/usr/local/bin/Rscript --vanilla downstream/cicero_hc_readback.R \
    "$WORK/HC2/candidate.rds" "$(cut -d' ' -f1 "$WORK/HC2/candidate.sha256")" \
    "$WORK/HC3/candidate.rds" "$(cut -d' ' -f1 "$WORK/HC3/candidate.sha256")" "$WORK/sensitivity"
```

### Verification and interpretation

`--indexed` retains Cicero's aggregation, distance calibration and connection
assembly. The optional window calculation pre-indexes eligible endpoints and fits
the same distance-penalized graphical LASSO using the recorded window, cap and
polymer exponent. The standard mode uses the upstream generator. A peak endpoint
can lie inside a window while the midpoint lies outside it. A pair beyond the
midpoint limit is excluded and counted only after verifying both endpoints against
an actual fitted window. An unexplained pair fails the run.

The synthetic test compares both implementations. The native verifier rebuilds
aggregates and checks the first 10 Mb on chr1, chr3 and chr8 against upstream
`generate_cicero_models` and `assemble_connections` at the fitted penalty.
The sensitivity reader rechecks the input and output identities, calibration,
model support and every scored pair. Its mapping uses unique pairs with at least
80% reciprocal overlap. The HC2 selection threshold is absolute score 0.1.
The HC3 lookup separates same sign, opposite sign, below threshold, unavailable
score and unmapped endpoint. Exact coordinate matches are counted separately.
Missing data never count as measured zero. The two libraries cannot provide
independent evidence of a replicated biological effect.

## Within-library sensitivity to insertion depth

[Protocol and amendment](cicero_depth.json) · Internal verification only · Scientific HOLD

The two control libraries had different distributions of peak insertions. This
check compares the same cells within each library at the original depth and at
1,000 nuclear peak insertions per cell. Only cells with at least 1,000 such
insertions are included. Two seeded draws sample without replacement from the
insertion counts. No reads are realigned. The procedure does not preserve mate
relationships. Each arm recomputes peak eligibility, LSI, cell aggregates,
calibration and scores. The two donors retain their separate peak definitions.

The first HC2 draw yielded 91 satisfactory calibration windows in 500 attempts.
That attempt stopped before scoring. We increased the maximum attempts to 2,000
for all six runs and retained the requirement of 100 successful calibrations.
The original and repeated input matrices, coordinate files and sidecars matched
byte for byte.

| Library | Eligible cells | Full-depth pairs at absolute score ≥ 0.1 | Same direction at ≥ 0.1 in draw 1 | Draw 2 | Both draws |
| --- | ---: | ---: | ---: | ---: | ---: |
| HC2 | 3,030 | 42,820 | 174 | 118 | 24 |
| HC3 | 3,581 | 9,111 | 609 | 581 | 247 |

Many pairs disappear as peaks lose support. The output distinguishes missing
pairs, pairs without a score, measured zeros, nonzero scores below threshold,
and scores reaching the threshold with the same or opposite sign. These results
show sensitivity to insertion depth in whole skin. They cannot establish
biological replication or support the release of individual links.

The independent upstream checks covered 348 windows and 16,457 pair comparisons
across the six fits, including repeated loci and unscored pairs. Missing values
agreed and the maximum absolute difference among scored pairs was zero. Two
complete report runs yielded identical tables and receipts.

### Reproduce the depth checks

From `multisaid-web`, use the archived `HC2` and `HC3` input directories from
the independent analysis above. The protocol pins both original receipts. Use
the same numerical libraries and native R environment. Keep inputs, outputs and
logs outside the checkout and web root.

```sh
set -eu
export VECLIB_MAXIMUM_THREADS=1 OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1
depth="$WORK/depth"
python3 -m unittest downstream.test_cicero_depth downstream.test_cicero_hc_inputs
for sample in HC2 HC3; do
    python3 downstream/cicero_depth.py "$WORK/$sample" "$depth"
done
python3 downstream/cicero_depth_verify.py "$WORK" "$depth"
for sample in HC2 HC3; do
    for arm in thin1 thin2 full; do
        dest="$depth/$sample/$arm"
        pin=$(shasum -a 256 "$dest/receipt.json" | cut -d' ' -f1)
        for mode in check run; do
            /usr/local/bin/Rscript --vanilla downstream/cicero_offline.R "$mode" "$dest/receipt.json" "$pin" "$dest/$mode.rds" --indexed
        done
        shasum -a 256 "$dest/run.rds" > "$dest/run.sha256"
        /usr/local/bin/Rscript --vanilla downstream/cicero_hc_verify.R "$dest/run.rds" "$(cut -d' ' -f1 "$dest/run.sha256")"
    done
done
/usr/local/bin/Rscript --vanilla downstream/cicero_depth_readback.R "$depth" "$WORK/depth-report" "$WORK"
```

## Candidate cell populations

The [population protocol](cicero_populations.json) keeps the two control libraries
separate. Under the existing minimum of 500 eligible nuclei per donor, two
named groups qualified in both donors. These are provisional labels from the
paired RNA analysis. Use only `external_source=paired_RNA_candidate` with the
specified `external_label`. Exclude unresolved and fallback labels. Retain
the original counts and native peak axis, and recompute peak support, LSI,
aggregation and model calibration for each group in each donor.

The smaller peak sets can require more attempts to sample eligible calibration
windows. The cap is 10,000 attempts. The original minimum of 100 successful
calibrations, all other thresholds and the seed are unchanged. The calibration
cap and group labels were fixed before scoring. These fits use all qualifying
counts, so insertion depth and library-specific peak calling can affect the
comparison. The 80% reciprocal endpoint match is a coordinate sensitivity
check. Only 13 of the 39,781 endpoint matches have identical native boundaries.

Start with the two original whole-skin input folders and the frozen release
inputs above. Use a new output directory for each run. Keep the candidate
matrices and all derived results outside the web root and Git.

```sh
set -eu
export VECLIB_MAXIMUM_THREADS=1 OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1
for group in Fibroblast Keratinocyte; do
    for donor in HC2 HC3; do
        dest="$OUT/$group/$donor"
        python3 downstream/cicero_hc_inputs.py "$WORK" "$WORK/catalog.json" "$donor" "$dest" --population "$group"
        shasum -a 256 "$dest/receipt.json" > "$dest/receipt.sha256"
    done
done
python3 downstream/cicero_population_verify.py "$WORK" "$OUT"
for group in Fibroblast Keratinocyte; do
    pair="$OUT/$group"
    for donor in HC2 HC3; do
        dest="$pair/$donor"
        pin=$(cut -d' ' -f1 "$dest/receipt.sha256")
        /usr/local/bin/Rscript --vanilla downstream/cicero_offline.R run "$dest/receipt.json" "$pin" "$dest/candidate.rds" --indexed
        shasum -a 256 "$dest/candidate.rds" > "$dest/candidate.sha256"
        /usr/local/bin/Rscript --vanilla downstream/cicero_hc_verify.R "$dest/candidate.rds" "$(cut -d' ' -f1 "$dest/candidate.sha256")"
    done
    /usr/local/bin/Rscript --vanilla downstream/cicero_hc_readback.R \
        "$pair/HC2/candidate.rds" "$(cut -d' ' -f1 "$pair/HC2/candidate.sha256")" \
        "$pair/HC3/candidate.rds" "$(cut -d' ' -f1 "$pair/HC3/candidate.sha256")" "$pair/sensitivity" "$group"
done
```

The independent input check reconstructs each ordered cell subset from the
paired annotation records and the pinned whole-skin parent. It checks all
insertions, peak coordinates, cell identities and metadata, peak support and
the order and scaling of the 29 coordinate columns. The comparison checks the
requested population and its frozen protocol on both sides. Mixed-group and
whole-skin versus subgroup comparisons are rejected.

### Verification on 15 December 2026

All four models reached 100 successful calibration samples. The input readback
confirmed all 4,730 selected nuclei and their complete count rows. Tests rejected
a changed insertion even after the local checksum was updated, a substituted
group label and an incorrect population in the comparison command. Running the
original whole-skin comparison reproduced its original receipt byte for byte.

| Provisional group | HC2 nuclei | HC3 nuclei | HC2 supported peaks | HC3 supported peaks | Upstream windows checked | Pairs checked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Fibroblast | 1,729 | 1,029 | 32,139 | 5,472 | 99 | 3,583 |
| Keratinocyte | 951 | 1,021 | 5,512 | 3,749 | 58 | 241 |

The first 10 Mb of chr1, chr3 and chr8 contributed 3,824 pairs in these upstream
checks. All finite scores agreed exactly, and 101 unscored entries agreed.
An independent interval sweep reproduced all 39,781 matches and a separate
classifier reproduced the disposition of every HC2 pair with an absolute score
of at least 0.1.

| Provisional group | HC2 pairs | Unmapped endpoint | Unscored in HC3 | Below threshold | Same sign at threshold | Opposite sign at threshold |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Fibroblast | 4,976 | 1,753 | 2,361 | 779 | 63 | 20 |
| Keratinocyte | 599 | 26 | 355 | 195 | 17 | 6 |

Both groups have substantial missing support. Independent donor validation on
a common feature axis with reviewed labels and comparable depth remains open.
All four candidates remain on scientific HOLD.

## Check deposited control fragments before recounting on shared peaks

The HC2 and HC3 native matrices exactly reproduce the corresponding GEO peak
counts across all retained cells. A separate check of the first megabase of
chr1 found a discrepancy in the HC3 fragments. This affects the proposed
shared-coordinate recount. The native Cicero fits used the deposited matrices.

Use the frozen inputs above and save bytes 0–1048575 inclusive from the
[HC2](https://ftp.ncbi.nlm.nih.gov/geo/samples/GSM9338nnn/GSM9338166/suppl/GSM9338166_HC2_atac_fragments.tsv.gz)
and [HC3](https://ftp.ncbi.nlm.nih.gov/geo/samples/GSM9338nnn/GSM9338168/suppl/GSM9338168_HC3_atac_fragments.tsv.gz)
files in `fragment_sources/GSM9338166.first` and `fragment_sources/GSM9338168.first`
under the input root. The command verifies both prefix hashes, the reference
FASTA identity and the complete native peak matrices against GEO. It counts
both reported cut coordinates once per retained fragment in each fully
contained half-open peak. It requires a record past the interval boundary.

```sh
python3 cicero_fragment_audit.py "$INPUTS"
```

| Control | Cells | Peaks | GEO matrix insertions | Recounted insertions | Differing cell–peak entries |
| --- | ---: | ---: | ---: | ---: | ---: |
| HC2 | 3,944 | 18 | 3,820 | 3,820 | 0 |
| HC3 | 5,397 | 18 | 3,180 | 5,243 | 1,034 |

The command prints a report and exits nonzero for the archived HC3 inputs.
All 1,034 differences were increases across 881 cells. There were no duplicate
retained fragments in this interval. The cause remains unresolved. Check the
original filtering, recovery and counting receipts before using these fragments
on shared coordinates. This partial check cannot establish genome-wide agreement
even for HC2. Both controls remain on scientific HOLD.

### ATAC v8 sample source checks

From `multisaid-web`, supply the paired RNA inputs described in
`paired_rna_readback.py`, the frozen `atac-GSE312129-source-fragments.json`
as `$INPUTS/fragment_sources/sources.json` and exactly the first 1,048,576
compressed bytes of each fragment file as `$INPUTS/fragment_sources/<ATAC GSM>.first`.

```sh
python3 -m downstream.atac_source_checks "$INPUTS" "$PAIRED_PROOF" \
  --count-root "$COUNTS" --native-root "$NATIVE_AUDITS" --verify-js shared_web/assets/atac-samples.js
```

Use the count directories from the [full fragment replay](chromvar_offline.md#verify-every-matrix-entry-and-score).
The SSc1 count root holds `counts/` and `recount.json`. Its `ssc2/`, `ssc3/`, `ssc8/` and
`ssc10/` children follow the same layout. The verification step checks the
pinned replay reports, source hashes, annotations and count matrices. Omit
`--verify-js` to generate the viewer snapshot. Without `--count-root`, only
the original regional snapshot can be generated.

Supply the 14 private, checksum-pinned JSON reports under `$NATIVE_AUDITS`
using lowercase library names. A mismatch also requires the independent
confirmation file, currently `hc3.pass`. The validator checks both matrix hashes,
the fragment hash, chromosome totals, retained and excluded groups, the original
chr1 window, and the five earlier retained-only replays. Only aggregate quality
checks are included in the viewer. Scientific interpretation remains on hold.

[Open the HC3 report](https://skin-multisaid.com/assays/accessibility/?dataset=human%3AGSE312129%3AGSM9338167&sourceNuclei=all#atac-input-checks)
and choose **Compare source checks across 14 libraries**. Change **Nuclei to compare**
to switch between retained, excluded and all nuclei in each filtered GEO matrix.
The selected group follows the library links.

MultiSAID matches GEO for every retained matrix. The separate recount uses both
recorded cut positions once per fragment and half-open native peaks. Across
70,520 nuclei, 13 libraries matched. HC3 differed in 6,846 of 6,847 nuclei.
Two implementations reproduced the discrepancy. Its cause is unresolved.
Shared regulatory elements use different coordinates and counting rules.

The TSV always covers all 14 libraries. Use `native_retained_*`, `native_all_*`
and `native_excluded_*` for complete counts. Higher and lower refer to recounted
entries compared with GEO. The original fields, including `fragmentCheck`,
describe the earlier chr1 window and five retained-only archive checks.
`nativeStatus` summarizes the new retained-nucleus comparison.

Run `node tools/check_atac_source_report.cjs` with Playwright and CHROME_PATH.
Pass a staged site directory for staging. Set SOURCE_RECORDS to a directory
of saved ATAC detail responses named by matrix accession with a .json
extension to exercise all 14 records and seven metadata mismatches offline.

## Rebuild and verify the shared regulatory-element matrix

From `multisaid-web/downstream`, use the [paired fragment replay inputs](paired_links.md#shared-element-replay-from-deposited-fragments)
and an empty private output path. The last argument selects SSc1 or SSc2.
The publicly available counts are summaries. The sparse matrices generated here
are private reconstructions from deposited fragment archives.

```sh
python3 cicero_shared_counts.py "$REFERENCE" "$FRAGMENTS" "$PROOF" "$INPUTS" \
  "$TABLE_DIRECTORY" "$PUBLIC_ATAC_JSON" "$PAGES" "$OUTPUT" SSc1
c++ -std=c++17 -O3 cicero_shared_verify.cpp -lz -o "$RUN/verify-ccre"
python3 cicero_shared_verify.py "$OUTPUT" "$MATRIX_RECEIPT_SHA256" "$FRAGMENTS" \
  "$REFERENCE/atac-GRCh38-ccre-expansion.json" "$RUN/verify-ccre" "$OUTPUT/verified.json"
```

Record the matrix receipt checksum printed by the builder before verification.
The builder checks all pilot RNA and ATAC observations, the paired denominator,
six library summaries and the 637 public region counts. It retains one sparse
cell-by-element count block per chromosome. The independent C++ reader parses the
original gzip stream, checks record order, support and retained duplicates, then
subtracts each endpoint from the relevant cell and element. It finds intervals by
their exclusive ends. Every recorded count must be consumed exactly, and every
endpoint in the common intervals must have an available count.

For SSc1, both readers agreed on 30,002,288 insertions in 19,072,128 nonzero
entries across 5,299 nuclei and 1,059,763 elements. The checker also rejected a
synthetic reassignment that preserved all cell and element totals. Reconstructing
these counts does not establish equality to every entry in the original internal
matrix. The library, provisional RNA labels and all subsequent fits remain on
scientific HOLD.

## Prepare and check the shared-coordinate models

Use the SHA-256 of `verified.json` reported by the independent checker. The
catalog is a saved response from `/api/review/atac/catalog`. Use a fresh
private output directory for each donor.

```sh
python3 cicero_shared_inputs.py "$OUTPUT" "$VERIFIED_PIN" "$INPUTS" "$CATALOG" "$FITS"
```

Check `support.json` before fitting. It records the provisional RNA population,
depth restrictions, retained cells and element support for every sampling arm.
Only passing arms have a receipt. For each such arm, use its recorded
`receipt_sha256` and keep all output private.

```sh
arm="$FITS/full"
Rscript --vanilla cicero_offline.R run "$arm/receipt.json" "$RECEIPT_PIN" "$arm/candidate.rds" --indexed
shasum -a 256 "$arm/candidate.rds"
Rscript --vanilla cicero_hc_verify.R "$arm/candidate.rds" "$CANDIDATE_PIN" --whole-genome
```

The last command rebuilds the aggregates and uses the upstream Cicero window
implementation at the fitted distance penalty. It checks the complete set of
unordered pairs, missingness and scores within 1e-12. Omit `--whole-genome` for
the smaller test on chromosomes 1, 3 and 8.

In SSc1, 1,125 of 1,301 provisional keratinocytes met the fixed requirements
of 1,000 insertions and 100 detected elements. At full depth 4,271 elements
occurred in at least 50 cells. The two fixed-depth runs retained 34 and 42
such elements, leaving 245 and 181 cells without support. Both failed
preflight. Keep those failures in the report. The full-depth candidate cannot
establish robustness to depth or replication across donors.

The SSc1 whole-genome check matched 2,058 successful upstream windows
and all 6,714 unordered pairs, including 65 unscored pairs. The maximum
absolute difference in the scored pairs was zero. This checks the indexed
window implementation at the fitted penalty on this input only.

### Second shared-axis replay on 16 December 2026

For SSc2 the two counting implementations agreed across 3,608 retained
cells, 1,059,763 elements, 13,480,928 nonzero entries and 21,903,703
insertions. The full-depth fit used 648 provisional keratinocytes and
2,123 supported elements. The whole-genome verification matched all 935
successful upstream windows and 1,388 pairs with maximum error zero.

At 1,000 insertions per cell, only three and one elements met the support
threshold in the respective runs. This left 498 and 597 cells without
support. Both reduced-depth fits failed preflight. Shared coordinates
permit comparison, but the two full-depth fits cannot establish depth
robustness. Keep the outputs on HOLD.

## Fit co-accessibility locally

Open [Cicero Fitting](https://skin-multisaid.com/assays/accessibility/?dataset=human%3AGSE312129%3AGSM9338143#cicero-fit).
Try the synthetic example or prepare one aggregate matrix per library.
The browser fits the model from aggregate accessibility values. It does
not use counts from the displayed sample. The user supplies the cell
grouping, normalization and calibrated penalty.

### Prepare the input

Download the R helper in **Prepare aggregates in R**. Use the normalized
result of `make_cicero_cds` and the penalties estimated for the same
library using `estimate_distance_parameter` with exponent 0.75.
Verify aggregate identities, mapping reference, filtering and calibration
coverage before fitting. For a 500 kb window with a 200-peak limit, run

```r
source("write_cicero_aggregates.R")
write_cicero_aggregates(cds,mean(penalties),"GRCh38","library.tsv")
```

The first TSV line contains `cicero-v1`, assembly, aggregate count,
even window width in bp, maximum peaks per window and distance penalty.
The second line contains `peak` and `aggregates`. Subsequent rows use
1-based inclusive IDs such as `chr1_101_200` and comma-separated
`index:value` entries in increasing 1-based aggregate order. Omitted
entries are zero. Keep the peak and aggregate order fixed.

The limits are 160 MiB, 100,000 peaks, 20,000 aggregates, 10 million
nonzero values and 100,000 distinct modeled pairs. For the covariance
calculation, the sum of squared window peak counts times the aggregate
count must be at most three billion. Split large inputs by chromosome
after calibrating the penalty. Keep the same aggregates and remove no
peaks within each chromosome. If splitting leaves empty aggregates, use
the full offline workflow.

### Interpret the results

The solver follows [Cicero 1.3.9](https://github.com/cole-trapnell-lab/cicero-release/tree/495ef0da13cc9ffe55516bfd34f48b671ad55aba)
and uses the convergence conventions of [glasso](https://github.com/cran/glasso/blob/master/src/glasso.f).
Windows advance by half their width. A peak participates when at least
one endpoint lies strictly inside the window. A model needs two peaks.
Windows exceeding the peak limit are skipped and counted. The solver
adds 0.0001 to each sample variance, fits a distance-penalized covariance
by coordinate descent and converts that covariance to correlations.
It averages repeated scores unless opposite signs occur, in which case
the pair receives `NA`. Measured zero remains distinct. The viewer drops
pairs whose midpoints are farther apart than one window and reports the
exclusion count. A failed fit cannot produce a partial export.

**Export filtered TSV** saves the visible selection across pages.
To compare complete runs, clear all filters, select **All scores**, and
use a minimum absolute score of zero before export. Use **Cicero Comparison**
with the same assembly and the 1-based format. Scores describe association
within one library. They cannot establish physical interactions or disease
effects.

### Verify local fitting

From `multisaid-web`, use Node 22+, native R with Cicero 1.3.9 and
Playwright with `CHROME_PATH`. The browser test fits the synthetic input,
checks the R helper, compares each pair with the official implementation
and imports the exported file into the comparison. Pass a staging web
directory as an optional argument. Use `DELAY_SAMPLE=1` to simulate delayed
and interrupted requests for other panels.

```sh
node tools/check_cicero_fit.cjs
node tools/check_cicero_browser.cjs
```

For either checksum-pinned native candidate verified above, save the
downloaded R helper and use a new private prefix outside the web root
and Git. The R step reconstructs aggregation from the original counts.
The Node step checks every unordered pair and every missing or zero score.

```sh
/usr/local/bin/Rscript --vanilla tools/check_cicero_aggregates.R "$FIT" "$FIT_SHA256" "$HELPER" "$PRIVATE_PREFIX"
node tools/check_cicero_fit.cjs "$PRIVATE_PREFIX.tsv" "$PRIVATE_PREFIX.expected"
```

The two private full-depth runs used 2,058 and 935 fitted windows.
All 6,714 and 1,388 pairs matched the native outputs within 1e-8, including
65 missing scores and 3,151 measured zeros. These are numerical checks.
The biological results remain on HOLD.

### Compare complete fits in one tab

Open [Cicero Fitting](https://skin-multisaid.com/assays/accessibility/?analysis=local#cicero-fit).
Fit one library and select **Use as first run**. Fit another library,
select **Use as second run**, then **Open Cicero Comparison** and **Compare runs**.
For a demonstration, use **Try synthetic example** and **Try second example**.
The comparison retains complete runs when the fitting table is filtered or
cleared. Clear the comparison to release all runs. A TSV can replace either
run. Confirm the assembly and origin yourself for unlabelled files.

Run `node tools/check_cicero_handoff.cjs` with Playwright and `CHROME_PATH`.
For private validation, pass a staging root and point `CICERO_NATIVE` at
the directory containing the two aggregate and reference pairs with
prefixes `s1` and `s2`. The test disables networking before loading the
private files. The two runs yielded 6,876 distinct peak pairs. Each pair's
category and available scores matched the native references at the
default 0.1 threshold. This check leaves the scientific hold in place.

### Compare multiple libraries

Open [Cicero Comparison](https://skin-multisaid.com/assays/accessibility/?analysis=local#coaccessibility)
and choose **Try three runs**. For local results, use **Add TSV runs** to
select multiple files or **Add as next run** in the fitting panel to keep
a complete fit in the comparison. Both actions fill the first empty slot.
Remove a run to correct the input list, then compare again.

Use 2–32 distinct libraries with comparable processing and the same genome
assembly. The limit per file is 32 MiB and 400,000 rows. The combined limit
is 1,000,000 pair entries after removing identical duplicates within each run.
An alert identifies runs with exactly the same pairs and scores. Confirm
library identities before interpreting agreement.

The default comparison matches exact coordinates in either order. **Minimum runs
present** counts reported rows, including unscored rows. Select all runs to
restrict the table to their intersection. The comparison uses this priority.

1. A missing pair has no record in one or more runs.
2. A reported pair with an unavailable score in any run is unscored.
3. A measured zero in any run takes precedence over the cutoff.
4. A pair falls below the cutoff if any absolute score is smaller.
5. The remaining pairs have matching signs or mixed signs across runs.

With three or more runs, choose **Minimum same-sign runs** to find support
in a subset. This optional filter counts positive and negative scores separately.
A score contributes only when nonzero and at or above the absolute cutoff.
Absent rows, unscored rows and zeros contribute to neither count.
A minimum of two with scores 0.4, −0.5 and 0.2 at a cutoff of 0.1 gives two
positive runs and one negative run. **Opposing score present** includes that
pair. **No opposing score** excludes it. **Either sign** accepts the threshold
in either direction. The positive and negative filters can both include a pair
when enough runs support each direction.

The original all-run comparison label remains visible. For example, an absent
run still yields a missing label even if three other runs agree. With the
filter active, the TSV adds the selected minimum and direction and both sign
counts. Turning it off restores the original export layout. Count each input
once and check the repeated-file warning. Runs from the same donor cannot
provide independent evidence across donors.

The TSV includes all filtered rows across pages in zero-based, half-open
coordinates. For three or more runs it adds the number present and one
score per numbered run in the displayed order. Keep the run order with
the download. Filenames stay out of the export. A sign comparison is
descriptive and does not test replication or a disease effect.

Run `node tools/check_cicero_cohort.cjs` with CHROME_PATH and playwright-core.
Pass a staged root to include the combined capacity checks. For private
validation set CICERO_TRIO to a directory containing s1.tsv, s2.tsv and
s3.tsv with the native BED0 reference tables from the three provisional
fits. The script requires offline staging for these inputs. The independent
reference join yielded 12,057 unique pairs, including 1,162 present in all
three runs. This is a computational check. All three fits remain on HOLD.

### Compare shifted peak boundaries

Choose **Try shifted peaks** or compare two saved fits or TSV files. Under
**Peak matching**, choose 80% or 90% reciprocal overlap. For each endpoint,
the overlap must cover at least that percentage of both peaks on the same
chromosome. Each peak must have exactly one qualifying partner in both
directions. The check uses all distinct peaks in the supplied pair tables
before applying display filters. Removing rows before import can change
which matches qualify.

A matched pair is **Exact** or **Shifted**. Multiple candidates on either
side make the mapping **Ambiguous**, even when one candidate is exact.
**No peak match** means at least one endpoint lacks a qualifying partner.
**Pair absent** means both endpoints map uniquely but the other table
does not report that pair. Unmatched observations remain separate. The
TSV preserves both native coordinate pairs, the threshold, original scores
and mapping status. Search works on either coordinate pair.

Use this as a sensitivity check. The calculation does not refit models
or establish that two peaks regulate the same gene. Switch back to
**Exact boundaries** to recover the original comparison.

Run `node tools/check_cicero_overlap.cjs` with CHROME_PATH and playwright-core.
Supply an optional staged site root for offline checks. For independent
verification, place two unique BED0 pair tables in a private directory as
`first.tsv` and `second.tsv` with columns `peak1`, `peak2`, `coaccess`.
Run `Rscript --vanilla tools/check_cicero_overlap.R "$PRIVATE"` with
GenomicRanges, then set `CICERO_OVERLAP="$PRIVATE"` for the staged test.
Use a fresh directory for each run. Private inputs require offline staging.

### Check retention across runs

Open **Cicero Comparison**, choose **Add TSV runs** or save fits in the
same tab, then select **Pair retention across runs**. Choose the assembly,
coordinate convention and reference run. Use **Check retention** directly.
The ordinary comparison and its display filters are independent. **Try
depth example** uses three synthetic inputs.

For a depth check, use the full run as reference and two reduced-depth runs
on exactly the same cells. Include the complete score tables for the same
region and assembly. The tool reads existing results. It cannot verify how
cells were selected or how reads were sampled. Keep sample identity, depth,
seeds and preprocessing in a separate record.

The denominator contains every unique reference pair with a nonzero score
whose absolute value reaches the threshold. Endpoints match exactly in
either order. Each target classifies a pair as absent, unscored, measured
zero, below cutoff, opposite sign or retained. Retention requires a nonzero
target score at or above the absolute cutoff with the reference sign.
The overall count requires retention in every target. A zero denominator
yields an undefined percentage. Agreement describes the supplied runs and
cannot establish physical interactions or donor independence.

**Export retention summary** gives counts by target. **Export reference
pairs** gives both 0-based, end-exclusive intervals, the reference score,
the number of retaining targets, an all-target indicator and each target's
score and status. Absent and unscored pairs both have NA scores and separate
statuses. Run numbers follow the displayed order. Filenames stay in the tab.

The reader handles 2–32 runs, up to 1 million data rows and 96 MiB per file,
256 MiB combined and up to 200,000 qualifying reference pairs. For larger
inputs, split every run by the same chromosomes and sum counts across the
disjoint partitions before calculating percentages. Use a desktop for large
files.

Run `node --test tools/test_cicero_retention.cjs` from multisaid-web. With
CHROME_PATH and playwright-core, run `node tools/check_cicero_retention.cjs`
against production, or append a staged site root. Optional CICERO_RETENTION
fixtures are accepted only with a staged root. The offline verifier reads
HC2 and HC3 directories with full.tsv, thin1.tsv and thin2.tsv in BED0
format and expected.tsv from the independent depth comparison.

### Screening additional paired libraries

Run this private check from the downstream directory with the same manifest,
GEO matrices and reference inventory used for shared-element reconstruction.
Place the 14 checksum-matched `libraries/<accession>/final_cells.tsv.gz`
tables under `$INPUTS`. Use a fresh output path outside the web root.

```sh
python3 cicero_cohort_audit.py "$INPUTS" "$PROOF" \
  "$REFERENCE/atac-GRCh38-ccre-expansion.json" "$RUN/cohort-screen.json"
```

The report matches candidate cell identities to the paired RNA quality
filter. It counts the overlap separately so the original ATAC selection
remains reproducible. A sufficient candidate count still requires checking
insertion depth, supported elements and coverage after thinning.

The first two libraries retain their original protocol and checksums.
The [extension](cicero_cohort_protocol.json) pins that protocol and lists
the remaining libraries. Use the donor name in the final argument of
`cicero_shared_counts.py`. The verifier checks the donor, accession and
protocol together. HC3 is excluded from fitting pending fragment
reconciliation. SSc7 has only 36 provisional keratinocytes, below the
500-cell threshold. Keep the audit and all donor results on scientific hold.

## Check paired cell labels against native accessibility

Run this private check from `multisaid-web` with the pinned native inputs,
the four GSE312129 reports from `scientific-validation-20261124`, and the
cCRE expansion report. Choose a new output path outside the public tree.

```sh
python3 downstream/paired_label_readback.py "$WORK" "$REPORTS" \
    "$REPORTS/atac-GRCh38-ccre-expansion.json" "$PRIVATE/label-check.json"
```

The verifier checks all 14 libraries against GEO, including the producer,
barcodes, peak coordinates and insertion counts. It rebuilds the RNA QC
mask and checks the stored paired candidates against the reference support
thresholds, native parent and child paths, and archived totals. It preserves
abstentions at both levels and counts alternate assignments separately.
It does not rerun the original RNA classifier. The cCRE and native peak
matrices have distinct hashes and share the ordered cell axis.

The archival check repeats the COL1A2, ESRP1 and VWF comparisons at 2,
10 and 50 kb on either side of each recorded transcription start site.
It requires a peak and 30 called cells per group. It checks every local
count, depth, enrichment, omission and summary. This includes HC3 solely
to reproduce the archived results. Its fragment discrepancy remains open.

The exploratory check excludes HC3. Within each other library, compare
each supported broad label with other called labels and each subtype
with called siblings. Require 30 cells on each side. Within each label
path, sort cells by the SHA-256 of the prefixed barcode and alternate
between halves. Fit two unit centroids on binary, L2-normalized peak
profiles from one half. Rank the other half by the difference in cosine
similarities, then exchange halves. Report both tie-adjusted AUROCs and
a depth-only comparison oriented by the training means.

These scores describe separation of provisional labels within a donor.
Depth can still confound the comparison. Sparse subtypes, cross-donor
generalization and biological identity require separate evidence.
Keep the report on scientific hold. It contains no cell identifiers.

## Compare provisional labels across libraries

Run the private cross-library check after the paired label readback. Use the
same pinned native matrices, label tables, paired expression proof and
reference audit. The matching readback is required. Keep both reports outside
the public site.

```sh
python3 downstream/paired_label_transfer.py "$WORK" "$REPORTS" \
    "$PRIVATE/label-check.json" "$PRIVATE/transfer.json"
```

The analysis excludes HC3 because of the source discrepancy. It checks both
directions of each remaining pair at 80% and 90% reciprocal overlap of
autosomal, X and Y peaks. Exact coordinate matches are counted separately.
Each native axis must contain disjoint intervals within chromosomes. A
reciprocal majority contains the first interval's midpoint and can match only
one interval on the other axis. Counts come from the respective native peaks.
The matched intervals may cover different bases.

Use binary L2-normalized profiles on matched peaks. Exclude cells with no
accessible peak on that axis. Within each library require 30 target and 30
other called cells after projection. Compare broad calls to other broad calls
and subtypes only to called siblings. Record unavailable comparisons. Train
two unit centroids in the first library and rank cells in the other by the
difference in cosine similarity. The depth-only baseline uses native peak
insertion totals oriented by the training group means. Ties receive half credit.

For the sensitivity analysis compute AUROC within each doubling of test-cell
depth. Retain bands with at least five cells on each side and weight each
by its smaller group count. Report missing support as null. Shared donors,
repeated labels and overlapping regions make the results dependent. This
check measures discrimination of provisional calls, without establishing
cell identity or validating a disease effect. The report contains aggregate
comparisons only and stays on scientific HOLD.

## Compare labels on a local pair of libraries

Open [Cell Label Comparison](https://skin-multisaid.com/assays/accessibility/?analysis=local#label-transfer).
Choose **Try synthetic example** or supply two TSV files and choose
**Compare labels**. Under **File format, examples and methods**, download both
examples to inspect the input format. The browser keeps the files in memory
and downloads aggregate scores only.

- Use one library per file, the same assembly, comparable processing and
  consistent names for the groups and subtypes. Omit cells without a group.
  Leave the subtype field empty for cells without a subtype.
- The first line contains `assembly` and the assembly name. Example files
  carry a third field identifying synthetic data.
- Line two begins with `peaks`, followed by tab-separated intervals such as
  `chr1:100-200`. Use zero-based starts, exclusive ends and disjoint
  intervals on autosomes, X or Y. The two lists can differ.
- The next line has five tab-separated column names in this order.
  `cell`, `group`, `subtype`, `depth`, `open_peaks`. Use a unique cell ID,
  the original positive integer peak insertion total and the increasing
  comma-separated indices of peaks accessible in that cell. Number peaks
  from 1 in input order. An empty list contributes to the excluded count.

The public comparison uses the cross-library method above on the supplied
labels. It reports paths present in either file, including those with
insufficient support. It cannot verify the source, independence or biological
identity of uploaded samples. **Export all TSV** retains both directions,
support counts and both depth comparisons regardless of filters. A missing
score is NA.

From multisaid-web, run `node --test tools/check_label_transfer_math.cjs`.
With CHROME_PATH and playwright-core, run `node tools/check_label_transfer.cjs`
and `node tools/check_atac_local_browser.cjs` with an optional staged root.
Private validation requires offline staging. Set LABEL_REFERENCE to a
directory with left.tsv, right.tsv and expected.json, the corresponding
pair record from the private checker. Keep all study inputs outside the
public build and uncommitted.
