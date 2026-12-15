# Compare the synthetic web example to native chromVAR using its supplied draws.
args <- commandArgs(trailingOnly=TRUE)
stopifnot(length(args)==3L)
source(args[1])
suppressPackageStartupMessages(library(Matrix))
BiocParallel::register(BiocParallel::SerialParam())
lines <- readLines(args[2])
cells <- strsplit(lines[1], "\t")[[1]][-1]
motifs <- strsplit(lines[2], "\t")[[1]][-1]
tab <- read.delim(args[2], skip=2, stringsAsFactors=FALSE)
counts <- matrix(0, nrow(tab), length(cells), dimnames=list(tab$peak,cells))
matches <- matrix(FALSE, nrow(tab), length(motifs), dimnames=list(tab$peak,motifs))
bg <- matrix(0L, nrow(tab), 50)
for (i in seq_len(nrow(tab))) {
  entries <- do.call(rbind,strsplit(strsplit(tab$fragments[i],",")[[1]],":"))
  counts[i,as.integer(entries[,1])] <- as.numeric(entries[,2])
  if (tab$motifs[i] != "-") matches[i,as.integer(strsplit(tab$motifs[i],",")[[1]])] <- TRUE
  bg[i,] <- as.integer(strsplit(tab$background[i],",")[[1]])
}
stopifnot(ncol(counts)==36L,nrow(counts)==64L,ncol(matches)==3L,anyDuplicated(bg[,1])>0)
tmp <- tempfile()
write_motif_input(counts,matches,bg,tmp)
stopifnot(identical(lines,readLines(tmp)))
for (invalid in list(counts[-1,],counts[nrow(counts):1,],counts*0.5,counts*0)) {
  stopifnot(inherits(try(write_motif_input(invalid,matches,bg,tempfile()),silent=TRUE),"try-error"))
}
m <- Matrix(counts,sparse=TRUE)
fit <- chromVAR::computeDeviations(m,Matrix(matches,sparse=TRUE),background_peaks=bg,
                                   expectation=chromVAR::computeExpectations(m))
d <- chromVAR::deviations(fit)
z <- chromVAR::deviationScores(fit)
stopifnot(sum(is.na(z))==3L,all(is.na(z[,36])),identical(is.na(d),is.na(z)))
options(digits=17)
write.table(data.frame(motif=rep(motifs,times=ncol(z)),cell=rep(cells,each=nrow(z)),
                       deviation=c(d),z=c(z)),args[3],sep="\t",quote=FALSE,row.names=FALSE)
cat("PASS",as.character(packageVersion("chromVAR")),length(z),"native synthetic scores and R helper roundtrip\n")
variability <- chromVAR::computeVariability(fit,bootstrap_error=FALSE)
write.table(data.frame(motif=motifs,sd=variability$variability,mean=rowMeans(z,na.rm=TRUE)),
            paste0(args[3],".variability"),sep="\t",quote=FALSE,row.names=FALSE)
