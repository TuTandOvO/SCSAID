// Simulate missing and inconsistent pages, without submitting any requests to an assay service.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const base=path.resolve(__dirname,'../shared_web');
const library={accession:'GSM101',study:'GSE1',nuclei:5,ccre_insertions:10000,gross_calls:null,fine_calls:null};
const catalog={assembly:'GRCh38',registry:'Test',species:'human',features:81,max_window:500000,
    libraries:[library],chromosomes:{chr1:1000000},candidate:'fixture',mode:'evidence_only'};
const row=i=>({element:'EH38E'+(i+100),start0:804010+5*i,end0:804014+5*i,
    classes:'dELS',insertions:[i],per_million_ccre_insertions:[i*100]});
const payload=offset=>({assembly:catalog.assembly,chrom:'chr1',start0:804000,end0:809000,
    libraries:[{...library}],offset,page_size:80,next_offset:offset?null:80,
    rows:offset?[row(80)]:Array.from({length:80},(_,i)=>row(i))});
async function verify(browser) {
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(4500);
    let scenario='';
    await page.route('**/*',async route=>{
        const u=new URL(route.request().url());
        if (u.pathname==='/review/atac/') return route.fulfill({path:path.join(base,'review/atac/index.html')});
        if (u.pathname==='/api/review/atac/catalog') return route.fulfill({json:catalog});
        if (u.pathname==='/api/review/atac/interval') {
            const data=payload(+u.searchParams.get('offset'));
            if (data.offset) {
                if (scenario==='network') return route.fulfill({status:503,json:{error:'Unavailable'}});
                if (scenario==='duplicate') data.rows[0]=row(79);
                if (scenario==='next') data.next_offset=80;
                if (scenario==='denominator') data.libraries[0].ccre_insertions++;
                if (scenario==='rate') data.rows[0].per_million_ccre_insertions[0]=0;
                if (scenario==='interval') data.start0++;
                if (scenario==='delay') await new Promise(resolve=>setTimeout(resolve,800));
            }
            return route.fulfill({json:data});
        }
        if (/^\/assets\/(?:multisaid-loading|atac-element-inspector|atac-interval|atac-review|genome-navigation)\.(?:css|js)$/.test(u.pathname)) {
            return route.fulfill({path:path.join(base,u.pathname)});
        }
        return route.abort();
    });
    await page.goto('https://example.invalid/review/atac/');
    const run=page.locator('#rank-locus'), spinner=page.locator('.multisaid-loading__ring');
    await run.waitFor();
    for (scenario of ['network','duplicate','next','denominator','rate','interval']) {
        await run.press('Enter');
        await page.getByRole('button',{name:'Retry ranking'}).waitFor();
        await spinner.waitFor({state:'hidden'});
        assert.ok(await run.evaluate(button=>document.activeElement===button));
        assert.ok(await page.locator('#rank-download').isHidden());
        assert.equal(await page.locator('#element-rows tr').count(),80);
    }
    scenario='delay';
    await run.tap();
    await spinner.waitFor();
    const rect=await spinner.boundingBox();
    assert.ok(Math.abs(rect.x+rect.width/2-195)<2 && Math.abs(rect.y+rect.height/2-422)<2);
    await page.locator('#region-end').fill('809010');
    await page.waitForTimeout(230);
    await run.tap();
    await spinner.waitFor({state:'hidden'});
    await page.waitForTimeout(850);
    assert.equal(await page.locator('#rank-status').textContent(),'Ranking cancelled.');
    assert.ok(await page.locator('#rank-results').isHidden());
    await page.locator('#region-end').fill('809000');
    scenario='ok';
    await run.tap();
    await page.locator('#rank-download').waitFor();
    assert.equal(await page.locator('#rank-count').textContent(),'1–12 of 81');
    assert.equal(await page.locator('#rank-columns th').count(),5);
    await page.locator('#rank-search').fill('missing');
    assert.ok(await page.locator('#rank-download').isDisabled());
    await page.locator('#rank-search').fill('');
    await page.locator('#rank-detected').selectOption('zero');
    const [file]=await Promise.all([page.waitForEvent('download'),page.locator('#rank-download').tap()]);
    const lines=fs.readFileSync(await file.path(),'utf8').trim().split('\n');
    assert.equal(lines.length,2);
    assert.ok(!lines[0].includes('B_accession'));
    assert.match(lines[1],/EH38E100/);
    assert.deepEqual(errors,[]);
    console.log('PASS partial and malformed responses, retry, cancel, focus, spinner, touch, single-library ranking and true zero.');
}
(async()=>{
    const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
    try {await verify(browser);} finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
