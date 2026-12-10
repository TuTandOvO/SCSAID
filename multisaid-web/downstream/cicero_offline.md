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
