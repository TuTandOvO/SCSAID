# Standalone MultiSAID website

MultiSAID has its own source tree, navigation, hostname and web root. Its
links to scSAID identify the reference atlas. Cell-level annotations use
the native `Gross_Map` and `Fine_Map` hierarchy where the transfer has
been validated.

[Review decisions and public verification](AI_MINUTES.md)

## Local multi-omics preview

From the repository root run `python3 multisaid-web/local_preview.py` with
Python 3.9 or newer. Open <http://127.0.0.1:8789/assays/mirna/> for the
microRNA sample browser or <http://127.0.0.1:8789/> for this branch's home
page. Use `--port 8790` to choose another port. Press Ctrl+C and rerun the
command after editing source files to rebuild the pages and assets.

The preview builds into a temporary directory and listens on loopback.
The default preview uses the shared site interface and published query
routes. For local ATAC and Histone downstream workspaces, pass both
`--downstream-archive` and `--downstream-cache` with the verified sources
described in [downstream/README.md](downstream/README.md). The private
Histone views are available at `/assays/chromatin/?analysis=downstream`
in that standalone mode.
The microRNA catalogue contains the 741 archived accessions. Tissue and
condition filters use sample fields reported in GEO. Each sample detail
links to the source study and shows the archived run QC decisions. The
expression chart ranks detected mature sequence clusters by sample CPM.
Click a bar or a table entry to inspect its count, CPM and aliases.

By default the sample tools and reviewers read the published multiSAID
APIs over HTTPS. A local copy of the processed release can be used for
the microRNA sample inventory, QC and expression. Build the index with
`python3 multisaid-web/full_catalog/wgbs_mirna.py mirna SOURCE_ROOT INVENTORY_ROOT/mirna`.
The source root follows the processing server's directory layout, including
the pinned eligibility table and the `mirna_processed_v1` release. The
builder verifies the release, count matrices, annotations and accepted runs.
Start the local preview with the resulting index and, when available, the
website server's private miRNA evidence directory:

```sh
python3 multisaid-web/local_preview.py --mirna-inventory INVENTORY_ROOT \
  --mirna-evidence EVIDENCE_DIRECTORY
```

The optional private build checks the two evidence file hashes. For a matched
GSE36236 library and mature accession, the reference panels use miRVerified v4
reporter evidence and the archived Reactome v98 enrichment; their scope and
denominators are shown in the sample view. The focused reviewer reads its
matched library profiles over HTTPS. Keep the local index and private
evidence outside the Git checkout. The separate scRNA-seq application runs
on the website server.

## Build and deployment

Run `python3 multisaid-web/build_site.py /absolute/path/to/new-directory`
from the workspace. The output contains the overview, five assay workflow
pages, release status and shared CSS. The build requires Python’s standard
library. The browser test takes a loopback URL and a screenshot directory.
It runs with Puppeteer by default. Set `PLAYWRIGHT_PATH` to the installed
`playwright-core` directory and `PLAYWRIGHT_ENGINE` to select Chromium,
Firefox or WebKit. An explicit `CHROME_PATH` selects the executable.

### Public website

The public dataset build serves the 1,563 retained catalog records and the
five focused analysis interfaces. The document root is
`/srv/multisaid/public/current`. Build the public release with:

```sh
python3 multisaid-web/build_site.py /absolute/path/to/new-directory \
  --public-data --with-wgbs-sample-review \
  --release-manifest /data/20261125-chromatin-v1/release-manifest.json
```

To publish the reference panels shown in the microRNA sample browser, add
`--public-mirna-evidence /srv/multisaid/evidence/preview-web` to this command.
The build verifies the SHA-256 hashes of two schema-1 JSON documents and
copies them into the new release. The public nginx routes serve those two
exact filenames. The network uses published reporter interactions from
Haddon, Mahal and Jabbari's [miRVerified v4](https://zenodo.org/records/19744622)
under CC BY 4.0. The enrichment uses [Reactome pathway data](https://reactome.org/license)
under CC0, with release provenance credited to Wright and Weiser's
[v98 archive](https://zenodo.org/records/24067822), deposited under CC BY 4.0.
Both pages include attribution and the MultiSAID processing details.
Eligible sample views match the GSE36236 specimen to one retained library
and its measured mature sequence cluster. Archived QC statuses stay visible.

Copy the R 0.1.1 source package and Python 0.1.0 wheel from `packages/dist`
into `packages/` in the generated document root. `--public` builds the
informational site that was deployed as `20261125-atlas-v2`.

The .com registry delegates `skin-multisaid.com` to `ns1.alidns.com` and
`ns2.alidns.com`. Both authorities return `121.199.48.173` for the apex
and `www`. The configuration in `deploy/skin-multisaid-https.conf`
serves the public site at [skin-multisaid.com](https://skin-multisaid.com/)
and redirects HTTP and the `www` hostname to the HTTPS apex. Both names
use one separate Let's Encrypt certificate. Certbot renews it through
`/var/www/multisaid-acme` and uses the executable
`deploy/reload-multisaid-nginx` script, installed in
`/etc/letsencrypt/renewal-hooks/deploy/`, to check and reload nginx.

The public HTTPS server routes specific read-only endpoints to loopback
services. Install `deploy/skin-multisaid-public-zones.conf` in
`/etc/nginx/conf.d/`. Install `skin-multisaid-public-routes.inc` and
`skin-multisaid-public-api-proxy.inc` in `/etc/nginx/snippets/` with `.conf`
suffixes. The frozen chromatin artifacts have their own versioned route
under `/data/20261125-chromatin-v1/`. The public miRNA catalog returns the
count of excluded runs.

The native scRNA-seq gateway serves Browse, full Dataset Details,
Integrated UMAP, the five Navigate tools, Help and Download on the
MultiSAID origin. It requests the existing scSAID services over loopback
in production. Publish the matching `shared_web/assets/site-header.js`
before activating a native runtime release. The native gateway marks its
pages so the shared Navigate menu can link to the verified same-domain
routes.
Install `scrna_public.py`, `scrna_gateway.py`, `scrna_navigate.py` and
`scrna_about.py` together under `/srv/multisaid/scrna-public/` and enable
`multisaid-scrna-public.service`.
Install `skin-multisaid-scrna-public.inc` as
`/etc/nginx/snippets/skin-multisaid-scrna-public.conf` for the public vhost.
The public zones include defines the concurrency limit for psoSpotter
uploads. Verify the prepared gateway and Nginx route scopes together
before activation.
The gateway limits analysis submissions to the named same-origin routes
and isolates analysis and psoSpotter cookies. Approved download hashes
are pinned in source. Public releases activate independently of the preview
workflow. The original Feedback widget must authorize the MultiSAID
hostname in Cloudflare Turnstile before visitors can submit feedback.

```sh
node multisaid-web/verify_public_scRNA.cjs https://skin-multisaid.com
node multisaid-web/verify_scrna.cjs https://skin-multisaid.com
node multisaid-web/verify_dataset_browser.cjs https://skin-multisaid.com --public-data
```

### Private preview

The private preview uses the frozen 1,563-record inventory across ATAC,
spatial transcriptomics, WGBS, microRNA, and chromatin.
Build it with `--with-full-inventory --with-atac-review --with-spatial-review
--with-mirna-review --with-mirna-targets --with-mirna-enrichment
--with-chromatin-review --with-wgbs-review`.
The nginx configuration accepts
`skin-multisaid.com` and `www.skin-multisaid.com` on `127.0.0.1:9189`. It
returns 421 for other hostnames. The preview disables indexing and serves
its static assets, reviewer APIs, and the scoped scRNA-seq gateway over loopback.

#### Automated preview deployment

Push to `multisaid-preview` in `TuTandOvO/SCSAID` to run
`.github/workflows/multisaid-preview.yml`. The job verifies the commit, builds
the private site and sends a checksummed archive over SSH. The existing scSAID
deployment uses its own branch and workflow.

The `MULTISAID_PREVIEW_SSH_KEY` repository secret authenticates the dedicated
`multisaid-preview-ci` account. On the host, root installs `deploy/preview-ssh.sh`
as `/usr/local/libexec/multisaid-preview-ssh` and `deploy/receive-preview.py`
as `/usr/local/libexec/multisaid-preview-receive`. The authorized key is restricted
to the bridge, and the account’s sudo rule permits only the receiver with no
arguments. Receiver updates are installed by a server administrator.

The build uses `--defer-mirna-evidence`. The receiver adds the two verified
miRNA JSON inputs from `/srv/multisaid/evidence/preview-web/` on the host.
After a successful deployment, `/preview-release.txt` on the private preview
returns the deployed Git SHA. A failed smoke test restores the previous release.

The five assay pages show the analysis tools and scientific evidence
available for each dataset.
The current nginx preview routes the full inventory API and all five
focused reviewers on loopback.

The private header has a **Multi-omics** menu for Spatial Transcriptomics,
Epigenomics (WGBS, ATAC-seq and Histone ChIP/CUT), and microRNA. The catalog
route has a current-page link, and a focused reviewer identifies its
parent assay. The mobile drawer and the desktop menu share destinations.
Both the header and Home open scRNA-seq on the MultiSAID origin. The native
Navigate tools and About still need their own MultiSAID routes.

```sh
node multisaid-web/verify_multiomics_navigation.cjs http://127.0.0.1:8797
```

### scRNA-seq preview

The shared header and Home link to `/browse.jsp` on the MultiSAID origin.
The private preview uses `scrna_gateway.py` on port 9196 for the native
scSAID Browse and Details pages. The gateway requests the existing
scSAID virtual host over verified loopback HTTPS, adds the MultiSAID
header, and serves the original analysis controls and scripts.
Cell Proportion, Cell Clustering, DEG Results, Gene Set Scoring,
Cell–Cell Communication, Enrichment Analysis, Regulatory Network, and
AI Interpretation use their scSAID services through the MultiSAID origin.
The Browse selection opens the Integrated UMAP viewer on that origin.
AI Interpretation uses the preview's own session cookie and requires
the user to choose a provider, supply their API key, and give consent.
The scSAID enrichment servlet serves sample GSEA and ORA by dataset
accession. The public comparison workflow has a separate worker.

Install the gateway unit and the scRNA preview snippet referenced by
`deploy/skin-multisaid-preview.conf` on the private website host. The
generated header fragment is under `includes/` in the active release.
Verify same-origin navigation, native analysis controls, and the
representative UMAP annotation selector through the private loopback listener:

```sh
node multisaid-web/verify_scrna.cjs http://127.0.0.1:9189 --private-inventory
```

Public SAID209 acceptance used `COL1A1` and `COL1A2` with `Gross_Map`.
AUCell, Scanpy and UCell each returned 338 finite cell scores across eight
groups. Group means and medians reconciled with the returned cell scores.
The ssGSEA and GSVA charts display one score per cell-group mean profile.
Each method returned eight distinct scores in the same acceptance case.
Their MultiSAID worker reports the native NES for ssGSEA and ES for GSVA.
The `group_scores` field preserves finite scores, including zero, and reports
`score: null` with status `unscored` when GSEApy returns no finite estimate.
The public gateway sends only those two methods to the loopback worker.
Install `scrna_group_scores.py` with the gateway, plus
`deploy/multisaid-group-score.service` and the
`deploy/multisaid-scrna-public-group-score.conf` gateway drop-in.
One directed CellPhoneDB test returned 70 nominally significant
interactions, all Fibroblast to Keratinocyte. The check reconciled its
heatmap counts, dot plot and interaction table. Archived SCORPION targets
and network weights agreed for mouse SAID001/Myc and human SAID209/MYC.

### Public sample-comparison GSEA

On Dataset Details, complete a pairwise DEG comparison, open **Comparison
GSEA**, and choose a shared cell type and a registered gene-set library.
The worker uses the full archived signed Wilcoxon ranking. Positive NES
favors sample A. Each comparison is exploratory and has one sample per side.
Use the original sample panel for sample GSEA and ORA.

`deploy/multisaid-details-gsea.service` serves the worker on `127.0.0.1:18093`.
The gateway drop-in and exact public Nginx include activate the comparison
routes. Verify the isolated worker first. Run these checks on the official
site from `multisaid-web/`.

```sh
python3 verify_details_gsea_service.py https://skin-multisaid.com --gateway --run
node verify_details_gsea_live.cjs https://skin-multisaid.com --run --desktop --mobile
```

### Public psoSpotter

The public gateway runs new psoSpotter jobs on `multisaid-psospotter.service`,
an isolated Tomcat instance on `127.0.0.1:18092`. Prepare the pinned Python
worker with `deploy/prepare-psospotter-worker.py`, then build the Catalina base
with `deploy/prepare-psospotter-app.py`. Use the private, verified copy of the
Tomcat JARs listed in `deploy/psospotter-tomcat-9.0.115.sha256`. The shared
scSAID installation is a read-only source for these inputs.

The worker uses 17,134 one-to-one ortholog rows from Ensembl release 116.
The exact BioMart query is in `deploy/ensembl116-effective-query.xml`. Keep
the normalized TSV and its receipt with the candidate. Verify the direct
worker with `verify_psospotter_service.py` and the two synthetic H5AD fixtures
before enabling the gateway drop-in. Repeat against the official site after
activation. Pass `--psospotter-read-only` to send new jobs to the legacy
service while continuing to serve accepted isolated jobs.

### scRNA-seq Download Center

The private header opens `/download.jsp` on the MultiSAID origin. The
gateway reads the live scSAID download cards and styles over verified
loopback HTTPS. The human and mouse integrated atlases link to their
original Zenodo records. The private `/download-file` route exposes the
native size and availability manifest and the four named sources
`browse`, `all`, `integrate` and `csv`. The files retain the original
attachment names, content types and bytes.

The Download Center and attachment routes are GET/HEAD only. A confirmed
unavailable file disables its card link. When the manifest cannot be
read, the individual downloads remain available to try. The tests verify
all four file hashes and a real Chromium download from the Browse Data card.

```sh
node multisaid-web/verify_download_center.cjs http://127.0.0.1:8797
```

### scRNA-seq Help Center

The private header opens FAQ, Methods, Markers, Pipeline, and Usage through
`/help?topic=…`. Both `/help` and `/help.jsp` default to FAQ. The gateway
reads the native Help template, stylesheet, Markdown, and three PDF figures
over verified loopback HTTPS. Section links support direct URLs, keyboard
activation, and browser history. The mobile layout shows all five topics.

Usage opens Browse and Download on the MultiSAID origin. Its links to Gene
Search, DEG Search, Feature Plot, Compare, and PsoSpotter identify scSAID and
open the original tools there. The browser test checks all topics, source
file hashes, keyboard navigation, and recovery after a document load fails.

```sh
node multisaid-web/verify_help_center.cjs http://127.0.0.1:8797
```

### Spatial Atlas Explorer

In Spatial Transcriptomics Browse, choose **Tissue viewer → Viewer
available** to find registered slides within the current search and facets.
The catalog matches species, study, and sample against the registered
viewer catalog before paginating. Eligible rows link to their exact
slide. The viewer's return link restores the filtered Browse and dataset
Details. The current release has 406 Spatial records and 10 registered
Visium slides.

```sh
node multisaid-web/verify_spatial_atlas.cjs http://127.0.0.1:8797
```

### Spatial Region Explorer

Open a registered Visium slide from its Spatial Transcriptomics dataset page.
Draw a rectangle over the map or enter four coordinates in registered image
pixels. The selected region stays in place when the gene, histology, or fit
changes. A region includes retained spots whose centers fall inside it.
Region statistics distinguish measured zeros from off-panel features. CSV
export includes spot barcodes, image coordinates, QC, and gene measurements.
The region tool uses the ten registered GSE312129 slides from the existing
reviewer.

```sh
node multisaid-web/verify_spatial_region.cjs http://127.0.0.1:8797
```

### Spatial region comparison

Open [Interactive Region Explorer](https://skin-multisaid.com/assays/spatial/regions.html?dataset=human%3AGSE312129%3ASSC1&gene=KRT14).
Drag or tap two corners, or choose **Enter region coordinates** to type rectangle corners or polygon vertices in the displayed units. Observations on the boundary count. Select two regions from one sample and gene to compare counts, mean, median and percentage above zero. Toggle **Exclude shared observations** to remove shared indices from both regions. Missing expression stays blank in exports and measured zeros count toward the denominator.

**Download comparison** exports both polygons, sample, gene, observation axis, source, review status, overlap policy and full precision summaries. **Download all selected ROIs** exports the observation rows. The differences are descriptive. Regions from one sample cannot establish replicated differential expression.

Under **Compare a gene panel**, enter up to 20 exact gene names. For the SSC1 example, try `KRT14, COL1A1, KRT5, KRT10, DCN, ACTA2`. Choose **Compare genes** and select mean, median, percent above zero, measured count or missing count. Changing the overlap policy reuses the loaded measurements. Changing the region pair clears the panel results. **Download gene panel (CSV)** saves all metrics, both polygons, source and review status. Unavailable or mismatched vectors have blank metrics. A measured zero is included in the calculation.

Run the browser regression offline with Playwright Core and a Chromium executable configured via `CHROME_PATH`.

```sh
node multisaid-web/tools/check_spatial_regions.cjs
```

### Spatial Molecular Patterns

Choose a comparison slide in the Visium viewer to inspect the displayed
feature on two registered sections. Both maps start at zero and use the
largest retained spot value across the pair as their shared color scale.
The plotted value is log(1 + UMI per 10,000 panel UMIs). Eligible slides
share the study, species, platform, and probe panel. Each map reports its own
retained-spots denominator, detected count, and gene UMIs. The viewer URL
can specify the comparison with `compare=SSC10`.

```sh
node multisaid-web/verify_spatial_patterns.cjs http://127.0.0.1:8797
```

### Spatial Co-detection

Choose a second feature in the Visium viewer and compare with the displayed
gene on a whole slide or within a Region Explorer rectangle. Detection means
at least one raw UMI for a panel-targeted feature. The map classifies each
assessed spot by which gene was detected. The adjacent-pair summary counts
unordered pairs with both centers in scope and center-to-center distance of
at most twice the registered spot diameter. On these ten sections this
threshold separates the first and second distance rings. The A/B total
counts each qualifying pair once when one spot detects A and the other B.
These summaries describe observed RNA at the resolution of capture spots.

```sh
node multisaid-web/verify_spatial_pair.cjs http://127.0.0.1:8797
```

### Archived spatial interactions

Neighborhood Enrichment uses cross-spot RNA-abundance associations for
mixed observations and reference-label enrichment for cell-resolved
observations. The candidate network shows directed ligand–receptor
co-detection. Its scope, observation unit, denominators and review status
follow the selected archive. Spot-level outputs use `spot → spot`.

Public readback for GSE312129 SSC1 returned 55 neighborhood rows and 38
spot-level candidates. Cellular Xenium sample GSE278431 RLKO1 returned 28
neighborhood rows and 18 directed candidates. The browser check opened
both plot inspectors with the keyboard at desktop and mobile widths.

### Spatial Tissue Architecture

The Visium **Map layer** control switches between molecular expression,
the registered H&E image, and a stain coverage overlay. Coverage is the
registered stained fraction of each retained capture spot. The Tissue
Architecture panel shows the deposited in-tissue denominator, retained
count, and stain coverage distribution. The distribution uses the whole
slide or the current Region Explorer rectangle. The same 50%–100% coverage
bins apply to all ten registered GSE312129 slides.
The viewer URL carries the current slide and tissue layer for sharing.

```sh
node multisaid-web/verify_spatial_tissue.cjs http://127.0.0.1:8797
```

### WGBS sample QC explorer

For the public sample browser at `/assays/methylation/`, add
`--with-wgbs-sample-review` to the public data build. Its 26 libraries retain
their scientific-use HOLD decisions. The page displays native CpG counts,
read-position bias and comparisons with published source measurements.
The three libraries with alternate trimming profiles also link to the mask reviewer.

### WGBS cohort matrix

Open the [human example](https://skin-multisaid.com/assays/methylation/?dataset=GSM3633635&wg.pair.sample=cohort&wg.pair.locus=chr17%3A41618000-41628000&wg.pair.depth=5&wg.pair.coverage=every#wg-private-matrix)
or the [dorsal skin example](https://skin-multisaid.com/assays/methylation/?dataset=GSM7295273&wg.pair.sample=cohort&wg.pair.locus=chr11%3A100201161-100209548&wg.pair.depth=5#wg-private-matrix).
In **CpG Methylation Matrix** choose **Multiple libraries** under **Compare with**.
Keep the current sample and select other libraries in its cohort. Enter a
zero-based, half-open interval of up to 10 kb, set minimum depth and choose
**Build matrix**. The address preserves the selected libraries and filters.

Site rows are joined by the corrected C anchor. The **Coverage** filter
selects sites meeting the depth threshold in at least the specified number
of libraries. A missing call appears as a dash and exports as `NA`.
With two libraries, Δβ is current minus comparator. With more libraries,
the site mean and range use all selected libraries and require complete
coverage. The range is maximum β minus minimum β.

The regional summary always uses the intersection, regardless of the visible
coverage filter. Site mean β gives each shared CpG equal weight. Weighted β
divides total methylated reads by total reads at shared sites. Both are
withheld below 10 common CpGs. The matrix TSV contains the filtered sites
across all pages. The regional TSV includes one row per library. The human
cohort includes two samples from one donor. All comparisons are descriptive
and retain the archive's scientific HOLD.

From `multisaid-web`, use Node, playwright-core and CHROME_PATH. The browser
tests compare the exports with the actual site responses. Set WGBS_STAGE
and WGBS_CAPTURE for offline replay with a staged build and a response
directory keyed by the SHA-256 of each URL path including its query string.

```sh
node --test tools/test_wgbs_export.cjs
node tools/check_wgbs_matrix.cjs
node tools/check_wgbs_cohort.cjs human-1440 dorsal-390 tail-320 short-1440
```

### WGBS mask sensitivity

The WGBS locus reviewer shows methylation, depth and qualifying CpG counts
for the displayed interval or an individual 10 kb bin. Select a bin in
either chart track or choose it from **Inspect scope**. Both tracks
highlight the selected interval. In **Shared across profiles** mode the
inspector reports methylation changes in percentage points and mean-depth
ratios against the unmasked baseline. Profile-specific support reports its
own CpG denominator and measurements. A locus address stores the requested
zero-based, half-open interval, support mode and optional bin separately
from the displayed whole-bin bounds. The focused comparison covers three
archived GSE231658 mouse libraries on GRCm38.

```sh
node multisaid-web/verify_wgbs_sensitivity.cjs http://127.0.0.1:8797
```

### ATAC cCRE inspector

In [Genome Browser](https://skin-multisaid.com/assays/accessibility/?dataset=human%3AGSE312129%3AGSM9338143&locus=chr1%3A800000-1300000#genome),
choose **Compare cCREs here** for a primary GRCh38 interval of at most
500 kb. The link preserves the exact zero-based, end-exclusive window.
Wider native intervals keep a separate link to the viewer's default locus.

Choose a second library, select **View locus**, then **Rank all cCREs**.
The ranking checks the complete set of interval pages, class tags and
library-specific denominators before displaying results. A − B uses the
difference between whole-element endpoints per million assigned cCRE
insertions, calculated from unrounded counts. The sign follows the library
order. These are descriptive library measurements. The comparison cannot
establish differential accessibility or correct for study and cell mixture.

A ranked accession opens its source page and inspector. **Download filtered
TSV** includes every matching element, the selected window, release and
evidence status, and both raw and normalized values. The single-library
view keeps true zero counts and omits the comparison columns.

With Playwright Core and Chromium available, run the offline checks first.
The second command reads public data and verifies the full comparison.
Add `--stage` to use the local shared browser files with the public APIs.

```sh
node multisaid-web/tools/check_atac_interval_offline.cjs
node multisaid-web/tools/check_atac_interval.cjs
```

Choose a regulatory element from either accessibility track, the cCRE
picker, or the table. The inspector shows the full GRCh38 coordinates,
SCREEN annotation, whole-element fragment endpoints and each library's
assigned cCRE insertion denominator. Gray track marks represent measured
zero counts. Tracks share a scale for the current page of the
queried locus. A locus link can restore the comparison library, displayed
page and exact selected element. The focused reviewer uses the shared
ENCODE SCREEN v3 cCRE registry in 22 human libraries.

```sh
node multisaid-web/verify_atac_element.cjs http://127.0.0.1:8797
```

### Preview builds

For a fresh private build containing all five reviewer frontends, pass
`--with-atac-review --with-spatial-review --with-mirna-review
--with-chromatin-review --with-wgbs-review`. Each reviewer also requires
its own candidate index and loopback service. Build with only the flags
for which those prerequisites are present on the destination.

### Dataset browser

Each data-enabled assay page fetches the full processed inventory through
`/api/inventory/`. Search, filters and pagination use bounded requests.
The Browse header opens search for the current catalog and links to the
other assays through Navigate.
Dataset details show provenance, quality evidence and indexed native
measurements. A study link is available for recognized GEO, ArrayExpress
and BioImage Archive accessions. The detail view groups indexed analyses
and supporting evidence separately and fetches results when a tool is
opened. A focused reviewer's link passes its exact dataset selection.
Returning from it restores the originating record, filters and page.
The informational build serves assay descriptions and release status.

The ATAC, WGBS and chromatin reviewers support bounded locus pan and zoom.
WGBS movement uses the displayed bin width. Each control preserves the
selected dataset and reference. Verify a full-inventory preview from the
website host or through an authorized loopback tunnel:

```sh
node multisaid-web/verify_dataset_browser.cjs http://127.0.0.1:9189 --private-inventory
```

The test supplies the MultiSAID hostname to the loopback nginx listener.
It covers exact sample selection and restoration of catalog filters and
pagination. Use `--public-data` for the public inventory, `--public`
for the informational build, or omit the flag for focused candidate
catalog and locus checks.

The desktop demo informed the catalog, detail panes and genome navigation.
Each detail page reports the scope, source and availability of its analyses.

### ATAC sample browser

The ATAC browser links the 66 objects in `unified_release_20261123_v8` to their native peak and QC summaries. It reports 394,945 retained nuclei across 14 studies. From a sample, users can look up a locus, inspect a native peak, inspect per-cell QC distributions or query the peak-by-cell count matrix. Gene searches respect the sample assembly. The promoter ranking sums counts in native peaks overlapping a strand-aware window from 2 kb upstream to 500 bp downstream of the reference TSS. Each row identifies the peak count, library denominator and reference. The focused cCRE comparison serves the 22 covered human libraries.

The historical study atlas provides 144,606 matched UMAP coordinates across 32 of the current libraries. The study, originating library and barcode identify each point. A plot preserves its study's historical coordinates. Only GSE312129 supplies reconciled paired-RNA candidate scSAID gross and fine labels for coloring. Unassigned cells remain visible. For GSE287431, the historical UMAP used peaks lifted to the mm10 cCRE reference, while native peak and gene queries use GRCm39. Each sample retains the source eligibility status. The accompanying [paper checks](atac/paper_checks/README.md) document the research comparisons and their limits.

The site builder includes the frozen browser projections with `--public-data` or with `--with-full-inventory --with-atac-review`. Enable the full matrix browser with `--with-atac-matrices` when its read-only endpoint is available. The matrix service needs `manifest.tsv` and the referenced `data/` tree from ATAC v8. It verifies SHA-256 on startup and streams bounded windows from the native sparse matrices. The local verification environment used h5py 3.15.1, NumPy 2.3.5 and hdf5plugin 6.0.0. With `ATAC_RELEASE` set to the local v8 directory, run these commands in separate terminals from the repository root.

```sh
python3 multisaid-web/atac/matrix_api.py "$ATAC_RELEASE" --port 8795
python3 multisaid-web/local_preview.py --port 8794 --atac-matrix-port 8795
```

Open `http://127.0.0.1:8794/assays/accessibility/`. The production build uses `--with-atac-matrices`. Its exact same-origin route `/api/atac/matrix` forwards bounded read-only queries to `multisaid-atac-matrix.service` on loopback port 9208. Install the service and verify a matrix query before activating the page. The default static view includes a source-verified count preview.

## Private ATAC reviewer

The preview route `/review/atac/` selects one or two libraries from the
frozen 22-library human GRCh38 candidate. It shows fragment endpoint
counts and counts per million assigned cCRE insertions. Intervals use
zero-based, half-open coordinates with a 500,000 bp window limit and
80-element pages. Paired label summaries use the verified native scSAID
annotation where available. The feature matrix covers 123,317 nuclei and
1,059,763 shared regulatory elements.

The processing cluster built the 159,047,680-byte read-only SQLite index from
the frozen count aggregate and coordinate table. The builder verifies
the candidate artifact checksums, ordered feature axis and insertion totals
before committing the index. At startup, the reviewer service verifies the
index digest. `multisaid-atac-review.service` uses a dynamic user, a 256 MiB
memory ceiling, and half a CPU. Nginx connects to its loopback listener on
port 9190. The index and its inspection evidence are stored outside the
web root at `/srv/multisaid/review/atac/`.

API verification reconciled four independently extracted source rows,
normalization, interval boundaries, pagination and rejected inputs.
Chrome exercised a two-library comparison and paging at 1440, 390 and
320 pixels. A 60-request loopback run through nginx with four concurrent
clients completed all requests. Median and 95th-percentile latency were
3.25 ms and 79.26 ms. The largest response was 12,450 bytes and the
reviewer service peaked at 20.4 MiB of memory. The scSAID origin returned
200 for its homepage and 404 for the MultiSAID reviewer endpoint.

## Private Visium reviewer

Build the spatial workflow with `--with-spatial-review`. Combine it with
`--with-atac-review` to include both reviewers. The default build omits
both reviewers. The route `/review/spatial/` supports slide selection, gene
symbol or feature-ID search, a registered tissue overlay, and spot
inspection. Gene expression uses targeted counts per 10,000 panel UMIs
with `log1p` normalization. Off-panel features display their panel status.

The processing cluster built and verified the read-only SQLite index for
ten GSE312129 sections and 6,209 retained spots. The preview unit uses port
9191 on loopback, a dynamic user, a 256 MiB memory ceiling and half a CPU.
Its deployment directory is `/srv/multisaid/review/spatial/`, outside the
web root. The website server verified all ten histology images and 60
expression vectors after the private deployment. The scientific release
still holds these slides from public use.

## Paired mature microRNA profiles

Open [two human samples](https://skin-multisaid.com/assays/mirna/?dataset=GSM1243287&profilePeer=GSM1243288#expression)
or [two mouse samples](https://skin-multisaid.com/assays/mirna/?dataset=GSM1262633&profilePeer=GSM1262634#expression).
Under **Expression Results**, enter a second GSM accession in **Compare full profiles**.
The chart uses log₂(CPM + 1) on both axes. Select a point or a table name
to inspect the cluster and open either detected sample. Search by mature name,
MIMAT or cluster ID, filter by detection and order by the absolute CPM difference
or by one sample’s CPM. **Download filtered TSV** saves all matching rows in the
displayed order. **Link to this pair** opens the two original profiles with
default filters.

Both profiles must share the study, species, platform and archived miRBase
23.1 reference, with equal reference sizes and positive mature-assigned reads.
The existing profile reader checks each detection total, assigned-read sum,
cluster identity and CPM. The join uses unique cluster IDs and checks shared
aliases. An absent detection becomes zero only after the complete profiles
pass those checks. Clusters with zero reads in both samples contribute only to
the omitted count. Each CPM uses the corresponding sample’s mature-assigned
read count. The signed difference is B minus A in CPM. These descriptive
comparisons retain each sample’s review status and carry no significance test.

Run the following checks with Playwright Core and a headless Chromium executable.
For predeployment checks set `MIRNA_STAGE` to the built site root. The staged
checks additionally simulate corrupt profiles and cancellation.

```sh
node multisaid-web/tools/check_mirna_pair.cjs
node multisaid-web/tools/check_mirna_pair.cjs --mobile
node multisaid-web/verify_mirna_sample_comparison.cjs https://skin-multisaid.com
```

## Private mature microRNA reviewer

The route `/review/mirna/` serves 2,763 mature sequence clusters across
18 GSE36236 libraries. Search by mature miRNA name, MIMAT accession or
cluster ID, and inspect exact counts and counts per million exact-canonical
reads. The library filter uses the existing mature-assignment review
threshold, with yield and half-depth stability shown for each library.
The index serves candidate evidence and the harmonized public-use gate
remains on hold.

The unit uses a dynamic user, a 128 MiB memory ceiling, and half a CPU.
The index is outside the site root at `/srv/multisaid/review/mirna/`.
Nginx proxies miRNA requests to the loopback service on port 9192.

### Matched-specimen Expression Results

The GSE36236 viewer plots each library on the same feature-specific CPM
scale. The specimen-set and yield filters change which libraries are
displayed. Select a library in the chart or table to inspect its raw
cluster count, exact-canonical denominator, CPM and specimen metadata.
A zero mark indicates no reads assigned to that sequence cluster within
the measured library. Matched sets follow the original specimen metadata
and display each library separately.

GSE36236 dataset details in the preview and the public reference build offer the exact-canonical viewer when the
focused catalog resolves their GEO specimen to a unique run. The archive
lookup retains its native normalization. A review link restores the sequence
cluster, specimen set, yield filter and inspected library, and preserves
the originating catalog detail where applicable.

```sh
node multisaid-web/verify_mirna_expression.cjs http://127.0.0.1:8797
```

### Regulatory Network

Add `--with-mirna-targets` alongside `--with-mirna-review` to include the
private target network. It joins each mature alias in the current cluster
to the same exact human mature name in miRVerified v4. Select an alias to
see the reported targets for that accession, grouped by Ensembl gene ID.
Each target keeps its individual reporter sites, cell models, regulation
direction, seed pattern and linked publications. The diagram paginates
targets and the selector includes the full set. GSE36236 expression and
QC settings apply to Expression Results.

The index retains 1,898 of 1,913 source rows. It flags ten mature-name and
RNAcentral conflicts, one gene symbol and identifier conflict, two source
orientation warnings, and two malformed site coordinates. Reported target
labels remain available at site level. MultiSAID groups site rows into
gene edges and omits the flagged records. The dataset is miRVerified v4 by
Haddon, Mahal and Jabbari, available under CC BY 4.0.
[Dataset and license](https://doi.org/10.5281/zenodo.19744622) · [Data descriptor](https://doi.org/10.1038/s41597-026-07392-z)

```sh
python3 multisaid-web/mirna/build_target_index.py miRVerified_2026_v4.csv /absolute/path/to/target-evidence-v4.json
node multisaid-web/verify_mirna_targets.cjs http://127.0.0.1:8797 --source-csv miRVerified_2026_v4.csv
```

### Target Enrichment Analysis

Add `--with-mirna-enrichment` to the private regulatory-network build to
show the Reactome over-representation results. The analysis uses the
distinct retained miRVerified v4 genes for one exact mature name. The
background contains 697 of the 808 retained target genes with at least
one human Reactome v98 annotation. The tested family comprises 852
pathways with 5–200 genes in that background. Of the indexed mature
names, 89 meet the five-mapped-target minimum.

The offline builder tests the upper hypergeometric tail and applies
Benjamini–Hochberg across all 852 eligible pathways for each mature name,
including zero-overlap pathways. The chart shows nonzero overlaps ranked
by adjusted FDR and raw p-value. Top and FDR filters use the precomputed
values. The inspector reports the pathway size in the background,
the mapped target count and the overlapping genes. Enrichment applies to
published target evidence. The GSE36236 counts and QC controls apply to
Expression Results.
[Reactome v98](https://doi.org/10.5281/zenodo.24067822) · [Reactome data license](https://reactome.org/license) · [miRVerified v4](https://doi.org/10.5281/zenodo.19744622)

```sh
python3 multisaid-web/mirna/build_enrichment_index.py Ensembl2Reactome_All_Levels.txt ReactomePathways.txt \
  multisaid-web/mirna/data/target-evidence-v4.json /absolute/path/to/target-enrichment-v98.json
node multisaid-web/verify_mirna_enrichment.cjs http://127.0.0.1:8797
```

## Private chromatin reviewer

The route `/review/chromatin/` provides species, assay, target and accession
filters for 324 ChIP-seq, CUT&Tag and CUT&RUN experiments. Each experiment
uses its native GRCh38 or GRCm38 assembly. Reviewers can inspect archived
broad and narrow peaks in zero-based, half-open intervals up to 500,000 bp.
The table preserves caller scores, native signal values and distinct summits
for peaks that share the same span. The public release gate remains on hold
while matched controls are assessed.

The service uses the 648 existing compressed peak and index files after
verifying their SHA-256 values against the processing audit. A 344 KiB
catalog pins the verified set. The service runs as a dynamic user with
read access to the existing archive, a 128 MiB memory ceiling and half a
CPU. Nginx connects on loopback port 9193. The service peaked at 23.4 MiB
during deployment verification. The loopback API matched the first native
peak at a one-base boundary in all 324 experiments and passed pagination
and route isolation checks. Headless Chrome exercised the reviewer on the
deployed preview at 1440, 390 and 320 pixels.

The private `20261124-chromatin-review-v3` deployment offers archive and
matched-input peak sets for six GSE111009 libraries across Nutlin3A and
DMSO. Changing the Peak set selector keeps the current GRCh38 interval and
shows the matched input accession and selected peak count. Each optional
`--matched-input BUNDLE MANIFEST_SHA256` argument checks one frozen bundle's
reference, library and every served file before enabling those calls.
Bundles live outside the document root. The loopback deployment serves
only bounded locus results. The public-use hold remains active.

The current private build supports four same-library comparison profiles for
each of four mouse CUT&Tag libraries and one CUT&RUN library. The
`--control-comparison BUNDLE MANIFEST_SHA256` service option pins the
reviewed bundle and validates the target, reference, peak files and indexes
before adding the profiles. The browser preserves the locus while switching
duplicate policy or control arm. It reports the source control accession
and covered-base Jaccard. For CUT&RUN, the archive option identifies the
pooled experiment, and each comparison option identifies its target
library. Chrome, Edge and Firefox verified the deployed website. The
processing-cluster API was also verified independently.

### ChIP/CUT sample browser

The chromatin catalog includes 324 archived experiments from 45 studies, with 349 unique source libraries. The eight-section detail page keeps the selected assembly, experiment and library explicit. Native peaks and full-resolution CPM bigWigs can be inspected in a bounded genomic window. Track bins report a base-weighted mean over covered bases and preserve missing coverage. The sample, chromosome, interval and assembly stay linked when navigating from gene and region results.

The study-specific files under `assets/chip-evidence/` include archived counts, per-library QC, chromosome peak counts, ranked region and gene previews, and available motif results. Genome searches use the release's human GENCODE v50 and mouse vM25 annotations. Metadata, missing annotations and retained replicate counts determine what appears. Between-condition differential binding and GO/pathway enrichment show their evidence status. The scoped TSS view uses strand-aligned signal at the displayed promoter genes. Three independent [paper spot checks](chromatin/paper_checks/README.md) document the measured loci and limits of comparison.

A pinned GMOD bigWig reader loads byte ranges from the published artifact manifest. Rebuild the checked-in bundle from `chromatin/track-reader/` with `pnpm install --frozen-lockfile` and `pnpm run build`. The distribution includes `assets/chip-bigwig-licenses.txt`. The private nginx preview needs the two published track locations in `deploy/skin-multisaid-preview.conf` and the current archive receiver for the static evidence files.

**Aligned CPM signals.** In Genome Browser, select **Compare signal with** or open
[the paired H3K27ac example](https://skin-multisaid.com/assays/chromatin/?dataset=EXP__human__CHIP__H3K27ac__GSE111009__GSE111009_H3K27ac_Skin_Fibroblas__f29fec1a8d&sample=GSM3020119&compareSignal=GSM3020123&chrom=chr1&start=825683&end=828573#genome).
Hover, tap or use the inspection slider. Both tracks share one CPM scale and up to
96 bins over the same half-open interval. Each mean uses that track's own covered
bases. The TSV reports both coverage counts, retains measured zero and uses NA for
uncovered bins. **Link to this interval** includes both accessions. Choosing
**Single track** removes the second accession.

The picker matches the archived study, species, assembly, assay, target, analysis
group, read layout and count unit. It requires exact catalog and evidence library
identities. The unresolved GSE226425 H3K4me3 antibody records are excluded.
Peak calls and annotations remain those of the primary experiment. This is a
descriptive view of published signals under their original HOLD status. No
replicate, matched-specimen or differential binding claim follows from it.

Run from `multisaid-web` with Node and Playwright. Set `CHIP_STAGE` to a built
public root with Histone overlap enabled to substitute the five staged browser files.
Omit it for live checks. The readback compares 576 bins with independent pyBigWig
values for human ChIP-seq, mouse CUT&Tag and human CUT&RUN.

```sh
node tools/check_chip_aligned_offline.cjs
node tools/check_chip_aligned.cjs
node tools/check_chip_aligned.cjs --mobile
node tools/check_chip_aligned.cjs --cut
```

For full matrix and peak-annotation browsing, run the two read-only services alongside the site. Set `CHIP_ANALYSIS` to a local copy of `cjh/CHIP_CUT/analysis_results_20261008` containing its output manifest, experiment and group-sample tables, and both Parquet matrix directories. Set `CHIP_RELEASE` to a local copy of `ChIP_CUT/web_release/chip-cut-v1.0.0-20260919` containing its file catalog and native annotated peaks. Set `CHIP_INDEX` to a new local directory for the SQLite indexes. The matrix service uses Python with `duckdb==1.4.3`. The annotation service uses the Python standard library.

```sh
python3 multisaid-web/chromatin/annotation_api.py build "$CHIP_RELEASE" "$CHIP_INDEX"
```

Run each of the following in its own terminal from the repository root.

```sh
python3 multisaid-web/chromatin/matrix_api.py "$CHIP_ANALYSIS" --port 8792
python3 multisaid-web/chromatin/annotation_api.py serve "$CHIP_RELEASE" "$CHIP_INDEX" --port 8793
python3 multisaid-web/local_preview.py --port 8791 --chip-matrix-port 8792 --chip-annotation-port 8793
```

Open `http://127.0.0.1:8791/assays/chromatin/`. Matrix queries return up to 50 native rows per page for the selected experiment. Peak queries return up to 80 annotations per page in the selected genomic window. A hosted build can enable these queries with `--with-chip-matrices` and `--with-chip-annotations` when its web server forwards the exact paths `/api/chromatin/matrix` and `/api/chromatin/annotations` to their respective services.

The production ChIP/CUT page uses both build flags. Its two exact API routes are in `deploy/skin-multisaid-public-routes.inc`. The `multisaid-chromatin-matrix.service` unit binds to loopback port 9206 and reads the checksum-pinned regional and gene Parquet files. The `multisaid-chromatin-annotations.service` unit binds to loopback port 9207 and reads the indexed native annotations. Both unit files live under `deploy/`. The existing chromatin reviewer continues to serve the peak track on port 9193.

### Peak-set overlap

Choose a same-library control profile in **Peak set**, then use **Compare
with** to change either the control arm or duplicate policy. Compatible
pairs come from the checked mouse comparison bundles. The plot aligns the
two peak sets and their shared bases at the selected assembly interval.
It reports numbers of native peak rows, covered bases, bases unique to
each set, and the shared and union bases used for the locus Jaccard index.
Spans are clipped to the half-open interval and merged within each set.
The table shows native peak records with their full coordinates and
caller values. Jaccard is unavailable when both sets cover zero bases.

The overlap calculation requires both complete peak sets within the
locus. The reviewer retrieves at most 240 peak rows per profile and asks
for a shorter interval if either set has further pages. The native table
stays available. A locus link restores the primary and comparison peak
sets, interval and native-table page.

```sh
node multisaid-web/verify_chromatin_overlap.cjs http://127.0.0.1:8797
```

## Private WGBS reviewer

The route `/review/wgbs/` compares seven processing profiles within
three GSE231658 mouse libraries. It displays methylated and unmethylated
call counts, the methylation fraction and mean coverage in 10 kb bins.
The default view requires five calls per CpG position across every
shown profile. Each query reads up to 100 bins from an immutable SQLite
index. The service runs as a dynamic user on loopback port 9194 and
keeps the data outside the website root. The public-use gate remains on hold.

The independent cluster validation reconciled 28 profile-bin results to
the native Bismark files. A four-client loopback test through nginx
completed all 60 requests with a 95th-percentile latency of 84.17 ms.
Headless Chrome passed the WGBS and existing ATAC, microRNA and
chromatin workflows at 1440, 390 and 320 pixels.

## Capacity and analysis placement

Prepare expensive assays and scientific analyses on the processing cluster.
Serve compact, versioned, read-only indexes or tiles from each assay’s admitted
release. Measure representative query latency, memory and storage before
enabling public requests on the shared host.

| Assay | Offline preparation | Bounded web workflow |
| --- | --- | --- |
| ATAC-seq | Fragments, common-feature counts, accessibility tracks, calibrated cell labels | Browse library metadata and inspect intervals or supported cell summaries |
| Spatial | Eligibility masks, image tiles, expression matrices and validated labels or compositions | Inspect a gene or label within a viewport |
| WGBS | Bias-reviewed calls, coverage tiles and qualified region comparisons | Browse methylomes and query CpG coverage and methylation at a locus |
| MicroRNA | Reviewed mature-cluster counts, sample normalization and qualified target results | Search a cluster and inspect its sample profile |
| ChIP, CUT&Tag and CUT&RUN | Target and control QC, peaks, annotations and replicate summaries | Browse experiments and query an indexed interval |

The R and Python packages will use the static, versioned scientific release
manifest. The website provides bounded analysis views. Walkthrough videos
will use working assay views once reviewed examples are available for recording.

## Verification

The deployment verified the archive and individual asset SHA-256 values.
The preview overview, five assay routes, release page and stylesheet
returned HTTP 200. Missing paths and an unconfigured API path returned 404.
The scSAID HTTPS origin returned 200 after nginx reloaded, and its virtual
host configuration matched its pre-deploy checksum.

Local Chrome tests covered keyboard skip navigation and all seven pages at
1440, 390 and 320 pixels. A mixed test through the private nginx preview
verified all four active reviewers across 144 requests from six clients.
Run `python3 multisaid-web/verify_preview.py` on that website host to repeat
the check. The public TLS origin reconciled 65 catalog pages with 1,563
unique dataset records, checked representative dataset tools and read back
all ten Visium images. Python 0.1.0 and R 0.1.1 each listed the 2,667 public
chromatin artifacts and verified downloads of a peak file, a Tabix index
and a CPM signal track.
