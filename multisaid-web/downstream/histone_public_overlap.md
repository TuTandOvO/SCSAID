# Offline overlap of publicly released Histone peak sets

The December 8 public Histone supplement contains five corrected H3K27ac CUT&RUN peak sets from GSE226425 on GRCh38. The public experiment catalog maps each set to one single-library experiment. The offline builder uses the corrected `.native.bed` files from that specific release, which takes precedence over the historical original peak counts and the earlier reviewed narrowPeak copy. The separate internal downstream overlap API and its native annotation indexes are outside this data scope. [Public supplement manifest](https://skin-multisaid.com/data/histone-20261208-v1/manifest.tsv) · [Public experiment catalog](https://skin-multisaid.com/api/review/chromatin/catalog)

## Prepare an offline candidate

Archive the following data outside the document root. Preserve exact file bytes and names.

- Save the supplement manifest as `manifest.tsv`. Its SHA-256 is `baf8324bbf5eb1087164f081d76236c74a52933c620cce56be92d6b57ba3ea28`.
- Save the public experiment catalog as `catalog.json`. This frozen snapshot has SHA-256 `1174c3d3b5ef20d9c921d3db8cecc8c6ecad9f858b6de19a626cab6145b4d8b5`.
- Download the `GSM7074767.native.bed` through `GSM7074771.native.bed` entries for the selected two to four libraries. The builder checks each selected file's listed byte size and SHA-256, its one-library experiment identity, the shared assembly and every half-open genomic interval.

Run from `multisaid-web` with Python 3.9 or later and NumPy. The result directory must be new.

```sh
python -m downstream.histone_public_overlap "$PUBLIC_SOURCE_DIRECTORY" "$ATTEMPT_DIR/overlap-candidate" GSM7074768 GSM7074771
```

The builder uses the existing Histone overlap engine to generate the experiment records, summary and all maximal constant-membership spans over all measured chromosomes. `membership.tsv.gz` contains the complete intervals. Each raw input peak counts as shared if it overlaps at least one base of another set. The pairwise Jaccard denominator is union base pairs. Independent interval merging, binary-search occupancy and a two-pointer intersection check each result. The archive records public source and output checksums, keeps scientific HOLD and is ineligible for release.

## Worked readback

The real public pair consists of corrected Healthy_2 GSM7074768 and HS_3 GSM7074771. Their 51,028 and 27,781 peak records cover 34,614,358 and 13,478,576 bp, respectively. They share 10,064,065 bp over a 38,028,869 bp union, giving a Jaccard of 0.2646427638960286. The comparison describes these two peak sets and their respective depth and peak calls. It does not estimate a group or disease effect. [GSM7074768 BED](https://skin-multisaid.com/data/histone-20261208-v1/GSM7074768.native.bed) · [GSM7074771 BED](https://skin-multisaid.com/data/histone-20261208-v1/GSM7074771.native.bed)

## Interactive public-data preview

Start the local preview with the same verified source directory. Stage at least two corrected BEDs to enable the workspace. When more are staged, select any two to four. The preview uses scientific HOLD for every comparison.

```sh
python local_preview.py --histone-overlap-source "$PUBLIC_SOURCE_DIRECTORY" --port 8789
node verify_histone_overlap_preview.cjs http://127.0.0.1:8789
```

Open [Histone peak-set overlap on localhost](http://127.0.0.1:8789/assays/chromatin/overlap/) or follow **Compare Histone peak sets** from the local Histone browse page. Select the libraries, compare, and use **Exact membership** to filter the interval table. **Download filtered TSV** exports the full matching interval set, including rows beyond the current page. The preview serves GET and HEAD on `/api/review/chromatin/peak-overlap`. The dedicated page and API are available only with the explicit input option.

## Production candidate

Build the workspace through the normal public-data generator. The explicit overlap flag adds the standard Histone entry link and dedicated workspace. Build without the flag to retain the existing catalog navigation. The original Histone read-only services and Roadmap reference remain separate.

```sh
python build_site.py --public-data --with-public-histone-overlap "$ATTEMPT_DIR/site"
python -m downstream.histone_overlap_service "$PUBLIC_SOURCE_DIRECTORY" --check
python verify_histone_overlap_production.py "$PUBLIC_SOURCE_DIRECTORY" --browser
```

The standalone worker takes only `downstream/histone_overlap_service.py`, `downstream/histone_public_overlap.py` and `downstream/overlap.py` under its release directory, plus a tested NumPy runtime. Put the frozen public catalog, manifest and all five corrected BEDs under `public-inputs/` outside the document root. Reuse the existing public release's BED bytes on the origin and verify them with the worker's `--check` command. The worker refuses incomplete, unverified or superseded inputs at startup. Unlike the local preview, it expects all five admitted files.

The candidate systemd unit binds the worker to loopback port 9213 with a read-only filesystem, memory cap and bounded socket queue. The dedicated HTTPS include uses the existing public rate/connection limits and exposes one GET/HEAD route only if the new workspace exists in the active document root. It accepts two to four catalog IDs, pages of up to 100 intervals and complete filtered TSV exports. The TSV retains experiment IDs and exposes the immutable source manifest URL and SHA-256 in its response headers. Catalog and comparison JSON retain scientific HOLD and source release provenance.

The isolated check builds both modes, runs the three-file worker against all five real public sources, checks public access and request bounds via a local proxy, and exercises the real two-set filter and TSV on desktop and mobile. Public activation requires a separate review of the route and static overlay. The minimal static overlay is the built `assays/chromatin/index.html`, `assays/chromatin/overlap/index.html` and the two `assets/histone-overlap-preview.*` files. Service and gateway candidates are `deploy/multisaid-histone-overlap.service` and `deploy/skin-multisaid-histone-overlap.conf`.

## Compare experiment peaks in the Genome Browser

Open a Histone experiment, choose **Genome Browser**, then **Compare experiment peaks**. Choose a second experiment under **Compare peaks with**. Pan or zoom to update both sets. **Link to this interval** preserves the selection. **Download overlap TSV** exports all covered segments for the current window.

This panel uses the public archived experiment calls on the interval API. Both experiments must share the study, species, assembly and assay. The libraries must be disjoint. Same-mark comparisons also require matching peak formats and aggregation methods. It checks the study evidence and library identities against the archived catalog and excludes GSE226425, whose corrected supplement has its own workspace. Signal library selection leaves experiment peaks intact. The 20261125 archive supplies 1,268 cross-mark pairs across 220 experiments in 24 studies and 852 same-mark pairs across 292 experiments in 38 studies.

A is the current experiment and B is the selected one. The percentage shared on each track divides shared bases by that track’s covered bases. An empty track has no defined fraction. The TSV includes both fractions, the source library accessions and both experiment IDs. Labels A only and B only distinguish experiments with the same mark. A common mark does not imply biological replication.

Coordinates are 0-based and half-open. The viewer clips each call to the window, collapses overlapping calls within each set and measures the intersection and union in bases. Jaccard is undefined when both sets are empty. Windows above 500,000 bases or 800 calls in either set require a narrower query. Scientific use remains on HOLD. Shared coverage can arise from distinct specimens or cell populations.

From `multisaid-web`, run `node --test tools/test_chip_marks.cjs`. To check the catalog too, set `CHIP_CATALOG` to the absolute path of the public catalog JSON and `CHIP_EVIDENCE` to the absolute directory containing the 45 public study JSON files. Run `node tools/check_chip_marks.cjs` with Playwright Core and a Chromium executable to check public ChIP-seq, CUT&RUN and CUT&Tag results against independent BED coordinates. Set `CHIP_STAGE` to a built overlay for staging and error handling checks.
