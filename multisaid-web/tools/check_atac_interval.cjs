'use strict';
// Read-only production check. --stage substitutes the checkout's shared browser files.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const origin = 'https://skin-multisaid.com';
const stage = process.argv.includes('--stage');
const mobile = process.argv.includes('--mobile');
const snapshot = process.env.ATAC_QA_DIR;
const shared = path.resolve(__dirname,'../shared_web');
const sample = 'human:GSE312129:GSM9338143';
const locus = 'chr1:800000-1300000';
const other = 'GSM9338165';

async function tsv(page) {
    const [file] = await Promise.all([page.waitForEvent('download'),page.locator('#rank-download').click()]);
    const raw=fs.readFileSync(await file.path(),'utf8');
    const [labels,...lines]=raw.trimEnd().split('\n').map(s=>s.split('\t'));
    return lines.map(line=>{
        assert.equal(line.length,labels.length);
        return Object.fromEntries(labels.map((k,i)=>[k,line[i]]));
    });
}
async function run(browser) {
    const page = await browser.newPage({viewport:{width:mobile?390:1440,height:900},isMobile:mobile,hasTouch:mobile});
    const errors=[], pages=new Map();
    page.on('pageerror',e=>errors.push(e.message));
    page.on('response',res=>{
        const url = new URL(res.url());
        if (res.status()>=400) console.log(res.status(),url.pathname);
        if (url.pathname==='/api/review/atac/interval' && url.searchParams.get('compare')===other && res.ok()) {
            pages.set(+url.searchParams.get('offset'),res.json());
        }
    });
    if (stage) await page.route('**/*',route=>{
        const req=route.request(), url=new URL(req.url());
        if (url.origin!==origin || req.method()!=='GET') return route.abort();
        const file=path.resolve(shared,'.'+url.pathname+(url.pathname.endsWith('/')?'index.html':''));
        if (file.startsWith(shared+path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) return route.fulfill({path:file});
        return route.continue();
    });
    page.setDefaultTimeout(90000);
    const entry = origin+'/assays/accessibility/?'+new URLSearchParams({dataset:sample,locus})+'#genome';
    assert.equal((await page.goto(entry,{waitUntil:'domcontentloaded'})).status(),200);
    const jump=page.getByRole('link',{name:'Compare cCREs here',exact:true});
    await jump.waitFor();
    const link=new URL(await jump.getAttribute('href'),origin);
    assert.equal(link.pathname,'/review/atac/');
    for (const [k,v] of Object.entries({dataset:'GSM9338143',chrom:'chr1',start:'800000',end:'1300000'})) {
        assert.equal(link.searchParams.get(k),v);
    }
    console.log('Native window preserved',link.pathname);
    await jump.click();
    await page.locator('#element-rows tr').first().waitFor();
    assert.equal(await page.locator('#region-start').inputValue(),'800000');
    assert.equal(await page.locator('#region-end').inputValue(),'1300000');
    await page.locator('#compare').selectOption(other);
    await page.getByRole('button',{name:'View locus',exact:true}).click();
    await page.locator('#library-summaries').getByText(new RegExp(other)).waitFor();
    const rank=page.locator('#rank-locus');
    await rank.press('Enter');
    await page.waitForFunction(()=>['Retry ranking','Hide ranking'].includes(document.getElementById('rank-locus').textContent));
    assert.equal(await rank.textContent(),'Hide ranking');
    assert.ok(await rank.evaluate(el=>el===document.activeElement));
    const all=await tsv(page);
    assert.ok(all.length>80);
    const source=new Map();
    let offset=0;
    do {
        const payload=await pages.get(offset);
        assert.equal(payload.offset,offset);
        for (const r of payload.rows) {
            assert.ok(!source.has(r.element));
            source.set(r.element,{r,offset,libs:payload.libraries});
        }
        offset=payload.next_offset;
    } while(offset!=null);
    assert.equal(source.size,all.length);
    assert.equal(new Set(all.map(r=>r.element)).size,source.size);
    let last=Infinity;
    for (const row of all) {
        const {r,libs}=source.get(row.element);
        assert.equal(row.assembly,'GRCh38');
        assert.equal(row.scope,'evidence_only');
        assert.equal(row.classes,r.classes);
        assert.deepEqual([+row.element_start0,+row.element_end0],[r.start0,r.end0]);
        const rates=libs.map((lib,i)=>{
            const id=i?'B':'A';
            assert.equal(row[id+'_accession'],lib.accession);
            assert.equal(+row[id+'_assigned_insertions'],lib.ccre_insertions);
            assert.equal(+row[id+'_raw'],r.insertions[i]);
            const rate=r.insertions[i]/lib.ccre_insertions*1e6;
            assert.ok(Math.abs(+row[id+'_per_million']-rate)<1e-10);
            return rate;
        });
        const delta=rates[0]-rates[1];
        assert.ok(Math.abs(+row.A_minus_B_per_million-delta)<1e-10);
        assert.ok(Math.abs(delta)<=last+1e-12);
        last=Math.abs(delta);
    }
    console.log('Verified',all.length,'elements on',pages.size,'pages and every A − B value');
    for (const width of mobile?[390]:[1440,390,320]) {
        await page.setViewportSize({width,height:900});
        await page.evaluate(()=>document.fonts.ready);
        await page.locator('#interval-ranking').evaluate(e=>e.scrollIntoView({block:'start',behavior:'instant'}));
        await page.waitForTimeout(300);
        if (snapshot) await page.screenshot({path:path.join(snapshot,'ccre-'+(stage?'stage':'live')+width+'.png')});
        const layout=await page.evaluate(()=>{
            const box=document.getElementById('interval-ranking');
            return [document.documentElement.scrollWidth,box.scrollWidth,box.clientWidth,
                getComputedStyle(box.querySelector('h3')).fontWeight,getComputedStyle(box.querySelector('button')).fontWeight];
        });
        console.log(width,layout);
        assert.equal(layout[0],width);
        assert.equal(layout[1],layout[2]);
        assert.deepEqual(layout.slice(3),['300','200']);
    }
    await page.locator('#rank-next').click();
    assert.match(await page.locator('#rank-count').textContent(),/^13–24 of/);
    await page.locator('#rank-class').selectOption('CTCF-bound');
    const subset=await tsv(page);
    assert.deepEqual(subset,all.filter(r=>r.classes.split(',').includes('CTCF-bound')));
    await page.locator('#rank-class').selectOption('');
    await page.locator('#rank-detected').selectOption('zero');
    assert.deepEqual(await tsv(page),all.filter(r=>+r.A_raw===0 && +r.B_raw===0));
    await page.locator('#rank-detected').selectOption('');
    const pick=all.find(row=>source.get(row.element).offset===80);
    await page.locator('#rank-search').fill(pick.element.toLowerCase());
    await page.locator('#rank-rows button').first().press('Enter');
    await page.waitForFunction(id=>document.getElementById('atac-element-select').value===id,pick.element);
    assert.equal(new URL(page.url()).searchParams.get('offset'),'80');
    const back=page.locator('.atac-review .back-link');
    const url=new URL(await back.getAttribute('href'),origin);
    assert.equal(url.searchParams.get('dataset'),sample);
    assert.equal(url.searchParams.get('locus'),locus);
    assert.equal(url.hash,'#genome');
    await back.click();
    await jump.waitFor();
    const input=page.getByLabel('Genomic interval · GRCh38',{exact:true});
    assert.equal(await input.inputValue(),locus);
    await input.fill('chr1:800000-1300001');
    await input.press('Enter');
    await page.getByText(/native peak records · chr1:800000-1300001/).waitFor();
    assert.ok(await jump.isHidden());
    assert.deepEqual(errors,[]);
    console.log('PASS filtered exports, selection, native return link and wide interval guard.');
}
(async()=>{
    const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
    try {await run(browser);} finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
