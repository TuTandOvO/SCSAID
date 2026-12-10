# Offline chromVAR pilot

The driver accepts one frozen, single-library GRCh38 fragment-count dataset. The proposed first library is human GSE312129 GSM9338143 on its native disjoint peak axis. Confirm its count unit against the native matrix producer. The common cCRE insertion-count product and the previously selected-pair JASPAR enrichment scan use a different input or universe.

## Freeze the inputs

Archive a JSON receipt and its independently recorded SHA-256 before running either command. The receipt describes the dataset, count production, native QC gate, genome and motif provenance. Every input has a path and SHA-256. Paths can be absolute or relative to the receipt. The FASTA is uncompressed, indexed and uses native peak chromosome names. Archive the matching adjacent `.fai`. Validate the reference against the frozen assembly source and preserve the exact sequence bytes. The driver checks the 24 UCSC primary nuclear chromosome sizes and peak bounds.

| Receipt field | Value or format |
| --- | --- |
| `schema` | `multisaid-chromvar-input-v1` |
| `mode` | `native` |
| `dataset`, `assembly` | For example `human:GSE312129:GSM9338143`, `GRCh38` |
| `count_unit`, `count_provenance` | `fragments` and the archived native producer, matrix layer and processing receipt identity |
| `qc_provenance` | Archived per-cell QC workflow and threshold identity |
| `reference_release`, `motif_release` | Exact assembly/reference and versioned motif publication identity |
| `parameters` | Positive integers `min_cell_fragments`, `min_peak_fragments`, `min_motif_peaks` (at least 2), `seed`. Declare thresholds before comparing motifs or browsing deviations. |
| `files` | Keys `h5ad`, `peaks`, `cells`, `fasta`, `fasta_index`, `pfm`. Each maps to an object with string fields `path` and `sha256`. |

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
