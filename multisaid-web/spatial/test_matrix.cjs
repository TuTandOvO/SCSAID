// Offline. Run with no arguments for public metadata, or supply the directory
// holding verified.json and public/, followed by taxonomy.tsv and candidates.tsv
// to replay the build, negative tests and all 64,263 spot alignments.
'use strict';
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
global.window = {};
for (const part of ['scope-metadata', 'qc-metadata', 'scope', 'reference-data', 'matrix-data', 'reference'])
  require('../shared_web/assets/spatial-' + part + '.js');

const { STScopeData: scope, STScope: names, STReferenceData: markers, STReference: api, STMatrixEvidence: matrix } = window;
const args = process.argv.slice(2).map(p => path.resolve(p));
const sum = values => values.reduce((a, b) => a + b, 0);
const bit = (flags, i) => Boolean(flags[i >> 3] & (1 << (i % 8)));
const sha = text => createHash('sha256').update(text).digest('hex');
const samples = Object.keys(scope);
const reviewed = Object.keys(matrix);
const direct = samples.filter(id => names.annotationSource(id) === 'scsaid');
const marked = samples.filter(id => markers.records[id].packed);
const matched = reviewed.filter(id => matrix[id].agreed > 0);
const prior = new Set([...direct, ...marked]);
const covered = new Set([...prior, ...matched]);
assert.deepEqual([samples.length, reviewed.length, reviewed.filter(id => matrix[id].valid).length], [406, 53, 42]);
assert.equal(samples.filter(id => scope[id].expression).length, 398);
assert.deepEqual([direct.length, marked.length, matched.length, prior.size, covered.size], [186, 267, 40, 361, 384]);
assert.ok([...covered].every(id => scope[id].expression));
assert.ok(reviewed.every(id => id.startsWith('human:') && scope[id].platform === 'Visium' && !direct.includes(id)));
assert.deepEqual(['units', 'dominant', 'compared', 'agreed'].map(k => sum(reviewed.map(id => matrix[id][k]))),
  [64263, 7775, 6122, 5698]);

let overlap = 0;
for (const id of reviewed) {
  const r = matrix[id], marker = markers.records[id];
  assert.equal(r.units, scope[id].map);
  assert.ok(r.units >= r.dominant && r.dominant >= r.compared && r.compared >= r.agreed, id);
  assert.equal(Boolean(r.packed), r.agreed > 0);
  if (!r.packed) {
    for (const key of ['axis', 'composition', 'counts']) assert.equal(r[key], undefined);
    continue;
  }
  const flags = Buffer.from(r.packed, 'base64');
  assert.equal(flags.length, Math.ceil(r.units / 8));
  assert.equal(sum(r.counts), r.agreed);
  let n = 0;
  for (let i = 0; i < flags.length * 8; ++i) if (bit(flags, i)) {
    assert.ok(i < r.units, 'Nonzero padding in ' + id);
    n++;
  }
  assert.equal(n, r.agreed);
  if (!marker.packed) continue;
  assert.equal(marker.status, 'concordant');
  assert.equal(marker.axis, r.axis);
  assert.equal(marker.composition, r.composition);
  const other = Buffer.from(marker.packed, 'base64');
  for (let i = 0; i < r.units; ++i) if (bit(flags, i) && bit(other, i)) ++overlap;
}
assert.equal(overlap, 464);
const positions = sum(marked.map(id => sum(markers.records[id].counts))) + 5698 - overlap;
assert.equal(positions, 1339438);
console.log('186 direct, 267 marker and 40 matrix maps cover 384 distinct point maps (+23).');
console.log('5,698 RNA agreements, 464 shared with marker evidence, 5,234 additional spots.', positions, 'positions in either check.');

if (args.length) {
  assert.equal(args.length, 3, 'Pass the matrix audit directory, taxonomy.tsv and candidates.tsv');
  // Exercise the actual builder in memory. Never rewrite source maps or assets.
  execFileSync('python3', ['-B', '-c', `
from argparse import Namespace
from copy import deepcopy
from pathlib import Path
import base64, json, sys
from build_matrix import build, public_record

root, taxonomy, candidates = map(Path, sys.argv[1:])
receipt, public = root/'verified.json', root/'public'
build(Namespace(receipt=receipt, public=public, taxonomy=taxonomy, candidates=candidates, check=True))
receipts = json.loads(receipt.read_text())
assert sum(r['supported'] for r in receipts) == 45227
row = next(r for r in receipts if r['agreed'] and r['units'] % 8)
source = json.loads((public/(row['dataset'].replace(':', '_')+'-overview-map.json')).read_text())
for case in ('private', 'duplicate', 'changed', 'reordered', 'axis', 'pooled', 'label', 'digest',
             'composition', 'lineages', 'padding', 'disallowed', 'denominator'):
    sample, proof = deepcopy(source), dict(row)
    ids, cell = sample['ids'], sample['layers']['cell']
    if case == 'private': sample['public_admission'] = 'HOLD'
    if case == 'duplicate': ids[0] = ids[1]
    if case == 'changed': ids[0] += '_different'
    if case == 'reordered': ids[0], ids[1] = ids[1], ids[0]
    if case == 'axis': sample['axis_key'] = '0'*64
    if case == 'pooled': cell['axis'] = {'ids':ids}
    if case == 'label': cell['codes'][0] = (cell['codes'][0]+1) % len(cell['labels'])
    if case == 'digest': proof['labels'] = '0'*64
    if case == 'composition': sample['composition']['matrix_sha256'] = '0'*64
    if case == 'lineages': proof['valid'] = []
    if case == 'denominator': proof['dominant'] = 0
    if case in ('padding', 'disallowed'):
        bits = bytearray(base64.b64decode(row['flags']))
        index = len(ids) if case == 'padding' else cell['codes'].index(cell['labels'].index('unresolved'))
        bits[index//8] |= 1 << (index%8)
        proof['flags'] = base64.b64encode(bits).decode()
    try:
        public_record(proof, sample, taxonomy)
    except ValueError:
        continue
    raise AssertionError('Builder accepted '+case)
`, ...args], { cwd: __dirname, stdio: 'inherit' });
}

assert.equal(typeof api.matrix, 'function');
assert.equal(typeof api.matrixStatus, 'function');
for (const id of samples.filter(id => !matrix[id])) {
  assert.equal(api.matrixStatus(id), '');
  assert.equal(api.matrix(id, {}), null);
}
for (const id of reviewed) {
  const status = api.matrixStatus(id), r = matrix[id];
  assert.ok(status, id);
  assert.doesNotMatch(status, /undefined|NaN|null/);
  if (r.compared) {
    const format = n => n.toLocaleString('en-US');
    assert.ok(status.includes(format(r.agreed) + ' of ' + format(r.compared)), id);
    assert.ok(status.includes(format(r.units) + ' total'), id);
    assert.equal(status.includes('Fewer than 20'), r.compared < 20, id);
  }
  if (!args.length) continue;
  const file = path.join(args[0], 'public', id.replaceAll(':', '_') + '-overview-map.json');
  const original = JSON.parse(fs.readFileSync(file, 'utf8'));
  const source = names.annotate(id, original);
  assert.equal(sha(JSON.stringify(source.ids)), source.axis_key, id);
  const view = api.matrix(id, source);
  if (!r.agreed) {
    assert.equal(view, null, id);
    continue;
  }
  assert.equal(view.referenceMode, 'matrix');
  assert.equal(view.notes.cell, status);
  assert.equal(api.layer(id, view), null);
  assert.equal(view.sourceCell, original.layers.cell);
  for (const key of ['ids', 'x', 'y', 'unit', 'composition', 'axis_key']) assert.equal(view[key], source[key]);
  assert.equal(api.matrix(id, view), null);
  const raw = original.layers.cell, cell = view.layers.cell;
  const flags = Buffer.from(r.packed, 'base64'), totals = markers.classes.map(() => 0);
  assert.equal(cell.codes.length, r.units);
  for (let i = 0; i < r.units; ++i) {
    if (!bit(flags, i)) {
      assert.equal(cell.codes[i], -1);
      continue;
    }
    const lineage = markers.lineage[names.standard(id, raw.labels[raw.codes[i]])];
    assert.ok(markers.classes.includes(lineage), 'No resolvable source at a checked position');
    assert.equal(cell.labels[cell.codes[i]], lineage);
    totals[markers.classes.indexOf(lineage)]++;
  }
  assert.deepEqual(totals, r.counts);
  const codes = raw.codes.slice();
  codes[cell.codes.findIndex(i => i >= 0)] = -1;
  for (const change of [
    { access: 'private' }, { public_admission: 'HOLD' }, { dataset: 'other' }, { kind: 'areas' },
    { axis_key: 'other' }, { ids: source.ids.slice(1) }, { composition: { matrix_sha256: 'changed' } },
    { layers: { cell: { ...source.layers.cell, axis: { ids: source.ids } } } }, { sourceCell: { ...raw, codes } },
  ]) assert.equal(api.matrix(id, { ...source, ...change }), null, id);
}
if (args.length) console.log('Verified 53 public maps, 64,263 spot alignments and rejection of incompatible inputs.');
