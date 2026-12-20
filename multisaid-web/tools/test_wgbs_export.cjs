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
test('summaries use one set of anchors with different site and read denominators',async()=>{
    const {joinCpGColumns,summarizeCpGCohort}=await mod;
    const make=(m,u)=>({m,u,depth:m+u,beta:m/(m+u)});
    const ids=['A','B','C'];
    const cols=ids.map((_,i)=>new Map(Array.from({length:10},(_,j)=>[j,j===0?make(0,5):make(10+i,0)])));
    cols[1].set(20,make(100,0));cols[2].set(20,make(0,5));
    const rows=joinCpGColumns(ids,cols,'chr1',5);
    assert.equal(rows[0].mean_beta,0);assert.equal(rows[0].beta_range,0);
    assert.equal(rows[10].libraries_covered,2);assert.equal(rows[10].A_beta,'NA');
    assert.equal(rows[10].mean_beta,'NA');assert.equal(rows[10].beta_range,'NA');
    const summary=summarizeCpGCohort(ids,cols);
    assert.deepEqual(summary.map(x=>x.covered_cpgs),[10,11,11]);
    for(const [i,x] of summary.entries()) {
        assert.equal(x.shared_cpgs,10);assert.equal(x.shared_u,5);assert.equal(x.shared_m,90+9*i);
        assert.equal(x.mean_site_beta,0.9);assert.equal(x.weighted_beta,x.shared_m/(x.shared_m+5));
    }
    cols[0].delete(0);
    assert(summarizeCpGCohort(ids,cols).every(x=>x.mean_site_beta==='NA'&&x.weighted_beta==='NA'&&x.shared_cpgs===9));
    cols[1].clear();
    assert(summarizeCpGCohort(ids,cols).every(x=>x.shared_m==='NA'&&x.shared_u==='NA'&&x.shared_cpgs===0));
});
test('cohort reads are bounded, stable under reordering and cancellable',async()=>{
    const {readCpGCohort}=await mod;
    const ids=Array.from({length:12},(_,i)=>'S'+i);
    const params={assembly:'mm10',view:'sites',locus:'chr1:0-50',depth:'5'};
    let active=0,peak=0;
    const read=async p=>{
        peak=Math.max(++active,peak);
        const index=ids.indexOf(p.sample);
        await new Promise(resolve=>setTimeout(resolve,index===0?25:2));
        active--;
        return {...base,total:1,rows:[{chrom:'chr1',start0:index,end0:index+1,m:5,u:0,depth:5,beta:1}]};
    };
    const counts=[],task=new AbortController();
    const run=(list,progress)=>readCpGCohort(list,params,'public',read,task.signal,progress);
    const columns=await run(ids,n=>counts.push(n));
    assert.equal(peak,2);assert.deepEqual(counts,ids.map((_,i)=>i+1));
    assert(columns.every((c,i)=>c.get(i).sample===ids[i]));
    await assert.rejects(run(['A','A'],()=>{}),/Invalid library/);
    let completed=0;
    await assert.rejects(run(ids,n=>{completed=n;task.abort();}),{name:'AbortError'});
    await new Promise(resolve=>setTimeout(resolve,30));
    assert.equal(completed,1);assert.equal(active,0);
});

test('pair exports identify both studies independently of the page used to download them',async()=>{
    const {wgbsPairSource}=await mod;
    const page={sample:'GSM3633635',study:'GSE127285'};
    const pair={sample_a:'GSM3633681',sample_b:'GSM3633992'};
    const studies={GSM3633681:{study:'GSE127290'},GSM3633992:{study:'GSE127326'}};
    assert.deepEqual(wgbsPairSource(pair,studies,page),{
        ...pair,source_study_a:'GSE127290',source_study_b:'GSE127326',
        page_sample:'GSM3633635',page_study:'GSE127285',scientific_review:'HOLD'
    });
    assert.throws(()=>wgbsPairSource(pair,{GSM3633681:studies.GSM3633681},page),/Missing study/);
});
