# Epigenomics Landscape

[Compare studies](https://skin-multisaid.com/assays/methylation/?analysis=landscape) at a human GRCh38 or mouse GRCm38 locus. The browser accepts a symbol, an Ensembl gene ID or a 0-based half-open interval of up to 200 kb. Each track keeps its source assembly and measurement units. Gaps indicate missing measurements. A measured zero remains zero, including in TSV downloads. Cross-study differences can reflect assay, tissue, treatment or batch.

Changing tracks retains the active gene or interval. Draft search text stays in the input until submitted. If a full gene and flanking sequence exceed 200 kb, the viewer starts at the transcriptional end nearest the promoter and labels the partial view. Select a gene model to bring it to the first lane without changing the interval. Histone comparisons carry eligible same-assembly peers into the combined browser.

## Methylation

The five studies include 26 libraries from 40 runs, with 3 human and 23 mouse libraries. The archived preprocessing receipts document Cutadapt 5.2, Bismark 0.25.1 with Bowtie2 2.5.5, and Bismark deduplication. The meeting summary named BWA-MEM. The release uses the bisulfite-aware Bismark alignments.

The [technical review](wgbs/WINDOW_AUDIT.md) compares the original counts with 51 corrected read profiles. All pass the five-percentage-point read-end screen across three reference windows. The sample QC panel distinguishes three ENCODE controls, 11 estimates from a subset of reads and 12 dorsal samples with only mouse-aligned sequence. Each scientific use still needs review.

All 25 paired-end libraries had an original read-2 bias flag. The single-end library lacks a read 2. Use the corrected single-CpG layer for the displayed track. The original native-strand tracks and QC remain accessible for comparison. The scientific review for visualization remains on hold for all 26 libraries.

Each bin reports total methylated reads divided by total reads over corrected CpG anchors at depth ≥5. Group DMRs use the archived GSE231658 comparisons with 1 kb windows, absolute Δβ ≥0.10 and BH q ≤0.05. Higher and lower refer to the first group relative to the second. A library may belong to the same tissue yet fall outside a specific comparison. Membership is displayed separately.

| Comparison | Tested windows | Higher | Lower | Strict subset |
| --- | ---: | ---: | ---: | ---: |
| Dorsal skin, old vs young | 1,841,130 | 0 | 0 | 0 |
| Dorsal skin, old with OSKM induction vs old | 1,766,443 | 13 | 45 | 16 |
| Tail epidermis, old vs young | 1,999,809 | 1,255 | 191,682 | 181,082 |

The two dorsal comparisons share older controls. Treatment and processing effects may overlap. The other four studies lack eligible contrasts. Zero calls after testing, zero hits in the visible interval and no eligible contrast have different messages.

Check the [higher DMR](https://skin-multisaid.com/assays/methylation/?analysis=landscape&assembly=GRCm38&tracks=GSM7295284&locus=chr3:36532500-36536500) at chr3:36534000–36535000 or [lower DMR](https://skin-multisaid.com/assays/methylation/?analysis=landscape&assembly=GRCm38&tracks=GSM7295284,GSM1501997&locus=chr18:30264000-30271000) at chr18:30267000–30268000. The second example includes an independent histone library.

## Histone marks

The three intake manifests partition all 359 source libraries across 47 studies. Public raw reads cover 349 libraries, 45 studies, 452 runs and 731 files. The excluded ten human libraries consist of three under controlled access in GSE118633, five under controlled access in GSE255543 and two with processed data only in GSE188401. Eight other GSE118633 libraries remain. These availability decisions precede quality screening.

The release includes 100 human libraries from 15 studies and 249 mouse libraries from 30 studies, grouped into 324 experiments. Recorded minimum MAPQ was 30 for ChIP-seq and 20 for CUT&RUN and CUT&Tag. The source archive retains GSM774379 with low read retention and GSM5229148 and GSM5229160 with low mapping. The comparison selector excludes these three and five unresolved mark identities in GSE226425. This leaves 341 selectable libraries. FRiP below 1% is flagged for 30 ChIP-seq and six CUT&RUN libraries in the archive. No new quality approval is implied.

For [GSE226425](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE226425), the titles of GSM7074762–GSM7074766 and the [published results](https://pmc.ncbi.nlm.nih.gov/articles/PMC10710069/#fig07) report H3K4me3. Each GEO antibody field specifies anti-H3K27me3. The [CUT&RUN protocol on page 8](https://pmc-oa-opendata.s3.amazonaws.com/PMC10710069.1/pnas.2315096120.sapp.pdf#page=8) lists [Invitrogen MA5-11198](https://www.thermofisher.com/antibody/product/H3K27me3-Antibody-clone-G-299-10-Monoclonal/MA5-11198) for H3K27me3 without identifying the individual libraries. The TSV explains the conflict in `mark` and preserves `archived_target`. The JSON mark stays null. The archived exploratory results cannot establish a change in either mark. Keep these five libraries excluded from comparisons until a corrected record or library log resolves their identities.

Signals use native CPM bigWig means over covered bases. Scales are independent by track. The native signal matrix remains available to examine weak signal outside called peaks. The sequence motif view remains available. Single-study GO and KEGG panels are removed from these browsers.

The [antibody audit](chromatin/identity/README.md) traces the five disputed samples to their original library codes. The [review sheet](chromatin/identity/GSE226425-library-review.csv) lists the evidence needed for each.

## Reproducibility

Run from the web directory. Use a fresh cache when checking a new release. The builder matches study, replicate identity, assembly and manifest coverage across all 349 histone and 26 WGBS libraries. Chromium checks use the public site and require playwright-core and a CHROME_PATH.

```sh
python3 tools/build_epigenomics.py --cache "$(mktemp -d)"
python3 metadata/build.py --check
python3 -m unittest discover -s metadata
node --test tools/test_epigenomics.cjs tools/test_wgbs_export.cjs
node tools/check_chip_mark_conflicts.cjs
node tools/check_epigenomics.cjs browser
node tools/check_epigenomics.cjs details
node tools/check_epigenomics.cjs interact
node tools/check_epigenomics.cjs context
```

The interaction check deliberately intercepts a request in its own test tab to exercise cancellation, failed retrieval and retry. It also verifies an exported positive DMR and independently recomputes read-weighted methylation for a bin. See the [single-cell ATAC audit](atac/REGION_BROWSER.md) and [spatial audit](spatial/SPATIAL_QC.md) for separate coverage and limitations.
