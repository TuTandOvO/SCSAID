'use strict';
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict'),test=require('node:test');
const js=fs.readFileSync(path.join(__dirname,'../shared_web/assets/chip-samples.js'),'utf8');
const source=js.slice(js.indexOf('function readStateModel('),js.indexOf('function renderSegmentation('));
const {readStateModel,readStateBins,decodeStateBins,stateExample}=Function(source+
    ';return {readStateModel,readStateBins,decodeStateBins,stateExample};')();
const fixture=stateExample(),model=readStateModel(fixture.model);
const signal=new AbortController().signal;
const parse=rows=>readStateBins(new Blob(['Sample\tchr1\r\nMarkA\tMarkB\r\n'+rows]),model,signal);
test('posterior and label match exact enumeration including unobserved marks',async()=>{
    const obs=[[0,0],[1,0],[2,1],[1,1],[2,2],[1,0],[0,0]];
    const parsed=await parse(obs.map(row=>row.join('\t')).join('\r\n'));
    const result=await decodeStateBins(model,parsed,signal,async()=>{});
    assert.equal(parsed.missing,2);
    const p=obs.map(()=>[0,0,0]);
    let mass=0;
    for(let i=0;i<3**obs.length;i++) {
        const states=obs.map((_,t)=>Math.floor(i/3**t)%3);
        let weight=[0.8,0.12,0.08][states[0]];
        states.forEach((k,t)=>{
            if (t) weight*=k===states[t-1]?0.9:0.05;
            const pr=[[0.04,0.03],[0.91,0.08],[0.72,0.93]][k];
            obs[t].forEach((v,j)=>{weight*=v===2?1:v?pr[j]:1-pr[j];});
        });
        states.forEach((k,t)=>{p[t][k]+=weight;});
        mass+=weight;
    }
    p.forEach((row,i)=>{
        const best=Math.max(...row);
        assert.equal(result.labels[i],row.indexOf(best)+1);
        assert(Math.abs(result.confidence[i]-best/mass)<1e-12);
    });
});
test('reject malformed, incomplete or repeated models',()=>{
    for (const bad of [fixture.model.replace('MarkB','MarkA'),fixture.model.replace('0.8','NaN'),
        fixture.model.split('\n').slice(0,-2).join('\n'),fixture.model+'probinit\t1\t0.8\n',
        fixture.model.replace('transitionprobs\t2\t1','transitionprobs\t2\t4')]) {
        assert.throws(()=>readStateModel(bad));
    }
});
test('invalid rows and incomplete data fail closed',async()=>{
    for (const row of ['1\t3','0 1','0','', '2\t2\n\n1\t1']) await assert.rejects(parse(row));
    const input=await parse('0\t1');
    await assert.rejects(decodeStateBins({...model,initial:new Float64Array(3)},input,signal,async()=>{}),/Zero likelihood/);
});
test('single bin and ties use first maximum',async()=>{
    const bins=await parse('2\t2');
    const result=await decodeStateBins({...model,initial:[0.5,0.5,0]},bins,signal,async()=>{});
    assert.equal(result.labels[0],1);
    assert.equal(result.confidence[0],0.5);
    assert.deepEqual([...result.boundaries],[0,1]);
});
test('cross-block run, partial final block and cancellation',async()=>{
    const bins=await parse('0\t0\n'.repeat(8200));
    const result=await decodeStateBins(model,bins,signal,async()=>{});
    assert.deepEqual([...result.boundaries],[0,8200]);
    assert(result.labels.every(v=>v===1));
    const stop=new AbortController();stop.abort();
    await assert.rejects(decodeStateBins(model,bins,stop.signal,async()=>{}),{name:'AbortError'});
});
