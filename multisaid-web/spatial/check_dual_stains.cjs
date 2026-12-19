// Run with CHROME_PATH set to isolated Chromium. To stage, pass a directory
// containing spatial-histology-index.js and the newly registered H&E previews.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');

const stage = process.argv[2];
const host = 'https://skin-multisaid.com';
const pixels = (canvas) => canvas.evaluate(async (c) => {
  const bytes = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
});

async function test(browser, width, sample) {
  const mobile = width < 500;
  const page = await browser.newPage({
    viewport: { width, height: mobile ? 844 : 970 }, isMobile: mobile, hasTouch: mobile,
  });
  page.setDefaultTimeout(60000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  if (stage) await page.route(host + '/assets/**', (route) => {
    const f = path.basename(new URL(route.request().url()).pathname);
    if (/^spatial-histology\.(js|css)$/.test(f))
      return route.fulfill({ path: path.join(__dirname, '../shared_web/assets', f) });
    if (f === 'spatial-histology-index.js' || (f.endsWith('.webp') && fs.existsSync(path.join(stage, f))))
      return route.fulfill({ path: path.join(stage, f) });
    return route.continue();
  });

  const id = 'human:GSE312932:' + sample;
  const url = host + '/assays/spatial/regions.html?dataset=' + encodeURIComponent(id) + '#roi-selection';
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  const root = page.locator('#roi-selection .sx').first();
  const pair = root.locator('.st-tissue-pair').first();
  const group = pair.locator('.st-stain-control');
  const he = group.getByRole('button', { name: 'H&E' });
  const dapi = group.getByRole('button', { name: 'DAPI' });
  const ref = pair.locator('.st-tissue-image');
  const map = pair.locator('.sx-map');
  const spinner = page.locator('.multisaid-loading:popover-open');
  const idle = () => spinner.waitFor({ state: 'hidden' });
  await group.locator('button:enabled').first().waitFor();
  const info = await page.evaluate((id) => window.STTissueIndex[id], id);
  if (sample === 'SSc5') {
    const receipt = require('./xenium_affines.json')[id];
    assert.equal(info.missingHE, 932);
    assert.equal(info.error95, 1.1);
    assert.equal(info.file, receipt.preview);
    assert.equal(info.lossless, receipt.webp);
  }
  const preview = (hash) => '/assets/st-histology/' + hash + '.webp';
  const link = pair.locator('.st-tissue-reference a').first();
  assert.equal(await link.getAttribute('href'), preview(info.file));
  assert.equal(await he.getAttribute('aria-pressed'), 'true');

  async function drag(start, end, touch = false) {
    await ref.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const r = await ref.boundingBox();
    const point = (frac) => [r.x + frac * r.width, r.y + frac * r.height];
    if (touch) {
      await page.touchscreen.tap(...point(start));
      await page.touchscreen.tap(...point(end));
    } else {
      await page.mouse.move(...point(start));
      await page.mouse.down();
      await page.mouse.move(...point(end), { steps: 5 });
      await page.mouse.up();
    }
  }
  await idle();
  await root.locator('.sx-controls summary').click();
  await root.locator('[data-plus]').click();
  await root.locator('[data-mode]').selectOption('pan');
  await drag(0.45, 0.5);
  await root.locator('[data-mode]').selectOption('rect');
  await drag(0.2, 0.8, mobile);
  await root.locator('[data-export]:enabled').waitFor();
  const card = page.locator('#region-comparison .sx .st-histology-context').first();
  await card.locator('img').waitFor();
  assert.equal(await card.locator('img').getAttribute('src'), host + preview(info.file));
  assert.equal(await card.locator('.st-stain-control').count(), 0);
  for (const scope of [pair, card]) {
    const note = await scope.locator('.st-tissue-credit').innerText();
    assert.ok(note.includes('tissue-scale') && note.includes(info.error95 + ' µm'), note);
    const edge = info.missingHE === 1 ? '1 center lies' : info.missingHE.toLocaleString('en-US') + ' centers lie';
    assert.ok(note.includes(edge + ' at or beyond the H&E edge'), note);
    assert.notEqual(info.lossless, info.file);
    assert.equal(await scope.locator('.st-he-full').getAttribute('href'), preview(info.lossless));
    assert.equal(await scope.locator('.st-dapi-preview').getAttribute('href'), preview(info.dapi));
  }
  await idle();
  const left = await pixels(map);
  const right = await pixels(ref);

  // Hold the first DAPI request to cancel it. Fail the next, then retry.
  const target = host + preview(info.dapi);
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  await page.route(target, async (route) => { await held; await route.abort(); }, { times: 1 });
  const requested = page.waitForRequest(target);
  await dapi.press('Enter');
  await requested;
  await spinner.waitFor();
  assert.ok(await dapi.evaluate((el) => el === document.activeElement));
  await he.press('Space');
  release();
  await idle();
  assert.equal(await he.getAttribute('aria-pressed'), 'true');
  await page.route(target, (route) => route.fulfill({ status: 503 }), { times: 1 });
  await dapi.press('Enter');
  await group.getByText(/DAPI unavailable/).waitFor();
  await idle();
  assert.deepEqual(await pixels(ref), right);

  await dapi.press('Enter');
  await group.locator('button[aria-pressed=true]:has-text("DAPI")').waitFor();
  await idle();
  assert.ok(await dapi.evaluate((el) => el === document.activeElement));
  assert.equal(await link.getAttribute('href'), preview(info.dapi));
  assert.deepEqual(await pixels(map), left);
  assert.notDeepEqual(await pixels(ref), right);
  await he.press('Space');
  assert.deepEqual(await pixels(ref), right);
  await dapi.press('Enter');
  await drag(0.2, 0.8, mobile);
  await idle();
  const [download] = await Promise.all([page.waitForEvent('download'), root.locator('[data-export]').click()]);
  const csv = fs.readFileSync(await download.path(), 'utf8').trim().split('\r\n').slice(1);
  const obs = (roi) => csv.filter((line) => line.startsWith('"' + roi + '",')).map((line) => line.split('","')[3]);
  assert.ok(obs(1).length > 10);
  const polygon = (roi) => csv.find((line) => line.startsWith('"' + roi + '",'))?.split('","').at(-1);
  assert.equal(polygon(2), polygon(1));
  assert.equal(obs(2).length, obs(1).length);
  assert.deepEqual(obs(2), obs(1));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  assert.deepEqual(errors, []);
  console.log(width, sample, 'H&E and DAPI agree on', obs(1).length, 'observations');
  await page.context().close();
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try {
    await test(browser, 1440, 'SSc2');
    await test(browser, 390, 'SSc6');
    await test(browser, 1440, 'SSc5');
    await test(browser, 390, 'SSc5');
  } finally {
    await browser.close();
  }
})();
