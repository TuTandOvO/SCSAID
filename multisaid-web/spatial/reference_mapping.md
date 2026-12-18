# Spatial scSAID reference check

The public collection contains 406 maps. The pre-existing analysis uses an explicit scSAID source for 186. This additional check uses the same frozen species-specific scSAID reference to ask whether a broad marker signal supports a displayed lineage. It leaves source assignments, posterior abundances, graphs, area QC and pooled units unchanged.

## Results

- 265 maps have agreement layers. Their 1,332,330 displayed positions must have both an original label and a qualifying marker lead in its broad scSAID lineage. This includes all 114 MERFISH sections (563,864 of 1,069,306 measured cells), all 34 historical or panel-calibrated Xenium sections, 9 of 29 Ganier q05 sections, 8 of 10 GSE312129 q50 sections and both GSE333479 sections.
- Two GSE206391 maps with no resolved original labels have marker signals only. P21093_21L008969_68 has 961 qualifying spots and P21093_21L008973_72 has 913. This does not establish cell identity, a fraction or an independently validated deconvolution.
- 93 samples lacked support from unused markers, 16 had insufficient overlap with usable source labels, seven had insufficient agreement and four lacked 20 candidates per qualifying lineage. Eleven maps retain pre-existing pooled models. Eight GeoMx area datasets lack point-level expression.
- The [GSM9256713 author data](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM9256713) cover 3,720 positions in or near nerve bundles. Outside that scope 64,439 positions have no original assignment. The 470 entries called Stromal lack a unique lineage. Among the remaining labels no lineage passed both the quantitative marker and agreement checks. The 9 of 9 neural matches are too few to qualify. The mapping retains the source limitations.

## Method and boundaries

The fixed scSAID matrices and vocabulary are identified by SHA-256 in `physical_qc.py` and `annotation.py`. Separate training and challenge studies are selected before marker discovery. The reference excludes the target study and all validation studies. The challenge uses 5,411 human cells from six held-out studies and 6,562 mouse cells from seven, sampled from the original atlas under the same cell-quality filters. All 398 measured panels were screened. A panel-specific lineage needs at least 30 calls, true positives from two or more held-out studies and a 95% Wilson lower bound of at least 0.80 on precision. This measures reference transfer under panel restriction. Assay differences and donor dependence limit its interpretation.

Use unique shared symbols only. Exclude housekeeping prefixes, ribosomal and mitochondrial features and the previous Stereo-seq confounder Gm42418. Each lineage needs at least three training studies. Rank study-median markers by their separation from competing lineages and expression. Reserve every third selected gene for an additional within-sample check. Score the rest by summing the square root of counts clipped at four per gene, divided by the square root of panel size. At least two markers must be detected. The leader must score at least 1.8 times the runner-up and remain ahead after removing the leader's highest contributing gene.

For each lineage, compare held-out marker log CP10K signal against other observations in matched depth strata. Require at least 20 candidate observations, ten positive marker detections, two markers enriched by 1.25 times where available, combined ratio at least 1.30 and standardized contrast at least 4.5. Continuous expression avoids saturation of binary detection in deep Visium sections. This is a descriptive screen. Spatial units are correlated. When usable source labels exist, require at least 20 comparisons and a Wilson lower bound of 0.75 on agreement. Only exact broad-lineage matches are shown. The source can itself use scSAID, so agreement does not prove independent accuracy. Unresolved entries remain unassigned in this mode.

## Verification and reproduction

Use the public readbacks and paired processing and production digests described in [SPATIAL_QC.md](SPATIAL_QC.md). Run the first two commands on the processing host with private output permissions. Keep the challenge matrix, reference objects and internal receipts off the web. Use the reviewed analysis host for the read-only public socket query. The standalone verifier can be streamed via SSH. Public data include only a bitmask for agreements or qualified codes for the two marker-only signals, plus axis and composition identifiers and counts.

```sh
umask 077
python3 -B spatial/reference_challenge.py "$ST" "$PRIVATE/validation"
python3 -B spatial/reference_mapping.py "$ST" "$PRIVATE/validation" "$PRIVATE/results"
python3 -B spatial/build_reference.py --results "$PRIVATE/results" \
  --taxonomy "$ST/scsaid_annotation_20261117/taxonomy.tsv" \
  --labels "$AUDIT/label-frequencies.jsonl" --production "$AUDIT/public-full.jsonl" \
  --origin "$AUDIT/prod-hashes.jsonl" --processing "$AUDIT/mgt02-hashes.jsonl"
python3 -B spatial/verify_mapping.py "$SOCKET" --standalone | ssh "$ORIGIN" 'python3 -B -' > "$PRIVATE/live-reference.jsonl"
python3 -B spatial/test_reference.py
node spatial/test_reference.cjs "$PRIVATE/results"
```

Repeat the build command with `--check --live "$PRIVATE/live-reference.jsonl"` to compare every qualified array against live ordered labels. The initial release matched every covered and unassigned position on all 267 alternate maps and verified all 406 public admissions. The feature fails closed on mismatching native axes, pooled layers, changed composition digests or non-public responses.
