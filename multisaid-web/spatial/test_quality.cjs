// Node test. With a public audit receipt, verify every source assignment count.
const assert = require('node:assert/strict');
const fs = require('node:fs');
global.window = {};
require('../shared_web/assets/spatial-scope-metadata.js');
require('../shared_web/assets/spatial-qc-metadata.js');
require('../shared_web/assets/spatial-scope.js');
const {STScope:scope, STScopeData:index, STQuality:quality} = window;
const records = Object.entries(quality.records);
const byStudy = study => records.find(([id]) => index[id].study === study)[0];
assert.equal(records.length,406);
assert.deepEqual(Object.keys(quality.records).sort(),Object.keys(index).sort());
for (const [id,q] of records) {
  const text = scope.qualification(id) + ' ' + scope.physical(id);
  assert.ok(!text.match(/undefined|NaN|null|\[object/),id);
  assert.ok(q.units >= q.mapped + q.unresolved);
  assert.equal(text.includes('sensitive to marker selection'),index[id].platform === 'Stereo-seq',id);
  assert.doesNotMatch(text,/Gm42418|17,462|predictions.tsv/);
  assert.equal(Boolean(q.grid),['step','micron','bin8'].includes(q.scale));
  const area = {kind:'areas'};
  assert.equal(scope.annotate(id,area),area);
  const empty = {kind:'points',layers:{domain:{codes:[0]}}};
  assert.equal(scope.annotate(id,empty),empty);
}
assert.equal(records.filter(([,q]) => q.grid).length,84);
assert.equal(records.reduce((sum,[,q]) => sum + (q.grid?.[0] || 0),0),315792);
assert.equal(records.reduce((sum,[,q]) => sum + (q.grid?.[3] || 0),0),7244);
const id = byStudy('S-BIAD2376');
const sample = {dataset:id,kind:'points',layers:{
  cell:{codes:[2,0,-1,1,0],labels:['Spn KC','Bas KC','Mac/DC'],axis:{ids:[1,2,3,4,5]}},
  domain:{values:[2,1,2]}},notes:{cell:'Original labels'},composition:{resolved:4}};
const result = scope.annotate(id,sample);
assert.equal(scope.annotate(id,result),result);
assert.equal(result.sourceCell,sample.layers.cell);
assert.deepEqual(result.layers.cell.labels,['Keratinocyte','Immune']);
assert.deepEqual(result.layers.cell.codes,[1,0,-1,0,0]);
assert.equal(result.layers.cell.axis,sample.layers.cell.axis);
assert.equal(result.layers.domain,sample.layers.domain);
assert.equal(result.composition,sample.composition);
assert.equal(result.notes.cell.indexOf('Original labels'),0);
assert.equal(scope.standard(id,'LC'),'Langerhans cell');
assert.equal(scope.standard(id,'BC'),'Unmapped');
assert.equal(scope.standard(byStudy('E-MTAB-13084'),'BC'),'B cell');
assert.equal(scope.standard(byStudy('GSE308952'),'Stromal'),'Unmapped');
assert.throws(()=>scope.annotate(id,{layers:{cell:{labels:['Spn KC'],codes:[2]}}}),/Invalid source/);
if (process.argv[2]) {
  const live = fs.readFileSync(process.argv[2],'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(live.length,406);
  for (const {dataset,counts,labels,kind} of live) {
    const q = quality.records[dataset];
    const codes = [];
    Object.entries(counts).forEach(([name,count]) => {
      const code = name ? labels.indexOf(name) : -1;
      if (name) assert.ok(code>=0);
      for (let i = 0; i<count; ++i) codes.push(code);
    });
    assert.equal(codes.length,q.units,dataset);
    const {layers:{cell}} = scope.annotate(dataset,{dataset,kind,layers:{cell:{labels,codes}}});
    let mapped = 0, unresolved = 0;
    cell.codes.forEach(i=>{
      if (i===-1 || ['Unknown','unresolved'].includes(cell.labels[i])) ++unresolved;
      else if (cell.labels[i] !== 'Unmapped') ++mapped;
    });
    assert.equal(mapped,q.mapped,dataset);
    assert.equal(unresolved,q.unresolved,dataset);
  }
}
console.log('Verified 406 spatial QC and annotation records');
