# Exercise the native alignment policy without any private sample data.
script <- sub("^--file=", "", grep("^--file=", commandArgs(FALSE), value = TRUE))
source(file.path(dirname(normalizePath(script)), "cicero_hc_readback.R"))
values <- matrix(c(0, 3, 1, 0, 0, 0, 2, 7, 0, 8, 0, 9), nrow = 3L,
                 dimnames = list(letters[1:3], LETTERS[1:4]))
reader <- window_reader(Matrix::Matrix(values, sparse = TRUE))
for (ids in list(1L, 2L, 1:4, c(4, 1, 3, 2), c(4, 4))) {
  stopifnot(identical(reader(ids), values[, ids, drop = FALSE]))
}
stopifnot(inherits(try(reader(5L), silent = TRUE), "try-error"))
params <- list(discovery_abs_min = 0.1, validation_abs_min = 0.1)
a <- data.frame(peak_id = paste0("a", 1:8), chrom = "chr1",
                start0 = (0:7)*100L, end0 = (1:8)*100L)
b <- a
b$peak_id <- paste0("b", 1:8)
b$start0[1] <- 20L
b$start0[7] <- 621L
b$chrom[8] <- "chr2"
m <- match_native_peaks(a, b, .8)
stopifnot(nrow(m) == 6L, identical(m$discovery, a$peak_id[1:6]), m$min_overlap[1] == .8)
extra <- rbind(b, transform(b[2, ], peak_id = "extra"))
stopifnot(!"a2" %in% match_native_peaks(a, extra, .8)$discovery)
aa <- data.frame(peak1 = "a1", peak2 = paste0("a", 2:8),
                 coaccess = c(.1, -.2, .9, .4, -.1, .39, -.02))
bb <- data.frame(peak1 = paste0("b", 2:5), peak2 = "b1", coaccess = c(.1, .2, 0, NA_real_))
result <- compare_native_edges(aa, bb, m, params)
stopifnot(identical(result$status, c("same_sign", "opposite_sign", "below_threshold",
                                    "unscored", "unscored", "unmapped_endpoint")),
          result$other_score[3] == 0, all(is.na(result$other_score[4:6])))
aa$coaccess[] <- 0
stopifnot(nrow(compare_native_edges(aa, bb, m, params)) == 0L)
cat("PASS exact and partial endpoints, 80% threshold, ambiguity, reversed pairs, signs, zero, missing and no hits.\n")

# Two overlapping chr1 windows and a different chr2 pair. Check both the
# averaging and a conflicting-sign reconciliation against the upstream pass.
model <- function(chr, score) {
  markers <- paste0(chr, "_", c(35, 50), "_", c(38, 60))
  list(w = matrix(c(1, score, score, 1), 2, dimnames = list(markers, markers)))
}
for (direction in c(1, -1)) {
  cases <- list(chr1_1_100 = model("chr1", .4), chr1_26_125 = model("chr1", direction * .3),
                chr2_1_100 = model("chr2", -.1))
  full <- cicero::assemble_connections(cases, silent = TRUE)
  grouped <- assemble_chromosomes(cases)
  key <- function(e) paste(e$Peak1, e$Peak2)
  stopifnot(setequal(key(full), key(grouped)),
            identical(full$coaccess, grouped$coaccess[match(key(full), key(grouped))]))
}
cat("PASS chromosome batches preserve repeated edges and score conflicts.\n")

# Prevent mixed groups, fallback labels and whole-skin comparisons by mistake.
group_plan <- list(candidate_group = "Fibroblast", population_protocol_sha256 = "test",
                   label_evidence = "paired_RNA_candidate", purpose = "internal test")
group_receipt <- c(group_plan, list(scientific_status = "HOLD", release_eligible = FALSE,
                   partition_provenance = "internal test", stats = list(candidate_group_cells = 15, modeled_cells = 14)))
validate_group(group_receipt, group_plan)
validate_group(list(), list())
for (change in list(list(candidate_group = "Keratinocyte"), list(population_protocol_sha256 = "changed"),
                    list(label_evidence = "fallback"), list(release_eligible = TRUE))) {
  wrong <- utils::modifyList(group_receipt, change)
  stopifnot(inherits(try(validate_group(wrong, group_plan), silent = TRUE), "try-error"))
}
stopifnot(inherits(try(validate_group(group_receipt, list()), silent = TRUE), "try-error"),
          inherits(try(validate_group(list(), group_plan), silent = TRUE), "try-error"))
cat("PASS population and whole-skin separation, evidence and hold checks.\n")
