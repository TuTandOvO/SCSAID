// Compare the two public examples and ensure user choices survive navigation.
const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const origin = 'https://skin-multisaid.com';
const overlay = process.env.STAGED_UI;
async function run(browser, mobile) {
    const page = await browser.newPage({viewport:{width:mobile ? 375 : 1440, height:900}, hasTouch:mobile, isMobile:mobile});
    page.setDefaultTimeout(65000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    if (overlay) await page.route(origin + '/**', route => {
        const name = new URL(route.request().url()).pathname;
        const source = path.join(overlay, name, name.endsWith('/') ? 'index.html' : '');
        return fs.existsSync(source) && fs.statSync(source).isFile() ? route.fulfill({path:source}) : route.continue();
    });
    const q = s => page.locator(s);
    const home = async () => {
        const response = await page.goto(origin + '/#compare-studies', {waitUntil:'domcontentloaded'});
        assert.ok(response.ok());
        await q('#hc-form').waitFor();
        await page.waitForFunction(() => document.querySelectorAll('.hc-preview img').length === 2 &&
            [...document.querySelectorAll('.hc-preview img')].every(i => i.naturalWidth));
        assert.equal(await q('.home-omics-frame').evaluate(el => el.offsetWidth === innerWidth), true);
        assert.equal(await q('.hc-pair select').nth(0).locator('option').count(),26);
        assert.equal(await q('.hc-pair select').nth(2).locator('option').count(),25);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),true);
    };
    await home();
    const regions = q('.hc-pair a');
    await q('#hc-target').fill(' COL1A2 ');
    const links = await regions.evaluateAll(a => a.map(e => new URL(e.href).searchParams.get('gene')));
    assert.deepEqual(links,['COL1A2','COL1A2']);
    await regions.first().click();
    await page.waitForURL('**/assays/spatial/regions.html?**#roi-selection',{waitUntil:'domcontentloaded'});
    assert.equal(new URL(page.url()).searchParams.get('dataset'),'human:GSE312129:SSC1');
    await page.waitForFunction(() => document.querySelector('#roi-selection .sx-tools input')?.value === 'COL1A2' &&
        document.querySelector('#roi-selection .st-tissue-pair .st-tissue-image')?.clientWidth > 0);
    await home();
    const submit = () => q('#hc-form button[type=submit]').click();
    await submit();
    await page.waitForURL('**/assays/spatial/cross-study.html?**',{waitUntil:'domcontentloaded'});
    const url = new URL(page.url());
    assert.equal(url.searchParams.get('gene'),'KRT14');
    assert.equal(url.searchParams.get('dataset'),'human:GSE312129:SSC1');
    assert.equal(url.searchParams.get('compare'),'human:GSE206391:P15509_1001_1');
    await q('.cp-cell[data-state=ready][data-row=expression]').nth(1).waitFor();
    await home();
    await q('.hc-switch [value=tracks]').click();
    if (mobile) {
        await q('#hc-species').selectOption('mouse');
        await q('#hc-target').fill('chr18:30264000-30271000');
    }
    const tracks = mobile ? ['GSM7295284','GSM1501997'] : ['GSM3633635','GSM3020119'];
    assert.deepEqual(await q('.hc-pair select:nth-of-type(1)').evaluateAll(els => els.map(e => e.value).filter(s => s.startsWith('GSM'))), tracks);
    await submit();
    await page.waitForURL('**/assays/methylation/?analysis=landscape**',{waitUntil:'domcontentloaded'});
    const params = new URL(page.url()).searchParams;
    assert.equal(params.get('tracks'),tracks.join(','));
    assert.equal(params.get('assembly'),mobile ? 'GRCm38' : 'GRCh38');
    await page.getByText(/2 libraries · 2 studies/).first().waitFor();
    if (mobile) await q('[data-direction=Lower]').first().waitFor({state:'attached'});
    else assert.deepEqual(await q('.epi-axis span').allTextContents(),['41,586,395','41,588,896']);
    assert.deepEqual(errors, []);
    console.log('Passed both comparisons', mobile ? 'mobile' : 'desktop');
    await page.close();
}
(async () => {
    const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME_PATH});
    try { await Promise.all([run(browser,false),run(browser,true)]); }
    finally { await browser.close(); }
})().catch(e => {console.error(e); process.exitCode=1;});
