# Independent, offline comparison for check_cicero_overlap.cjs.
# Inputs are two BED0 tables with one entry per unordered pair.
args=commandArgs(trailingOnly=TRUE)
stopifnot(length(args)==1L,dir.exists(args[1]))
root=args[1]
options(stringsAsFactors=FALSE, digits=17)
suppressPackageStartupMessages(library(GenomicRanges))
read_run=function(n) {
 x=read.delim(file.path(root,paste0(n,'.tsv')))
 ids=unique(c(x$peak1,x$peak2))
 a=do.call(rbind,strsplit(ids,'[:-]'))
 g=GRanges(a[,1],IRanges(start=as.integer(a[,2])+1L,end=as.integer(a[,3])))
 names(g)=ids
 list(x=x,g=g)
}
k=function(a,b) paste(pmin(a,b),pmax(a,b),sep='|')
a=read_run('first')
b=read_run('second')
A=a$g;B=b$g
for (r in list(a$x,b$x)) stopifnot(!anyDuplicated(k(r$peak1,r$peak2)))
hits=findOverlaps(A,B)
i=queryHits(hits);j=subjectHits(hits)
w=width(pintersect(A[i],B[j]))
for(cut in c(80,90)) {
 ok=100.0*w>=as.numeric(cut)*width(A)[i] & 100.0*w>=as.numeric(cut)*width(B)[j]
 ii=i[ok];jj=j[ok]
 u=tabulate(ii,length(A));v=tabulate(jj,length(B))
 keep=u[ii]==1 & v[jj]==1
 mapping=setNames(names(B)[jj[keep]],names(A)[ii[keep]])
 ambA=names(A)[ii[u[ii]>1|v[jj]>1]]
 ambB=names(B)[jj[u[ii]>1|v[jj]>1]]
 status=function(x,amb,axis){
   ifelse(x$peak1%in%amb|x$peak2%in%amb,'Ambiguous',ifelse(x$peak1%in%axis&x$peak2%in%axis,'Pair absent','No peak match'))
 }
 left=a$x;right=b$x;keys=k(right$peak1,right$peak2)
 indexes=match(k(mapping[left$peak1],mapping[left$peak2]),keys)
 found=!is.na(indexes)
 missing=!(seq_along(keys)%in%indexes)
 diff=k(left$peak1,left$peak2)!=keys[indexes]
 kind=ifelse(found,ifelse(diff,'Shifted','Exact'),status(left,ambA,names(mapping)))
 tab=data.frame(first=c(k(left$peak1,left$peak2),rep(NA,sum(missing))),
 second=c(keys[indexes],keys[missing]),status=c(kind,status(right,ambB,mapping)[missing]),
 a=c(left$coaccess,rep(NA,sum(missing))),b=c(right$coaccess[indexes],right$coaccess[missing]))
 print(cut);print(table(tab$status))
 write.table(tab,file.path(root,paste0('ref',cut,'.tsv')),sep='\t',row.names=FALSE,quote=FALSE)
}
