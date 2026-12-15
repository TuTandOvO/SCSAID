// FOOTPRINT_PYTHON must provide numpy and TOBIAS 0.17.5.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const source=fs.readFileSync(path.join(__dirname,'../shared_web/assets/atac-samples.js'),'utf8');
const {cohortExample,parseCohort,differentialScores,donorAssignments}=Function(
    source.slice(source.indexOf('    function footprintExample('),source.indexOf('    function footprintCalculator('))+
    source.slice(source.indexOf('    function cohortExample('),source.indexOf('    function differentialFootprints('))+
    'return {cohortExample,parseCohort,differentialScores,donorAssignments};')();
function reference(input) {
    return JSON.parse(execFileSync(process.env.FOOTPRINT_PYTHON||'python3',
        ['-B',path.join(__dirname,'reference_differential_footprints.py')],{input,encoding:'utf8',maxBuffer:24*1024**2}));
}
function fixture(n,k,width,zero=false) {
    const lines=['donor\tgroup\tassembly\tchrom\tposition0\tcorrected'];
    for(let i=0;i<width;i++){
        for(let d=n-1;d>=0;d--){
            const v=zero?0:(Math.sin(i+d)*0.6+Math.cos(0.1*i-0.2*d)*(d<k?0.2:2.1));
            lines.push(['donor_'+d,d<k?'before':'control','GRCh38','chr3',i,v].join('\t'));
        }
    }
    return lines.join('\n')+'\n';
}
module.exports={reference,fixture};
async function test() {
    const empty=fixture(4,2,111,true);
    const sample=cohortExample();
    assert.equal(parseCohort('\uFEFF'+sample.replaceAll('\n','\r\n')).donors.length,10);
    const rows=sample.trim().split('\n');
    for(const bad of [sample.replace('donor','subject'),sample.replace('D1','+D1'),sample.replace('\tA\t','\tB\t'),
        sample.replaceAll('\tB\t','\tA\t'),sample.replace('Synthetic','GRCh38'),
        sample.replace('chrExample','chr1'),sample.replace('1000','1001'),sample.replace(/\t1000\t[^\n]+/,'\t1000\tNA'),
        rows.slice(0,-1).join('\n'),sample+rows[1],sample.replaceAll('D10\tB','D10\tC'),
        fixture(5,1,150),fixture(4,2,110),fixture(4,2,2061),fixture(65,20,145),
        sample.replaceAll('D1\tA\tSynthetic\tchrExample','D1\tA\tSynthetic\tchr3')]) assert.throws(()=>parseCohort(bad));
    for(const [n,k,count] of [[4,2,6],[8,3,56],[14,4,1001],[16,8,12870]]){
        const combos=new Set();
        for(const ids of donorAssignments(n,k,true)) {
            assert.equal(new Set(ids).size,k);
            combos.add(ids.join(','));
        }
        assert.equal(combos.size,count);
    }
    const passthrough=async()=>{};
    for(const input of [sample,empty,fixture(5,3,211),fixture(8,3,681),fixture(14,10,240),fixture(18,9,204),fixture(21,5,195),fixture(64,2,111),fixture(64,32,2060)]){
        const data=await differentialScores(input,new AbortController().signal,passthrough,()=>{});
        const r=reference(input);
        assert.equal(data.exact,r.exact);assert.equal(data.draws,r.draws);
        assert.deepEqual(data.groups,r.labels);assert.deepEqual(data.sizes,r.sizes);
        for(const [i,d] of data.donors.entries()){
            assert.equal(d.id,r.ids[i]);
            assert.deepEqual([...d.scores],r.scores[i]);
        }
        for(const [i,diff] of data.difference.entries()){
            assert.equal(diff,r.delta[i]);assert.equal(data.p[i],r.p[i]);assert.equal(data.adjusted[i],r.adjusted[i]);
            assert(data.p[i]>0 && data.adjusted[i]>=data.p[i] && data.adjusted[i]<=1);
            if(input===empty) assert.equal(data.p[i],1);
        }
        console.log('PASS',r.sizes,'donors',r.delta.length,'positions',r.draws,r.exact?'exact':'sampled','assignments');
    }
    const cancel=new AbortController();
    await assert.rejects(differentialScores(sample,cancel.signal,passthrough,(label)=>{
        if(label.startsWith('Testing')) cancel.abort();
    }),e=>e.name==='AbortError');
    console.log('PASS malformed cohorts, ties, cancellation and 64 donors × 2,000 tested positions');
}
if(require.main===module) test().catch(e=>{console.error(e);process.exitCode=1;});
