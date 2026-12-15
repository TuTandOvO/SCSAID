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
    await run({view:'sites',depth:'5',locus:'chr1:1-4'},coords.map(r=>({...r,depth:7,m:3,u:4,beta:3/7})));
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
const query={view:'sites',depth:'5',locus:'chr1:1-10',sample:'A',assembly:'hg38'};
const calls=coords.map(x=>({...x,depth:5,m:0,u:5,beta:0}));
async function column(update={},task=new AbortController(),read) {
    const {readCpGColumn}=await mod;
    return readCpGColumn(query,'public',read || (async p=>p.offset ?
        {...base,offset:2,rows:calls.slice(2),...update} : {...base,rows:calls.slice(0,2)}),task.signal);
}
test('matched CpGs keep measured zero separate from missing calls and preserve delta direction',async()=>{
    const {joinCpGColumns}=await mod;
    const a=await column(), b=new Map([[2,{m:5,u:0,beta:1,depth:5}],[4,calls[0]]]);
    const rows=joinCpGColumns(['A','B'],[a,b],'chr1','5');
    assert.deepEqual(rows.map(r=>[r.start0,r.coverage,r.A_beta,r.B_beta,r.delta_beta_current_minus_comparator]),[
        [1,'current_only',0,'NA','NA'],[2,'both',0,1,-1],[3,'current_only',0,'NA','NA'],[4,'comparator_only','NA',0,'NA']]);
    assert.equal(rows[2].A_source_page_offset,2);
    assert.equal(joinCpGColumns(['A'],[a],'chr1',5)[0].coverage,undefined);
});
test('mismatched CpG pages, anchors, order, coverage and call counts are rejected',async()=>{
    for(const fields of [{sample:'B'},{assembly:'mm10'},{scope:'other'},{limit:3},{total:4},{offset:0},{rows:[]}])
        await assert.rejects(column(fields));
    for(const fields of [{start0:1,end0:2},{end0:5},{chrom:'chr9'},{start0:10,end0:11},{depth:4,u:4},
        {m:1},{u:4},{beta:1},{m:-1,u:6},{beta:null}])
        await assert.rejects(column({rows:[{...calls[2],...fields}]}));
    const task=new AbortController();
    task.abort();
    await assert.rejects(column({},task),{name:'AbortError'});
});
test('only a verified empty response may count as an uncovered library',async()=>{
    const page={...base,total:0,state:'no_covered_sites',rows:[]};
    assert.equal((await column({},undefined,async()=>page)).size,0);
    for(const changes of [{rows:calls},{state:'unavailable'},{scope:'other'},{offset:1}])
        await assert.rejects(column({},undefined,async()=>({...page,...changes})));
});
