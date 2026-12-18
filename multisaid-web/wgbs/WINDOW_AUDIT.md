# WGBS window audit

The [browser inventory](../EPIGENOMICS.md) uses `internal_downstream_20261202_02`. To check every tested window, run the following against the private analysis archive with the 57 chromosome model files present.

```sh
Rscript --vanilla wgbs/verify_dmr.R "$WGBS_ARCHIVE"
```

The script recomputes both genome-wide BH corrections using the full denominators and checks direction, leave-one-animal-out stability, blacklist exclusions and exported coordinates. All 5,607,382 tested windows reconciled, including 192,995 calls. The models themselves were not refitted.

## Public data checks

All 26 corrected BED files and their indexes matched the frozen checksums. The public service matched 555 chromosome summaries and 2,504 sampled CpG records from 64 library intervals. Each library contributed one chr1 interval at 1,000,000–1,010,000 for humans or 3,200,000–3,210,000 for mice. Four additional intervals used every mouse in the respective contrast.

| Mouse interval, GRCm38, 0-based half-open | Common CpGs | Recomputed Δβ |
| --- | ---: | ---: |
| Dorsal Dox vs old, chr3 36534000–36535000 | 4 | +0.296521 |
| Dorsal Dox vs old, chr18 30267000–30268000 | 49 | −0.219536 |
| Tail old vs young, chr1 3001000–3002000 | 4 | −0.110050 |
| Tail old vs young, chr1 5108000–5109000 | 17 | +0.127363 |

Use sites with 5–100 reads in every participating mouse. Divide summed methylated reads by summed depth per mouse, then subtract the two group means. All four effects matched the public primary and strict calls. The dorsal age contrast returned `no_calls`. A call-free interval of the dorsal treatment contrast returned `empty_filter`.

## Scientific status

The corrected endpoint check passed for 51 read ends across 26 libraries. The largest absolute endpoint deviation was 3.705 percentage points. Conversion evidence comprises three external sample controls and study means for 23 mouse libraries. The two harmonized reviews retain `mbias_resolved` and `conversion_verified` as pending. All six scientific uses remain on HOLD for every library.
