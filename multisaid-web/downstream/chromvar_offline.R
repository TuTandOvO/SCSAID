# Offline, single-library MultiSAID chromVAR candidate. Run with native R 4.4.
fail <- function(message) stop(message, call. = FALSE)
require_valid <- function(ok, message) if (!isTRUE(ok)) fail(message)

sha256 <- function(path) digest::digest(file = path, algo = "sha256", serialize = FALSE)

is_text <- function(value) is.character(value) && length(value) == 1L &&
  !is.na(value) && nzchar(trimws(value))

is_integer_value <- function(value, minimum = 1, maximum = .Machine$integer.max) {
  is.numeric(value) && length(value) == 1L && is.finite(value) &&
    value == floor(value) && value >= minimum && value <= maximum
}

frozen_file <- function(root, record) {
  require_valid(is.list(record) && is_text(record$path) && is_text(record$sha256) &&
                  grepl("^[0-9a-f]{64}$", record$sha256), "Invalid frozen file descriptor")
  path <- if (startsWith(record$path, "/")) record$path else file.path(root, record$path)
  require_valid(file_test("-f", path), paste("Missing frozen input", path))
  require_valid(identical(sha256(path), record$sha256), paste("SHA-256 mismatch", path))
  path
}

read_receipt <- function(path, expected, fixture) {
  frozen_file(dirname(path), list(path = basename(path), sha256 = expected))
  receipt <- jsonlite::read_json(path)
  require_valid(identical(receipt$schema, "multisaid-chromvar-input-v1"), "Unknown receipt schema")
  require_valid(identical(receipt$mode, if (fixture) "fixture" else "native"),
                "Fixture receipts require explicit --fixture and cannot enter a native run")
  require_valid(is_text(receipt$assembly) && is_text(receipt$dataset) &&
                  is_text(receipt$count_provenance) && is_text(receipt$qc_provenance) &&
                  is_text(receipt$reference_release) && is_text(receipt$motif_release) &&
                  identical(receipt$count_unit, "fragments"), "Incomplete fragment-count provenance")
  if (!fixture) {
    require_valid(identical(receipt$assembly, "GRCh38") &&
                    grepl("^human:GSE[0-9]+:GSM[0-9]+$", receipt$dataset),
                  "Native pilot requires one GRCh38 human study library")
  }
  parameters <- receipt$parameters
  require_valid(is_integer_value(parameters$min_cell_fragments) &&
                  is_integer_value(parameters$min_peak_fragments) &&
                  is_integer_value(parameters$min_motif_peaks, 2) &&
                  is_integer_value(parameters$seed), "Missing or invalid fixed analysis thresholds")
  keys <- c("h5ad", "peaks", "cells", "fasta", "fasta_index", "pfm")
  if (!is.null(receipt$files$fasta_gzindex)) keys <- c(keys, "fasta_gzindex")
  paths <- lapply(keys, function(key) frozen_file(dirname(path), receipt$files[[key]]))
  names(paths) <- keys
  require_valid(identical(normalizePath(paths$fasta_index), normalizePath(paste0(paths$fasta, ".fai"))),
                "FASTA index must be the adjacent .fai")
  connection <- file(paths$fasta, open = "rb")
  on.exit(close(connection), add = TRUE)
  compressed <- identical(as.integer(readBin(connection, "raw", n = 2L)), c(31L, 139L))
  require_valid(compressed == !is.null(paths$fasta_gzindex),
                "A BGZF FASTA requires a separately frozen adjacent .gzi")
  if (compressed) {
    require_valid(identical(normalizePath(paths$fasta_gzindex), normalizePath(paste0(paths$fasta, ".gzi"))),
                  "FASTA compression index must be the adjacent .gzi")
  }
  list(receipt = receipt, paths = paths, sha256 = expected)
}

read_tsv <- function(path, columns) {
  table <- utils::read.delim(path, colClasses = "character", check.names = FALSE,
                             quote = "", comment.char = "", na.strings = NULL)
  require_valid(identical(names(table), columns) && nrow(table) > 0L, paste("Invalid TSV", path))
  require_valid(all(vapply(table, function(column) all(!is.na(column) & nzchar(column)), logical(1))),
                paste("Missing TSV value", path))
  table
}

read_native_counts <- function(path, peaks, cells) {
  attrs <- rhdf5::h5readAttributes(path, "X")
  require_valid(identical(as.character(attrs[["encoding-type"]]), "csr_matrix") &&
                  identical(as.numeric(attrs$shape), as.numeric(c(nrow(cells), nrow(peaks)))),
                "H5AD /X must be cells-by-peaks CSR with the declared dimensions")
  native_peaks <- as.character(rhdf5::h5read(path, "var/_index"))
  native_cells <- as.character(rhdf5::h5read(path, "obs/_index"))
  require_valid(identical(peaks$peak_id, native_peaks) && identical(cells$cell_id, native_cells),
                "Frozen peak or cell table differs from native H5AD identity or order")
  pointer <- rhdf5::h5read(path, "X/indptr")
  index <- rhdf5::h5read(path, "X/indices")
  values <- as.numeric(rhdf5::h5read(path, "X/data"))
  require_valid(length(index) == length(values) && length(index) <= .Machine$integer.max &&
                  length(pointer) == nrow(cells) + 1L && pointer[1L] == 0 &&
                  tail(pointer, 1L) == length(values) && all(is.finite(pointer)) &&
                  all(pointer == trunc(pointer)) && all(diff(pointer) >= 0) &&
                  all(is.finite(index) & index == trunc(index) & index >= 0 & index < nrow(peaks)) &&
                  all(is.finite(values) & values == trunc(values) & values >= 0 & values <= 2^53),
                "Invalid sparse fragment counts or index")
  # A cells-by-peaks CSR has the same compressed arrays as its peaks-by-cells CSC transpose.
  Matrix::drop0(methods::new("dgCMatrix", Dim = c(nrow(peaks), nrow(cells)),
                             i = as.integer(index), p = as.integer(pointer), x = values,
                             Dimnames = list(peaks$peak_id, cells$cell_id)))
}

grch38_lengths <- stats::setNames(
  c(248956422, 242193529, 198295559, 190214555, 181538259, 170805979, 159345973,
    145138636, 138394717, 133797422, 135086622, 133275309, 114364328, 107043718,
    101991189, 90338345, 83257441, 80373285, 58617616, 64444167, 46709983,
    50818468, 156040895, 57227415), paste0("chr", c(1:22, "X", "Y"))
)

prepare_chromvar <- function(path, expected, fixture = FALSE) {
  verified <- read_receipt(path, expected, fixture)
  receipt <- verified$receipt
  paths <- verified$paths
  params <- receipt$parameters
  peaks <- read_tsv(paths$peaks, c("peak_id", "chrom", "start0", "end0"))
  cells <- read_tsv(paths$cells, c("cell_id", "dataset", "assembly", "qc_pass"))
  require_valid(!anyDuplicated(peaks$peak_id) && !anyDuplicated(cells$cell_id) &&
                  all(cells$dataset == receipt$dataset & cells$assembly == receipt$assembly) &&
                  all(cells$qc_pass %in% c("0", "1")), "Duplicate identifiers or inconsistent cell provenance")
  for (field in c("start0", "end0")) {
    require_valid(all(grepl("^[0-9]+$", peaks[[field]])), "Peaks must use BED0 half-open coordinates")
    peaks[[field]] <- suppressWarnings(as.integer(peaks[[field]]))
  }
  require_valid(!anyNA(peaks$start0) && !anyNA(peaks$end0) &&
                  all(peaks$start0 >= 0L & peaks$end0 > peaks$start0) &&
                  !anyDuplicated(peaks[c("chrom", "start0", "end0")]), "Invalid or duplicate peak coordinates")
  count_matrix <- read_native_counts(paths$h5ad, peaks, cells)

  reference <- if (is.null(paths$fasta_gzindex)) {
    Rsamtools::FaFile(paths$fasta, index = paths$fasta_index)
  } else {
    Rsamtools::FaFile(paths$fasta, index = paths$fasta_index, gzindex = paths$fasta_gzindex)
  }
  reference_ranges <- Rsamtools::scanFaIndex(reference)
  lengths <- stats::setNames(IRanges::width(reference_ranges),
                             as.character(GenomicRanges::seqnames(reference_ranges)))
  require_valid(!anyDuplicated(names(lengths)) && all(peaks$chrom %in% names(lengths)) &&
                  all(peaks$end0 <= lengths[peaks$chrom]), "Peak chromosome or boundary disagrees with indexed FASTA")
  if (!fixture) {
    require_valid(all(names(grch38_lengths) %in% names(lengths)) &&
                    all(lengths[names(grch38_lengths)] == grch38_lengths),
                  "FASTA primary chromosome lengths disagree with GRCh38")
  }
  primary <- if (fixture) names(lengths) else names(grch38_lengths)
  cells$native_peak_fragments <- unname(Matrix::colSums(count_matrix))
  keep_cells <- cells$qc_pass == "1" & cells$native_peak_fragments >= params$min_cell_fragments
  require_valid(sum(keep_cells) >= 2L, "Too few cells meet frozen QC and fragment depth")
  cells <- cells[keep_cells, , drop = FALSE]
  count_matrix <- count_matrix[, keep_cells, drop = FALSE]

  supported <- peaks$chrom %in% primary & Matrix::rowSums(count_matrix) >= params$min_peak_fragments
  peaks <- peaks[supported, , drop = FALSE]
  count_matrix <- count_matrix[supported, , drop = FALSE]
  require_valid(nrow(peaks) >= 2L, "Too few primary-contig peaks meet fragment depth")
  ranges <- GenomicRanges::GRanges(peaks$chrom, IRanges::IRanges(peaks$start0 + 1L, peaks$end0))
  names(ranges) <- peaks$peak_id
  sequences <- Rsamtools::scanFa(reference, param = ranges)
  require_valid(identical(as.integer(IRanges::width(sequences)), as.integer(IRanges::width(ranges))),
                "FASTA sequence width disagrees with the native peak coordinate conversion")
  names(sequences) <- peaks$peak_id
  bases <- Biostrings::letterFrequency(sequences, c("A", "C", "G", "T"))
  unambiguous <- rowSums(bases) == IRanges::width(ranges)
  count_matrix <- count_matrix[unambiguous, , drop = FALSE]
  cells$eligible_peak_fragments <- unname(Matrix::colSums(count_matrix))
  require_valid(nrow(count_matrix) >= 2L && all(cells$eligible_peak_fragments > 0),
                "No adequate unambiguous peak universe or a retained cell has zero eligible fragments")
  ranges <- ranges[unambiguous]
  require_valid(GenomicRanges::isDisjoint(ranges), "Eligible native peaks overlap; require a frozen disjoint fragment-count axis")
  counts <- SummarizedExperiment::SummarizedExperiment(
    assays = list(counts = count_matrix), rowRanges = ranges,
    colData = S4Vectors::DataFrame(cells, row.names = cells$cell_id)
  )

  list(counts = counts, sequences = sequences[unambiguous], bases = bases[unambiguous, , drop = FALSE],
       peaks = peaks[unambiguous, , drop = FALSE], cells = cells, pfm = read_pfm(paths$pfm), reference = reference,
       receipt = receipt, receipt_sha256 = verified$sha256,
       exclusions = list(cell_qc_or_depth = sum(!keep_cells), peak_contig_or_depth = sum(!supported),
                         peak_ambiguous_reference = sum(!unambiguous)))
}

read_pfm <- function(path) {
  lines <- trimws(readLines(path))
  lines <- lines[nzchar(lines)]
  require_valid(length(lines) >= 5L && length(lines) %% 5L == 0L, "Invalid JASPAR PFM block length")
  blocks <- split(lines, rep(seq_len(length(lines) / 5L), each = 5L))
  motifs <- lapply(blocks, function(block) {
    require_valid(grepl("^>[[:alpha:]][[:alnum:]_.-]*\\.[0-9]+([[:space:]]|$)", block[1L]),
                  "PFM requires a versioned motif accession")
    accession <- sub("^>([^[:space:]]+).*", "\\1", block[1L])
    label <- trimws(sub("^>[^[:space:]]+", "", block[1L]))
    bases <- c("A", "C", "G", "T")
    require_valid(identical(substr(block[2:5], 1L, 1L), bases) &&
                    all(grepl("^[ACGT][[:space:]]*\\[.*\\]$", block[2:5])),
                  "Invalid JASPAR PFM nucleotide rows")
    text <- sub("\\]$", "", sub("^[ACGT][[:space:]]*\\[", "", block[2:5]))
    values <- lapply(strsplit(trimws(text), "[[:space:]]+"), function(row) suppressWarnings(as.numeric(row)))
    require_valid(length(unique(lengths(values))) == 1L && lengths(values)[1L] > 0L,
                  "PFM rows must have the same nonzero width")
    profile <- do.call(rbind, values)
    rownames(profile) <- bases
    require_valid(all(is.finite(profile) & profile >= 0) && all(colSums(profile) > 0),
                  "Invalid PFM frequencies")
    list(accession = accession, label = if (nzchar(label)) label else accession, profile = profile)
  })
  names(motifs) <- vapply(motifs, function(motif) motif$accession, character(1))
  require_valid(!anyDuplicated(names(motifs)), "Duplicate motif accession")
  motifs
}

pfm_to_pwm <- function(profile, background) {
  # Equivalent to TFBSTools::toPWM's normalized-prior formula, while preserving
  # fractional JASPAR frequencies that its integer-only PFM path rejects.
  pseudocount <- 0.8
  posterior <- sweep(sweep(profile, 1L, pseudocount * background, "+"),
                     2L, colSums(profile) + pseudocount, "/")
  log2(sweep(posterior, 1L, background, "/"))
}

run_chromvar <- function(prepared) {
  receipt <- prepared$receipt
  params <- receipt$parameters
  counts <- chromVAR::addGCBias(prepared$counts, genome = prepared$reference)
  bias <- SummarizedExperiment::rowData(counts)$bias
  base_totals <- rowSums(prepared$bases)
  expected_gc <- rowSums(prepared$bases[, c("G", "C"), drop = FALSE]) / base_totals
  require_valid(isTRUE(all.equal(as.numeric(bias), as.numeric(expected_gc), tolerance = 1e-12)),
                "chromVAR GC bias differs from independent reference readback")
  require_valid(length(unique(bias)) > 1L && length(unique(Matrix::rowSums(
    SummarizedExperiment::assay(counts, "counts")))) > 1L,
    "Insufficient GC or accessibility diversity for matched backgrounds")

  probabilities <- colSums(prepared$bases) / sum(prepared$bases)
  require_valid(all(probabilities > 0), "Retained peak sequences lack one or more nucleotide bases")
  motifs <- do.call(TFBSTools::PWMatrixList, lapply(prepared$pfm, function(pfm) {
    pwm <- pfm_to_pwm(pfm$profile, probabilities)
    TFBSTools::PWMatrix(ID = pfm$accession, name = pfm$label, bg = probabilities,
                        profileMatrix = pwm, pseudocounts = 0.8)
  }))
  names(motifs) <- names(prepared$pfm)
  annotations <- motifmatchr::matchMotifs(motifs, prepared$sequences,
    ranges = SummarizedExperiment::rowRanges(counts), bg = probabilities, p.cutoff = 5e-5, out = "matches")
  matching <- motifmatchr::motifMatches(annotations)
  require_valid(identical(rownames(matching), rownames(counts)) &&
                  identical(colnames(matching), names(motifs)), "Motif match axis mismatch")
  hit_counts <- Matrix::colSums(matching)
  eligible <- hit_counts >= params$min_motif_peaks
  require_valid(any(eligible), "No motif meets frozen matched-peak support threshold")

  BiocParallel::register(BiocParallel::SerialParam())
  set.seed(params$seed, kind = "Mersenne-Twister", normal.kind = "Inversion", sample.kind = "Rejection")
  backgrounds <- chromVAR::getBackgroundPeaks(counts, niterations = 50L, w = 0.1, bs = 50L)
  require_valid(identical(dim(backgrounds), c(nrow(counts), 50L)) &&
                  all(is.finite(backgrounds) & backgrounds == trunc(backgrounds) &
                      backgrounds >= 1L & backgrounds <= nrow(counts)), "Invalid background peak indices")
  expectation <- chromVAR::computeExpectations(counts)
  require_valid(length(expectation) == nrow(counts) && all(is.finite(expectation) & expectation > 0) &&
                  abs(sum(expectation) - 1) < 1e-12, "Invalid pooled peak expectation")
  dev <- chromVAR::computeDeviations(counts, annotations[, eligible],
                                    background_peaks = backgrounds, expectation = expectation)
  deviations <- chromVAR::deviations(dev)
  z_scores <- chromVAR::deviationScores(dev)
  require_valid(identical(colnames(z_scores), colnames(counts)) &&
                  identical(rownames(z_scores), names(motifs)[eligible]) &&
                  identical(dimnames(deviations), dimnames(z_scores)), "Deviation cell or motif axis mismatch")
  require_valid(!any(is.infinite(z_scores)) && !any(is.infinite(deviations)) && any(is.finite(z_scores)),
                "Invalid or uninformative chromVAR scores")

  packages <- c("chromVAR", "motifmatchr", "TFBSTools", "Biostrings", "Rsamtools", "Matrix", "rhdf5", "BiocParallel")
  list(
    provenance = list(
      schema = "multisaid-chromvar-candidate-v1", release_eligible = FALSE, scientific_status = "HOLD",
      receipt = receipt, receipt_sha256 = prepared$receipt_sha256,
      software = c(R = as.character(getRversion()), stats::setNames(
        vapply(packages, function(package) as.character(utils::packageVersion(package)), character(1)), packages)),
      matching = list(p_cutoff = 5e-5, pwm_pseudocount = 0.8, nucleotide_background = probabilities,
                      universe = "All eligible frozen fragment-count peaks", assembly = receipt$assembly),
      background = list(iterations = 50L, w = 0.1, bs = 50L, seed = params$seed,
                        semantics = "chromVAR GC and pooled peak-fragment accessibility; one library"),
      exclusions = prepared$exclusions
    ),
    peaks = transform(prepared$peaks, gc = bias, expected_fraction = as.numeric(expectation)),
    cells = prepared$cells,
    motifs = data.frame(accession = names(motifs),
                        label = vapply(prepared$pfm, function(motif) motif$label, character(1)),
                        native_peak_hits = as.integer(hit_counts), eligible = eligible),
    motif_matches = matching, background_indices = backgrounds,
    deviations = deviations, z_scores = z_scores
  )
}

main <- function(args) {
  require_valid(getRversion() >= "4.4.0" && getRversion() < "4.5.0", "Require native R 4.4")
  fixture <- length(args) > 0L && identical(tail(args, 1L), "--fixture")
  if (fixture) args <- head(args, -1L)
  require_valid(length(args) == 4L && args[1L] %in% c("check", "run"),
                "Usage: Rscript chromvar_offline.R check|run RECEIPT.json SHA256 NEW_OUTPUT.rds [--fixture]")
  output <- args[4L]
  require_valid(!file.exists(output), "Output already exists")
  prepared <- prepare_chromvar(args[2L], args[3L], fixture)
  result <- if (args[1L] == "run") run_chromvar(prepared) else list(
    receipt_sha256 = prepared$receipt_sha256, mode = prepared$receipt$mode,
    dataset = prepared$receipt$dataset, cells = nrow(prepared$cells), peaks = nrow(prepared$peaks),
    exclusions = prepared$exclusions
  )
  temporary <- tempfile(pattern = ".chromvar-", tmpdir = dirname(output))
  on.exit(unlink(temporary), add = TRUE)
  saveRDS(result, temporary, version = 3)
  require_valid(suppressWarnings(file.link(temporary, output)), "Could not archive output without replacing a file")
  cat(if (args[1L] == "run") "Candidate archived" else "Frozen inputs checked",
      nrow(prepared$peaks), "peaks and", nrow(prepared$cells), "cells\n")
}

if (sys.nframe() == 0L) main(commandArgs(trailingOnly = TRUE))
