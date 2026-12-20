# Spatial reference coverage

All 398 public point maps have a registered visual reference. The 398 samples have 443 verified coordinate axes. Some archived molecular results use a different observation filter. The eight GeoMx datasets have 751 measured areas. Their [selection and export](https://skin-multisaid.com/assays/spatial/regions.html?dataset=human%3AGSE319968%3AGSE319968#roi-selection) use exact area IDs.

| Reference | Maps | How to interpret it |
| --- | ---: | --- |
| [H&E](https://skin-multisaid.com/assays/spatial/?viewer=stain-H%26E) | 212 | 201 Visium or Visium HD sections, one Stereo-seq section and ten Xenium sections |
| Histology | 2 | A deposited registered section with no verified stain specification |
| [DAPI](https://skin-multisaid.com/assays/spatial/?viewer=stain-DAPI) | 188 | 76 Xenium focus planes or projections and 112 MERFISH thumbnail views |
| [ssDNA](https://skin-multisaid.com/assays/spatial/?viewer=stain-ssDNA) | 2 | One primary nuclear image and one optional estimated alignment to the adjusted cell-bin frame |
| Cell outlines | 5 | Deposited cell or adjusted cell-bin polygons |

Ten Xenium maps have two stains. One Stereo-seq map has both outlines and nuclear microscopy. The 398 point maps use 405 distinct preview files including alternate views. The ten matched Xenium sections also have lossless H&E downloads.

## Selection and limits

A region in either pane selects the same measured centers. The exports retain original IDs, the polygon and source units. Source groups, unassigned observations and scSAID marker checks remain separate. A region is a descriptive selection within a biological sample.

- **Histology.** The image scale comes from the source registration. [Study protocols](../tools/spatial_tissue_sources.py) identify stained capture sections. [The keloid study](https://www.sciencedirect.com/science/article/pii/S0022202X22000859) confirms the stain on GSM5494440. GSM8541071 and GSM8541072 keep the generic Histology label because the [Visium methods](https://pmc.ncbi.nlm.nih.gov/articles/PMC12373384/) do not identify the capture slide stain. The cited preparation guide CG000240 is referenced on page 1 of both the [H&E guide](https://cdn.10xgenomics.com/image/upload/v1695417730/support-documents/CG000160_DemonstratedProtocol_MethanolFixationandHEStaining_RevD.pdf) and the [immunofluorescence guide](https://cdn.10xgenomics.com/image/upload/v1695417739/support-documents/CG000312_DemonstratedProtocol_MethanolFixationandIFStaining_RevE.pdf). It cannot establish the stain. Neither the [author supplement](https://www.ebi.ac.uk/biostudies/studies/S-EPMC12373384) nor the [publisher supplement](https://ars.els-cdn.com/content/image/1-s2.0-S193459092500267X-mmc1.pdf) links an illustrated field to capture D12_2 or D21_1. [GSM9765777](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM9765777) and [GSM9765778](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM9765778) have separate registered H&E and ssDNA scans. [Table 1 in Ren et al.](https://pmc.ncbi.nlm.nih.gov/articles/PMC13736849/#Tab1) links ssDNA slice 1 to mouse_7 and H&E slice 2 to mouse_8. The H&E image belongs to a different animal and cannot provide a same-donor reference for the ssDNA map. Each uses its own adjusted cell-bin frame.
- **MERFISH.** [Paula Restrepo and Andrew L. Ji, A single-cell spatial census of human skin anatomy](https://doi.org/10.6019/S-BIAD2376), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Each thumbnail samples native scan lines, averages horizontal detector values and rescales contrast. Use it for orientation. It does not support quantitative stain intensity or nuclear counting. The acquisition and region must match the submitted transform. Donor-level histology lacks an exact section transform. D077 S07 R02 and S11 R01 have matching Baysor polygons only. One of 11,212 centers lies outside its polygon, which is omitted.
- **Other segmentation.** [GSE314158](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE314158) supports 42,499 outlines for 42,581 released CosMx cells across 116 fields. [GSM9079629](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM9079629) has unusable microscopy metadata and tiles. Its segmentation supports 10,121 outlines for 10,126 cells. The adjusted GEF for [GSM9256713](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM9256713) provides 68,156 supported outlines for 68,159 bins. Every native observation remains selectable even when its outline is omitted.
- **Mouse Xenium.** All six mouse sections in [GSE320484](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE320484) and [GSE295061](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE295061) have validated DAPI previews. Check the OME metadata, source image and map coordinates before updating a preview.

## Stereo-seq nuclear reference

Open [GSM9256713](https://skin-multisaid.com/assays/spatial/regions.html?dataset=mouse%3AGSE308952%3AGSM9256713#roi-selection). **Cell outlines** remains the default. Choose **ssDNA** to view nuclear microscopy next to the expression map. Both selections use the original cell-bin centers. The left pane, zoom, pan, drawn regions and exported identifiers stay fixed.

The [GEO deposit](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM9256713) identifies the scan as a workflow input. MultiSAID estimated the [single global transform](stereo_ssdna.json) for chip A03388F1. Use it for tissue orientation only. It cannot establish cell identity, recover missing labels or replace H&E. The chip uses 0.5 µm per step. The original 22,204 × 22,225 scan records 0.507502 µm per pixel. The preview uses the existing outline frame at 1.5625 µm per pixel.

- The matrix takes native chip coordinates to zero-based source pixel centers. Only the reviewed chip, image, cell and boundary tables, outline frame and public axis are eligible. Every third bin was reserved for testing. The estimate used the remaining 45,439 adjusted bin centers, a search over axis orientations at the recorded scale, and coarse-to-fine refinement against nuclear intensity. The fitted horizontal reflection and rotation preserved the source scale to within 0.5%. No local warping was used.
- At the 22,720 held-out centers, mean ssDNA intensity was 74.82 versus 34.48 at 12-pixel offsets. A separate boundary test found a prominent peak in 21,024 of 22,719 valid held-out outlines (92.54%), versus 54.97% across translated controls.
- The preview averages nine source samples per pixel and applies a square-root contrast adjustment. In the decoded WebP, 260 tiles contained at least 15 held-out positions each, covering 22,446 test centers. The median of the tile offsets was 0.26 µm and the 95th percentile was 0.79 µm. These are local signal offsets on one chip. Individual cells can differ, particularly where adjacent nuclei share a boundary.

## Matched Xenium sections

[Open SSc5](https://skin-multisaid.com/assays/spatial/regions.html?dataset=human%3AGSE312932%3ASSc5#roi-selection) and change the right-hand reference between H&E and DAPI. Pan, zoom, ROI boundaries and observation IDs are shared. The left-hand overlay stays independent. The summary links to DAPI and the lossless H&E image. Both stain filters find these sections.

[GSE312932](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE312932) supplies the slide-numbered color scans, Xenium region records, DAPI images and nuclear boundaries. The [study and Figure 7H](https://insight.jci.org/articles/view/198954) associate the stained tissue with the ten Xenium samples. MultiSAID estimates each transformation. Use the H&E alignment for tissue-scale orientation. It cannot establish single-cell boundaries or quantitative stain intensity.

- The [registration tool](../tools/register_xenium_he.py) reads the one-eighth resolution RGB planes. It rotates the image 90° counterclockwise and estimates one affine transformation per section using texture in DAPI and the inverted red channel. The reviewed [matrices, masks and hashes](xenium_affines.json) use zero-based pixel centers. The original DAPI grid and every public observation stay unchanged.
- A coarse whole-section match initializes four refinements using alternate tiles. The other checkerboard tiles yielded 898 textured, unmasked patches. Of these, 895 on lossless images and 894 on display previews met the correlation and match-separation checks. The table reports the values for the decoded display previews. These are patch statistics. They can miss local damage.
- The largest lossless SSc1 patch discrepancy was 30.58 µm near a repeated ridge. The 47 nuclei there had higher mean estimated hematoxylin optical density in the retained position (1.725) than after the proposed shift (1.076). No preview patch showed this large a displacement. No local warp was applied.
- H&E covers 106,839 of 107,787 centers. Hatching marks the displaced tissue and a separate unmatched fragment in SSc5 (932 centers). A further 16 centers fall outside their own color scans in SSc2, SSc3, SSc6 and SSc7. We keep neighboring sample crops separate. DAPI remains available at every position.
- Nuclear polygons never enter the affine fit. Compare each eligible polygon centroid with 16 shifted locations at 12 and 24 µm. Require valid bilinear sampling at all 17 locations. The estimated nuclear stain was stronger at the centers on average in every section, all 40 quadrants and all 953 squares of side 250 µm with at least 25 eligible nuclei. This check covers 105,281 nuclei. A second implementation using polygon shoelace centroids and direct interpolation reproduced the counts and direction on both encodings.

| Section | Covered / mapped centers | Matched / eligible patches | Median / p95 (µm) | Eligible nuclei | Mean stain ratio |
| --- | ---: | ---: | ---: | ---: | ---: |
| SSc1 | 11,544 / 11,544 | 98 / 100 | 0.464 / 1.289 | 11,295 | 1.425 |
| SSc2 | 13,372 / 13,379 | 116 / 117 | 0.428 / 1.207 | 13,252 | 1.499 |
| SSc3 | 14,311 / 14,318 | 114 / 114 | 0.573 / 1.198 | 14,279 | 1.403 |
| SSc4 | 6,820 / 6,820 | 58 / 59 | 0.373 / 0.891 | 6,692 | 1.718 |
| SSc5 | 9,843 / 10,775 | 70 / 70 | 0.447 / 1.125 | 9,274 | 1.506 |
| SSc6 | 8,809 / 8,810 | 67 / 67 | 0.296 / 0.704 | 8,648 | 1.781 |
| SSc7 | 12,912 / 12,913 | 137 / 137 | 0.570 / 1.273 | 12,782 | 1.493 |
| SSc8 | 5,909 / 5,909 | 49 / 49 | 0.316 / 0.685 | 5,857 | 1.740 |
| SSc9 | 13,930 / 13,930 | 100 / 100 | 0.397 / 1.299 | 13,884 | 1.501 |
| SSc10 | 9,389 / 9,389 | 85 / 85 | 0.295 / 0.707 | 9,318 | 2.087 |

### SSc5 split

Tracing the torn edges on the color scan restored intact tissue around 839 centers. The affine transform, DAPI axis and separate upper fragment mask stayed fixed. All previously visible lossless pixels were unchanged. The registration receipt preserves both masks so the build can identify the restored centers and reject any new loss of coverage.

We froze the revised mask before testing nuclear interiors on the unwarped one-eighth-resolution source. Each interior and all 16 translated copies had to fit entirely within valid coverage. Controls were 10 and 20 µm away in eight directions rotated 22.5° from the centroid checks. For 573 eligible nuclei (2,663 source pixels), mean hematoxylin optical density was 1.511 times the mean control value. The 95% interval was 1.387–1.631 across 5,000 bootstrap draws resampling 25 spatial blocks. All four quadrants and all eight blocks with at least 25 nuclei showed positive differences. This checks tissue alignment within the same section. It does not verify each cell individually.

As a finer diagnostic, 11 of 12 textured, mostly restored 24-pixel patches had unique matches. One match in each encoding exceeded one display pixel of displacement. The ambiguous patch and both outlier locations contained no restored centers. No local warp was applied.

## Reproduction

Use the matching public responses for each map. Verify any additional SVG ranking axis independently. Never derive a transform by stretching the image to the observation bounds.

1. Prepare source checks with `tools/export_spatial_tissue.py`, `tools/export_spatial_image_axes.py` and `tools/export_spatial_microscopy.py`. For MERFISH use `tools/sample_spatial_mosaic.py` and `tools/export_spatial_mosaic.py`. For boundaries choose the matching `tools/export_*_outlines.py` script. Each script documents its inputs. Keep private receipts and original archives outside the site.
2. Run `tools/build_spatial_tissue.py` on one source per dataset. Supply additional pairs of source checks and public responses with `--additional`. Keep the TSV from `--audit` private. Publish the indexed WebP previews by SHA-256 in `assets/st-histology/` and update the versioned index together.
3. For GSE312932, use the DAPI-only index from step 2. Place the original slide and experiment archives in their GSM folders and the ten original compressed nucleus boundary CSVs together. Extraction requires tifffile, imagecodecs and Pillow. Registration was tested with NumPy 2.4.2, OpenCV 5.1.0 and cwebp 1.5.0. SSc7 uses near-lossless RGB encoding because chroma subsampling failed local checks. Check the generated verification report before publishing the updated index with the ten previews and ten lossless WebPs. Keep the original DAPI files available.

```sh
python3 tools/register_xenium_he.py extract --src "$GSE312932" --dest "$RGB"
python3 tools/register_xenium_he.py build --rgb "$RGB" --public "$PUBLIC_AXES" \
  --previews "$VERIFIED_WEBP_DIR" --initial "$DAPI_INDEX" --nuclei "$POLYGONS" \
  --dest "$REVIEW" --refit
```

4. For A03388F1, export the original `cellBin/cell` and `cellBin/cellBorder` arrays as NumPy files without casting or changing order. Use the [original compressed scan](https://ftp.ncbi.nlm.nih.gov/geo/samples/GSM9256nnn/GSM9256713/suppl/GSM9256713_A03388F1_ssDNA.tif.gz) and the compressed public overview JSON. The [builder](../tools/register_stereo_ssdna.py) checks the source, the frozen transform, the output pixels and the displayed patch offsets before writing the updated index.

```sh
python3 -B tools/register_stereo_ssdna.py "$SCAN_GZ" cell.npy cellBorder.npy "$OVERVIEW_GZ" "$REVIEW/spatial-histology-index.js" "$STEREO_REVIEW"
```

5. Use the updated Stereo-seq index and copy the reviewed WebPs to the verified preview directory. Run the checks below from the web directory. The first two run offline. The public checks use playwright-core and an isolated Chromium binary specified with `CHROME_PATH`.

```sh
node spatial/test_registration.cjs "$VERIFIED_WEBP_DIR"
node spatial/test_comparison.cjs
node spatial/check_regions.cjs
node spatial/check_dual_stains.cjs
node spatial/check_archived_maps.cjs
node spatial/check_comparison.cjs
node tools/check_home_comparison.cjs
```

## Standalone Xenium histology

Ten [GSE306130](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE306130) samples have an independent **H&E reference** below the spatial map. [Moran Amit and Shorook Na’ara, Zenodo 22675354](https://doi.org/10.5281/zenodo.22675354) provide the original slides under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The [study](https://doi.org/10.1016/j.cell.2026.07.031) distinguishes the two cohorts. The thumbnails retain the orientation of the original slides. DAPI supplies the coordinate reference for all ten maps. The H&E thumbnails do not identify mapped cells, accept regions of interest or count toward registered H&E coverage.

| Reference | GEO | Source TIFF | Interpretation |
| --- | --- | --- | --- |
| [TMA_003393](https://skin-multisaid.com/assays/spatial/details.html?dataset=human%3AGSE306130%3ATMA_003393#st-adjacent) | GSM9193806 | TMA1_36606.tif | Multiple cores stained after Xenium |
| [TMA_003406](https://skin-multisaid.com/assays/spatial/details.html?dataset=human%3AGSE306130%3ATMA_003406#st-adjacent) | GSM9193807 | TMA2_41305.tif | Multiple cores stained after Xenium |
| [23_SCC](https://skin-multisaid.com/assays/spatial/details.html?dataset=human%3AGSE306130%3A23_SCC#st-adjacent) | GSM9193797 | 23_SCC.tif | Separate serial section |
| [218_SCC](https://skin-multisaid.com/assays/spatial/details.html?dataset=human%3AGSE306130%3A218_SCC#st-adjacent) | GSM9193799 | 218_SCC.tif | Separate serial section |
| [336_SCC](https://skin-multisaid.com/assays/spatial/details.html?dataset=human%3AGSE306130%3A336_SCC#st-adjacent) | GSM9193800 | 336_SCC.tif | Separate serial section |
| [564_BCC](https://skin-multisaid.com/assays/spatial/details.html?dataset=human%3AGSE306130%3A564_BCC#st-adjacent) | GSM9193801 | 564_BCC.tif | Separate serial section |
| [654_BCC](https://skin-multisaid.com/assays/spatial/details.html?dataset=human%3AGSE306130%3A654_BCC#st-adjacent) | GSM9193802 | 654_BCC.tif | Separate serial section |
| [723_SCC](https://skin-multisaid.com/assays/spatial/details.html?dataset=human%3AGSE306130%3A723_SCC#st-adjacent) | GSM9193803 | 723_SCC.tif | Separate serial section |
| [738_SCC](https://skin-multisaid.com/assays/spatial/details.html?dataset=human%3AGSE306130%3A738_SCC#st-adjacent) | GSM9193804 | 738_SCC.tif | Separate serial section |
| [813_SCC](https://skin-multisaid.com/assays/spatial/details.html?dataset=human%3AGSE306130%3A813_SCC#st-adjacent) | GSM9193805 | 813_SCC.tif | Separate serial section |

The authors’ core layouts and whole-slide tissue patterns independently confirm the array identities. A global affine fit on alternating patches of the 1.7 µm DAPI projections produced held-out 95th-percentile discrepancies of 2.217 µm for TMA1 and 1.739 µm for TMA2. Both exceed the one-pixel limit. For 738_SCC, 447 of 473 patches matched on the public DAPI image, yet six of 711 local squares failed the H&E cell-center check.

**654_BCC passed both tissue and shifted-center checks.** Its public DAPI image has 6.8 µm pixels, too coarse for a direct comparison at the required resolution. We used the 1.7 µm level-3 DAPI projection from the same source and verified its coordinate axis against the public map. All 309 held-out patches matched, with a 95th-percentile error of 0.724 µm. Of 150,218 mapped cell centers, 150,213 were eligible for comparison. The H&E signal at those centers was 1.623 times the mean signal at shifted positions. All 464 tested squares showed a positive difference.

**813_SCC passed the same checks.** Both searches ranked the named specimen first among ten candidates. On the 1.7 µm projection, 537 of 546 held-out patches matched, with a 95th-percentile error of 1.257 µm. The two alternative candidates matched zero patches. Of 187,005 mapped centers, 186,996 supported all shifts. H&E signal at these centers was 1.814 times the shifted mean, with positive differences in all 830 squares.

The serial-section images provide tissue context only. These checks cannot establish that the H&E and Xenium images depict the same physical section. The sample archives lack the independent nuclear outlines used for registered Xenium overlays.

Keep 4_SCC and 6_BCC unlinked. Each scan's tissue geometry agreed more closely with the other sample's DAPI image. That disagreement cannot establish which source to correct. Use only the reviewed sample pairs above. The [review register](review_status.cjs) reports these separate images in the Xenium H&E columns and preserves the donor columns and registered-map counts.

### Rebuild the ten tissue previews

Download the ten listed TIFFs from the linked Zenodo record into `$TIFFS`. Run [the offline builder](../tools/build_spatial_xenium_references.py) with NumPy, Pillow and cwebp 1.5.0. It checks each TIFF’s SHA-256, averages complete 8 × 8 RGB pixel blocks for the two arrays and 4 × 4 for the serial sections, and checks the reduced RGB bytes. It writes ten metadata-free, 720-pixel-long-edge WebPs by reviewed SHA-256 to `$REVIEW/assets/st-adjacent/`. For a split build, `--reduced` accepts previously verified RGB PNGs with the same stems and enforces the same reduced-pixel and WebP checksums.

```sh
python3 tools/build_spatial_xenium_references.py "$TIFFS" "$REVIEW"
```

## Published H&E panels

The release candidate adds ten published panels for nine Xenium samples. Open **H&E reference** below the spatial map. Selecting a region still uses the verified DAPI coordinates. The original figure orientation, annotations and scale bars are preserved. Use each excerpt for visual context only.

- [Kirby et al., 2025](https://doi.org/10.1172/JCI172595) supplied the post-Xenium wound images in [Supplementary Figure S14D and F](https://pmc-oa-opendata.s3.amazonaws.com/PMC11910212.1/jci-135-172595-s008.pdf#page=14). The authors highlighted the wound area. RLKO2 and WT2 are mirrored relative to the public maps. The WT2 scale bar also disagrees with the approximate DAPI geometry.
- [Lee et al., 2026](https://doi.org/10.1038/s12276-026-01692-5) supplied [S8a](https://pmc-oa-opendata.s3.amazonaws.com/PMC13144478.1/12276_2026_1692_MOESM1_ESM.pdf#page=9) and [S9d](https://pmc-oa-opendata.s3.amazonaws.com/PMC13144478.1/12276_2026_1692_MOESM1_ESM.pdf#page=10). Each covers a small part of the published map.

The two mouse studies use [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). We extracted only the indicated figure panels and encoded their rendered pixels as lossless WebPs. Each specimen ranked first in two independent comparisons against the other specimens in the study. One compared the H&E image with DAPI. The other compared the authors’ accompanying plot with the released cell centers. All 177,803 public positions matched their source identifiers within 0.0005 µm on each axis. The percentages below estimate the fraction of released centers within a panel’s approximate rectangular footprint. They cannot establish the accuracy of local alignment.

| Specimen | GEO | Figure | Estimated frame coverage | Caution |
| --- | --- | --- | ---: | --- |
| [RLKO1](https://skin-multisaid.com/assays/spatial/details.html?dataset=mouse%3AGSE278431%3ARLKO1#st-adjacent) | [GSM8546224](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM8546224) | S14D row 1 | 99.99% | Author wound highlight |
| [RLKO2](https://skin-multisaid.com/assays/spatial/details.html?dataset=mouse%3AGSE278431%3ARLKO2#st-adjacent) | [GSM8546225](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM8546225) | S14D row 2 | 100.00% | Mirrored |
| [RLKO3](https://skin-multisaid.com/assays/spatial/details.html?dataset=mouse%3AGSE278431%3ARLKO3#st-adjacent) | [GSM8546226](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM8546226) | S14D row 3 | 99.91% | Author wound highlight |
| [WT1](https://skin-multisaid.com/assays/spatial/details.html?dataset=mouse%3AGSE278431%3AWT1#st-adjacent) | [GSM8546227](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM8546227) | S14F row 1 | 100.00% | Author wound highlight |
| [WT2](https://skin-multisaid.com/assays/spatial/details.html?dataset=mouse%3AGSE278431%3AWT2#st-adjacent) | [GSM8546228](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM8546228) | S14F row 2 | 99.96% | Mirrored, scale uncertain |
| [WT3](https://skin-multisaid.com/assays/spatial/details.html?dataset=mouse%3AGSE278431%3AWT3#st-adjacent) | [GSM8546229](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM8546229) | S14F row 3 | 100.00% | Author wound highlight |
| [E18_reseg](https://skin-multisaid.com/assays/spatial/details.html?dataset=mouse%3AGSE286129%3AE18_reseg#st-adjacent) | [GSM8718496](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM8718496) | S8a | 11.45% | Partial field |
| [PD2_reseg](https://skin-multisaid.com/assays/spatial/details.html?dataset=mouse%3AGSE286129%3APD2_reseg#st-adjacent) | [GSM8718497](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM8718497) | S9d | 29.42% | Partial field |

### Human overview and detail

[Durgin et al.](https://doi.org/10.1172/jci.insight.198021) show an H&E overview and a magnified field in [Supplemental Figure S5A and B](https://pmc-oa-opendata.s3.amazonaws.com/PMC12892907.1/jciinsight-11-198021-s115.pdf#page=7). The caption, Table S1 and [GEO record](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM9079620) identify [B3 Pustule](https://skin-multisaid.com/assays/spatial/details.html?dataset=human%3AGSE301280%3A11629-JD-1_B3_Pustule#st-adjacent). This section ranked first against all 23 DAPI images and all 24 point maps. Its 40,995 centers fall within the overview frame. About 9.8% fall within the detail. The [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) excerpts retain the printed scale bars, inset rectangle and original orientation, rotated about 180° from DAPI.

### Possible matches linked to the original

[Xue et al.](https://doi.org/10.1038/s41467-025-62270-3) show H&E fields with cell overlays. The cell patterns suggest a match between [Supplementary Fig. 1A](https://pmc-oa-opendata.s3.amazonaws.com/PMC12297709.1/41467_2025_62270_MOESM1_ESM.pdf#page=1) and GSM8788015, and between [Fig. 5H, E-Yd1](https://pmc-oa-opendata.s3.amazonaws.com/PMC12297709.1/PMC12297709.1.pdf#page=10) and GSM8788019. Each candidate led across all five released maps and eight orientations. The figures omit sample accessions. Link to the originals only, label both matches as possible, and withhold the references if the underlying DAPI image changes.

### Rebuild and verify

Download the three linked supplement PDFs and preserve their original names. The builder checks their hashes, page dimensions, panel bounds, and the decoded pixels of each WebP. Use Poppler 26.02.0 and libwebp 1.5.0 to reproduce the reviewed bytes.

```sh
python3 -B tools/build_spatial_paper_references.py "$PDF_DIR" "$OUTPUT"
python3 -B tools/build_spatial_paper_references.py "$PDF_DIR" "$OUTPUT" --verify
```

Compare the nine dataset IDs, accessions and ten figure hashes in `references.json` with `paperPanels` in `shared_web/assets/spatial-adjacent.js`. Only the ten WebPs belong in `assets/st-adjacent/`. Keep these excerpts outside the registered stain index and ROI exports.

## Adjacent MERFISH histology

Open [D077 S01 R01](https://skin-multisaid.com/assays/spatial/details.html?dataset=human%3AS-BIAD2376%3AD077_SKIN_NS_S01_R01#spatial-map) and expand **Adjacent H&E sections** below the map. [The study methods](https://pmc.ncbi.nlm.nih.gov/articles/PMC13083264/) describe separate sections. A shared donor provides tissue context only. Adjacent H&E cannot identify the same cells, set a coordinate transform or transfer a drawn region.

[Paula Restrepo and Andrew L. Ji, BioImage Archive S-BIAD2376](https://doi.org/10.6019/S-BIAD2376) provide the slides under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Match only the archive's explicit donor list. Of 114 samples, 99 have one or two donor previews, 11 have a grouped slide preview and four have no donor match. The grouped slides contain multiple unlabeled pieces. The archive lists only D042 for `D041-D043_mohs.ndpi`. Do not assign any one piece to D042. The 19 reviewed WebPs contain tissue views from the reduced image pyramid. Exclude label and macro images, strip metadata and never infer donor IDs from numeric ranges. These previews do not change the count of registered H&E maps.

[Supplementary Table 1](https://static-content.springer.com/esm/art%3A10.1038%2Fs41588-026-02552-8/MediaObjects/41588_2026_2552_MOESM3_ESM.xlsx) confirms all 114 sample barcodes, donors, runs and regions. The four unmatched samples in rows 3–6 belong to D004, D011 and D018, who are absent from all 19 H&E donor lists. The two D018 regions belong to distinct imaging runs. Neither the sample names nor donor links establish that a particular H&E scan depicts the same section.

Use [the extraction tool](../tools/build_spatial_adjacent.py) with the archive file manifest. Inspect each candidate before approving its checksum. Copy the verified slide table into the component and serve the approved WebPs from `assets/st-adjacent/`. Run the shared tests after both builders have populated the same preview directory. They verify donor membership, specimen identities, original sizes, file hashes, deep links, keyboard focus, loading, cancellation and failure recovery.

```sh
python3 tools/build_spatial_adjacent.py "$MANIFEST" "$REVIEW" --fetch
python3 tools/build_spatial_adjacent.py "$MANIFEST" "$REVIEW" --reviewed "$REVIEW/reviewed.json"
node verify_spatial_adjacent.cjs "$REVIEW" "$MANIFEST"
node spatial/check_annotation_exports.cjs
```
