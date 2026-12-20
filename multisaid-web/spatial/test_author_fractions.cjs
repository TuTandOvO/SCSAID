// Offline check of every released estimate against the independent, browser-
// verified map geometry and region mask. The Python builder checks source RDS.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const assets = path.join(__dirname,'../shared_web/assets');
global.window = {};
for (const script of ['author-regions','author-labels','fractions-index','author-fractions']) {
    require(path.join(assets,'spatial-' + script + '.js'));
}
const sha = text => createHash('sha256').update(text).digest('hex');
const index = window.STFractionIndex;
const offer = window.STAuthorFractions.section;

async function verify() {
    assert.deepEqual(Object.keys(index).sort(),Object.keys(window.STAuthorRegionData.sections).sort());
    const digests = [];
    let total = 0, estimated = 0, doubles = 0, healthy = 0;
    for (const [dataset, entry] of Object.entries(index)) {
        const file = 'spatial-fractions-' + entry.gsm + '-' + entry.sha256.slice(0,12) + '.txt';
        const data = fs.readFileSync(path.join(assets,file),'utf8');
        digests.push(sha(data) + '  ' + file + '\n');
        const lines = data.trimEnd().split('\n');
        const types = lines.shift().split('\t').slice(6,-1);
        const cells = lines.map(line => line.split('\t'));
        const row = window.STAuthorRegionData.sections[dataset];
        const map = {dataset,axis_key:row.axis,kind:'points',access:'public',public_admission:'public',
            unit:'full-resolution image pixels',ids:cells.map(r=>r[3]),x:cells.map(r=>+r[4]),y:cells.map(r=>+r[5])};
        const regions = await window.STAuthorLabels.layer(dataset,map);
        assert.ok(regions,dataset);
        assert.equal(offer(map,null),null);
        assert.equal(offer(map,{...regions,sample:'another section'}),null);
        const retrieve = offer(map,regions);
        let reply = data, status = 200;
        window.readSpatialResource = async url => {
            assert.equal(url,'/assets/'+file);
            return new Response(reply,{status});
        };
        const table = await retrieve();
        const hv = regions.sample.startsWith('HV');
        if (hv) healthy++;
        assert.equal(types.length,hv ? 11 : 13);
        assert.deepEqual(table.types,types);
        assert.equal(types.includes('B'),!hv);
        assert.equal(types.includes('Sebocyte'),!hv);
        for (const [j,type] of types.entries()) {
            const layer = table.layer(type);
            assert.equal(layer.values.length,cells.length);
            layer.values.forEach((v,i)=>{
                const original = cells[i][6+j];
                assert.equal(original === '',regions.codes[i]<0);
                assert.equal(v,original === '' ? null : Number(original)*100);
                if (v !== null) doubles++;
            });
        }
        assert.throws(()=>table.layer('unknown'));
        total += cells.length;
        estimated += regions.codes.filter(v=>v>=0).length;
        if (total !== cells.length) continue;
        status = 503;
        await assert.rejects(retrieve);
        status = 200;
        reply = data + '\n';
        await assert.rejects(retrieve);
        // Even if a wrong table were repinned, reject incompatible metadata,
        // mixed missing/nonmissing rows, invalid fractions and missing spots.
        const example = cells.find(r=>r[6] !== '');
        const gap = cells.find(r=>r[6] === '');
        const change = (r,i,x) => data.replace(r.join('\t'),r.map((v,j)=>i===j?x:v).join('\t'));
        const saved = entry.sha256;
        for (const invalid of [change(example,2,'different'),change(example,4,'0'),change(example,3,'other'),
                change(example,6,''),change(example,6,'-1'),change(example,6,'NaN'),change(example,6,'1.1'),
                change(example,6,'1'),change(gap,6,'0'),data.split('\n').slice(0,-2).join('\n')+'\n']) {
            reply = invalid;
            entry.sha256 = sha(invalid);
            await assert.rejects(retrieve);
        }
        entry.sha256 = saved;
    }
    assert.deepEqual([digests.length,healthy,total,estimated,doubles],[25,4,19784,14892,188116]);
    // Independent digest list reconstructed from all three archived model files.
    assert.equal(sha(digests.sort((a,b)=>a.split('  ')[1].localeCompare(b.split('  ')[1])).join('')),
        '263f38ecb4e6ad29301597850026656ade79ff9b8dd0cb7556118babd08f71b2');
    console.log('Verified 25 maps, 188,116 estimates and 4,892 blank rows');
}
verify().catch(error=>{console.error(error);process.exitCode=1;});
