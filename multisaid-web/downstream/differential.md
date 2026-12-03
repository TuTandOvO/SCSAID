# Differential accessibility and binding in the internal preview

The reader serves previously fitted within-study contrasts from the 2026-12-03 epigenomics archive. The model menu follows the donor, specimen, assay, target and assembly combinations in the archived designs. Changing a filter queries the fitted model. A new experimental design requires a new fit. All entries retain the archive's internal/HOLD release status.

## Inputs and preparation

Use Python 3.9 or newer. The source release and derived cache live outside Git. Run these commands from this directory with paths to the respective read-only source archives and a separate writable cache.

```sh
python3 prepare_differential.py "$ARCHIVE" "$CACHE" --reused-root "$GSE312129_DA"
python3 validate_differential.py "$ARCHIVE" "$CACHE"
```

`GSE312129_DA` denotes the donor-model directory named `20261203_110156_CST_ATAC_GSE312129_DA_lypdmv`. Use `--contrast ID` to build or validate an individual model. The builder checks the original SHA-256 values, matches every region ID, log2 fold change, P and BH-adjusted P to its archive SQLite row, and writes packed 64-bit mean abundances for MA plots. Each derivative filename includes the source database digest. Its JSON receipt records the statistic, database and derivative checksums. The included-sample tables for the seven reused models are checked against the prior release and copied into the cache. Valid completed models can be reused on retry.

At runtime, the service uses the sealed databases in `review/query/{ATAC,Histone}/`, the contrast, design, study and preferred indexes, the SHA-256 manifest, the archived heatmap TSVs and the verified `$CACHE/differential/` directory. Queries open SQLite in immutable read-only mode. A host with a partial data transfer must expose only validated resources. Restore a full archive or use a separately verified subset in an isolated preview. Raw matrices and donor-level files do not belong in the public static directory.

## Query interface

`GET /api/downstream/differential` takes `module=ATAC|Histone` and an indexed `contrast`. Contrast catalog records include the study, target, assay, assembly, fitted orientation, cell scope, tested-region count, source digest, scientific status and design limitations. Interaction models expose a difference of treatment effects across times. GSE312129 fibroblast models use paired RNA candidate annotations for a donor pseudobulk subset.

| Argument | Meaning |
| --- | --- |
| `view=table` | Tested intervals and associated candidate gene symbols. Fields include the 0-based, half-open interval, effect, confidence interval, P, FDR and effect direction relative to the stored model. |
| `q` | Exact region ID, case-sensitive gene symbol or stable gene ID. A region appears once even if it maps to several genes. |
| `fdr`, `min_abs_logfc` | Inclusive maximum BH FDR (0–1) and inclusive minimum absolute log2 fold change. Default values are 1 and 0. |
| `sort`, `order` | Sort by region, chrom, start, end, logFC, p or fdr. Choose asc or desc. Resolve ties by region ID. |
| `limit`, `offset` | Table pages of 1–100 rows (default 50) and a zero-based offset. |
| `view=plot` | Up to 1,200 regularly spaced matching rows in archived row order, with effect, P, BH FDR and original mean log abundance. The response states the stride and exact matching count. Rare regions can be located by exact search. |
| `view=heatmap` | Archived nominal-P-ranked regions and normalized sample values. The frozen selection includes nonsignificant regions and is independent of interactive table thresholds. The response identifies the archived signal units. |
| `view=design` | The fitted model's actual samples or donors, groups, blocking labels, methods, scope and source digest. |
| `format=tsv` | Streams all matching regions in the requested order with module, contrast, assembly and evidence status. Pagination affects the on-screen table only. |

ATAC applies donor or library pseudobulk models. Histone contrasts preserve the fitted mark, assay, specimen design and input count units. The released models use TMM and limma-voom with robust empirical Bayes and within-model BH adjustment. The reused GSE312129 models also estimate quality weights. Gene links in this view come from the study's archived association table. The `review/*_preferred_index.tsv` restrictions take precedence over generic contrast labels, including diagnostic and sensitivity-only use.

## Scientific readback

The validation script checks every selected contrast against original database values, strict filtering and sort order, exact gene and region selection, streamed TSV counts, finite MA values, heatmap axes, and design membership. It exercises the real archive without generating demonstration data. Plot subsampling and partial or unavailable MA data are reported explicitly by the API.

