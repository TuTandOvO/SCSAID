// node spatial/test_tangram.cjs [directory of public *-overview-map.json files]
// The default uses the checked, sparse public data and synthetic coordinates for
// unscored spots. Supplying maps also verifies all 61 original axes and full TSV hashes.
'use strict';
const assert = require('node:assert/strict');
const {createHash, webcrypto} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
if (!globalThis.crypto) globalThis.crypto = webcrypto;
global.window = {};
for (const part of ['author-regions','author-labels','tangram-data','tangram']) {
    require(path.join(__dirname,'../shared_web/assets/spatial-' + part + '.js'));
}
const sha = text => createHash('sha256').update(text).digest('hex');
const maps = process.argv[2];
const sections = window.STAuthorRegionData.studies.GSE206391.sections;
const data = window.STTangramData;
const section = window.STTangram.section;
const version = 'st_scientific_review_20261202_01';
const groups = ['tangram-apc','tangram-lymphoid','tangram-dermal','tangram-epidermal'];
const labels = ['APCs','Lymphoid & Mast','Dermal non-immune','Epidermal non-immune'];
const header = ['dataset','geo_sample','author_sample','spot','pixel_x','pixel_y','transcript','location_sheet',
    'weights_sheet','source_point','transcript_count','weight_apcs','weight_lymphoid_and_mast',
    'weight_dermal_nonimmune','weight_epidermal_nonimmune','source_doi','map_version'];

// Independent Source Data worksheet comparison, in native order. The first
// digest covers the measured rows (including the exact numeric strings), the
// second all 17 TSV fields on the complete original axis, including blanks.
const expected = {
    'human:GSE206391:P16357_1020_20': {
        gsm:'GSM6252934', gene:'IFNG', sheets:['4A','4C'], size:979, scored:31, transcripts:49, labeled:29,
        measured:'13341bfa8a1a94e449fd29f7e257126be36144a72e5bef53e4e01b77c82c2e30',
        full:'af5f5127247787de960efeedca5f0942b55b147333ad543beac3e03a5534d4a6'
    },
    'human:GSE206391:P16357_1003_7': {
        gsm:'GSM6252917', gene:'IL13', sheets:['4D','4F'], size:521, scored:2, transcripts:2, labeled:0,
        measured:'da0243b5ddd6d8da34ce3a85d14db8494d7424a0acf9a8d0eafb80f276723c63',
        full:'b04473122b2787b85039f4f32e1d51d8d86e3d1900517b5f03c17fb377dfff45'
    },
    'human:GSE206391:P15509_1004_4': {
        gsm:'GSM6252914', gene:'IL17A', sheets:['4G','4I'], size:752, scored:27, transcripts:35, labeled:17,
        measured:'146022e28a4fee645ee289a80b547b6cbedb64e560f032c5050f902df782d703',
        full:'044234cc23fa3a3c2e8214fe3c80122bdbe84f1b46ef9dd374135e9b3a2045b8'
    }
};

function axis(dataset, meta) {
    if (maps) return JSON.parse(fs.readFileSync(path.join(maps,dataset.replaceAll(':','_')+'-overview-map.json'),'utf8'));
    const ids = Array.from({length:meta.codes.length}, (_,i) => 'unscored-' + i);
    const x = ids.map((_,i) => i), y = ids.map((_,i) => i+100);
    for (const [i,id,px,py] of data[dataset]?.rows || []) {
        ids[i] = id;
        x[i] = px;
        y[i] = py;
    }
    return {dataset,axis_key:meta.axis,version,kind:'points',unit:'source_pixel_coordinates',
        access:'public',public_admission:'public',ids,x,y};
}

function verify(map, regions, table, spec) {
    const {dataset,ids,x,y} = map;
    const sample = dataset.split(':')[2].replace(/_\d+$/, '');
    assert.ok(table,dataset);
    assert.equal(regions.sample,sample);
    assert.equal(regions.gsm,spec.gsm);
    assert.equal(map.version,version);
    assert.equal(ids.length,spec.size);
    assert.equal(table.bySpot.size,spec.scored);
    assert.deepEqual(Object.keys(table.layers), groups);
    const layers = groups.map((key,col) => {
        const layer = table.layers[key];
        assert.equal(layer.group,col);
        assert.equal(layer.title,labels[col]+' · Tangram');
        assert.equal(layer.values.length,spec.size);
        return layer.values;
    });
    const tsv = table.tsv();
    const lines = tsv.split('\n');
    assert.equal(lines.pop(),'');
    assert.deepEqual(lines.shift().split('\t'),header);
    assert.equal(lines.length,spec.size);
    const points = new Map(data[dataset].rows.map(([i,...row],point) => [i,{row,point}]));
    const measured = [];
    let total = 0, labeled = 0;
    lines.forEach((line,i) => {
        const row = line.split('\t');
        const item = points.get(i);
        const raw = item?.row.slice(4);
        const fields = item ? [String(item.point),String(item.row[3]),...raw] : Array(6).fill('');
        assert.deepEqual(row,[dataset,spec.gsm,sample,ids[i],String(x[i]),String(y[i]),spec.gene,...spec.sheets,
            ...fields,'10.1038/s41467-022-35319-w',version], dataset + ' TSV row ' + i);
        for (const [col,values] of layers.entries()) {
            assert.equal(values[i],item ? Number(raw[col]) : null,dataset + ' ' + i + ' ' + groups[col]);
        }
        if (!item) {
            assert.equal(table.bySpot.has(i),false);
            return;
        }
        assert.deepEqual(item.row.slice(0,3),[ids[i],x[i],y[i]]);
        assert.deepEqual(table.bySpot.get(i),{point:item.point,count:item.row[3],weights:raw.map(Number),raw});
        // The source's totals are below 1. Re-normalizing would change the scores.
        const sum = raw.reduce((n,w) => n+Number(w),0);
        assert.ok(sum > 0.995 && sum < 1);
        measured.push([dataset,spec.gsm,i,sha(dataset+'/'+ids[i]),...row.slice(6,15)].join(','));
        total += item.row[3];
        if (regions.codes[i] >= 0) labeled++;
    });
    assert.deepEqual([measured.length,total,labeled],[spec.scored,spec.transcripts,spec.labeled]);
    assert.equal(sha(measured.join('\n')+'\n'),spec.measured);
    if (maps) assert.equal(sha(tsv),spec.full);
}

function rejectionChecks(map,regions) {
    const dataset = map.dataset;
    const [i] = data[dataset].rows[0];
    assert.equal(section(null,regions),null);
    assert.equal(section(undefined,regions),null);
    assert.equal(section(map,null),null);
    assert.equal(section(map,{...regions,gsm:'GSM0000000'}),null);
    assert.equal(section(map,{...regions,sample:'different section'}),null);
    assert.equal(section(map,{...regions,sample:undefined}),null);
    try {
        delete window.STTangramData;
        assert.equal(section(map,regions),null);
    } finally { window.STTangramData = data; }
    for (const changes of [
        {dataset:dataset.replace('GSE206391','GSE202011')},{dataset:dataset.replace('human:','mouse:')},
        {axis_key:'unrelated'},{version:'another release'},{version:undefined},{unit:'microns'},
        {kind:'bins'},{access:'private'},{public_admission:'unconfirmed'}
    ]) assert.equal(section({...map,...changes},regions),null,JSON.stringify(Object.keys(changes)));
    for (const field of ['ids','x','y']) {
        const axis = map[field];
        for (const invalid of [undefined,null,axis.slice(0,-1),axis.concat([0]),{...axis,length:axis.length}]) {
            assert.equal(section({...map,[field]:invalid},regions),null,field + ' shape');
        }
        const values = map[field].slice();
        values[i] = field === 'ids' ? 'different' : values[i]+1;
        assert.equal(section({...map,[field]:values},regions),null,field);
    }
    function modified(change) {
        const entry = structuredClone(data[dataset]);
        change(entry,entry.rows,entry.rows[0]);
        try {
            window.STTangramData = {...data,[dataset]:entry};
            return section(map,regions);
        } finally { window.STTangramData = data; }
    }
    for (const change of [
        d => d.version='other', d => d.axis='other', d => d.size++, d => d.rows=null, d => d.rows=[],
        (_,rows) => rows[1]=rows[0], (_,rows) => rows[0]=null, (_,rows,row) => row.pop(),
        (_,rows,row) => row[0]=-1, (_,rows,row) => row[0]=map.ids.length, (_,rows,row) => row[0]=1.5,
        (_,rows,row) => row[1]='other', (_,rows,row) => row[2]++, (_,rows,row) => row[3]++,
        (_,rows,row) => row[4]=0, (_,rows,row) => row[4]=1.1,
        (_,rows,row) => row.splice(5,4,'0','.995','0','0'),
        (_,rows,row) => row.splice(5,4,'.4','.4','.1','.2'),
        (_,rows,row) => row.splice(5,4,'-.01','.51','.25','.25')
    ]) assert.equal(modified(change),null,change.toString());
    for (const col of [5,6,7,8]) {
        for (const bad of ['',null,'  ','NaN','Infinity','invalid',0]) {
            assert.equal(modified((_,rows,row) => row[col]=bad),null,'weight '+col+' '+bad);
        }
    }
    // The published points have no exact zero. Exercise zero explicitly, including point number 0.
    const zero = modified((_,rows,row) => row.splice(5,4,'0','0.2500','5E-1','0.25'));
    const blank = map.ids.findIndex((_,index) => !zero.bySpot.has(index));
    assert.equal(zero.layers['tangram-apc'].values[i],0);
    assert.equal(zero.layers['tangram-apc'].values[blank],null);
    const lines = zero.tsv().split('\n');
    assert.deepEqual(lines[i+1].split('\t').slice(9,15),['0',String(data[dataset].rows[0][4]),'0','0.2500','5E-1','0.25']);
    assert.deepEqual(lines[blank+1].split('\t').slice(9,15),Array(6).fill(''));
}

async function run() {
    assert.deepEqual(Object.keys(data).sort(),Object.keys(expected).sort());
    // Independent public map coordinates for the 60 workbook points, including in fixture mode.
    const coordinates = Object.keys(expected).sort().flatMap(id =>
        data[id].rows.map(([i,barcode,x,y]) => [id,i,barcode,x,y]));
    assert.equal(sha(JSON.stringify(coordinates)),'0c62075a918e3ae71afe40d7ef7471f55cf639ecb5a69e269903c5109dba1203');
    assert.equal(Object.keys(sections).length,61);
    let native = 0, scored = 0, offered = 0, positions = 0;
    for (const [dataset,meta] of Object.entries(sections)) {
        const map = axis(dataset,meta);
        assert.equal(map.dataset,dataset);
        native += map.ids.length;
        const regions = maps ? await window.STAuthorLabels.layer(dataset,map) :
            {...meta,codes:Array.from(meta.codes,c => c==='.' ? -1 : c.charCodeAt(0)-65)};
        assert.ok(regions,dataset);
        const table = section(map,regions);
        if (!expected[dataset]) {
            assert.equal(table,null,dataset);
            continue;
        }
        verify(map,regions,table,expected[dataset]);
        rejectionChecks(map,regions);
        if (maps) {
            // Geometry in unscored positions is also checked by the upstream author-region gate.
            const x = map.x.slice();
            x[map.ids.findIndex((_,i) => !table.bySpot.has(i))]++;
            assert.equal(await window.STAuthorLabels.layer(dataset,{...map,x}),null);
        }
        offered++;
        positions += map.ids.length;
        scored += table.bySpot.size;
    }
    assert.deepEqual([native,offered,positions,scored,positions-scored],[56765,3,2252,60,2192]);
    console.log('PASS',maps ? '61 public maps' : '61 offline fixtures','· 3 Tangram sections · 240 weights · 2192 blanks · 9008 layer values · 2252 TSV rows');
}
run().catch(error => {console.error(error);process.exitCode=1;});
