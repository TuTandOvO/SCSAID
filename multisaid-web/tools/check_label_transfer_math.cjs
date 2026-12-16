'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const code=require('node:fs').readFileSync(require('node:path').join(__dirname,'../shared_web/assets/atac-samples.js'),'utf8');
const {parse,compare,auc,metrics}=Function(code.slice(code.indexOf('function labelExample('),code.indexOf('function labelTransfer('))+
    ';return {parse:readLabelLibrary,compare:labelComparison,auc:labelAuc,metrics:labelMetrics};')();
const signal=new AbortController().signal;
const read=(text,s=signal)=>parse(new Blob([text]),s);
function sample(shift=0,reverse=false) {
    const header=['assembly\tGRCh38','peaks\tchr2:0-100\tchr1:'+shift+'-'+(100+shift)+'\tchrX:0-100',
        'cell\tgroup\tsubtype\tdepth\topen_peaks'];
    for (let i=0;i<60;i++) header.push(['C'+i,(i<30)!==reverse?'X':'Y','',i<30?63:64,i<30?1:2].join('\t'));
    header.push('C60\tX\t\t10\t');
    return header.join('\r\n')+'\r\n';
}
test('native direction, zero coverage, exact threshold, held-out reversal and lack of band support',async()=>{
    const libs=await Promise.all([read(sample()),read(sample(20,true))]);
    const a=await compare(libs,80,signal,()=>{});
    assert.equal(a.n,3);assert.deepEqual(a.omitted,[1,1]);assert.equal(a.rows.length,4);
    for(const row of a.rows) {
        assert.equal(row.auc,0);assert.equal(row.depth_auc,0);
        assert.equal(row.bands,0);assert.equal(row.within_band_auc,null);
        assert.equal(row.test_target,30);
    }
    const b=await compare(libs,90,signal,()=>{});
    assert.equal(b.n,2);assert.deepEqual(b.omitted,[31,31]);
    assert(b.rows.every(row=>row.auc===undefined));
    const c=await compare(libs,80,signal,()=>{});
    assert.deepEqual(a,c);
});
test('weighted AUC includes half credit for ties and omits bands below five per side',()=>{
    const cells=[];
    for(const [depth,count,positive] of [[63,11,5],[64,22,12],[128,14,4]]) {
        for(let i=0;i<count;i++) cells.push({depth,target:i<positive,score:Number(depth===64&&i<positive)});
    }
    assert.equal(auc(cells.slice(0,11),'score'),0.5);
    const r=metrics(cells,1);
    assert.equal(r.weight,15);assert.equal(r.band_cells,33);
    assert.equal(r.within_band_auc,12.5/15);assert.equal(r.within_band_depth_auc,0.5);
});
test('reject malformed coordinates, counts, labels and cancelled work',async()=>{
    const t=sample();
    for (const [a,b] of [['chr2:0-100','chr23:0-100'],['chr2:0-100','chr1:95-200'],
        ['C1\t','C0\t'],['\tX\t','\t@X\t'],['63\t1','0\t1'],['63\t1','63\t4'],['63\t1','63\t2,1']])
        await assert.rejects(read(t.replace(a,b)));
    const c=new AbortController();c.abort();
    await assert.rejects(read(t,c.signal),{name:'AbortError'});
    const lib=await read(t);
    await assert.rejects(compare([lib,lib],80,c.signal,()=>{}),{name:'AbortError'});
});
