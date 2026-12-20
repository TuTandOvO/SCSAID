/* Public annotation integrity and synthetic sparse-table regression tests. */
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const bytes = fs.readFileSync(path.resolve(__dirname, '../shared_web/assets/spatial-area-probes.txt'));
const dictionary = JSON.parse(bytes);
global.window = {STScopeData:{}, readSpatialResource:async (url,opts) => {
  assert(url.includes('spatial-area-probes.txt'));
  assert.equal(opts.integrity, 'sha256-' + crypto.createHash('sha256').update(bytes).digest('base64'));
  return {ok:true, json:async () => dictionary};
}};
require('../shared_web/assets/spatial-area-expression.js');
const {values,summary} = window.STAreaExpression;
const A='Region Explorer', B='Region Comparison', C='Cross-study Comparison';
const metadata = (gene, source_var_row=367, sum_source=7, n_detected=2) =>
  ({gene,source_var_row,sum_source,n_detected,summary_score:2.33});
const hit = (source_obs_row,value,source_var_row=367) => ({source_obs_row,value,source_var_row});
function sample(study, genes, rows=[], section='all') {
  const id = 'human:' + study + ':' + section;
  window.STScopeData[id] = {study, platform:'GeoMx DSP',map:3};
  const ids = ['sample::A','sample::B','sample::C'];
  const tables = {
    [A]: ids.map((obs_id,source_obs_row)=>({obs_id,source_obs_row})).reverse(),
    [B]: rows, [C]: genes
  };
  const options = [A,B,C].map((feature,i)=>({feature,id:String(i),status:'available_AOI_ID'}));
  return {
    id,tables,meta:{version:'1',options},signal:new AbortController().signal,
    read:async () => ({kind:'areas',ids}),
    table:async (item, opts) => {
      const title=item.feature;
      if(title===B) {
        assert.equal(opts.sort,'source_var_row');
        assert.equal(opts.q,'367');
      }
      const arr=tables[title].filter(r => title!==C || r.gene.toLowerCase().includes(opts.q.toLowerCase()));
      return {id:item.id,dataset:id,offset:opts.offset||0,version:'1',count:arr.length,rows:arr.slice(opts.offset||0,(opts.offset||0)+2500)};
    }
  };
}
async function lookup(c) {
  const info=await summary(c,'krt14');
  assert.equal(info.reporters.length,1);
  return values(c,info,info.reporters[0]);
}
(async()=>{
  const make = rows => sample('GSE294009',[metadata('RTS0021300')],rows);
  const right = [hit(2,'4'),hit(1,100,1367),hit(0,3)];
  const c=make(right);
  assert.deepEqual((await lookup(c)).map(r=>[r.area,r.value]),[['sample::A',3],['sample::B',0],['sample::C',4]]);
  assert.equal((await summary(c,'UNAVAILABLE')).reporters.length,0);
  const zero=make([]); zero.tables[C]=[metadata('RTS0021300',367,0,0)];
  assert.deepEqual((await lookup(zero)).map(r=>r.value),[0,0,0]);
  for(const rows of [[], [hit(2,4)], [hit(0,3),hit(0,4)], [hit(0,3),hit(3,4)],
    [hit(0,4),hit(2,4)], [hit(0,-1),hit(2,8)], [hit(1,' '),...right]]) await assert.rejects(lookup(make(rows)));
  const bad=make(right);
  bad.tables[A][0].obs_id='other';
  await assert.rejects(lookup(bad));
  const swapped=make(right);
  swapped.tables[A].forEach((r,i)=>{r.source_obs_row=i});
  await assert.rejects(lookup(swapped));
  const dup=make(right);
  dup.tables[C].push(metadata('RTS0021300'));
  await assert.rejects(lookup(dup));
  const five=sample('GSE166120',Array.from({length:5},(_,i)=>metadata('RNA4258'+(i+1),i)));
  assert.equal((await summary(five,'Krt14')).reporters.length,5);
  const compound=sample('GSE166120',Object.entries(dictionary.GSE166120).filter(([,n])=>n==='KRT6A/B/C').map(([id],i)=>metadata(id,i)));
  assert.equal((await summary(compound,'KRT6A')).reporters.length,0);
  assert((await summary(compound,'KRT6A/B/C')).reporters.length>0);
  const expanded=sample('GSE168013',[metadata('RNA00905_V2tl.KRT14.01')],right,'expanded');
  assert.deepEqual((await lookup(expanded)).map(r=>r.value),[3,0,4]);
  expanded.tables[C][0].gene='RNA00001_KRT14_1';
  await assert.rejects(lookup(expanded));
  const q3=sample('GSE221000',[metadata('KRT14',367,7.000001),metadata('NegProbe-WTX',41)],right);
  assert.equal((await summary(q3,'NegProbe-WTX')).reporters.length,0);
  assert.equal((await summary(q3,'KRT14')).unit,'log2(1 + deposited Q3)');
  await lookup(q3);
  console.log('PASS area identity, probe annotation, compound names, exact target match, sparse zeros, missing columns, totals and Q3 rounding.');
})().catch(e=>{console.error(e);process.exitCode=1});
