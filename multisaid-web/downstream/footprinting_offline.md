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

The standard-library fixtures check the manifest, BAM/receipt contract, absolute cut positions, same-coordinate counts across independent pairs, depth, command routing and sparse track validation. They use test doubles for the BAM and bigWig libraries and do not generate results. The current checkout has accession-reviewed fragment evidence, including GSE312129 HC2, HC3 and SSC10, but no approved native BAM/BAI, matched FASTA/FAI or independently audited alignment receipt for this run. The synthetic integration test below exercises TOBIAS, pysam and pyBigWig. The first study run needs one verified library with the inputs above and an independent review of the bias diagnostic and candidate tracks. [ATAC evidence audit](advanced-audit.md)

The public MultiSAID release manifest has 3,162 artifacts and lists no BAM, CRAM or alignment index. The GEO supplementary metadata for the registered ATAC studies likewise yielded no directly listed native alignment. For the first pilot, the original SSc1 Cell Ranger ARC `outs/atac_possorted_bam.bam` and its index should correspond to **GSM9338144**, the ATAC companion of MultiSAID's GSM9338143 entry. Record the exact reference and resolve the pipeline version from the original alignment receipt. The 2.50 GB deposited fragment table already carries inferred interval coordinates. [MultiSAID ATAC release](https://skin-multisaid.com/data/20261204-atac-downstream-v1/release-manifest.json) · [GSM9338144](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM9338144) · [10x ARC ATAC BAM](https://www.10xgenomics.com/support/software/cell-ranger-arc/2.0/analysis/atac-barcoded-bam)

If the original alignment is unavailable, SRA run **SRR36263574** has a public normalized object of 22,306,319,665 bytes. Validate recovery of the technical reads and exact barcodes before using it to reconstruct a native alignment. NCBI registers four original index and genomic FASTQs totaling 40,181,360,753 bytes. Their anonymous object requests returned HTTP 403. The separately available genomic mates alone cannot establish recovery of the original cell barcodes. [NCBI SRA run metadata](https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=sra&id=41777191&rettype=full&retmode=xml)

## Local Footprint Scores

[Open the calculator](https://skin-multisaid.com/assays/accessibility/?dataset=human%3AGSE312129%3AGSM9338143#footprints)
and choose **Try synthetic example**. For local data, use **Input format and scoring**
to download a template. The calculator expects a previously corrected signal with
30 bp of context on each side. Each row describes one base. The TSV export covers
the inner interval. All computation stays in the browser. A score alone cannot
identify a bound factor or determine occupancy. The displayed study contributes
no data to this calculator.

Results use the TOBIAS 0.17.5 ScoreBigwig footprint defaults with zero region
extension. Each candidate window averages positive flank signal and subtracts
the central mean of negative signal. Other values contribute zero to these means.
The highest score over windows covering each base wins. The implementation
reproduces the native single-precision sums and window bounds. Fewer windows
cover the ends, including an unscored last base reported as zero by this convention.

## Native synthetic tests

From multisaid-web with TOBIAS 0.17.5, pysam, pyBigWig and Node available,
set FOOTPRINT_PYTHON and TOBIAS to the corresponding executable paths.
The browser test also needs playwright-core and CHROME_PATH.

```sh
python3 -B -m downstream.footprinting_fixture
"$FOOTPRINT_PYTHON" -B -m downstream.footprinting_integration "$TOBIAS"
node tools/check_footprints.cjs
node tools/check_atac_footprints.cjs
```

The integration test uses a temporary random reference, 50,000 generated
pairs, four retained regions and one blacklisted region. It compares raw cuts
at 200,000 positions and all 2,826 scores with the ATACorrect and ScoreBigwig
tracks. ATACorrect merges overlapping 162 bp context regions before trimming
62 bp at each outer end. Track validation accounts for signal between nearby
peaks. Footprint scores are still restricted to the original retained regions.

For the macOS test, a dedicated headless launcher used Python's fork start
method before importing the TOBIAS command entry point. The default spawn
method could not serialize the TOBIAS logger. No changes to the scoring or
correction code were required. The separate numerical test compared 23,379
scores across nine signals with the compiled native routine. Synthetic results
do not establish biological validity for any sample.

## Differential Footprints

[Open the ATAC group comparison](https://skin-multisaid.com/assays/accessibility/?analysis=local#differential-footprints).
Choose a **Study design** and select **Try synthetic cohort**. The example
uses ten independent donors or eight matched pairs. Download the corresponding
template under **Cohort format and test**. Files and calculations stay on the device.

Start with comparable, normalized, bias-corrected signals for two groups.
Choose one interval before testing. Provide a TSV with these columns in order.

| Field | Meaning |
| --- | --- |
| donor | Pseudonym that identifies one donor across all measurements |
| group | One of two condition labels |
| assembly | GRCh38, GRCm38, GRCm39 or Synthetic |
| chrom | Same chromosome for all rows |
| position0 | Consecutive zero-based coordinates in ascending order per donor and condition |
| corrected | Finite, signed corrected signal, including measured zeros |

Use the same 111–2,060 bases per profile, including 30 bp of context at each end.
**Export donor scores TSV** includes the interior coordinates, corrected signals
and scores computed with the **Footprint Scores** engine. **Difference** chooses
which group is subtracted from the other. Reversing it changes the sign of the
estimated difference and retains both two-sided P values.

- **Independent donors** requires at least two donors per group and up to
  64 total. Each donor belongs to one group. The test permutes whole donor
  profiles at fixed group sizes, assuming exchangeability under the null.
- **Matched pairs** requires 2–32 independent donors measured in both
  conditions. Use the same donor ID in both groups. Each assignment swaps
  or retains the two complete profiles within each donor. This assumes
  both label orders are equally likely under the null, independently across
  donors. The test uses the absolute mean of the within-donor differences.
  It enumerates all assignments through 14 pairs and samples from 15 pairs on.
  **Export paired changes TSV** reports both scores and the signed change
  for each donor at each base. The other paired exports include the design
  and number of pairs.

Neither design adjusts for batch effects or covariates, or normalizes library
depth. Avoid designs confounded by batch. Technical replicates do not count as
independent donors. Score differences are exploratory and cannot assign factors
or establish occupancy.

For up to 20,000 possible assignments the calculation enumerates all of
them, including the observed assignment. For larger cohorts it samples
9,999 assignments with replacement using Mulberry32, seed 20261216,
and adds one to both the exceedance count and the denominator. Donor
and group labels are sorted before assignment. The two-sided statistic
is the absolute group mean difference. Raw P counts exceedances at the
same position. The interval-adjusted P counts exceedances by the maximum
statistic over all tested positions in that permutation. This correction
applies to one interval under the global null. It does not correct for
selection across multiple intervals.

Run the checks from multisaid-web with FOOTPRINT_PYTHON pointing to the
TOBIAS 0.17.5 environment. The browser test also needs playwright-core
and CHROME_PATH. It disconnects the network before running calculations.

```sh
node tools/test_differential_footprints.cjs
node tools/check_differential_footprints.cjs "$STAGED_ROOT"
node tools/check_differential_footprints.cjs
node tools/check_paired_footprints.cjs "$STAGED_ROOT"
node tools/check_paired_footprints.cjs
```

## Read local corrected BigWigs

[Footprint Scores](https://skin-multisaid.com/assays/accessibility/?analysis=local#footprints)
accepts a local .bw or .bigWig file containing the bias-corrected signal
from ATACorrect. Choose the assembly and use the exact chromosome name.
Enter the interval to score using a zero-based start and exclusive end.
For example, start 6000 and end 6600 score 600 bases. The reader includes
30 flanking bases at each end automatically. It reads only local file slices.
The browser cannot confirm that the file was corrected or infer the assembly
from the signal. Verify both against the original processing record.

[Differential Footprints](https://skin-multisaid.com/assays/accessibility/?analysis=local#differential-footprints)
accepts **BigWig per donor** under **Input format**. For **Matched pairs**,
supply one track per condition for each donor. Use filenames such as
`D1__A.bw` and `D1__B.bw` in the respective A and B file selectors.
The donor ID before the suffix must match exactly. File order is irrelevant.
The suffixes follow the selectors even when group names change.

For **Independent donors**, select at least two
independent donors in each group, up to 64 in total. Use a different file
for each donor. The filename without the extension becomes the donor ID in
the export, so use unique pseudonyms. Names must begin with a letter or
digit and contain up to 64 letters, digits, dots, underscores or hyphens.
The two-group design and permutation assumptions described above still apply.
Group names determine the initial alphabetical order of the contrast.
Use **Difference** to reverse it.

Single-library intervals support 51 to 20,000 bases. Two-group intervals
support 51 to 2,000. The reader requires full-resolution values throughout
the interval and both flanks. Each position must be covered exactly once.
Measured zeros are retained. Missing or nonfinite signal, overlapping
records and inconsistent chromosome lengths across donors stop the analysis.
A sparse track with omitted zero entries requires an independently verified
complete signal before it can be scored here.

### Build and verify

From multisaid-web, rebuild the separate ATAC bundle with the existing
locked track-reader dependencies. The ordinary build continues to target
the Histone reader.

```sh
(cd chromatin/track-reader && pnpm install --frozen-lockfile && node build.mjs --atac)
node tools/check_bigwig_footprints.cjs
```

Set FOOTPRINT_PYTHON, TOBIAS and CHROME_PATH as for the native synthetic
checks. Install playwright-core for the browser checks. Pass a staged site
directory to the test script to exercise a local build. With no argument
it opens the public calculator and disconnects the network before analysis.

The test uses four synthetic ATACorrect intervals and checks all 2,826 native
ScoreBigwig values. A separate five-donor synthetic test reads bedGraph,
variable-step and fixed-step records, including measured zeros. It verifies
3,000 donor scores and 600 signed differences with raw and interval-adjusted
P values in each direction. The paired test shuffles file order, checks for
missing partners and verifies 1,200 per-donor changes in both directions.
The test also covers a 20,000-base query across
compressed blocks, missing coverage, cancellation and invalid files.
These checks establish numerical compatibility on synthetic data. Study
tracks still require the native input and scientific review described above.

## Motif-centered profiles

Open [Motif Footprints](https://skin-multisaid.com/assays/accessibility/?analysis=local#motif-footprints).
Try the synthetic example, or choose a local corrected BigWig and a BED6
of motif matches on the same assembly. Provide the chromosome, zero-based
start, exclusive end, motif group, integer score from 0 to 1000 (or a dot)
and strand (+ or -). The BED score has no weight in the calculation. Each
motif group can use a given chromosome and center once. Use up to 2,000
sites and 100 motif groups in a plain text BED up to 2 MiB.

Choose 10–200 bp on each side. The anchor is the middle base or the
5′ central base for an even length. The browser requests 110 extra bases
on each side, scores in genomic order, trims the scoring context and
reverses minus-strand arrays. Both the corrected signal and score then run
from 5′ to 3′. The mean gives equal weight to each included site. The
displayed difference subtracts the second profile from the first.
Switch sites or use the heatmap and offset slider to inspect individual
values. Export all profiles and site values as TSV.

The default stops on missing coverage. If you opt into skipping incomplete
sites, inspect the exclusion TSV for possible selection bias. A missing
chromosome, malformed track or duplicated center still stops the run.
Zeros count as measured signal. Nearby sites can share signal. These
descriptive profiles do not establish binding or a difference between
independent biological replicates.

### Check against native TOBIAS

Use the same environment as the BigWig tests. Pass the staged public root
to the browser test for local verification, or omit it for the deployed page.

```sh
export MOTIF_FIXTURES="$(mktemp -d)"
"$FOOTPRINT_PYTHON" -B tools/motif_footprint_fixture.py "$MOTIF_FIXTURES" "$TOBIAS"
node tools/check_motif_footprints.cjs
node tools/check_atac_local_browser.cjs
```

The first fixture scores two complete synthetic chromosomes independently
of the browser. The test compares each exported position and both group
means at three flank sizes. A second fixture runs ATACorrect and ScoreBigwig
on synthetic paired reads. Eight strand-oriented windows check the whole
path from native corrected signal to exported scores. Neither fixture
contains study data.

## Compare groups at motif sites

Open [Differential Footprints](https://skin-multisaid.com/assays/accessibility/?analysis=local&footprint=motifs#differential-footprints)
and choose **Try synthetic cohort** or supply one shared BED6 and one
corrected BigWig per donor and condition. The independent and paired
designs use the same naming rules as the interval comparison.
Choose the motif panel and flank before examining group differences.

Every track must cover every site and its context. We reject gaps and
inconsistent chromosome lengths. Each donor contributes one mean score
per motif and offset, computed by scoring in genomic order, orienting the
site and then averaging the scores. Corrected signal means are descriptive.
The test permutes entire donor profiles across groups or swaps paired
profiles within donors. The maximum statistic covers all motif names
and offsets together, even when only one motif is displayed. The global
null and exchangeability assumptions of the interval test apply.
Overlapping sites can share signal. These tests cannot establish binding.

Use at most 2,000 sites, 100 motif names, 16,000 combinations of sites
and tracks and 4,096 offsets (motif count × (2 × flank + 1)).
The BED6 limit is 2 MiB. The exports cover all motifs. Inspect motif
changes the chart only. The selected difference controls the direction
of both the group contrast and the paired changes.

Generate synthetic tracks and compare the exports with native TOBIAS
and an independent enumeration of group assignments and paired swaps.

```sh
export MOTIF_COHORT="$(mktemp -d)"
"$FOOTPRINT_PYTHON" -B tools/motif_cohort_fixture.py "$MOTIF_COHORT"
node tools/check_motif_cohort.cjs
```

## Local sequence dictionary comparison

Open [Reference Check](https://skin-multisaid.com/assays/accessibility/?analysis=local#reference-check).
Pair an alignment BAM or SAM header with a FASTA, FASTA index or sequence dictionary.
Use an optional tab-separated alias file with the alignment name in the first
column and reference name in the second. A third source column is accepted.
A documented alias must identify one reference sequence unambiguously.
The checker preserves both names. It never renames a file or rewrites an alignment.

The parser reads BGZF blocks until the binary header is complete. It checks the
binary entries against any textual @SQ dictionary, including order. A reference
FAI supplies lengths only. Recorded M5 checksums can be compared when present on
both sides. A length match or shared name cannot certify the mapping sequence.
Verify the original reference, underlying sequences and native alignment evidence
separately before interpreting footprints. The local tool never promotes a
dataset or supplies a coordinate receipt for the offline workflow.

Choose plain FASTA or single-member gzip FASTA with extension .fa.gz,
.fasta.gz or .fna.gz to calculate each reference M5 from sequence. The
[reference M5 convention](https://samtools.github.io/hts-specs/SAMv1.pdf)
uses uppercase sequence characters. The reader supports ungapped IUPAC
nucleotide sequences, ignores spaces, tabs and line breaks, and rejects
other sequence characters. Use one unique identifier per FASTA record.
It reads the first header word and allows descriptions up to a total header
length of 8 KiB. File limits are 8 GiB before and after decompression,
50,000 records and 2,147,483,647 bases per contig.

The download source field reads `local-fasta` for calculated checksums and
`local` for metadata comparisons. Without an alignment M5 the calculated
value is still exported, with comparison status `Unavailable`. MD5 here is
for file compatibility. It cannot authenticate the assembly or verify
the aligner's inputs. No data are sent to the site during comparison.

The table shows 25 rows at a time. The TSV contains all matching rows including
both checksum fields. Missing values use NA. The standalone example uses
synthetic data. No read names, sample metadata or alignment paths are exported.

Run `node --test tools/test_atac_reference.cjs` and
`node tools/check_atac_reference.cjs "$STAGED_ROOT"` from multisaid-web.
Set CHROME_PATH, NODE_PATH for playwright-core and FOOTPRINT_PYTHON with pysam.
Omit the stage path for the public synthetic checks. The optional offline
REFERENCE_CHECK_DIR expects sample.sam, candidate.fai, chromAlias.txt.gz and the
independent names.tsv for the 66-contig mm10 audit. The test rejects use of
these files on a live URL. [SAM and BAM specification](https://samtools.github.io/hts-specs/SAMv1.pdf) · [FAI format](https://www.htslib.org/doc/faidx.html)
