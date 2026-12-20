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

## GSE206391 tissue layers

[Schäbitz et al. (2022)](https://doi.org/10.1038/s41467-022-35319-w) report ten layers for a subset of spots expressing leukocyte markers. The [reviewed lookup](author_sections_GSE206391.json) adapts Supplementary Figure 3A under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). We matched rows to native spots, retained the public subset and encoded the layer names.

1. Read sheet `Suppl. Fig. 3A` of the [source workbook](https://pmc.ncbi.nlm.nih.gov/articles/PMC9747967/#MOESM4). Match both UMAP coordinates exactly at the stored float32 precision to `obsm/X_umap` in the [GEO preprocessed matrix](https://ftp.ncbi.nlm.nih.gov/geo/series/GSE206nnn/GSE206391/suppl/GSE206391_Preprocessed_data.h5). Each of the 13,537 pairs identifies one unique row among 59,319. Six have blank layer names.
2. Join by `obs/library_id` and the 16-base barcode in `obs/_index`. Verify each image position against `obsm/spatial`. Five sections outside the public maps account for 136 named spots.
3. Preserve Supplementary Figure 3A at junctions. The main Figure 3b groups 217 public `DERdepth1` spots with epidermis under a [different convention](https://zenodo.org/records/7309851). No missing labels are inferred from that figure.

## GSE241124 spot annotations

[Liu et al.](https://doi.org/10.1016/j.stem.2024.11.013) supplied 17 `AnnoType` categories. The [reviewed lookup](author_sections_GSE241124.json) preserves the source spelling. The four intact skin sections include 254 spots labeled `Wound_edges`, so this category alone cannot establish a wound boundary.

Use the [GEO sample titles and matrix filenames](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE241124) to link each section to `Sample_name` in the [annotation table](https://ftp.ncbi.nlm.nih.gov/geo/series/GSE241nnn/GSE241124/suppl/GSE241124_spatialseq_metadata_acutewound.txt.gz). Remove only the sample prefix from the barcode and retain `-1`. A barcode can recur in another section. All 22,915 sample and barcode pairs matched. P20063_106 has 1,317 labeled spots on its native 1,507-spot map. Its 360 RNA pools use a separate grid.

The CC BY attribution above applies to the GSE206391 material. We did not identify a separate open license for the GSE202011 supplement or the GSE241124 table in the reviewed metadata.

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
