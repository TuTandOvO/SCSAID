# Synthetic verification. Never builds or validates a biological candidate.
arguments <- commandArgs(trailingOnly = FALSE)
script <- sub("^--file=", "", arguments[grepl("^--file=", arguments)])
source(file.path(dirname(normalizePath(script)), "chromvar_offline.R"))

source(file.path(dirname(normalizePath(script)), "chromvar_replay.R"))

fixture_test <- function() {
  directory <- tempfile("chromvar-fixture-")
  dir.create(directory)
  on.exit(unlink(directory, recursive = TRUE), add = TRUE)
  file <- function(name) file.path(directory, name)
  set.seed(3701)
  peak_count <- 420L
  cell_count <- 15L
  bases <- c("A", "C", "G", "T")
  consensuses <- c("ACGGAATCCA", "TCTACCGAGA")
  tagged <- list(seq(1L, 160L, by = 3L), seq(22L, 276L, by = 4L))
  sequences <- vapply(seq_len(peak_count), function(i) {
    gc <- 0.2 + 0.6 * (i %% 17L) / 16
    letters <- sample(bases, 171L, TRUE, c(1 - gc, gc, gc, 1 - gc) / 2)
    for (index in seq_along(consensuses)) {
      if (i %in% tagged[[index]]) letters[19L * index + 1:10] <- strsplit(consensuses[index], "")[[1L]]
    }
    if (i == 6L) letters[33L] <- "N"
    paste0(letters, collapse = "")
  }, character(1))
  writeLines(c(">chrSynthetic", paste0(sequences, collapse = "")), file("assembly.fa"))
  invisible(Rsamtools::indexFa(file("assembly.fa")))

  peaks <- data.frame(peak_id = paste0("p", seq_len(peak_count)), chrom = "chrSynthetic",
                      start0 = (seq_len(peak_count) - 1L) * 171L, end0 = seq_len(peak_count) * 171L)
  cells <- data.frame(cell_id = paste0("nucleus", seq_len(cell_count)),
                      dataset = "synthetic-chromvar", assembly = "fixture",
                      qc_pass = c(rep(1L, cell_count - 1L), 0L))
  dense <- sapply(seq_len(cell_count), function(cell) {
    rate <- seq(0.6, 18, length.out = peak_count)
    rate[tagged[[1L]]] <- rate[tagged[[1L]]] + cell
    rate[tagged[[2L]]] <- rate[tagged[[2L]]] + 2 * (cell_count - cell)
    stats::rpois(peak_count, rate)
  })
  dense[2L, ] <- 0L
  sparse <- methods::as(Matrix::Matrix(dense, sparse = TRUE), "dgCMatrix")
  h5ad <- file("matrix.h5ad")
  rhdf5::h5createFile(h5ad)
  for (group in c("X", "obs", "var")) rhdf5::h5createGroup(h5ad, group)
  rhdf5::h5write(peaks$peak_id, h5ad, "var/_index")
  rhdf5::h5write(cells$cell_id, h5ad, "obs/_index")
  rhdf5::h5write(sparse@p, h5ad, "X/indptr")
  rhdf5::h5write(sparse@i, h5ad, "X/indices")
  rhdf5::h5write(sparse@x, h5ad, "X/data")
  handle <- rhdf5::H5Fopen(h5ad)
  group <- rhdf5::H5Gopen(handle, "X")
  rhdf5::h5writeAttribute("csr_matrix", group, "encoding-type")
  rhdf5::h5writeAttribute(c(cell_count, peak_count), group, "shape")
  rhdf5::H5Gclose(group)
  rhdf5::H5Fclose(handle)

  write_tsv <- function(table, path) {
    utils::write.table(table, path, sep = "\t", quote = FALSE, row.names = FALSE)
  }
  write_tsv(peaks, file("peaks.tsv"))
  write_tsv(cells, file("cells.tsv"))
  pfm_text <- unlist(lapply(seq_along(consensuses), function(index) {
    letters <- strsplit(consensuses[index], "")[[1L]]
    c(paste0(">SYN", index, ".1 SyntheticTF", index), vapply(bases, function(base) {
      paste(base, "[", paste(ifelse(letters == base, 80.5, 1L), collapse = " "), "]")
    }, character(1)))
  }))
  writeLines(pfm_text, file("motifs.jaspar"))
  inputs <- c(h5ad = "matrix.h5ad", peaks = "peaks.tsv", cells = "cells.tsv",
              fasta = "assembly.fa", fasta_index = "assembly.fa.fai", pfm = "motifs.jaspar")
  receipt <- list(schema = "multisaid-chromvar-input-v1", mode = "fixture",
                  dataset = "synthetic-chromvar", assembly = "fixture", count_unit = "fragments",
                  count_provenance = "Deterministic synthetic fragment counts", qc_provenance = "Fixture QC flag",
                  reference_release = "Synthetic sequence v1", motif_release = "Synthetic PFMs v1",
                  parameters = list(min_cell_fragments = 1L, min_peak_fragments = 1L, min_motif_peaks = 10L, seed = 327L),
                  files = lapply(inputs, function(path) list(path = unname(path), sha256 = sha256(file(path)))))
  receipt_path <- file("receipt.json")
  write_receipt <- function(receipt) jsonlite::write_json(receipt, receipt_path, pretty = TRUE, auto_unbox = TRUE)
  write_receipt(receipt)
  expect_error <- function(expr, message) {
    observed <- tryCatch({ force(expr); "" }, error = function(err) conditionMessage(err))
    stopifnot(grepl(message, observed, fixed = TRUE))
  }

  expect_error(prepare_chromvar(receipt_path, strrep("0", 64L), TRUE), "SHA-256 mismatch")
  expect_error(prepare_chromvar(receipt_path, sha256(receipt_path)), "Fixture receipts require")
  reordered <- receipt
  write_tsv(cells[rev(seq_len(nrow(cells))), ], file("reordered.tsv"))
  reordered$files$cells <- list(path = "reordered.tsv", sha256 = sha256(file("reordered.tsv")))
  write_receipt(reordered)
  expect_error(prepare_chromvar(receipt_path, sha256(receipt_path), TRUE), "identity or order")
  altered_peaks <- peaks
  altered_peaks$end0[nrow(peaks)] <- tail(peaks$end0, 1L) + 1L
  altered <- receipt
  write_tsv(altered_peaks, file("out-of-bounds.tsv"))
  altered$files$peaks <- list(path = "out-of-bounds.tsv", sha256 = sha256(file("out-of-bounds.tsv")))
  write_receipt(altered)
  expect_error(prepare_chromvar(receipt_path, sha256(receipt_path), TRUE), "boundary disagrees")
  altered <- receipt
  altered$count_unit <- "insertions"
  write_receipt(altered)
  expect_error(prepare_chromvar(receipt_path, sha256(receipt_path), TRUE), "fragment-count provenance")
  write_receipt(receipt)

  pin <- sha256(receipt_path)
  prepared <- prepare_chromvar(receipt_path, pin, TRUE)
  included <- as.integer(sub("p", "", prepared$peaks$peak_id, fixed = TRUE))
  stopifnot(!2L %in% included, !6L %in% included,
            !tail(cells$cell_id, 1L) %in% prepared$cells$cell_id,
            identical(unname(as.character(prepared$sequences)), sequences[included]),
            all(unname(as.matrix(SummarizedExperiment::assay(prepared$counts))) == dense[included, -cell_count]))
  stopifnot(max(prepared$pfm[[1L]]$profile) == 80.5)
  integer_profile <- floor(prepared$pfm[[1L]]$profile)
  storage.mode(integer_profile) <- "integer"
  test_background <- c(A = 0.2, C = 0.3, G = 0.3, T = 0.2)
  stopifnot(isTRUE(all.equal(pfm_to_pwm(integer_profile, test_background),
                            TFBSTools::toPWM(integer_profile, bg = test_background), tolerance = 1e-13)))
  result <- run_chromvar(prepared)
  inputs <- SummarizedExperiment::assay(prepared$counts)
  verify_chromvar_candidate(result, prepared, dirname(normalizePath(script)))
  corrupted <- result
  corrupted$z_scores[2L, 4L] <- corrupted$z_scores[2L, 4L] + 0.01
  expect_error(verify_chromvar_scores(corrupted, inputs, dirname(normalizePath(script))), "Failed full score replay")
  # Check low expectation separately. One retained count cannot support a
  # deviation for either motif in this cell. Its missing value must survive.
  shallow <- inputs
  shallow[, 1L] <- 0
  shallow[1L, 1L] <- 1
  shallow <- Matrix::drop0(shallow)
  reduced <- prepared
  SummarizedExperiment::assay(reduced$counts) <- shallow
  reduced$cells$native_peak_fragments[1L] <- reduced$cells$eligible_peak_fragments[1L] <- 1
  limited <- run_chromvar(reduced)
  stopifnot(all(is.na(limited$deviations[, 1L])), all(is.na(limited$z_scores[, 1L])))
  verify_chromvar_candidate(limited, reduced, dirname(normalizePath(script)))
  repeated <- run_chromvar(prepared)
  stopifnot(identical(result$background_indices, repeated$background_indices),
            identical(result$z_scores, repeated$z_scores),
            identical(as.character(result$motifs$accession), paste0("SYN", 1:2, ".1")),
            all(result$motifs$eligible), all(is.finite(result$z_scores)),
            identical(result$provenance$receipt_sha256, pin),
            identical(result$provenance$release_eligible, FALSE))
  for (index in seq_along(consensuses)) {
    injected <- which(included %in% tagged[[index]])
    stopifnot(all(result$motif_matches[injected, index]))
  }

  # Recompute expectations and one full deviation row with base-R arithmetic.
  counts <- dense[included, -cell_count]
  expectation <- rowSums(counts) / sum(counts)
  stopifnot(isTRUE(all.equal(expectation, result$peaks$expected_fraction, tolerance = 1e-13)))
  GC <- vapply(sequences[included], function(sequence) {
    nchar(gsub("[AT]", "", sequence)) / nchar(sequence)
  }, numeric(1))
  stopifnot(isTRUE(all.equal(unname(GC), result$peaks$gc, tolerance = 1e-13)))
  foreground <- which(result$motif_matches[, 1L])
  raw_deviation <- function(rows) {
    expected <- sum(expectation[rows]) * colSums(counts)
    (colSums(counts[rows, , drop = FALSE]) - expected) / expected
  }
  backgrounds <- vapply(seq_len(ncol(result$background_indices)), function(index) {
    raw_deviation(result$background_indices[foreground, index])
  }, numeric(ncol(counts)))
  corrected <- raw_deviation(foreground) - rowMeans(backgrounds)
  z <- corrected / apply(backgrounds, 1L, stats::sd)
  stopifnot(isTRUE(all.equal(corrected, unname(result$deviations[1L, ]), tolerance = 1e-10)),
            isTRUE(all.equal(z, unname(result$z_scores[1L, ]), tolerance = 1e-10)))

  compressed <- receipt
  invisible(Rsamtools::bgzip(file("assembly.fa"), dest = file("assembly.fa.bgz"), overwrite = FALSE))
  invisible(Rsamtools::indexFa(file("assembly.fa.bgz")))
  for (key in c("fasta", "fasta_index", "fasta_gzindex")) {
    name <- switch(key, fasta = "assembly.fa.bgz", fasta_index = "assembly.fa.bgz.fai",
                   fasta_gzindex = "assembly.fa.bgz.gzi")
    compressed$files[[key]] <- list(path = name, sha256 = sha256(file(name)))
  }
  write_receipt(compressed)
  compressed_input <- prepare_chromvar(receipt_path, sha256(receipt_path), TRUE)
  stopifnot(identical(compressed_input$sequences, prepared$sequences))
  stopifnot(identical(run_chromvar(compressed_input)$z_scores, result$z_scores))
  compressed$files$fasta_gzindex <- NULL
  write_receipt(compressed)
  expect_error(prepare_chromvar(receipt_path, sha256(receipt_path), TRUE), "separately frozen adjacent .gzi")
  write_receipt(receipt)

  main(c("check", receipt_path, pin, file("input-check.rds"), "--fixture"))
  main(c("run", receipt_path, pin, file("candidate.rds"), "--fixture"))
  stopifnot(identical(readRDS(file("candidate.rds"))$z_scores, result$z_scores))
  expect_error(main(c("run", receipt_path, pin, file("candidate.rds"), "--fixture")), "Output already exists")
  cat("Verified frozen input gates, BED coordinates, CSR orientation, motif matches, deterministic backgrounds,",
      "independent deviation and Z-score arithmetic, fixture isolation and no overwrite.\n")
}

fixture_test()
