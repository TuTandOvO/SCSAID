'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const js=fs.readFileSync(path.join(__dirname,'../shared_web/assets/atac-samples.js'),'utf8');
const {pairedCounts,pairedExample,pairedAnalysis,pairedPermutations}=Function(
    js.slice(js.indexOf('    const pairedHeader='),js.indexOf('    async function pairedFile('))+
    'return {pairedCounts,pairedExample,pairedAnalysis,pairedPermutations};')();
const signal=new AbortController().signal,pause=async()=>{};
const demo=pairedExample(),lines=demo.trimEnd().split('\n');
const fit=text=>pairedAnalysis(text,signal,pause,()=>{});
const parse=text=>pairedCounts(text,signal,pause);
const edit=(row,col,value)=>lines.map((s,i)=>i===row?s.split('\t').map((v,j)=>j===col?value:v).join('\t'):s).join('\n');
test('complete panels, ties, deterministic conditional permutations and omission coverage',async()=>{
    const first=await fit(demo);
    assert.equal(first.rows.length,12);
    assert.deepEqual(await fit('\uFEFF'+demo.replaceAll('\n','\r\n')),first);
    assert(first.rows.every(r=>r.loo.length===14&&r.fdr>=r.p&&r.fdr<=1));
    const permutations=await pairedPermutations(first.blocks,14,signal,pause);
    for(let i=0;i<permutations.length;i+=14) {
        const row=permutations.subarray(i,i+14);
        assert.equal(new Set(row).size,14);
        assert(row.every((j,k)=>first.donors[j].condition===first.donors[k].condition));
    }
});
test('invalid count, donor, condition and assay fields cannot silently enter a fit',async()=>{
    for(const [input,re] of [[edit(1,0,'=formula'),/identifiers/],[edit(1,3,'C'),/condition/],
        [edit(1,4,'0'),/whole counts/],[edit(1,5,'1.5'),/whole counts/],[edit(1,6,'99999999'),/whole counts/],
        [edit(1,7,'0'),/whole counts/],[edit(1,8,'9007199254740992'),/whole counts/],
        [edit(1,5,'99'),/RNA count/],[edit(1,8,'98989'),/totals/],
        [demo+lines[1],/Duplicate/],[lines.slice(0,8).join('\n'),/eight/],
        [lines.slice(0,11).join('\n'),/two independent/],
        [lines.slice(0,-1).join('\n'),/per donor/]]) await assert.rejects(parse(input),re);
});
test('zero values, constant ranks, undefined omissions and cancellation',async()=>{
    const input=[lines[0]];
    for(let i=0;i<10;i++) for (let j=0;j<3;j++) input.push(
        ['G','R'+j,'d'+i,'A',10,i+1,j===0?1:j===1?0:i===9?2:1,1000,2000].join('\t'));
    const result=await fit(input.join('\n'));
    assert.equal(result.excluded.length,2);
    assert.equal(result.rows[0].loo[9],null);assert.equal(result.rows[0].stable,false);
    assert.equal(result.rows[0].fdr,result.rows[0].p);
    const ctl=new AbortController();
    await assert.rejects(pairedAnalysis(demo,ctl.signal,async()=>ctl.abort(),()=>{}),{name:'AbortError'});
});
