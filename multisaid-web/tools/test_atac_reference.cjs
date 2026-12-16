'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {test}=require('node:test'),{gzipSync}=require('node:zlib');
const js=fs.readFileSync(path.join(__dirname,'../shared_web/assets/atac-samples.js'),'utf8');
const src=js.slice(js.indexOf('const referenceLimit='),js.indexOf('function referenceCalculator('));
const {referenceInput:read,referenceDictionary:dict,referenceComparison:compare}=Function(src+
    ';return {referenceInput,referenceDictionary,referenceComparison};')();
const signal=new AbortController().signal;
const asBlob=x=>new Blob([x]);
const sam='@HD\tVN:1.6\n@SQ\tSN:chr1\tLN:21\n@SQ\tSN:chr2\tLN:7\tM5:'+'1'.repeat(32)+'\n';
const fai='chr1\t21\t6\t21\t22\nchr2\t7\t34\t7\t8\n';
const int=x=>{const b=Buffer.alloc(4);b.writeInt32LE(x);return b;};
const bytes=(header=sam,n=21)=>Buffer.concat([Buffer.from('BAM\x01'),int(header.length),Buffer.from(header),int(2),
    int(5),Buffer.from('chr1\0'),int(n),int(5),Buffer.from('chr2\0'),int(7)]);
function bgzf(raw) {
    const gz=gzipSync(raw);gz[3]=4;
    const extra=Buffer.from([6,0,66,67,2,0,0,0]);extra.writeUInt16LE(gz.length+7,6);
    return Buffer.concat([gz.subarray(0,10),extra,gz.subarray(10)]);
}
test('every possible two-block header split preserves names, lengths and checksums',async()=>{
    const b=bytes();
    for (let i=1;i<b.length;i++) {
        const f=new Blob([bgzf(b.subarray(0,i)),bgzf(b.subarray(i)),bgzf(Buffer.alloc(0))]);
        assert.deepEqual(await read(f,'bam',signal),dict(sam,false));
    }
    assert.deepEqual(await read(asBlob(bgzf(bytes(''))),'bam',signal),dict(fai,true));
});
test('reject inconsistent, truncated, corrupt, oversized and non-BGZF input',async()=>{
    const damaged=bgzf(bytes());damaged[damaged.length-8]^=1;
    for(const b of [bgzf(bytes(sam,22)),bgzf(bytes(sam.replace('chr2','chrX'))),damaged,
        bgzf(bytes()).subarray(0,-2),gzipSync(bytes()),bgzf(Buffer.alloc(65537)),bgzf(bytes().subarray(0,20)),
        bgzf(Buffer.concat([Buffer.from('BAM\x01'),int(8388608)])),bgzf(Buffer.from('other'))]){
        await assert.rejects(read(asBlob(b),'bam',signal));
    }
    await assert.rejects(read(asBlob(gzipSync(Buffer.alloc(8388609))),'aliases',signal),/size/);
});
test('dictionary guards prevent duplicate names and unsafe or incomplete inputs',async()=>{
    for (const text of [sam+sam,'@SQ\tLN:1',sam+'not a header','@SQ\tSN:chr1\tSN:chr2\tLN:4',
        '@SQ\tSN:=x\tLN:9','@SQ\tSN:chr1\tLN:7\tM5:abc',fai+fai,'chr1\t30','chr1\t5\t9\t20\t6','chr1\t0\t6\t0\t0','']){
        assert.throws(()=>dict(text,true));
    }
    assert.throws(()=>dict(fai,false));
    assert.deepEqual(await read(asBlob(gzipSync(fai)),'ref',signal),dict(fai,true));
});
test('missing contigs, length conflicts and M5 discrepancies stay distinct',()=>{
    const b=dict(sam,false);
    assert.deepEqual(compare(b,dict(fai,true)).map(r=>r.slice(4,6)),[['Exact','Unavailable'],['Exact','Unavailable']]);
    assert.equal(compare(b,b)[1][5],'Equal');
    const f=dict(sam.replace('LN:21','LN:22').replace('1'.repeat(32),'2'.repeat(32)),true);
    assert.deepEqual(compare(b,f).map(r=>r[4]),['Length differs','M5 differs']);
    const c=dict(fai.replace('chr2','other'),true);
    assert.deepEqual(compare(b,c).map(r=>r[4]),['Exact','Alignment only','Reference only']);
    assert.deepEqual(compare(b,c,'chr2\tother\tgenbank').map(r=>r[4]),['Exact','Alias']);
    for (const s of ['chr1\tother','chr2\tchr1','chr2\tother\nchr2\tx','chr2 other'])
        assert.throws(()=>compare(b,c,s));
});
test('limited reads and cancellation',async()=>{
    const header=asBlob(bgzf(bytes()));
    const file={size:80*1024**3,slice(start,end){assert(end<=65536);return header.slice(start,end);}};
    assert.deepEqual(await read(file,'bam',signal),dict(sam,false));
    const controller=new AbortController();
    const start=read(file,'bam',controller.signal);
    controller.abort();
    await assert.rejects(start,{name:'AbortError'});
});
