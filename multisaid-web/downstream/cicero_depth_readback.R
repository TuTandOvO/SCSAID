# Compare full-depth and thinned estimates on the same cells in the same donor.
classify <- function(ref, other, cutoff=0.1) {
  key <- function(e) {
    z <- paste(e$peak1, e$peak2)
    stopifnot(!anyDuplicated(z), !anyNA(e$peak1), !anyNA(e$peak2),
              !any(is.nan(e$coaccess)), all(is.na(e$coaccess) | abs(e$coaccess) <= 1 + 1e-10))
    z
  }
  idx <- match(key(ref), key(other))
  score <- other$coaccess[idx]
  status <- ifelse(is.na(idx), "absent", ifelse(is.na(score), "unscored",
            ifelse(score == 0, "zero", ifelse(abs(score) < cutoff, "below",
            ifelse(sign(score) == sign(ref$coaccess), "concordant", "opposite")))))
  data.frame(score, status)
}
fixture <- data.frame(peak1=letters[1:6], peak2="z", coaccess=c(.2,-.2,.2,.2,-.1,.1))
altered <- fixture[6:2,]
altered$coaccess <- c(-.1,-.2,.09,0,NA)
stopifnot(identical(classify(fixture,altered)$status,
                    c("absent","unscored","zero","below","concordant","opposite")))
if (length(commandArgs(trailingOnly=TRUE)) == 0L) {
  cat("PASS 6 classification states\n")
  quit()
}
args <- commandArgs(trailingOnly=TRUE)
stopifnot(length(args)==3L, !dir.exists(args[2]))
# Arguments are the prepared run directory, new report directory and parent library directory.
src <- dirname(normalizePath(sub("^--file=", "", grep("^--file=", commandArgs(FALSE), value=TRUE))))
source(file.path(src,"cicero_offline.R"))
protocol <- file.path(src,"cicero_depth.json")
pin <- sha256(protocol)
stopifnot(pin == "376026a1576a9cfcc385c79fa71152e1ebff5a31cfbb769d7e75759e48040d01")
plan <- jsonlite::read_json(protocol)
read_arm <- function(donor, arm) {
  folder <- file.path(args[1],donor,arm)
  path <- file.path(folder,"run.rds")
  hashes <- readLines(file.path(folder,"run.sha256"))
  stopifnot(length(hashes)==1L)
  hash <- strsplit(hashes," ")[[1]][1]
  stopifnot(sha256(path)==hash)
  x <- readRDS(path)
  r <- x$receipt
  orig <- read_cicero_receipt(file.path(args[3],donor,"receipt.json"),plan$source_receipts[[donor]],FALSE)
  frozen <- read_cicero_receipt(file.path(folder,"receipt.json"),x$receipt_sha256,FALSE)
  p <- orig$receipt$parameters
  p$max_sample_windows <- plan$max_sample_windows
  stopifnot(identical(r,frozen$receipt),identical(r$parameters,p),r$protocol_sha256==pin,
            r$parent_receipt_sha256==plan$source_receipts[[donor]], r$arm==arm,
            identical(r$sampling_seed,plan$seeds[[arm]]), identical(r$files,orig$receipt$files),
            identical(x$release_eligible,FALSE),x$scientific_status=="HOLD",
            x$operation=="run",length(x$donors)==1L,x$software$window_engine=="indexed")
  fit <- x$donors[[1]]
  donor_data <- prepare_cicero_donor(frozen,r$donors[[1]])
  stopifnot(fit$donor_id==donor,fit$library_id==orig$receipt$donors[[1]]$library_id,
            ncol(donor_data$counts)==fit$cells,fit$cells==r$stats$cells,
            fit$windows_fit>0,fit$aggregates>=p$min_aggregates,
            length(fit$calibration)==p$sample_num,all(is.finite(fit$calibration) & fit$calibration>=0),
            identical(mean(fit$calibration),fit$distance_penalty))
  e <- fit$edges
  ids <- donor_data$peaks
  a <- match(e$peak1,ids$peak_id)
  b <- match(e$peak2,ids$peak_id)
  mid <- (as.numeric(ids$start0)+1+ids$end0)/2
  stopifnot(nrow(e)>0, all(a<b),all(ids$chrom[a]==ids$chrom[b]),all(abs(mid[a]-mid[b])<=p$window_bp))
  cat(donor,arm,fit$cells,fit$peaks,fit$windows_fit,nrow(e),sum(is.na(e$coaccess)),"\n")
  list(hash=hash,cells=r$donors[[1]]$files$cells$sha256,edges=e)
}
stopifnot(dir.create(args[2]))
for(donor in c("HC2","HC3")) {
  full <- read_arm(donor,"full")
  pairs <- subset(full$edges,is.finite(coaccess) & abs(coaccess)>=.1)
  stopifnot(nrow(pairs)>0)
  receipt <- list(scientific_status="HOLD",release_eligible=FALSE,protocol_sha256=pin,donor=donor,
                  full=full$hash,selected=nrow(pairs))
  for(arm in names(plan$seeds)) {
    y <- read_arm(donor,arm)
    stopifnot(identical(y$cells,full$cells))
    z <- classify(pairs,y$edges)
    t <- table(z$status)
    print(t)
    stopifnot(sum(t)==nrow(pairs))
    receipt[[arm]] <- list(sha256=y$hash,counts=as.list(t))
    pairs[[paste0(arm,"_score")]] <- z$score
    pairs[[paste0(arm,"_status")]] <- z$status
  }
  receipt$retained_both <- sum(pairs$thin1_status=="concordant" & pairs$thin2_status=="concordant")
  dest <- file.path(args[2],paste0(donor,".tsv"))
  write.table(pairs,dest,sep="\t",row.names=FALSE,quote=FALSE)
  receipt$output_sha256 <- sha256(dest)
  jsonlite::write_json(receipt,file.path(args[2],paste0(donor,".json")),auto_unbox=TRUE,pretty=TRUE)
}
