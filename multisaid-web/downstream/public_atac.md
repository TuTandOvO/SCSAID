# Public ATAC downstream projections

The public sample browser reads a selection from the frozen `epigenomics_internal_20261203` release. The detailed ATAC release exposes the archived comparisons, coded donor measurements, sample signals, cluster markers and GSE312129 paired associations. Its public access scope is independent of the scientific evidence status. Exploratory and technical labels, limitations and the historical HOLD designation remain attached to the results. An aggregate-only deployment is also supported.

## Prepare the read-only service files

Use Python 3.10+ and set `PYTHONPATH` to the repository's `multisaid-web/` directory. Run the commands below from that directory. `ARCHIVE` and `CACHE` denote the frozen data and its verified preview indexes. `RELEASE` is a new staging directory outside the web document root. The production service account must be able to read the staged files and the installed V8 native matrices.

```sh
python3 -B -m downstream.prepare_atac "$ARCHIVE" "$CACHE" "$RELEASE/manifest" --paired --extra
python3 -B -m downstream.project_cache "$CACHE" "$RELEASE/manifest" "$RELEASE/transfer-cache"
```

`--extra` includes supplementary enrichment entries with their recorded evidence status. The main sample list contains 66 libraries. The release selects 22 ATAC contrasts, 66 TSS profiles and 454 enrichment and annotation entries. This ATAC index uses the original results, row identifiers and ordering. The two multi-modality enrichment databases are projected to ATAC rows before upload. The adjacent `transfer-cache.provenance.json` records the original and projected file hashes.

Use `manifest/archive.files` with the archive as the transfer source. Use `manifest/cache.files` with `transfer-cache/` as its source. The latter uses hard links for unchanged local indexes and must be created on the same filesystem as the cache. Limit upload and permission changes to the new remote release. Use `sha256sum -c` on `manifest/archive.sha256` from the received archive, then on `transfer-cache.sha256` from the received cache. The manifest named `cache.sha256` describes the source preview cache before SQL projection. Reuse the existing `unified_release_20261123_v8` native ATAC matrix directory.

`public_atac_code.files` lists the existing Python dependencies by their path relative to `multisaid-web/`. Stage these files and `atac_public_api.py` with the versioned selection. Use the existing ATAC Python runtime providing NumPy, h5py and its HDF5 compression plugins.

## Run and verify

```sh
python3 -B downstream/atac_public_api.py "$ARCHIVE" "$PUBLIC_CACHE" "$NATIVE_V8" \
  "$RELEASE/manifest/atac-public-scope.json" --port "$PORT" --paired
python3 -B -m downstream.verify_scope "$PORT"
```

The service binds to loopback. Expose the enumerated GET/HEAD routes through the multiSAID virtual host under `/api/downstream/`. Its upstream request must carry the loopback Host, the original Sec-Fetch-Site value and the proxy-set X-MultiSAID-Public header. Source matrices and service directories belong outside the document root.

The aggregate mode publishes counts by comparison group and heatmaps of group means. Both the group and the measured observations used in each mean must include at least two samples. Sample design responses omit individual identifiers, blocks and contributions. GSE312129 paired associations support region/gene filtering and pagination. Its responses omit donor records and paired RNA and ATAC measurements. All TSV endpoints are closed. Native cell-level plots remain available within an individual sample.

The detailed public selection enables `--donor-details` at preparation and service start, with `--paired`. Leave `--tsv` off in both places. The public API serves individual design, heatmap and paired donor values. The R and Python clients download complete files from a separately verified immutable manifest. Run `python3 -B -m downstream.verify_scope "$PORT" --donor-details` to check this combination. A private preview with direct TSV enabled uses both `--donor-details` and `--tsv`. The two-port check compares the earlier aggregate heatmap to the detailed local preview.

## Package release

Run this offline once per new immutable release. `NATIVE` is the verified V8 native matrix tree, `SCOPE` is the ATAC selection JSON, and `RUN` is a new staging directory. The exporter creates `package-files/`, a table inventory and a link map for reusing byte-identical originals already staged on the server. Source and output must share a filesystem for local hard links. Keep original permissions intact and copy or reflink files to a separate public directory when changing access permissions.

```sh
python3 -B -m downstream.package_atac_tables "$ARCHIVE" "$CACHE" "$NATIVE" "$SCOPE" "$RUN"
python3 -B -m downstream.verify_atac_tables "$ARCHIVE" "$CACHE" "$RUN"
python3 ../packages/build_atac_manifest.py "$RUN/package-files" "$RUN/package-inventory.json" --release 20261204-atac-downstream-v1
```

For a combined release, merge verified supplementary ATAC artifacts into the staging directory and its inventory before building the final manifest. Every complete model has a results table, a region–gene crosswalk, the sample design and the archived heatmap. Native data include the full cell-by-peak matrix, cell and gene axes, gene activity, marker statistics and per-gene TSS matrices. Enrichment and annotation files cover every row of each available result. The catalog retains the reason for every unavailable test. The paired release contains reported associations and their coded donor RNA/ATAC measurements. Download instructions are in `packages/README.md`.

## First installation on the website server

The December 2026 installation uses the existing multiSAID virtual host with a separate loopback service on port 9210. Stage the versioned archive, cache, code and manifest under the new ATAC release. Give the service group `multisaid-atac-read` read access to that release. The group reads the deployment on disk. Only the listed HTTP projections can be reached through the public hostname.

With the previous static release still active, run `bash atac-service-ops.sh install "$RUN_ID" --paired` from a directory containing the matching `skin-multisaid-downstream.conf`. The installer checks the pinned initial server configuration, verifies the aggregate responses and reloads Nginx. The public API stays closed until the frontend release with the corresponding downstream asset is activated. The chart page accepts locally generated blob images to support PNG export.

For rollback, restore the recorded previous static release first, then run `bash atac-service-ops.sh rollback "$RUN_ID"`. Both tools check their expected state before making changes. The installer keeps configuration backups and service receipts in `/srv/multisaid/atac-downstream/log/$RUN_ID/service-install/`.

## Upgrade the existing site to the public donor release

The detailed service runs alongside the preceding aggregate service during acceptance.
The deployment uses a fresh static release, an ATAC-only backend scope and immutable package files.
The release directory contains only artifacts listed in the version manifest.

1. Build the complete query tables and verify them against the frozen data. Run
   `deploy/select-atac-supplements.py` from the run log directory to inventory the sealed
   supplementary files. Use `deploy/package-atac-supplements.py --help` to add scientific
   checks, alternate peak calls, candidate libraries and saved donor-influence results.
   Combine the table inventories, then run the manifest builder on the combined tree.
2. Transfer new files into a private staging directory on the website server. Reuse the
   existing sealed archive and native matrices with `deploy/stage-atac-release-files.py`.
   This copies bytes into independent public files so the private sources retain their permissions.
   Run `deploy/seal-atac-package.py` against the separately calculated local manifest.
3. Put the signed-off static overlay, its before/after hashes, the detailed scope, ATAC
   service adapter and deployment scripts into the run's deployment-log directory.
   Stage the static overlay against the active site before switching versions.
   With the prior deployment still active, use
   `deploy/activate-atac-donor-release.sh prepare RUN_ID VERSION` to test the new loopback service.
4. `deploy/activate-atac-donor-release.sh activate RUN_ID VERSION` switches the ATAC
   routes and static site after validating their prior state. Test the public donor design,
   paired values and both installed download clients. To restore the preceding release and
   service, use the same script with `rollback`.

The December 4 release's download manifest is available at
[ATAC result tables](https://skin-multisaid.com/data/20261204-atac-downstream-v1/release-manifest.json).
