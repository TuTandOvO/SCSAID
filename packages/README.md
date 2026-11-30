# MultiSAID release download clients

The R and Python packages read the same versioned artifact manifest. Each client
checks the file's byte count and SHA-256 digest before exposing the completed
destination. Use an existing destination directory on a filesystem that
supports hard links. An existing file is preserved.

The public release page provides the R source package and Python wheel.
[MultiSAID releases](https://skin-multisaid.com/releases/)

From a local checkout, install from the project root.

```sh
python -m pip install ./packages/python
/usr/local/bin/R CMD INSTALL ./packages/r
```

## Python

```python
from pathlib import PurePosixPath
from multisaid import list_artifacts, download

manifest_url = "https://skin-multisaid.com/data/20261125-chromatin-v1/release-manifest.json"
records = list_artifacts(manifest_url)
artifact = records[0]
download(manifest_url, artifact["id"], PurePosixPath(artifact["path"]).name)
```

## R

```r
library(multisaid)

manifest_url <- "https://skin-multisaid.com/data/20261125-chromatin-v1/release-manifest.json"
records <- list_artifacts(manifest_url)
download_artifact(manifest_url, names(records)[[1]], basename(records[[1]]$path))
```

## Static release manifest

Set `manifest_url` to the full HTTPS URL of a trusted, immutable MultiSAID
release manifest. A release host serves the manifest and its artifacts as static
objects under the same versioned URL prefix. Serve the exact archived bytes and
use direct URLs. An HTTP loopback address is supported for testing.

The UTF-8 JSON object has these required fields.

| Field | Definition |
| --- | --- |
| `schema_version` | String `"1"` |
| `release` | Nonempty immutable release identifier |
| `artifacts` | Array of artifact records. Each record has a unique `id`, a relative `path`, whole-number `bytes` from 0 to 2⁵³−1, and a 64-character lowercase `sha256`. Extra record metadata is permitted. |

Use slash-separated relative paths with letters, digits, underscores, hyphens
and dots. Each path is resolved from the directory containing the manifest.
Point the manifest at frozen metadata, QC and genomic deliverables approved
for distribution. Record species, modality, assembly, format and provenance
where applicable. Publish the manifest only after verifying the referenced
static objects.

Run the integration check with both packages installed and access to a
loopback interface.

```sh
python packages/verify_downloads.py
```

### Chromatin release

The manifest lists final experiment and replicate peak sets, Tabix indexes,
portable bigBed tracks and CPM signal bigWigs.

Once the static directory is served, check its manifest digest and test
selected artifact IDs in both clients from the published HTTPS URL.

```sh
python packages/verify_downloads.py \
  --published https://skin-multisaid.com/data/20261125-chromatin-v1/release-manifest.json \
  --manifest-sha256 "$manifest_sha256" --artifact-id "$artifact_id"
```
