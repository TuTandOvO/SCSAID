'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const env={window:{},URL,URLSearchParams,location:{origin:'https://skin-multisaid.com'}};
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
test('A long gene starts at its 5′ end and explicit intervals still respect the 200 kb limit',()=>{
    const gene={chrom:'chrX',start0:31097676,end0:33339609,strand:'-',promoterStart0:33339108,promoterEnd0:33341609};
    const region=overrides=>api.geneRegion('GRCh38',{...gene,...overrides},'gene');
    const minus=region({});
    assert.equal(minus.end,gene.end0+2000);
    assert.equal(minus.start,minus.end-200000);
    assert.equal(minus.partial,true);
    const plus=region({strand:'+'});
    assert.equal(plus.start,gene.start0-2000);
    assert.equal(plus.end,plus.start+200000);
    const edge=region({start0:1000,end0:198000});
    assert.equal(edge.start,0);
    assert.equal(edge.end,200000);
    assert.equal(edge.partial,false);
    assert.equal(region({end0:sizes.GRCh38.chrX}).end,sizes.GRCh38.chrX);
    const promoter=api.geneRegion('GRCh38',gene,'promoter');
    assert.equal(promoter.start,gene.promoterStart0);
    assert.equal(promoter.end,gene.promoterEnd0);
    assert.equal(promoter.partial,false);
    assert.throws(()=>api.parse('GRCh38','chrX:31097676-33339609'),/200 kb/);
});
test('Cross-study links carry compatible histone peers and explicitly disclose omitted libraries',()=>{
    const a={},r={chrom:'chr1',start:825683,end:828573};
    const primary='GSM3020119',other='GSM3020123',held='GSM7074762';
    const link=(first,second,region=r)=>{
        api.link(a,first,'GRCh38',region,'',second);
        const u=new URL(a.href);
        assert.equal(u.origin,env.location.origin);
        assert.equal(u.pathname,'/assays/methylation/');
        assert.equal(u.searchParams.get('assembly'),'GRCh38');
        assert.equal(u.searchParams.get('analysis'),'landscape');
        return u.searchParams;
    };
    const both=link(primary,other);
    assert.equal(both.get('tracks'),primary+','+other);
    assert.equal(both.get('locus'),'chr1:825683-828573');
    assert.equal(link(primary,primary).get('tracks'),primary);
    assert.equal(link(primary,mouse).get('tracks'),primary);
    assert.match(a.textContent,/GSM7295284 unavailable/);
    assert.equal(link(held,other).get('tracks'),other);
    assert.match(a.textContent,/GSM7074762 excluded/);
    assert.equal(link(held,'').get('tracks'),'');
    assert.equal(link(primary,held,{chrom:'chr1',start:400000,end:700000}).get('locus'),'chr1:450000-650000');
    assert.match(a.textContent,/central 200 kb.*excluded/);
    assert.equal(link(mouse,'not-a-library').get('tracks'),'');
    assert.equal(link('GSM3633635','').get('tracks'),'GSM3633635');
});
test('Depth weighting preserves measured zeroes and gaps across uneven bins',()=>{
    const bins=api.histogram([[11,{m:1,depth:5}],[13,{m:2,depth:10}],[14,{m:9,depth:10}],[19,{m:0,depth:5}]],{start:11,end:20},4);
    assert.equal(bins[0].end,13);assert.equal(bins[0].value,.2);
    assert.equal(bins[1].value,.55);assert.equal(bins[1].depth,20);assert.equal(bins[1].covered,2);
    assert.deepEqual(Array.from(bins,b=>[b.m,b.depth,b.value]),[[1,5,.2],[11,20,.55],[0,0,null],[0,5,0]]);
    const single=api.histogram([],{start:999,end:1000},1);
    assert.deepEqual([single[0].covered,single[0].depth,single[0].value],[0,0,null]);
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
