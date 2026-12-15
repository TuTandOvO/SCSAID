// Given a verified WT1 project and native ChromHMM binary inputs, compare all 43,098,009 bins.
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const [root,inputs]=process.argv.slice(2);
const script=fs.readFileSync(path.join(__dirname,'../shared_web/assets/chip-samples.js'),'utf8');
const src=script.slice(script.indexOf('function readStateModel('),script.indexOf('function renderSegmentation('));
const {readStateModel,readStateBins,decodeStateBins}=Function(src+';return {readStateModel,readStateBins,decodeStateBins}')();
function verified(p,sha) {
    const data=fs.readFileSync(p);
    assert.equal(crypto.createHash('sha256').update(data).digest('hex'),sha);
    return data.toString();
}
(async()=>{
    const report=JSON.parse(verified(path.join(root,'readback.json'),'563d6ea5da0c01f8e58509f671eadf49cb52a9c7c6f7a21278abec61465fbf99'));
    const signal=new AbortController().signal;
    let total=0;
    for (const item of report.models) {
        const {states,width}=item;
        const base=path.join(root,'model-'+states+'-'+width,'model');
        const model=readStateModel(verified(path.join(base,'model_'+states+'.txt'),item.model_sha256));
        const bed=verified(path.join(base,'WT1_'+states+'_segments.bed'),item.segments_sha256);
        const refs=new Map();
        for(const line of bed.trim().split('\n')){
            const [chrom,a,b,state]=line.split('\t');
            if(!refs.has(chrom))refs.set(chrom,[]);
            refs.get(chrom).push([Number(a),Number(b),state]);
        }
        assert.equal(refs.size,19);
        let bins=0,count=0;
        for (const [chrom,lines] of refs) {
            const data=await readStateBins(await fs.openAsBlob(path.join(inputs,'bin'+width,'WT1_'+chrom+'_binary.txt')),model,signal);
            assert.equal(data.sample,'WT1');
            assert.equal(data.chrom,chrom);
            const result=await decodeStateBins(model,data,signal,async()=>{});
            assert.equal(result.boundaries.length,lines.length+1);
            let end=0;
            for(const [i,[a,b,state]] of lines.entries()){
                assert.equal(a,end);
                assert.equal(result.boundaries[i]*width,a);
                assert.equal(result.boundaries[i+1]*width,b);
                for(let j=a/width;j<b/width;j++){
                    assert.equal(result.labels[j],Number(state.slice(1)));
                    assert(result.confidence[j]>=1/states-1e-12 && result.confidence[j]<=1);
                }
                end=b;
            }
            assert.equal(end,result.labels.length*width);
            count+=lines.length;bins+=result.labels.length;
        }
        assert.equal(bins,item.bins);
        total+=bins;
        console.log('PASS',states,'states',width,'bp',bins,'bins',count,'segments');
    }
    assert.equal(total,43098009);
    console.log('Verified',total,'labels across 4 models.');
})().catch(error=>{console.error(error);process.exitCode=1;});
