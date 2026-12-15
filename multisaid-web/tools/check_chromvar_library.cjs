// Offline check of every eligible pair against a pinned native candidate.
// Requires Node 22+, Rscript and the R packages used by chromvar_offline.R.
'use strict';
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const args=process.argv.slice(2);
assert.equal(args.length,4,'Expected RECEIPT RECEIPT_SHA256 CANDIDATE CANDIDATE_SHA256');
const root=path.resolve(__dirname,'..');
const src=fs.readFileSync(path.join(root,'shared_web/assets/atac-samples.js'),'utf8');
const start=src.indexOf('async function readMotifLibrary('), end=src.indexOf('function motifCalculator(');
assert(start>0 && end>start);
const {readMotifLibrary,motifScores,motifWriter,rankMotifs}=Function(src.slice(start,end)+
    ';return {readMotifLibrary,motifScores,motifWriter,rankMotifs};')();

async function run(tmp) {
    const file=name=>path.join(tmp,name);
    fs.writeFileSync(file('helper.R'),motifWriter(),{flag:'wx'});
    fs.writeFileSync(file('prepare.R'),String.raw`
args <- commandArgs(trailingOnly=TRUE)
source(args[1])
source(file.path(args[2],"helper.R"))
stopifnot(identical(sha256(args[5]),args[6]))
x <- readRDS(args[5])
p <- prepare_chromvar(args[3],args[4])
m <- SummarizedExperiment::assay(p$counts)
matches <- x$motif_matches[,x$motifs$eligible,drop=FALSE]
stopifnot(identical(x$provenance$receipt_sha256,args[4]),identical(p$receipt,x$provenance$receipt),
          identical(x$provenance$scientific_status,"HOLD"),identical(x$provenance$release_eligible,FALSE),
          identical(x$cells,p$cells),identical(x$peaks$peak_id,p$peaks$peak_id),
          identical(colnames(m),colnames(x$z_scores)),identical(rownames(m),rownames(matches)),
          identical(colnames(matches),rownames(x$z_scores)),identical(dimnames(x$deviations),dimnames(x$z_scores)))
colnames(m) <- paste0("C",seq_len(ncol(m)))
write_motif_input(m,matches,x$background_indices,file.path(args[2],"counts.tsv"))
writeBin(apply(x$z_scores,1,sd,na.rm=TRUE),file.path(args[2],"sd"),endian="little")
writeBin(rowMeans(x$z_scores,na.rm=TRUE),file.path(args[2],"mean"),endian="little")
for (name in c("deviations","z_scores"))
  writeBin(as.numeric(t(x[[name]])),file.path(args[2],name),endian="little")
`,{flag:'wx'});
    execFileSync(process.env.RSCRIPT||'Rscript',['--vanilla',file('prepare.R'),
        path.join(root,'downstream/chromvar_offline.R'),tmp,...args],{stdio:'inherit'});
    const signal=new AbortController().signal;
    const library=await readMotifLibrary(await fs.openAsBlob(file('counts.tsv')),signal,()=>{});
    const z=fs.readFileSync(file('z_scores')),d=fs.readFileSync(file('deviations'));
    assert.equal(z.length,d.length);
    assert.equal(z.length,8*library.cells.length*library.motifs.length);
    const compare=(v,expected)=>{
        if (Number.isNaN(expected)) {assert.equal(v,null);return 0;}
        assert(Number.isFinite(v)&&Number.isFinite(expected));
        return Math.abs(v-expected);
    };
    let i=0,dz=0,dd=0,finite=0;
    const ranked=await rankMotifs(library,signal,async()=>{},async(...params)=>{
        const m=params[1], rows=await motifScores(...params);
        for (const row of rows) {
            dz=Math.max(dz,compare(row.z,z.readDoubleLE(i*8)));
            dd=Math.max(dd,compare(row.deviation,d.readDoubleLE(i*8)));
            if (row.z!==null) finite++;
            i++;
        }
        assert(dz<=1e-8 && dd<=1e-8);
        if ((m+1)%100===0) console.log('Verified',m+1,'motifs',i,'pairs');
        return rows;
    });
    const sd=fs.readFileSync(file('sd')),mean=fs.readFileSync(file('mean'));
    assert.equal(ranked.length,sd.length/8);
    assert.equal(new Set(ranked.map(r=>r.index)).size,library.motifs.length);
    let maxError=0,previous=Infinity;
    for (const r of ranked) {
        const expected=sd.readDoubleLE(r.index*8);
        maxError=Math.max(maxError,compare(r.sd,expected),compare(r.mean,mean.readDoubleLE(r.index*8)));
        assert((r.sd??-1)<=previous);
        previous=r.sd??-1;
        assert.equal(r.n+r.missing,library.cells.length);
    }
    assert(maxError<1e-8);
    assert.equal(ranked.reduce((a,r)=>a+r.n,0),finite);
    console.log('PASS',ranked.length,'motif summaries, maximum mean and SD error',maxError);
    assert(i*8===z.length && finite>0);
    console.log('PASS',i,'pairs,',finite,'finite Z-scores, maximum errors',dz,dd);
}
const tmp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'motif-local-'));
run(tmp).catch(e=>{console.error(e);process.exitCode=1;})
    .finally(()=>fs.rmSync(tmp,{recursive:true,force:true}));
