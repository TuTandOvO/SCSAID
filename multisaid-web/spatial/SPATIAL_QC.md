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

## Physical QC

The same within-dataset percentile rule now covers all 406 datasets. The input is the released expression mask for the 398 point datasets and the original area profiles for the eight GeoMx datasets. Flag a unit if either readout falls strictly below P1 or above P99. Percentiles use linear interpolation. Ties remain eligible. All flags are descriptive. No dataset, spot, cell, bin or area is removed by this screen. Panel sizes, capture efficiencies and tissue coverage differ, so compare flags within each dataset.

| Geometry | Datasets | Input observations | Screened units | Flagged |
| --- | ---: | ---: | ---: | ---: |
| Xenium cell centroids | 77 | 3,205,867 | 283,161 squares | 6,508 |
| Stereo-seq cell bins | 3 | 116,850 | 11,187 squares | 279 |
| Visium HD 8 µm bins | 4 | 625,804 | 21,444 squares | 457 |
| MERFISH cell centroids | 114 | 1,069,306 | 220,528 squares | 5,587 |
| CosMx skin cell centroids | 1 | 42,581 | 8,887 squares | 219 |
| **50 × 50 µm grid total** | **199** | **5,060,408** | **545,207 squares** | **13,050** |
| Standard Visium | 199 | 263,172 | 263,172 spots | 6,461 |
| GeoMx probe count panels | 5 | 510 | 510 areas | 20 |
| GeoMx filtered count panel | 1 | 105 | 105 areas | 8 |
| GeoMx Q3 signal panels | 2 | 136 | 136 areas | 8 |

### Physical scale and source checks

Each eligible centre belongs to one half-open square anchored at the dataset origin. Assign the entire count vector by centre. Compute the union of nonzero eligible genes and the sum of their counts per occupied square. Empty squares have no measurements. Of 545,207 squares, 434,123 contain multiple observations. Every grid conserves counts by gene. The QC grid leaves native masks, graphs, normalization, registration and the separate 32 µm HD composition grid intact.

- [Xenium](https://www.10xgenomics.com/support/software/xenium-onboard-analysis/latest/analysis/outputs/xoa-output-understanding-outputs) supplies centroids in µm. Stereo-seq GSE308952 and GSE333479 specify 0.5 µm per native chip step in `uns/coordinate_system`. The pipeline converts native coordinates once.
- [Visium and Visium HD](https://cdn.10xgenomics.com/image/upload/v1758134784/support-documents/CG000686_VisiumHDSpatialApplicationsPerformance_TechnicalNote_RevB.pdf#page=3) have distinct capture geometries. Derive HD centres from the unique 8 µm row and column indices. Standard Visium measures each 55 µm diameter disk as one unit. Its nominal area is about 2,376 µm². Keep whole spots and use the same two readouts. Dividing a disk into squares would require unobserved subspot counts.
- For [S-BIAD2376](https://www.nature.com/articles/s41588-026-02552-8), the [deposited code and H5AD](https://zenodo.org/records/16795569) establish the scale. The authors’ `tissue_compartment_areas.ipynb` forms polygons from `center_x` and `center_y` and divides area by 10⁶ for mm². These columns exactly match `obsm/spatial`. The released X/Y pairs matched all 1,069,306 measured cell IDs within their sample barcodes. Samples are never overlaid.
- [GSE314158](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE314158) provides pixel and millimetre FOV positions, local and global centres, and areas in pixels² and µm². The encoded linear conversion is 0.120280945 µm/pixel. Multiplying pixel area by the squared factor reproduced all 71,138 source areas within 10⁻⁸ µm². The 166 origins agreed on both axes within half a pixel. For every source cell, global X equals field X plus local X and global Y equals field Y minus local Y. Only the 42,581 public QC-passing skin cells in 116 fields enter the grid.

### Area-only data

GeoMx assays pool entire areas. ROI coordinates, where supplied, describe the region and cannot locate individual counts inside it. The eight public ordered ID digests match 751 frozen AOI profiles. Their [surface areas](https://www.brukerspatialbiology.com/wp-content/uploads/2022/06/MAN-10154-01-GeoMx-DSP-Data-Analysis-User-Manual.pdf#page=101) are in µm². No constant area, interpolated density or grid membership is imputed.

- Map the deposited endogenous PKC probes for [GSE166120](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE166120), [GSE182825](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE182825) and [GSE294009](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE294009). For [GSE168013](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE168013) use the study workbook and the expanded panel’s embedded labels, cross-checking shared names. Exclude controls. Count each target with any positive reporter once and sum its retained probe counts. A nonzero target can include background. GSE182825 reports a median segment area of 46,898.5 µm². Both GSE168013 panels report 200 µm ROI diameter. Replicate libraries remain separate assay profiles.
- [GSE319968](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE319968) has a filtered panel with a positive floor. Use the authors’ full-assay `GenesDetected` and sum the 11,769 retained targets separately. Metadata joined by sample ID give a median area of 19,588.75 µm².
- [GSE220998](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE220998) and [GSE221000](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE221000) provide strictly positive Q3-normalized matrices. Count targets above the same area's `NegProbe-WTX` value and sum Q3 signal excluding that control. This screen reports a descriptive signal comparison only. Raw counts, detection limits and subarea locations cannot be inferred from those matrices.

## Annotation

Cell maps use the frozen scSAID hierarchy dated November 17. The crosswalk in [annotation.py](annotation.py) uses the most specific supported type, falling back to a broad lineage for mixed or coarse labels. The [MERFISH paper, figure 1](https://pmc.ncbi.nlm.nih.gov/articles/PMC13083264/) defines the study abbreviations. The E-MTAB-13084 paired hierarchy in `ganier_lineage_mapping.tsv` matches BC to B cells and Tc to T cells. Source codes, posterior estimates, abundance columns, unassigned indices and registration axes remain available unchanged. A shared term does not establish a shared reference matrix.

Of 4,848,283 mixed map units, 2,655,346 have a standard name and 2,192,467 are unresolved, unknown or unassigned. The remaining 470 GSE308952 units labelled Stromal lack a unique lineage and stay unmapped. Of 406 datasets, 382 have at least one named unit, eight have a validated model without a resolved leader, eight lack a validated lineage and eight are area only.

## Public marker check

[Reference methods and validation](reference_mapping.md) describe the independent marker layer. It provides agreement checks for 265 datasets and signal-only views for two. Another 139 have a recorded reason for withholding the layer. These groups overlap the 186 existing scSAID-derived datasets. Never add the two totals.

- Open [the SSC1 marker map](https://skin-multisaid.com/assays/spatial/details.html?dataset=human%3AGSE312129%3ASSC1&layer=reference#spatial-map) or use the checkbox in Cell-type Distribution. Map positions stay on the native axis.
- In [Cross-study Comparison](https://skin-multisaid.com/assays/spatial/cross-study.html?dataset=human%3AGSE312129%3ASSC1&compare=human%3AGSE206391%3AP21093_21L008969_68&topic=microenvironment), filter by registered image and marker support. Each sample reports physical resolution and annotation provenance. Switching the check changes the label summary and the exported method. The expression vector stays unchanged.
- [Select a region](https://skin-multisaid.com/assays/spatial/regions.html?dataset=human%3AGSE312129%3ASSC1#roi-selection) on either tissue or expression. The CSV keeps each observation ID, the original grouped label, the separate check, and the selection polygon. No label is copied from a pooled axis onto a native position.

Run `node spatial/check_comparison.cjs` against the public release to check these map layers, filters and JSON exports. This requires playwright-core and Chromium.

## Initial internal transfer audit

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

Only 75,898 of 1,069,306 measured MERFISH cells passed (7.1%). Weak fits accounted for 972,792 cells and fewer than three markers for 19,361. Shallow coverage alone cannot explain the mismatch. Author assignments were preserved. The later panel-specific marker check covers all 114 MERFISH samples.

On Stereo-seq, Gm42418 supplied 96.3–97.3% of the aggregate dot product with the endothelial signature among provisional endothelial calls. Removing it and refitting reduced these calls from 17,462 to 71. Agreement became 666 / 1,076 with a substantial loss of coverage. The separate marker check excludes Gm42418. The initial provisional predictions and sensitivity results remain internal.

## Reproduce

Run from `multisaid-web`. Set `ST` to the processing archive, `AUDIT` to a private analysis directory and `PUBLIC_RELEASE` to the active production ST release on its host. Keep raw arrays, per-unit predictions, host paths and private receipts outside Git and the website.

1. Generate the roster with `node -e "global.window={};require('./shared_web/assets/spatial-scope-metadata.js');process.stdout.write(JSON.stringify(window.STScopeData))" > "$AUDIT/axes.json"`.
2. On the processing host run `python3 -B spatial/physical_qc.py "$ST" "$AUDIT/axes.json" "$AUDIT/results" --transfer`. For parallel execution use `--parts 6 --part N` for each N from 1 to 6. Keep `physical_geomx.py` beside the processing script. After all parts finish, run `python3 -B spatial/verify_physical.py "$AUDIT/results"` to independently check every saved unit, median, percentile and flag. Run `python3 -B spatial/stereo_sensitivity.py "$ST" "$AUDIT/results"` for the sensitivity check.
3. On the production host run `python3 -B spatial/audit_public_labels.py "$PUBLIC_SOCKET" "$PUBLIC_SCOPE_JS" > "$AUDIT/label-frequencies.jsonl"` and `python3 -B spatial/verify_expression.py "$PUBLIC_RELEASE" > "$AUDIT/prod-hashes.jsonl"`. On the processing host run `python3 -B spatial/verify_expression.py "$ST/st_persistence_20261203_01/project" > "$AUDIT/mgt02-hashes.jsonl"`.
4. Build from aggregate receipts and the matching `public-full.jsonl` recorded by `tools/verify_spatial_scope.py`. Use `--check` to verify the shipped metadata. The processing environment needs h5py, NumPy and SciPy. The local Python tests need NumPy and SciPy.

```sh
python3 -B spatial/build_quality.py --check \
  --taxonomy "$ST/scsaid_annotation_20261117/taxonomy.tsv" \
  --labels "$AUDIT/label-frequencies.jsonl" --production "$AUDIT/public-full.jsonl" \
  --origin "$AUDIT/prod-hashes.jsonl" --processing "$AUDIT/mgt02-hashes.jsonl" \
  --qc "$AUDIT/results"
python3 -B spatial/test_quality.py
node spatial/test_quality.cjs "$AUDIT/label-frequencies.jsonl"
```
