// Offline browser regression. Run with playwright-core on NODE_PATH and CHROME_PATH set.
const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const assets = path.resolve(__dirname,'../shared_web/assets');
async function run(browser) {
  const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(5000);
  await page.route('**/*', route => {
    const name = new URL(route.request().url()).pathname.slice(1);
    if (name === 'assets/st-histology/fixture.webp') return route.fulfill({
      contentType:'image/svg+xml',
      body:'<svg xmlns="http://www.w3.org/2000/svg" width="5" height="5"><rect width="5" height="5" fill="#ae7b7b"/></svg>',
    });
    if (name) return route.fulfill({path:path.join(assets,name)});
    return route.fulfill({contentType:'text/html; charset=utf-8', body:
      '<meta name="viewport" content="width=device-width,initial-scale=1">'+
      '<link rel="stylesheet" href="spatial-interactions-exact.css">'+
      '<link rel="stylesheet" href="spatial-histology.css">'+
      '<link rel="stylesheet" href="multisaid-loading.css">'+
      '<section id="roi-selection"><h2>Selection</h2></section>'+
      '<section id="region-comparison"><h2 id="region-comparison-heading">Summary</h2></section>'+
      '<script src="multisaid-loading.js"></script><script src="spatial-measure.js"></script>'+
      '<script>window.STTissueIndex={one:{file:"fixture",width:5,height:5,axes:["one"],stain:"Test",method:"Fixture",scale:1}}</script>'+
      '<script src="spatial-histology.js"></script>'+
      '<script src="spatial-interactions-exact.js"></script>'});
  });
  await page.goto('https://fixture.invalid/?gene=A');
  await page.evaluate(()=>{
    const meta={features:[],options:[]};
    window.readSpatialResource=async()=>({ok:true,json:async()=>({})});
    window.STReview={
      english:s=>s, samples:[{id:'one'},{id:'two'}],
      switchSample:dataset=>{
        document.dispatchEvent(new Event('st:review-changing'));
        document.dispatchEvent(new CustomEvent('st:review-ready',{detail:{dataset,meta}}));
      },
      api:async({dataset,view,target})=>{
        if(view==='overview-map')return {
          dataset,kind:'points',axis_key:dataset,unit:'pixels',review_status:'HOLD',
          x:[0,1,2,3,4], y:[0,1,2,3,4],ids:['a','b','c','d','e'],
        };
        if (target==='FAIL') throw Error('Unavailable');
        if (target==='SLOW') await new Promise(resolve=>setTimeout(resolve,900));
        return {dataset,target:target==='WRONG'?'B':target,review_status:'HOLD',axis_key:target==='BAD'?'mismatch':dataset,
          values:target==='NAN'?[1,2,3,4,NaN]:target==='SHORT'?[0]:target==='NODATA'?Array(5).fill(null):target==='A'?[0,null,2,6,10]:[0,1,2,3,4]};
      },
    };
    STReview.switchSample('one');
  });
  const form = page.locator('.sx-coordinates');
  const table = page.locator('[data-differences] tbody');
  const summary = page.locator('#region-comparison > .sx > .sx-table-wrap tbody tr');
  const canvas = page.locator('canvas.sx-roi');
  const input = page.locator('#roi-selection .sx input[type=search]');
  const spin = page.locator('.multisaid-loading__ring');
  const add = async values=>{
    for (let i=0;i<4;i++) await form.locator('input').nth(i).fill(String(values[i]));
    await form.locator('input').last().press('Enter');
  };
  const metric = async i=>table.locator('tr').nth(i).locator('td').allTextContents();
  await form.locator('summary').first().press('Enter');
  await add([0,0,0,2]);
  assert.equal(await summary.count(),0);
  await add([2,2,0,0]);
  await form.locator('summary').last().press('Enter');
  await form.locator('textarea').fill('2,2\n3,3\n4,4');
  await form.getByText('Add polygon').click();
  assert.equal(await summary.count(),1);
  await form.locator('textarea').fill('2,2\n2,4\n4,4\n4,2');
  await form.getByText('Add polygon').click();
  assert.deepEqual(await metric(0),['Observations','3','3','0']);
  assert.deepEqual(await metric(1),['Measured','2','3','-1']);
  assert.deepEqual(await metric(3),['Mean','1','6','-5']);
  const genes=page.locator('.sx-gene-panel');
  const names=genes.getByLabel('Gene names');
  const run=genes.getByRole('button',{name:'Compare genes'});
  const report=genes.locator('[role=status]');
  const geneRows=genes.locator('tbody tr');
  await names.fill(Array.from({length:21},(_,i)=>'a'+i).join(','));
  await run.click();
  assert.match(await report.innerText(),/1 to 20/);
  await names.fill('SLOW, A');
  await run.focus();
  await run.press('Enter');
  await spin.waitFor();
  assert(await spin.evaluate(el=>{
    const r=el.getBoundingClientRect();
    return Math.abs(r.x+r.width/2-innerWidth/2)<2 && Math.abs(r.y+r.height/2-innerHeight/2)<2;
  }));
  const stop=genes.getByRole('button',{name:'Cancel comparison'});
  assert(await stop.evaluate(el=>document.activeElement===el));
  await page.locator('[data-exclude]').check();
  await stop.click();
  await spin.waitFor({state:'hidden'});
  assert.match(await report.innerText(),/cancelled/);
  await names.fill('A, B A\nBAD FAIL WRONG NAN SHORT NODATA');
  await run.click();
  await spin.waitFor({state:'hidden'});
  await page.waitForTimeout(950);
  assert.equal(await geneRows.count(),8);
  const values=async i=>geneRows.nth(i).locator('td').allTextContents();
  assert.deepEqual(await values(0),['A','0','8','-8']);
  assert.deepEqual(await values(1),['B','0.5','3.5','-3']);
  for (const i of [2,4,5,6]) assert.equal((await values(i))[1],'Mismatch');
  assert.equal((await values(3))[1],'Unavailable');
  assert.deepEqual(await values(7),['NODATA','—','—','—']);
  await page.locator('[data-exclude]').uncheck();
  assert.deepEqual(await values(0),['A','1','6','-5']);
  await genes.locator('select').selectOption('2');
  assert.deepEqual(await values(0),['A','1','0','1']);
  const [file]=await Promise.all([page.waitForEvent('download'),genes.locator('[data-panel-csv]').click()]);
  const lines=require('node:fs').readFileSync(await file.path(),'utf8').split('\r\n');
  assert.equal(lines.length,9);
  assert.match(lines[3],/"BAD","Mismatch"/);
  assert.match(lines[4],/"FAIL","Unavailable"/);
  assert(lines[3].endsWith(',""'.repeat(18)));
  assert(lines[4].endsWith(',""'.repeat(18)));
  assert(lines[8].endsWith(',""'.repeat(9)));
  assert.equal(await genes.locator('td[colspan="3"]').count(),5);
  await names.fill('BAD, FAIL');
  assert(!await genes.locator('[data-panel-csv]').isVisible());
  await run.click();
  await spin.waitFor({state:'hidden'});
  assert(await genes.locator('[data-panel-csv]').isDisabled());
  await names.fill('SLOW');
  await run.click();
  await spin.waitFor();
  await names.fill('A');
  await spin.waitFor({state:'hidden'});
  assert.equal(await geneRows.count(),0);
  console.log('PASS gene panel keyboard, overlap, missing and invalid vectors, cancellation, focus and late replies');
  await page.locator('[data-exclude]').check();
  assert.deepEqual(await metric(3),['Mean','0','8','-8']);
  await page.locator('[data-right]').selectOption('0');
  assert.ok(await page.locator('[data-compare-csv]').isHidden());
  await page.locator('[data-right]').selectOption('1');
  async function choose(gene) {
    await input.fill(gene);
    await input.press('Enter');
  }
  await choose('SLOW');
  await spin.waitFor();
  assert.ok(await input.evaluate(el=>document.activeElement===el));
  await choose('A');
  await spin.waitFor({state:'hidden'});
  await page.waitForTimeout(950);
  assert.deepEqual(await metric(3),['Mean','0','8','-8']);
  for (const gene of ['BAD','FAIL']) {
    await choose(gene);
    await spin.waitFor({state:'hidden'});
    assert.deepEqual(await metric(3),['Mean','—','—','—']);
  }
  await choose('B');
  await spin.waitFor({state:'hidden'});
  assert.deepEqual(await metric(3),['Mean','0.5','3.5','-3']);
  assert.equal(await form.locator('input').first().inputValue(),'2');
  await page.locator('.sx-sample').selectOption('two');
  await canvas.waitFor();
  await canvas.tap({position:{x:8,y:8}});
  await canvas.tap({position:{x:360,y:304}});
  assert.equal(await summary.count(),3);
  await page.locator('[data-right]').selectOption('2');
  assert.ok(await page.locator('[data-compare-csv]').isHidden());
  assert.match(await page.locator('[data-differences]').innerText(),/same sample/);
  await page.getByRole('button',{name:'Remove ROI 3'}).click();
  assert.equal(await summary.count(),2);
  await page.locator('[data-clear]').click();
  assert.equal(await summary.count(),0);
  assert.ok(await page.locator('[data-export]').isDisabled());
  // A sample change must not leave the previous sample's image on screen.
  assert.equal(await page.locator('canvas.st-tissue-image').count(),0);
  await page.locator('.sx-sample').selectOption('one');
  const reference = page.locator('canvas.st-tissue-image');
  await reference.waitFor();
  await spin.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>STHistology.axis('one',{axis_key:'different'})===null),true);
  for (const pane of [reference,canvas]) {
    const bounds = await pane.boundingBox();
    await pane.tap({position:{x:5,y:5}});
    await pane.tap({position:{x:bounds.width-5,y:bounds.height-5}});
  }
  assert.equal(await summary.count(),2);
  assert.deepEqual(await metric(0),['Observations','5','5','0']);
  assert.deepEqual(errors,[]);
  console.log('Passed coordinate, touch, overlap, missing values, stale response, failed vector, focus and mixed sample checks.');
}
(async()=>{
  const browser = await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try { await run(browser); } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
