'use strict';
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict'),test=require('node:test');
const js=fs.readFileSync(path.join(__dirname,'../shared_web/assets/chip-samples.js'),'utf8');
const source=js.slice(js.indexOf('function readStateModel('),js.indexOf('function renderSegmentation('));
const {readStateModel,readStateBins,decodeStateBins,stateExample,buildPeakBins}=Function(source+
    ';return {readStateModel,readStateBins,decodeStateBins,stateExample,buildPeakBins};')();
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

const gzip=require('node:zlib').gzipSync;
const bed=s=>new Blob([s]);
const peaks=(files,params={},task=signal)=>buildPeakBins(model,{sample:'S1',chrom:'chr2',size:805,width:200,files,...params},task);
const single=bed('chr2\t0\t1');
test('half-open, nested, duplicate, unsorted BED, gzip narrowPeak, remainder and chromosome filtering',async()=>{
    const a=bed('\uFEFF# header\r\nbrowser position chr2:1-805\r\ntrack name=X\r\nchr2\t800\t805\r\nchr2\t399\t401\r\nchr2\t399\t401\r\nchr2\t400\t600\r\nchr20\t0\t999\r\n');
    const b=bed(gzip('chr2\t0\t200\tid\t0\t.\t1\t-1\t-1\t5\nchr2\t799\t805\tid\t1\t.\t1\t0\t0\t-1'));
    const {table,remainder,summary}=await peaks([a,b]);
    assert.equal(await table.text(),'S1\tchr2\nMarkA\tMarkB\n0\t1\n1\t0\n1\t0\n0\t1\n');
    assert.deepEqual(summary,[{name:'MarkA',present:2,hits:4},{name:'MarkB',present:2,hits:2}]);
    assert.equal(remainder,5);
    assert.equal((await readStateBins(table,model,signal)).missing,0);
});
test('missing chromosome needs explicit confirmation and at least one match',async()=>{
    const other=bed('2\t12\t13');
    await assert.rejects(peaks([single,other]),/MarkB has no peaks/);
    await assert.rejects(peaks([other,other],{allowAbsent:true}),/No file/);
    const {table}=await peaks([single,other],{allowAbsent:true});
    assert.equal(await table.text(),'S1\tchr2\nMarkA\tMarkB\n1\t0\n0\t0\n0\t0\n0\t0\n');
});
test('reject incorrect lengths, invalid BED, missing files and corrupt compression',async()=>{
    for (const params of [{size:10},{size:123.5},{width:0},{width:1,size:2500001},{sample:'X\tY'},{chrom:'chr 2'}])
        await assert.rejects(peaks([single,single],params));
    for(const bad of ['','chr2\t-1\t2','chr2\t5\t5','chr2 3 4','chr2\t0\t810','chr2\t0.5\t1','chr2\t10\t4',
        'chr2\t3','chr2\t0\t1\n#'+'a'.repeat(65536),gzip('chr2\t3\t4').slice(0,-5)])
        await assert.rejects(peaks([bed(bad),single]),/MarkA/);
    await assert.rejects(peaks([single,undefined]),/each model mark/);
});
test('handle split records in a large stream and stop mid-read',async()=>{
    const f=bed('chr2\t131\t247\n'.repeat(40000));
    const result=await peaks([f,single]);
    assert.equal(result.summary[0].hits,40000);
    const ctl=new AbortController();
    const pending=peaks([f,single],{},ctl.signal);
    setTimeout(()=>ctl.abort(),0);
    await assert.rejects(pending,{name:'AbortError'});
});

const {fitStateModel,stateModelText}=Function(source+';return {fitStateModel,stateModelText};')();
const tables=[[[0,0],[0,0],[2,1],[2,2]],[[1,1],[1,1],[0,0]]];
const chromosome=(rows,i,sample='Demo',marks='A\tB')=>new Blob([
    sample+'\tchr'+i+'\n'+marks+'\n'+rows.map(row=>row.join('\t')).join('\n')+'\n']);
const files=tables.map((t,i)=>chromosome(t,i));
const train=(input=files,n=2,limit=1)=>fitStateModel(input,n,limit,200,signal,async()=>{},()=>{});
test('training matches exact path sums, separating chromosomes and omitting unmeasured bits',async()=>{
    checkExact(tables,await train());
    const a=await train(files,2,30),b=await train([...files].reverse(),2,30);
    assert.deepEqual(a.trace,b.trace);
    assert(a.trace.every((v,i)=>!i||v>=a.trace[i-1]-1e-10));
    const parsed=readStateModel(stateModelText(a.model,a.trace));
    for(const k of ['initial','transitions','emissions']) assert.deepEqual(parsed[k],a.model[k]);
});
test('training validates units and limits, rejects ambiguous inputs and can be cancelled',async()=>{
    for(const [input,error] of [
        [[],/chromosome tables/],[[...files,files[0]],/Duplicate/],
        [[files[0],chromosome(tables[1],1,'Other')],/one sample/],
        [[files[0],chromosome(tables[1],1,'Demo','B\tA')],/order/],
        [[chromosome(tables[1],1,'Demo','A\tA')],/unique/],
        [[chromosome([[1,2],[0,2]],0)],/unmeasured/],
        [[chromosome([[1,1],[1,1]],0)],/distinct/],
        [[chromosome([[1,1]],0)],/adjacent/],
        [[chromosome([[1,1],[3,0]],0)],/0.*1.*2/]
    ]) await assert.rejects(train(input),error);
    for(const args of [[1,1],[13,1],[3,0],[2,101],[2.5,1]]) await assert.rejects(train(files,...args),/iterations/);
    const ctl=new AbortController();
    await assert.rejects(fitStateModel(files,2,5,200,ctl.signal,async()=>{},i=>{if(i===1)ctl.abort();}),{name:'AbortError'});
});

const {peakTrainingTables}=Function(source+';return {peakTrainingTables};')();
const blob=s=>new Blob([s]);
const trainingPeaks={sample:'Demo',sizes:blob('chr1\t601\nchr2\t800\n'),names:['A','B'],
    files:[blob('chr1\t200\t400\nchr1\t200\t400\nchr2\t399\t401\nchr1\t600\t601\n'),
        blob('chr2\t1\t800\nchr1\t399\t600\n')]};
const generate=(changes={},task=signal)=>peakTrainingTables({...trainingPeaks,...changes},200,3,2,task,()=>{});
test('peak training preserves chromosome boundaries with duplicates, overlaps and terminal fragments',async()=>{
    const bins=await generate();
    assert.equal(await bins.get('chr1').table.text(),'Demo\tchr1\nA\tB\n0\t0\n1\t1\n0\t1\n');
    assert.equal(await bins.get('chr2').table.text(),'Demo\tchr2\nA\tB\n0\t1\n1\t1\n1\t1\n0\t1\n');
    assert.equal(bins.get('chr1').remainder,1);
});
test('peak training rejects ambiguous names, incomplete lengths, unsupported sizes and silent absence',async()=>{
    for(const [change,re] of [
        [{sample:'bad sample'},/sample name/],[{names:['A','A']},/unique mark/],
        [{sizes:blob('chr1\t600\nchr1\t600')},/Duplicate/],[{sizes:blob('chr1\t100')},/two tab/],
        [{sizes:blob('chr1\t601')},/Missing length/],[{sizes:blob('chr1\t500\nchr2\t800')},/exceeds/],
        [{sizes:blob('chr1\t2000000000')},/limit exceeded/],[{files:[]},/each mark/],
        [{files:[blob('chr1\t600\t601'),trainingPeaks.files[1]],allowAbsent:true},/across/],
        [{files:[blob('chr1\t0\t1'),trainingPeaks.files[1]]},/confirm absence/]
    ]) await assert.rejects(generate(change),re);
    const ctrl=new AbortController();ctrl.abort();
    await assert.rejects(generate({},ctrl.signal),{name:'AbortError'});
});

function checkExact(tables,fit) {
    const close=(x,y)=>assert(Math.abs(x-y)<1e-10,x+' versus '+y);
    const initial=[0,0],transition=[0,0,0,0],emission=Array(8).fill(0);
    function likelihood(pi,trans,emit,collect) {
        let log=0;
        for(const obs of tables) {
            const paths=Array.from({length:2**obs.length},(_,p)=>{
                const states=obs.map((_,t)=>(p>>t)&1);
                let prob=pi[states[0]];
                states.forEach((s,t)=>{
                    if(t) prob*=trans[2*states[t-1]+s];
                    obs[t].forEach((bit,j)=>{if(bit!==2) prob*=emit[4*s+2*j+bit];});
                });
                return {states,prob};
            });
            const sum=paths.reduce((a,b)=>a+b.prob,0);
            log+=Math.log(sum);
            if(collect) for(const {states,prob} of paths) {
                const w=prob/sum;
                initial[states[0]]+=w;
                states.forEach((s,t)=>{
                    if(t) transition[2*states[t-1]+s]+=w;
                    obs[t].forEach((bit,j)=>{if(bit!==2) emission[4*s+2*j+bit]+=w;});
                });
            }
        }
        return log;
    }
    const {model:m,trace}=fit;
    close(trace[0],likelihood([.5,.5],[.9,.1,.1,.9],[.9,.1,.9,.1,.1,.9,.1,.9],true));
    for(const [counts,values] of [[initial,m.initial],[transition,m.transitions],[emission,m.emissions]]) {
        for(let i=0;i<counts.length;i+=2) {
            const sum=counts[i]+counts[i+1]+2e-12;
            for(const k of [i,i+1]) {
                counts[k]=(counts[k]+1e-12)/sum;
                close(values[k],counts[k]);
            }
        }
    }
    close(trace[1],likelihood(initial,transition,emission,false));
}

// The same two emission seeds as the single-sample enumeration, with a reversed second sample.
const {jointExample,compareJointStates,jointStateText}=Function(source+';return {jointExample,compareJointStates,jointStateText};')();
const sharedFit=(input,n=2,limit=1,active=signal)=>fitStateModel(input,n,limit,200,active,async()=>{},()=>{},true);
const otherFiles=tables.map((t,i)=>chromosome(t.slice().reverse(),i,'Other'));
test('shared model treats each sample and chromosome as an independent sequence',async()=>{
    const input=[...files,...otherFiles];
    const joint=await sharedFit(input);
    const again=await sharedFit(input.slice().reverse());
    assert.equal(stateModelText(joint.model,joint.trace),stateModelText(again.model,again.trace));
    const expected=await train([...tables,...tables.map(t=>t.slice().reverse())].map((t,i)=>chromosome(t,i)));
    assert.equal(stateModelText(joint.model,joint.trace),stateModelText(expected.model,expected.trace));
    checkExact([...tables,...tables.map(t=>t.slice().reverse())],joint);
});
test('shared fit rejects incompatible panels or a missing sample',async()=>{
    for(const [input,err] of [
        [files,/at least two/],
        [[...files,...otherFiles,files[1]],/Duplicate/],
        [[...files,otherFiles[0]],/same chromosomes/],
        [[files[0],chromosome(tables[1],0,'Other')],/Bin counts/],
        [[files[0],chromosome(tables[0],0,'Other','B\tA')],/order/],
        [[files[0],chromosome(tables[0].map(t=>[2,t[1]]),0,'Other')],/measured bins/]
    ]) await assert.rejects(sharedFit(input),err);
});
test('joint counts exclude incomplete observations, keep zeros, respect orientation and cancellation',async()=>{
    const fit=await sharedFit(jointExample().map(t=>new Blob([t])),3,7);
    const run=(a,b,s=signal)=>compareJointStates(fit,a,b,s,async()=>{});
    for (const [a,b] of [['SampleA','SampleB'],['SampleC','SampleB'],['SampleA','SampleC']]) {
        const x=await run(a,b),y=await run(b,a);
        assert.equal(x.totals.measured+x.totals.omitted,480);
        assert(x.totals.omitted>0&&x.totals.same>0&&x.totals.same<x.totals.measured);
        for(let i=0;i<9;i++)assert.equal(x.totals.counts[i],y.totals.counts[i%3*3+Math.floor(i/3)]);
        assert.equal(jointStateText({...fit,build:'Synthetic',source:'synthetic',bin:200},x).trim().split('\n').length,19);
    }
    await assert.rejects(run('SampleA','SampleA'),/different/);
    const ctl=new AbortController();
    await assert.rejects(compareJointStates(fit,'SampleA','SampleB',ctl.signal,async()=>ctl.abort()),{name:'AbortError'});
    const none=await sharedFit([chromosome([[1,2],[2,0]],0,'S1'),chromosome([[1,0],[1,1]],0,'S2')]);
    const x=await compareJointStates(none,'S1','S2',signal,async()=>{});
    assert.equal(x.totals.measured,0);
    assert.equal(x.totals.omitted,2);
});

const {preparePeakSamples,jointPeakExample}=Function(source+';return {preparePeakSamples,jointPeakExample};')();
test('joint peak binning preserves sample identity, fractions and ordering',async()=>{
    const input=jointPeakExample();
    const generated=await preparePeakSamples(input,200,3,5,signal,()=>{});
    const tables=[];
    for(const [sample,entries] of generated) {
        const single=await peakTrainingTables({...input,...input.samples.find(s=>s.sample===sample)},200,3,5,signal,()=>{});
        for(const [chrom,entry] of entries){
            tables.push(entry.table);
            assert.deepEqual(entry.summary,single.get(chrom).summary);
            assert.equal(await entry.table.text(),await single.get(chrom).table.text());
            assert.equal(entry.remainder,chrom==='chrExample'?15:0);
        }
    }
    const fit=await sharedFit(tables,3,5),again=await sharedFit(tables.reverse(),3,5);
    assert.equal(fit.size,1440);
    assert.equal(stateModelText(fit.model,fit.trace),stateModelText(again.model,again.trace));
});
test('joint peak validation checks pooled limits and never infers missing marks',async()=>{
    const input=jointPeakExample();
    const prepare=options=>preparePeakSamples({...input,...options},200,3,5,signal,()=>{});
    const [a,b]=input.samples;
    for(const [options,re] of [
        [{samples:[a,a]},/unique sample/],
        [{samples:[a,{...b,files:[b.files[0],undefined]}]},/SampleB needs/],
        [{samples:[a,{...b,files:[blob('chrExample\t0\t5'),b.files[1]]}]},/SampleB .*MarkA .*chrSecond/],
        [{sizes:blob('chr1\t400000000\nchr2\t400000000\nchr3\t400000000')},/limit exceeded/],
        [{sizes:blob(Array.from({length:22},(_,i)=>'chr'+i+'\t500').join('\n'))},/limit exceeded/],
    ])await assert.rejects(prepare(options),re);
    const ac=new AbortController();
    await assert.rejects(preparePeakSamples(input,200,3,5,ac.signal,name=>{
        if(name.startsWith('SampleB'))ac.abort();
    }),{name:'AbortError'});
});
