// Run with node spatial/test_reference.cjs [private-aggregate-results-dir].
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
global.window = {};
for (const part of ['scope-metadata','qc-metadata','scope','reference-data','reference'])
  require('../shared_web/assets/spatial-'+part+'.js');
const {STReference:api, STReferenceData:data, STScopeData:scope, STQuality:quality} = window;
const dir = process.argv[2];
let supported = 0, calls = 0;
assert.equal(Object.keys(data.records).length,406);
for (const [id, r] of Object.entries(data.records)) {
  assert.ok(api.status(id));
  assert.doesNotMatch(api.status(id),/undefined|NaN|null/);
  assert.equal(api.layer(id,{}),null);
  if (!r.packed) continue;
  ++supported;
  calls += r.counts.reduce((a,b)=>a+b,0);
  const n = scope[id].map;
  const independent = r.status === 'signature';
  const flags = Buffer.from(r.packed,'base64');
  assert.equal(flags.length,Math.ceil(n/(independent ? 2 : 8)));
  const names = quality.names[scope[id].study];
  const labels = Object.keys(names);
  const codes = Array(n).fill(-1);
  const input = {dataset:id,axis_key:r.axis,kind:'points',access:'public',public_admission:'public',
    ids:Array(n),layers:{cell:{labels,codes}}, composition:r.composition ? {matrix_sha256:r.composition} : null};
  const targets = data.classes.map(t=>labels.findIndex(x=>data.lineage[names[x]]===t));
  const expected = [];
  if (dir) {
    const key = crypto.createHash('sha256').update(id).digest('hex').slice(0,20);
    const receipt = JSON.parse(fs.readFileSync(path.join(dir,key+'.json'),'utf8'));
    for (const x of Buffer.from(receipt.packed,'base64')) expected.push(x&15,x>>4);
    expected.length = n;
  } else {
    // Without an audit directory, exercise the codec with a synthetic source
    // matching each published per-lineage total. Never infer observation IDs.
    const tally = r.counts.flatMap((x,j)=>Array(x).fill(j+1));
    let used = 0;
    for (let i=0; i<n; ++i)
      expected.push(independent ? (flags[i>>1] >> (4*(i%2)))&15 :
        flags[i>>3] & (1<<(i%8)) ? tally[used++] : 0);
  }
  if (!independent) expected.forEach((x,i)=>{ if(x) codes[i] = targets[x-1]; });
  const view = api.layer(id,input);
  assert.ok(view,id);
  assert.equal(view.ids,input.ids);
  assert.equal(view.sourceCell,input.layers.cell);
  assert.equal(view.composition,input.composition);
  assert.equal(view.referenceMode,r.status);
  assert.equal(api.layer(id,view),null);
  assert.equal(api.layer(id,{...input,axis_key:'other'}),null);
  assert.equal(api.layer(id,{...input,access:'private'}),null);
  assert.equal(api.layer(id,{...input,public_admission:'HOLD'}),null);
  const out = view.layers.cell;
  for (let i=0; i<n; ++i) {
    const actual = out.codes[i]<0 ? 0 : 1+data.classes.indexOf(out.labels[out.codes[i]].replace(/ signal$/,''));
    assert.equal(actual,expected[i],id+' position '+i);
  }
  if (!independent) {
    codes[expected.findIndex(x=>x>0)] = -1;
    assert.equal(api.layer(id,input),null);
  }
}
assert.equal(supported,267);
assert.equal(calls,1334204);
console.log('Verified 406 statuses and 267 alternate maps with 1,334,204 supported positions');
