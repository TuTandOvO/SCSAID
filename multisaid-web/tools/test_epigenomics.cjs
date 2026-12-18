'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const env={window:{},URLSearchParams};
for(const file of ['epigenomics-tracks.js','epigenomics-browser.js']){
    vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../shared_web/assets',file),'utf8'),env);
}
const api=env.window.EpiBrowser;
const {libraries,sizes,comparisons}=env.window.epigenomicsTracks;
const rows=Object.values(libraries);
const mouse='GSM7295284',contrast='dorsal_Dox_Old';
test('Only verified libraries on the active assembly can be selected',()=>{
    const wg=rows.filter(x=>x.assay==='WGBS'),hist=rows.filter(x=>x.assay!=='WGBS');
    assert.equal(wg.length,26);
    assert.equal(new Set(wg.map(x=>x.study)).size,5);
    assert.equal(hist.length,349);
    assert.equal(new Set(hist.map(x=>x.study)).size,45);
    assert.equal(hist.filter(x=>!x.excluded).length,341);
    assert.equal(hist.filter(x=>x.frip<.01).length,36);
    assert.equal(new Set(hist.map(x=>x.experiment)).size,324);
    assert.equal(api.preferred(mouse),contrast);
    assert.equal(api.preferred(mouse,'dorsal_Old_Young'),'dorsal_Old_Young');
    assert.equal(api.eligible('GSM3633635').length,0);
    assert.match(api.emptyContrast('dorsal_Old_Young'),/1,841,130 tested/);
    assert.match(api.emptyContrast(contrast),/in this interval/);
    for(const c of Object.values(comparisons))assert.equal(c.hyper+c.hypo,c.calls);
});
test('Panning and zooming preserve integer, bounded, assembly-specific coordinates',()=>{
    const chr=api.parse('GRCh38','chr22:2,500-12,500');
    const left=api.shift(chr,'GRCh38',-2,1);
    assert.equal(left.start,0);assert.equal(left.end,10000);
    assert.equal(api.shift(chr,'GRCh38',0,.5,0).start,2500);
    assert.equal(api.shift(chr,'GRCh38',0,.00001).end-api.shift(chr,'GRCh38',0,.00001).start,1);
    const last=api.shift(chr,'GRCh38',99999,100);
    assert.equal(last.end,sizes.GRCh38.chr22);assert.equal(last.end-last.start,200000);
    for(const k of ['chr22:0-1','chr1:4-4','chr1:10-0','chr1:1-200002','chrY:999999999-1000000000']){
        assert.throws(()=>api.parse('GRCm38',k));
    }
});
test('Depth weighting preserves measured zeroes and gaps across uneven bins',()=>{
    const bins=api.histogram([[11,{m:1,depth:5}],[13,{m:2,depth:10}],[14,{m:9,depth:10}],[19,{m:0,depth:5}]],{start:11,end:20},4);
    assert.equal(bins[0].end,13);assert.equal(bins[0].value,.2);
    assert.equal(bins[1].value,.55);assert.equal(bins[1].depth,20);assert.equal(bins[1].covered,2);
    assert.equal(bins[2].value,null);assert.equal(bins[3].value,0);
});
test('DMRs validate pagination, identity, direction, boundaries and release scope',async()=>{
    const region={chrom:'chr3',start:36534999,end:36535001};
    const call={chrom:'chr3',start0:36534000,end0:36535000,delta:'0.296521499245285',q:0.04,call:'TRUE',stable:'TRUE'};
    const next={...call,start0:36535000,end0:36536000,delta:'-0.15'};
    const get=(row=next,override={})=>async url=>{
        const q=new URL(url,'http://example.invalid').searchParams;
        assert.equal(q.get('sample'),mouse);assert.equal(q.get('assembly'),'mm10');
        assert.equal(q.get('locus'),'chr3:36534999-36535001');
        const offset=Number(q.get('offset'));
        return {ok:true,json:()=>({state:'available',offset,total:2,limit:1,rows:[offset?row:call],scope:'public',...override})};
    };
    const read=()=>api.dmrs(mouse,contrast,region);
    env.fetch=get();
    const result=await read();
    assert.equal(result.length,2);
    assert.equal(api.direction(result[0]),'Higher');assert.equal(api.direction(result[1]),'Lower');
    for(const row of [call,{...next,chrom:'chr4'},{...next,q:.1},{...next,start0:36536000,end0:36537000}]){
        env.fetch=get(row);await assert.rejects(read);
    }
    for(const override of [{scope:'private'},{assembly:'hg38'},{contrast:'tail_Old_Young'},{sample:'GSM3633635'},{total:3}]){
        env.fetch=get(next,override);await assert.rejects(read);
    }
    await assert.rejects(()=>api.dmrs('GSM3633635',contrast,region));
});
