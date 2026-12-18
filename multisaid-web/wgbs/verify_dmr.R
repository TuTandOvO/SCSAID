# Recompute all primary and sensitivity calls from archived chromosome models.
# Run with Rscript --vanilla wgbs/verify_dmr.R /path/to/internal_downstream_20261202_02
args <- commandArgs(trailingOnly = TRUE)
stopifnot(length(args) == 1L)
root <- file.path(args[[1]], "analysis")
metrics <- read.delim(file.path(root, "comparisons.tsv"))
metrics <- metrics[metrics$feature == "dmr", ]
stopifnot(nrow(metrics) == 3L, setequal(metrics$contrast, c(
  "dorsal_Old_Young", "dorsal_Dox_Old", "tail_Old_Young"
)))

# Step up the adjusted p-values across all 19 autosomes, independently for
# each comparison and model. The exported hit list cannot provide this denominator.
bh <- function(p) {
  stopifnot(all(is.finite(p) & p >= 0 & p <= 1))
  n <- length(p)
  i <- order(p, decreasing = TRUE)
  q <- numeric(n)
  q[i] <- pmin(1, cummin(p[i] * (n / seq.int(n, 1))))
  q
}
read_chrom <- function(key, chrom) {
  file <- file.path(root, "stats", sprintf("%s.dmr.%s.rds", key, chrom))
  x <- as.data.frame(readRDS(file))
  stopifnot(nrow(x) > 0, all(x$chrom == chrom), all(x$nc >= 3L),
            all(x$start >= 0 & x$start %% 1000 == 0), all(diff(x$start) > 0),
            all(x$case >= 0 & x$case <= 1 & x$ref >= 0 & x$ref <= 1))
  x[, c("chrom", "start", "nc", "case", "ref", "p", "p_beta",
        "blacklist", "loo_min", "loo_max")]
}
verify <- function(m) {
  key <- m$contrast
  x <- do.call(rbind, lapply(1:19, function(chrom) read_chrom(key, chrom)))
  stopifnot(!anyNA(x), nrow(x) == m$tested, sum(!x$blacklist) == m$nonblack_tested)
  delta <- x$case - x$ref
  q <- bh(x$p)
  q_beta <- bh(x$p_beta)
  hit <- q <= .05 & abs(delta) >= .10
  same_sign <- ifelse(delta > 0, x$loo_min > 0, x$loo_max < 0)
  strict <- hit & q_beta <= .05 & same_sign & !x$blacklist
  stopifnot(sum(hit) == m$calls, sum(strict) == m$stable,
            sum(hit & delta > 0) == m$hyper, sum(hit & delta < 0) == m$hypo,
            sum(strict & delta > 0) == m$stable_hyper, sum(strict & delta < 0) == m$stable_hypo)
  rows <- read.delim(gzfile(file.path(root, paste0(key, ".dmr.calls.tsv.gz"))))
  stopifnot(nrow(rows) == sum(hit))
  if (nrow(rows)) {
    rows <- rows[order(rows$chrom, rows$start), ]
    stopifnot(all(rows$call), all(rows$chrom == x$chrom[hit]), all(rows$start == x$start[hit]),
              all(rows$nc == x$nc[hit]), all(rows$stable == strict[hit]),
              all(abs(rows$delta - delta[hit]) < 1e-12),
              all(abs(rows$q - q[hit]) < 1e-12), all(abs(rows$q_beta - q_beta[hit]) < 1e-12))
  }
  print(m[, c("contrast", "tested", "hyper", "hypo", "stable_hyper", "stable_hypo")],
        row.names = FALSE)
}
for (i in seq_len(nrow(metrics))) verify(metrics[i, ])
