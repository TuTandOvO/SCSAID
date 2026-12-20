# Author regions on GSE202011 maps

Open [ST_17_L](https://skin-multisaid.com/assays/spatial/details.html?dataset=human%3AGSE202011%3AST_17_L&layer=authorRegions#spatial-map) in the release candidate. Choose **Author regions** under **Map layer**. Pick a legend entry to isolate its spots. The TSV retains the whole public section and leaves both cluster fields empty for unmatched spots.

The [study](https://doi.org/10.1126/sciimmunol.abq7991) grouped spots across sections by gene expression. A single spot may contain multiple cell types. The 17 numbered regions preserve the original study terminology. They provide tissue context and cannot independently validate cell assignments from the same measurements. The default map, domain markers and scSAID agreement decisions remain unchanged.

## Evidence

The second worksheet of [Data File S3](https://www.ebi.ac.uk/biostudies/files/S-EPMC10502701/NIHMS1915255-supplement-data_file_S3.xlsx) contains 16,424 rows in 30 sections. Join each author sample and native barcode together. Remove the merge suffix and keep the original capture suffix. The study-specific [section crosswalk](author_sections.csv) records the 25 public sections, including their exact spot order and coordinate hashes.

- All 16,424 spot identifiers matched [GEO](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE202011) within their own sections. UMI totals and detected feature counts agreed. The original in-tissue pixel positions in [Zenodo](https://zenodo.org/records/7562864) matched all 19,784 public positions.
- Five source sections containing 1,528 author labels have no corresponding public map. ST_15_NL contains 639 of the original 662 spots. Four of its 261 labels fall outside the public map.
- For ST_L_RP2 the [analysis script](https://github.com/IkjotSidhu/Spatial-HP-Skin/blob/d50f3aefba634d1ffaa2234832e20c62a43aa873/Final_Notebooks/PS_SAMPLES_PART_1_Final.Rmd#L651) says P6. The [deposited sample](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM6086637), workbook and archive metadata support the S3 sample name PSA_LES_P5. All 641 labels match that section. No patient linkage is inferred.
- The layer contains 14,892 labels. Cluster 0 comprises 3,765 spots and remains distinct from 4,892 unassigned positions. The two sections still under cell-label review have 473 of 684 and 330 of 705 spots labeled.

## Reproduction

From the web directory, use the verified S3 workbook and a snapshot of the public overview-map JSON files named `human_GSE202011_<section>-overview-map.json`. The browser test uses Playwright Core and isolated Chromium with the public responses stored locally.

```sh
python3 -B spatial/build_author_regions.py "$S3" "$PUBLIC_MAPS" --check
node spatial/test_author_regions.cjs "$PUBLIC_MAPS"
```

Omit `--check` to rebuild the static asset. The browser checks each section against the ordered identifiers, coordinates, source sample, region names and assignments before offering the layer. A changed map falls back to its existing layers.
