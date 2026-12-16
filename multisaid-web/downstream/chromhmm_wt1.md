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

## Decode local models in the Histone viewer

Open [ChromHMM Segmentation](https://skin-multisaid.com/assays/chromatin/?dataset=EXP__mouse__CUTRUN__H3K4me2__GSE302477__GSE302477_H3K4me2_NKC32_WT1__ab01e4d33e#chromhmm) in **Local analysis**.
The synthetic example includes a three-state model and 240 bins of 200 bp each.
Both files are downloadable. To use your own data, choose an uncompressed
`model_N.txt` from ChromHMM LearnModel, plus one matching chromosome's
`*_binary.txt`. Select the assembly and enter the original bin size.
Use a complete chromosome starting at coordinate zero. Split files or
regional extracts would place the first bin at the wrong position or
restart the state probabilities.

Alternatively, open [Local analysis](https://skin-multisaid.com/assays/chromatin/?analysis=local#chromhmm)
and choose **Peak files**. Use a fitted model trained with compatible
peak binning and one BED or narrowPeak file for each named mark. Confirm
the specimen and assembly, then supply the exact chromosome name and
its full reference length. Input is tab-separated and zero-based with
exclusive ends. Each file may contain multiple chromosomes and may be
gzipped. The size limit is 128 MiB per file before and after decompression.

As in ChromHMM `BinarizeBed -peaks -e 1`, a single overlapping base counts
as present. Duplicates count once. Only complete bins are included.
If a file lacks the selected chromosome, confirm zero signal only when
that chromosome was measured. At least one file must contain the chromosome.
Use a binary table for unmeasured marks. **Export binary table** saves
the entire input to the state decoder, regardless of the active window.

The first line of the binary table gives the sample ID and chromosome.
The second lists mark names in the exact order used by the model. Every
subsequent row is one tab-delimited bin. Use 0 for absent, 1 for present
and 2 for missing. The algorithm marginalizes missing marks. It starts
from the supplied initial probabilities, applies the state transitions
and emission probabilities, and scales the forward and backward passes.
It chooses the maximum marginal posterior state per bin. An exact tie
selects the first state. Adjacent equal calls merge into a segment. The
mean posterior averages the selected probabilities over all its bins.

The track summarizes the visible window. At broad scales one screen
pixel can represent multiple bins. Use the table to zoom into short
segments. State filters affect the table and TSV. BED export covers the
whole chromosome. Coordinates are zero-based with exclusive ends. The
tool emits the full width of the last input bin. It cannot infer
chromosome length, assembly, specimen matching or bin size.

Calculations run locally. This tool applies an existing model. Training,
background controls and review of biological state labels are separate
steps. No animal samples or private models are included in the demo.

### Fit a model locally

Open [Local analysis](https://skin-multisaid.com/assays/chromatin/?analysis=local#chromhmm),
choose **Fit from binary tables**, then **Try synthetic example** for two
chromosomes. For local files select one complete table per chromosome, with
a common sample, assembly, bin size and ordered mark list. The assembly and
bin size are user declarations. The files stay in the browser. Inspect the
mark probabilities, switch chromosomes and export the fitted model, training
trace and each chromosome's segmentation. Reuse the model with **Binary table**
or **Peak files**.

To start with BED or narrowPeak files, choose **Fit from peak files**.
Provide one file per named mark and a headerless, tab-separated list of
chromosomes and lengths in bp. Use one sample and assembly. Files may
be gzipped and must fit within 128 MiB each before and after decompression.
Use plain text for chromosome sizes (64 KiB maximum).
One overlapping base makes a complete bin positive. Terminal partial bins
are omitted. Confirm missing coverage only if absence is known. For unknown
measurements, use binary tables with missing bits. **Export binary table**
saves the displayed chromosome.

The browser fits an independent Bernoulli HMM with batch Baum–Welch.
Each chromosome has a separate start. A missing bit (2) contributes no
emission evidence. The initial state distribution is uniform, self-transition
probability is 0.9 and other destinations share the remainder equally.
States start from the most frequent patterns with observations, breaking
ties in lexicographic order. For bits 0, 1 and 2 the initial presence
probabilities are 0.1, 0.9 and 0.5. Updates add 1e-12 to each count
before normalization and preserve rows without evidence. The fit stops at
the requested limit or when log likelihood improves by less than 1e-7 per
bin. State numbers apply only to that fit. Check sensitivity to state count.
Initialization and results can differ from ChromHMM LearnModel. Native
MakeSegmentation can read the exported model.

Use 2–12 states, 1–24 marks, 1–100 iterations and up to 64 chromosome tables
with a combined size of at most 128 MiB. The limits are 2.5 million bins and 100,000 patterns
per chromosome, 16 million bins and 150,000 patterns summed across
chromosomes, and 6 billion for bins × states² × (iterations + 1).
Each mark needs measurements and the number of observed patterns must
reach the chosen state count.

The training tests compare one update with exact path enumeration
on two short chromosomes and compare both synthetic BED exports with
native segmentation using the downloaded model. The synthetic example
and local fitter do not publish study-specific state interpretations.

### Reproduce the checks

Run from `multisaid-web` with Node 22+, Java and `playwright-core`.
Set `CHROME_PATH` and `CHROMHMM_JAR` to the isolated test browser and
pinned ChromHMM 1.28 JAR. Pass a staging web directory as an optional
final argument for the browser test.

```sh
node --test tools/test_chromhmm.cjs
node tools/check_state_training.cjs
LOCAL_ANALYSIS=1 node tools/check_histone_chromhmm.cjs
node tools/check_histone_chromhmm.cjs
```

The small fixture enumerates all 2,187 paths across seven bins, including
missing marks. The browser test compares the downloaded example BED to
MakeSegmentation and the segment mean probabilities to the rounded
native posterior output. For the internal full check, give
`node tools/check_chromhmm_wt1.cjs` the private WT1 run directory containing
the pinned `readback.json` and models, then the directory with native
BinarizeBed outputs in `bin200/` and `bin400/`. It checks all bins and
segment boundaries for the four fits independently of the synthetic test.
Pass the verified BED and sizes directory as a third argument to regenerate
each input from the two peak files. The test checks input hashes, compares
every generated table byte with native output and decodes the regenerated bins.

## Compare local segmentations

Open [ChromHMM Comparison](https://skin-multisaid.com/assays/chromatin/?analysis=local#state-agreement)
and choose **Try comparison example**. To compare actual fits, select one
or more uncompressed or gzipped BED files for each model, enter the two
bin widths and select the shared assembly. The **Export chromosome BED**
output from the segmentation panel works directly. Confirm the sample
and assembly independently. BED files alone cannot establish their identity.

The first four tab-separated columns must contain chromosome, zero-based
start, exclusive end and state label. Each chromosome must start at zero
and cover complete bins in order without gaps or overlaps. Use the same
chromosomes for both models. Widths must be equal or one an integer
multiple of the other. Each wider label contributes once per narrower
bin over the shared span. Only incomplete terminal bins can be excluded.
The report lists how many finer bins were excluded per chromosome.

Optional peak BED or narrowPeak files form one union. One overlapping
base marks a shared bin, even when multiple peaks overlap it. Each file
must intersect the compared chromosomes. Without peaks, only the overall
comparison is available. Compare the marked subset separately since
unmarked regions can dominate whole-genome agreement.

The adjusted Rand index compares bin partitions without assuming that
state numbers match. Pair counts use integer arithmetic before the final
division. A zero denominator is reported as NA. Pooled agreement uses the
combined contingency table across chromosomes. The two TSVs include every
scope and subset, independently of display filters. The second TSV includes
each cell count, row and column totals and conditional proportions. A zero
marginal total gives an undefined proportion. Agreement measures consistency
and cannot establish a biological state or validate a study.

Run `node --test tools/test_state_agreement.cjs` from multisaid-web to
check exact enumeration, file validation, peak handling and cancellation.
With CHROME_PATH and playwright-core, use `node tools/check_state_agreement.cjs`
for production or append a staged site root. STATE_REFERENCE may point
to the private verification directory only with offline staging.

## IgG control inventory

[GSE302477](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE302477)
includes five IgG libraries outside the MultiSAID peak archive. Retrieve the
[ENA project](https://www.ebi.ac.uk/ena/browser/view/PRJNA1291060) report
and run the following commands from multisaid-web. Set SOURCE to the private
directory of frozen inputs and WORK to a separate private directory.

```sh
curl -fsS 'https://www.ebi.ac.uk/ena/portal/api/filereport?accession=PRJNA1291060&result=read_run&fields=study_accession,sample_accession,secondary_sample_accession,experiment_accession,run_accession,scientific_name,library_layout,library_strategy,read_count,base_count,fastq_ftp,fastq_bytes,fastq_md5,submitted_ftp,submitted_bytes,submitted_md5,submitted_format&format=tsv' -o "$WORK/study.tsv"
python3 -m downstream.chromhmm_controls "$SOURCE" "$WORK/study.tsv" "$WORK/receipt.json"
```

The report joins BioSample and SRA experiment accessions between archives.
It checks 60 runs for 15 libraries and records both mates for each run.
The normalized ENA digest permits row reordering. Changes to the contents
require review. Counts from the initial post-trim BAM count mates separately
and have a different denominator from ENA records.

To check all four runs for GSM9104765, place its eight unmodified ENA FASTQ
files in a private WT1 directory. Use a fresh output path for each run.

```sh
python3 -m downstream.chromhmm_controls "$SOURCE" "$WORK/study.tsv" "$WORK/verified.json" \
    --control WT1 --fastq "$WORK/WT1"
```

This checks sizes, MD5, compressed streams, mate order, FASTQ record
lengths, record counts and base totals. The output remains on HOLD even
after all file checks pass. Matching names, treatments and mouse counts
alone cannot establish that the samples came from the same tissue pool.
The inventory leaves the fitted models and public controls unchanged.

## Local joint state model

Open [Fit samples jointly](https://skin-multisaid.com/assays/chromatin/?analysis=local&fit=joint#chromhmm).
Choose **Try synthetic example** to fit three simulated samples on two chromosomes.
Select a sample and chromosome under **Display chromosome** and choose the second
sample under **Compare with sample**. **Export binary table** saves the selected
input. **Export state counts (TSV)** saves every state pair for each chromosome.

Use one binary table per sample and chromosome. The first row contains the
sample and chromosome separated by a tab. Row two lists marks in the same order
for all samples. Each bin starts where the previous one ended, beginning at zero.
Use 0 for absence, 1 for presence and 2 for a missing observation. Verify sample
matching, assembly, bin width and reference lengths before fitting. Tables alone
cannot establish them. Every sample must cover the same chromosomes with identical
bin counts and some observations for each mark. Existing limits on total bytes,
bins, iterations and state count apply across all inputs, up to 64 tables.

The batch Baum–Welch fit pools sufficient statistics across independent sequences.
Each sample and chromosome starts again from the shared initial distribution.
Unobserved bits contribute no emission factor. State labels use the highest
posterior probability. Bins with any missing observation in either sample are
excluded from the comparison. The denominator and excluded counts are repeated
on each row of the same chromosome. Sum unique chromosome denominators once.
Agreement is descriptive. Sample-specific models and study results require
separate scientific review.

Run `node --test tools/test_chromhmm.cjs` to check a training update by exact
enumeration. Set CHROME_PATH, NODE_PATH for playwright-core, and CHROMHMM_JAR
for the pinned reference. Run `node tools/check_joint_states.cjs "$STAGED_ROOT"`
to compare the six segmentations against native MakeSegmentation using the
exported shared model. This checks decoding under the fitted parameters.
Initialization and training can differ from native LearnModel.

### Fit a joint model directly from peak files

Open [Joint fitting from peak files](https://skin-multisaid.com/assays/chromatin/?analysis=local&fit=joint-peaks#chromhmm)
or select **Fit from peak files** and **Add sample**. Enter a unique name for
each sample. Use one assembly, bin width and chromosome sizes file for all samples.
Name the marks in the first sample and supply one BED or narrowPeak per mark for
every sample. Plain and gzip files can be mixed. Verify each file assignment and
use comparable peak calls. The example uses three simulated samples.

Each complete bin is marked present if it overlaps a peak by at least one base.
The last partial bin of each chromosome is omitted. A missing file stops the fit.
Only confirm absence on a chromosome when the mark was measured and produced no
peaks there. If a measurement is missing, switch to binary tables with code 2.
Each supplied file must have a peak overlapping a complete bin on at least one
chromosome. All samples together must fit the same limits as the binary input.
For example, three samples with 19 chromosomes each use 57 of 64 tables.

Run `JOINT_PEAKS=1 node tools/check_joint_states.cjs "$STAGED_ROOT"` to check
interval overlaps, per-sample exports and all six native segmentations. The test
refits the exported tables in reverse order and requires identical model output.
Omit the staging path to check the public example. Only synthetic data are used.
