# Spatial resolution and annotation review

## Release evidence

This check covers 406 public datasets from 40 studies. There are 181 usable inventory records and 225 usable with limitations. The live overview returned a valid public identity for every dataset. For all 398 point datasets, SHA-256 matched the processing archive for the expression matrix, observations and features (1,194 files). The eight GeoMx datasets have areas without point coordinates. All 209 revised composition digests matched the public release receipts. The 189 remaining point maps use their prior methods. They include author labels.

The meeting estimate of 189 fully scSAID-derived datasets could not be reproduced. The November 17 annotation manifest passed 178 objects. The December 2 feature index listed 231 scSAID methods before composition updates. The currently selected methods identify 186 scSAID sources, with at least one resolved label on 179.

| Source of current map labels | Datasets |
| --- | ---: |
| Study-balanced human scSAID mixture, robust mouse scSAID mixture | 138 + 10 |
| Broad scSAID transfer, corrected mouse scSAID centroids | 32 + 6 |
| Author MERFISH, author cell2location q05, project cell2location q50 | 114 + 29 + 10 |
| Historical projection, panel-calibrated Xenium | 24 + 10 |
| Other human skin mixture, independent host reference | 8 + 5 |
| Stereo-seq author scores or manual regions, CosMx marker panel | 3 + 1 |
| No validated lineage, area only | 8 + 8 |

## Public changes

The 50 × 50 µm QC screen uses expression-eligible observations. It leaves the native mask, normalization, graphs, registration and existing 32 µm HD composition units intact. Square edges are multiples of 50 µm from the source origin. Each observation centre belongs to exactly one half-open square. Whole counts are conserved by gene. The gene count is the union of detected eligible symbols. Within each dataset, either metric strictly below P1 or above P99 flags the occupied square. Ties remain eligible. No square or dataset is discarded.

| Input geometry | Physical QC |
| --- | --- |
| 77 Xenium, 3 Stereo-seq, 4 Visium HD | Micrometre centroids, calibrated 0.5 µm chip steps or 8 µm grid centres. 3,948,521 observations produced 315,792 occupied squares, 7,244 flagged. |
| 199 standard Visium | Keep whole [55 µm capture spots](https://cdn.10xgenomics.com/image/upload/v1758134784/support-documents/CG000686_VisiumHDSpatialApplicationsPerformance_TechnicalNote_RevB.pdf#page=3). Splitting the spot would invent subspot counts. |
| 114 MERFISH, 1 CosMx | Source units or global pixels have no confirmed conversion in this release. Obtain the coordinate transform before physical aggregation. |
| 8 GeoMx | Preserve the AOI units. |

Cell maps use the frozen scSAID hierarchy dated November 17. The crosswalk in [annotation.py](annotation.py) uses the most specific supported type, falling back to a broad lineage for mixed or coarse labels. The [MERFISH paper, figure 1](https://pmc.ncbi.nlm.nih.gov/articles/PMC13083264/) defines the study abbreviations. The E-MTAB-13084 paired hierarchy in `ganier_lineage_mapping.tsv` matches BC to B cells and Tc to T cells. Source codes, posterior estimates, abundance columns, unassigned indices and registration axes remain available unchanged. A shared term does not establish a shared reference matrix.

Of 4,848,283 mixed map units, 2,655,346 have a standard name and 2,192,467 are unresolved, unknown or unassigned. The remaining 470 GSE308952 units labelled Stromal lack a unique lineage and stay unmapped. Of 406 datasets, 382 have at least one named unit, eight have a validated model without a resolved leader, eight lack a validated lineage and eight are area only.

## Internal transfer audit

The processing host holds separate human (478,722 × 4,000) and mouse (732,258 × 4,000) atlas matrices. The hashed reference profiles use study-balanced linear RNA proportions. Target studies are excluded. One additional study per lineage is held out before marker selection. All 398 panels passed the technical screen with at least half the held-out lineages recovered and mean absolute error below 0.20 in 128 simulated mixtures. Technical calibration cannot establish spatial accuracy.

The independent broad transfer screened 5,323,580 native observations. A call requires at least three detected markers, cosine similarity ≥0.65, leading weight ≥0.60 and lead ≥0.15. Of these observations, 1,107,811 passed on 391 datasets. There were 461,348 with insufficient markers, 3,190,786 with weak fits and 563,635 with ambiguous weights. GSE312932 samples SSc2, SSc4 and SSc6–10 had no calls. HD native bins were screened individually and were never compared by position with pooled composition labels.

For 196 datasets with alternate annotation sources, source IDs were joined to expression IDs. The frequencies match the map after accounting for excluded tissue doublets in MERFISH and unassigned CosMx groups. Agreement is conditional on both measurements giving a usable lineage. It is not a validation rate for all observations.

| Source | Matching broad lineage / comparable |
| --- | ---: |
| MERFISH | 72,712 / 75,898 |
| Ganier cell2location q05 | 16,708 / 17,562 |
| GSE312129 cell2location q50 | 703 / 1,021 |
| GSE301280 and GSE312932 | 98,540 / 112,388 and 1 / 1 |
| GSE289263 and GSE314158 | 11,018 / 14,730 and 7,706 / 7,956 |
| Three Stereo-seq samples | 394 / 8,510 |

Only 75,898 of 1,069,306 measured MERFISH cells passed (7.1%). Weak fits accounted for 972,792 cells and fewer than three markers for 19,361. Shallow coverage alone cannot explain the mismatch. Preserve author assignments and reassess panel-specific calibration.

On Stereo-seq, Gm42418 supplied 96.3–97.3% of the aggregate dot product with the endothelial signature among provisional endothelial calls. Removing it and refitting reduced these calls from 17,462 to 71. Agreement became 666 / 1,076 with a substantial loss of coverage. Retain source labels pending independent assessment of marker specificity. No provisional predictions or sensitivity results are served to the website.

## Reproduce

Run from `multisaid-web`. Set `ST` to the processing archive, `AUDIT` to a private analysis directory and `PUBLIC_RELEASE` to the active production ST release on its host. Keep raw arrays, per-unit predictions, host paths and private receipts outside Git and the website.

1. Generate the roster with `node -e "global.window={};require('./shared_web/assets/spatial-scope-metadata.js');process.stdout.write(JSON.stringify(window.STScopeData))" > "$AUDIT/axes.json"`.
2. On the processing host run `python3 -B spatial/physical_qc.py "$ST" "$AUDIT/axes.json" "$AUDIT/results" --transfer`. For parallel execution use `--parts 6 --part N` for each N from 1 to 6. Run `python3 -B spatial/stereo_sensitivity.py "$ST" "$AUDIT/results"` for the sensitivity check.
3. On the production host run `python3 -B spatial/audit_public_labels.py "$PUBLIC_SOCKET" "$PUBLIC_SCOPE_JS" > "$AUDIT/label-frequencies.jsonl"` and `python3 -B spatial/verify_expression.py "$PUBLIC_RELEASE" > "$AUDIT/prod-hashes.jsonl"`. On the processing host run `python3 -B spatial/verify_expression.py "$ST/st_persistence_20261203_01/project" > "$AUDIT/mgt02-hashes.jsonl"`.
4. Build from aggregate receipts and the matching `public-full.jsonl` recorded by `tools/verify_spatial_scope.py`. Use `--check` to verify the shipped metadata. Run Python tests with NumPy and SciPy.

```sh
python3 -B spatial/build_quality.py --check \
  --taxonomy "$ST/scsaid_annotation_20261117/taxonomy.tsv" \
  --labels "$AUDIT/label-frequencies.jsonl" --production "$AUDIT/public-full.jsonl" \
  --origin "$AUDIT/prod-hashes.jsonl" --processing "$AUDIT/mgt02-hashes.jsonl" \
  --qc "$AUDIT/results"
python3 -B spatial/test_quality.py
node spatial/test_quality.cjs "$AUDIT/label-frequencies.jsonl"
```
