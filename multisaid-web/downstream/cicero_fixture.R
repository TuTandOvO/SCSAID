# Run with the official pinned Cicero and native R 4.4. No biological data.
script <- sub("^--file=", "", grep("^--file=", commandArgs(FALSE), value = TRUE))
source(file.path(dirname(normalizePath(script)), "cicero_offline.R"))

test_cicero <- function() {
  scratch <- tempfile("multisaid-cicero-fixture-")
  dir.create(scratch)
  on.exit(unlink(scratch, recursive = TRUE), add = TRUE)
  path <- function(name) file.path(scratch, name)
  write_table <- function(table, name) utils::write.table(table, path(name), quote = FALSE, sep = "\t", row.names = FALSE)
  frozen <- function(name) list(path = name, sha256 = sha256(path(name)))
  expect_error <- function(expr, message) {
    observed <- tryCatch({ force(expr); "" }, error = function(error) conditionMessage(error))
    stopifnot(grepl(message, observed, fixed = TRUE))
  }

  seed <- 1379L
  set.seed(seed)
  starts <- seq(20000L, 2900000L, by = 16000L)
  peaks <- data.frame(peak_id = paste0("p", seq_along(starts)), chrom = "chr1",
                      start0 = starts, end0 = starts + 150L)
  write_table(peaks, "peaks.tsv")
  write_table(data.frame(chrom = "chr1", length = 3000000L), "genome.tsv")
  nuclei <- 160L
  native <- vector("list", 2L)
  donors <- lapply(seq_along(native), function(i) {
    donor <- paste0("synthetic-donor-", i)
    library <- paste0("synthetic-library-", i)
    cell_ids <- paste0("b", i, "-", seq_len(nuclei))
    components <- cbind(stats::rnorm(nuclei), stats::rnorm(nuclei), stats::rnorm(nuclei))
    open_prob <- matrix(stats::runif(nrow(peaks) * nuclei, 0.04, 0.35), nrow(peaks), nuclei)
    coaccess_module <- stats::plogis(3 * components[, 1L])
    for (j in c(1L, 2L, 3L)) open_prob[j, ] <- coaccess_module
    values <- matrix(stats::rbinom(length(open_prob), size = 4L, prob = as.vector(open_prob)),
                     nrow(peaks), nuclei)
    values[4L, ] <- 0L
    native[[i]] <<- values
    matrix <- methods::as(Matrix::Matrix(values, sparse = TRUE), "dgCMatrix")
    counts <- paste0("counts-", i, ".h5ad")
    infile <- path(counts)
    rhdf5::h5createFile(infile)
    for (group in c("X", "obs", "var")) rhdf5::h5createGroup(infile, group)
    rhdf5::h5write(peaks$peak_id, infile, "var/_index")
    rhdf5::h5write(cell_ids, infile, "obs/_index")
    rhdf5::h5write(matrix@p, infile, "X/indptr")
    rhdf5::h5write(matrix@i, infile, "X/indices")
    rhdf5::h5write(matrix@x, infile, "X/data")
    handle <- rhdf5::H5Fopen(infile)
    group <- rhdf5::H5Gopen(handle, "X")
    rhdf5::h5writeAttribute("csr_matrix", group, "encoding-type")
    rhdf5::h5writeAttribute(c(nuclei, nrow(peaks)), group, "shape")
    rhdf5::H5Gclose(group)
    rhdf5::H5Fclose(handle)

    cells <- paste0("cells-", i, ".tsv")
    coords <- paste0("coordinates-", i, ".tsv")
    write_table(data.frame(cell_id = cell_ids, donor_id = donor, library_id = library,
                           assembly = "fixture", qc_pass = as.integer(seq_len(nuclei) < nuclei)), cells)
    write_table(data.frame(cell_id = cell_ids, component_1 = components[, 1L],
                           component_2 = components[, 2L], component_3 = components[, 3L]), coords)
    list(donor_id = donor, library_id = library, partition = c("discovery", "validation")[i],
         files = list(h5ad = frozen(counts), cells = frozen(cells), coordinates = frozen(coords)))
  })
  receipt <- list(schema = "multisaid-cicero-input-v1", mode = "fixture", study = "synthetic",
                  assembly = "fixture", genome_release = "Synthetic coordinate axis", count_unit = "insertions",
                  count_provenance = "Simulated sparse count source", coordinate_provenance = "Within-donor toy axes",
                  qc_provenance = "Last fixture cell fails QC", partition_provenance = "Two independent simulations",
                  files = list(peaks = frozen("peaks.tsv"), genome = frozen("genome.tsv")), donors = donors,
                  parameters = list(k = 12L, min_cells = 120L, min_cell_peaks = 3L, min_peak_cells = 2L,
                                    min_aggregates = 8L, window_bp = 500000L, distance_constraint_bp = 250000L,
                                    sample_num = 5L, min_fit_windows = 5L, max_sample_windows = 500L,
                                    max_peaks_per_window = 200L, seed = seed,
                                    discovery_abs_min = 0.1, validation_abs_min = 0.1))
  receipt_path <- path("receipt.json")
  write_receipt <- function(input) {
    jsonlite::write_json(input, receipt_path, pretty = TRUE, auto_unbox = TRUE, digits = NA)
    sha256(receipt_path)
  }
  pin <- write_receipt(receipt)
  expect_error(read_cicero_receipt(receipt_path, strrep("0", 64L), TRUE), "SHA-256 mismatch")
  expect_error(read_cicero_receipt(receipt_path, pin, FALSE), "explicit --fixture")

  altered <- receipt
  altered$donors[[2L]]$files$h5ad <- altered$donors[[1L]]$files$h5ad
  expect_error(read_cicero_receipt(receipt_path, write_receipt(altered), TRUE), "Duplicate donor count")
  altered <- receipt
  embedding <- utils::read.delim(path("coordinates-1.tsv"))
  write_table(embedding[nrow(embedding):1L, ], "reordered.tsv")
  altered$donors[[1L]]$files$coordinates <- frozen("reordered.tsv")
  preflight <- read_cicero_receipt(receipt_path, write_receipt(altered), TRUE)
  expect_error(prepare_cicero_donor(preflight, altered$donors[[1L]]), "Embedding cell IDs/order")
  pin <- write_receipt(receipt)

  validated <- read_cicero_receipt(receipt_path, pin, TRUE)
  prepared <- prepare_cicero_donor(validated, donors[[1L]])
  available <- match(prepared$peaks$peak_id, peaks$peak_id)
  stopifnot(ncol(prepared$counts) == nuclei - 1L,
            !4L %in% available,
            all(as.matrix(prepared$counts) == (native[[1L]][available, -nuclei] > 0)),
            identical(rownames(prepared$coordinates), colnames(prepared$counts)))
  cicero_main(c("check", receipt_path, pin, path("check.rds"), "--fixture"))
  cicero_main(c("run", receipt_path, pin, path("candidate.rds"), "--fixture"))
  result <- readRDS(path("candidate.rds"))
  expect_error(cicero_main(c("run", receipt_path, pin, path("candidate.rds"), "--fixture")), "Output already exists")
  stopifnot(identical(result$release_eligible, FALSE), identical(result$receipt_sha256, pin),
            length(result$donors) == 2L, all(vapply(result$donors, function(x) x$windows_fit > 0, logical(1))))
  held_out <- result$discovery_and_validation
  planted <- held_out[held_out$peak1 == "p1" & held_out$peak2 == "p2", ]
  stopifnot(nrow(planted) == 1L, planted$validation_concordant == 1L, planted$discovery_sign == 1L)

  # Compare all archived scores with the upstream convenience entry point for
  # the same donor. Its default model/calibration parameters match this fixture.
  donor_peaks <- prepared$peaks
  counts <- prepared$counts
  cds <- monocle3::new_cell_data_set(counts, gene_metadata = data.frame(
    chr = donor_peaks$chrom, bp1 = donor_peaks$start0 + 1L, bp2 = donor_peaks$end0,
    gene_short_name = donor_peaks$peak_id, row.names = rownames(counts)
  ))
  set.seed(seed + 1L, kind = "Mersenne-Twister", normal.kind = "Inversion", sample.kind = "Rejection")
  aggregate <- cicero::make_cicero_cds(cds, prepared$coordinates, k = receipt$parameters$k, silent = TRUE)
  aggregate <- aggregate[Matrix::rowSums(SummarizedExperiment::assay(aggregate)) > 0, ]
  official <- cicero::run_cicero(aggregate, validated$genome, sample_num = 5L, silent = TRUE)
  official <- official[match(official$Peak1, validated$peaks$cicero_id) <
                         match(official$Peak2, validated$peaks$cicero_id), ]
  donor_edges <- result$donors[[1L]]$edges
  mapped <- paste(validated$peaks$peak_id[match(official$Peak1, validated$peaks$cicero_id)],
                  validated$peaks$peak_id[match(official$Peak2, validated$peaks$cicero_id)])
  stopifnot(nrow(official) == nrow(donor_edges),
            isTRUE(all.equal(official$coaccess[match(paste(donor_edges$peak1, donor_edges$peak2), mapped)],
                             donor_edges$coaccess, tolerance = 1e-12)))

  # Replay the exact two synthetic experiments with independently indexed windows.
  cicero_main(c("run", receipt_path, pin, path("indexed.rds"), "--fixture", "--indexed"))
  replay <- readRDS(path("indexed.rds"))
  stopifnot(identical(replay$software$window_engine, "indexed"),
            isTRUE(all.equal(result$donors, replay$donors, tolerance = 1e-12)),
            isTRUE(all.equal(result$discovery_and_validation, replay$discovery_and_validation, tolerance = 1e-12)))
  # Both peaks straddle the first 500 kb window. Keep the midpoint cap strict.
  flank <- data.frame(chrom = c("chr1", "chr1"), start0 = c(0L, 499900L),
                      end0 = c(110L, 500800L), cicero_id = c("left", "right"))
  crossed <- data.frame(Peak1 = c("left", "right"), Peak2 = c("right", "left"), coaccess = c(.5, .5))
  model <- list(chr1_1_500000 = list(w = matrix(1, 2, 2, dimnames = list(flank$cicero_id, flank$cicero_id))))
  valid <- limit_native_window(crossed, flank, model, 500000L)
  stopifnot(valid$omitted == 1L, nrow(valid$edges) == 0L)
  expect_error(limit_native_window(crossed, flank, list(), 500000L), "not explained")
  expect_error(limit_native_window(crossed[1, ], flank, model, 500000L), "reciprocal")
  hand_examples <- data.frame(peak1 = rep("start", 5L), peak2 = letters[1:5], coaccess = rep(0.4, 5L))
  independent <- hand_examples[1:4, ]
  independent$coaccess <- c(0.3, -0.3, 0, NA_real_)
  evidence <- compare_cicero_donors(list(list(partition = "discovery", edges = hand_examples),
    list(partition = "validation", edges = independent)), receipt$parameters)
  stopifnot(all(evidence$validation_concordant == c(1, 0, 0, 0, 0)),
            all(evidence$validation_opposite == c(0, 1, 0, 0, 0)),
            all(evidence$validation_below_threshold == c(0, 0, 1, 0, 0)),
            all(evidence$validation_unscored == c(0, 0, 0, 1, 1)))
  cat("Verified official Cicero scores, native axis alignment and held-out donor assessment.\n")
}

test_cicero()
