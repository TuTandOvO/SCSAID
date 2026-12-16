// CHROME_PATH and playwright-core. LABEL_REFERENCE is restricted to offline staging.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright-core');
const base='https://skin-multisaid.com',stage=process.argv[2],native=process.env.LABEL_REFERENCE;
if (native&&!stage) throw Error('Reference files require offline staging.');
function verify(rows,cut) {
    const expected=JSON.parse(fs.readFileSync(path.join(native,'expected.json'))).comparisons.find(c=>c.percent===cut);
    let scored=0;
    for (const [i,dir] of expected.directions.entries()) {
        for (const c of dir.contrasts) {
            const items=rows.filter(r=>r.train==='AB'[i]&&r.group===c.gross&&r.sub===(c.fine||''));
            if (!items.length) {assert.equal(c.status,'insufficient_support');continue;}
            assert.equal(items.length,1);
            const [r]=items;
            assert.equal(r.test,'BA'[i]);
            assert.equal(r.source,'local');assert.equal(r.assembly,'GRCh38');
            assert.equal(+r.matched_peaks,expected.features);assert.equal(+r.overlap_percent,cut);
            if (c.status==='insufficient_support') assert.equal(r.auc,'NA');
            else scored++;
            for (const [key,value] of Object.entries(c)) {
                if (typeof value==='number') assert(Math.abs(Number(r[key])-value)<1e-10,key);
                else if (value===null&&key!=='fine') assert.equal(r[key],'NA');
            }
        }
    }
    assert.equal(scored,12);assert.equal(rows.length,48);
    console.log('PASS',cut,expected.features,'matched peaks and all 48 reference comparisons');
}

async function check(browser) {
    const page=await browser.newPage({acceptDownloads:true,locale:'en-US'});
    const errors=[],requests=[];
    page.on('pageerror',e=>errors.push(e.message));
    if (stage) await page.route('**/*',route=>{
        const u=new URL(route.request().url());
        const f=path.join(stage,u.pathname,u.pathname.endsWith('/')?'index.html':'');
        if (u.origin===base&&fs.existsSync(f)&&fs.statSync(f).isFile()) return route.fulfill({path:f});
        return route.abort('internetdisconnected');
    });
    await page.goto(base+'/assays/accessibility/?analysis=local#label-transfer',{timeout:240000});
    await page.evaluate(()=>document.fonts.ready);
    await page.context().setOffline(true);
    page.on('request',r=>{if(['fetch','xhr'].includes(r.resourceType()))requests.push(r.url());});
    const p=page.locator('#label-transfer'),rows=p.locator('.transfer-row');
    const btn=name=>p.getByRole('button',{name,exact:true});
    const select=name=>p.getByRole('combobox',{name,exact:true});
    const idle=()=>page.locator('.multisaid-loading').waitFor({state:'hidden',timeout:90000});
    const press=async name=>{const b=btn(name);await b.focus();await b.press('Enter');await idle();};
    const download=async name=>{
        await page.waitForTimeout(300);
        const [d]=await Promise.all([page.waitForEvent('download'),press(name)]);
        return fs.readFileSync(await d.path(),'utf8');
    };
    const csv=async()=>{
        const lines=(await download('Export all TSV')).trimEnd().split('\n').map(l=>l.split('\t')),keys=lines.shift();
        assert.equal(new Set(keys).size,22);
        return lines.map(v=>{assert.equal(v.length,keys.length);return Object.fromEntries(keys.map((k,i)=>[k,v[i]]));});
    };
    const put=(i,content)=>p.locator('input[type=file]').nth(i).setInputFiles({name:'example.tsv',
        mimeType:'text/tab-separated-values',buffer:Buffer.from(content)});
    const cutoff=select('Reciprocal peak overlap'),demo='Try synthetic example',run='Compare labels';
    const status=p.getByRole('status').first();
    await idle();
    for (const width of [1440,390,320]) {
        await page.setViewportSize({width,height:960});
        await press(demo);
        assert(await btn(demo).evaluate(e=>document.activeElement===e));assert.equal(await rows.count(),10);
        await p.evaluate(e=>e.scrollIntoView({block:'start',behavior:'instant'}));
        await page.waitForTimeout(250);
        assert(await p.evaluate(e=>e.scrollWidth<=e.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1));
        if (process.env.QA_DIR) await page.screenshot({path:path.join(process.env.QA_DIR,(stage?'stage':'live')+width+'.png')});
        await select('Direction').selectOption('B');assert.equal(await rows.count(),5);
        await select('Comparison').selectOption('bands');assert.match(await rows.first().innerText(),/qualifying depth bands/);
        await p.getByRole('searchbox').fill('rare');assert.equal(await rows.count(),1);
        assert.match(await rows.first().innerText(),/Insufficient support/);
        const raw=await csv();assert.equal(raw.length,10);assert.equal(raw.filter(r=>r.auc==='NA').length,2);
        assert(raw.every(r=>r.source==='synthetic'&&r.matched_peaks==='48'));
        await cutoff.selectOption('90');await idle();
        assert.equal(await rows.count(),10);
        assert((await csv()).every(r=>r.matched_peaks==='24'&&r.overlap_percent==='90'));
        await press('Clear');assert.equal(await rows.count(),0);
        console.log('PASS',width,'keyboard, both thresholds, missing support, depth, filtering, export, clear');
    }
    await p.locator('summary').click();
    const a=await download('Example A TSV'),b=await download('Example B TSV');
    await put(0,a);await put(1,b);await press(run);
    assert((await csv()).every(r=>r.source==='synthetic'));
    for(const [bad,error] of [[a,/distinct/],[b.replace('GRCh38','GRCh37'),/same assembly/],
        [b.replace('\tsynthetic',''),/separate/],[b.replace('chr1:305-405','chr1:130-230'),/overlapping/],
        [b.replace('C2\t','C1\t'),/cell ID/],[b.replace('Alpha','=unsafe'),/labels/],
        [b.replace(/\nC1\t([^\n]+)\t[0-9,]+\n/,'\nC1\t$1\t2,2\n'),/unique peak/]]) {
        await put(1,bad);await press(run);assert.match(await status.innerText(),error);assert.equal(await rows.count(),0);
    }
    await put(1,b);
    assert(await btn(run).evaluate(e=>{
        e.focus();e.click();
        const s=document.querySelector('.multisaid-loading'),box=s.getBoundingClientRect();
        const ok=e===document.activeElement&&getComputedStyle(s).pointerEvents==='none'&&
            Math.abs(box.x+box.width/2-innerWidth/2)<2&&Math.abs(box.y+box.height/2-innerHeight/2)<2;
        e.click();return ok;
    }));
    await idle();await page.waitForTimeout(100);assert.equal(await rows.count(),0);
    assert.match(await status.innerText(),/cancelled/);await press('Clear');
    if (native) {
        for (const [i,key] of ['left','right'].entries())
            await p.locator('input[type=file]').nth(i).setInputFiles(path.join(native,key+'.tsv'));
        await press(run);verify(await csv(),80);
        await cutoff.selectOption('90');await idle();verify(await csv(),90);
        await press('Clear');
    }
    assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
    console.log('PASS roundtrip, validation, cancellation, focus, spinner, offline privacy');
}
(async()=>{
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
    try {await check(browser);} finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
