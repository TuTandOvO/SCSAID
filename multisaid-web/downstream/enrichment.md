# Enrichment and native ATAC peak annotations

These Python 3.9+ commands build read-only SQLite projections for an isolated downstream preview. The input release is `epigenomics_internal_20261203`. It is marked internal/HOLD. The project data root contains the original ChIP/CUT motif results and GENCODE references. No upstream peak calling or differential fitting is performed.

```bash
python3 build_enrichment.py "$RELEASE" "$PROJECT_DATA_ROOT" "$NEW_PREVIEW"
python3 build_peak_annotations.py "$RELEASE" "$PROJECT_DATA_ROOT" "$NEW_PREVIEW"
python3 validate_enrichment.py "$NEW_PREVIEW" "$RELEASE" "$PROJECT_DATA_ROOT" --verify-gtf
```

Run the genome-wide annotation and full validation as LSF batch jobs. Use a fresh destination for a new release or attempt. The builders validate inputs, build temporary indexes, perform SQLite integrity checks and atomically replace individual output files. Install all finished files together in a versioned preview. The files `enrichment.sqlite`, `annotation.sqlite` and the optional `reactome.sqlite` stay outside the web document root and Git. A compact source mirror may retain the release-relative paths under `$RELEASE` and matching project-relative reference paths under `$PROJECT_DATA_ROOT`. The original input paths and hashes are recorded in the release manifests and the per-result metadata.

## Source and interpretation

- The preferred index supplies the scientific scope, result version and eligibility. The release receipt pins `SHA256SUMS`. Indexed tables must pass their manifest hashes. Recomputing a hash on locally generated indexes verifies byte integrity separately.
- ATAC motif tables use paired target and background windows and the archived BH correction. Native peak comparisons and directional differential models have different backgrounds. The source summary provides the pair counts and average GC. Occurrence and enrichment describe sequence features. Logos are decoded from the checksum-pinned JASPAR 2026 position probability matrices, in A, C, G, T order.
- Original Histone AME statistics are compared row-for-row with the checksum-pinned `native/ame/ame.tsv`. Source target/background counts, hit counts and window size are retained. Adjusted probabilities remain decimal strings, including values below the minimum positive binary64. `neg_log10_adj_p` provides a sortable display value. AME adjusted P has its original multiple-testing definition. A BH filter is unavailable for these rows. The five superseded original-peak results are excluded from the corrected experiments; other unsupported experiments retain their reason.
- The GO BP/MF/CC and KEGG views read the frozen enrichment tables for each direction and each mapping. `effect` is fold enrichment, `gene_ratio` is foreground hit count divided by the eligible foreground size. `p` and `fdr` are the degree-stratified enrichment P and BH-adjusted P. `unstratified_p` and `unstratified_fdr` are the corresponding ordinary hypergeometric results. The gene lists and foreground/background counts can be inspected or exported. The underlying universe, mappings, and tested families remain fixed while filtering.
- Native ATAC annotations use the preferred peak set per library, retain additional candidate libraries under their own scope, and match GENCODE v50, vM25 or vM36 to the assembly. Each peak has one disjoint overlap class, in priority order: promoter (−2 kb through +500 bp inclusive, strand aware), UTR, exon, residual gene body (intron), distal intergenic. Contigs without a gene model are reported separately. Signed distances reference the gene-level TSS nearest the peak midpoint on the same contig. Tied gene-level TSSs are counted, then ordered by coordinate and gene ID. This positional assignment does not establish enhancer–gene regulation.
- `--addon /path/to/ATAC/reactome --addon /path/to/Histone/reactome` builds a separate Reactome projection from frozen supplementary ORA results. Each add-on requires its own `index.tsv`, result tables and `SHA256SUMS`. Include both roots in one invocation.

## Query contract

`enrichment_catalog(root,module)` returns the underlying result IDs and capabilities. Modules are `ATAC` and `Histone`. The query action accepts one catalog `result`, offset, limit (1–250), optional text `q`, allowed `sort` and `order`. GO supports `category=BP`, `MF`, or `CC`. Native annotations support the listed feature categories and return whole-library feature/distance summaries. BH-based results accept `fdr` in [0,1]. A motif result can also return its source PWM with `logo=<motif ID>`. Invalid result/module combinations, incompatible options and unsupported scopes fail explicitly. The TSV export streams the full matching row set with the same filters and ordering. The caller should close the returned iterator if the client disconnects.

