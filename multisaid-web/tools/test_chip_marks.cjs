'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
global.window = {};
require('../shared_web/assets/chip-marks.js');
const {partition,read} = window.chipMarks;
test('nested, duplicate and adjacent calls count each covered base once',()=>{
    const pair=[[[1,8],[1,8],[2,4],[8,10],[13,15]],[[3,5],[4,7],[10,12]]];
    assert.deepEqual(partition(pair),{
        spans:[{start:1,end:3,mask:1},{start:3,end:7,mask:3},{start:7,end:10,mask:1},
            {start:10,end:12,mask:2},{start:13,end:15,mask:1}],
        bp:[0,7,2,4],union:13,jaccard:4/13
    });
    assert.equal(partition([[],[]]).jaccard,null);
    assert.equal(partition([[[0,1]],[[1,2]]]).jaccard,0);
    assert.equal(partition([[[0,1]],[[0,1]]]).jaccard,1);
});
test('clip complete pages to the locus and refuse malformed or unbounded pages',async t=>{
    const exp={id:'test',assembly:'GRCh38',peak_type:'narrowPeak',peaks:1000};
    const locus={chrom:'chr1',start:10,end:100};
    const get=()=>read(exp,locus,200,new AbortController().signal);
    const row=i=>({name:'peak_'+String(i).padStart(7,'0'),start0:5,end0:120});
    const first={experiment:'test',assembly:exp.assembly,chrom:locus.chrom,start0:10,end0:100,
        peak_type:exp.peak_type,offset:0,page_size:80,next_offset:80,rows:Array.from({length:80},(_,i)=>row(i))};
    const last={...first,offset:80,next_offset:null,rows:[row(80)]};
    const stub=t.mock.method(global,'fetch',url=>Response.json(url.endsWith('offset=0')?first:last));
    const calls=await get();
    assert.equal(calls.length,81);
    assert.ok(calls.every(([start,end])=>start===10 && end===100));
    for (const change of [{assembly:'other'},{peak_set:'matched_input'},{offset:80},{rows:[]},
        {next_offset:1},{rows:[row(1),row(1)],next_offset:null},{rows:[{...row(1),end0:10}],next_offset:null}]) {
        stub.mock.mockImplementation(()=>Response.json({...first,...change}));
        await assert.rejects(get,/Incomplete/);
    }
    stub.mock.mockImplementation(url=>{
        const offset=Number(new URL(url,'https://example.org').searchParams.get('offset'));
        return Response.json({...first,offset,next_offset:offset+80,rows:first.rows.map((_,i)=>row(i+offset))});
    });
    await assert.rejects(get,/Zoom in/);
});

const dir = process.env.CHIP_EVIDENCE;
test('frozen catalog includes every eligible pair in both directions',{skip:!dir},()=>{
    const catalog=require(process.env.CHIP_CATALOG);
    const studies=new Set(), within=new Set(), peers=new Set();
    let covered=0, directed=0, same=0;
    for(const base of catalog.experiments) {
        const ctx={catalog,experiment:base,studyEvidence:require(dir+'/'+base.study+'.json')};
        const actual=window.chipMarks.compatible(ctx);
        const expected=catalog.experiments.filter(e=>base.study!=='GSE226425' && base.study===e.study &&
            base.species===e.species && base.assembly===e.assembly && base.assay===e.assay && base.id!==e.id);
        assert.deepEqual([...actual.keys()].sort(),expected.map(e=>e.id).sort());
        const equal=expected.filter(e=>base.target===e.target);
        if (equal.length) {
            same+=equal.length;
            within.add(base.study);
            peers.add(base.id);
            for (const exp of equal) {
                assert.equal(exp.method,base.method);
                assert.equal(exp.peak_type,base.peak_type);
                assert.ok(exp.replicates.every(id=>!base.replicates.includes(id)));
            }
        }
        if (actual.size>equal.length) {covered++;directed+=actual.size-equal.length;studies.add(base.study);}
    }
    assert.deepEqual([covered,directed/2,studies.size],[220,1268,24]);
    assert.deepEqual([peers.size,same/2,within.size],[292,852,38]);
});

test('same-mark choices require comparable methods and disjoint verified libraries',{skip:!dir},()=>{
    const catalog=require(process.env.CHIP_CATALOG);
    const studyEvidence=require(dir+'/GSE302477.json');
    const find=id=>catalog.experiments.find(e=>e.replicates.includes(id));
    const experiment=find('GSM9104763'), peer=find('GSM9104766');
    function available(changes={},alter={}) {
        const candidate={...peer,...changes};
        const record={...studyEvidence.experiments[peer.id],...alter};
        const choices=window.chipMarks.compatible({experiment,
            catalog:{...catalog,experiments:[experiment,candidate]},
            studyEvidence:{...studyEvidence,experiments:{...studyEvidence.experiments,[peer.id]:record}}});
        assert.ok(!choices.has(experiment.id));
        return choices.has(peer.id);
    }
    assert.equal(available(),true);
    const libraries=studyEvidence.experiments[experiment.id].libraries;
    assert.equal(available({replicates:experiment.replicates},{libraries}),false);
    for (const change of [{method:'other'},{peak_type:'broadPeak'},{fallback:true},{assembly:'GRCh38'},
        {species:'human'},{study:'other'},{assay:'CUTTAG'},{replicates:[]}]) {
        assert.equal(available(change),false,JSON.stringify(change));
    }
    assert.equal(available({},{libraries:[]}),false);
    assert.equal(available({},{target:'another'}),false);
});
