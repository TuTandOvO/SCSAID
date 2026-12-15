# GSE312129 whole-skin cis-association pilot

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
