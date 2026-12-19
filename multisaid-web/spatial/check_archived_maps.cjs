// Run with playwright-core and CHROME_PATH. Pass --stage to test local UI assets over public data.
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright-core');
const site = 'https://skin-multisaid.com/assays/spatial/';
const a = 'human:GSE312129:SSC1';
const b = 'human:GSE206391:P15509_1001_1';
const area = 'human:GSE319968:GSE319968';
const stage = process.argv.includes('--stage');
const errors = [];

async function check(browser, width, name) {
  const roi = name === 'regions';
  const page = await browser.newPage({
    viewport:{width, height:900}, isMobile:width < 500, hasTouch:width < 500,
  });
  page.setDefaultTimeout(75000);
  page.on('pageerror', e => errors.push(e.message));
  if (stage) await page.route(/\/assets\/spatial-results\.(?:js|css)(?:\?|$)/, route =>
    route.fulfill({path:path.join(__dirname,'../shared_web',new URL(route.request().url()).pathname)}));
  const idle = () => page.waitForFunction(() => !document.querySelector('.multisaid-loading:popover-open'));
  const id = roi ? 'roi-selection' : 'svg-go';
  const extra = page.locator('#' + id + (roi ? ' .sx-more' : ' .mx-extra'));
  const panel = extra.locator('[data-panel="' + id + '"]');
  const picker = panel.locator('.sr-select [data-choose]');
  async function inspect(dataset) {
    const ref = panel.locator('.sr-map-frame [data-reference="' + dataset + '"]');
    await ref.waitFor();
    await ref.locator('img').evaluate(image => image.decode());
    const digest = await page.evaluate(k => window.STTissueIndex[k].file, dataset);
    assert.ok((await ref.locator('img').getAttribute('src')).endsWith('/' + digest + '.webp'));
    assert.match(await ref.innerText(), /Separate view/);
    assert.equal(await panel.locator('.sr-map-frame svg image').count(), 0);
    assert.equal(await panel.locator('.sr-map-frame').count(), 1);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await idle();
    return ref;
  }
  const url = new URL(name + '.html', site);
  url.search = new URLSearchParams({dataset:a, gene:'KRT14'});
  url.hash = id;
  await page.goto(url.href, {waitUntil:'domcontentloaded'});
  await extra.locator(':scope > summary').click();
  const first = await inspect(a);
  if (roi) {
    const main = page.locator('#roi-selection .sx .sx-sample');
    // Hold only this tab's next sample request open until another sample wins.
    let release;
    const pause = new Promise(resolve => { release = resolve; });
    const match = url => url.searchParams.get('view') === 'review-index' && url.searchParams.get('dataset') === b;
    await page.route(match, async route => { await pause; await route.abort(); }, {times:1});
    await picker.focus();
    const held = page.waitForRequest(r => match(new URL(r.url())));
    await picker.selectOption(b);
    await held;
    assert.equal(await first.count(), 0);
    assert.ok(await picker.isEnabled());
    assert.ok(await page.evaluate(() => {
      const spinner = document.querySelector('.multisaid-loading:popover-open');
      if (!spinner || getComputedStyle(spinner).pointerEvents !== 'none') return false;
      const r = spinner.getBoundingClientRect();
      return Math.abs(r.x+r.width/2-innerWidth/2)<2 && Math.abs(r.y+r.height/2-innerHeight/2)<2;
    }));
    await picker.selectOption(area);
    release();
    await panel.locator('[data-row]').first().waitFor({state:'attached'});
    await idle();
    assert.equal(await picker.inputValue(), area);
    assert.equal(await panel.locator('[data-reference]').count(), 0);
    await picker.selectOption(b);
    await inspect(b);
    assert.equal(await main.inputValue(), a);
    assert.equal(await picker.inputValue(), b);
    assert.ok(await picker.evaluate(node => node === document.activeElement));
    await page.route(url => url.searchParams.get('view') === 'review-index' && url.searchParams.get('dataset') === a,
      route => route.fulfill({status:503}), {times:1});
    await picker.selectOption(a);
    await panel.getByText('This result could not be read.', {exact:false}).waitFor();
    await inspect(b);
    assert.equal(await picker.inputValue(), b);
    assert.equal(await main.inputValue(), a);
  } else {
    // The chart comes from the selected ranking row and can differ from the page's gene.
    const row = panel.locator('.sr-ranking [data-row]').first();
    const gene = (await row.locator('td:visible').first().innerText()).trim();
    const action = first.locator('a[href*="regions.html"]');
    assert.equal(new URL(await action.getAttribute('href')).searchParams.get('gene'), gene);
    const mode = panel.locator('.sr-ranking [data-display]').first();
    await mode.focus();
    await mode.selectOption('raw_library_size');
    await inspect(a);
    assert.ok(await mode.evaluate(node => node === document.activeElement));
    await mode.selectOption('source_value');
    await inspect(a);
    assert.equal(new URL(await action.getAttribute('href')).searchParams.get('gene'), gene);
    assert.equal(await panel.locator('.sr-supplement [data-reference]').count(), 0);
  }
  assert.deepEqual(errors, []);
  console.log('Verified archive references', name, width);
  await page.context().close();
}

(async () => {
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME_PATH});
  try {
    for (const width of [1440, 390]) {
      for (const name of ['regions', 'molecular']) await check(browser, width, name);
    }
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
