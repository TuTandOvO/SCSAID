'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const js=fs.readFileSync(path.join(__dirname,'../shared_web/assets/atac-samples.js'),'utf8');
const {pairedCounts,pairedExample,pairedAnalysis,pairedPermutations,pairedRerun,pairedComparisonTSV,comparisonNumber}=Function(
    js.slice(js.indexOf('    const pairedHeader='),js.indexOf('    async function pairedFile('))+
    'return {pairedCounts,pairedExample,pairedAnalysis,pairedPermutations,pairedRerun,pairedComparisonTSV,comparisonNumber};')();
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

test('refit agrees with removing the donor from the input without mutating full statistics',async()=>{
    const full=await fit(demo),snapshot=structuredClone(full);
    const subset=await fit(lines.filter(s=>s.split('\t')[2]!=='D2').join('\n'));
    const result=await pairedRerun(full,'D2',signal,pause,()=>{});
    assert.deepEqual(full,snapshot);
    assert.equal(result.donors,13);
    assert.equal(result.rows.length,12);
    for (const r of result.rows) {
        const fresh=subset.rows.find(s=>s.gene===r.after.gene&&s.region===r.after.region);
        for (const k of ['rho','p','fdr','min','max','stable']) assert.equal(r.after[k],fresh[k]);
        assert.equal(r.before.loo[1],fresh.rho);
        assert.equal(r.delta,fresh.rho-r.before.rho);
        assert.equal(r.crossed,(r.before.fdr<.05)!==(r.after.fdr<.05));
    }
    const controller=new AbortController();
    await assert.rejects(pairedRerun(full,'D2',controller.signal,async()=>controller.abort(),()=>{}),{name:'AbortError'});
    await assert.rejects(pairedRerun(full,'bad',signal,pause,()=>{}),/Choose a donor/);
});
test('recheck eligibility, preserve exclusions and use the new family size',async()=>{
    const table=[lines[0]];
    for(let i=1;i<=10;i++) for(const [name,cuts] of [['keep',i],['rare',i<=8?i:0],
        ['constant',i===1?2:1],['none',0]]) table.push(['G',name,'D'+i,'A',50,i,cuts,1000,1000].join('\t'));
    const result=await pairedRerun(await fit(table.join('\n')),'D1',signal,pause,()=>{});
    const row=id=>result.rows.find(r=>r.before.region===id);
    assert.equal(result.fullSize,3);assert.equal(result.keptSize,1);
    assert.equal(row('keep').after.p,row('keep').after.fdr);
    assert.match(row('rare').after.reason,/eight positive/);
    assert.match(row('constant').after.reason,/Constant/);
    assert.equal(row('none').change,'Excluded in both');
    const tsv=pairedComparisonTSV(result,'local',[row('rare')]).trim().split('\n');
    assert.equal(tsv.length,2);
    assert.deepEqual(tsv[1].split('\t').slice(7,9),['3','1']);
    assert.equal(tsv[1].split('\t')[10],'NA');
    assert.equal(tsv[1].split('\t')[16],'No longer eligible');
    assert.equal(row('rare').crossed,false);
});
test('reruns guard total sample and per-condition sizes',async()=>{
    const small=await fit(lines.slice(0,9).join('\n'));
    await assert.rejects(pairedRerun(small,'D3',signal,pause,()=>{}),/eight donors/);
    const split=await fit(lines.slice(0,12).join('\n'));
    await assert.rejects(pairedRerun(split,'D11',signal,pause,()=>{}),/two donors/);
});
test('rounding near the cutoff preserves the direction of the comparison',()=>{
    assert.equal(comparisonNumber(.049999999,true),'<0.05');
    assert.equal(comparisonNumber(.05,true),'0.05');
    assert.equal(comparisonNumber(.050000001,true),'>0.05');
    assert.equal(comparisonNumber(undefined,true),'NA');
    assert.equal(comparisonNumber(0,true),'0');
});
