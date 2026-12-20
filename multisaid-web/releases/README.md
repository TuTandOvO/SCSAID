# Assay supplement downloads

The [R and Python client manifest](https://skin-multisaid.com/data/assay-supplement/release-manifest-20261220-v1.json) lists the same 214 public JSON files as the [browser index](https://skin-multisaid.com/data/assay-supplement/20261215-v3/manifest.json). They cover 196 spatial, 15 ATAC, one histone, one WGBS and one microRNA supplement. This release contains summaries and selected measurements. It preserves the existing scientific review decisions.

Use the file path relative to `/data/assay-supplement/` without `.json` as the artifact ID, for example `20261215-v1/wgbs` or `20261215-v2/atac7108145`. Byte counts and hashes cover decoded JSON responses.

| Frozen file | SHA-256 |
| --- | --- |
| Browser index | `4b31f885c68bf5d3f826269e4edf9b96b43aab02936294b3ffdee53d8e2745cf` |
| Client manifest | `1ea98ae101958750a7a9386b5c9f090b3e6bda70fa0c7e1c2010b193c5159682` |

From `multisaid-web`, run `python3 -B -m unittest releases.test_supplements` offline. A public data build installs the manifest at `/data/assay-supplement/release-manifest-20261220-v1.json`. The relative paths resolve from this directory.

After publication, run `python3 -B -m releases.verify_supplements --live` to check both manifests and all 44,077,052 bytes of indexed files over HTTPS. Omit `--live` before publication to skip only the client manifest request.

Run `node tools/check_supplement_downloads.cjs` with Playwright Core and headless Chromium to check the site at 1440, 390 and 320 pixels. Set `SUPPLEMENT_STAGE` to a built public root to test a candidate with the current public data. Staging also tests corrupted responses, cancellation, retry, focus and the loading indicator.
