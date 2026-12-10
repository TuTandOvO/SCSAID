# Offline donor-stratified Cicero runner. All artifacts are internal candidates.
script_path <- if (sys.nframe() == 0L) {
  sub("^--file=", "", grep("^--file=", commandArgs(FALSE), value = TRUE))
} else {
  sys.frame(1)$ofile
}
source(file.path(dirname(normalizePath(script_path)), "chromvar_offline.R"), local = TRUE)

cicero_source <- "495ef0da13cc9ffe55516bfd34f48b671ad55aba"

read_cicero_receipt <- function(path, pin, fixture) {
  root <- dirname(path)
  frozen_file(root, list(path = basename(path), sha256 = pin))
  receipt <- jsonlite::read_json(path)
  require_valid(identical(receipt$schema, "multisaid-cicero-input-v1") &&
                  identical(receipt$mode, if (fixture) "fixture" else "native"),
                "Incorrect receipt schema or missing explicit --fixture")
  require_valid(all(vapply(receipt[c("study", "assembly", "count_unit", "count_provenance",
                  "coordinate_provenance", "qc_provenance", "genome_release", "partition_provenance")],
                  is_text, logical(1))) && receipt$count_unit %in% c("fragments", "insertions"),
                "Missing study, coordinate, count, partition or QC provenance")
  if (!fixture) require_valid(identical(receipt$assembly, "GRCh38") &&
                               grepl("^GSE[0-9]+$", receipt$study), "Native pilot requires a GRCh38 study")

  p <- receipt$parameters
  require_valid(all(vapply(p[c("k", "min_cells", "min_cell_peaks", "min_peak_cells",
                               "min_aggregates", "window_bp", "distance_constraint_bp",
                               "sample_num", "min_fit_windows", "max_sample_windows",
                               "max_peaks_per_window", "seed")], is_integer_value, logical(1))) &&
                  p$k >= 2 && p$min_cells > p$k && p$min_aggregates >= 3 &&
                  p$min_peak_cells <= p$min_cells && p$window_bp %% 2 == 0 &&
                  p$distance_constraint_bp <= 0.75 * p$window_bp &&
                  p$min_fit_windows <= p$sample_num && p$sample_num <= p$max_sample_windows &&
                  p$max_peaks_per_window >= 2 && p$seed + length(receipt$donors) < .Machine$integer.max,
                "Invalid predeclared donor, distance or calibration parameters")
  thresholds <- p[c("discovery_abs_min", "validation_abs_min")]
  require_valid(all(vapply(thresholds, function(x) is.numeric(x) && length(x) == 1L &&
                              is.finite(x) && x > 0 && x <= 1, logical(1))),
                "Predeclare positive score thresholds at most one")

  peaks_path <- frozen_file(root, receipt$files$peaks)
  genome_path <- frozen_file(root, receipt$files$genome)
  peaks <- read_tsv(peaks_path, c("peak_id", "chrom", "start0", "end0"))
  genome <- read_tsv(genome_path, c("chrom", "length"))
  limit <- function(values) {
    require_valid(all(grepl("^[0-9]+$", values)), "Peak and genome boundaries must be integers")
    result <- suppressWarnings(as.integer(values))
    require_valid(!anyNA(result), "Peak or genome boundary exceeds the supported integer range")
    result
  }
  genome$length <- limit(genome$length)
  peaks$start0 <- limit(peaks$start0)
  peaks$end0 <- limit(peaks$end0)
  lengths <- stats::setNames(genome$length, genome$chrom)
  require_valid(!anyDuplicated(genome$chrom) && all(genome$length > 0) &&
                  all(peaks$chrom %in% genome$chrom) && all(peaks$end0 <= lengths[peaks$chrom]) &&
                  all(peaks$end0 > peaks$start0) && !anyDuplicated(peaks$peak_id) && !any(grepl("[[:space:]]", peaks$peak_id)) &&
                  !anyDuplicated(peaks[c("chrom", "start0", "end0")]),
                "Duplicate peak or invalid assembly coordinates")
  if (!fixture) {
    require_valid(setequal(genome$chrom, names(grch38_lengths)) &&
                    all(lengths[names(grch38_lengths)] == grch38_lengths), "Genome does not match GRCh38")
  }
  ranges <- GenomicRanges::GRanges(peaks$chrom, IRanges::IRanges(peaks$start0 + 1L, peaks$end0))
  require_valid(GenomicRanges::isDisjoint(ranges), "A common disjoint peak axis is required")
  peaks$cicero_id <- paste(peaks$chrom, peaks$start0 + 1L, peaks$end0, sep = "_")

  donors <- receipt$donors
  require_valid(is.list(donors) && length(donors) >= 2L && all(vapply(donors, function(donor) {
    is_text(donor$donor_id) && is_text(donor$library_id) && is_text(donor$partition) &&
      donor$partition %in% c("discovery", "validation")
  }, logical(1))), "Invalid donor partition")
  donor_ids <- vapply(donors, function(donor) donor$donor_id, character(1))
  libraries <- vapply(donors, function(donor) donor$library_id, character(1))
  groups <- vapply(donors, function(donor) donor$partition, character(1))
  require_valid(!anyDuplicated(donor_ids) && !anyDuplicated(libraries) &&
                  setequal(groups, c("discovery", "validation")),
                "Discovery and validation must use distinct biological donors and libraries")
  if (!fixture) require_valid(all(grepl("^GSM[0-9]+$", libraries)), "Native libraries require GEO accessions")
  matrix_pins <- vapply(donors, function(donor) donor$files$h5ad$sha256, character(1))
  require_valid(!anyDuplicated(matrix_pins), "Duplicate donor count input across discovery/validation")
  list(root = root, receipt = receipt, pin = pin, peaks = peaks, genome = genome)
}

prepare_cicero_donor <- function(frozen, donor) {
  files <- donor$files
  receipt <- frozen$receipt
  paths <- lapply(c("cells", "coordinates", "h5ad"), function(key) frozen_file(frozen$root, files[[key]]))
  cells <- read_tsv(paths[[1L]], c("cell_id", "donor_id", "library_id", "assembly", "qc_pass"))
  require_valid(!anyDuplicated(cells$cell_id) &&
                  all(cells$donor_id == donor$donor_id & cells$library_id == donor$library_id &
                      cells$assembly == receipt$assembly & cells$qc_pass %in% c("0", "1")),
                "Donor, library, assembly or native QC metadata does not agree")
  lines <- utils::read.delim(paths[[2L]], colClasses = "character", check.names = FALSE, quote = "")
  components <- names(lines)[-1L]
  require_valid(length(components) >= 2L &&
                  identical(names(lines), c("cell_id", paste0("component_", seq_along(components)))) &&
                  identical(lines$cell_id, cells$cell_id), "Embedding cell IDs/order differ from native counts")
  coordinates <- sapply(lines[components], function(values) suppressWarnings(as.numeric(values)))
  rownames(coordinates) <- lines$cell_id
  require_valid(all(is.finite(coordinates)), "Non-finite embedding coordinates")

  counts <- read_native_counts(paths[[3L]], frozen$peaks, cells)
  counts@x[] <- 1
  params <- receipt$parameters
  keep_cells <- cells$qc_pass == "1" & Matrix::colSums(counts) >= params$min_cell_peaks
  require_valid(sum(keep_cells) >= params$min_cells, "Too few native cells pass donor QC and peak coverage")
  counts <- counts[, keep_cells, drop = FALSE]
  coordinates <- coordinates[keep_cells, , drop = FALSE]
  require_valid(nrow(unique(coordinates)) > params$k &&
                  all(apply(coordinates, 2L, stats::sd) > 0), "Degenerate within-donor coordinates")
  keep_peaks <- Matrix::rowSums(counts) >= params$min_peak_cells
  counts <- counts[keep_peaks, , drop = FALSE]
  require_valid(nrow(counts) >= 2L && all(Matrix::colSums(counts) > 0),
                "Too few shared peaks or a retained cell lost all eligible peaks")
  peaks <- frozen$peaks[keep_peaks, , drop = FALSE]
  rownames(counts) <- peaks$cicero_id
  list(counts = counts, coordinates = coordinates, peaks = peaks,
       exclusions = list(cells = sum(!keep_cells), peaks = sum(!keep_peaks)))
}

canonical_connections <- function(connections, peaks, max_distance) {
  first <- match(connections$Peak1, peaks$cicero_id)
  second <- match(connections$Peak2, peaks$cicero_id)
  score <- connections$coaccess
  require_valid(length(score) > 0L && !anyNA(first) && !anyNA(second) && all(first != second) &&
                  all(peaks$chrom[first] == peaks$chrom[second]) &&
                  !any(is.nan(score)) && all(is.na(score) | (is.finite(score) & abs(score) <= 1 + 1e-10)),
                "Cicero returned invalid identifiers, chromosomes or scores")
  midpoint <- (peaks$start0 + as.numeric(peaks$end0) + 1) / 2
  require_valid(all(abs(midpoint[first] - midpoint[second]) <= max_distance),
                "Cicero returned scores beyond the predeclared window")
  key <- paste(first, second)
  reverse <- match(paste(second, first), key)
  require_valid(!anyDuplicated(key) && !anyNA(reverse) &&
                  isTRUE(all.equal(score, score[reverse], tolerance = 1e-12)),
                "Cicero reciprocals are missing or have inconsistent scores")
  take <- first < second
  result <- data.frame(peak1 = peaks$peak_id[first[take]], peak2 = peaks$peak_id[second[take]],
                       coaccess = score[take])
  result[order(result$peak1, result$peak2), , drop = FALSE]
}

fit_cicero_donor <- function(prepared, frozen, donor, seed) {
  params <- frozen$receipt$parameters
  peaks <- prepared$peaks
  peak_data <- data.frame(chr = peaks$chrom, bp1 = peaks$start0 + 1L, bp2 = peaks$end0,
                          gene_short_name = peaks$peak_id, row.names = peaks$cicero_id)
  cell_data <- data.frame(donor_id = rep(donor$donor_id, ncol(prepared$counts)),
                          row.names = colnames(prepared$counts))
  native_cds <- monocle3::new_cell_data_set(prepared$counts, cell_metadata = cell_data, gene_metadata = peak_data)
  set.seed(seed, kind = "Mersenne-Twister", normal.kind = "Inversion", sample.kind = "Rejection")
  aggregated <- cicero::make_cicero_cds(native_cds, reduced_coordinates = prepared$coordinates,
                                       k = params$k, size_factor_normalize = TRUE, silent = TRUE)
  aggregate_counts <- SummarizedExperiment::assay(aggregated, "counts")
  keep <- Matrix::rowSums(aggregate_counts) > 0
  require_valid(ncol(aggregated) >= params$min_aggregates && sum(keep) > 1L,
                "Too few supported within-donor aggregates or aggregated peaks")
  aggregated <- aggregated[keep, ]
  genome <- frozen$genome
  penalties <- cicero::estimate_distance_parameter(
    aggregated, genomic_coords = genome, window = params$window_bp, s = 0.75,
    sample_num = params$sample_num, distance_constraint = params$distance_constraint_bp,
    max_elements = params$max_peaks_per_window, max_sample_windows = params$max_sample_windows
  )
  require_valid(length(penalties) >= params$min_fit_windows && all(is.finite(penalties) & penalties >= 0),
                "Insufficient successful distance calibration windows")
  fitted <- cicero::generate_cicero_models(
    aggregated, genomic_coords = genome, window = params$window_bp, s = 0.75,
    distance_parameter = mean(penalties), max_elements = params$max_peaks_per_window
  )
  model_ok <- vapply(fitted, function(model) is.list(model) && identical(as.integer(model$errflag), 0L), logical(1))
  require_valid(any(model_ok), "Cicero graphical LASSO did not produce a converged eligible window")
  edges <- cicero::assemble_connections(fitted[model_ok], silent = TRUE)
  edges <- canonical_connections(edges, frozen$peaks, params$window_bp)
  require_valid(any(is.finite(edges$coaccess)), "No finite Cicero donor scores")
  reasons <- vapply(fitted[!model_ok], function(model) {
    if (is.character(model)) model else "Model did not converge"
  }, character(1))
  list(donor_id = donor$donor_id, library_id = donor$library_id, partition = donor$partition,
       seed = seed, cells = ncol(native_cds), peaks = nrow(aggregated), aggregates = ncol(aggregated),
       windows_fit = sum(model_ok), windows_omitted = table(reasons), calibration = penalties,
       distance_penalty = mean(penalties), exclusions = prepared$exclusions, edges = edges)
}

compare_cicero_donors <- function(donors, params) {
  discovery <- Filter(function(donor) donor$partition == "discovery", donors)
  validation <- Filter(function(donor) donor$partition == "validation", donors)
  hits <- function(edges) {
    edges[is.finite(edges$coaccess) & abs(edges$coaccess) >= params$discovery_abs_min, , drop = FALSE]
  }
  keys <- function(edges) paste(edges$peak1, edges$peak2, sep = " ")
  candidate <- hits(discovery[[1L]]$edges)
  candidate$discovery_sign <- as.integer(sign(candidate$coaccess))
  candidate$min_discovery_abs <- abs(candidate$coaccess)
  candidate$coaccess <- NULL
  for (donor in discovery[-1L]) {
    edge <- hits(donor$edges)
    score <- edge$coaccess[match(keys(candidate), keys(edge))]
    agreement <- !is.na(score) & sign(score) == candidate$discovery_sign
    candidate$min_discovery_abs <- pmin(candidate$min_discovery_abs, abs(score))
    candidate <- candidate[agreement, , drop = FALSE]
  }
  candidate$validation_scored <- integer(nrow(candidate))
  candidate$validation_concordant <- integer(nrow(candidate))
  candidate$validation_opposite <- integer(nrow(candidate))
  for (donor in validation) {
    edges <- donor$edges
    score <- edges$coaccess[match(keys(candidate), keys(edges))]
    measured <- is.finite(score)
    signal <- measured & abs(score) >= params$validation_abs_min
    candidate$validation_scored <- candidate$validation_scored + measured
    candidate$validation_concordant <- candidate$validation_concordant +
      (signal & sign(score) == candidate$discovery_sign)
    candidate$validation_opposite <- candidate$validation_opposite +
      (signal & sign(score) != candidate$discovery_sign)
  }
  candidate$validation_below_threshold <- candidate$validation_scored -
    candidate$validation_concordant - candidate$validation_opposite
  candidate$validation_unscored <- length(validation) - candidate$validation_scored
  candidate
}

cicero_main <- function(args) {
  require_valid(getRversion() >= "4.4.0" && getRversion() < "4.5.0", "Require native R 4.4")
  fixture <- length(args) > 0L && identical(tail(args, 1L), "--fixture")
  if (fixture) args <- head(args, -1L)
  require_valid(length(args) == 4L && args[1L] %in% c("check", "run"),
                "Usage: Rscript cicero_offline.R check|run RECEIPT.json SHA256 NEW_OUTPUT.rds [--fixture]")
  output <- args[4L]
  require_valid(!file.exists(output), "Output already exists")
  frozen <- read_cicero_receipt(args[2L], args[3L], fixture)
  receipt <- frozen$receipt
  if (args[1L] == "run") {
    require_valid(identical(as.character(utils::packageVersion("cicero")), "1.3.9"),
                  "This archive uses pinned Cicero 1.3.9")
  }
  results <- lapply(seq_along(receipt$donors), function(index) {
    donor <- receipt$donors[[index]]
    prepared <- prepare_cicero_donor(frozen, donor)
    cat("Donor", donor$donor_id, donor$partition, ncol(prepared$counts), "cells", nrow(prepared$counts), "peaks\n")
    if (args[1L] == "run") return(fit_cicero_donor(prepared, frozen, donor, receipt$parameters$seed + index))
    list(donor_id = donor$donor_id, partition = donor$partition,
         cells = ncol(prepared$counts), peaks = nrow(prepared$counts), exclusions = prepared$exclusions)
  })
  result <- list(schema = "multisaid-cicero-candidate-v1", scientific_status = "HOLD", release_eligible = FALSE,
                 operation = args[1L], receipt = receipt, receipt_sha256 = frozen$pin, donors = results)
  if (args[1L] == "run") {
    packages <- c("cicero", "monocle3", "glasso", "GenomicRanges", "Matrix", "rhdf5")
    result$software <- list(R = as.character(getRversion()), expected_upstream_commit = cicero_source, packages =
      vapply(packages, function(package) as.character(utils::packageVersion(package)), character(1)))
    result$discovery_and_validation <- compare_cicero_donors(results, receipt$parameters)
  }
  temporary <- tempfile(pattern = ".cicero-", tmpdir = dirname(output))
  on.exit(unlink(temporary), add = TRUE)
  saveRDS(result, temporary, version = 3)
  require_valid(suppressWarnings(file.link(temporary, output)), "Could not archive output without replacing a file")
  cat("Cicero", args[1L], "archived for", length(results), "donors\n")
}

if (sys.nframe() == 0L) cicero_main(commandArgs(trailingOnly = TRUE))
