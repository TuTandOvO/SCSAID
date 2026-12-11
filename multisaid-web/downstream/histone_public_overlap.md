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
