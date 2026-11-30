# Input is the strict-release, checked Bismark one-based six-column coverage stream.
# Row counts refer to native cytosine records; complementary strands are not collapsed.
BEGIN {
    FS=OFS="\t"
    OFMT=CONVFMT="%.17g"
    while ((getline < loci) > 0) {
        if ($1 == "assembly" || $1 != assembly) continue
        nch[$4]++
        at[$4,nch[$4]]=$2
        tss[$2]=$6
        direction[$2]=($5=="+" ? 1 : -1)
    }
    close(loci)
}
{
    if ($1 != chrom) {
        chrom=$1
        if (seen[chrom]++) {print "Repeated contig block" > "/dev/stderr"; exit 2}
        last=0
        n=nch[chrom]+0
        nearMin=1e30; nearMax=-1
        for (i=1;i<=n;i++) {
            p=tss[at[chrom,i]]
            if (p-3000<nearMin) nearMin=p-3000
            if (p+3000>nearMax) nearMax=p+3000
        }
    }
    pos=$2+0; m=$5+0; u=$6+0; dep=m+u
    if (NF!=6 || pos<=last || $3+0!=pos || dep<=0 || m<0 || u<0) {
        print "Invalid coverage at row", NR > "/dev/stderr"; exit 2
    }
    last=pos
    covered[chrom]++; methyl[chrom]+=m; unmethyl[chrom]+=u
    dd=(dep<=4 ? dep-1 : dep<10 ? 4 : dep<20 ? 5 : dep<50 ? 6 : dep<100 ? 7 : 8)
    depths[dd]++
    if (dep<5) next
    supported[chrom]++; sm[chrom]+=m; su[chrom]+=u
    bin=int(10*m/dep); betas[bin==10 ? 9 : bin]++
    pos0=pos-1
    if (pos0<nearMin || pos0>nearMax) next
    for (i=1;i<=n;i++) {
        gene=at[chrom,i]
        rel=(pos0-tss[gene])*direction[gene]
        if (rel < -3000 || rel >= 3000) continue
        w=int((rel+3000)/500)
        num[gene,w]++; meth[gene,w]+=m; unm[gene,w]+=u
        if (rel>=-250 && rel<250) print "S",gene,pos0,m,u
    }
}
END {
    for (chr in covered) print "C",chr,covered[chr],supported[chr]+0,methyl[chr],unmethyl[chr],sm[chr]+0,su[chr]+0
    for (j=0;j<9;j++) print "D",j,depths[j]+0
    for (j=0;j<10;j++) print "B",j,betas[j]+0
    for (gene in tss) for(j=0;j<12;j++) print "G",gene,j,num[gene,j]+0,meth[gene,j]+0,unm[gene,j]+0
}
