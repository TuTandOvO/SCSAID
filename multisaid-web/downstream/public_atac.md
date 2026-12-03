# Public ATAC downstream projections

The public sample browser reads a selection from the frozen `epigenomics_internal_20261203` release. The public scope exposes study-level comparisons, sample-level signals, cluster markers and the GSE312129 paired-association summary. The scientific release remains on HOLD. Private preview and public release have separate runtime options.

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

A separately approved private preview can be built with both `--donor-details` and `--tsv` alongside the other preparation options. Its service must also opt into both features on the command line. The validation script accepts a second, private preview port to compare every aggregate GSE312129 heatmap value to its source donor measurements. For a private single-port check, use `--donor-details`. Do not locate a private preview behind the public proxy.
