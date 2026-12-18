// Run against the public site with CHROME_PATH set to an isolated Chromium binary.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const a = 'human:GSE312129:SSC1',
  b = 'human:GSE206391:P15509_1001_1';
const check = (p) => p.waitForFunction(() => !document.querySelector('.multisaid-loading:popover-open'));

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
