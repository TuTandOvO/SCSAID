# ATAC and Histone analysis availability

The tab-delimited matrix has one row per ATAC archive object or Histone sequencing library. ATAC objects can be merged submissions. Histone experiments can contain several sequencing libraries. A study accession alone does not establish participation in a contrast.

## Reproduce

Run with Python 3.9+ against a local copy or the mounted archive. Use the verified differential preparation for the seven reused donor designs and data indexes for the relevant branch.

```sh
python3 build_availability.py --archive "$ARCHIVE" --cache "$CACHE" \
  --donor-dir "$PROJECT/cjh/ATAC/20261203_110156_CST_ATAC_GSE312129_DA_lypdmv" \
  --chip-evidence "$WEB/assets/chip-evidence" --output "$RUN/availability.tsv"
```

The generator verifies its input inventories against the release SHA256SUMS and the original donor table against its independent manifest. It resolves each differential model through its saved design and explicitly joins the GSE312129 donor nicknames to their paired GEX and ATAC accessions. The core archive uses the GEX accession for those ATAC objects. The companion column identifies the matching ATAC deposition. Native Histone experiment membership and original per-experiment peak counts must agree with the frozen 349-library quality roster.

## Units and interpretation

- **ATAC scope**. The main V8 roster has 66 objects across 14 studies (394,945 nuclei). Seven additional candidates in two other studies (41,055 nuclei) retain their own scope. The final coordinate views cover all 436,000 nuclei across these two scopes. The coordinate space is recorded separately because each study or library can have its own embedding. Candidate labels, author labels, and unresolved nuclei retain separate columns. The archive's cluster-marker status describes within-object clusters. It is insufficient evidence for a cell-type differential test. Promoter/gene activity columns count genes with recorded overlapping peaks.
- **Histone scope**. There are 349 libraries across 45 studies and 324 experiments. The original experiment peak count, checksum and annotation repeat for each contributing library. For five reprocessed GSE226425 libraries these fields describe the original annotation, while the selected TSS and overlap versions use the corrected track and reviewed peak set. The native motif table flag excludes the historical motif result for those five experiments. The 36 original low-FRiP libraries retain their readback flags in the quality review.
- **Model support**. The 22 ATAC models include 42 distinct objects across five studies. The 59 Histone models include 237 distinct libraries across 24 studies. `study_models` counts models across that study. `member_models` and the associated IDs count only models whose archived design included this object. Sensitivity and diagnostic fits keep their status; model availability does not establish a disease effect. `design_assessment` records the archived experimental-design limitation.
- **Enrichment**. Native motif flags apply to native peak subsets or original experiments. The available native Histone motif results cover 124 experiments; repeated library rows represent 131 sequencing libraries. GO, KEGG, Reactome and differential-motif counts refer only to available tables belonging to member contrasts. One contrast can have multiple directions and gene-assignment methods. Shared tables must be deduplicated by contrast, method and direction for summary counts.
- **Advanced analyses**. Native annotations and descriptive motif rankings do not establish TF activity, footprints or regulatory links. Cross-mark overlap requires compatible coordinates and assembly; state inference requires matched multiple marks. An absent validated index is reported as `index_not_staged` and should be regenerated after an add-on is installed. If the regional profile index is available, per-library TES, gene-body and genomic-window coverage refer to the bounded 11-gene panel documented in `histone_regions.md`. Technical outputs retain the scientific-release HOLD.
- **Blanks and zeroes**. A blank is inapplicable or absent in the named source column. Numeric zero is an observed count. `extra_candidate` TSS rows remain separate from the primary preview. TSV keys are stable dataset accessions or sealed object identifiers.

Within this release, 39 ATAC objects participate in a model with at least one readable GO table, 39 in one with KEGG and 39 in one with Reactome. Histone has 175, 169 and 169 such sequencing libraries, respectively. These three denominators apply to member libraries rather than independent studies.
