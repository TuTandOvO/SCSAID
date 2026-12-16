// Run with CHROME_PATH and playwright-core. Optional argument is a staged public root.
'use strict';
const {chromium}=require('playwright-core');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const js=fs.readFileSync(path.join(__dirname,'../shared_web/assets/atac-samples.js'),'utf8');
const code=js.slice(js.indexOf('async function rankMotifs('),js.indexOf('function motifExample('))+
    js.slice(js.indexOf('function parseDonorDepth('),js.indexOf('function donorMotifs('));
const {donorExample,compareDonorDepth,donorExport,donorSignTest,parseDonorDepth,motifDepthTSV,motifDepthCheck,groupMoments}=
    Function(code+';return {donorExample,compareDonorDepth,donorExport,donorSignTest,parseDonorDepth,motifDepthTSV,motifDepthCheck,groupMoments};')();
const active=new AbortController().signal,pause=async()=>{};
const run=(texts,signal=active,wait=pause)=>compareDonorDepth(texts.map(t=>new Blob([t])),signal,wait);
const demo=Array.from({length:8},(_,i)=>donorExample(i));

const stage=process.argv[2],base='https://skin-multisaid.com';
async function check(browser) {
    const page=await browser.newPage({locale:'en-US',acceptDownloads:true});
    const errors=[],requests=[];
    page.on('pageerror',e=>errors.push(e.message));
    if (stage) await page.route(base+'/**',r=>{
        const u=new URL(r.request().url());
        const f=path.join(stage,u.pathname,u.pathname.endsWith('/')?'index.html':'');
        return fs.existsSync(f)&&fs.statSync(f).isFile()?r.fulfill({path:f}):r.abort();
    });
    await page.goto(base+'/assays/accessibility/?analysis=local#motif-donors',{timeout:240000});
    await page.evaluate(()=>document.fonts.ready);
    const panel=page.locator('#motif-donors'),counts=panel.locator('.cicero-counts');
    const idle=()=>page.locator('.multisaid-loading').waitFor({state:'hidden'});
    const button=name=>panel.getByRole('button',{name,exact:true});
    const press=async name=>{const b=button(name);await b.focus();await b.press('Enter');await idle();};
    const files=panel.locator('input[type=file]');
    const select=name=>panel.getByRole('combobox',{name,exact:true});
    const put=async texts=>files.setInputFiles(texts.map((s,i)=>({name:'input'+i+'.tsv',mimeType:'text/plain',buffer:Buffer.from(s)})));
    await button('Try synthetic example').waitFor();
    await idle();
    await page.context().setOffline(true);
    page.on('request',r=>{if(['fetch','xhr'].includes(r.resourceType())) requests.push(r.url());});
    await press('Try synthetic example');
    assert.match(await panel.innerText(),/Late − Early · 8 donors · 8 motifs/);
    assert.equal(await panel.locator('.donor-line').count(),8);
    await press('Next motif');
    assert.match(await counts.innerText(),/-0.9/);
    for(const width of [1440,390,320]) {
        await page.setViewportSize({width,height:900});
        await counts.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
        await page.waitForTimeout(250);
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        assert(await panel.evaluate(e=>[...e.querySelectorAll('button,h3,p')].every(n=>Number(getComputedStyle(n).fontWeight)<=300)));
        if (process.env.QA_DIR) await page.screenshot({path:path.join(process.env.QA_DIR,(stage?'stage':'live')+width+'.png')});
        console.log('PASS layout',width);
    }
    await press('Previous motif');
    const find=panel.getByLabel('Find motif');
    await find.fill('demo-06');
    assert.equal(await panel.getByText('Motif absent',{exact:true}).count(),2);
    await find.fill('missing');
    assert.match(await panel.innerText(),/No matching motifs/);
    assert(!await counts.isVisible());
    await find.fill('');
    for(const [value,n] of [['Every donor supported',5],['Sign changes on omission',1],['Partial coverage',2],['Insufficient support',1]]) {
        await select('Show').selectOption({label:value});
        assert.equal(await select('Ranked motif').locator('option').count(),n);
    }
    assert.match(await counts.innerText(),/1 \/ 8/);
    const ref=await run(demo);
    for(const individual of [false,true]) {
        await page.waitForTimeout(320);
        const [download]=await Promise.all([page.waitForEvent('download'),press(individual?'Export donor details TSV':'Export motif summary TSV')]);
        const text=fs.readFileSync(await download.path(),'utf8');
        assert.equal(text,await (await donorExport(ref,individual,active,pause)).text());
        assert.equal(text.trim().split('\n').length-1,individual?64:8);
        assert(!text.includes('Example-'));
    }
    await press('Clear');
    await put([demo[0],demo[0]]);
    await press('Compare donors');
    assert.match(await panel.innerText(),/Duplicate results/);
    assert(!await counts.isVisible());
    await put(demo.slice(0,2));
    assert(await button('Compare donors').evaluate(b=>{
        b.focus();b.click();
        const spinner=document.querySelector('.multisaid-loading'),r=spinner.getBoundingClientRect();
        const ok=b===document.activeElement&&b.textContent==='Cancel'&&getComputedStyle(spinner).pointerEvents==='none'
            &&Math.abs(r.x+r.width/2-innerWidth/2)<2&&Math.abs(r.y+r.height/2-innerHeight/2)<2;
        b.click();return ok;
    }));
    await idle();await page.waitForTimeout(100);
    assert.match(await panel.innerText(),/Cancelled/);
    assert(!await counts.isVisible());
    await press('Compare donors');
    assert.match(await panel.innerText(),/2 donors · 8 motifs/);
    await panel.getByText('Donor order',{exact:true}).click();
    assert.match(await panel.innerText(),/input1.tsv/);
    await press('Clear');
    assert.equal(await files.inputValue(),'');
    assert(!await counts.isVisible());
    assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
    console.log('PASS filters, exports, duplicate rejection, loading, cancellation, retry, clear and offline operation');
}
(async()=>{
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
    try {await check(browser);} finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
