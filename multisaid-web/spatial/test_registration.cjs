// Offline registration checks. Optionally pass a directory of WebP previews.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
global.window = {};
global.document = { addEventListener() {} };
require('../shared_web/assets/spatial-scope-metadata.js');
require('../shared_web/assets/spatial-histology-index.js');
require('../shared_web/assets/spatial-histology.js');
const { STScopeData: scope, STTissueIndex: registry, STHistology: viewer } = window;
const assets = process.argv[2];
const points = Object.keys(scope).filter(id => !/GeoMx/.test(scope[id].platform));
assert.equal(points.length, 398);
assert.deepEqual(Object.keys(registry).sort(), points.sort(), 'Every public point map needs a reference');
const digest = /^[0-9a-f]{64}$/;
const counts = {};
let checks = 0;
let active = 0;
window.MultiSAIDLoading = {
  start() {
    active++;
    return () => active--;
  },
};
const assertClose = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + ' vs ' + b);
const images = new Map();
for (const [id, r] of Object.entries(registry)) {
  assert.ok(scope[id] && !/GeoMx/.test(scope[id].platform), id);
  assert.match(r.file, digest);
  const file = '/assets/st-histology/' + r.file + '.webp';
  if (assets && !images.has(file)) {
    const bytes = fs.readFileSync(path.join(assets, path.basename(file)));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), r.file, id);
    assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
  }
  if (images.has(file)) assert.deepEqual(images.get(file), [r.width, r.height]);
  images.set(file, [r.width, r.height]);
  assert.ok(r.axes.length > 0 && r.axes.every((k) => digest.test(k)) && r.axes.length === new Set(r.axes).size, id);
  if (['Cell outlines', 'Nuclear outlines'].includes(r.stain)) assert.match(r.method, /no microscopy/);
  if (r.microns) {
    assert.equal(r.stain, 'DAPI');
    assert.equal(scope[id].platform, 'MERFISH');
    assertClose(r.microns, Math.round(10 / r.scale) / 10);
  }
  counts[r.stain] = (counts[r.stain] || 0) + 1;
}
global.Image = class {
  async decode() {
    [this.naturalWidth, this.naturalHeight] = images.get(this.src);
  }
};
async function check(id, r, key) {
  const sx = r.scale,
    sy = r.scaleY ?? sx,
    tx = r.offsetX ?? 0,
    ty = r.offsetY ?? 0;
  const point = {
    ids: ['a', 'b'],
    unit: 'um',
    axis_key: key,
    x: [(0.5 - tx) / sx, (r.width - 0.5 - tx) / sx],
    y: [(0.5 - ty) / sy, (r.height - 0.5 - ty) / sy],
  };
  assert.equal(viewer.axis(id, { ...point, axis_key: 'unknown' }), null);
  assert.equal(viewer.axis(id, { ...point, x: [] }), null);
  assert.equal(viewer.axis(id, { ...point, y: [NaN, 0] }), null);
  assert.equal(viewer.axis(id, { ...point, x: [(-1 - tx) / sx, 0] }), null);
  assert.equal(viewer.axis(id, point, AbortSignal.abort()), null);
  const reg = viewer.axis(id, point);
  assert.ok(reg, id);
  await reg.ready;
  assert.ok(reg.done && reg.img);
  const origin = [16, 32],
    zoom = 3.25;
  const [x, y, dx, dy] = reg.frame(...origin, zoom);
  for (const i of [0, 1]) {
    assertClose(reg.x[i], i ? r.width - 0.5 : 0.5);
    assertClose(reg.y[i], i ? r.height - 0.5 : 0.5);
    assertClose(x + dx * reg.x[i], origin[0] + zoom * point.x[i]);
    assertClose(y + dy * reg.y[i], origin[1] + zoom * point.y[i]);
  }
  const subset = { ...point, coordinates: point.unit, axis_key: null };
  const parent = { ...point, dataset: id };
  const registered = viewer.axis(id, subset, undefined, parent);
  assert.ok(registered);
  await registered.ready;
  assert.equal(viewer.axis(id, { ...subset, ids: ['b', 'a'] }, undefined, parent), null);
  assert.equal(viewer.axis(id, { ...subset, coordinates: 'px' }, undefined, parent), null);
  assert.equal(viewer.axis(id, subset, undefined, { ...parent, dataset: 'other' }), null);
  assert.equal(active, 0);
  checks++;
}
(async () => {
  for (const [id, r] of Object.entries(registry)) for (const key of r.axes) await check(id, r, key);
  console.log(counts, checks, 'axes', images.size, 'unique previews');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
