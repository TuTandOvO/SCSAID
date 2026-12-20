'use strict';

// With SUPPLEMENT_STAGE, serve built assets in an isolated context. The public
// source files remain on their real origin. Without it, test production directly.
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const origin = 'https://skin-multisaid.com';
const stage = process.env.SUPPLEMENT_STAGE && path.resolve(process.env.SUPPLEMENT_STAGE);
const out = process.env.SUPPLEMENT_QA;
const base = '/data/assay-supplement/';
const browserPath = base + '20261215-v3/manifest.json';
const packagePath = base + 'release-manifest-20261220-v1.json';
const frozen = fs.readFileSync(path.join(__dirname, '../releases/assay-supplement-20261215-v3.json'));
const files = JSON.parse(frozen).files;
const sha = data => createHash('sha256').update(data).digest('hex');
const id = file => file.path.slice(base.length, -5);
const verifyFocus = async control => assert(await control.evaluate(n => n === document.activeElement));
const gotoSection = (p, query='') => p.goto(origin+'/releases/'+query+'#release-files', {waitUntil:'load'});
const status = (p, part) => p.locator('#release-status').filter({hasText:part}).waitFor();
const hidden = p => p.locator('.multisaid-loading').waitFor({state:'hidden'});

async function save(p, selector) {
  const [download] = await Promise.all([p.waitForEvent('download'), p.locator(selector).click()]);
  assert.equal(await download.failure(), null);
  return fs.readFileSync(await download.path());
}

async function verifyPage(page, width) {
  const dimensions = await page.evaluate(() => {
    const style = selector => getComputedStyle(document.querySelector(selector));
    return [document.documentElement.scrollWidth, innerWidth, style('.topbar').height,
      style('#release-export').fontWeight, style('#release-python code').fontWeight,
      style('#release-python code').fontFamily, style('#omics-title').fontWeight];
  });
  assert.equal(dimensions[0], width);
  assert.equal(dimensions[1], width);
  assert.deepEqual(dimensions.slice(2, 5), ['50px','200','300']);
  assert.match(dimensions[5], /Inter Variable/);
  assert.equal(dimensions[6], '300');
}

async function downloads(p, width) {
  await gotoSection(p);
  await status(p, '214 of 214 files');
  await hidden(p);
  assert.equal(await p.locator('#release-manifest').getAttribute('href'),origin+packagePath);
  assert.deepEqual(await save(p,'#release-index'), frozen);
  const client = await save(p,'#release-manifest');
  assert.equal(sha(client),'1ea98ae101958750a7a9386b5c9f090b3e6bda70fa0c7e1c2010b193c5159682');
  const rows = JSON.parse(client).artifacts;
  assert.equal(rows.length,files.length);
  const tsv = await save(p,'#release-export');
  const lines = tsv.toString().trimEnd().split('\n');
  assert.equal(lines.length,215);
  assert.equal(lines.shift(),'assay\tdescription\tstudy\tsample\tbytes\tsha256\turl\tartifact_id\tmanifest_url');
  for (const [i, file] of files.entries()) {
    assert.deepEqual(rows[i], {...file,id:id(file),path:file.path.slice(base.length)});
    assert.deepEqual(lines[i].split('\t'),[file.assay,file.description,file.study,file.sample,
      String(file.bytes),file.sha256,origin+file.path,id(file),origin+packagePath]);
  }
  if (out) fs.writeFileSync(path.join(out,'supplements-'+width+'.tsv'),tsv);
  await p.locator('#release-next').click();
  assert.equal(await p.locator('#release-range').innerText(),'9–16 of 214');
  await p.locator('#release-prev').click();
  await p.locator('#release-query').fill('no-matching-file');
  await status(p,'No matching');
  assert(await p.locator('#release-export').isDisabled());
  await p.locator('#release-filters [type=reset]').click();
  await status(p,'214 of 214');
  for (const assay of ['ST','microRNA','Histone','ATAC','WGBS']) {
    await p.selectOption('#release-assay',assay);
    await status(p, files.filter(f=>f.assay===assay).length+' of 214 files');
  }
  const file = files.find(x => x.assay==='WGBS');
  await p.locator('#release-query').fill(id(file));
  await p.locator('#release-list summary').click();
  assert.equal(await p.locator('#release-list code').first().innerText(),id(file));
  await p.locator('#release-list button').click();
  assert.equal(await p.evaluate(()=>navigator.clipboard.readText()),id(file));
  assert.equal((await save(p, '#release-export')).toString().trimEnd().split('\n').length,2);
  await p.locator('#release-files').evaluate(e=>e.scrollIntoView());
  await verifyPage(p,width);
  if (out) await p.screenshot({path:path.join(out,'supplement-'+width+'.png')});
  const link=p.locator('#release-list a');
  await link.focus();
  const [dl]=await Promise.all([p.waitForEvent('download'),link.press('Enter')]);
  assert.equal(sha(fs.readFileSync(await dl.path())),file.sha256);
  await hidden(p);
  await verifyFocus(link);
  const next=files.find(x=>x.sample==='GSM7108145');
  await gotoSection(p,'?assay=ATAC&file='+encodeURIComponent(id(next)));
  await status(p,'1 of 214 files');
  assert.equal(sha(await save(p,'#release-list a')),next.sha256);
  for (const selector of ['#release-python','#release-r']) {
    await p.locator(selector+' summary').click();
    const text=await p.locator(selector+' pre').last().innerText();
    assert(text.includes(origin+packagePath) && text.includes('"'+id(file)+'"'));
  }
  await p.locator('#programmatic-access').evaluate(e=>e.scrollIntoView());
  await verifyPage(p,width);
  if (out) await p.screenshot({path:path.join(out,'packages-'+width+'.png')});
  console.log('Verified',stage?'stage':'online',width,'214 records, both indexes, two downloads, filters, TSV, IDs, focus and layout');
}

async function spinner(p,control) {
  await p.locator('.multisaid-loading__ring').waitFor({state:'visible'});
  const centered = await p.evaluate(()=>{
    const ring=document.querySelector('.multisaid-loading__ring').getBoundingClientRect();
    return Math.abs((ring.left+ring.right)/2-innerWidth/2)<1 &&
      Math.abs((ring.top+ring.bottom)/2-innerHeight/2)<1 &&
      getComputedStyle(document.querySelector('.multisaid-loading')).pointerEvents==='none';
  });
  assert(centered);
  await verifyFocus(control);
  assert(await p.locator('#release-query').isEnabled());
}

async function errors(p,width) {
  let mode='bad', count=0;
  p.on('download',()=>count++);
  const bad=Buffer.from(frozen);
  bad[30]^=1;
  await p.route(origin+browserPath, async route=>{
    if(mode==='wait') await new Promise(resolve=>setTimeout(resolve,750));
    return route.fulfill({body:mode==='bad'?bad:frozen,contentType:'application/json'});
  });
  await gotoSection(p,'?assay=WGBS');
  await status(p,'unavailable');
  const retry=p.locator('#release-retry');
  mode='wait';
  await retry.focus();
  await retry.press('Enter');
  await spinner(p,retry);
  await retry.press('Enter');
  await status(p,'canceled');
  await hidden(p);
  await verifyFocus(retry);
  await retry.press('Enter');
  await spinner(p,retry);
  await status(p,'1 of 214');
  await hidden(p);
  await verifyFocus(retry);
  const file=files.find(x=>x.assay==='WGBS');
  await p.route(origin+file.path,async route=>{
    if(mode==='wait') await new Promise(resolve=>setTimeout(resolve,1000));
    if(mode==='fail') return route.fulfill({status:503});
    return route.fulfill({body:Buffer.alloc(mode==='short'?1:file.bytes,32)});
  });
  const link=p.locator('#release-list a');
  const message=p.locator('#release-list [role=status]');
  await link.focus();
  await link.press('Enter');
  await spinner(p,link);
  await link.press('Enter');
  await message.filter({hasText:'canceled'}).waitFor();
  await hidden(p);
  await verifyFocus(link);
  for(mode of ['fail','short','corrupt']) {
    await link.press('Enter');
    await message.filter({hasText:'Could not verify'}).waitFor();
    await hidden(p);
    await verifyFocus(link);
  }
  mode='wait';
  await link.press('Enter');
  await spinner(p,link);
  await p.locator('#release-query').fill('nonexistent');
  await status(p,'No matching');
  await hidden(p);
  await verifyFocus(p.locator('#release-query'));
  assert.equal(count,0);
  console.log('Verified recovery',width,'checksum and size failures, HTTP failure, centered spinner, usable controls, cancel, retry and focus');
}

(async()=>{
  if(out)fs.mkdirSync(out,{recursive:true});
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try {
    for(const width of [1440,390,320]){
      const context=await browser.newContext({viewport:{width,height:900},isMobile:width<=390,hasTouch:width<=390,
        permissions:['clipboard-read','clipboard-write'],serviceWorkers:'block',acceptDownloads:true});
      const p=await context.newPage(), issues=[];
      p.setDefaultTimeout(30000);
      p.on('pageerror',err=>issues.push(err.message));
      if(stage)await p.route(origin+'/**',route=>{
        const url=new URL(route.request().url());
        const f=path.resolve(stage,'.'+url.pathname+(url.pathname.endsWith('/')?'index.html':''));
        if(f.startsWith(stage+path.sep) && fs.existsSync(f) && fs.statSync(f).isFile()) return route.fulfill({path:f});
        return route.continue();
      });
      try {
        await downloads(p,width);
        if(stage)await errors(p,width);
        assert.deepEqual(issues,[]);
      } catch(e) {
        console.error(width,p.url(),issues,await p.locator('#release-status, #release-message, #release-list [role=status]').allTextContents());
        throw e;
      } finally {await context.close();}
    }
  } finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
