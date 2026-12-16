# Rebuild a verified private fit from its original matrix and compare the on-device input.
args <- commandArgs(trailingOnly=TRUE)
stopifnot(length(args)==4L)
source(args[3])
script <- sub("^--file=", "", grep("^--file=", commandArgs(FALSE), value=TRUE))
source(file.path(dirname(normalizePath(script)), "..", "downstream", "cicero_offline.R"))
stopifnot(!file.exists(paste0(args[4],".expected")))
frozen_file(dirname(args[1]),list(path=basename(args[1]),sha256=args[2]))
fit <- readRDS(args[1])
stopifnot(identical(fit$scientific_status,"HOLD"),identical(fit$release_eligible,FALSE),
          fit$operation=="run",as.character(packageVersion("cicero"))=="1.3.9")
input <- read_cicero_receipt(file.path(dirname(args[1]), "receipt.json"), fit$receipt_sha256, FALSE)
stopifnot(identical(input$receipt, fit$receipt), input$single)
d <- fit$donors[[1]]
params <- input$receipt$parameters
donor <- prepare_cicero_donor(input,input$receipt$donors[[1]])
p <- donor$peaks
cds <- monocle3::new_cell_data_set(donor$counts,gene_metadata=data.frame(
  chr=p$chrom,bp1=p$start0+1L,bp2=p$end0,gene_short_name=p$peak_id,row.names=p$cicero_id))
set.seed(params$seed+1L,kind="Mersenne-Twister",normal.kind="Inversion",sample.kind="Rejection")
agg <- cicero::make_cicero_cds(cds,donor$coordinates,k=params$k,silent=TRUE)
stopifnot(ncol(agg)==d$aggregates)
write_cicero_aggregates(agg,d$distance_penalty,"GRCh38",paste0(args[4],".tsv"),
                       params$window_bp,params$max_peaks_per_window)
options(digits=17)
write.table(d$edges,paste0(args[4],".expected"),sep="\t",row.names=FALSE,quote=FALSE)
cat("PASS",d$library_id,d$peaks,d$aggregates,d$windows_fit,nrow(d$edges),d$omitted_boundary_pairs,"\n")
