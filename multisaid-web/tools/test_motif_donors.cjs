'use strict';
const test=require('node:test'),os=require('node:os'),{execFileSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const js=fs.readFileSync(path.join(__dirname,'../shared_web/assets/atac-samples.js'),'utf8');
const code=js.slice(js.indexOf('async function rankMotifs('),js.indexOf('function motifExample('))+
    js.slice(js.indexOf('function parseDonorDepth('),js.indexOf('function donorMotifs('));
const {donorExample,compareDonorDepth,donorExport,donorSignTest,parseDonorDepth,motifDepthTSV,motifDepthCheck,groupMoments}=
    Function(code+';return {donorExample,compareDonorDepth,donorExport,donorSignTest,parseDonorDepth,motifDepthTSV,motifDepthCheck,groupMoments};')();
const active=new AbortController().signal,pause=async()=>{};
const run=(texts,signal=active,wait=pause)=>compareDonorDepth(texts.map(t=>new Blob([t])),signal,wait);
const demo=Array.from({length:8},(_,i)=>donorExample(i));

test('R reference for means, sign tests, BH and leave-one-out estimates',async t=>{
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'motif-donors-'));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    const data=await run(demo),rows=Object.fromEntries(data.rows.map(r=>[r.name,r]));
    assert.equal(rows['Demo-03'].changed,1);
    assert.equal(rows['Demo-05'].zero,8);
    assert.equal(rows['Demo-05'].p,null);
    assert.equal(rows['Demo-06'].absent,2);
    assert.equal(rows['Demo-07'].unsupported,2);
    assert.equal(rows['Demo-08'].delta,null);
    assert.equal(rows['Demo-01'].q,0.03125);
    const inputs=[await (await donorExport(data,false,active,pause)).text(),
        await (await donorExport(data,true,active,pause)).text(),...demo];
    const files=inputs.map((text,i)=>{
        const file=path.join(dir,i+'.tsv');
        fs.writeFileSync(file,text);
        return file;
    });
    execFileSync(process.env.RSCRIPT||'Rscript',['--vanilla',path.join(__dirname,'check_donor_reference.R'),...files],{stdio:'inherit'});
});
test('strict file compatibility, identity and support checks',async()=>{
    const original=demo[0], [header,...lines]=original.trim().split('\n');
    assert.equal(parseDonorDepth('\uFEFF'+original.replaceAll('\n','\r\n')).motifs.size,8);
    for(const invalid of [lines.join('\n'),original+lines[0],original.replace('Demo-01','=1'),
        original.replace('Same direction','Zero difference'),original.replace('\t20\t20\t20\n','\t20\t20\t21\n'),
        original.replace('\t1\t10\t','\t3\t10\t'),original.replace('\tNA\t','\tNaN\t')])
        assert.throws(()=>parseDonorDepth(invalid));
    await assert.rejects(run([original,[header,...lines.reverse()].join('\n')]),/Duplicate/);
    for(const bad of [demo[1].replaceAll('synthetic','local'),demo[1].replaceAll('Early\tLate','Late\tEarly'),
        demo[1].replaceAll('\t1\t10\t','\t2\t10\t')]) await assert.rejects(run([original,bad]),/same group order/);
    for (const count of [1,33]) await assert.rejects(run(Array(count).fill(original)),/2–32/);
    await assert.rejects(compareDonorDepth(Array(9).fill({size:8*1024**2}),active,pause),/64 MiB/);
});
test('two and 32 donors, ties, cancellation and independent signs',async()=>{
    const pair=await run(demo.slice(0,2));
    assert(pair.rows.every(r=>r.changed===null));
    assert.equal(donorSignTest(1,0),null);
    assert.equal(donorSignTest(1,1),1);
    assert.equal(donorSignTest(31,1),66/2**32);
    const large=await run(Array.from({length:32},(_,i)=>donorExample(i)));
    assert.equal(large.rows[0].p,2/2**32);
    const ctrl=new AbortController();
    await assert.rejects(run(demo,ctrl.signal,async()=>ctrl.abort()),{name:'AbortError'});
    await assert.rejects(donorExport(pair,true,ctrl.signal,pause),{name:'AbortError'});
});
