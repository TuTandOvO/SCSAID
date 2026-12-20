// Run against the public site with CHROME_PATH set to an isolated Chromium binary.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const a = 'human:GSE312129:SSC1',
  b = 'human:GSE206391:P15509_1001_1';
const check = (p) => p.waitForFunction(() => !document.querySelector('.multisaid-loading:popover-open'));

async function checkRegionLauncher(page, width) {
  const host = page.locator('#research-assistant');
  const floating = host.locator('#launch');
  const mobile = width <= 640;
  const trigger = mobile ? page.locator('.st-ask-assistant') : floating;
  await trigger.waitFor();
  assert.equal(await page.getByRole('button', { name: 'AI Assistant', exact: true }).count(), 1);
  assert.equal(await floating.isVisible(), !mobile);
  if (mobile) {
    const back = await page.locator('.sample-browser-back').boundingBox();
    const box = await trigger.boundingBox();
    assert.ok(back.x + back.width <= box.x && back.y < box.y + box.height && box.y < back.y + back.height);
  }
  await trigger.press('Enter');
  await host.locator('#side textarea').waitFor();
  await page.keyboard.press('Escape');
  await host.locator('#side').waitFor({ state: 'hidden' });
  assert.ok(await trigger.evaluate((el) => el === el.getRootNode().activeElement));
}

async function run(browser) {
  const errors = [];
  async function open(width, page, params, hash) {
    const mobile = width < 500;
    const p = await browser.newPage({
      viewport: { width, height: mobile ? 844 : 970 },
      hasTouch: mobile,
      isMobile: mobile,
    });
    p.setDefaultTimeout(75000);
    p.on('pageerror', (e) => errors.push(e.message));
    const url = new URL(page + '.html', 'https://skin-multisaid.com/assays/spatial/');
    url.search = new URLSearchParams(params);
    url.hash = hash;
    const response = await p.goto(url.href, { waitUntil: 'domcontentloaded' });
    assert.ok(response.ok());
    return p;
  }
  for (const width of [1440, 390]) {
    let p = await open(width, 'architecture', { dataset: a, gene: 'COL1A2', compare: b }, '#cell-distribution');
    const card = p.locator('#cell-distribution .mx').first();
    const mode = card.locator('select:has(option[value="Label frequencies"])').first();
    await mode.waitFor();
    for (const name of ['Label frequencies', 'Enrichment', 'Spatial Map']) {
      await mode.selectOption(name);
      if (name === 'Spatial Map') {
        assert.equal(await card.locator('.st-histology-context:visible').count(), 0);
        await card.locator('.st-tissue-image:visible').first().waitFor();
      } else {
        const ref = card.locator('.st-histology-context:visible');
        await ref.locator('img').waitFor();
        const query = new URL(await ref.locator('a[data-region-source]').getAttribute('href')).searchParams;
        assert.equal(query.get('dataset'), a);
        assert.equal(query.get('compare'), b);
        assert.equal(query.get('gene'), 'COL1A2');
      }
      console.log(width, name, 'reference ok');
    }
    await p.context().close();
    p = await open(width, 'regions', { dataset: a, compare: b, gene: 'KRT14' }, '#roi-selection');
    const region = p.locator('#roi-selection .sx').first();
    const gene = region.locator('input[type=search]').first();
    const img = region.locator('.st-tissue-image').first();
    async function select() {
      await check(p);
      await img.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      const r = await img.boundingBox(),
        pt = (x, y) => [r.x + x * r.width, r.y + y * r.height];
      if (width > 600) {
        await p.mouse.move(...pt(0.2, 0.2));
        await p.mouse.down();
        await p.mouse.move(...pt(0.8, 0.8), { steps: 6 });
        await p.mouse.up();
      } else {
        await p.touchscreen.tap(...pt(0.2, 0.2));
        await p.touchscreen.tap(...pt(0.8, 0.8));
      }
    }
    await img.waitFor();
    await checkRegionLauncher(p, width);
    await select();
    await region.locator('[data-export]:enabled').waitFor();
    if (!(await gene.isVisible())) await region.locator('.sx-find').first().click();
    await gene.fill('COL1A1');
    await gene.press('Enter');
    await p.waitForFunction(
      () =>
        location.href.includes('gene=COL1A1') &&
        document.querySelector('#region-comparison .sx table')?.innerText.includes('COL1A1'),
    );
    await check(p);
    await region.locator('select.sx-sample').selectOption(b);
    await p.waitForFunction(
      (b) => document.querySelector('#roi-selection .sx .st-tissue-image')?.ariaLabel.includes(b.split(':').at(-1)),
      b,
    );
    assert.equal(await gene.inputValue(), 'COL1A1');
    assert.equal(new URL(p.url()).searchParams.get('gene'), 'COL1A1');
    await select();
    await p.waitForFunction(() => document.querySelectorAll('#region-comparison .sx table tbody tr').length >= 2);
    const summary = await p.locator('#region-comparison .sx table').first().innerText();
    console.log(width, 'checked two regions across samples');
    assert.equal(summary.match(/COL1A1/g)?.length, 2);
    assert.ok(!summary.includes('KRT14') && summary.includes(a) && summary.includes(b));
    assert.equal(
      await p.locator('#region-comparison .sx .st-histology-context a[href*="regions.html"]').count(),
      0,
    );
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await p.context().close();
  }
  for (const width of [1440, 390]) await checkAreas(open, width);
  assert.deepEqual(errors, []);
}

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH });
  try {
    await run(browser);
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

async function checkAreas(open, width) {
  const dataset = 'human:GSE319968:GSE319968';
  const p = await open(width, 'regions', { dataset }, '#roi-selection');
  const q = (s) => p.locator(s);
  const main = q('#roi-selection .sx').first();
  const form = main.locator('form[data-native]');
  const input = form.locator('textarea');
  await input.waitFor();
  const rosters = await p.evaluate(() =>
    Object.keys(STScopeData).filter((id) => /GeoMx/.test(STScopeData[id].platform)),
  );
  assert.equal(rosters.length, 8);
  const expected = [];
  let n = 0;
  for (const id of [dataset, ...rosters.filter((k) => k !== dataset)]) {
    if (id !== dataset) await main.locator('.sx-sample').selectOption(id);
    await p.waitForFunction(
      (id) =>
        window.STReview.active === id && document.querySelector('#roi-selection .sx form[data-native] textarea'),
      id,
    );
    const boxes = main.locator('tbody input[type=checkbox]');
    const ids = await p.evaluate(
      async (dataset) => (await STReview.api({ view: 'overview-map', dataset })).ids,
      id,
    );
    assert.equal(await boxes.count(), ids.length);
    n += ids.length;
    if (id === dataset) {
      await boxes.first().focus();
      await boxes.first().press('Space');
      assert.equal(await input.inputValue(), ids[0]);
      assert.ok(await boxes.first().evaluate((el) => el === document.activeElement));
      await form.getByRole('button', { name: 'Reset selection' }).click();
      assert.equal(await input.inputValue(), '');
      assert.ok(!(await boxes.first().isChecked()));
      await input.fill('unknown-test-id');
      await form.getByRole('button', { name: 'Add source region' }).click();
      await form.getByText(/absent from this sample/).waitFor();
      await form.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    }
    await input.fill(ids.slice(0, 2).join('\n'));
    assert.equal(await main.locator('tbody input:checked').count(), 2);
    await form.getByRole('button', { name: 'Add source region' }).click();
    await form.getByText(/added with 2 observations/).waitFor();
    assert.equal(await q('[data-native-summary] tbody tr').count(), expected.length / 2 + 1);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    for (const a of ids.slice(0, 2)) expected.push(id + '|' + a);
  }
  assert.equal(n, 751);
  const [d] = await Promise.all([p.waitForEvent('download'), q('button[data-native-save]').click()]);
  const lines = fs
    .readFileSync(await d.path(), 'utf8')
    .trimEnd()
    .split('\n')
    .map((line) => line.split('\t'));
  const head = lines.shift();
  assert.deepEqual(lines.map((r) => r[1] + '|' + r[head.indexOf('obs_id')]).sort(), expected.sort());
  await q('[data-native-summary] tbody button').first().click();
  assert.equal(await q('[data-native-summary] tbody tr').count(), 7);
  console.log(
    width,
    n,
    'area checkboxes, 8 samples, 16 exact exported IDs, keyboard, reset, unknown-ID and removal passed',
  );
  await p.context().close();
}
