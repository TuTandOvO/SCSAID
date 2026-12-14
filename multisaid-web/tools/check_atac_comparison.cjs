// Run with playwright-core, CHROME_PATH and a directory of public snapshots:
// atac.json from /data/assay-supplement/20261214-v1/ and pilot-{0,200}.json
// from /api/downstream/paired-links?module=ATAC&offset={0,200}&limit=200.
const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const snapshot = file => JSON.parse(fs.readFileSync(path.join(process.argv[2], file+'.json')));
const expanded = snapshot('atac');
const pilot = [snapshot('pilot-0'), snapshot('pilot-200')];
const original = pilot.flatMap(page => page.rows);
const key = r => r.gene+':'+r.region;
const byKey = new Map(original.map(r=>[key(r),r]));
function verifyBH(rows) {
    const sorted = [...rows].sort((a,b)=>a.p-b.p);
    let q = 1;
    for (let i = sorted.length-1; i>=0; --i) {
        q = Math.min(q, sorted[i].p * sorted.length / (i+1));
        assert.ok(Math.abs(q-sorted[i].fdr)<1e-12);
    }
}
async function test(browser) {
    verifyBH(original);
    verifyBH(expanded.rows);
    const assets = path.resolve(__dirname,'../shared_web/assets');
    const page = await browser.newPage({viewport:{width:390,height:844}});
    const errors = [];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(5000);
    let state = 'fail';
    await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.pathname === '/') return route.fulfill({contentType:'text/html; charset=utf-8',body:
            '<link rel="stylesheet" href="/multisaid-loading.css"><main data-atac-browser><section id="downstream-paired"></section></main>'+
            '<script src="/multisaid-loading.js"></script><script src="/assay-supplement.js"></script>'});
        if (url.pathname.endsWith('atac.json')) return route.fulfill({json:expanded});
        if (url.pathname.endsWith('paired-links')) {
            const offset = Number(url.searchParams.get('offset'));
            assert.equal(url.searchParams.get('limit'),'200');
            assert.equal(url.searchParams.get('module'),'ATAC');
            const response = structuredClone(pilot[offset/200]);
            if (state==='fail' && offset) return route.fulfill({status:503});
            if (state==='mismatch' && offset) response.rows[0].rho = 42;
            if (state==='delay') await new Promise(resolve=>setTimeout(resolve,700));
            return route.fulfill({json:response});
        }
        if (['/multisaid-loading.css','/multisaid-loading.js','/assay-supplement.js'].includes(url.pathname)) {
            return route.fulfill({path:path.join(assets,url.pathname)});
        }
        return route.abort();
    });
    await page.goto('https://fixture.invalid/?dataset=human:GSE312129:GSM9338143');
    const panel = page.locator('#atac-expanded-pairs');
    const button = name=>panel.getByRole('button',{name,exact:true});
    const compare = button('Compare 3 vs 8 genes');
    const spinner = page.locator('.multisaid-loading__ring');
    const gene = panel.getByLabel('Panel gene');
    const threshold = panel.getByLabel('Show pairs');
    const total = async n=>assert.ok((await panel.locator('span[role=status]').innerText()).endsWith(' of '+n));
    await compare.waitFor();
    await total(12);
    for (state of ['fail','mismatch']) {
        await compare.click();
        await panel.getByText(/Could not verify/).waitFor();
        await spinner.waitFor({state:'hidden'});
        assert.ok(await compare.evaluate(b=>b===document.activeElement));
        await total(12);
    }
    state = 'delay';
    await compare.click();
    await spinner.waitFor();
    const rect = await spinner.boundingBox();
    assert.ok(Math.abs(rect.x+rect.width/2-195)<2 && Math.abs(rect.y+rect.height/2-422)<2);
    await gene.selectOption('KRT14');
    assert.equal(await gene.inputValue(),'KRT14');
    await button('Cancel comparison').click();
    await spinner.waitFor({state:'hidden'});
    await gene.selectOption('');
    state = 'ready';
    await compare.click();
    await button('Hide comparison').waitFor();
    assert.ok(await button('Hide comparison').evaluate(b=>b===document.activeElement));
    await spinner.waitFor({state:'hidden'});
    for (const [option,n] of Object.entries({shared:357,changed:9,both:8,original:17,added:280,strict:12,all:637})) {
        await threshold.selectOption(option);
        await total(n);
    }
    await button('Next').click();
    assert.match(await panel.locator('span[role=status]').innerText(),/^13–24 of 637$/);
    const [download] = await Promise.all([page.waitForEvent('download'),button('Download filtered TSV').click()]);
    const [header,...lines] = fs.readFileSync(await download.path(),'utf8').trimEnd().split('\n');
    assert.equal(lines.length,637);
    const expected = new Map(expanded.rows.map(r=>[key(r),r]));
    for (const line of lines) {
        const cells = line.split('\t');
        const row = Object.fromEntries(header.split('\t').map((k,i)=>[k,cells[i]]));
        assert.equal(row.fdr_8_genes,String(expected.get(key(row)).fdr));
        assert.equal(row.fdr_3_genes,String(byKey.get(key(row))?.fdr??''));
        assert.ok(expected.delete(key(row)));
    }
    assert.equal(expected.size,0);
    const search = panel.getByRole('searchbox');
    await search.fill('missing');
    assert.ok(await button('Download filtered TSV').isDisabled());
    await search.fill('eh38e3229938');
    await total(1);
    await button('Hide comparison').click();
    await total(1);
    assert.deepEqual(errors,[]);
    console.log('Passed BH, retries, mismatch, spinner, focus, cancel, filters, paging and all 637 exported pairs.');
}
(async()=>{
    const browser = await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
    try { await test(browser); } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
