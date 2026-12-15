# Internal epigenomics analysis preview

The ATAC preview opens analyses inside the original sample page. ChIP/CUT uses its study analysis workspace. Both require the downstream preview option. The computational status of each result, including HOLD, diagnostic-only and candidate scope, follows the source release.

- [Feature and source audit](audit.md)
- [Executed scientific and browser checks](validation.md)
- [Library availability matrix and regeneration](availability.md)
- [Differential model contracts, validation and filters](differential.md)
- [Enrichment, motif backgrounds and native peak annotation](enrichment.md)
- [Histone regional measurements](histone_regions.md)
- [Same-donor ATAC–RNA cis associations](paired_links.md)
- [Advanced-analysis eligibility](advanced-audit.md)

## Start an isolated preview

The managed Nginx preview does not proxy the internal downstream archive. Use the standalone preview below for private ATAC and Histone results. Public ATAC results use the separate release-controlled `skin-multisaid-downstream.conf` and its approved result scope.

Use the web directory of this branch, Python 3.9+ with NumPy and h5py, and local storage outside the Git checkout and document root. Offline serving also uses the archived native ATAC H5AD and Histone annotation releases for single-peak feature plots and genomic overlaps. Place these alongside the derived cache under `atac-v8-20261123/` and `chromatin-annotations-20260919/`, respectively. Use the existing native registry and index builders documented in `atac/matrix_api.py` and `chromatin/annotation_api.py`.

```sh
cd multisaid-web
ARCHIVE="$HOME/.cache/multisaid/epigenomics_internal_20261203"
CACHE="$HOME/.cache/multisaid/downstream-preview-20261203"
python -m downstream.mirror "$ARCHIVE" --ssh-host "$HPC_HOST" --ssh-port 17953 --scope runtime
python local_preview.py --port 8878 --downstream-archive "$ARCHIVE" --downstream-cache "$CACHE"
```

The mirror reads the pinned source manifest, verifies each staged file and installs individual files atomically. An authenticated SSH configuration entry can be supplied as `HPC_HOST`. An existing SSH control socket can be passed with `--control`. No credentials are part of the checkout. `--scope metadata` stages the small catalogs and summary curves. A private preview can additionally specify `--downstream-ssh-host` and `--downstream-ssh-control` to fill missing cell/TSS files at first use. Full offline operation uses `--scope runtime` and the installed indexes below.

For the original Histone annotation sample pages, start the existing native loopback service in a separate terminal. Pass `--chip-annotation-port 8893` when starting the preview.

```sh
RELEASE="$HOME/.cache/multisaid/chromatin-annotations-20260919"
python chromatin/annotation_api.py serve "$RELEASE" "$RELEASE/index-v1" --port 8893
```

Open `/assays/accessibility/` and choose a sample. **Data exploration** groups the sample overview, genome browser, peak count matrix, cell-level measurements and existing UMAP. **Downstream analysis** groups the following six sections in sidebar and page order.

| ATAC sample section | Embedded analysis | Scope |
|---|---|---|
| Accessibility Landscape | TSS profile and heatmap | Selected library |
| Peaks & Annotation | Genome-wide peak annotations and distance to TSS | Selected library |
| Cell-type Marker Peaks | Cluster marker rankings, heatmaps and peak accessibility | Selected library and cluster. Cluster IDs can be used without a validated cell-type label |
| Differential Regions | Fitted contrasts, volcano and MA plots, heatmap and peak table | Study and fitted model |
| Gene Activity | Gene activity scores and UMAP | Selected library |
| Gene Activity | Paired RNA and ATAC associations | GSE312129 only, across donors |
| Functional Enrichment | Pathways and motif enrichment | Fitted contrast or library, as identified in the result |

For example, `/assays/accessibility/?dataset=human%3AGSE312129%3AGSM9338143#downstream-differential` opens the differential results for that study from the GSM9338143 sample page. In ChIP/CUT, open `/assays/chromatin/?analysis=downstream`.

The main ATAC inventory contains 66 entries. The preview also lists seven archive-only libraries from GSE227783 and GSE277165 that have peak annotation and motif results. Four GSE308361 libraries use a re-called peak set for their library-level motif result. Their peak coordinates can be compared with the native genome track on the same assembly, while peak counts and row IDs belong to their respective versions.

## Roadmap keratinocyte chromatin states

The Histone genome browser can display the published Roadmap E057 and E058
15-state reference tracks beside a GRCh38 locus. These tracks were lifted
to GRCh38 by Roadmap and represent separate reference epigenomes.
The query clips states to the selected half-open interval and preserves
unmapped bases and overlapping state assignments. The TSV includes the
source URL and the reference BED checksum.

Download `E057_15_coreMarks_hg38lift_mnemonics.bed.gz` and
`E058_15_coreMarks_hg38lift_mnemonics.bed.gz` from the
[Roadmap models directory](https://egg2.wustl.edu/roadmap/data/byFileType/chromhmmSegmentations/ChmmModels/coreMarks/jointModel/final/).
The index builder checks the exact source checksums and GRCh38 coordinate
bounds. Keep the input BEDs and SQLite index outside the document root.

```sh
PYTHONPATH=multisaid-web python3 -m downstream.chromatin_states ROADMAP_DIR chromatin-states.sqlite
python3 multisaid-web/local_preview.py --chromatin-states-index chromatin-states.sqlite
node multisaid-web/verify_chromatin_states.cjs http://127.0.0.1:8789
```

The browser check uses a public GRCh38 Histone experiment and verifies both
reference tracks and their downloadable intervals at desktop and mobile
widths. Roadmap documents the [model and state definitions](https://egg2.wustl.edu/roadmap/web_portal/chr_state_learning.html).

The production route is `GET /api/chromatin/states`. Install the exact
`multisaid-chromatin-states.service` unit and the scoped public Nginx
location, then publish the matching Histone page and scripts. The
checksum-verified SQLite index lives beside `chromatin_states.py` in
`/srv/multisaid/chromatin-states/current`. Check the service over loopback
with `X-MultiSAID-Public: 1` and verify the public Histone workflow before
promoting the release. The service accepts reference-ID and GRCh38 locus
queries up to 500 kb.

### Compare E057 and E058

[Open the comparison](https://skin-multisaid.com/assays/chromatin/?dataset=EXP__human__CHIP__H3K27ac__GSE68257__GSE68257_H3K27ac_NHEK_D__a5fa2ea0d7&chrom=chr1&start=825000&end=833000#state-comparison)
or choose **Compare E057 and E058** under **Chromatin state reference**
in the GRCh38 Histone genome browser. Each row covers the interval up to
the next boundary of either track. A gap on either side takes precedence
over an ambiguous mapping. Agreement is the number of bases with the
same unique state divided by the number with a unique state on both
sides. A window with no comparable bases has no agreement percentage.

The bar and counts describe the full window. The interval filter changes
the table and TSV export. The share link opens the full comparison.
State assignments belong to the two external references, independently
of the experiment selected in the genome browser.

Run the following checks with playwright-core and CHROME_PATH. Place the
original source files above under the short names E057.bed.gz and E058.bed.gz
in ROADMAP_DIR. The checks pin the SHA-256 values, assign states to each
individual base directly from BED and check the exported half-open intervals.

```sh
node multisaid-web/tools/test_histone_reference.cjs
node multisaid-web/tools/check_histone_reference.cjs "$ROADMAP_DIR" "$STAGED_ROOT"
node multisaid-web/tools/check_histone_reference.cjs "$ROADMAP_DIR"
```

## Fit a candidate model on native histone marks

See the [WT1 mouse epidermis workflow](chromhmm_wt1.md) for a source-pinned
two-mark example with four real model fits and independent bin and state
verification. Its results remain internal pending scientific review.

The offline wrapper defaults to `BinarizeBed -peaks` for reviewed narrow peak calls.
Use `--input-mode paired-bam` for read-level binarization of a reviewed mark panel
that can include broad marks. All signal and input control libraries in this mode
must be paired-end BAMs. ChromHMM counts each proper pair once at the fragment
midpoint and uses a corresponding input control for binarization. The wrapper
passes the control directory explicitly and supplies four columns per row to
`BinarizeBam`. [ChromHMM 1.28 manual, pp. 6–9](https://compbio.mit.edu/ChromHMM/ChromHMM_manual.pdf#page=9),
[pinned preprocessing source](https://github.com/jernst98/ChromHMM/blob/419d249bfb4ab4daee77255ea220c27ec3dd2bff/edu/mit/compbio/ChromHMM/Preprocessing.java).

Provide one TSV row per context and histone mark. Each context needs an
evidence reference proving a common specimen or biological pool across
its marks. List the same mark panel in each context and pin the input files,
chromosome sizes and locally installed ChromHMM JAR by SHA-256.
The narrow peak panel columns are tab-separated in this exact order.

```text
context  study  specimen  assembly  mark  accession  bed  sha256  matching_evidence  peak_kind
```

```sh
python3 -m downstream.chromhmm_fit PANEL.tsv PEAK_DIR SIZES.tsv CHROMHMM.jar NEW_OUTPUT \
  --assembly GRCh38 --sizes-sha256 "$SIZES_SHA256" --jar-sha256 "$JAR_SHA256" --states 8
```

The paired BAM panel columns are tab-separated in this exact order.

```text
context  study  specimen  assembly  mark  accession  bam  sha256  matching_evidence  control_accession  control_study  control_specimen  control_assembly  control_bam  control_sha256  control_evidence
```

Use the accession-level evidence for the same specimen or shared biological pool
and verified assembly across marks. Each `control_evidence` must identify the
reviewed relationship between that IP library and its compatible input control,
including any required alignment and library-preparation checks. Enter the same
canonical study, specimen or pool, and assembly on both sides of that pairing.
Marks can reuse a control from that specimen when the source evidence supports it.
The two BAM paths are relative to `BAM_DIR`. Use one signal library per mark per
context and a separate input library.

```sh
JAR_SHA256=4f87091329df1148db1f3c53286efcae2502e95ca9e2310d9fb88762a1baab6d
python3 -m downstream.chromhmm_fit PANEL.tsv BAM_DIR SIZES.tsv CHROMHMM.jar NEW_OUTPUT \
  --input-mode paired-bam --assembly GRCh38 --sizes-sha256 "$SIZES_SHA256" \
  --jar-sha256 "$JAR_SHA256" --states 8
```

Paired mode uses `samtools` to check each staged BAM, compare its chromosome
names and lengths with the pinned sizes file, and check for usable paired-end
records. The preflight scans each unique BAM for unpaired and proper-pair
records. Stage the run on private scratch with room for one copy of each
unique input BAM. Matching records and tool checks are recorded in the
candidate manifest.

The command records the input checksums, the fitted state intervals,
emission probabilities, and the unsegmented partial bins at chromosome
ends. It stores a candidate for scientific review outside the web root.
Select and validate the number of states with the actual specimen panel.
The publicly documented GSE212824 conditions still need an accession-level
specimen or pool receipt before a matched native fit can be reported.

Run `python3 -m unittest downstream.test_chromhmm_fit` from `multisaid-web`
to check the input, tool command, and candidate output contracts with fixture
data and mocked subprocesses.

## Staging prepared data

Start with a new private directory. Use the signed-off run's manifests and read-only rsync or scp, then check the files locally before enabling the preview. The following layout uses `A=cjh/ATAC/<RUN_ID>` and `H=cjh/CHIP_CUT/<RUN_ID>` beneath the project data root. Keep the originals and the actual submitted LSF files with the run.

| HPC output | Location under local cache | Check |
|---|---|---|
| `A/differential/cache/differential/` | `differential/` | `A/differential/cache.sha256` covers prepared statistics and included donor designs |
| `A/annotation/annotation.sqlite` | `annotation.sqlite` | `annotation.sha256`, native source peak counts and GTF readback |
| `A/annotation/attempt02/enrichment.sqlite` | `enrichment.sqlite` | Attempt 02 receipt verifies native Histone AME source statistics |
| `A/annotation/reactome_projection_a1/reactome.sqlite` | `reactome.sqlite` | `reactome.sha256` and per-model eligibility receipts |
| `A/profile_heat/` and `H/profile_heat/` | `profile_heat/ATAC/` and `profile_heat/Histone/` | Each directory has a separate `SHA256SUMS` |
| `A/paired_links_a1/paired_links.json` | `paired_links.json` | Frozen donor matrices, original 10x readback, independent statistics and eligible panel |
| `H/histone_regions/` prepared SQLite | `histone-regions.sqlite` | Source-track hashes, cross-readback and derived checksum |

The actual historical LSF flags, result paths, input parameters and job IDs are preserved under `cjh/log/<RUN_ID>/`. On a new run use new output directories. The compute scripts in this package accept explicit input and destination paths. GO/KEGG and differential readers consume frozen results. The new Reactome preparation requires the version 98 Entrez mapping file and the same species-specific NCBI gene info as the archived ORA.

```sh
python -m downstream.reactome prepare-reference "$REACTOME98_NCBI" "$NEW_REFERENCE"
python -m downstream.reactome compute "$ARCHIVE" ATAC "$NEW_REFERENCE" "$NCBI_GENE_INFO" "$NEW_ATAC_ORA"
python -m downstream.reactome compute "$ARCHIVE" Histone "$NEW_REFERENCE" "$NCBI_GENE_INFO" "$NEW_HISTONE_ORA"
python -m downstream.build_profile_heat "$ARCHIVE" "$NEW_ATAC_HEAT" ATAC
python -m downstream.build_profile_heat "$ARCHIVE" "$NEW_HISTONE_HEAT" Histone
```

Compute the genome-wide projections through LSF. ATAC sums adjacent 50 bp strand-oriented insertion bins and normalizes per million retained insertions. Histone averages covered-base signal; the corrected fragment tracks use the archived zero policy. A TSS gene-set heatmap contains 40 genomic-order blocks, each with its measured-gene count. A custom list returns separate genes. Cluster-level gene activity uses all measured nuclei and counts per 10,000 native peak counts. Gene expression is outside the scope of this measure.

## HTTP interface

Every route below begins with `/api/downstream/` and requires `module=ATAC` or `module=Histone`. Use catalog IDs. Eligible fitted group pairs, study, assembly, cell context and version are returned in the catalog. Choosing a different model changes the comparison. The HTTP service reads the selected results without submitting jobs.

| GET route | Main parameters and result |
|---|---|
| `catalog` | Study catalog, fitted contrasts, selected sample versions, enrichment record IDs, marker libraries and eligible Histone experiments and region panels |
| `differential` | `contrast`, `view=table/plot/heatmap/design`, FDR, effect, search, sort and pagination. Full filtered export with `format=tsv` |
| `enrichment` | `result`, `q`, `category`, `fdr`, `offset`, `limit`, `sort`, `order`; `logo` for eligible motif IDs. Includes ATAC genome-wide annotation and distances. Full filtered TSV |
| `profile` | `library`, `grid=curve/heat`, `set=all/coding`, optional comma-separated exact `genes`, symmetric `window` from 50 to 3,000 bp. Client can trim the two sides independently. JSON or TSV |
| `activity` | ATAC `library` and `gene`. Bounded UMAP points and all-cell cluster summaries, quartiles and empirical histograms. TSV includes cluster summaries |
| `markers` | ATAC `library`, `cluster`, `fdr`, `min_effect`, `all`, `offset`, `limit`. Source test statistics and native coordinates. Full filtered TSV |
| `marker_view` | `view=heatmap` returns detection fractions across clusters plus positional annotations; `view=feature&peak_row=…` joins an exactly matched native peak-count vector to this library's cells. Recalled and V8 axes are distinguished |
| `overlap` | Two to four indexed Histone experiment IDs of one assembly. Exact intersection membership filters and pagination, genomic spans, shared/unique counts and base-pair Jaccard. Full filtered TSV |
| `paired-links` | GSE312129 only. Indexed gene and genomic region, FDR, sort, pagination and full TSV. Region detail returns the individual donors underlying each tested association |
| `histone-regions` | Histone `library`, optional matched `compare`, `mode=tes/body/region`, `genes`, `window` or `locus`. Exact measured bins and covered-base counts. JSON or TSV |

JSON errors distinguish an unknown catalog entry, invalid options, and a missing local release file. A valid test or filter returning zero rows retains a zero count. Plots draw bounded samples; the differential TSV includes all matching regions. Browser figure exports use SVG or PNG. Histone overlaps are descriptive and assembly matched, including comparisons between marks. Differential statistics stay within the fitted biological design.

## Repeat the checks

```sh
python downstream/validate_differential.py "$ARCHIVE" "$CACHE"
python -m downstream.validate_signals "$ARCHIVE"
python -m downstream.validate_marker_overlap "$HOME/.cache/multisaid"
node verify_downstream.cjs http://127.0.0.1:8878
```

The browser check uses Playwright Chromium. Set `PLAYWRIGHT_PATH`, `CHROME_PATH` or `DOWNSTREAM_QA_DIR` when using a shared runtime or saving screenshots. Genome-wide annotation and enrichment validation commands are in the linked methods. The release remains internal/HOLD. Any future public deployment requires a separate approved data allowlist, version reconciliation with the live checkout and an explicitly authorized promotion. The branch push only records development history.
