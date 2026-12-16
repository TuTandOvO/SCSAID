'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {gzipSync}=require('node:zlib');
const js=fs.readFileSync(path.join(__dirname,'../shared_web/assets/chip-samples.js'),'utf8');
const source=js.slice(js.indexOf('function stateAgreement('),js.indexOf('function renderStateAgreement('));
const {stateAgreement,compareStateMaps,stateMapExample,exportStateAgreement}=Function(source+
    ';return {stateAgreement,compareStateMaps,stateMapExample,exportStateAgreement};')();
const active=new AbortController().signal;
const run=(config,task=active,update=()=>{})=>compareStateMaps(config,task,update);
const bed=s=>new Blob([s.trim().replaceAll(' ','\t')+'\n']);
const config={a:5,b:10,build:'Synthetic',first:[bed('chr1 0 5 E1\nchr1 5 25 E2')],
    second:[bed('chr1 0 10 A\nchr1 10 20 B')],peaks:[bed('chr1 4 5\nchr1 0 5\nchr1 10 11\nchr1 20 25')]};
test('half-open boundaries, ties, repeated peaks, unshared tails and gzip',async()=>{
    const c=await run({...config,second:[new Blob([gzipSync(await config.second[0].text())])]});
    const t=c.scopes[0];
    assert.deepEqual(t.all.counts,[1,0,1,2]);assert.deepEqual(t.peak.counts,[1,0,0,1]);
    assert.deepEqual(t.other.counts,[0,0,1,1]);assert.equal(t.gap,1);assert.equal(c.outside,1);
    assert.equal(t.peak.ari,null);
    const flipped=await run({...config,a:10,b:5,first:config.second,second:config.first});
    assert.deepEqual(flipped.scopes[0].all.counts,[1,1,0,2]);
    assert.equal(flipped.scopes[0].all.ari,t.all.ari);
    const noPeaks=await run({...config,peaks:[]});
    assert(!noPeaks.scopes[0].peak);
    assert.equal((await (await exportStateAgreement(noPeaks,true,active)).text()).trim().split('\n').length,9);
});
test('large exact pair products, degenerate and permuted partitions',()=>{
    assert.equal(stateAgreement([0,31999999,1,0],2,2).ari,1);
    assert.equal(stateAgreement([0,32000000,0,0],2,2).ari,null);
    assert.equal(stateAgreement([1,1,1,1],2,2).ari,-.5);
    assert.equal(stateAgreement([0,0,0,0],2,2).ari,null);
});
// Direct enumeration of all unordered bin pairs, independent of the contingency calculation.
function rand(x,y) {
    let both=0,sameX=0,sameY=0,pairs=0;
    for(let i=0;i<x.length;i++) for(let j=0;j<i;j++) {
        pairs++;sameX+=x[i]===x[j];sameY+=y[i]===y[j];both+=x[i]===x[j]&&y[i]===y[j];
    }
    const d=(sameX+sameY)*pairs-2*sameX*sameY;
    return d?2*(both*pairs-sameX*sameY)/d:null;
}
test('randomized state runs match direct bin pairs and peak unions for 1x, 2x and 3x widths',async()=>{
    let seed=102;
    const draw=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return Math.floor(n*seed/2**32);};
    const segments=(x,w)=>bed(x.map((v,i)=>['chrX',w*i,w*(i+1),'E'+v].join(' ')).join('\n'));
    for (let rep=0;rep<36;rep++) {
        const width=1+rep%3,count=6+draw(16);
        const x=Array.from({length:width*count},()=>draw(4)),ys=Array.from({length:count},()=>draw(3));
        const y=ys.flatMap(v=>Array(width).fill(v));
        const ranges=Array.from({length:4},()=>{const k=draw(5*x.length);return [k,k+1+draw(16)];});
        const hit=x.map((_,i)=>ranges.some(([start,end])=>start<5*(i+1)&&end>5*i));
        const data=await run({...config,b:5*width,first:[segments(x,5)],second:[segments(ys,5*width)],
            peaks:[bed(ranges.map(([a,b])=>'chrX '+a+' '+b).join('\n'))]});
        for(const key of ['all','peak','other']) {
            const select=(_,i)=>key==='all'||hit[i]===(key==='peak');
            const result=data.scopes[0][key];
            assert.equal(result.total,x.filter(select).length);
            assert.equal(result.ari,rand(x.filter(select),y.filter(select)));
        }
    }
});
test('reject gaps, overlaps, duplicate chromosomes, incompatible resolutions, absent and unsafe labels',async()=>{
    for (const invalid of ['chr1 5 25 E1','chr1 0 15 E1\nchr1 10 25 E2','chr1 0 25 =1','chr1 0 25',
        'chr1 0 21 E1','chr2 0 25 X','chr1 0 40 A']) await assert.rejects(run({...config,first:[bed(invalid)]}));
    await assert.rejects(run({...config,b:7}),/multiple/);
    await assert.rejects(run({...config,first:config.first.concat(config.first)}),/continuous/);
    await assert.rejects(run({...config,peaks:[bed('chr2 0 25')]}),/no overlap/);
    await assert.rejects(run({...config,second:[]}),/Choose both/);
    await assert.rejects(run({...config,a:1,b:1,first:[bed('chr1 0 32000001 A')],second:[bed('chr1 0 32000001 B')]}),/32 million/);
});
test('cancellation during a comparison and export',async()=>{
    const controller=new AbortController();
    await assert.rejects(run(stateMapExample(),controller.signal,label=>{
        if(label.includes('Comparing'))controller.abort();
    }),{name:'AbortError'});
    await assert.rejects(exportStateAgreement(await run(config),true,controller.signal),{name:'AbortError'});
});
