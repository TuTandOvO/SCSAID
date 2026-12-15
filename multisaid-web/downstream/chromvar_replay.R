# Reconstruct all eligible motif-by-cell deviations using integer pooled counts.
verify_chromvar_scores <- function(result, counts, source_dir) {
  m <- result$motif_matches
  b <- result$background_indices
  eligible <- result$motifs$eligible
  expected_ids <- as.character(result$motifs$accession[eligible])
  stopifnot(is.logical(eligible), !anyNA(m), is.logical(m@x), !anyDuplicated(result$motifs$accession),
            identical(rownames(m), rownames(counts)), identical(colnames(m), as.character(result$motifs$accession)),
            all(Matrix::colSums(m) == result$motifs$native_peak_hits), !anyNA(eligible),
            all(eligible == (result$motifs$native_peak_hits >= result$provenance$receipt$parameters$min_motif_peaks)),
            identical(dim(b), c(nrow(counts), 50L)), all(is.finite(b) & b >= 1 & b <= nrow(counts) & b == floor(b)))
  methods::validObject(m)
  storage.mode(b) <- "integer"
  # Drop stored FALSE entries before using structural nonzeros as motif incidence.
  occupied <- methods::as(Matrix::drop0(m[, eligible, drop = FALSE]), "ngCMatrix")
  by_peak <- methods::as(Matrix::t(counts), "dgCMatrix")
  methods::validObject(occupied)
  methods::validObject(by_peak)
  Rcpp::sourceCpp(file.path(source_dir, "chromvar_replay.cpp"), env = environment())
  check <- replay_chromvar(by_peak, occupied, b)
  for (key in names(check)) {
    stored <- result[[key]]
    rebuilt <- check[[key]]
    stopifnot(identical(rownames(stored), expected_ids), identical(colnames(stored), colnames(counts)),
              identical(dim(stored), dim(rebuilt)), all(is.na(stored) == is.na(rebuilt)),
              !any(is.infinite(stored)), !any(is.infinite(rebuilt)), any(is.finite(stored)))
    error <- max(abs(stored - rebuilt), na.rm = TRUE)
    if (error > 1e-8) stop("Failed full score replay for ", key, " with max error ", error)
    cat(key, sum(is.finite(stored)), "finite,", sum(is.na(stored)), "missing, maximum absolute error",
        format(error, digits = 8), "\n")
  }
  invisible(TRUE)
}

verify_chromvar_candidate <- function(result, prepared, source_dir) {
  p <- result$provenance
  stopifnot(identical(p$schema, "multisaid-chromvar-candidate-v1"), identical(p$receipt, prepared$receipt),
            identical(p$receipt_sha256, prepared$receipt_sha256), identical(p$scientific_status, "HOLD"),
            identical(p$release_eligible, FALSE), identical(p$exclusions, prepared$exclusions),
            identical(result$cells, prepared$cells), identical(result$peaks$peak_id, prepared$peaks$peak_id),
            identical(result$peaks$chrom, prepared$peaks$chrom),
            identical(result$peaks$start0, prepared$peaks$start0),
            identical(result$peaks$end0, prepared$peaks$end0),
            identical(as.character(result$motifs$accession), names(prepared$pfm)),
            identical(as.character(result$motifs$label),
                      unname(vapply(prepared$pfm, function(r) r$label, character(1)))))
  counts <- SummarizedExperiment::assay(prepared$counts)
  gc <- rowSums(prepared$bases[, c("C", "G")]) / rowSums(prepared$bases)
  prob <- Matrix::rowSums(counts) / sum(counts)
  background <- colSums(prepared$bases) / sum(prepared$bases)
  stopifnot(length(result$peaks$gc) == nrow(counts), length(result$peaks$expected_fraction) == nrow(counts),
            max(abs(result$peaks$gc - gc)) < 1e-12,
            max(abs(result$peaks$expected_fraction - prob)) < 1e-13,
            identical(p$matching$nucleotide_background, background),
            p$matching$p_cutoff == 5e-5, p$matching$pwm_pseudocount == 0.8,
            p$background$seed == prepared$receipt$parameters$seed,
            p$background$iterations == 50L, p$background$w == 0.1, p$background$bs == 50L)

  # Reproduce random draws from independently calculated GC and the frozen seed.
  pool <- prepared$counts
  SummarizedExperiment::rowData(pool)$bias <- unname(gc)
  BiocParallel::register(BiocParallel::SerialParam())
  set.seed(p$background$seed, kind = "Mersenne-Twister", normal.kind = "Inversion", sample.kind = "Rejection")
  draws <- chromVAR::getBackgroundPeaks(pool, niterations = 50L, w = 0.1, bs = 50L)
  stopifnot(identical(draws, result$background_indices))

  # Repeat motif matching in smaller batches with reversed motif order to check
  # the full incidence matrix and identifier mapping used for scoring.
  groups <- split(rev(seq_along(prepared$pfm)), (seq_along(prepared$pfm) - 1L) %/% 128L)
  for (indices in groups) {
    selected <- prepared$pfm[indices]
    pwms <- do.call(TFBSTools::PWMatrixList, lapply(selected, function(row) {
      mat <- row$profile
      normalized <- (mat + 0.8 * background) /
        matrix(colSums(mat) + 0.8, nrow = 4L, ncol = ncol(mat), byrow = TRUE)
      TFBSTools::PWMatrix(ID = row$accession, name = row$label, bg = background,
                          profileMatrix = log2(normalized / background), pseudocounts = 0.8)
    }))
    names(pwms) <- names(selected)
    scan <- motifmatchr::matchMotifs(pwms, prepared$sequences, bg = background, p.cutoff = 5e-5,
                                      ranges = SummarizedExperiment::rowRanges(pool), out = "matches")
    repeated <- motifmatchr::motifMatches(scan)
    stored <- result$motif_matches[, indices, drop = FALSE]
    stopifnot(identical(dimnames(repeated), dimnames(stored)), Matrix::nnzero(repeated != stored) == 0L)
  }
  cat("Reproduced", length(draws), "background indices and", length(result$motif_matches),
      "peak-by-motif entries.\n")
  verify_chromvar_scores(result, counts, source_dir)
}

if (sys.nframe() == 0L) {
  args <- commandArgs(trailingOnly = TRUE)
  if (length(args) != 4L) stop("Expected RECEIPT RECEIPT_SHA256 CANDIDATE CANDIDATE_SHA256")
  file_arg <- grep("^--file=", commandArgs(FALSE), value = TRUE)
  directory <- dirname(normalizePath(sub("^--file=", "", file_arg)))
  source(file.path(directory, "chromvar_offline.R"))
  stopifnot(identical(sha256(args[3]), args[4]))
  candidate <- readRDS(args[3])
  prepared <- prepare_chromvar(args[1], args[2], FALSE)
  verify_chromvar_candidate(candidate, prepared, directory)
}
