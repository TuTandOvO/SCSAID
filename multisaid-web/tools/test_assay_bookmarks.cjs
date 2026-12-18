'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');

const routes={
    atac:['cicero-fit','coaccessibility','motif-deviations','motif-donors','reference-check',
        'footprints','motif-footprints','differential-footprints','paired-counts','label-transfer'],
    chip:['chromhmm','state-agreement']
};
for(const [kind,ids] of Object.entries(routes)){
    const script=new vm.Script(fs.readFileSync(path.join(__dirname,'../shared_web/assets',kind+'-samples.js'),'utf8'));
    // Exercise only initial routing, before DOMContentLoaded starts the catalog request.
    function resolve(query){
        const location=new URL('https://example.org/assay/'+query);
        const history={state:{id:1},replaceState(state,_,next){
            assert.equal(state,this.state);
            location.href=next.href;
        }};
        const window={addEventListener(){}};
        const document={querySelector:()=>({}),addEventListener(){}};
        script.runInNewContext({window,document,location,history,URL,AbortController});
        return location.search+location.hash;
    }
    test(kind+' retired bookmarks retain catalog filters and dataset selection',()=>{
        for(const id of ids){
            assert.equal(resolve('#'+id),'');
            assert.equal(resolve('?dataset=sample#'+id),'?dataset=sample');
            const option=kind==='atac'?'footprint=motifs':'fit=joint-peaks';
            assert.equal(resolve('?analysis=local&species=human&'+option+'#'+id),'?species=human');
        }
        assert.equal(resolve('?analysis=local'),'');
    });
    test(kind+' database bookmarks still point at the requested panel',()=>{
        for(const link of ['?dataset=sample#genome','?dataset=sample#downstream-paired',
            '?dataset=sample#state-comparison','?study=GSE312129#catalog-search']){
            assert.equal(resolve(link),link);
        }
    });
}
