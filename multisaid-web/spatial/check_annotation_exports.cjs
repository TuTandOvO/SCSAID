// Use --stage for local export scripts and an isolated malformed-label test.
// Both modes read the reviewed public sample data in a fresh headless browser.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const stage = process.argv.includes('--stage');
const site = 'https://skin-multisaid.com';
const dataset = 'human:GSE312129:SSC1';
const compare = 'human:GSE206391:P15509_1001_1'; // composition on adjacent pools
const aliases = ['Eccrine Sweat Gland Cell', 'Sweat gland epithelium'];
const formula = '\t=TEST("field,1")';

async function download(page, button) {
  const [file] = await Promise.all([page.waitForEvent('download'), button.click()]);
  return fs.readFileSync(await file.path(), 'utf8');
}

async function test(browser, width) {
  const mobile = width < 500;
  const page = await browser.newPage({ viewport: { width, height: 900 }, isMobile: mobile, hasTouch: mobile });
  page.setDefaultTimeout(75000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const q = (selector) => page.locator(selector);
  const idle = () => q('.multisaid-loading:popover-open').waitFor({ state: 'hidden' });
  const load = (name, hash = '') => visit(name, {dataset, compare, gene:'KRT14', topic:'expression'}, hash);
  if (stage) {
    const pages = ['cross-study', 'regions', 'architecture', 'details', 'index'];
    for (const name of pages) {
      await page.route(site + '/assays/spatial/' + name + '.html*', (route) =>
        route.fulfill({ path: path.join(__dirname, '../shared_web/assays/spatial', name + '.html') }));
    }
    await page.route(/^https:\/\/skin-multisaid\.com\/assets\/spatial-[\w-]+\.(js|css)(\?.*)?$/, route => {
      const file = path.join(__dirname, '../shared_web', new URL(route.request().url()).pathname);
      return fs.existsSync(file) ? route.fulfill({path:file}) : route.continue();
    });
  }

  if (stage) await page.route(site + '/assets/st-adjacent/*', route => {
    const dir = process.env.ST_ADJACENT;
    if (!dir) return route.continue();
    return route.fulfill({path: path.join(dir, path.basename(new URL(route.request().url()).pathname))});
  });
  const visit = async (name, params, hash) => {
    const url = site + '/assays/spatial/' + name + '.html?' + new URLSearchParams(params) + hash;
    assert.ok((await page.goto(url, {waitUntil:'domcontentloaded'})).ok());
  };
  const fits = async name => {
    await idle();
    await page.evaluate(() => document.fonts.ready);
    const section = {donor:'#st-adjacent', detail:'#spatial-map', architecture:'.st-marker-check', only:'.st-marker-check'}[name];
    if (section) await q(section).first().evaluate(e => e.scrollIntoView({block:'center', behavior:'instant'}));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name);
    if (process.env.ST_SCREENSHOTS) await page.screenshot({path:path.join(process.env.ST_SCREENSHOTS, name+'-'+width+'.png')});
  };
  await visit('index', {viewer:'matrix'}, '');
  await page.waitForFunction(() => document.getElementById('st-dataset-status')?.textContent.startsWith('40 of 406'));
  const links = await q('#st-dataset-rows a.cell-link').evaluateAll(els => els.map(el => el.href));
  assert.ok(links.length && links.every(url => new URL(url).searchParams.get('layer') === 'matrix'));
  await fits('browse');
  await visit('details', {dataset, layer:'matrix'}, '#spatial-map');
  await q('#ov-layer option[value=matrix]').waitFor({state:'attached'});
  assert.equal(await q('#ov-layer').inputValue(), 'matrix');
  assert.match(await q('#ov-count').textContent(), /45 of 737/);
  assert.match(await q('#ov-method').textContent(), /45 of 46 comparable spots/);
  await idle();
  await fits('detail');
  assert.ok(await page.evaluate(() =>
    ['ov-image-control', 'ov-overlay-control'].every(id => {
      const label = document.getElementById(id);
      return !label.hidden && getComputedStyle(label).flexDirection === 'row';
    })));
  await visit('details', {dataset:'human:S-BIAD2376:D077_SKIN_NS_S01_R01'}, '#spatial-map');
  const donor = q('#st-adjacent summary');
  await donor.waitFor();
  assert.equal(await q('#st-adjacent img').count(), 0);
  await donor.press('Enter');
  await page.waitForFunction(() => document.querySelectorAll('#st-adjacent img').length === 2);
  await idle();
  assert.ok(await donor.evaluate(e => document.activeElement === e));
  await donor.evaluate(e => e.scrollIntoView({block:'center'}));
  await fits('donor');
  for (const id of [dataset, 'human:E-MTAB-13084:WSSKNKCLsp10446617']) {
    await visit('architecture', {dataset:id}, '#cell-distribution');
    const card = q('#cell-distribution');
    const fit = card.locator('.st-matrix-toggle'), marker = card.locator('.st-marker-toggle');
    const title = card.locator('.mx-pair .mx-card h3').first();
    await fit.waitFor();
    if (id === dataset) await marker.check();
    else assert.equal(await marker.count(), 0);
    await fit.press('Space');
    assert.ok(await fit.isChecked() && await fit.evaluate(el => el === document.activeElement));
    if (id === dataset) assert.ok(!(await marker.isChecked()));
    assert.match(await title.textContent(), /scSAID RNA fit/);
    await card.locator('.st-marker-check').evaluate(e => e.scrollIntoView({block:'start'}));
    await fits(id === dataset ? 'architecture' : 'only');
    if (id === dataset) {
      await marker.check();
      assert.ok(!(await fit.isChecked()));
      await marker.uncheck();
    } else await fit.uncheck();
    assert.doesNotMatch(await title.textContent(), /scSAID/);
  }

  await load('cross-study');
  await q('#st-edit-samples').click();
  const filter = q('#sc-filters select[name=rna]');
  await filter.selectOption('Agreement layer');
  assert.match(await q('#sc-count').innerText(), /^40 of /);
  assert.equal(await q('.sc-table th').count(), await q('.sc-table tbody tr:visible').first().locator('td').count());
  await fits('filter');
  await q('#st-edit-samples').click();
  const save = q('.cp-intro button:enabled').first();
  for (const topic of ['expression', 'microenvironment']) {
    if (topic !== 'expression') await q('[data-topic=microenvironment]').click();
    await save.waitFor();
    const toggle = q('.cp-cell .st-marker-toggle').first();
    const fit = q('.cp-cell .st-matrix-toggle').first();
    let original;
    for (const mode of ['recorded', 'marker', 'matrix', 'reset']) {
      if (mode === 'marker') await toggle.check();
      if (mode === 'matrix') await fit.check();
      if (mode === 'reset') await fit.uncheck();
      assert.equal(await toggle.isChecked(), mode === 'marker');
      assert.equal(await fit.isChecked(), mode === 'matrix');
      const { panels } = JSON.parse(await download(page, save));
      const [one, two] = panels;
      assert.match(one.sample_annotation.method, /cell2location/);
      const summary = one.label_summary;
      assert.equal(summary.observations, 737);
      assert.equal(summary.rows.reduce((n, row) => n + row.count, 0), summary.observations);
      const sweat = summary.rows.filter((r) => r.source_label === aliases[0]);
      assert.equal(sweat.reduce((n, r) => n + r.count, 0), 60);
      assert.ok(sweat.every((r) => r.standardized_label === aliases[1]));
      assert.match(one.sample_annotation.matrix_check, /45 of 46 comparable spots/);
      if (mode === 'recorded') original = one.values;
      if (topic === 'expression' || mode === 'reset') assert.deepEqual(one.values, original);
      if (mode === 'marker' || mode === 'matrix') {
        assert.equal(summary.rows.reduce((n, r) => n + (r.displayed_label ? r.count : 0), 0), mode === 'matrix' ? 45 : 32);
        assert.equal(Boolean(one.matrix_check), mode === 'matrix');
        assert.equal(Boolean(one.marker_check), mode === 'marker');
      } else assert.ok(summary.rows.every((r) => r.standardized_label === r.displayed_label));
      if (topic === 'expression') {
        assert.equal(two.label_summary.status, 'separate_grid');
        assert.equal(two.cell_labels, undefined);
      } else {
        assert.equal(two.label_summary.observations, 189);
        assert.equal(two.ids.length, 189);
        assert.equal(two.label_summary.rows.find((r) => r.source_label === 'unresolved').count, 154);
      }
    }
  }

  if (stage && mobile) await page.route(site + '/api/review/spatial/analysis?**', async (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('view') !== 'overview-map' || params.get('dataset') !== dataset) return route.continue();
    const response = await route.fetch();
    const map = await response.json();
    map.layers.cell.labels = map.layers.cell.labels.map((x) => x === 'Smooth Muscle Cell' ? formula : x);
    await route.fulfill({ response, json: map });
  });
  await load('regions', '#roi-selection');
  const root = q('#roi-selection .sx').first();
  for (const id of [dataset, compare]) {
    if (id === compare) await root.locator('select.sx-sample').selectOption(id);
    await root.locator('.st-tissue-image[aria-label*="' + id.split(':')[2] + '"]').waitFor();
    await idle();
    const entry = root.locator('details.sx-coordinates');
    await entry.locator('summary').first().click();
    for (const input of await entry.locator('input').all()) await input.fill(await input.getAttribute('placeholder'));
    await entry.getByRole('button', { name: 'Add rectangle' }).click();
    await idle();
  }
  const csv = await download(page, root.locator('[data-export]'));
  const rows = csv.trimEnd().split('\r\n').map((line) =>
    [...line.matchAll(/"((?:""|[^"])*)"(?:,|$)/g)].map((m) => m[1].replaceAll('""', '"')));
  const header = rows.shift();
  assert.equal(header[3], 'Observation');
  assert.equal(header.at(-1), 'Polygon');
  assert.ok(rows.every((r) => r.length === header.length && r[3] && JSON.parse(r.at(-1)).length === 4));
  const raw = header.indexOf('Source cell label'), status = header.indexOf('Annotation status');
  const method = header.indexOf('Annotation method');
  const first = rows.filter((r) => r[1] === dataset), second = rows.filter((r) => r[1] === compare);
  assert.equal(first.length, 737);
  assert.equal(second.length, 816);
  // This sample has 189 RNA pools. Its author tissue labels belong to the
  // native 816 spots and must remain separate from that cell annotation.
  const author = header.indexOf('Author sample');
  assert.ok(author > 0);
  assert.deepEqual(header.slice(author, author + 3), ['Author sample', 'Author region', 'Region source']);
  assert.ok(first.every(r => !r[author] && !r[author+1] && !r[author+2]));
  assert.ok(second.every(r => r[author] === 'P15509_1001' &&
    r[author+2] === 'GSM6252911 · Supplementary Fig. 3A'));
  assert.equal(second.filter(r => r[author+1]).length, 22);
  const tissue = require('./author_sections_GSE206391.json');
  const ordered = tissue.sections[compare].codes;
  assert.equal(ordered.length, second.length);
  const axis = require('node:crypto').createHash('sha256').update(JSON.stringify(second.map(r => r[3]))).digest('hex');
  assert.equal(axis, tissue.sections[compare].axis);
  second.forEach((r,i) => assert.equal(r[author+1], ordered[i] === '.' ? '' :
    tissue.labels[ordered.charCodeAt(i)-65]));
  assert.equal(first.filter((r) => r[raw] === aliases[0] && r[8] === aliases[1]).length, 60);
  assert.equal(first.filter((r) => r[raw] === 'unresolved' && r[status] === 'Unresolved').length, 458);
  assert.ok(first.every((r) => r[method].includes('cell2location')));
  assert.ok(second.every((r) => !r[8] && !r[raw] && r[status] === 'Separate grid' && r[method].includes('scSAID')));
  if (!(stage && mobile)) {
    const col = header.indexOf('Matrix evidence');
    assert.ok(col > 0);
    assert.equal(first.filter(r => r[col] && r[col] !== 'No demonstrated agreement').length, 45);
    assert.ok(second.every(r => !r[col] && r[col-1] === 'Unavailable'));
  }
  if (stage && mobile) assert.equal(first.filter((r) => r[raw] === "'" + formula && r[status] === 'Unmapped').length, 32);
  assert.deepEqual(errors, []);
  await page.context().close();
  console.log(width, 'verified grouped source and displayed labels, native and pooled axes, multi-sample ROI provenance');
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try {
    for (const width of [1440, 390, 320]) await test(browser, width);
  } finally {
    await browser.close();
  }
})();
