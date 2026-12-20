# Comparing GeoMx areas

[Compare KRT14](https://skin-multisaid.com/assays/spatial/cross-study.html?dataset=human%3AGSE166120%3AGSE166120&compare=human%3AGSE220998%3AGSE220998&gene=KRT14) and choose **Show area values** to inspect a reporter. Search by any part of an ID. Select a bar for the complete ID and original value. The JSON includes the sample summary and, while expanded, every area in that reporter. The display number is one-based. Source rows in the export are zero-based.

The eight panels cover 751 pooled areas. These descriptive results retain the source review status. Areas have no point coordinates and can share donors. Each panel uses its own scale. Differences in levels across studies can reflect the assay or preparation.

| Panel | Area values | Study summary |
| --- | --- | --- |
| GSE166120, GSE168013 (both panels), GSE182825, GSE294009 | Counts for the selected reporter | Counts per million per reporter |
| GSE220998, GSE221000 | log2(1 + deposited Q3) | Mean of those values |
| GSE319968 | Filtered target counts | Counts per million |

A positive floor in the Q3 and filtered panels limits interpretation of detection. The five probe panels show each reporter separately. The [physical QC](SPATIAL_QC.md) separately combines counts within each accepted target.

## Public records

The public Cross-study Comparison table confirms membership for the exact target. Region Explorer supplies unique area IDs and source rows. Its ID set must agree with the overview. Region Comparison supplies sparse triples. A numeric search can retrieve other source columns. The reader sorts on source column, keeps exact matches and checks uniqueness, the positive count and the total against the summary. The Q3 total permits two parts per million for rounding. Counts must match exactly. Unrecorded rows become zeros only after reconciliation. If the first two 2,500-row pages do not establish a complete column, the reader retains only the summary. Absent targets stay unavailable.

## Rebuilding the public reporter dictionary

Download the four study platform references linked below to a directory. Keep their original names. Run the following from the web directory with NumPy and SciPy available.

```sh
python3 -B spatial/build_area_probes.py /path/to/references
node spatial/test_area_expression.cjs
```

The builder checks each file against the [reference digests](physical_geomx.py). It retains endogenous reporter IDs and display names. The released lookup contains no area values. The browser checks its integrity on demand. The GSE168013 expanded panel uses embedded names, with a workbook cross-check wherever a reporter overlaps. Compound names such as KRT6A/B/C match only the full label.

- [GSE166120 Alpha CTA](https://ftp.ncbi.nlm.nih.gov/geo/series/GSE166nnn/GSE166120/suppl/GSE166120_Alpha_CTA_v2.0.pkc.txt.gz)
- [GSE168013 platform workbook](https://ftp.ncbi.nlm.nih.gov/geo/series/GSE168nnn/GSE168013/suppl/GSE168013_200825_CTA_Dev_platform_file.xlsx)
- [GSE182825 TAP WTA](https://ftp.ncbi.nlm.nih.gov/geo/series/GSE182nnn/GSE182825/suppl/GSE182825_TAP_H_WTA_v1.0.pkc.gz)
- [GSE294009 WTA](https://ftp.ncbi.nlm.nih.gov/geo/series/GSE294nnn/GSE294009/suppl/GSE294009_Hs_R_NGS_WTA_v1.0.pkc.gz)
