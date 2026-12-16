// Run with node --test tools/check_motif_ranking.cjs. No input data or R packages required.
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const code=fs.readFileSync(path.join(__dirname,'../shared_web/assets/atac-samples.js'),'utf8');
const begin=code.indexOf('async function rankMotifs('),end=code.indexOf('function motifExample(');
assert(begin>0 && end>begin);
const rank=Function(code.slice(begin,end)+';return rankMotifs;')();
const library={motifs:['unscored','constant','one','first','second','smaller'],
    hits:Array.from({length:6},()=>[0,1])};
const values=[[null,null,null],[1,1,1],[null,2,null],[1,3,5],[5,3,1],[1,null,3]];
const score=async(_,i)=>values[i].map(z=>({z}));
test('zero variability is ranked, undefined variability is retained, exact ties share rank',async()=>{
    const out=await rank(library,new AbortController().signal,async()=>{},score);
    assert.deepEqual(out.map(r=>[r.name,r.rank,r.sd,r.mean,r.n,r.missing]),[
        ['first',1,2,3,3,0],['second',1,2,3,3,0],['smaller',3,Math.SQRT2,2,2,1],
        ['constant',4,0,1,3,0],['unscored',null,null,null,0,3],['one',null,null,2,1,2]
    ]);
});
test('abort while yielding between draws stops the batch without returning partial ranks',async()=>{
    const task=new AbortController(),seen=[];
    await assert.rejects(rank(library,task.signal,async i=>{if (i===2) task.abort();},async(lib,i,signal,pause)=>{
        seen.push(i);
        if (i===2) await pause();
        return score(lib,i);
    }),{name:'AbortError'});
    assert.deepEqual(seen,[0,1,2]);
});
test('the last result cannot escape after cancellation',async()=>{
    const task=new AbortController();
    await assert.rejects(rank(library,task.signal,async()=>{},async(lib,i)=>{
        if (i===5) task.abort();
        return score(lib,i);
    }),{name:'AbortError'});
});
test('a failed motif rejects the entire batch',async()=>{
    await assert.rejects(rank(library,new AbortController().signal,async()=>{},async(lib,i)=>{
        if (i===1) throw Error('unavailable');
        return score(lib,i);
    }),/unavailable/);
});

const {compare,write}=Function(code.slice(begin,end)+
    ';return {compare:compareMotifRanks,write:motifComparisonTSV};')();
function pack(data) {
    return {origin:'local',draws:50,rows:data.map(([name,sd],i)=>({
        name,sd,rank:sd===null?null:i+1,mean:0,n:sd===null?1:2,missing:sd===null?1:0,hits:14}))};
}
test('exact motif union distinguishes zero, unscored and absent in both directions',()=>{
    const a=pack([['MA1.1',5],['MA2.1',2],['MA3.1',0],['MA4.1',null],['MA5.1',0]]);
    const b=pack([['MA1.2',8],['MA2.1',0],['MA4.1',1],['MA3.1',1],['MA5.1',0]]);
    const r=compare(a,b);
    assert.deepEqual(r.map(v=>[v.name,v.delta,v.state]),[
        ['MA2.1',-2,'Comparable'],['MA3.1',1,'Comparable'],['MA5.1',0,'Comparable'],
        ['MA1.1',null,'Reference only'],['MA1.2',null,'Current only'],['MA4.1',null,'Insufficient scores']]);
    const rows=write(r,'local',50).trim().split('\n').map(x=>x.split('\t'));
    assert(rows.every(row=>row.length===17));
    assert.equal(rows[1][11],'0');
    assert.equal(rows[4][11],'Absent');
    assert.equal(rows[5][5],'Absent');
    assert.equal(rows[6][5],'NA');
    assert.equal(rows[6][8],'1');
    assert.deepEqual(compare(b,a).map(r=>r.delta),[2,-1,0,null,null,null]);
});
test('incompatible provenance or background counts fail before joining',()=>{
    const a=pack([['X',1]]);
    assert.throws(()=>compare(a,{...a,origin:'synthetic'}),/two local/);
    assert.throws(()=>compare(a,{...a,draws:40}),/background draws/);
    assert.equal(compare(a,pack([['x',1]])).filter(r=>r.delta!==null).length,0);
});

const groups=Function(code.slice(begin,end)+';return {parseMotifGroups,compareMotifGroups};')();
test('exact group labels, empty assignments, ties and unscored cells',async()=>{
    const cells=['A','B','C','D','E','F'];
    const labels=groups.parseMotifGroups('cell\tgroup\nD\tsecond\nC\tsecond\nB\tfirst\nA\tfirst\nE\t\n',cells);
    assert.equal(labels.unassigned,2);
    const lib={cells,motifs:['constant','reverse','forward','incomplete'],hits:[[1],[2],[3],[4]]};
    const z=[[0,0,0,0],[2,null,0,0],[0,0,1,3],[null,null,0,2]];
    const calculate=async(_,i)=>[...z[i],100,-100].map(z=>({z}));
    const result=await groups.compareMotifGroups(lib,labels,'first','second',new AbortController().signal,
        async()=>{},calculate);
    assert.deepEqual(result.results.map(r=>[r.name,r.delta,r.first.n,r.first.mean,r.first.sd]),[
        ['reverse',-2,1,2,null],['forward',2,2,0,0],['constant',0,2,0,0],['incomplete',null,0,null,null]
    ]);
    assert.equal(result.results[1].second.sd,Math.SQRT2);
});

test('group parser rejects unknown, duplicated or unsafe labels and a single group',()=>{
    for (const body of ['a\tA\nB\tB','A\tA\nA\tB','A\tA\nB\t=B','A\tA\nB\t','A\tA\nB\tB\tC'])
        assert.throws(()=>groups.parseMotifGroups('cell\tgroup\n'+body,['A','B']));
});
