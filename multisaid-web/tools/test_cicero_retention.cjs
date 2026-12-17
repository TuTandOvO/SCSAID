'use strict';
const assert=require('node:assert/strict'),test=require('node:test');
const fs=require('node:fs'),path=require('node:path');
const js=fs.readFileSync(path.join(__dirname,'../shared_web/assets/atac-samples.js'),'utf8');
const code=js.slice(js.indexOf('async function ciceroTable('),js.indexOf('function ciceroComparison('));
const {ciceroTable,ciceroRetention,retentionExport,ciceroCohort,ciceroSupported}=Function(code+';return {ciceroTable,ciceroRetention,retentionExport,ciceroCohort,ciceroSupported};')();
const header='peak1\tpeak2\tcoaccess\n';
const file=(...scores)=>new Blob([header,...scores.map((x,i)=>'chr1:0-10\tchr1:'+(20+i)+'-'+(30+i)+'\t'+x+'\n')]);
const active=new AbortController().signal;
const run=(inputs,index=0,min=.1,task=active,update=()=>{})=>ciceroRetention(inputs,'bed','GRCh38',index,min,false,task,update);
test('32 runs with reference last, statuses, zeros and both exports',async()=>{
    const files=Array.from({length:31},()=>file(-.1,-.1,0,'NA',-.03,+.5));
    files.push(file(-.1,+.1,-.1,-.1,.1,.5,-.1,0,'NA',.01));
    const data=await run(files,31);
    assert.equal(data.rows.length,7);assert.equal(data.all,2);
    assert.equal(data.totals.length,31);
    for(const r of data.totals) assert.deepEqual(r.counts,{retained:2,opposite:1,zero:1,absent:1,below:1,unscored:1});
    const pairs=(await (await retentionExport(data,true,active)).text()).trim().split('\n');
    assert.equal(pairs.length,8);
    assert(pairs.every(line=>line.split('\t').length===12+62));
    const summary=(await (await retentionExport(data,false,active)).text()).trim().split('\n');
    assert.equal(summary.length,32);
    assert.equal(summary[1].split('\t')[3],'32');
    assert.equal((await run([file(0,.01,-.01),file(.1,0,-.01)],0,0)).all,1);
});
test('saved fits and reversed pairs use the same 1-based coordinates',async()=>{
    const first={rows:[{a:'chr1_1_20',b:'chr1_31_40',score:.25}],source:'local',assembly:'GRCh38'};
    const second=new Blob(['\uFEFF'+header+'chr1_31_40\tchr1_1_20\t.25\r\nchr1_1_20\tchr1_31_40\t.25']);
    const result=await ciceroRetention([first,second],'closed','GRCh38',0,.25,false,active,()=>{});
    assert.equal(result.all,1);assert.equal(result.rows[0].key,'chr1:0-20\tchr1:30-40');
    assert(result.totals[0].identical);
    await assert.rejects(ciceroRetention([{...first,source:'synthetic'},second],'closed','GRCh38',0,.25,false,active,()=>{}),/separate/);
});
test('invalid inputs, cancellation and source separation',async()=>{
    await assert.rejects(run(Array(33).fill(file(1))),/2–32/);
    await assert.rejects(run([file(1),file(.1)],2),/reference/);
    await assert.rejects(run([file(1),file(.1)],0,NaN),/cutoff/);
    await assert.rejects(run([file(.1),{size:96*1024**2+1}]),/96 MiB/);
    await assert.rejects(run(Array(3).fill({size:96*1024**2})),/256 MiB/);
    await assert.rejects(run([file(1),new Blob([header+'chr1:0-10\tchr1:20-40\t1\nchr1:20-40\tchr1:0-10\t0'])]),/Conflicting/);
    await assert.rejects(run([file(1),new Blob([header.trim()+'\tsource\nchr1:0-10\tchr1:20-30\t1\tsynthetic'])]),/separate/);
    const c=new AbortController();
    await assert.rejects(run([file(1),file(1)],0,.1,c.signal,i=>{if(i===1)c.abort();}),{name:'AbortError'});
    const data=await run([file(1),file(1)]);
    await assert.rejects(retentionExport(data,true,c.signal),{name:'AbortError'});
});
test('stream boundaries, row limit and qualifying reference cap',async()=>{
    const last='chr1:0-10\tchr1:20-30\t0.1';
    const input=new Blob([header,'chr1:1-2\tchr1:3-4\t0\r\n'.repeat(999999),last]);
    assert.equal((await run([input,file(.2)])).all,1);
    await assert.rejects(run([new Blob([input,'\n',last]),file(.2)]),/1,000,000 rows/);
    const large=new Blob([header,Array.from({length:200001},(_,i)=>'chr1:0-10\tchr1:'+(20+i)+'-'+(30+i)+'\t1\n').join('')]);
    await assert.rejects(run([large,file(.2)]),/200,000 qualifying/);
});

test('comparison row and byte limits are independent of duplicate and combined-pair limits',async()=>{
    const row='chr1:0-10\tchr1:20-30\t0.2\n';
    const repeated=new Blob([header,row.repeat(400000)]);
    const read=(f,left=400000)=>ciceroTable(f,'bed','GRCh38',active,false,left);
    assert.equal((await read(repeated,1)).scores.size,1);
    await assert.rejects(read(new Blob([repeated,row])),/400,000 rows/);
    await assert.rejects(read({size:32*1024**2+1}),/32 MiB/);
    await assert.rejects(read(file(.1,.2),1),/1,000,000 pair entries/);
});

test('cohort values preserve sparse runs, NA, zero and exact threshold ties across blocks',()=>{
    const store=ciceroCohort(),row={head:0};
    for(let i=0;i<16382;i++) store.append({head:0},1,.2,new Set());
    const values=new Array(32);
    for (const [i,v] of [[1,null],[3,0],[7,.1],[13,-.1],[15,.01],[29,-.5],[31,.1]]) {
        values[i]=v;
        const prior=new Set(Array.from({length:i},(_,j)=>j));
        store.append(row,i,v,prior);
        assert.deepEqual([...prior],i===31?[7]:[]);
    }
    assert.deepEqual(store.scores(row,32),values);
    assert.deepEqual(store.support(row,.1),[2,2]);
    assert.deepEqual(store.support(row,0),[3,2]);
    assert.deepEqual(store.support(row,.11),[0,1]);
});
test('cohort support distinguishes opposing evidence from missing values',()=>{
    for (const [p,n] of [[2,1],[1,2],[0,2],[3,0],[0,0],[1,1],[2,2]]) {
        assert.equal(ciceroSupported(p,n,2,'positive'),p>=2);
        assert.equal(ciceroSupported(p,n,2,'negative'),n>=2);
        assert.equal(ciceroSupported(p,n,2,'either'),p>=2||n>=2);
        assert.equal(ciceroSupported(p,n,2,'unopposed'),(p>=2&&!n)||(n>=2&&!p));
        assert.equal(ciceroSupported(p,n,2,'opposed'),(p>=2&&n>0)||(n>=2&&p>0));
    }
});
