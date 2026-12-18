# Visium composition selection

Run the two scripts in sequence against the existing ST evidence archive with Python, pandas and NumPy. Use a fresh output directory separate from the inputs.

```sh
python3 -B select_composition.py "$ST_ROOT" "$OUTPUT"
python3 -B verify_selection.py "$ST_ROOT" "$OUTPUT"
```

The 203 objects comprise 199 classic Visium sections and four HD sections across 19 studies. The native reporting axis uses the frozen eligible observations in the functional archive. The inventory also retains pre-mask unit counts. No historical transferred labels or centroid predictions enter model selection or annotation. Original sources and their permission fields remain unchanged.

## Inputs and evidence

* The abundance inventory in st_internal_reconciliation_20261201_01/abundance binds each resource to a SHA-256 digest and a feature table. The pipeline validates the matrix digests, unit identities, measurement scales and available feature gates. candidates.tsv contains candidate-level evidence and selection decisions. lineages.tsv records individual NNLS lineage checks. sources.tsv records digests of the tables read by the builder.
* The NNLS fits in st_issue_resolution_20261201_01/mixture use relative RNA on the shared measured gene axis. The human candidate uses a Haniffa skin reference with robust median profiles. The mouse candidate uses robust mouse study profiles. The legacy_comparable comparator is a separate NNLS refit built from mean study profiles. The scSAID inputs for this comparator and the mouse candidate were built from atlas observations, using explicit study and lineage indices in st_analysis_compute_20261201_01/reference/scripts/build_reference.py. The old transferred spot labels and centroid files are excluded. Scientific validation uses saved reference challenges, marker checks and spatial comparisons, without rerunning the fits.
* For each species and lineage the reference challenge requires minimum Spearman rho 0.65, maximum mean absolute error 0.12, and maximum 90th percentile false weight of 0.10 for absent lineages across two molecule depths. These challenges use representative assay panels. Per-section markers require at least 20 supported units, at least three held-out genes, partial rank correlation of at least 0.30 after library adjustment, and median marker-split difference at most 0.15. Pooling additionally requires both tilings and spatial quadrant checks. Marker agreement and spatial agreement on the same tissue are limited forms of corroboration. They do not establish true cell counts or independent clinical accuracy.
* An NNLS unit requires at least eight detected signature genes and 16 signature molecules, cosine at least 0.55 and maximum signature-split difference at most 0.35. Among eligible models at the original reporting scale, selection maximizes supported lineage count, then lineages with same-tissue cell2location corroboration, then fit-supported units, then minimizes the mean worst-depth calibration error of the supported lineages. Exact ties favor the robust candidate. An adjacent-spot pool is used only if native Visium evidence fails. The selected full matrix retains the complete fitted model for competition. Only columns listed in valid_features have passed the criteria for lineage-specific interpretation.
* E-MTAB-13084 uses all 30 author cell2location fields in the verified original barcode registration. Each field is a marginal fifth percentile. The scores describe conservative subtype signal. Neither their sum nor their normalized shares constitute a joint posterior estimate. GSE312129 uses the project prior-10 cell2location posterior medians on the exact v20 and frozen-mask intersection. All ten fits passed the archived convergence screen and gene and spot reconstruction checks. The model lacks adipocytes. index.tsv includes the source-level concern counts and the actual support denominators. Reconstruction is an in-sample measurement. Both study-specific cell2location sources are prioritized for their tissue-matched abundance estimands and finer cell types.
* Four HD sections use 32 µm grids with centroids recomputed from actual registered 8 µm member coordinates. Membership is also checked against parsed bin indices. The seven pooled classic Visium sections use archived non-overlapping phase-0 connected pools of three to four spots. membership.tsv.gz maps native IDs to analysis IDs and leaves unassigned members blank. No pooled results are assigned to individual members.

## Reading the data

index.tsv provides one row per object with dataset key, scale, unit, selection reason and relative paths. Read the TSV with standard quote handling, then parse weight_columns and valid_features as JSON arrays. Missing values remain blank. In objects with no validated lineage, method is none and selected is zero. Their source fields point to the exploratory native-axis candidate used for traceability. These objects have no preferred weights. Each weights.tsv.gz contains coordinates, support status, dominant label, confidence category, top share, margin and the complete set of model columns. Weights preserve the native estimand. Only top_share and margin use within-row normalization of the whole model. No renormalization over a filtered subset is performed.

Dominance thresholds are conservative descriptive heuristics. A complete weight row can remain unresolved. The full-model leader must be an eligible lineage. RNA labels need a share of at least 0.60, a gap of at least 0.15, cosine at least 0.65 and maximum marker-split difference at most 0.15. Abundance labels require a relative signal of at least 0.30 and a gap of at least 0.10. Project q50 labels further require the leader's q05 above every competitor's q95. Author q05-only labels are marked dominant_q05_proxy. These results describe dominant signals in mixtures. None is a single-cell identity or a calibrated posterior probability. The remaining states distinguish unsupported units, unvalidated leaders, mixed signals, and uncertain separation.

## Verification

The independent reader checks the output and source hashes, alignment, supported numerical values against the original matrices, full-model leaders, weight masking, and the dominance rules for every object. verified.tsv also gives stricter sensitivity counts with RNA share and gap 0.70 and 0.20, or abundance signal and gap 0.40 and 0.15. The SSC1 prior-5 and prior-20 comparisons check whether the top-ranked type is retained, without assuming equal absolute abundance. The denominators across reporting scales should be kept distinct.

| Measurement and scale | Objects | Units | Supported | Dominant signal |
| --- | ---: | ---: | ---: | ---: |
| Author q05 at spots | 29 | 44,679 | 44,679 | 33,626 |
| Project q50 at spots | 10 | 6,209 | 4,848 | 2,375 |
| Relative RNA at spots | 145 | 194,969 | 126,168 | 43,151 |
| Relative RNA at adjacent pools | 7 | 3,030 | 2,474 | 635 |
| Relative RNA on 32 µm grids | 4 | 49,315 | 13,070 | 2,703 |
| No validated lineage | 8 | 4,702 | 0 | 0 |

Of 195 objects with supported continuous values, 187 have at least one dominant label. Eight retain continuous evidence without a dominant label. The stricter decision thresholds retain 71,565 of 82,490 labels across the reporting scales. The SSC1 section has 737 reporting rows, 495 matched and supported observations, and 279 dominant labels. All 279 retain their top-ranked type in both alternative prior fits.
