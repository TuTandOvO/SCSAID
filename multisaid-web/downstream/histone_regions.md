# Histone regional signal profiles

The regional panel complements the sealed genome-wide TSS analysis. It uses each of the 349 preferred BigWig files, retaining all 324 original experiments and 45 studies. Five GSE226425 H3K27ac libraries use corrected deduplicated fragment CPM. The database contains quantitative values and coverage; source tracks remain on the processing server.

## Regions and units

The 11 demo genes are KRT14, KRT5, KRT16, KRT17, FLG, IVL, S100A8, STAT3, TP63, COL1A1 and MKI67. Both assemblies have a unique primary-chromosome protein-coding match for every panel member. The mouse Tp63 ortholog is registered by its reference symbol Trp63. The registry retains native gene identifiers and coordinates. The reference files are the archive's hg38 and mm10 gene tables.

| Profile | Interval and orientation | Bin unit |
| --- | --- | --- |
| TES | ±3,000 bp around the annotated 3′ gene boundary, oriented 5′→3′; queries can select ±1,000 or ±2,000 bp | 100 bp |
| Gene body | Annotated genomic span from transcription start to termination; reverse negative-strand genes | 50 equal fractional bins; integer genomic edges calculated separately for each gene |
| Genomic interval | 10,000 bp around each panel gene's TSS, anchored to the nearest lower 100 bp genomic boundary; display from lower to higher coordinate | Any contiguous range of full 100 bp bins inside a registered window; 1-based inclusive input and output |

Original tracks use exact arithmetic means of finite BigWig values. Uncovered bases do not contribute and wholly uncovered bins return null. The five corrected tracks use the implicit-zero sparse-fragment policy from the archived TSS pipeline: sum of stored values divided by genomic bin length, including uncovered bases as zero. In both cases `covered` counts only finite explicitly stored positions. A missing chromosome, bad interval, changed source or failed independent readback rejects the build. Aggregation over genes weights each available gene equally, with per-bin measured-gene counts.

Comparisons are descriptive and restricted to the same study, assembly and assay. Antibody, modification, tissue and other sample-specific differences affect interpretation; comparison traces retain their mark and library identity. The selected native track normalization is preserved. Other loci require a separate computation against their own genomic intervals. All products retain the source scientific HOLD.

## Generation and validation

```sh
python build_histone_regions.py /absolute/epigenomics_internal_20261203 /new/destination/histone-regions.sqlite
python validate_histone_regions.py /directory/containing/index
```

Use Python 3.9+, NumPy and pyBigWig with NumPy support on the compute node. Each build hashes the source track, matches corrected tracks and reference gene tables against the sealed release manifest, checks file size/mtime stability during extraction, and prints a JSONL readback suitable for archiving. It cross-checks coverage and means for two bins of every gene/profile against an independent overlap integral over the original BigWig interval records. On success the temporary SQLite file passes an integrity check and is atomically renamed. A fresh output directory is required for a separate attempt.

The viewer reads only the prepared database. Read `histone_regions` from the Histone API catalog. Query `histone-regions` with `library`, `mode` (`tes`, `body` or `region`), optional `compare`, and optional comma-separated `genes` (symbols or stable IDs). TES accepts `window=1000|2000|3000`; region accepts e.g. a catalog-supplied `chrom:window_start-window_end`. The returned `series` include individual gene values, coverage, source checksums and their mean. `format=tsv` streams individual gene/bin measurements; missing means are empty.
