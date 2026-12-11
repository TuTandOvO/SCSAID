# Offline ATAC footprinting candidate

This workflow estimates a Tn5 bias-corrected signal and single-base footprint scores for one reviewed ATAC library. It creates a private candidate with scientific review status **HOLD**. Its score combines local accessibility and depletion. Identifying occupancy for a specific transcription factor would also require reviewed motif positions and an appropriate occupancy validation. A comparative analysis requires an independent, QC-matched donor design. [TOBIAS ScoreBigwig](https://github.com/loosolab/TOBIAS/wiki/ScoreBigwig) · [Bentsen et al.](https://doi.org/10.1038/s41467-020-18035-1)

## Inputs

Stage these local files outside the web root. Prepare the manifest from the native alignment record and the approved scientific QC for that library.

| Manifest input | Evidence |
| --- | --- |
| `bam`, `bai` | One library’s native coordinate-sorted, **unshifted** paired BAM with an adjacent `.bam.bai`. Preserve complete pairs during deduplication and filtering. Record the source accession, tool/parameters and how duplicates were identified, including cell identities where relevant. |
| `fasta`, `fai` | The exact mapping FASTA with an adjacent `.fai`. The checksum must match the upstream alignment receipt. The preflight compares every BAM contig name and length, and verifies the BAM's sequence MD5 where supplied. |
| `peaks`, `blacklist` | The native library's reviewed peaks and the matching assembly's blacklist as uncompressed, tab-separated 0-based half-open BED. Resolve contig naming through the source manifest before staging. |
| `coordinate_receipt` | An independent alignment receipt with both mates of at least two audited read pairs, their native aligned bounds, orientations and expected cut sites. Choose anchors inside retained peaks with complete context. |
| `tobias` | The locally reviewed TOBIAS 0.17.5 executable, its SHA-256 and an environment receipt with exact pysam and pyBigWig versions. Use a reviewed environment already installed for the project. The workflow reads only local files. |

A fragment table contains inferred intervals and does not provide the original paired-end alignment, flags or CIGAR. A pre-shifted BAM would be shifted again. Neither is an eligible substitute for the native BAM. The candidate uses primary, uniquely placed, reciprocal pairs with a 5′ CIGAR match. TOBIAS itself uses those unclipped reads to estimate the bias matrix. On these reads, `reference_start + 4` and `reference_end - 5` are the forward and reverse cut sites in the 0-based bigWig. The reverse input bound is exclusive. [TOBIAS 0.17.5 cut-site code](https://github.com/loosolab/TOBIAS/blob/v0.17.5/tobias/utils/ngs.pyx#L89-L104) · [TOBIAS 0.17.5 bias estimation](https://github.com/loosolab/TOBIAS/blob/v0.17.5/tobias/tools/atacorrect_functions.py#L139-L158)

The manifest carries `schema: 1`, `disposition: "candidate_only"`, and `alignment_convention: "native_unshifted_paired_end_bam"`. Supply `study`, `sample`, `library`, `species`, `assembly`, `source_release`, `mapping_provenance`, `duplicate_policy` and `qc_review_receipt`. Valid species and assembly combinations are `human` and `GRCh38`, or `mouse` and `GRCm38`. Under `inputs`, give each of the seven file names above a `path` and a `sha256`. Relative paths resolve against the manifest directory. Under `tobias`, give the same file fields plus `version`, `pysam_version`, `pybigwig_version` and `environment_receipt`.

The `coordinate_receipt` includes `schema: 1`, `library`, `alignment_convention`, `bam_sha256`, `alignment_reference_sha256`, `reference_source`, `alignment_evidence`, and an `anchors` list. Each anchor gives `query_name`, optional `read_group`, `mate` (1 or 2), `chrom`, `start0`, `end0`, boolean `reverse` and `cutsite0`. Read identifiers and the reviewed native-alignment evidence stay in the private run environment.

Set the `gates` fields `minimum_mapq`, `nuclear_pairs`, `peak_cuts`, `background_forward_cuts` and `background_reverse_cuts` from the library's scientific QC receipt before running. The preflight counts complete nuclear pairs, individual shifted cuts in retained peaks and strand-specific background cuts outside all original peaks and with complete blacklist-safe context. There is no universal library-depth cutoff in this workflow.

## Run and verify

From `multisaid-web/` in the reviewed offline environment:

```sh
python3 -m downstream.footprinting_offline /private/inputs/manifest.json
python3 -m downstream.footprinting_offline /private/inputs/manifest.json \
  --output /private/runs/library-footprint-candidate --cores 4
```

Omitting `--output` validates the inputs without invoking TOBIAS. The coordinate check reads all alignments and uses a temporary name-sorted BAM to confirm reciprocal mates. Reserve scratch space for the name sort. The full run creates a new output directory after successful verification. Input files remain read-only. A failed run leaves the requested output path reusable.

The workflow uses the original peaks for TOBIAS background selection and a separate scoring BED for output. It keeps only peaks with full correction and scoring context inside the assembly and outside the blacklist. Mitochondrial reads are counted for QC and excluded from scoring. ATACorrect applies one `+4/-5` shift and writes the observed, bias, expected and corrected tracks. With normalization switched off, the observed track can be independently reconciled to native read counts at the audited positions. Scores are produced over the retained peak intervals by `ScoreBigwig --score footprint`, the official implementation of the former `FootprintScores` command. [TOBIAS read shift and scoring arguments](https://github.com/loosolab/TOBIAS/blob/v0.17.5/tobias/parsers.py#L31-L82)

`candidate-receipt.json` records input and output SHA-256 hashes, library provenance, QC, exact tool flags, native count comparisons and nonzero bases per track. The workflow checks the bigWig assembly and allowed extent and rejects empty or non-finite stored tracks. TOBIAS omits exact zeros in its sparse bigWig output. Interpret an absent value only in conjunction with the reported scoring BED. The QC PDF and both tool logs remain alongside the tracks. [TOBIAS bigWig writer](https://github.com/loosolab/TOBIAS/blob/v0.17.5/tobias/utils/utilities.py#L180-L191)

## Fixture and data status

```sh
python3 -m downstream.footprinting_fixture
```

The standard-library fixtures check the manifest, BAM/receipt contract, absolute cut positions, same-coordinate counts across independent pairs, depth, command routing and sparse track validation. They use test doubles for the BAM and bigWig libraries and do not generate results. The current checkout has accession-reviewed fragment evidence, including GSE312129 HC2, HC3 and SSC10, but no approved native BAM/BAI, matched FASTA/FAI or independently audited alignment receipt for this run. The inspected execution environment also lacks TOBIAS, pysam and pyBigWig. The first real run needs one verified library with the inputs above and an independent review of the bias diagnostic and candidate tracks. [ATAC evidence audit](advanced-audit.md)

The public MultiSAID release manifest has 3,162 artifacts and lists no BAM, CRAM or alignment index. The GEO supplementary metadata for the registered ATAC studies likewise yielded no directly listed native alignment. For the first pilot, the original SSc1 Cell Ranger ARC `outs/atac_possorted_bam.bam` and its index should correspond to **GSM9338144**, the ATAC companion of MultiSAID's GSM9338143 entry. Record the exact reference and resolve the pipeline version from the original alignment receipt. The 2.50 GB deposited fragment table already carries inferred interval coordinates. [MultiSAID ATAC release](https://skin-multisaid.com/data/20261204-atac-downstream-v1/release-manifest.json) · [GSM9338144](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM9338144) · [10x ARC ATAC BAM](https://www.10xgenomics.com/support/software/cell-ranger-arc/2.0/analysis/atac-barcoded-bam)

If the original alignment is unavailable, SRA run **SRR36263574** has a public normalized object of 22,306,319,665 bytes. Validate recovery of the technical reads and exact barcodes before using it to reconstruct a native alignment. NCBI registers four original index and genomic FASTQs totaling 40,181,360,753 bytes. Their anonymous object requests returned HTTP 403. The separately available genomic mates alone cannot establish recovery of the original cell barcodes. [NCBI SRA run metadata](https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=sra&id=41777191&rettype=full&retmode=xml)
