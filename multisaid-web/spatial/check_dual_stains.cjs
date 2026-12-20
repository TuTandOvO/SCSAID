// Run with CHROME_PATH set to isolated Chromium. To stage, pass a directory
// containing spatial-histology-index.js and the newly registered tissue previews.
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

  const stereo = sample === 'GSM9256713';
  const id = stereo ? 'mouse:GSE308952:' + sample : 'human:GSE312932:' + sample;
  const first = stereo ? 'Cell outlines' : 'H&E';
  const second = stereo ? 'ssDNA' : 'DAPI';
  const url = host + '/assays/spatial/regions.html?dataset=' + encodeURIComponent(id) + '#roi-selection';
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  const root = page.locator('#roi-selection .sx').first();
  const pair = root.locator('.st-tissue-pair').first();
  const group = pair.locator('.st-stain-control');
  const primary = group.getByRole('button', { name: first });
  const alternate = group.getByRole('button', { name: second });
  const ref = pair.locator('.st-tissue-image');
  const map = pair.locator('.sx-map');
  const spinner = page.locator('.multisaid-loading:popover-open');
  const idle = () => spinner.waitFor({ state: 'hidden' });
  await group.locator('button:enabled').first().waitFor();
  const info = await page.evaluate((id) => window.STTissueIndex[id], id);
  const secondaryFile = stereo ? info.ssDNA : info.dapi;
  if (stereo) {
    const receipt = require('./stereo_ssdna.json');
    assert.equal(secondaryFile, receipt.preview);
    assert.equal(info.file, receipt.outlines);
    assert.deepEqual(info.axes, [receipt.axis]);
    assert.equal(info.ssError95, receipt.error95);
    assert.equal(await group.getByRole('button').count(), 2);
  }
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
  assert.equal(await primary.getAttribute('aria-pressed'), 'true');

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
    if (stereo) {
      assert.match(note, /68,156 of 68,159/);
      assert.match(note, /tissue-scale/);
      assert.ok(note.includes(info.ssError95 + ' µm'), note);
      assert.doesNotMatch(note, /H&E|DAPI|no microscopy/);
      assert.equal(await scope.locator('.st-ssdna-preview').getAttribute('href'), preview(secondaryFile));
      continue;
    }
    assert.ok(note.includes('tissue-scale') && note.includes(info.error95 + ' µm'), note);
    const edge = info.missingHE === 1 ? '1 center lies' : info.missingHE.toLocaleString('en-US') + ' centers lie';
    assert.ok(note.includes(edge + ' at or beyond the H&E edge'), note);
    assert.notEqual(info.lossless, info.file);
    assert.equal(await scope.locator('.st-he-full').getAttribute('href'), preview(info.lossless));
    assert.equal(await scope.locator('.st-dapi-preview').getAttribute('href'), preview(secondaryFile));
  }
  await idle();
  const left = await pixels(map);
  const right = await pixels(ref);

  // Hold the first alternate image request to cancel it. Fail the next, then retry.
  const target = host + preview(secondaryFile);
  // Finish the intercepted abort before installing the next response. Otherwise
  // Chromium can combine the following request with the still-canceling one.
  let intercept;
  const held = new Promise(resolve => { intercept = resolve; });
  await page.route(target, route => intercept(route), { times: 1 });
  await alternate.press('Enter');
  const request = await held;
  const canceled = page.waitForEvent('requestfailed', r => r === request.request());
  await spinner.waitFor();
  assert.ok(await alternate.evaluate((el) => el === document.activeElement));
  await primary.press('Space');
  await request.abort();
  await canceled;
  await idle();
  assert.equal(await primary.getAttribute('aria-pressed'), 'true');
  await page.route(target, route => route.fulfill({ status: 503, headers: {'Cache-Control':'no-store'} }), { times: 1 });
  const failed = page.waitForResponse(target);
  await alternate.press('Enter');
  assert.equal((await failed).status(), 503);
  await group.getByText(new RegExp(second + ' unavailable')).waitFor();
  await idle();
  assert.deepEqual(await pixels(ref), right);

  const retried = page.waitForResponse(target);
  await alternate.press('Enter');
  const response = await retried;
  assert.equal(response.status(), 200, 'Retry of ' + target);
  await group.locator('button[aria-pressed=true]').filter({ hasText: second }).waitFor();
  await idle();
  assert.ok(await alternate.evaluate((el) => el === document.activeElement));
  assert.equal(await link.getAttribute('href'), preview(secondaryFile));
  assert.deepEqual(await pixels(map), left);
  assert.notDeepEqual(await pixels(ref), right);
  assert.ok((await ref.getAttribute('aria-label')).includes(second));
  if (process.env.ST_SCREENSHOTS) {
    await ref.evaluate(el=>el.scrollIntoView({block:'center', behavior:'instant'}));
    await page.screenshot({path:path.join(process.env.ST_SCREENSHOTS, sample+'-'+width+'.png')});
  }
  await primary.press('Space');
  assert.deepEqual(await pixels(ref), right);
  await alternate.press('Enter');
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
  console.log(width, sample, first, 'and', second, 'agree on', obs(1).length, 'observations');
  await page.context().close();
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try {
    const cases = [[1440,'GSM9256713'],[390,'GSM9256713'],
                   [1440,'SSc2'],[390,'SSc6'],[1440,'SSc5'],[390,'SSc5']];
    const selected = cases.filter(([,sample]) => !process.argv[3] || sample === process.argv[3]);
    assert.ok(selected.length, 'Unknown sample');
    for (const [width, sample] of selected) await test(browser, width, sample);
  } finally {
    await browser.close();
  }
})();
