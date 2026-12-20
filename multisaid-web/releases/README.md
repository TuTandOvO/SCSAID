# Assay supplement downloads

The [R and Python client manifest](https://skin-multisaid.com/assay-supplements-20261220-v1.json) lists the same 214 public JSON files as the [browser index](https://skin-multisaid.com/data/assay-supplement/20261215-v3/manifest.json). They cover 196 spatial, 15 ATAC, one histone, one WGBS and one microRNA supplement. This release contains summaries and selected measurements. It preserves the existing scientific review decisions.

Use the file path relative to `/data/assay-supplement/` without `.json` as the artifact ID, for example `20261215-v1/wgbs` or `20261215-v2/atac7108145`. Byte counts and hashes cover decoded JSON responses.

| Frozen file | SHA-256 |
| --- | --- |
| Browser index | `4b31f885c68bf5d3f826269e4edf9b96b43aab02936294b3ffdee53d8e2745cf` |
| Client manifest | `5bdfceabe39ae25074ddab286d36fb757f72d7fd5acd8e046ba39576696d97f9` |

From `multisaid-web`, run `python3 -B -m unittest releases.test_supplements` offline. A public data build installs the manifest at `/assay-supplements-20261220-v1.json`. The clients resolve each path from the website root. Production serves only previously listed files below `/data/`.

After publication, run `python3 -B -m releases.verify_supplements --live` to check both manifests and all 44,077,052 bytes of indexed files over HTTPS. Omit `--live` before publication to skip only the client manifest request.

Run `node tools/check_supplement_downloads.cjs` with Playwright Core and headless Chromium to check the site at 1440, 390 and 320 pixels. Set `SUPPLEMENT_STAGE` to a built public root to test a candidate with the current public data. Staging also tests corrupted responses, cancellation, retry, focus and the loading indicator.
