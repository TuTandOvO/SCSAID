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
const xenium = require('./xenium_affines.json');
const stereo = require('./stereo_ssdna.json');
function verifyImage(id, hash, r) {
  assert.match(hash, digest);
  const file = '/assets/st-histology/' + hash + '.webp';
  if (assets && !images.has(file)) {
    const bytes = fs.readFileSync(path.join(assets, path.basename(file)));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), hash, id);
    assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
    if (r.dapi || hash === r.ssDNA) {
      const codec = bytes.toString('ascii', 12, 16);
      assert.ok(['VP8 ', 'VP8L'].includes(codec), codec);
      if (hash === r.lossless) assert.equal(codec, 'VP8L');
      const size = bytes.readUInt32LE(21);
      const dims = codec === 'VP8L' ? [(size & 16383) + 1, ((size >>> 14) & 16383) + 1]
        : [bytes.readUInt16LE(26) & 16383, bytes.readUInt16LE(28) & 16383];
      assert.deepEqual(dims, [r.width, r.height], id);
    }
  }
  if (images.has(file)) assert.deepEqual(images.get(file), [r.width, r.height]);
  images.set(file, [r.width, r.height]);
}
let covered = 0, missing = 0;
for (const [id, r] of Object.entries(registry)) {
  assert.ok(scope[id] && !/GeoMx/.test(scope[id].platform), id);
  verifyImage(id, r.file, r);
  assert.deepEqual(viewer.stains(id), r.dapi ? ['H&E','DAPI'] : id === stereo.dataset ? ['Cell outlines','ssDNA'] : [r.stain]);
  if (r.dapi) {
    const review = xenium[id];
    assert.equal(r.file, review.preview, id);
    assert.equal(r.lossless, review.webp, id);
    verifyImage(id, r.lossless, r);
    assert.equal(r.dapi, review.dapi, id);
    assert.deepEqual(r.axes, [review.axis]);
    assert.ok(r.error95 > 0 && r.error95 <= 1/r.scale);
    assert.ok(Number.isInteger(r.missingHE) && r.missingHE >= 0 && r.missingHE < review.count);
    verifyImage(id, r.dapi, r);
    covered += review.count - r.missingHE;
    missing += r.missingHE;
  }
  assert.ok(r.axes.length > 0 && r.axes.every((k) => digest.test(k)) && r.axes.length === new Set(r.axes).size, id);
  if (id === stereo.dataset) {
    assert.equal(r.stain, 'Cell outlines');
    assert.equal(r.file, stereo.outlines);
    assert.equal(r.ssDNA, stereo.preview);
    assert.deepEqual(r.axes, [stereo.axis]);
    for (const key of ['width','height','offsetX','offsetY','scale']) assert.equal(r[key], stereo[key]);
    assert.equal(r.ssError95, stereo.error95);
    assert.ok(stereo.error95 > 0 && stereo.error95 < stereo.displayPitch);
    assert.equal(stereo.count, 68159);
    assert.equal(stereo.patchCount, 260);
    assert.equal(stereo.testCenters, 22720);
    verifyImage(id, r.ssDNA, r);
  } else {
    assert.equal(r.ssDNA, undefined);
    if (['Cell outlines', 'Nuclear outlines'].includes(r.stain)) assert.match(r.method, /no microscopy/);
  }
  if (r.microns) {
    assert.equal(r.stain, 'DAPI');
    assert.equal(scope[id].platform, 'MERFISH');
    assertClose(r.microns, Math.round(10 / r.scale) / 10);
  }
  counts[r.stain] = (counts[r.stain] || 0) + 1;
}
assert.deepEqual([covered, missing], [106839, 948]);
const split = 'human:GSE312932:SSc5';
const { exclude, recovery } = xenium[split];
assert.equal(recovery.positions, 839);
assert.equal(registry[split].missingHE, 932);
assert.equal(registry[split].error95, 1.1);
assert.deepEqual(exclude[1], recovery.priorExclusions[1], 'Preserve the separate unmatched fragment');
// This mask was frozen before the source-pixel interior checks.
assert.equal(createHash('sha256').update(JSON.stringify(exclude) + '\n').digest('hex'),
  '27f877e93b5ba6730a214c4de4151f8299e60378f1a8e559231b594a0024d0f0');
for (const [section, missingHE] of [[2, 7], [3, 7], [6, 1], [7, 1]]) {
  assert.equal(registry['human:GSE312932:SSc' + section].missingHE, missingHE);
}
assert.equal(images.size, 415);
assert.equal(counts['H&E'], 212);
assert.equal(counts.DAPI, 178);
// Changing the reviewed chip, original image, dimensions or pixel transform
// must never expose the old ssDNA reference on a different frame.
const chip = registry[stereo.dataset];
const alterations = {
  gsm: 'GSM0000000', axes: ['0'.repeat(64)], file: '0'.repeat(64),
  width: chip.width+1, height: chip.height+1, scale: chip.scale * 2, scaleY: chip.scale * 2,
  offsetX: chip.offsetX+1, offsetY: chip.offsetY-1, ssDNA: 'wrong', ssError95: NaN
};
for (const [field, replacement] of Object.entries(alterations)) {
  const original = Object.getOwnPropertyDescriptor(chip, field);
  try {
    chip[field] = replacement;
    assert.deepEqual(viewer.stains(stereo.dataset), ['Cell outlines'], field);
  } finally {
    if (original) Object.defineProperty(chip, field, original);
    else delete chip[field];
  }
}
assert.deepEqual(viewer.stains(stereo.dataset), ['Cell outlines','ssDNA']);
assert.deepEqual(viewer.stains('absent'), []);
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
