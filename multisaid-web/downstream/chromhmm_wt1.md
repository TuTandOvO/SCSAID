# WT1 native histone model

This offline analysis fits the two CUT&RUN tracks in the named GSE302477 WT1
epidermis pool. Every model remains on scientific HOLD. The output directory
belongs outside Git and the website. The Roadmap keratinocyte reference viewer
is independent of this analysis.

## Evidence and scope

The [GEO series](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE302477)
records [GSM9104763](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM9104763)
as NKC32 H3K4me2 WT1 and
[GSM9104764](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM9104764)
as NKC33 H3K4me3 WT1. Both records explicitly describe WT1 as one pool of
dorsal epidermis from two mice. The antibody, tissue, treatment, genotype and
assembly fields are checked against the original SOFT file. The
[study methods](https://www.jci.org/articles/view/189044) describe both
antibodies in the CUT&RUN assay. The two libraries have separate BioSample
identifiers. The inference applies only to the deposited WT1 pool, with no
identification of its individual mice or independent replication. Matching
replicate numbers by themselves cannot establish a common source.

The input is MultiSAID's single-library narrow peak release for each mark.
The model describes co-occurrence of those calls. Neither the original
authors' differential analysis nor a comparison of wild-type and knockout
groups is performed. The archive lacks matched input controls for these
peak sets. Keep broad marks and BAM-based fits in their own workflows.

For each accession the preparation step checks SHA-256, library QC,
assembly lengths, all native narrowPeak records against the final narrowPeak
and BED files, and the peak count on every chromosome. Only the release's
peak names can change. The model uses all 19 GRCm38 autosomes with complete
bins. Excluded peaks on sex chromosomes and other contigs, and partial
terminal bins, are recorded separately.

## Frozen inputs

Stage the following files in a private directory. The programs make no
network requests. Each input is checked against a pinned digest, either
directly or through the immutable release manifest.

| File | Source |
| --- | --- |
| `GSE302477.soft.gz` | [NCBI GEO family SOFT](https://ftp.ncbi.nlm.nih.gov/geo/series/GSE302nnn/GSE302477/soft/GSE302477_family.soft.gz) |
| `catalog.json` | [Chromatin archive catalog](https://skin-multisaid.com/api/review/chromatin/catalog) |
| `GSE302477.json` | [Study evidence](https://skin-multisaid.com/assets/chip-evidence/GSE302477.json) |
| `mm10.chrom.sizes` | [UCSC assembly lengths](https://hgdownload.soe.ucsc.edu/goldenPath/mm10/bigZips/mm10.chrom.sizes) |
| `manifest.json` | [Release manifest](https://skin-multisaid.com/data/20261125-chromatin-v1/release-manifest.json) |

Use the six peak artifacts selected below. Prepend the release directory
`https://skin-multisaid.com/data/20261125-chromatin-v1/` to the manifest paths
and keep the basenames in the same private directory. The two native files
are named by accession. The four final files use experiment identifiers.

```sh
python3 - "$SOURCE/manifest.json" <<'PY'
import json, sys
manifest = json.load(open(sys.argv[1]))
for item in manifest["artifacts"]:
    path = item["path"]
    if ("__GSE302477__" in path and "_WT1__" in path and
            ("/peaks/final/" in path and path.endswith((".narrowPeak.gz", ".bed.gz")) or
             path.endswith(("/GSM9104763.narrowPeak.gz", "/GSM9104764.narrowPeak.gz")))):
        print(path, item["sha256"])
PY
```

## Fit and independently verify

Run from `multisaid-web` with Python, NumPy, Numba and Java. The checked
environment used NumPy 1.26.4 and Numba 0.63.1. Set `SOURCE` to the prepared
source directory and `JAR` to the
[ChromHMM 1.28 JAR](https://github.com/jernst98/ChromHMM/blob/419d249bfb4ab4daee77255ea220c27ec3dd2bff/ChromHMM.jar).
Set `OUT` to a new directory under private scratch space.

```sh
python3 -m unittest downstream.test_chromhmm_fit downstream.test_chromhmm_wt1
JAVA_TOOL_OPTIONS="-Xmx2800m -XX:ActiveProcessorCount=3" \
  python3 -m downstream.chromhmm_wt1_verify "$SOURCE" "$JAR" "$OUT"
python3 -m downstream.chromhmm_wt1_verify "$SOURCE" "$JAR" "$OUT" \
  --verify-only "$OUT/replayed.json"
cmp "$OUT/readback.json" "$OUT/replayed.json"
```

The primary model uses three states, 200 bp bins, one training thread and
seed 302477. Two- and four-state fits at 200 bp and a three-state fit at
400 bp test sensitivity. The workflow verifies the complete design before
making the output directory visible.

The verifier rebuilds the source axes, checks each binary track against a
separate half-open BED overlap calculation and compares the emission and
transition tables with the serialized model. A separate scaled
forward–backward calculation decodes the highest posterior state for every
bin with a fresh initial distribution per chromosome. Unit tests compare
the decoder to exhaustive hidden-path enumeration on small sequences.

`readback.json` records input and output digests, the confusion tables and
adjusted Rand indices. Wider bins are expanded to two 200 bp units only
where both models have complete coverage. The second set of indices uses
just the 200 bp bins that overlap a peak of either mark. Large numbers of
unmarked bins can obscure differences in the marked subset. Treat state
numbers as model-local labels. Check stability and independent biological
evidence before interpreting a segmentation or considering publication.

## Within-treatment support for each input mark

Run this separate check with the five pinned metadata files and the ten
single-library narrowPeak files from the same release. Keep each file's GSM
filename. Use the working directory containing the downstream package.

```sh
python3 -m downstream.chromhmm_peak_support "$input" > "$private_report"
python3 -m unittest downstream.test_chromhmm_peak_support
```

The check verifies the GEO sample titles, antibody, treatment and number of
mice, then checks library QC, peak counts, coordinates and file digests.
For each mark it compares WT1 with WT2 and all three pairs of KO libraries
separately. It retains complete 200 bp and 400 bp autosomal bins. A bin is
occupied if it overlaps at least one peak, with each bin counted once.

Each comparison reports the shared and union counts and their ratio
(Jaccard index). The two support fractions divide the shared count by the
occupied count for each library in turn. Differences in peak yield can make
these fractions asymmetric. KO3 contains one mouse. The remaining samples
each contain two. This check cannot verify that marks share the same
source pool, establish replication of a fitted state or measure a treatment
effect. The results remain on scientific HOLD.
