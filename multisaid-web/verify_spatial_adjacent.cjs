/* Offline checks. Run with the preview build directory and the BIA file manifest.
   NODE_PATH=... node verify_spatial_adjacent.cjs <scratch> <files.json> */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');

const [root, manifest] = process.argv.slice(2);
const web = path.join(__dirname, 'shared_web');
const files = JSON.parse(fs.readFileSync(manifest));
const published = (files.items || files).filter(row => row.Type === 'H&E');
const code = fs.readFileSync(path.join(web,'assets/spatial-adjacent.js'),'utf8');
const html = fs.readFileSync(path.join(web,'assays/spatial/details.html'),'utf8')
  .replace(/<script [^>]+><\/script>/g, tag =>
    /\/(spatial-histology-index|multisaid-loading|spatial-adjacent)\.js/.test(tag) ? tag : '');
const base = 'https://ftp.ebi.ac.uk/biostudies/fire/S-BIAD/376/S-BIAD2376/Files/';

async function check(browser, width) {
  const page = await browser.newPage({viewport:{width, height:900}});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(6500);
  let requests = 0;
  let fail = false;
  let hold;
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'https://local.invalid') return route.abort();
    if (url.pathname === '/') return route.fulfill({body:html, contentType:'text/html'});
    const preview = url.pathname.startsWith('/assets/st-adjacent/');
    const local = path.join(preview ? root : web, url.pathname);
    if (preview) {
      ++requests;
      const hash = crypto.createHash('sha256').update(fs.readFileSync(local)).digest('hex');
      assert.equal(path.basename(local), hash+'.webp');
      await hold;
      if (fail) return route.fulfill({status:503});
    }
    if (fs.existsSync(local)) return route.fulfill({path:local});
    return route.abort();
  });
  await page.goto('https://local.invalid/');
  const datasets = await page.evaluate(() => {
    document.getElementById('detailSections').hidden = false;
    return Object.keys(window.STTissueIndex).filter(id => id.startsWith('human:S-BIAD2376:'));
  });
  assert.equal(datasets.length,114);
  const panel = page.locator('#st-adjacent');
  const summary = panel.locator('summary');
  const select = async id => {
    await page.evaluate(id => {
      document.getElementById('st-adjacent')?.remove();
      document.getElementById('detailId').removeAttribute('title');
      document.getElementById('detailId').title = id;
    }, id);
    await page.addScriptTag({content:code});
  };
  // The first sample resolves asynchronously, exercising the real observer.
  await page.evaluate(id => {document.getElementById('detailId').title=id;},
                      datasets.find(id => id.includes(':D082_')));
  await summary.waitFor();
  assert.equal(requests,0);
  assert.equal(await panel.evaluate(node=>node.open),false);
  assert.equal(await page.locator('#ov-tools #st-adjacent').count(),0);
  const spinner = page.locator('.multisaid-loading:visible');
  let release;
  hold = new Promise(resolve => { release = resolve; });
  await summary.press('Enter');
  await spinner.waitFor();
  assert.ok(await summary.evaluate(node => document.activeElement === node));
  assert.equal(await panel.locator('figure a').count(),2);
  await summary.press('Space');
  await spinner.waitFor({state:'hidden'});
  assert.equal(await panel.locator('img').count(),0);
  release();
  hold = null;
  fail = true;
  await summary.press('Enter');
  await page.waitForFunction(() => document.querySelectorAll('#st-adjacent .st-adjacent-preview').length === 2 &&
    [...document.querySelectorAll('#st-adjacent .st-adjacent-preview')].every(el=>el.innerText.includes('unavailable')));
  await spinner.waitFor({state:'hidden'});
  assert.ok(await summary.evaluate(node => document.activeElement === node));
  fail = false;
  await summary.press('Enter');
  await summary.press('Enter');
  await page.waitForFunction(()=>document.querySelectorAll('#st-adjacent img').length === 2);
  await spinner.waitFor({state:'hidden'});
  const geometry = await panel.evaluate(el => ({
    overflow: document.documentElement.scrollWidth - innerWidth,
    weight: getComputedStyle(el).fontWeight,
    heights: [...el.querySelectorAll('img')].map(im=>im.clientHeight),
    columns: new Set([...el.querySelectorAll('figure')].map(fig => fig.offsetLeft)).size,
  }));
  assert.ok(geometry.overflow <= 1 && geometry.heights.every(h=>h>120 && h<=300),JSON.stringify(geometry));
  assert.ok(+geometry.weight<=300);
  assert.equal(geometry.columns,width<600?1:2);
  if (process.env.SCREENSHOTS) await panel.screenshot({path:path.join(root,'adjacent-'+width+'.png')});
  const before = requests;
  let count=0, withImages=0;
  for (const id of datasets) {
    await select(id);
    const donor = id.split(':').pop().split('_')[0];
    const matches = published.filter(row=>row.DonorIDs.replaceAll('"','').split(',').includes(donor));
    const actual = await panel.locator('figure a').evaluateAll(links=>links.map(link=>link.href));
    assert.deepEqual(actual,matches.map(row=>base+row.path),id);
    if (!matches.length) {assert.equal(await panel.count(),0);continue;}
    ++count;
    const body = await panel.textContent();
    assert.match(body,/donor only/);
    assert.match(body,/ROI/);
    assert.match(body,/CC BY 4.0/);
    assert.ok(matches.every(row=>body.includes((row.Size/1e6).toFixed(1)+' MB')));
    if (matches.some(r=>r.DonorIDs.includes(','))) assert.match(body,/multiple donors/);
    if (matches.some(r=>r.Name.includes('_mohs') || r.Name.includes('panniculectomy'))) {
      assert.equal(await panel.locator('.st-adjacent-preview').count(),0);
    } else {
      assert.equal(await panel.locator('.st-adjacent-preview').count(),matches.length);
      ++withImages;
    }
  }
  for (const id of ['human:GSE312932:SSc1','human:S-BIAD2376:D082_SKIN_NS_S99_R01']) {
    await select(id);
    assert.equal(await panel.count(),0);
  }
  assert.equal(requests,before);
  assert.deepEqual([count,withImages],[110,99]);
  assert.deepEqual(errors,[]);
  console.log(width,geometry,count,'donor-linked samples,',withImages,'with tissue previews');
  await page.close();
}
(async()=>{
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME_PATH});
  try { for (const width of [1440,375]) await check(browser,width); }
  finally { await browser.close(); }
})().catch(error => {console.error(error);process.exitCode=1;});
