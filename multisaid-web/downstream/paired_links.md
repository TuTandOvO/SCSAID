# GSE312129 whole-skin cis-association pilot

> MultiSAID retired the browser workflows below on 18 December 2026. Their instructions and browser tests describe revision `1f3b015`. The offline verification routines remain in `tools/offline/`.

This internal, exploratory view pairs cCRE insertion counts with gene expression from the same RNA-QC-passing nuclei. The independent observations are 10 systemic sclerosis donors and four healthy donors. A donor contributes a single whole-skin pseudobulk, across the same cells in both assays. There are 39,493 passing cells from an original 56,853 matched ATAC nuclei. Donor contributions range from 192 to 5,229 cells. Tissue composition, particularly differences in fibroblast and keratinocyte abundance, can influence these estimates.

| Gene | Tested cCREs | Positive associations at global BH < 0.05 | Negative associations at global BH < 0.05 |
| --- | ---: | ---: | ---: |
| COL1A1 | 154 | 6 | 0 |
| COL1A2 | 101 | 10 | 0 |
| KRT14 | 102 | 1 | 0 |

The 17 associations passing BH retain their direction in every leave-one-donor-out fit. At COL1A2, EH38E3786430 has adjusted rank correlation 0.926 and BH 0.01785. All thresholds apply to this three-gene panel. No independent cohort was tested. Peak–gene associations can motivate experimental validation of regulation.

## Study design and units

The fixed panel was COL1A1 (ENSG00000108821), COL1A2 (ENSG00000164692) and KRT14 (ENSG00000186847). Every common GRCh38 cCRE with midpoint within 50,000 bp of a GENCODE v50 gene-level TSS was considered. Display coordinates are 0-based, half-open. Signed midpoint distance uses the transcript direction of the gene. The 357 eligible intervals had nonzero accessibility and the gene had nonzero expression in at least eight donors, with nonconstant rank residuals. Zero values remain observations when calculating correlations.

RNA expression is the natural logarithm of one plus the gene's UMI count per million whole-transcriptome UMIs. ATAC accessibility uses the natural logarithm of one plus local insertion counts per million insertions assigned to all common cCREs. Both denominators are pooled across the same QC-selected cells from each donor. Correlation uses average ranks for ties and subtracts condition-specific rank means from both vectors before estimating their Pearson correlation. The null uses 9,999 RNA permutations within condition, seed 20261203. P values are two-sided with the observed arrangement included by the plus-one correction. BH is applied once over all 357 tests. Every leave-one-donor-out estimate reranks and readjusts for condition.

## Reproduction and provenance

The HPC input root is `/gpfsdata/home/renyixiang/multiSAID`. The three-gene build verifies the historical donor map, GENCODE GTF, common cCRE metadata, and the paired RNA and ATAC matrix checksums. The donor map is in `cjh/ATAC/20261203_110156_CST_ATAC_GSE312129_DA_lypdmv/donors.tsv`, the matrices under `cjh/ATAC/common_grch38_ccres_20261124_v2/results/` and `cjh/ATAC/GSE312129_scsaid_paired_annotation_20261124_v1/paired_expression/`.

From a new result directory, run the following on an LSF compute node with Python, h5py, NumPy, SciPy and statsmodels. Keep stdout and stderr.

```bash
python paired_links_build.py "$PROJECT_DATA_ROOT" paired_links.json
python paired_links_verify.py "$PROJECT_DATA_ROOT" .
```

LSF job 472640 generated the frozen JSON. Job 472642 independently verified the original filtered 10x RNA counts for all three genes, complete RNA depth, and a common cCRE count and ATAC library depth for one donor of each condition. It also recomputed all 357 statistics, within-group permutation P values, BH adjustments and donor omission ranges. Both jobs completed. The read-only API pins the SHA256 of the validated JSON on first load. The run's scripts, logs and hashes are archived under `/gpfsdata/home/renyixiang/multiSAID/cjh/ATAC/20261203_214911_CST_ATAC_CHIP_CUT_downstream_9569b1/paired_links_a1` and `/gpfsdata/home/renyixiang/multiSAID/cjh/log/20261203_214911_CST_ATAC_CHIP_CUT_downstream_9569b1/paired_links/`.

## Expanded-panel candidate

Run the expansion offline on the processing cluster. Before opening paired results, archive a tab-separated panel with headers `symbol` and `ensembl_id`, the biological rationale and its SHA-256. Use unique, unversioned GENCODE v50 stable gene IDs for 4–32 genes, including the original three. Freeze the checksum of `cjh/ATAC/common_grch38_ccres_20261124_v2/reference/reference.json` independently from the analysis run. The builder verifies this receipt, the cCRE coordinate table it identifies and the original RNA and ATAC freeze against their pinned checksums. Use Python 3.9+, NumPy, h5py and SciPy 1.11 or newer for independent BH validation.

```sh
args=(--panel "$FROZEN_PANEL" --panel-sha256 "$PANEL_SHA256" --reference-sha256 "$CCRE_RECEIPT_SHA256")
candidate="$ATTEMPT_DIR/paired-links-expanded-candidate.json"
python paired_links_expand.py build "$PROJECT_DATA_ROOT" "$candidate" "${args[@]}" > "$ATTEMPT_DIR/build.log"
python paired_links_expand.py validate "$PROJECT_DATA_ROOT" "$candidate" "${args[@]}" > "$ATTEMPT_DIR/validation.log"
```

The builder uses the original 14 donors and 39,493 RNA-QC-passing paired cells. It tests a shared cCRE separately against each eligible gene within 50 kb of its midpoint and applies BH over the entire eligible expanded family. The independent readback recomputes every eligibility decision, partial rank correlation, permutation P value, omission range and BH adjustment, and verifies all panel RNA counts and a cCRE per gene against one native donor in each condition arm. Archive the checksum, frozen panel and rationale, environment, commands and both logs with the candidate in an internal attempt directory outside the repository.

The candidate has separate assay metadata, retains scientific HOLD and contains internal donor counts. The pinned three-gene endpoint continues to consume the separately validated pilot. The expanded run reuses the same cohort and has the same whole-skin composition limitation. Within-cell-type analysis or an independent cohort is required to assess whether the associations replicate.

## Independent RNA and common cCRE readback

The [eight-gene viewer](https://skin-multisaid.com/cross-omics/research/?mode=rna-atac)
uses the [aggregate release](https://skin-multisaid.com/data/assay-supplement/20261214-v1/atac.json).
It contains 637 tests. The public table has no individual donor counts. Its
BH adjustment can be checked from the published P values. Verifying its input
counts requires the original matrices.

Use Python 3.11+, h5py, NumPy, SciPy and scikit-learn with
`paired_rna_readback.py`. Keep all input matrices and the report outside the
web root. Use the frozen pairing receipt at
`$PROJECT_DATA_ROOT/cjh/ATAC/GSE312129_scsaid_paired_annotation_20261124_v1/paired_expression/summary.json`
or its checksum-identical copy in
`docs/scientific-validation-20261124/atac-GSE312129-paired-expression.json`.
The receipt identifies the input SHA-256 values. Under `$INPUTS`, put the
[release](https://skin-multisaid.com/data/20261204-atac-downstream-v1/release-manifest.json)
ATAC matrices in `native/human/GSE312129/{GSM}.h5ad` and the original
[GEO](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE312129) filtered
feature matrices in `geo/` using their exact deposited basenames.

```sh
python3 paired_rna_readback.py "$INPUTS" "$RECEIPT" --sample GSM9338155 --sample GSM9338165 --sample GSM9338167
python3 paired_rna_readback.py "$INPUTS" "$RECEIPT" > "$ATTEMPT_DIR/rna-inputs.json"
```

The diagnostic command limits the check to explicitly named libraries.
The full command requires 14 libraries and compares all retained peak counts
by barcode against GEO. It reconstructs the RNA eligibility mask from the
original expression features. The floors are 500 UMIs and 200 detected genes,
with mitochondrial counts strictly below 15% of total UMIs. The receipt checks
retained and passing counts and both RNA medians. A passing input check alone
does not compare the candidate's pseudobulks.

After running the expanded-panel statistical validation, use the internal
candidate, pinned donor map and public aggregate to compare all 14 donors.
The absolute common matrix paths in the donor map must be available.

```sh
python3 paired_rna_readback.py "$INPUTS" "$RECEIPT" --candidate "$candidate" \
  --donor-map "$PROJECT_DATA_ROOT/cjh/ATAC/20261203_110156_CST_ATAC_GSE312129_DA_lypdmv/donors.tsv" \
  --aggregate "$PUBLIC_ATAC_JSON" > "$ATTEMPT_DIR/paired-counts.json"
```

This mode checks all eight RNA totals and the whole-transcriptome denominator
per donor. It uses the same independently reconstructed mask to sum each
published common cCRE and the full common insertion denominator. It compares
the coordinates, estimates, P values, FDR and omission ranges with the
published table. The report contains counts of qualifying cells and hashes.
Donor measurements stay internal. The fragment discrepancy in
[HC3](cicero_offline.md#check-deposited-control-fragments-before-recounting-on-shared-peaks)
remains a separate provenance question. The analysis retains scientific HOLD.

## Replay from the archived donor tables

The three-gene pilot can also be checked locally using the published tables.
Use the original compressed files from
`20261204-atac-downstream-v1/paired/GSE312129/` in one directory.
Keep their names `associations.tsv.gz`, `donor-design.tsv.gz` and
`donor-values.tsv.gz`. The second input is the published eight-gene
`20261214-v1/atac.json`. All four checksums are pinned.

```sh
python3 paired_pilot_replay.py "$TABLE_DIRECTORY" "$PUBLIC_ATAC_JSON"
```

The replay uses the 14 donors in release order. It verifies both normalized
measurements, reranks after each omission, repeats 9,999 within-condition
permutations and adjusts the 357 pilot tests together. Shared raw statistics
must match the larger panel. The two panels use distinct adjustment families.
The output reports aggregate discrepancies. This check starts from archived
donor summaries and leaves the source count and scientific reviews open.

## Inspect one donor omission

In the detailed GSE312129 sample view, open **Paired RNA and ATAC** and
choose **View donor plot** for a three-gene pilot result. **Donors in the
fit** switches between the full cohort and an estimate excluding one donor.
An open circle marks the omitted measurement, which remains visible for
context. The TSV includes all 14 omissions with the number of remaining
nuclei, the full estimate, the refitted estimate and their signed difference.
The chart exports preserve the current selection.

The browser reconstructs ranks from the count fractions and centers them
within condition after each omission. It checks the identities, denominators,
normalization, full estimate and omission range before rendering. Each row
is a sensitivity check on the same cohort. The original permutation P value
and FDR apply only to the full fit. Aggregate-only deployments retain their
existing summary view.

From `multisaid-web`, run `node tools/check_atac_donor_fit.cjs` with
`playwright-core` and `CHROME_PATH` to verify the production example against
the published log values. Pass a staging web root as the first argument to
include delayed requests, cancellation, an invalid denominator and retry.

## Shared-element replay from deposited fragments

Use the original GEO fragment archive, the paired RNA input tree above,
the pilot tables and the eight-gene JSON. Run from `multisaid-web/downstream`
with h5py, NumPy, SciPy and PyArrow installed. Under `$REFERENCE` put
`atac-GRCh38-ccre-expansion.json` from the 24 November project receipts,
the uncompressed [SCREEN v3 registry](https://downloads.wenglab.org/V3/GRCh38-cCREs.bed)
as `GRCh38-cCREs.bed`, and the [GRCh38 exclusions](https://github.com/Boyle-Lab/Blacklist/blob/master/lists/hg38-blacklist.v2.bed.gz)
as `hg38-blacklist.v2.bed`. Sort the original four fields with
`LC_ALL=C sort -k1,1 -k2,2n` to reproduce the recorded chromosome order.
All three inputs are checked by SHA-256.

```sh
python3 paired_fragment_replay.py "$REFERENCE" "$FRAGMENTS" "$PROOF" "$INPUTS" \
  "$TABLE_DIRECTORY" "$PUBLIC_ATAC_JSON" GSM9338143 --public "$PAGES"
```

The optional page directory contains one JSON array of public interval responses
per gene, in page order, named `<gene>.json`. Request `/api/review/atac/interval`
with the matrix accession as `library`, the published gene's chromosome as
`chrom` and its minimum start and maximum end as `start` and `end`. Follow
`next_offset` until it is null. This compares the 637 whole-library counts
and rates, before RNA filtering. Omit the option to run the archived checks
without public responses.

The shared-element calculation counts the first and last included bases of
each fragment, so a half-open fragment [a,b) contributes a and b−1. The native
peak check uses a and b. In both checks PCR support has no multiplier. Results
report aggregate agreement only. A match cannot establish every matrix entry,
the paired totals for the five additional genes or scientific validity.


The first full replay (SSc1, GSM9338143) covered 5,299 retained nuclei,
including 3,839 in the paired analysis. It reproduced the complete ordered
axis of 1,059,763 elements, the six library summaries, the paired ATAC
denominator and all 357 archived pilot observations. Across all retained
nuclei, 637 public element counts and normalized rates agreed. The five
additional genes have no paired donor totals in the aggregate public table.

### Whole-library accessibility

In the [eight-gene panel](https://skin-multisaid.com/assays/accessibility/?dataset=human%3AGSE312129%3AGSM9338143#atac-expanded-pairs),
select **Compare 14 libraries**. The element selector follows the panel filters.
Select **All tested pairs** for all 637 elements. The download includes each
filtered element in all 14 libraries. The graph and TSV use each library's
cCRE insertion total across retained ATAC nuclei (56,853 in total).
The paired analysis uses the smaller RNA-qualified cohort (39,493).
These descriptive counts cannot resolve the separate HC3 source discrepancy.

From multisaid-web, use the pinned eight-gene table, expansion inventory
and fragment source manifest. The builder caches both libraries of each
public interval request and checks genomic positions, counts, denominators
and rates. Start with an empty cache to refresh the public responses.

```sh
python3 downstream/atac_panel_counts.py atac.json atac-GRCh38-ccre-expansion.json sources.json cache counts.json
cmp counts.json shared_web/assets/atac-panel-counts.json
python3 -m unittest downstream.test_atac_panel_counts
node tools/check_atac_panel_counts.cjs cache /path/to/staged/site
node tools/check_atac_panel_counts.cjs cache
```

The browser checks require playwright-core and CHROME_PATH. Staging
also simulates a damaged file, HTTP failure and delayed cancellation.
The browser checks the SHA-256 digest of the counts before display.

### Reconstruct the 637 published paired observations per donor

Use a private directory with restrictive permissions. This check compares
all 637 whole-library totals with the reviewer and all 357 paired pilot
observations with their archived values. The other 280 paired observations
per donor have no public donor-level baseline. Keep the records private.

The fragment route rebuilds the cell-by-element matrix temporarily, then
uses the [independent counter](cicero_offline.md#rebuild-and-verify-the-shared-regulatory-element-matrix)
on the original file before selecting the RNA-qualified cells. Supply
the SHA-256 of the trusted compiled counter. A previously verified SSc1
or SSc2 matrix can instead be reused by replacing all three fragment
options with `--verified "$MATRIX_DIR" --receipt-pin "$VERIFIED_JSON_SHA256"`.

```sh
umask 077
python3 paired_panel_replay.py donor "$REFERENCE" "$RNA_PROOF" "$NATIVE" "$PILOT" \
  "$PANEL/atac.json" "$INTERVAL_PAGES" "$PRIVATE/$GSM.json" "$GSM" \
  --fragments "$GZIP" --counter "$COUNTER" --binary-pin "$COUNTER_SHA256"
python3 paired_panel_replay.py panel "$PILOT" "$PANEL/atac.json" \
  "$PRIVATE/manifest.json" "$MANIFEST_SHA256"
```

For archives too large to keep on disk, use `--stream` instead of
`--fragments "$GZIP"` and supply the complete original gzip bytes on
standard input. For example, to compare both modes with a local file,
choose a fresh output filename and run the following command.

```sh
python3 paired_panel_replay.py donor "$REFERENCE" "$RNA_PROOF" "$NATIVE" "$PILOT" \
  "$PANEL/atac.json" "$INTERVAL_PAGES" "$PRIVATE/$GSM-stream.json" "$GSM" \
  --stream --counter "$COUNTER" --binary-pin "$COUNTER_SHA256" < "$GZIP"
```

The verifier hashes the original compressed bytes against the pinned inventory.
It keeps one temporary compressed chromosome group at a time, including
headers and non-primary records, and runs the independent counter on every
group. It also needs space for the sparse matrix and the counter's working
files. Progress on stderr is provisional. The donor receipt is written only
after the archive digest, per-cell counts, public intervals and pilot
observations pass. On interruption, supply the full stream again.

Each interval file contains the original list of single-library pages for
one gene. The manifest maps all 14 GEX accessions to private record SHA-256
values recorded during reconstruction. The second command requires the
complete cohort. It reconstructs centered ranks, 9,999 permutations,
leave-one-out extrema and BH adjustment over the 637 published pairs.
It cannot establish completeness of the original candidate selection,
causality or independent replication.

SSc1 through SSc4 and SSc6 passed all 637 whole-library and 357 pilot comparisons
per donor. SSc3 and SSc4 contributed 1,540 and 1,116 paired cells, respectively.
Each reconstructed library is checked against the original fragments and
the retained cell axis before extracting the 637 paired counts. A fresh
SSc2 fragment run reproduced all 637 paired counts and eight RNA totals
from the independently verified matrix. The statistic check applied to
the original 357-test family matched its raw and adjusted p-values exactly
and all 4,998 leave-one-out fits within 1e-12 for the reported extrema.
Full cohort verification of the expanded panel remains
open. Scientific status stays on HOLD.

## Archived browser workflow — Local RNA–ATAC associations

Open **RNA–ATAC Associations**.
**Run published pilot** downloads the public GSE312129 donor table on demand
and verifies the decompressed bytes before analysis. **Try synthetic example**
runs without a network connection. The local file picker accepts TSV and
TSV.gz with the example header or the public donor-values header.

Use one row per donor and candidate gene–region pair. Use the same paired
cells within each donor and include all measured zeros. The calculator
checks shared donor metadata, gene and region counts, totals and complete
coverage. The user must establish cell matching, assembly and region
selection. Keep donor IDs pseudonymous. Files stay in the browser.

The calculator uses the pilot rank statistic and PCG64 seed above. It uses
the order in which donors first appear in the input. Preserve that order to
reproduce the same random assignments. At least eight donors must be
positive in each assay. Constant adjusted ranks are excluded. BH covers
all eligible pairs, regardless of the active filters. Each omission drops
the selected donor and recalculates ranks. Correlations within 1e-12 of
zero count as zero. Stable direction requires every omission to be defined
and to have the same nonzero sign as the complete fit.

Limits are 8–64 donors, at least two per condition, 2,000 candidate pairs,
100,000 rows and 32 MiB before and after decompression. Only the public
three-gene pilot is loaded by this tool. The eight-gene panel has its own
multiple-testing adjustment.

After a run, expand **Repeat the test without one donor**. Select the
donor and choose **Rerun without donor**. The comparison always starts
from the full input. At least eight donors and two per condition must
remain. The rerun recalculates eligibility, within-condition permutations
and BH adjustment before applying any comparison filter. A pair crosses
0.05 only if it was eligible both times and changed sides of the strict
FDR cutoff. Exclusions appear separately. The comparison TSV follows
its own filter and retains full precision. These checks assess sensitivity.
The adjustment does not account for selecting among multiple reruns.

For a regression check use the unmodified public donor-values.tsv.gz and
associations.tsv.gz in PAIRED_DATA, Python with NumPy and SciPy, Node with
playwright-core and an isolated browser executable in CHROME_PATH. Run
from multisaid-web. Pass a staged web root to the browser test to check
offline rendering and rejection of a modified public table.

```sh
export PAIRED_EXPECTED="$(mktemp)"
python3 tools/paired_reference.py "$PAIRED_DATA" > "$PAIRED_EXPECTED"
export PAIRED_RERUN="$(mktemp)"
python3 tools/paired_rerun_reference.py "$PAIRED_DATA" > "$PAIRED_RERUN"
node --test tools/test_paired_counts.cjs
node tools/check_paired_counts.cjs
node tools/check_atac_local_browser.cjs
```
