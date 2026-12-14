'use strict';
const assert=require('node:assert/strict');
const {compatible,validate,exportText}=require('../shared_web/assets/chip-aligned.js');
function context() {
    const catalog={archive:'chip-cut-v1.0.0-20260919',mode:'archive_evidence_only',summary:{public_status:'HOLD'},experiments:[]};
    const studyEvidence={source:{release:catalog.archive},study:'GSE1',experiments:{}};
    for(const key of [1,2]) {
        const gsm='GSM'+key,id='experiment'+key;
        const exp={id,study:'GSE1',species:'human',assembly:'GRCh38',assay:'CHIP',target:'H3K27ac',replicates:[gsm]};
        catalog.experiments.push(exp);
        studyEvidence.experiments[id]={...exp,group:'groupA',libraries:[{gsm,layout:'SINGLE',countUnit:'reads'}]};
    }
    return {catalog,studyEvidence,experiment:catalog.experiments[0]};
}
for(const key of ['species','assembly','assay','target','study','replicates','id']) {
    const ctx=context();
    ctx.catalog.experiments[1][key]='unrelated';
    assert.equal(compatible(ctx,'GSM1').has('GSM2'),false,key);
}
for(const key of ['assembly','target','study','group','layout','countUnit','gsm']) {
    const ctx=context(),record=ctx.studyEvidence.experiments.experiment2;
    (key in record ? record : record.libraries[0])[key]='bad';
    assert.equal(compatible(ctx,'GSM1').has('GSM2'),false,key);
}
const mixed=context();
mixed.catalog.experiments.push({...mixed.catalog.experiments[1]});
assert.equal(compatible(mixed,'GSM1').has('GSM2'),false);
const locus={chrom:'chr1',start:0,end:2};
const bins=[{start:0,end:1,covered:1,value:0},{start:1,end:2,covered:0,value:null}];
validate(bins,locus);
for(const change of [{covered:2},{covered:0},{start:1},{end:2},{value:Infinity},{value:NaN},{value:-1},{value:null}]) {
    assert.throws(()=>validate([{...bins[0],...change},bins[1]],locus));
}
assert.throws(()=>validate([bins[0]],locus));
const pair=Array.from(compatible(context(),'GSM1').values(),entry=>({...entry,bins}));
const txt=exportText(pair,locus);
assert.equal(pair.length,2);
assert.match(txt,/GSM1\t1\t0\texperiment2\tGSM2\t1\t0/);
assert.match(txt,/GSM1\t0\tNA\texperiment2\tGSM2\t0\tNA/);
console.log('PASS library scope, duplicate and incompatible peers, bounds, coverage, missing versus measured zero.');
