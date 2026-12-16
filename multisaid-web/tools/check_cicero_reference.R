# Check the browser's synthetic library using unmodified Cicero 1.3.9.
args <- commandArgs(trailingOnly=TRUE)
stopifnot(length(args)==3L,as.character(packageVersion("cicero"))=="1.3.9")
source(args[1])
lines <- readLines(args[2])
params <- strsplit(lines[1],"\t")[[1]]
stopifnot(identical(params,c("cicero-v1","GRCh38","32","500000","200","0.42")))
tab <- read.delim(args[2],skip=1)
ids <- as.data.frame(do.call(rbind,strsplit(tab$peak,"_")))
m <- matrix(0,nrow(tab),32,dimnames=list(tab$peak,paste0("group",1:32)))
for(i in seq_len(nrow(m))) {
  fields <- do.call(rbind,strsplit(strsplit(tab$aggregates[i],",")[[1]],":"))
  m[i,as.integer(fields[,1])] <- as.numeric(fields[,2])
}
cds <- monocle3::new_cell_data_set(Matrix::Matrix(m,sparse=TRUE),gene_metadata=data.frame(
  chr=ids[,1],bp1=as.integer(ids[,2]),bp2=as.integer(ids[,3]),gene_short_name=tab$peak,row.names=tab$peak))
out <- tempfile()
write_cicero_aggregates(cds,0.42,"GRCh38",out)
actual <- readLines(out)
stopifnot(identical(actual[-1],lines[-1]),as.numeric(strsplit(actual[1],"\t")[[1]][6])==0.42)
fit <- cicero::generate_cicero_models(cds,0.42,window=500000,
          genomic_coords=data.frame(chrom="chr1",length=2000000L),max_elements=200)
good <- vapply(fit,function(m) is.list(m)&&m$errflag==0L,logical(1))
official <- cicero::assemble_connections(fit[good],silent=TRUE)
options(digits=17)
write.table(official,args[3],sep="\t",quote=FALSE,row.names=FALSE)
cat("PASS R helper roundtrip,",sum(good),"native windows,",nrow(official),"directed pairs\n")
