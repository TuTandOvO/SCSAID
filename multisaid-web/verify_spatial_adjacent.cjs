/* Offline checks. Supply a preview build containing both BIA and Xenium references.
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

const context = require('./shared_web/assets/spatial-adjacent.js');
const xeniumCases = [
  ['TMA_003393','GSM9193806','TMA1_36606.tif',3855760723,'tma'],
  ['TMA_003406','GSM9193807','TMA2_41305.tif',4982934919,'tma'],
  ['23_SCC','GSM9193797','23_SCC.tif',700396885,'serial'],
  ['218_SCC','GSM9193799','218_SCC.tif',721495769,'serial'],
  ['336_SCC','GSM9193800','336_SCC.tif',726584761,'serial'],
  ['564_BCC','GSM9193801','564_BCC.tif',1226957419,'serial'],
  ['654_BCC','GSM9193802','654_BCC.tif',1228644415,'serial'],
  ['723_SCC','GSM9193803','723_SCC.tif',607901051,'serial'],
  ['738_SCC','GSM9193804','738_SCC.tif',1507824217,'serial'],
  ['813_SCC','GSM9193805','813_SCC.tif',1523911735,'serial']
];
const paperCases = [
  ['mouse:GSE278431:RLKO1','GSM8546224','S14D row 1',14,1103,338],
  ['mouse:GSE278431:RLKO2','GSM8546225','S14D row 2',14,1103,339],
  ['mouse:GSE278431:RLKO3','GSM8546226','S14D row 3',14,1103,340],
  ['mouse:GSE278431:WT1','GSM8546227','S14F row 1',14,1103,338],
  ['mouse:GSE278431:WT2','GSM8546228','S14F row 2',14,1103,339],
  ['mouse:GSE278431:WT3','GSM8546229','S14F row 3',14,1103,340],
  ['mouse:GSE286129:E18_reseg','GSM8718496','S8a',9,1105,668],
  ['mouse:GSE286129:PD2_reseg','GSM8718497','S9d',10,1102,668],
];
const canonical = name => 'human:GSE306130:' + name;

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
  let count=0, withImages=0, groups=0;
  const groupedSlides = new Map();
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
      ++groups;
      assert.equal(matches.length,1);
      assert.match(await summary.textContent(),/Grouped H&E slide/);
      assert.match(body,/Individual pieces are unlabeled/);
      if (donor==='D042') assert.match(body,/lists only D042/);
      const [[name, size, donors, hash, group]] = context(id).matching;
      assert.equal(group,true);
      assert.equal(size,Number(matches[0].Size));
      assert.deepEqual(donors,matches[0].DonorIDs.replaceAll('"','').split(','));
      assert.match(hash,/^[a-f0-9]{64}$/);
      groupedSlides.set(name,{id,hash});
    } else assert.doesNotMatch(body,/Grouped H&E/);
    assert.equal(await panel.locator('.st-adjacent-preview').count(),matches.length);
    ++withImages;
  }
  for (const id of ['human:GSE312932:SSc1','human:S-BIAD2376:D082_SKIN_NS_S99_R01']) {
    await select(id);
    assert.equal(await panel.count(),0);
  }
  assert.equal(requests,before);
  assert.deepEqual([count,withImages,groups,groupedSlides.size],[110,110,11,3]);
  for (const {id,hash} of groupedSlides.values()) {
    await select(id);
    await summary.press('Enter');
    const img=panel.locator('img');
    await img.waitFor();
    await spinner.waitFor({state:'hidden'});
    assert.equal(await img.getAttribute('src'),'/assets/st-adjacent/'+hash+'.webp');
    assert.match(await img.getAttribute('alt'),/unlabeled/);
    assert.ok(await img.evaluate(im=>Math.max(im.naturalWidth,im.naturalHeight)===720));
    assert.equal(await panel.locator('canvas,button,input').count(),0);
    assert.ok(await summary.evaluate(node=>document.activeElement===node));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    if (process.env.SCREENSHOTS) await panel.screenshot({path:path.join(root,'grouped-'+id.split(':')[2].slice(0,4)+'-'+width+'.png')});
  }
  const cohort = await page.evaluate(() => Object.keys(STTissueIndex).filter(id=>id.startsWith('human:GSE306130:')));
  assert.equal(cohort.length,12);
  assert.deepEqual(cohort.filter(id=>context(id).xenium).sort(), xeniumCases.map(([key])=>canonical(key)).sort());
  for (const key of ['4_SCC','6_BCC','813_SCC-extra','23_SCC-extra']) {
    await select(canonical(key));
    assert.equal(await panel.count(),0,key);
  }
  for (const [key,gsm,name,bytes,kind] of xeniumCases) {
    const id = canonical(key);
    const {matching,xenium} = context(id);
    assert.deepEqual(matching,[]);
    assert.deepEqual([xenium.gsm,xenium.name,xenium.bytes,xenium.kind],[gsm,name,bytes,kind]);
    const pending = requests;
    await select(id);
    await summary.waitFor();
    assert.equal(requests,pending,'requested a closed panel');
    assert.equal(await page.locator('#ov-tools #st-adjacent').count(),0);
    assert.equal(await panel.locator('figure').count(),1);
    const text = await panel.textContent();
    assert.match(text,kind==='tma'?/multiple tissue cores/:/separate section/);
    assert.match(text,/unregistered/);
    assert.match(text,/DAPI map/);
    assert.match(text,/Moran Amit and Shorook Na’ara/);
    assert.doesNotMatch(text,/Donor |MERFISH/);
    assert.ok(text.includes((bytes/1e6).toFixed(1)+' MB'));
    assert.deepEqual(await panel.locator('a').evaluateAll(links=>links.map(a=>a.href)),[
      'https://zenodo.org/api/records/22675354/files/'+name+'/content',
      'https://doi.org/10.5281/zenodo.22675354',
      'https://creativecommons.org/licenses/by/4.0/',
      'https://doi.org/10.1016/j.cell.2026.07.031',
      'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc='+gsm
    ]);
    if (key==='TMA_003393') {
      hold = new Promise(resolve => {release = resolve;});
      await summary.press('Space');
      await spinner.waitFor();
      assert.ok(await summary.evaluate(node => document.activeElement === node));
      await summary.press('Enter');
      await spinner.waitFor({state:'hidden'});
      release();
      hold = null;
      assert.equal(await panel.locator('img').count(),0);
      fail = true;
      await summary.press('Enter');
      await panel.getByText(/unavailable/).waitFor();
      await spinner.waitFor({state:'hidden'});
      await summary.press('Space');
      fail = false;
    }
    await summary.press('Enter');
    const img = panel.locator('img');
    await img.waitFor();
    await spinner.waitFor({state:'hidden'});
    assert.equal(await img.getAttribute('src'),'/assets/st-adjacent/'+xenium.hash+'.webp');
    assert.ok((await img.getAttribute('alt')).includes(gsm));
    assert.ok(await img.evaluate(im => Math.max(im.naturalWidth,im.naturalHeight)===720));
    assert.ok(await summary.evaluate(node => document.activeElement===node));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    const map = await page.evaluate(k=>STTissueIndex[k],id);
    assert.equal(map.stain,'DAPI');
    assert.equal(map.gsm,gsm);
    if (key==='654_BCC'||key==='813_SCC') assert.equal(map.scale,1/6.8);
    if (process.env.SCREENSHOTS && ['TMA_003393','23_SCC','564_BCC','654_BCC','738_SCC','813_SCC'].includes(key))
      await panel.screenshot({path:path.join(root,'adjacent-'+key+'-'+width+'.png')});
  }
  for (const [id, gsm, figure, sourcePage, w, h] of paperCases) {
    const {paper, matching, xenium} = context(id);
    assert.equal(xenium, undefined);
    assert.deepEqual(matching, []);
    assert.deepEqual([paper.gsm,paper.figure,paper.page],[gsm,figure,sourcePage]);
    await select(id);
    await summary.press('Enter');
    const img = panel.locator('img');
    await img.waitFor();
    await spinner.waitFor({state:'hidden'});
    assert.deepEqual(await img.evaluate(el=>[el.naturalWidth,el.naturalHeight]), [w,h]);
    assert.ok((await img.getAttribute('alt')).includes(gsm));
    assert.equal(await img.getAttribute('src'),'/assets/st-adjacent/'+paper.hash+'.webp');
    assert.ok(await summary.evaluate(el=>el===document.activeElement));
    assert.equal(await panel.locator('canvas,button,input').count(),0);
    const text = await panel.innerText();
    assert.ok(text.includes(figure) && text.includes('CC BY 4.0') && text.includes(gsm));
    assert.ok(text.includes('unregistered') && text.includes('DAPI'));
    assert.equal(text.includes('mirrored'), /:(RLKO2|WT2)$/.test(id));
    assert.equal(text.includes('Avoid measuring'), id.endsWith(':WT2'));
    assert.equal(text.includes('only part'), id.includes('GSE286129'));
    assert.doesNotMatch(text,/Zenodo|MERFISH/);
    assert.equal(await panel.locator('figure a').getAttribute('href'),paper.source+'#page='+sourcePage);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    if (process.env.SCREENSHOTS && /:(WT2|E18_reseg)$/.test(id))
      await panel.screenshot({path:path.join(root,'published-'+gsm+'-'+width+'.png')});
  }
  for (const id of ['mouse:GSE278431:WT4', 'mouse:GSE286129:PD2', 'human:GSE278431:WT1']) {
    await select(id);
    assert.equal(await panel.count(),0);
  }
  const pustule='human:GSE301280:11629-JD-1_B3_Pustule';
  const sources=[
    ['mouse:GSE289263:GSM8788015_0024930_Region_3','Supplementary Fig. 1A','41467_2025_62270_MOESM1_ESM.pdf#page=1'],
    ['mouse:GSE289263:GSM8788019_0025294_Region_1','Fig. 5H (E-Yd1)','PMC12297709.1.pdf#page=10']
  ];
  const all=await page.evaluate(()=>Object.keys(STTissueIndex));
  assert.deepEqual(all.filter(id=>context(id).paper).sort(),
    [...paperCases.map(r=>r[0]),pustule,...sources.map(r=>r[0])].sort());
  for (const [id,figure,source] of sources) {
    await select(id);
    const before=requests;
    await summary.press('Enter');
    assert.match(await summary.textContent(),/Possible match/);
    assert.match(await panel.innerText(),/no sample accession/);
    assert.ok((await panel.innerText()).includes(figure));
    assert.equal(await panel.locator('img,canvas,button,input,figure,.st-adjacent-preview').count(),0);
    assert.equal(await panel.locator('a').first().getAttribute('href'),
      'https://pmc-oa-opendata.s3.amazonaws.com/PMC12297709.1/'+source);
    assert.ok(await summary.evaluate(el=>el===document.activeElement));
    await summary.press('Tab');
    assert.ok(await panel.locator('a').first().evaluate(el=>el===document.activeElement));
    assert.equal(await spinner.count(),0);
    assert.equal(requests,before);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    if (process.env.SCREENSHOTS) await panel.screenshot({path:path.join(root,'link-'+context(id).paper.gsm+'-'+width+'.png')});
  }
  await select(pustule);
  const views=context(pustule).paper.views;
  assert.deepEqual(views.map(row=>row.figure),['S5A','S5B']);
  assert.match(await summary.textContent(),/Overview and detail/);
  await summary.press('Enter');
  await panel.locator('img').nth(1).waitFor();
  await spinner.waitFor({state:'hidden'});
  assert.deepEqual(await panel.locator('img').evaluateAll(els=>els.map(el=>[el.naturalWidth,el.naturalHeight])),
    [[1930,1717],[2717,1717]]);
  for (const [i,view] of views.entries()) {
    const img=panel.locator('img').nth(i);
    assert.equal(await img.getAttribute('src'),'/assets/st-adjacent/'+view.hash+'.webp');
    assert.ok((await img.getAttribute('alt')).includes(view.figure));
    assert.equal(await panel.locator('figure a').nth(i).getAttribute('href'),
      'https://pmc-oa-opendata.s3.amazonaws.com/PMC12892907.1/jciinsight-11-198021-s115.pdf#page=7');
  }
  assert.ok(await summary.evaluate(el=>el===document.activeElement));
  assert.match(await panel.innerText(),/180°/);
  assert.match(await panel.innerText(),/GSM9079620/);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  if (process.env.SCREENSHOTS) await panel.screenshot({path:path.join(root,'published-GSM9079620-'+width+'.png')});
  for (const id of [pustule,...sources.map(r=>r[0])]) {
    const file=await page.evaluate(id=>{const r=STTissueIndex[id];const prior=r.file;r.file='changed';return prior},id);
    await select(id);
    assert.equal(await panel.count(),0,'unexpected reference after map replacement');
    await page.evaluate(([id,file])=>{STTissueIndex[id].file=file},[id,file]);
  }
  console.log(width,paperCases.length+2,'publication panels and',sources.length,'links verified');
  // Opening the exact link from the review register must wait for asynchronous catalog resolution.
  for (const [key,gsm] of xeniumCases) {
    await page.goto('https://local.invalid/?dataset='+encodeURIComponent(canonical(key))+'#st-adjacent');
    await page.evaluate(() => {
      document.getElementById('detailSections').hidden = false;
      document.getElementById('detailId').title = new URLSearchParams(location.search).get('dataset');
    });
    await panel.locator('img').waitFor();
    assert.ok(await panel.evaluate(el => el.open));
    assert.ok((await panel.locator('img').getAttribute('alt')).includes(gsm));
    assert.equal(await panel.locator('img').getAttribute('src'),
                 '/assets/st-adjacent/'+context(canonical(key)).xenium.hash+'.webp');
    await spinner.waitFor({state:'hidden'});
    await summary.press('Space');
    await page.evaluate(() => {location.hash='spatial-map'});
    await page.evaluate(() => {location.hash='st-adjacent'});
    await page.waitForFunction(()=>document.getElementById('st-adjacent').open);
  }
  // Finish the map above an open reference after native anchor navigation.
  for (const action of ['wait', 'wheel', 'keydown', 'touchstart', 'pointerdown', 'navigate']) {
    const [id,gsm] = paperCases[action==='wait' ? 7 : 4];
    await page.goto('https://local.invalid/?dataset='+encodeURIComponent(id)+'#st-adjacent');
    await page.evaluate(() => {
      document.getElementById('detailSections').hidden = false;
      const extra = document.createElement('div');
      extra.style.height='1600px';
      document.body.append(extra);
      const map = document.getElementById('ov-tools');
      map.style.height='950px';
      map.hidden=true;
      document.getElementById('detailId').title = new URLSearchParams(location.search).get('dataset');
    });
    await panel.locator('img').waitFor();
    await spinner.waitFor({state:'hidden'});
    assert.ok((await panel.locator('img').getAttribute('alt')).includes(gsm));
    const position = await panel.evaluate(async (el, action) => {
      const settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const original = document.activeElement;
      if (action==='navigate') location.hash='spatial-map';
      else if (action!=='wait') window.dispatchEvent(new Event(action));
      await settle();
      if (action!=='wait') window.scrollTo({top:0,behavior:'instant'});
      document.getElementById('ov-tools').hidden=false;
      await settle();
      return {top:el.getBoundingClientRect().top, y:window.scrollY, focus:original===document.activeElement};
    },action);
    assert.ok(position.focus,action);
    if (action==='wait') assert.ok(position.top >= 65 && position.top < 220, JSON.stringify(position));
    else assert.ok(position.y <= 1, JSON.stringify({action,position}));
  }
  console.log(width,'delayed map, focus, input cancellation and hash navigation verified');
  console.log(width,xeniumCases.length,'unregistered Xenium sample references verified');
  assert.deepEqual(errors,[]);
  console.log(width,geometry,count,'donor-linked samples,',withImages,'with tissue previews');
  await page.close();
}
(async()=>{
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME_PATH});
  try { for (const width of [1440,375,320]) await check(browser,width); }
  finally { await browser.close(); }
})().catch(error => {console.error(error);process.exitCode=1;});
