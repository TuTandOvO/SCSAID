# Spatial reference coverage

All 398 public point maps have a registered visual reference. The 398 samples have 443 verified coordinate axes. Some archived molecular results use a different observation filter. The eight GeoMx datasets have 751 measured areas. Their [selection and export](https://skin-multisaid.com/assays/spatial/regions.html?dataset=human%3AGSE319968%3AGSE319968#roi-selection) use exact area IDs.

| Reference | Maps | How to interpret it |
| --- | ---: | --- |
| [H&E](https://skin-multisaid.com/assays/spatial/?viewer=stain-H%26E) | 212 | 201 Visium or Visium HD sections, one Stereo-seq section and ten Xenium sections |
| Histology | 2 | A deposited registered section with no verified stain specification |
| [DAPI](https://skin-multisaid.com/assays/spatial/?viewer=stain-DAPI) | 188 | 76 Xenium focus planes or projections and 112 MERFISH thumbnail views |
| ssDNA | 1 | A registered Stereo-seq nuclear stain |
| Cell outlines | 5 | Deposited cell or adjusted cell-bin polygons |

Ten Xenium maps have two stains. The 398 point maps use 404 distinct preview files including alternate views. The ten matched Xenium sections also have lossless H&E downloads.

## Selection and limits

A region in either pane selects the same measured centers. The exports retain original IDs, the polygon and source units. Source groups, unassigned observations and scSAID marker checks remain separate. A region is a descriptive selection within a biological sample.

- **Histology.** The image scale comes from the source registration. [Study protocols](../tools/spatial_tissue_sources.py) identify stained capture sections. [The keloid study](https://www.sciencedirect.com/science/article/pii/S0022202X22000859) confirms the stain on GSM5494440. GSM8541071 and GSM8541072 keep the generic Histology label because the [Visium methods](https://pmc.ncbi.nlm.nih.gov/articles/PMC12373384/) do not identify the capture slide stain. [GSM9765777](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM9765777) and [GSM9765778](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM9765778) have separate registered H&E and ssDNA scans. Each uses its own adjusted cell-bin frame.
- **MERFISH.** [Paula Restrepo and Andrew L. Ji, A single-cell spatial census of human skin anatomy](https://doi.org/10.6019/S-BIAD2376), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Each thumbnail samples native scan lines, averages horizontal detector values and rescales contrast. Use it for orientation. It does not support quantitative stain intensity or nuclear counting. The acquisition and region must match the submitted transform. Donor-level histology lacks an exact section transform. D077 S07 R02 and S11 R01 have matching Baysor polygons only. One of 11,212 centers lies outside its polygon, which is omitted.
- **Other segmentation.** [GSE314158](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE314158) supports 42,499 outlines for 42,581 released CosMx cells across 116 fields. [GSM9079629](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM9079629) has unusable microscopy metadata and tiles. Its segmentation supports 10,121 outlines for 10,126 cells. The separate [GSM9256713](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM9256713) scan lacks verified registration. Its adjusted GEF provides 68,156 supported outlines for 68,159 bins. Every native observation remains selectable even when its outline is omitted.
- **Mouse Xenium.** All six mouse sections in [GSE320484](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE320484) and [GSE295061](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE295061) have validated DAPI previews. Check the OME metadata, source image and map coordinates before updating a preview.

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

4. Copy both sets of images to the verified preview directory. Run the checks below from the web directory. The first two run offline. The public checks use playwright-core and an isolated Chromium binary specified with `CHROME_PATH`.

```sh
node spatial/test_registration.cjs "$VERIFIED_WEBP_DIR"
node spatial/test_comparison.cjs
node spatial/check_regions.cjs
node spatial/check_dual_stains.cjs
node spatial/check_archived_maps.cjs
node spatial/check_comparison.cjs
node tools/check_home_comparison.cjs
```

## Adjacent MERFISH histology

Open [D077 S01 R01](https://skin-multisaid.com/assays/spatial/details.html?dataset=human%3AS-BIAD2376%3AD077_SKIN_NS_S01_R01#spatial-map) and expand **Adjacent H&E sections** below the map. [The study methods](https://pmc.ncbi.nlm.nih.gov/articles/PMC13083264/) describe separate sections. A shared donor provides tissue context only. Adjacent H&E cannot identify the same cells, set a coordinate transform or transfer a drawn region.

[Paula Restrepo and Andrew L. Ji, BioImage Archive S-BIAD2376](https://doi.org/10.6019/S-BIAD2376) provide the slides under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Match only the archive's explicit donor list. Of 114 samples, 99 have one or two downsampled tissue previews, 11 have only grouped slide links and four have no donor match. The 16 reviewed WebPs contain tissue views from the reduced image pyramid. Exclude label and macro images, strip metadata and never infer donor IDs from numeric ranges. These previews do not change the count of registered H&E maps.

Use [the extraction tool](../tools/build_spatial_adjacent.py) with the archive file manifest. Inspect each candidate before approving its checksum. Copy the verified slide table into the component and serve the approved WebPs from `assets/st-adjacent/`. The tests verify donor membership, original sizes, file hashes, keyboard focus, loading, cancellation and failure recovery.

```sh
python3 tools/build_spatial_adjacent.py "$MANIFEST" "$REVIEW" --fetch
python3 tools/build_spatial_adjacent.py "$MANIFEST" "$REVIEW" --reviewed "$REVIEW/reviewed.json"
node verify_spatial_adjacent.cjs "$REVIEW" "$MANIFEST"
node spatial/check_annotation_exports.cjs
```
