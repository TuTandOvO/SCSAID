# Compare both browser exports with one independent depth table per donor.
args <- commandArgs(TRUE)
tab <- function(file) read.delim(file, colClasses="character", na.strings=character(), quote="", comment.char="")
summary <- tab(args[1])
detail <- tab(args[2])
files <- lapply(args[-(1:2)], tab)
motifs <- Reduce(union, lapply(files, function(f) f$motif))
stopifnot(setequal(motifs, summary$motif), !anyDuplicated(summary$motif),
          nrow(detail)==length(files)*length(motifs))
num <- function(x) as.numeric(replace(x, x=="NA", NA_character_))
check <- function(x,y) stopifnot(isTRUE(all.equal(num(x), as.numeric(y), tolerance=1e-10, check.attributes=FALSE)))
values <- function(col) do.call(cbind,lapply(files,function(f) num(f[[col]][match(summary$motif,f$motif)])))
d <- values("weighted_b_minus_a")
raw <- values("raw_b_minus_a")
raw[is.na(d)] <- NA
avg <- function(x) if(sum(is.finite(x))>=2) mean(x,na.rm=TRUE) else NA_real_
check(summary$mean_raw,apply(raw,1,avg))
check(summary$mean_weighted,apply(d,1,avg))
check(summary$median_weighted,apply(d,1,function(x) if(sum(is.finite(x))>=2) median(x,na.rm=TRUE) else NA_real_))
check(summary$supported,rowSums(!is.na(d)))
check(summary$zero,rowSums(d==0,na.rm=TRUE))
check(summary$positive,rowSums(d>0,na.rm=TRUE))
check(summary$negative,rowSums(d<0,na.rm=TRUE))
p <- apply(d,1,function(x) {
    n <- sum(x!=0,na.rm=TRUE)
    if(n>=2) binom.test(sum(x>0,na.rm=TRUE),n)$p.value else NA_real_
})
check(summary$sign_p,p)
check(summary$sign_bh,p.adjust(p,method="BH",n=length(p)))
for (i in seq_along(files)) {
    rows <- detail[detail$donor==i,]
    stopifnot(identical(rows$motif,summary$motif))
    check(rows$weighted_b_minus_a,d[,i])
    expected <- apply(d[,-i,drop=FALSE],1,avg)
    expected[is.na(d[,i])] <- NA
    check(rows$mean_without_donor,expected)
}
cat("PASS independent R reference,",length(motifs),"motifs,",nrow(detail),"donor rows\n")
