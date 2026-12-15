# Rebuild aggregates from each original receipt, then compare indexed results
# with the upstream implementation for the first 10 Mb of chr1, chr3 and chr8
# or for the entire reference with --whole-genome.
# The extra window covers both boundaries for every tested edge.
script <- sub("^--file=", "", grep("^--file=", commandArgs(FALSE), value = TRUE))
source(file.path(dirname(normalizePath(script)), "cicero_offline.R"))
args <- commandArgs(trailingOnly = TRUE)
whole <- length(args) == 3L && identical(args[3], "--whole-genome")
stopifnot(length(args) == 2L || whole)
frozen_file(dirname(args[1]), list(path = basename(args[1]), sha256 = args[2]))
fit <- readRDS(args[1])
stopifnot(fit$schema == "multisaid-cicero-library-candidate-v1", fit$operation == "run",
          identical(fit$scientific_status, "HOLD"), identical(fit$release_eligible, FALSE),
          fit$software$window_engine == "indexed", as.character(packageVersion("cicero")) == "1.3.9")
input <- read_cicero_receipt(file.path(dirname(args[1]), "receipt.json"), fit$receipt_sha256, FALSE)
stopifnot(identical(input$receipt, fit$receipt), input$single)
d <- fit$donors[[1]]
params <- input$receipt$parameters
donor <- prepare_cicero_donor(input, input$receipt$donors[[1]])
p <- donor$peaks
cds <- monocle3::new_cell_data_set(donor$counts, gene_metadata = data.frame(
  chr = p$chrom, bp1 = p$start0 + 1L, bp2 = p$end0, gene_short_name = p$peak_id,
  row.names = p$cicero_id))
set.seed(params$seed + 1L, kind = "Mersenne-Twister", normal.kind = "Inversion", sample.kind = "Rejection")
aggregated <- cicero::make_cicero_cds(cds, donor$coordinates, k = params$k, silent = TRUE)
stopifnot(ncol(aggregated) == d$aggregates)
sel <- Matrix::rowSums(SummarizedExperiment::assay(aggregated)) > 0
stopifnot(sum(sel) == d$peaks)
cat("Replayed", d$library_id, ncol(aggregated), "aggregates from native counts\n")
reference_genome <- if (whole) input$genome else
  data.frame(chrom = c("chr1", "chr3", "chr8"), length = 10000000L)
chroms <- reference_genome$chrom
limit <- max(reference_genome$length)
small <- aggregated[sel & p$chrom %in% chroms & p$start0 < limit + params$window_bp, ]
rm(aggregated, cds, donor)
invisible(gc())
models <- cicero::generate_cicero_models(small, d$distance_penalty, window = params$window_bp,
                                         genomic_coords = reference_genome,
                                         max_elements = params$max_peaks_per_window)
good <- vapply(models, function(m) is.list(m) && m$errflag == 0L, logical(1))
stopifnot(sum(good) > 0)
if (whole) stopifnot(sum(good) == d$windows_fit, sum(!good) == sum(d$windows_omitted))
official <- cicero::assemble_connections(models[good], silent = TRUE)
# Direct midpoint check, independent of the production boundary helper.
i <- match(official$Peak1, p$cicero_id)
j <- match(official$Peak2, p$cicero_id)
mid <- (as.numeric(p$start0) + 1 + p$end0) / 2
stopifnot(!anyNA(i), !anyNA(j))
in_scope <- i < j & p$end0[i] <= limit & p$end0[j] <= limit
inside <- in_scope & abs(mid[i] - mid[j]) <= params$window_bp
reference <- paste(p$peak_id[i[inside]], p$peak_id[j[inside]])
a <- match(d$edges$peak1, p$peak_id)
b <- match(d$edges$peak2, p$peak_id)
stopifnot(!anyNA(a), !anyNA(b))
tested <- p$chrom[a] %in% chroms & p$end0[a] <= limit & p$end0[b] <= limit
if (whole) stopifnot(all(tested), sum(in_scope & !inside) == d$omitted_boundary_pairs)
observed <- paste(d$edges$peak1[tested], d$edges$peak2[tested])
order <- match(observed, reference)
stopifnot(length(reference) > 0L, length(observed) == length(reference), !anyDuplicated(order), !anyNA(order))
x <- d$edges$coaccess[tested]
y <- official$coaccess[inside][order]
stopifnot(identical(is.na(x), is.na(y)), all(abs(x-y) < 1e-12, na.rm = TRUE))
cat("PASS", d$library_id, sum(good), "official windows,", length(x), "pairs,",
    sum(is.na(y)), "unscored,", sum(in_scope & !inside), "distance exclusions, maximum error",
    max(abs(x-y), na.rm = TRUE), "\n")
