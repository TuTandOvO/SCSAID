# Compare two independently fitted native axes. No coordinates are substituted
# into either model. An overlap is only a sensitivity check on discovery edges.
script <- if (sys.nframe() == 0L) {
  sub("^--file=", "", grep("^--file=", commandArgs(FALSE), value = TRUE))
} else sys.frame(1)$ofile
src <- dirname(normalizePath(script))
source(file.path(src, "cicero_offline.R"), local = TRUE)

match_native_peaks <- function(a, b, fraction) {
  to_ranges <- function(p) {
    require_valid(!anyDuplicated(p$peak_id) && all(p$start0 >= 0 & p$end0 > p$start0),
                  "Duplicate peak identity or invalid coordinates")
    GenomicRanges::GRanges(p$chrom, IRanges::IRanges(p$start0 + 1L, p$end0))
  }
  require_valid(is.finite(fraction) && fraction > 0.5 && fraction <= 1, "Invalid overlap rule")
  left <- to_ranges(a)
  right <- to_ranges(b)
  pairs <- GenomicRanges::findOverlaps(left, right, ignore.strand = TRUE)
  i <- S4Vectors::queryHits(pairs)
  j <- S4Vectors::subjectHits(pairs)
  bp <- pmin(a$end0[i], b$end0[j]) - pmax(a$start0[i], b$start0[j])
  support <- bp / pmax(a$end0[i] - a$start0[i], b$end0[j] - b$start0[j])
  eligible <- support >= fraction
  i <- i[eligible]
  j <- j[eligible]
  unique_id <- function(v) !(duplicated(v) | duplicated(v, fromLast = TRUE))
  take <- unique_id(i) & unique_id(j)
  data.frame(discovery = a$peak_id[i[take]], other = b$peak_id[j[take]],
             min_overlap = support[eligible][take])
}

compare_native_edges <- function(a, b, mapping, params) {
  take <- is.finite(a$coaccess) & abs(a$coaccess) >= params$discovery_abs_min
  results <- a[take, , drop = FALSE]
  u <- match(results$peak1, mapping$discovery)
  v <- match(results$peak2, mapping$discovery)
  results$mapped1 <- mapping$other[u]
  results$mapped2 <- mapping$other[v]
  results$overlap1 <- mapping$min_overlap[u]
  results$overlap2 <- mapping$min_overlap[v]
  available <- !is.na(u) & !is.na(v)
  edge_id <- function(x, y) paste(x, y, sep = " ")
  expected <- edge_id(results$mapped1, results$mapped2)
  ids <- edge_id(b$peak1, b$peak2)
  require_valid(!anyDuplicated(ids), "Duplicate comparison edge")
  index <- match(expected, ids)
  backwards <- match(edge_id(results$mapped2, results$mapped1), ids)
  require_valid(!any(!is.na(index) & !is.na(backwards)), "Ambiguous comparison edge")
  index[is.na(index)] <- backwards[is.na(index)]
  results$other_score <- b$coaccess[index]
  scored <- available & is.finite(results$other_score)
  passes <- scored & abs(results$other_score) >= params$validation_abs_min
  results$status <- rep("unmapped_endpoint", nrow(results))
  results$status[available] <- "unscored"
  results$status[scored] <- "below_threshold"
  results$status[passes] <- ifelse(sign(results$coaccess[passes]) == sign(results$other_score[passes]),
                                    "same_sign", "opposite_sign")
  results
}

validate_group <- function(r, plan) {
  require_valid(identical(r$candidate_group, plan$candidate_group) &&
                  identical(r$population_protocol_sha256, plan$population_protocol_sha256),
                "Mismatched candidate population or protocol")
  if (!is.null(plan$candidate_group)) {
    require_valid(identical(r$scientific_status, "HOLD") && identical(r$release_eligible, FALSE) &&
                    identical(r$label_evidence, plan$label_evidence) &&
                    identical(r$partition_provenance, plan$purpose) &&
                    r$stats$candidate_group_cells >= r$stats$modeled_cells,
                  "Missing population provenance or scientific hold")
  }
}

read_fit <- function(path, expected_sha, sample_id, plan, plan_sha) {
  frozen_file(dirname(path), list(path = basename(path), sha256 = expected_sha))
  x <- readRDS(path)
  require_valid(identical(x$schema, "multisaid-cicero-library-candidate-v1") &&
                  identical(x$operation, "run") && identical(x$scientific_status, "HOLD") &&
                  identical(x$release_eligible, FALSE) && length(x$donors) == 1L,
                "Expected an internal single-library candidate")
  frozen <- read_cicero_receipt(file.path(dirname(path), "receipt.json"), x$receipt_sha256, FALSE)
  r <- x$receipt
  validate_group(r, plan)
  d <- x$donors[[1L]]
  require_valid(frozen$single && identical(frozen$receipt, r) && identical(r$study, plan$study) &&
                  identical(r$count_unit, "insertions") && identical(r$protocol_sha256, plan_sha) &&
                  identical(r$donors[[1]]$library_id, sample_id) && identical(d$library_id, sample_id) &&
                  identical(d$donor_id, r$donors[[1]]$donor_id) && identical(d$partition, "independent") &&
                  setequal(names(r$parameters), names(plan$parameters)) &&
                  isTRUE(all.equal(r$parameters[names(plan$parameters)], plan$parameters)) && r$stats$geo_discrepancies == 0 &&
                  identical(unname(x$software$packages["cicero"]), "1.3.9") &&
                  identical(x$software$expected_upstream_commit, cicero_source),
                "Candidate, original input receipt or protocol mismatch")
  prepared <- prepare_cicero_donor(frozen, r$donors[[1]])
  require_valid(d$cells == ncol(prepared$counts) && d$cells == r$stats$modeled_cells &&
                  nrow(prepared$counts) == r$stats$supported_peaks && d$peaks <= nrow(prepared$counts) &&
                  d$aggregates >= plan$parameters$min_aggregates && d$windows_fit > 0 &&
                  length(d$calibration) == plan$parameters$sample_num &&
                  all(is.finite(d$calibration) & d$calibration >= 0) &&
                  identical(d$distance_penalty, mean(d$calibration)), "Inconsistent calibration or QC")
  e <- d$edges
  p <- prepared$peaks
  i <- match(e$peak1, p$peak_id)
  j <- match(e$peak2, p$peak_id)
  mid <- (as.numeric(p$start0) + 1 + p$end0) / 2
  require_valid(nrow(e) > 0L && !anyNA(i) && !anyNA(j) && all(i < j) &&
                  !anyDuplicated(as.numeric(i) * (nrow(p) + 1) + j) && all(p$chrom[i] == p$chrom[j]) &&
                  all(abs(mid[i] - mid[j]) <= plan$parameters$window_bp) && !any(is.nan(e$coaccess)) &&
                  all(is.na(e$coaccess) | (is.finite(e$coaccess) & abs(e$coaccess) <= 1 + 1e-10)),
                "Invalid fitted peak pairs")
  cat(sample_id, d$cells, "nuclei,", d$aggregates, "aggregates,", d$peaks, "peaks,",
      d$windows_fit, "windows,", d$omitted_boundary_pairs, "excluded boundary pairs,",
      nrow(e), "edges,", sum(is.na(e$coaccess)), "unscored\n")
  list(edges = e, peaks = frozen$peaks, donor = d$donor_id)
}

main <- function(args) {
  require_valid(length(args) %in% c(5L, 6L) && !file.exists(args[5]),
                "Usage: Rscript cicero_hc_readback.R HC2.rds SHA256 HC3.rds SHA256 NEW_DIRECTORY [POPULATION]")
  protocol <- file.path(src, "cicero_hc_protocol.json")
  pin <- sha256(protocol)
  require_valid(pin == "4c71a7daaeb046da35beeb043b7511a963f8a86779e5da75431942bc9b075d3b",
                "Unknown comparison protocol")
  plan <- jsonlite::read_json(protocol)
  if (length(args) == 6L) {
    file <- file.path(src, "cicero_populations.json")
    population_pin <- sha256(file)
    require_valid(population_pin == "188473e1aea8957967f6ffdecc81280d58789caf4d42b313250fa5b8d661351d",
                  "Unexpected population protocol")
    design <- jsonlite::read_json(file, simplifyVector = TRUE)
    require_valid(design$parent_protocol == pin && args[6] %in% design$groups, "Unknown group")
    plan$candidate_group <- args[6]
    plan$population_protocol_sha256 <- population_pin
    plan$label_evidence <- design$evidence
    plan$purpose <- design$purpose
    plan$interpretation <- paste(plan$interpretation, design$purpose)
    plan$parameters$max_sample_windows <- design$max_sample_windows
  }
  a <- read_fit(args[1], args[2], plan$discovery, plan, pin)
  b <- read_fit(args[3], args[4], plan$replication, plan, pin)
  require_valid(a$donor == "HC2" && b$donor == "HC3", "Unexpected comparison direction")
  m <- match_native_peaks(a$peaks, b$peaks, plan$min_reciprocal_overlap)
  results <- compare_native_edges(a$edges, b$edges, m, plan$parameters)
  counts <- table(results$status)
  require_valid(sum(counts) == nrow(results), "Unclassified edges")
  out <- args[5]
  require_valid(dir.create(out), "Cannot create comparison directory")
  write <- function(table, name) {
    con <- gzfile(file.path(out, name), "wt")
    on.exit(close(con))
    utils::write.table(table, con, quote = FALSE, row.names = FALSE, sep = "\t", na = "NA")
  }
  write(m, "endpoints.tsv.gz")
  write(results, "sensitivity.tsv.gz")
  receipt <- list(schema = "multisaid-cicero-native-sensitivity-v1", scientific_status = "HOLD",
                  release_eligible = FALSE, interpretation = plan$interpretation,
                  protocol_sha256 = pin, discovery = plan$discovery, other = plan$replication,
                  discovery_sha256 = args[2], other_sha256 = args[4], mapped_peaks = nrow(m),
                  exact_peaks = sum(m$min_overlap == 1), assessed = nrow(results), counts = as.list(counts),
                  endpoints_sha256 = sha256(file.path(out, "endpoints.tsv.gz")),
                  sensitivity_sha256 = sha256(file.path(out, "sensitivity.tsv.gz")))
  if (!is.null(plan$candidate_group)) {
    receipt$candidate_group <- plan$candidate_group
    receipt$population_protocol_sha256 <- plan$population_protocol_sha256
    receipt$label_evidence <- plan$label_evidence
  }
  jsonlite::write_json(receipt, file.path(out, "receipt.json"), auto_unbox = TRUE, pretty = TRUE)
  cat(nrow(m), "reciprocal matches,", receipt$exact_peaks, "exact,", nrow(results), "discovery pairs\n")
  print(counts)
}

if (sys.nframe() == 0L) main(commandArgs(trailingOnly = TRUE))
