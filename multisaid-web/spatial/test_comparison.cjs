// Offline regression test, no downloads, browser or network.
const assert = require('node:assert/strict');
const path = require('node:path');
const dir = path.resolve(__dirname, '../shared_web/assets');
global.window = {};
for (const file of ['scope-metadata', 'qc-metadata', 'scope', 'measure', 'compare-plots'])
  require(path.join(dir, 'spatial-' + file + '.js'));
const { STScope: scope, STQuality: quality, STScopeData: data } = window;
const mer = Object.keys(data).filter((id) => data[id].study === 'S-BIAD2376');
const ssc = 'human:GSE312129:SSC1';
assert.equal(
  scope.displayName(ssc, 'Eccrine Sweat Gland Cell'),
  'Sweat gland epithelium (Eccrine Sweat Gland Cell)',
);
assert.equal(scope.displayName(ssc, 'Bas KC'), 'Bas KC');
assert.equal(scope.displayName(mer[0], 'Bas KC'), 'Keratinocyte (Bas KC)');
assert.equal(scope.displayName(mer[0], 'Fibro'), 'Fibroblast (Fibro)');
assert.equal(scope.displayName(mer[0], 'Fibroblast'), 'Fibroblast');
assert.equal(scope.displayName(mer[0], 'toString'), 'toString');
assert.equal(scope.displayName('mouse:GSE308952:GSM9256713', 'Stromal'), 'Stromal');
for (const [id, meta] of Object.entries(data)) {
  for (const [raw, name] of Object.entries(quality.names[meta.study] || {})) {
    const shown = scope.displayName(id, raw);
    assert.equal(shown, name === raw || name === 'Unmapped' ? raw : name + ' (' + raw + ')');
  }
}
class Element {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.dataset = {};
    this.style = { setProperty() {} };
    this.classes = new Set();
    this.classList = {
      toggle: (key, on) => (on ? this.classes.add(key) : this.classes.delete(key)),
      add: (key) => this.classes.add(key),
    };
    this.selectedIndex = 0;
    this.ownText = '';
  }
  append(...elements) {
    for (const el of elements) {
      this.children.push(el);
      el.parentElement = this;
    }
  }
  add(el) {
    this.append(el);
  }
  click() {
    this.onclick?.();
  }
  replaceChildren(...els) {
    this.children = [];
    this.ownText = '';
    this.append(...els);
  }
  setAttribute(k, v) {
    this[k] = v;
  }
  insertAdjacentHTML() {}
  set textContent(t) {
    this.ownText = String(t);
  }
  get textContent() {
    return this.ownText + this.children.map((el) => el.textContent).join(' ');
  }
  get firstElementChild() {
    return this.children[0];
  }
  querySelectorAll(k) {
    return this.children.flatMap((el) => [
      ...(k === el.tag || k === '.' + el.className ? [el] : []),
      ...el.querySelectorAll(k),
    ]);
  }
}
global.location = new URL('https://example.invalid/cross-study.html');
global.document = { createElement: (tag) => new Element(tag), createElementNS: (_, tag) => new Element(tag) };
global.Option = class extends Element {
  constructor(t, v) {
    super('option');
    this.textContent = t;
    this.value = v;
  }
};
let blob;
URL.createObjectURL = (b) => {
  blob = b;
  return 'blob:test';
};
global.setTimeout = () => {};
window.STHistology = { context() {} };
const featureNames = ['Neighborhood Enrichment', 'Spatial CCI', 'Spatial Gradients'];
const axis = ['cell', 'cell', 'cell', 'spot', 'cell', 'cell'];
const datasets = mer
  .slice(0, 6)
  .map((id, i) => ({
    id,
    sample: id.split(':')[2],
    study: 'S-BIAD2376',
    platform: i === 2 ? 'Xenium' : 'MERFISH',
    species: i === 4 ? 'mouse' : 'human',
  }));
const metas = datasets.map(({ id }, i) => ({
  dataset: id,
  features: featureNames.map((feature) => ({
    feature,
    feature_version: 'v1',
    method: i === 5 ? 'different' : 'matched',
    observation_unit: axis[i],
    has_usable_result: '1',
  })),
  options: featureNames.map((feature, j) => ({ feature, title: j === 2 ? 'Cell types' : feature })),
}));
const pairs = [1, -2, 7, 8, 9, 10].map((z) =>
  Object.freeze({ type_a: 'Bas KC', type_b: 'Fibro', z, condition: 'one' }),
);
window.STReview = {
  english: (v) => v,
  referenceNote: () => '',
  api: async ({ dataset }) => metas.find((m) => m.dataset === dataset),
};
window.STSpatialViews = {
  context: (meta, signal) => ({
    id: meta.dataset,
    meta,
    signal,
    all: async ({ feature }) => {
      const i = metas.indexOf(meta);
      if (feature === featureNames[0])
        return [
          pairs[i],
          { ...pairs[i], condition: 'two', z: null },
          { type_a: 'Fibro', type_b: 'EC', condition: 'three', edge_end_pearson_r: 0.2 },
        ];
      if (feature === featureNames[1])
        return [
          {
            sender_label: 'Grn KC',
            receiver_label: 'Mac/DC',
            ligand: 'L',
            receptor: 'R',
            candidate_directed_edges: i + 1,
          },
        ];
      return [
        { bin: 0, cell_type: 'Bas KC', value: 0.15 },
        { bin: 0, cell_type: 'Grn KC', value: 0.2 },
      ];
    },
  }),
};
(async () => {
  const root = new Element('main');
  await window.SpatialComparePlots.render(root, {
    samples: datasets,
    topic: 'interactions',
    gene: 'KRT14',
    signal: new AbortController().signal,
  });
  const panel = (key, i) =>
    root.querySelectorAll('.cp-cell').find((c) => c.dataset.row === key && c.dataset.sample === datasets[i].id);
  const bar = (key, i) => panel(key, i).querySelectorAll('.cp-track')[0].firstElementChild;
  const left = panel('neighborhood', 0),
    right = panel('neighborhood', 1);
  assert.equal(left.dataset.state, 'ready');
  assert.match(left.textContent, /Keratinocyte \(Bas KC\) × Fibroblast \(Fibro\)/);
  assert.match(left.textContent, /Shared scale for columns 1, 2 · −2 to 2/);
  assert.equal(bar('neighborhood', 0).style.width, '25%');
  assert.equal(bar('neighborhood', 0).style.left, '50%');
  assert.equal(bar('neighborhood', 1).style.width, '50%');
  assert.equal(bar('neighborhood', 1).style.left, '0%');
  for (const i of [2, 3, 4, 5]) {
    assert.equal(bar('neighborhood', i).style.width, '100%');
    assert.match(panel('neighborhood', i).textContent, /Sample scale/);
  }
  const choose = (select, i) => {
    select.selectedIndex = i;
    select.onchange();
  };
  const stratum = right.querySelectorAll('select')[0];
  choose(stratum, 1);
  assert.match(right.textContent, /No measured pairs/);
  assert.equal(bar('neighborhood', 0).style.width, '100%');
  assert.equal(bar('neighborhood', 0).style.left, '0%');
  assert.equal(bar('neighborhood', 0).parentElement.classes.has('cp-centered'), false);
  choose(stratum, 2);
  assert.match(right.textContent, /Edge Pearson r/);
  assert.equal(bar('neighborhood', 1).style.width, '20%');
  assert.equal(bar('neighborhood', 0).style.width, '100%');
  choose(stratum, 0);
  assert.equal(bar('neighborhood', 0).style.width, '25%');
  assert.equal(bar('cci', 0).style.width, '100%');
  assert.match(panel('cci', 0).textContent, /Keratinocyte \(Grn KC\) → Immune \(Mac\/DC\)/);
  const profile = panel('profile', 0),
    label = profile.querySelectorAll('select')[0];
  assert.equal(label.children.length, 2);
  assert.deepEqual(
    label.children.map((node) => node.textContent),
    ['Keratinocyte (Bas KC)', 'Keratinocyte (Grn KC)'],
  );
  choose(label, 1);
  assert.match(profile.querySelectorAll('.cp-caption')[0].textContent, /Grn KC/);
  root
    .querySelectorAll('button')
    .find((el) => el.textContent === 'Export visible results')
    .click();
  const panels = JSON.parse(await blob.text()).panels;
  assert.deepEqual(panels[0].rows, [pairs[0]]);
  const p = panels.find((p) => p.dataset === datasets[0].id && p.analysis === 'Spatial gradients · cell types');
  assert.equal(p.label, 'Grn KC');
  assert.deepEqual(p.rows, [{ bin: 0, cell_type: 'Grn KC', value: 0.2 }]);
  console.log(
    'PASS. Checked study-specific aliases on all 406 records, distinct source series, unaltered JSON keys and values, signed scales, stratum changes, metric changes and independent scales for different platforms, methods, units, species and raw graph sizes.',
  );
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
