# Spatial reference coverage

All 398 public point maps have a registered visual reference. The 398 samples have 443 verified coordinate axes. Some archived molecular results use a different observation filter. The eight GeoMx datasets have 751 measured areas. Their [selection and export](https://skin-multisaid.com/assays/spatial/regions.html?dataset=human%3AGSE319968%3AGSE319968#roi-selection) use exact area IDs.

| Reference | Maps | How to interpret it |
| --- | ---: | --- |
| [H&E](https://skin-multisaid.com/assays/spatial/?viewer=stain-H%26E) | 202 | 201 Visium or Visium HD sections and one registered Stereo-seq section |
| Histology | 2 | A deposited registered section with no verified stain specification |
| [DAPI](https://skin-multisaid.com/assays/spatial/?viewer=stain-DAPI) | 184 | 72 Xenium focus planes or projections and 112 MERFISH thumbnail views |
| ssDNA | 1 | A registered Stereo-seq nuclear stain |
| Cell outlines | 8 | Deposited cell or adjusted cell-bin polygons |
| Nuclear outlines | 1 | Deposited nuclear polygons. The cell center used to select an observation can lie outside the nuclear polygon. |

## Selection and limits

A region in either pane selects the same measured centers. The exports retain original IDs, the polygon and source units. Source groups, unassigned observations and scSAID marker checks remain separate. A region is a descriptive selection within a biological sample.

- **Histology.** The image scale comes from the source registration. [Study protocols](../tools/spatial_tissue_sources.py) identify stained capture sections. [The keloid study](https://www.sciencedirect.com/science/article/pii/S0022202X22000859) confirms the stain on GSM5494440. GSM8541071 and GSM8541072 keep the generic Histology label because the [Visium methods](https://pmc.ncbi.nlm.nih.gov/articles/PMC12373384/) do not identify the capture slide stain. [GSM9765777](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM9765777) and [GSM9765778](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM9765778) have separate registered H&E and ssDNA scans. Each uses its own adjusted cell-bin frame.
- **MERFISH.** [Paula Restrepo and Andrew L. Ji, A single-cell spatial census of human skin anatomy](https://doi.org/10.6019/S-BIAD2376), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Each thumbnail samples native scan lines, averages horizontal detector values and rescales contrast. Use it for orientation. It does not support quantitative stain intensity or nuclear counting. The acquisition and region must match the submitted transform. Donor-level histology lacks an exact section transform. D077 S07 R02 and S11 R01 have matching Baysor polygons only. One of 11,212 centers lies outside its polygon, which is omitted.
- **Other segmentation.** [GSE314158](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE314158) supports 42,499 outlines for 42,581 released CosMx cells across 116 fields. [GSM9079629](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM9079629) has unusable microscopy metadata and tiles. Its segmentation supports 10,121 outlines for 10,126 cells. The separate [GSM9256713](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM9256713) scan lacks verified registration. Its adjusted GEF provides 68,156 supported outlines for 68,159 bins. Every native observation remains selectable even when its outline is omitted.
- **Mouse Xenium.** Use the deposited [GSE320484](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE320484) cell and [GSE295061](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE295061) nuclear polygons where a validated DAPI preview is unavailable. Check the OME metadata, source image and map coordinates before switching a sample to microscopy.

## Reproduction

Use the matching public responses for each map. Verify any additional SVG ranking axis independently. Never derive a transform by stretching the image to the observation bounds.

1. Prepare source checks with `tools/export_spatial_tissue.py`, `tools/export_spatial_image_axes.py` and `tools/export_spatial_microscopy.py`. For MERFISH use `tools/sample_spatial_mosaic.py` and `tools/export_spatial_mosaic.py`. For boundaries choose the matching `tools/export_*_outlines.py` script. Each script documents its inputs. Keep private receipts and original archives outside the site.
2. Run `tools/build_spatial_tissue.py` on one source per dataset. Supply additional pairs of source checks and public responses with `--additional`. Keep the TSV from `--audit` private. Publish the indexed WebP previews by SHA-256 in `assets/st-histology/` and update the versioned index together.
3. Run the checks below from the web directory. The first two run offline. The public checks use playwright-core and an isolated Chromium binary specified with `CHROME_PATH`.

```sh
node spatial/test_registration.cjs "$VERIFIED_WEBP_DIR"
node spatial/test_comparison.cjs
node spatial/check_regions.cjs
node spatial/check_comparison.cjs
node tools/check_home_comparison.cjs
```
