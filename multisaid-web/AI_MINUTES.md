# MultiSAID review decisions

[Compare studies on the homepage](https://skin-multisaid.com/#compare-studies). Pick a species, two studies and a gene. Open a tissue region directly, or switch to the shared epigenomics browser. The sample and gene travel with the link.

## Spatial transcriptomics

The collection has 406 datasets in 40 studies. All are retained. The inventory marks 181 usable and 225 usable with limitations.

| Decision | Published behavior | Evidence |
| --- | --- | --- |
| Standardize QC by physical scale | Screen occupied 50 × 50 µm squares on 199 fine-resolution datasets, native 55 µm spots on 199 Visium datasets, and 751 measured areas on eight GeoMx datasets. Preserve original expression and coordinates. | [QC and geometry](spatial/SPATIAL_QC.md) |
| Use scSAID naming | Show reviewed broad names alongside distinct source strata. Retain ambiguous or unsupported labels with reasons. The frozen methods identify 186 maps with explicit scSAID sources. | [Reference methods](spatial/reference_mapping.md) |
| Validate transferred names | [Inspect the agreement layer](https://skin-multisaid.com/assays/spatial/details.html?dataset=human%3AGSE312129%3ASSC1&layer=reference#spatial-map). 265 maps have qualifying matches. Two have marker signals only. The other 139 explain the limitation. These counts overlap the 186 source methods. | [Independent marker screen](spatial/reference_mapping.md#method-and-boundaries) |
| Match images and select regions | [Draw on either pane](https://skin-multisaid.com/assays/spatial/regions.html?dataset=human%3AGSE312129%3ASSC1&gene=COL1A1#roi-selection). The two panes use the same observation IDs. Changing samples retains the regions. Compare measurements for one gene and export the underlying observations. | [Registration and limitations](spatial/REGISTRATION.md) |
| Handle area-only data | [Select GeoMx areas](https://skin-multisaid.com/assays/spatial/regions.html?dataset=human%3AGSE319968%3AGSE319968#roi-selection) by checkbox or exact ID. Compare recorded groups and export a TSV. | [Area measurements](spatial/SPATIAL_QC.md#area-only-data) |
| Compare studies side by side | [Select samples and switch topics](https://skin-multisaid.com/assays/spatial/cross-study.html?dataset=human%3AGSE312129%3ASSC1&compare=human%3AGSE206391%3AP15509_1001_1&gene=KRT14). Explore expression, molecular patterns, architecture, microenvironments and interactions. Distinct study groups remain separate in the JSON export. | [Comparison tests](spatial/test_comparison.cjs) |

### Dataset register

Run `node spatial/review_status.cjs > spatial-review.csv` from the web directory. The [exporter](spatial/review_status.cjs) uses the same public data as the website. Filter by study or evidence and follow the sample and region links in each row. In the [sample browser](https://skin-multisaid.com/assays/spatial/?annotation=scsaid), choose an annotation source. In Cross-study Comparison combine that filter with the separate marker check. JSON exports include the sample’s source method and the marker check.

- **H&E coverage.** Of 398 point maps, 202 have verified H&E. The remaining 196 have 188 DAPI images, one ssDNA image, two sections of unspecified stain and five cell-outline diagrams. GeoMx reports eight additional area datasets.
- **Annotation provenance.** The meeting estimated 189 scSAID datasets. The released methods support 186, including seven with no resolved standard name. Another 212 point maps use other sources or have no validated assignment. The 265 maps with marker agreement overlap the 186 by 91. Marker agreement is a separate check.
- **Counting units.** The three annotation counts partition the annotation units. Unresolved units have no accepted label. Unmapped units retain a source name with no unique standard match. Annotation units can be pooled. Marker checks count native positions. Blank counts indicate that the measurement is unavailable or inapplicable.

## Epigenomics

| Decision | Published behavior | Evidence |
| --- | --- | --- |
| Lead with the gene or interval | [Epigenomics Landscape](https://skin-multisaid.com/assays/methylation/?analysis=landscape) aligns methylation and histone signals across studies on one assembly. Drag, zoom or enter coordinates. Inspect signal even where peaks are absent. | [Track definitions](EPIGENOMICS.md) |
| Show higher and lower DMRs | [Higher](https://skin-multisaid.com/assays/methylation/?analysis=landscape&assembly=GRCm38&tracks=GSM7295284&locus=chr3:36532500-36536500) and [lower](https://skin-multisaid.com/assays/methylation/?analysis=landscape&assembly=GRCm38&tracks=GSM7295284,GSM1501997&locus=chr18:30264000-30271000) are relative to the named contrast. GSE231658 supplies all eligible contrasts. The global methylation TSS display was removed. | [Window verification](wgbs/WINDOW_AUDIT.md) |
| Keep single-cell ATAC separate | [Select a COL1A2 peak](https://skin-multisaid.com/assays/accessibility/?dataset=human%3AGSE312129%3AGSM9338143&atacGene=COL1A2#gene-regions) to update the UMAP. All 76 qualified libraries across 17 studies are available, including ten supplements. | [ATAC eligibility](atac/REGION_BROWSER.md) |
| Simplify single-study analysis | Epigenomics pages retain motif results. The single-study GO and KEGG displays and residual corrected-profile links are removed. The spatial gene-set views are separate. | [Public regression checks](tools/check_epigenomics.cjs) |

## Evidence still needed

- Only sections with verified staining and registration are labeled H&E. A DNA image or segmentation diagram cannot establish H&E morphology.
- Unresolved cell identities need more evidence. Marker agreement cannot establish that every map came from the same atlas model.
- Seventeen ATAC matrices remain excluded pending fragment recovery, barcode reconciliation or pool assignments. The histone selector contains 341 of 349 libraries. Three fail QC. Five have a mark conflict in [GSE226425](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE226425).
- The 26 WGBS libraries remain under formal review for read-end bias and conversion. The website presents exploratory measurements. The release does not grant scientific approval.
