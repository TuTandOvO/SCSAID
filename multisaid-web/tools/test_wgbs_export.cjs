'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../shared_web/assets/wgbs-internal.js'));
const mod=import('data:text/javascript;base64,'+source.toString('base64'));
const base={total:3,limit:2,offset:0,scope:'public',state:'available'};
async function run(query,rows,change={},task=new AbortController()) {
    const {collectWgbsRows}=await mod;
    const visible={...base,group:query,rows:rows.slice(0,2)};
    const read=async (p,signal)=>{
        assert.deepEqual(p,{...query,offset:2});
        assert.equal(signal,task.signal);
        return {...base,group:query,rows:rows.slice(2),offset:2,...change};
    };
    const progress=[];
    const result=await collectWgbsRows(query,visible,0,'public',read,task.signal,n=>progress.push(n));
    assert.deepEqual(progress,[2,3]);
    assert.deepEqual(result,rows.map((r,i)=>({...query,...r,source_page_offset:i<2?0:2})));
}
const coords=[1,2,3].map(start0=>({chrom:'chr1',start0,end0:start0+1}));
const genes=['a','b','c'].map(gene_id=>({gene_id}));
const term={view:'terms',direction:'all',feature:'dmr',contrast:'A',rule:'any',resource:'GO_BP'};
const terms=genes.map((x,i)=>({...term,term_id:'GO:'+i,q:'0.08'}));
terms.forEach(row=>delete row.view);
test('all four tables preserve applied criteria, per-row depth or q, and page offsets',async()=>{
    await run({view:'sites',depth:'5',locus:'chr1:1-4'},coords.map(r=>({...r,depth:7})));
    await run({view:'diff',q:'Krt'},coords.map(r=>({...r,q:'0.001'})));
    await run({view:'genes'},genes);
    await run({...term,q:'skin'},terms);
});
test('abort, mixed studies, incomplete or duplicate pages and wrong filters cannot emit a file',async()=>{
    const changes=[{total:4},{offset:0},{limit:1},{rows:[]},{scope:'private'},{state:'unavailable'},
        {rows:[genes[1]]},{rows:[{...genes[2],sample:'other'}]}];
    for(const change of changes) await assert.rejects(run({view:'genes'},genes,change),/incomplete/);
    await assert.rejects(run(term,terms,{group:{...term,rule:'promoter'}}),/incomplete/);
    await assert.rejects(run({view:'sites',depth:10,locus:'chr1:1-3'},coords.map(r=>({...r,depth:12}))),/incomplete/);
    const task=new AbortController();
    task.abort();
    await assert.rejects(run({view:'genes'},genes,{},task),{name:'AbortError'});
});
