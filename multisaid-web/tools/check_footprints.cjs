// Point FOOTPRINT_PYTHON at a Python environment with TOBIAS 0.17.5.
'use strict';
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const source=fs.readFileSync(path.join(__dirname,'../shared_web/assets/atac-samples.js'),'utf8');
const {footprintExample,parseFootprint,scoreFootprint}=Function(source.slice(source.indexOf('function footprintExample('),
    source.indexOf('function footprintCalculator('))+';return {footprintExample,parseFootprint,scoreFootprint};')();
const reference=values=>{
    const script=[
        'import numpy as np, sys, tobias',
        'from tobias.utils.signals import tobias_footprint_array',
        'assert tobias.__version__=="0.17.5"',
        'v=np.frombuffer(sys.stdin.buffer.read(),dtype="<f4").astype("float64")',
        'sys.stdout.buffer.write(tobias_footprint_array(v,10,30,20,50)[30:-30].astype("<f4").tobytes())'
    ].join('\n');
    return require('node:child_process').execFileSync(process.env.FOOTPRINT_PYTHON||'python3',['-B','-c',script],
        {input:Buffer.from(values.buffer)});
};
async function verify(){
    const text=footprintExample();
    const example=parseFootprint(text.replaceAll('\n','\r\n'));
    assert.equal(example.start,1030);
    assert.equal(example.values.length,600);
    for (const bad of [text.replace('1000','1001'),text.replace('position0','position1'),text.replace('Synthetic','GRCh38'),
        text.replace('chrExample','=A1'),text.replace('chrExample','chrOther'),text.replace(/\t1000\t[^\n]+/,'\t1000\tNaN'),
        text.replace('\t1000\t','\t1000\t2\t'),text.replace(/\t1000\t[^\n]+/,'\t1000\t1e99'),
        text.split('\n').slice(0,111).join('\n')]) assert.throws(()=>parseFootprint(bad));
    const stop=new AbortController();
    await assert.rejects(scoreFootprint(example.values,stop.signal,()=>stop.abort()),e=>e.name==='AbortError');
    let seed=92108;
    const random=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
    for(const values of [example.values,new Float32Array(111),Float32Array.from({length:112},()=>-1),
        Float32Array.from({length:237},()=>2),...[111,137,500,2051,20060].map(n=>
            Float32Array.from({length:n},()=>random()<0.3?0:(random()-.5)*10**Math.floor(random()*5-2)))]){
        const scores=await scoreFootprint(values,new AbortController().signal,async()=>{});
        const expected=reference(values);
        assert.equal(scores.length,values.length-60);
        assert(Buffer.from(scores.buffer).equals(expected),'Native footprint mismatch at input length '+values.length);
        console.log('PASS',scores.length,'scores bitwise identical to TOBIAS 0.17.5');
    }
}
verify().catch(error=>{console.error(error);process.exitCode=1;});
