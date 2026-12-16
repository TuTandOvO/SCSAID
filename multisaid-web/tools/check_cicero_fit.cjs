const fs=require('node:fs'),assert=require('node:assert/strict');
const key=(x,y)=>[x,y].sort().join('\t');
function verify(data, reference) {
    // Native Cicero names are inclusive. The archived references use BED coordinates.
    const bed=s=>s.replace(/^([^_]+)_(\d+)_(\d+)$/,(_,chr,start,end)=>chr+':'+(start-1)+'-'+end);
    const map=new Map();
    for(const line of reference.trim().split('\n').slice(1)) {
        const [x,y,r]=line.split('\t');
        const id=key(bed(x),bed(y)),value=r==='NA'?null:+r;
        if (map.has(id)) {
            const previous=map.get(id);
            if (previous===null || value===null) assert.equal(previous,value);
            else {
                assert.equal(Math.sign(previous),Math.sign(value));
                assert(Math.abs(previous-value)<1e-12,'asymmetric reference scores');
            }
        }
        map.set(id,value);
    }
    let diff=0,missing=0,zeros=0,bad=0;
    assert.equal(data.rows.length,map.size);
    for(const {a,b,score} of data.rows) {
        const k=key(bed(a),bed(b));
        assert(map.has(k));
        const ref=map.get(k);
        map.delete(k);
        if ((score===null)!==(ref===null)||(score===0)!==(ref===0)) bad++;
        if (ref===null) missing++;
        if (ref===0) zeros++;
        diff=Math.max(diff,Math.abs(score-ref));
    }
    assert.equal(map.size,0);
    console.log(data.windows,'windows',data.rows.length,'pairs',missing,'missing',zeros,'zeros',bad,'category differences',diff,'maximum error');
    assert.equal(bad,0);
    assert(diff<1e-8);
}
const js=fs.readFileSync(require('node:path').join(__dirname,'../shared_web/assets/atac-samples.js'),'utf8');
const start=js.indexOf('async function fitCiceroWindow('),end=js.indexOf('function ciceroFitting(');
assert(start>0&&end>start);
const {fitCiceroFile,ciceroExample,ciceroWriter}=Function(js.slice(start,end)+';return {fitCiceroFile,ciceroExample,ciceroWriter};')();
async function check() {
    const run=text=>fitCiceroFile(new Blob([text]),()=>{});
    const input=ciceroExample(), data=await run(input);
    assert(data.rows.length>20 && data.windows>1);
    const small='cicero-v1\tGRCh38\t3\t2000\t2\t0\npeak\taggregates\n';
    const peaks='chr1_101_200\t1:1,2:2,3:3\nchr1_600_620\t1:3,2:2,3:1\n';
    const model=await run(small+peaks);
    assert.equal(model.windows,1);
    assert(Math.abs(model.rows[0].score+1/1.0001)<1e-12);
    const split=await run(small.replace('\t0\n','\t100\n')+peaks.replace('600_620','1600_1620'));
    assert.equal(split.rows[0].score,0);
    for (const [text,err] of [[small+peaks.replace('600_620','101_200'),/coordinates/],
        [small+peaks.replace('2:2','1:2'),/indices/],[small+peaks.replace('2:2','2:NaN'),/indices/],
        [small+peaks.replaceAll(',3:3','').replaceAll(',3:1',''),/empty/],
        [small+peaks.replace('chr1_101','chr23_101'),/coordinates/],
        [small+peaks.replace('101_200','1_1'),/eligible/],
        [small+peaks+'chr1_701_800\t1:1\n',/eligible/],
        [input.replace('GRCh38','GRCm37'),/header/],[input.replace('500000','500001'),/window/],
        [input.replace('0.42','-0.42'),/header/],[input.replace('0.42','1e999'),/penalty/]]) {
        await assert.rejects(run(text),err);
    }
    const stop=new AbortController();
    await assert.rejects(fitCiceroFile(new Blob([input]),()=>stop.abort(),stop.signal),{name:'AbortError'});
    console.log('PASS analytic covariance, zero, boundaries, filtering, malformed inputs, cancellation');
    if(process.argv.length===4) {
        const result=await fitCiceroFile(await fs.openAsBlob(process.argv[2]),()=>{});
        verify(result,fs.readFileSync(process.argv[3],'utf8'));
    }
}
check().catch(e=>{console.error(e);process.exitCode=1;});
