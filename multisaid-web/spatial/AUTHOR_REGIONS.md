# Author regions on spatial maps

Choose **Author regions** under **Map layer** and select a legend entry to isolate its spots. The TSV covers the whole section and leaves missing labels blank. A spot can contain several cell types. These labels describe tissue context and cannot independently establish scSAID agreement or cell identity. The default map and domain markers stay unchanged.

| Study and example section | Source | Public sections | Spots | Labeled | Unassigned |
|---|---|---:|---:|---:|---:|
| [GSE202011 · ST_17_L](https://skin-multisaid.com/assays/spatial/details.html?dataset=human%3AGSE202011%3AST_17_L&layer=authorRegions#spatial-map) | Expression clusters | 25 | 19,784 | 14,892 | 4,892 |
| [GSE206391 · P15509_1004_4](https://skin-multisaid.com/assays/spatial/details.html?dataset=human%3AGSE206391%3AP15509_1004_4&layer=authorRegions#spatial-map) | Tissue layers | 61 | 56,765 | 13,395 | 43,370 |
| [GSE241124 · P20063_106](https://skin-multisaid.com/assays/spatial/details.html?dataset=human%3AGSE241124%3AP20063_106&layer=authorRegions#spatial-map) | AnnoType | 16 | 25,969 | 22,915 | 3,054 |
| **Total** | | **102** | **102,518** | **51,202** | **51,316** |

## Exports

The spot TSV uses the authors’ numeric cluster IDs only for GSE202011. Its other studies leave `author_cluster` empty and preserve the exact region name. The Region Explorer CSV adds **Author sample**, **Author region** and **Region source** when any selected region has a verified map. It keeps the complete original label including the cluster number where supplied. Positions without an annotation keep their sample and source with a blank region. Samples without a verified map have three blank fields. Changing the gene preserves the region labels on the original coordinates.

## GSE202011 expression clusters

[Castillo et al.](https://doi.org/10.1126/sciimmunol.abq7991) grouped spots across sections by gene expression. The layer preserves their 17 numbered regions.

The second worksheet of [Data File S3](https://www.ebi.ac.uk/biostudies/files/S-EPMC10502701/NIHMS1915255-supplement-data_file_S3.xlsx) contains 16,424 rows in 30 sections. Join each author sample and native barcode together. Remove the merge suffix and keep the original capture suffix. The study-specific [section crosswalk](author_sections.csv) records the 25 public sections, including their exact spot order and coordinate hashes.

- All 16,424 spot identifiers matched [GEO](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE202011) within their own sections. UMI totals and detected feature counts agreed. The original in-tissue pixel positions in [Zenodo](https://zenodo.org/records/7562864) matched all 19,784 public positions.
- Five source sections containing 1,528 author labels have no corresponding public map. ST_15_NL contains 639 of the original 662 spots. Four of its 261 labels fall outside the public map.
- For ST_L_RP2 the [analysis script](https://github.com/IkjotSidhu/Spatial-HP-Skin/blob/d50f3aefba634d1ffaa2234832e20c62a43aa873/Final_Notebooks/PS_SAMPLES_PART_1_Final.Rmd#L651) says P6. The [deposited sample](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM6086637), workbook and archive metadata support the S3 sample name PSA_LES_P5. All 641 labels match that section. No patient linkage is inferred.
- The layer contains 14,892 labels. Cluster 0 comprises 3,765 spots and remains distinct from 4,892 unassigned positions. The two sections still under cell-label review have 473 of 684 and 330 of 705 spots labeled.

## GSE202011 RNA fractions

Open [ST_17_L](https://skin-multisaid.com/assays/spatial/details.html?dataset=human%3AGSE202011%3AST_17_L&layer=authorFractions&fraction=KC#spatial-map), choose **RNA fractions** and select a cell type. Keratinocytes are the default. Select a spot to inspect its estimated RNA percentage. Switching cell types keeps that spot selected. The link preserves the cell type. The color scale can show the 98th percentile or full range. The percentage and TSV values remain unchanged when colors rescale.

| Source group | Maps | Public spots | Estimated | Blank | Cell types |
| --- | ---: | ---: | ---: | ---: | ---: |
| Lesional | 14 | 11,122 | 8,753 | 2,369 | 13 |
| Nonlesional | 7 | 4,749 | 3,399 | 1,350 | 13 |
| Healthy | 4 | 3,913 | 2,740 | 1,173 | 11 |
| **All** | **25** | **19,784** | **14,892** | **4,892** | |

[Ikjot Sidhu and Aleksandr Prystupa (2023)](https://doi.org/10.5281/zenodo.7562864) archived these estimates under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). MultiSAID selects the public sections, reorders rows to the map, and displays percentages. The download retains the authors’ original fractions from 0 to 1 and their column names. Each row includes the spot ID, section, original pixels and source DOI. Match columns by name across samples. The healthy model omits `B` and `Sebocyte` and orders its columns differently.

The [TED return fields](https://github.com/Danko-Lab/TED/blob/9526e1dc3631dfde18eaa6966a9756a4fd63078e/TED/man/run.Ted.Rd#L54-L66) distinguish the updated type estimates `res$final.gibbs.theta` from the initial estimates and subtype matrix. The [BayesPrism method](https://doi.org/10.1038/s43018-022-00356-3) estimates how much RNA each cell type contributes. Many cells can contribute to a spot. These estimates cannot establish individual cell counts, locations or independent agreement with scSAID. The reviews for ST_17_L and ST_18_L remain open.

### Verify the fractions

Extract `healthy_skin.st.ted.RDS`, `ps.lesional.ted.RDS` and `ps.non_lesional.ted.RDS` from the record’s `GITHUB-DATA.zip` into one directory. Supply it as `TED`, along with the S3 workbook and the 25 public map responses described below.

```sh
python3 -B spatial/build_author_fractions.py "$S3" "$PUBLIC_MAPS" "$TED" --check
node spatial/test_author_fractions.cjs
python3 -B spatial/test_review_status.py
```

The builder checks each source hash before streaming past the large count arrays. It joins all 16,424 model keys to S3 with merge suffixes preserved. Only the R capture separator changes from `.1` to `-1`. The verified sample and native barcode then identify the public spot. The same 1,532 off-map estimates are excluded as for author regions. A browser requests one section on demand, verifies its hash, ordered pixel positions and missing values, and keeps the previous layer available if verification fails.

## GSE206391 tissue layers

[Schäbitz et al. (2022)](https://doi.org/10.1038/s41467-022-35319-w) report ten layers for a subset of spots expressing leukocyte markers. The [reviewed lookup](author_sections_GSE206391.json) adapts Supplementary Figure 3A under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). We matched rows to native spots, retained the public subset and encoded the layer names.

1. Read sheet `Suppl. Fig. 3A` of the [source workbook](https://pmc.ncbi.nlm.nih.gov/articles/PMC9747967/#MOESM4). Match both UMAP coordinates exactly at the stored float32 precision to `obsm/X_umap` in the [GEO preprocessed matrix](https://ftp.ncbi.nlm.nih.gov/geo/series/GSE206nnn/GSE206391/suppl/GSE206391_Preprocessed_data.h5). Each of the 13,537 pairs identifies one unique row among 59,319. Six have blank layer names.
2. Join by `obs/library_id` and the 16-base barcode in `obs/_index`. Verify each image position against `obsm/spatial`. Five sections outside the public maps account for 136 named spots.
3. Preserve Supplementary Figure 3A at junctions. The main Figure 3b groups 217 public `DERdepth1` spots with epidermis under a [different convention](https://zenodo.org/records/7309851). No missing labels are inferred from that figure.

## GSE206391 Tangram weights

In **Map layer**, choose one of the four Tangram groups. **Scored spot** jumps to a source point and shows all four weights. Changing groups keeps the selected spot and the 0–1 scale. With the map focused, Enter and Shift+Enter cycle through scored spots. Select any grey spot to check its barcode. Escape clears the selection.

| Transcript and section | GEO | Worksheets | Scored spots | Transcripts | Also labeled in 3A |
| --- | --- | --- | ---: | ---: | ---: |
| [IFNG · P16357_1020_20](https://skin-multisaid.com/assays/spatial/details.html?dataset=human%3AGSE206391%3AP16357_1020_20&layer=tangram-apc#spatial-map) | GSM6252934 | 4A, 4C | 31 of 979 | 49 | 29 |
| [IL13 · P16357_1003_7](https://skin-multisaid.com/assays/spatial/details.html?dataset=human%3AGSE206391%3AP16357_1003_7&layer=tangram-apc#spatial-map) | GSM6252917 | 4D, 4F | 2 of 521 | 2 | 0 |
| [IL17A · P15509_1004_4](https://skin-multisaid.com/assays/spatial/details.html?dataset=human%3AGSE206391%3AP15509_1004_4&layer=tangram-apc#spatial-map) | GSM6252914 | 4G, 4I | 27 of 752 | 35 | 17 |

The [Source Data workbook](https://pmc.ncbi.nlm.nih.gov/articles/PMC9747967/#MOESM4) from [Schäbitz et al. (2022)](https://doi.org/10.1038/s41467-022-35319-w) is adapted under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). We joined each location to the section barcode and both native pixel coordinates, then matched its zero-based point number within the worksheet pair. The [authors’ analysis](https://zenodo.org/records/7309851) reorders points and columns. Reading by column name preserves the dermal and epidermal groups when their order changes.

The worksheets contain weights for antigen-presenting cells, lymphoid and mast cells, dermal non-immune cells and epidermal non-immune cells. The printed panels 4C, 4F and 4I show finer lymphoid subgroups. We report only the four groups in the workbook. These model weights cannot establish individual cell identities, percentages, RNA shares, counts or confidence. They can sum to slightly less than one. We preserve all 240 original numeric strings without rescaling in **Download weights (TSV)**. The view rounds to six significant digits. The 2,192 unlisted spots retain blank point, count and weight fields. These blanks give no evidence about expression. Tissue-layer labels and cell-identity review remain separate.

Use the complete Source Data workbook as `SOURCE_DATA` and the 61 public GSE206391 overview maps as described below. The Node test also runs with offline fixtures when invoked without a directory.

```sh
python3 -B spatial/build_tangram.py "$SOURCE_DATA" "$PUBLIC_MAPS" --check
node spatial/test_tangram.cjs "$PUBLIC_MAPS"
```

## GSE241124 spot annotations

[Liu et al.](https://doi.org/10.1016/j.stem.2024.11.013) supplied 17 `AnnoType` categories. The [reviewed lookup](author_sections_GSE241124.json) preserves the source spelling. The four intact skin sections include 254 spots labeled `Wound_edges`, so this category alone cannot establish a wound boundary.

Use the [GEO sample titles and matrix filenames](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE241124) to link each section to `Sample_name` in the [annotation table](https://ftp.ncbi.nlm.nih.gov/geo/series/GSE241nnn/GSE241124/suppl/GSE241124_spatialseq_metadata_acutewound.txt.gz). Remove only the sample prefix from the barcode and retain `-1`. A barcode can recur in another section. All 22,915 sample and barcode pairs matched. P20063_106 has 1,317 labeled spots on its native 1,507-spot map. Its 360 RNA pools use a separate grid.

The cited CC BY licenses cover the GSE206391 material and the GSE202011 Zenodo estimates. We did not identify a separate open license for the GSE202011 S3 workbook or the GSE241124 table in the reviewed metadata.

## Reproduction

Use the S3 workbook and saved public responses named `human_<study>_<section>-overview-map.json`. From the web directory, check all 102 responses in one folder or pass a second directory for the 77 additional maps.

```sh
python3 -B spatial/build_author_regions.py "$S3" "$PUBLIC_MAPS" --check
python3 -B spatial/build_author_regions.py "$S3" "$S3_MAPS" --additional-maps "$OTHER_MAPS" --check
```

Omit `--check` to rebuild the static asset. For compatibility, the original 25-map folder alone reuses the two pinned lookups and warns that their maps were omitted. Providing any additional maps requires all 77. The browser test uses Playwright Core and isolated Chromium with responses stored locally.

```sh
node spatial/test_author_regions.cjs "$PUBLIC_MAPS"
node spatial/test_author_regions.cjs "$S3_MAPS" "$OTHER_MAPS"
node spatial/check_annotation_exports.cjs --stage
```

The build verifies SHA-256 hashes of the S3 workbook, crosswalk and both reviewed lookup files. It does not repeat the upstream workbook and HDF5 join. Each lookup packs the labels in public map order, with A for the first label and a period for an unassigned spot. Its `check` is the SHA-256 digest of compact UTF-8 JSON for `[dataset, ids, x, y, gsm, sample, labels, codes]` with integer pixel coordinates. The build and browser verify the section against those values. A changed map falls back to its existing layers.
