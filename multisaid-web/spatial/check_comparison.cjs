// Read-only public acceptance test. Set CHROME_PATH for an external headless shell.
const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const root = 'https://skin-multisaid.com/assays/spatial/';
const dataset = 'human:GSE312129:SSC1';
const compare = 'human:GSE206391:P21093_21L008969_68';

async function check(browser, width) {
    const mobile = width < 500;
    const page = await browser.newPage({viewport:{width,height:900}, isMobile:mobile, hasTouch:mobile, acceptDownloads:true});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(75000);
    const q = sel => page.locator(sel);
    const load = async (name,params,hash = '') => {
        const response = await page.goto(root + name + '.html?' + new URLSearchParams(params) + hash, {waitUntil:'domcontentloaded'});
        assert.ok(response.ok());
    };
    const fits = async () => {
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        assert.deepEqual(errors,[]);
    };
    await load('details',{dataset,layer:'reference'},'#spatial-map');
    await q('#ov-layer option[value=reference]').waitFor({state:'attached'});
    assert.equal(await q('#ov-layer').inputValue(),'reference');
    assert.match(await q('#ov-count').textContent(), /32 of 737/);
    await fits();

    await load('architecture',{dataset:compare},'#cell-distribution');
    const card = q('#cell-distribution');
    const control = card.locator('.st-marker-check input');
    await control.focus();
    await control.press('Space');
    assert.ok(await control.isChecked());
    assert.ok(await control.evaluate(el => document.activeElement === el));
    const title = card.locator('.mx-pair .mx-card h3').first();
    assert.match(await title.innerText(), /scSAID marker signal/);
    await control.uncheck();
    assert.doesNotMatch(await title.textContent(), /scSAID/);
    await fits();

    await load('cross-study',{dataset,compare,topic:'expression'});
    await q('.cp-intro button:enabled').first().waitFor();
    await q('#st-edit-samples').click();
    const count = () => q('#st-sample-rows tr:not([hidden])').count();
    const stains = await page.evaluate(() => Object.values(window.STTissueIndex).reduce((result,v) => {
        result[v.stain] = (result[v.stain] || 0) + 1;
        return result;
    },{}));
    assert.ok(stains['H&E'] >= 85);
    const image = q('#sc-filters [name=image]');
    for (const [name,n] of Object.entries(stains)) {
        await image.selectOption(name);
        assert.equal(await count(), n);
    }
    await image.selectOption('');
    for (const [name,n] of [['Label agreement',265],['Signal only',2],['No alternate layer',139]]) {
        await q('#sc-filters [name=markers]').selectOption(name);
        assert.equal(await count(), n);
    }
    assert.equal(await q('#st-picked li').count(), 2);
    await q('#st-use-samples').click();
    await q('.cp-sample .cp-method summary').first().click();
    assert.match(await q('.cp-sample .cp-method').first().innerText(), /55 µm/);
    assert.equal(await q('.cp-sample a[href*="regions.html"]').count(),2);
    const roi = new URL(await q('.cp-sample a.cp-roi').nth(1).getAttribute('href'));
    assert.equal(roi.searchParams.get('dataset'),compare);
    assert.equal(roi.searchParams.get('compare'),dataset);
    assert.equal(roi.searchParams.get('gene'),'KRT14');
    assert.deepEqual(roi.searchParams.getAll('sample'),[dataset,compare]);
    for (const topic of ['expression','microenvironment']) {
        if (topic !== 'expression') await q('[data-topic=microenvironment]').click();
        const toggle = q('.cp-cell .st-marker-check input');
        await toggle.nth(0).check();
        await toggle.nth(1).check();
        assert.match(await q('.cp-composition table').innerText(),/scSAID/);
        const [download] = await Promise.all([page.waitForEvent('download'),page.getByText('Export visible results').click()]);
        const {panels} = JSON.parse(fs.readFileSync(await download.path(),'utf8'));
        assert.match(panels[0].label_method,/Agreement with scSAID/);
        assert.match(panels[1].label_method,/marker signal/);
        for (const [i,n] of [32,961].entries()) {
            const labels = topic === 'expression' ? panels[i].cell_labels : panels[i].values;
            assert.equal(labels.length, panels[i].ids.length);
            assert.equal(labels.filter(Boolean).length,n);
        }
        await fits();
    }
    await page.close();
    console.log('Verified filters, reference selection, signal-only layers and exports at',width);
}
(async () => {
    const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME_PATH});
    try {
        for (const width of [1440,375]) await check(browser,width);
    } finally { await browser.close(); }
})().catch(e=>{ console.error(e); process.exitCode=1; });
