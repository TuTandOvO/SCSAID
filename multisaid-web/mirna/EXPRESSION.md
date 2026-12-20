# Mature miRNA expression

Sample expression and Expression Explorer can describe the same library using different counting methods. Match the release, layer and units before comparing values.

- **Sample expression** uses the archived `mirna_processed_v1` profile. The CSV includes the study, species, reference, mature-assigned reads, archived public review and release after the original eight fields. CPM is the cluster count × 1,000,000 divided by the sample’s mature-assigned reads. Filtering leaves this denominator unchanged. The CSV retains the archived CPM and the plotted log₂(CPM + 1).
- **Compare samples** checks each indexed count and CPM against its sample total, allowing the archive’s six-decimal rounding. An absent detection can be shown as zero only for compatible positive-depth samples on the same complete reference, after confirming the cluster key. Paired TSVs include both denominators and reviews.
- **Expression Explorer** adds study, species, layer, layer ID, scale, measurement unit and catalog release to rank, matrix and profile CSVs. Rank rows identify the selected sample. Profile rows identify the selected feature. Filenames include the study, layer ID and scale. Read the unit for each layer. Source values can be fractional, and normalized layers can have different denominators or transformations.

The study tables and charts preserve integer counts exactly. Study CSVs retain the underlying numeric precision for all scales. A missing measurement is blank in the CSV. An explicit zero stays zero.

## Regression examples

In GSE51359, GSM1243287 has 1,259,453 reads for `h_mirbase_01909` out of 7,704,992 mature reads. In GSE36236, GSM893577 has 8 reads for `h_mirbase_01919` out of 27 in the archived sample and 1 out of 1,966 in the exact-canonical layer. The two measurements remain separate. Existing review decisions are unchanged.

Run `node tools/check_mirna_precision.cjs` with Playwright Core and headless Chromium. Set `MIRNA_STAGE` to a public release root for a staged page. The test reads public results at desktop and mobile widths.
