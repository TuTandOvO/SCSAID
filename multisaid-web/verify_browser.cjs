'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');

async function launchBrowser() {
    if (!process.env.PLAYWRIGHT_PATH) {
        const puppeteer = require(process.env.PUPPETEER_PATH || 'puppeteer');
        return puppeteer.launch({
            executablePath: process.env.CHROME_PATH || undefined,
            headless: true,
            args: ['--disable-gpu', '--disable-background-networking', '--disable-extensions', '--no-first-run'],
        });
    }
    const engine = process.env.PLAYWRIGHT_ENGINE || 'chromium';
    assert.ok(['chromium', 'firefox', 'webkit'].includes(engine), `Unknown browser engine ${engine}`);
    const browser = await require(process.env.PLAYWRIGHT_PATH)[engine].launch({
        executablePath: process.env.CHROME_PATH || undefined,
        headless: true,
    });
    return {
        version: () => `${engine} ${browser.version()}`,
        async newPage() {
            const page = await browser.newPage({deviceScaleFactor: 1});
            page.setViewport = ({width, height}) => page.setViewportSize({width, height});
            page.select = (selector, value) => page.selectOption(selector, value);
            const waitForSelector = page.waitForSelector.bind(page);
            page.waitForSelector = (selector, options) => waitForSelector(
                selector, {state: options?.visible ? 'visible' : 'attached'});
            return page;
        },
        close: () => browser.close(),
    };
}

async function verify() {
    const origin = new URL(process.argv[2]);
    assert.equal(origin.hostname, '127.0.0.1');
    const screenshotDirectory = process.argv[3];
    const browser = await launchBrowser();
    try {
        console.log(await browser.version());
        const page = await browser.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const routes = ['/assays/accessibility/', '/assays/spatial/', '/assays/methylation/', '/assays/mirna/', '/assays/chromatin/'];
        for (const [name, width, height] of [['desktop', 1440, 1120], ['mobile', 390, 844], ['compact', 320, 760]]) {
            await page.setViewport({width, height, deviceScaleFactor: 1});
            const status = await page.goto(origin.href);
            assert.equal(status.status(), 200);
            assert.deepEqual(await page.$$eval('main .assay', links => links.map(link => new URL(link.href).pathname)),
                ['/browse.jsp', ...routes]);
            const assayDestinations = selector => page.$$eval(selector, links =>
                links.map(link => [link.dataset.assay, link.getAttribute('href')]).sort());
            assert.deepEqual(await assayDestinations('.home-omics a[data-assay]'),
                await assayDestinations('#assays a[data-assay]'));
            await page.keyboard.press('Tab');
            assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Skip to main content');
            await page.keyboard.press('Enter');
            assert.equal(new URL(page.url()).hash, '#main');
            await page.goto(origin.href);
            await page.screenshot({path: path.join(screenshotDirectory, `${name}.png`), fullPage: true});
            await checkLayout(page, width);
            for (const route of routes) {
                const response = await page.goto(new URL(route, origin).href);
                assert.equal(response.status(), 200);
                assert.equal(await page.$eval('.assay-navigation a[aria-current]', link => new URL(link.href).pathname), route);
                assert.equal(await page.$eval('dl.assay-meta div:last-child dd', value => value.textContent.trim()), 'Scientific review');
                await checkLayout(page, width);
            }
            if (name === 'mobile') await page.screenshot({path: path.join(screenshotDirectory, 'mobile-assay.png'), fullPage: true});
            const release = await page.goto(new URL('/releases/', origin).href);
            assert.equal(release.status(), 200);
            assert.match(await page.$eval('main', node => node.textContent), /Gross_Map[\s\S]*Fine_Map/);
            await checkLayout(page, width);
            console.log(`${width}px · overview, five assay pages and release status passed`);
            if (process.argv.includes('--atac-review')) await verifyReviewer(page, origin, width, screenshotDirectory);
            if (process.argv.includes('--spatial-review')) await verifySpatial(page, origin, width, screenshotDirectory);
            if (process.argv.includes('--mirna-review')) await verifyMirna(page, origin, width, screenshotDirectory);
            if (process.argv.includes('--chromatin-review')) await verifyChromatin(page, origin, width, screenshotDirectory);
            if (process.argv.includes('--wgbs-review')) await verifyWgbs(page, origin, width, screenshotDirectory);
        }
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
    }
}

async function verifyReviewer(page, origin, width, screenshots) {
    await page.goto(new URL('/assays/accessibility/', origin).href);
    await Promise.all([page.waitForNavigation(), page.click('a[href="/review/atac/"]')]);
    await page.waitForSelector('#element-rows tr');
    assert.match(await page.$eval('#index-status', node => node.textContent), /22 libraries.*1,059,763/);
    assert.equal(await page.$eval('#library', select => select.options.length), 22);
    assert.match(await page.$eval('#region-title', node => node.textContent), /chr1:804,000–809,000/);
    await page.select('#compare', 'GSM9338165');
    await page.click('.review-submit');
    await page.waitForFunction(() => document.querySelectorAll('#library-summaries > div').length === 2);
    assert.match(await page.$eval('#library-summaries > div:nth-child(2)', node => node.textContent), /GSM9338165.*scSAID candidate calls/);
    await checkLayout(page, width);
    if (width >= 390) await page.screenshot({path: path.join(screenshots, `atac-${width}.png`), fullPage: true});

    await page.$eval('#region-start', node => { node.value = 800000; });
    await page.$eval('#region-end', node => { node.value = 1300000; });
    await page.click('.review-submit');
    await page.waitForFunction(() => document.getElementById('page-label').textContent === 'Elements 1–80');
    assert.equal(await page.$eval('#next-page', button => button.disabled), false);
    await page.click('#next-page');
    await page.waitForFunction(() => document.getElementById('page-label').textContent.startsWith('Elements 81–'));
    await page.click('#previous-page');
    await page.waitForFunction(() => document.getElementById('page-label').textContent === 'Elements 1–80');
    console.log(`${width}px · indexed locus, two-library comparison and paging passed`);
}

async function checkLayout(page, width) {
    const result = await page.evaluate(() => ({
        viewport: window.innerWidth,
        document: document.documentElement.scrollWidth,
        headings: document.querySelectorAll('h1').length,
    }));
    assert.equal(result.viewport, width);
    assert.equal(result.headings, 1);
    assert.ok(result.document <= width, `${page.url()} overflows at ${width}px (${result.document}px)`);
}

async function verifyChromatin(page, origin, width, screenshots) {
    await page.goto(new URL('/assays/chromatin/', origin).href);
    await Promise.all([page.waitForNavigation(), page.click('a[href="/review/chromatin/"]')]);
    await page.waitForSelector('#chromatin-rows tr', {visible: true});
    assert.match(await page.$eval('#chromatin-catalog', node => node.textContent), /324 audited experiments.*28,532,950/);
    assert.match(await page.$eval('.review-hold', node => node.textContent), /Public release on hold/);
    assert.equal(await page.$eval('#chromatin-experiment', node => node.options.length), 324);
    assert.match(await page.$eval('#chromatin-region', node => node.textContent), /GRCh38/);
    await checkLayout(page, width);
    if (width >= 390) await page.screenshot({path: path.join(screenshots, `chromatin-${width}.png`), fullPage: true});
    const matchedCases = [
        {flag: '--chromatin-matched-input', treatment: 'Nutlin3A', accession: 'GSM3020122', input: 'GSM3020124', peaks: '72,145'},
        {flag: '--chromatin-dmso', treatment: 'DMSO', accession: 'GSM3020118', input: 'GSM3020120', peaks: '69,665'},
    ];
    for (const {treatment, accession, input, peaks} of matchedCases.filter(item => process.argv.includes(item.flag))) {
        await page.type('#chromatin-query', treatment);
        const option = await page.$eval('#chromatin-experiment', (node, [sample, group]) =>
            Array.from(node.options).find(entry => entry.text.includes(sample) && entry.text.includes(` · ${group} · `))?.value,
        [accession, treatment]);
        assert.ok(option, `Missing ${treatment} experiment ${accession}`);
        await page.select('#chromatin-experiment', option);
        await page.waitForSelector('#chromatin-peak-set', {visible: true});
        assert.match(await page.$eval('#chromatin-peak-set option[value="archive"]', option => option.text), /control-free/);
        await page.waitForFunction(() => !document.querySelector('#chromatin-result').hidden &&
            document.querySelector('#chromatin-region').textContent.endsWith(' · Archive'));
        const locus = await page.$eval('#chromatin-region', node => node.textContent.replace(/ · Archive$/, ''));
        await page.select('#chromatin-peak-set', 'matched_input');
        await page.waitForFunction(() => !document.querySelector('#chromatin-result').hidden &&
            document.querySelector('#chromatin-region').textContent.endsWith(' · Matched input'));
        assert.equal(await page.$eval('#chromatin-region', node => node.textContent), `${locus} · Matched input`);
        assert.equal(await page.$eval('#chromatin-method', node => node.textContent), `Single library · ${treatment} · Matched input ${input}`);
        assert.ok((await page.$eval('#chromatin-summary', node => node.textContent)).endsWith(`${peaks} peaks`));
        await checkLayout(page, width);
        if (width >= 390) await page.screenshot({path: path.join(screenshots, `chromatin-${treatment}-${width}.png`), fullPage: true});
        await page.select('#chromatin-peak-set', 'archive');
        await page.waitForFunction(() => !document.querySelector('#chromatin-result').hidden &&
            document.querySelector('#chromatin-region').textContent.endsWith(' · Archive'));
        assert.equal(await page.$eval('#chromatin-region', node => node.textContent), `${locus} · Archive`);
        await page.$eval('#chromatin-query', input => {
            input.value = '';
            input.dispatchEvent(new Event('input', {bubbles: true}));
        });
    }
    await page.select('#chromatin-species', 'mouse');
    await page.select('#chromatin-assay', 'CUTRUN');
    await page.waitForFunction(() => document.querySelector('#chromatin-title').textContent.includes('CUT&RUN') &&
        !document.querySelector('#chromatin-result').hidden && document.querySelector('#chromatin-region').textContent.includes('GRCm38'));
    if (!process.argv.includes('--chromatin-mouse-controls')) {
        assert.equal(await page.$eval('#chromatin-peak-set-label', node => node.hidden), true);
    }
    const study = await page.$eval('#chromatin-study', link => link.textContent);
    assert.match(study, /^GSE\d+$/);
    await page.type('#chromatin-query', 'unmatched-target-124');
    await page.waitForFunction(() => document.querySelector('#chromatin-match').textContent === 'No matching experiments.');
    assert.equal(await page.$eval('#chromatin-locus', node => node.disabled), true);
    assert.equal(await page.$eval('#chromatin-result', node => node.hidden), true);
    await page.$eval('#chromatin-query', (input, value) => {
        input.value = value;
        input.dispatchEvent(new Event('input', {bubbles: true}));
    }, study);
    await page.waitForSelector('#chromatin-rows tr', {visible: true});
    assert.equal(await page.$eval('#chromatin-study', link => link.textContent), study);
    await page.$eval('#chromatin-end', input => { input.value = document.querySelector('#chromatin-start').value; });
    await page.click('#chromatin-locus button');
    assert.match(await page.$eval('#chromatin-end', input => input.validationMessage), /Enter an end after the start/);
    await checkLayout(page, width);
    if (process.argv.includes('--chromatin-mouse-controls')) await verifyMouseControls(page, origin, width, screenshots);
    console.log(`${width}px · chromatin filters, native peak table and locus validation passed`);
}

async function verifyMouseControls(page, origin, width, screenshots) {
    const cases = [
        {sample: 'GSM6553065', assay: 'CUTTAG', control: 'Negative control GSM6553066',
            peaks: '6,811', overlap: '7.1%', type: 'narrowPeak', start: 4857000, end: 4859000},
        {sample: 'GSM9058786', assay: 'CUTRUN', control: 'IgG control GSM9058789',
            peaks: '36,550', overlap: '32.5%', type: 'broadPeak', start: 3039000, end: 3056000},
    ];
    for (const {sample, assay, control, peaks, overlap, type, start, end} of cases) {
        await page.goto(new URL('/review/chromatin/', origin).href);
        await page.waitForSelector('#chromatin-experiment option');
        await page.select('#chromatin-species', 'mouse');
        await page.select('#chromatin-assay', assay);
        await page.type('#chromatin-query', sample);
        await page.waitForSelector('#chromatin-peak-set', {visible: true});
        assert.equal(await page.$eval('#chromatin-peak-set', node => node.options.length), 5);
        await page.select('#chromatin-chrom', 'chr1');
        await page.$eval('#chromatin-start', (node, value) => { node.value = value; }, start);
        await page.$eval('#chromatin-end', (node, value) => { node.value = value; }, end);
        await page.click('#chromatin-locus button');
        await page.waitForFunction(() => !document.querySelector('#chromatin-result').hidden &&
            document.querySelector('#chromatin-region').textContent.endsWith(' · Archive'));
        const locus = await page.$eval('#chromatin-region', node => node.textContent.replace(/ · Archive$/, ''));
        assert.match(locus, /^GRCm38/);
        if (assay === 'CUTRUN') {
            assert.match(await page.$eval('#chromatin-peak-set option[value="archive"]', node => node.textContent), /pooled/);
            assert.match(await page.$eval('#chromatin-libraries', node => node.textContent), /GSM9058785, GSM9058786, GSM9058787/);
        }
        await page.select('#chromatin-peak-set', `${sample}_deduplicated_sensitivity_matched_control`);
        await page.waitForFunction(() => !document.querySelector('#chromatin-result').hidden &&
            document.querySelector('#chromatin-region').textContent.includes(' · Deduplicated · '));
        assert.ok((await page.$eval('#chromatin-region', node => node.textContent)).startsWith(`${locus} · Deduplicated · `));
        assert.equal(await page.$eval('#chromatin-method', node => node.textContent), `Single library ${sample} · Deduplicated · ${control}`);
        assert.equal(await page.$eval('#chromatin-summary', node => node.textContent), `GRCm38 · ${type} · ${peaks} peaks`);
        const summit = await page.$eval('#chromatin-rows tr td:nth-child(4)', node => node.textContent);
        assert.match(summit, type === 'broadPeak' ? /^—$/ : /^[\d,]+$/);
        assert.ok((await page.$eval('#chromatin-control-evidence', node => node.textContent)).includes(overlap));
        if (assay === 'CUTTAG') {
            assert.match(await page.$eval('#chromatin-control-evidence', node => node.textContent), /GEO title says IgG/);
        }
        await checkLayout(page, width);
        if (width >= 390) await page.screenshot({path: path.join(screenshots, `chromatin-${assay}-${width}.png`), fullPage: true});
        await page.select('#chromatin-peak-set', `${sample}_deduplicated_sensitivity_no_control`);
        await page.waitForFunction(() => !document.querySelector('#chromatin-result').hidden &&
            document.querySelector('#chromatin-region').textContent.endsWith(' · Deduplicated · No control'));
        assert.equal(await page.$eval('#chromatin-region', node => node.textContent), `${locus} · Deduplicated · No control`);
        assert.ok(await page.$eval('#chromatin-rows', node => node.rows.length));
        await page.select('#chromatin-peak-set', 'archive');
        await page.waitForFunction(() => !document.querySelector('#chromatin-result').hidden &&
            document.querySelector('#chromatin-region').textContent.endsWith(' · Archive'));
        assert.equal(await page.$eval('#chromatin-control-evidence', node => node.hidden), true);
    }
    console.log(`${width}px · mouse CUT&Tag and CUT&RUN single-library control profiles passed`);
}

async function verifyWgbs(page, origin, width, screenshots) {
    await page.goto(new URL('/assays/methylation/', origin).href);
    await Promise.all([page.waitForNavigation(), page.click('a[href="/review/wgbs/"]')]);
    await page.waitForSelector('#wgbs-rows tr', {visible: true});
    assert.match(await page.$eval('#wgbs-catalog', node => node.textContent), /GSE231658 · 3 libraries · 7 processing profiles/);
    assert.match(await page.$eval('.review-hold', node => node.textContent), /Public release on hold/);
    assert.match(await page.$eval('#wgbs-region', node => node.textContent), /chr1:3,000,000–3,100,000/);
    assert.equal(await page.$$eval('#wgbs-rows tr', rows => rows.length), 10);
    assert.equal(await page.$$eval('#wgbs-columns th', columns => columns.length), 4);
    assert.match(await page.$eval('#wgbs-rows tr', row => row.textContent), /methylated.*unmethylated.*positions/);
    await checkLayout(page, width);
    if (width >= 390) await page.screenshot({path: path.join(screenshots, `wgbs-${width}.png`), fullPage: true});
    await page.select('#wgbs-support', 'profile');
    await page.waitForFunction(() => !document.querySelector('#wgbs-result').hidden &&
        document.querySelector('#wgbs-description').textContent.includes('included can vary'));
    await page.select('#wgbs-sample', 'GSM7295278');
    await page.waitForFunction(() => !document.querySelector('#wgbs-result').hidden &&
        document.querySelector('#wgbs-geo').textContent.includes('GSM7295278'));
    assert.equal(await page.$$eval('#wgbs-columns th', columns => columns.length), 3);
    await page.$eval('#wgbs-start', input => { input.value = '3000001'; });
    await page.$eval('#wgbs-end', input => { input.value = '3010001'; });
    await page.click('#wgbs-form button');
    await page.waitForFunction(() => document.querySelector('#wgbs-status').textContent === '2 bins · Expanded to whole bins');
    assert.match(await page.$eval('#wgbs-region', node => node.textContent), /chr1:3,000,000–3,020,000/);
    await checkLayout(page, width);
    console.log(`${width}px · WGBS loci, coverage table, same-library mask changes and fixed-bin boundaries passed`);
}

async function verifySpatial(page, origin, width, screenshots) {
    await page.goto(new URL('/assays/spatial/', origin).href);
    const registeredImage = page.waitForResponse(response =>
        response.url().includes('/api/review/spatial/histology?slide=SSC1') && response.status() === 200);
    await Promise.all([page.waitForNavigation(), page.click('a[href="/review/spatial/"]')]);
    await page.waitForSelector('#spatial-result', { visible: true });
    const imageResponse = await registeredImage;
    if (imageResponse.body) await imageResponse.body();
    else await imageResponse.buffer();
    assert.match(await page.$eval('#spatial-catalog', node => node.textContent), /10 reviewed Visium slides/);
    assert.match(await page.$eval('#spatial-gene', node => node.textContent), /KRT14.*SSC1/);
    assert.match(await page.$eval('#spatial-summary', node => node.textContent), /of 737 retained spots/);
    assert.equal(await page.$eval('#spatial-spot', node => node.options.length), 738);
    await page.waitForFunction(() => image?.complete && image.naturalWidth === 2000);
    const histology = await page.$eval('#spatial-map', node => node.toDataURL());
    await page.click('#spatial-histology');
    assert.notEqual(await page.$eval('#spatial-map', node => node.toDataURL()), histology);
    await page.click('#spatial-histology');
    await page.click('#spatial-fit');
    assert.notEqual(await page.$eval('#spatial-map', node => node.toDataURL()), histology);
    await page.click('#spatial-fit');
    await page.evaluate(() => {
        const spot = activeSlide.spots[0];
        const [x, y, w, h] = windowPixels;
        const bounds = spatial.map.getBoundingClientRect();
        spatial.map.dispatchEvent(new MouseEvent('click', {
            clientX: bounds.left + (spot.x - x) * bounds.width / w,
            clientY: bounds.top + (spot.y - y) * bounds.height / h,
        }));
    });
    assert.equal(await page.$eval('#spatial-spot', node => node.value), '0');
    await page.select('#spatial-spot', '1');
    assert.match(await page.$eval('#spatial-spot-details', node => node.textContent), /Gene UMI.*Total spot UMI.*Registered stain coverage/);
    await checkLayout(page, width);
    if (width >= 390) await page.screenshot({path: path.join(screenshots, `spatial-${width}.png`), fullPage: true});

    await page.select('#spatial-slide', 'SSC10');
    await page.waitForFunction(() => !spatial.result.hidden && spatial.gene.textContent === 'KRT14 · SSC10');
    assert.match(await page.$eval('#spatial-summary', node => node.textContent), /of 679 retained spots/);
    await page.$eval('#spatial-query', input => { input.value = 'ENSG99999999999'; });
    await page.click('#spatial-form button');
    await page.waitForFunction(() => spatial.status.textContent === 'No matching feature on this slide.' && spatial.result.hidden);
    await page.$eval('#spatial-query', input => { input.value = 'COL1'; });
    await page.click('#spatial-form button');
    await page.waitForSelector('#spatial-match-control', { visible: true });
    await page.select('#spatial-match', 'ENSG00000108821');
    await page.waitForFunction(() => !spatial.result.hidden && spatial.gene.textContent === 'COL1A1 · SSC10');
    await page.$eval('#spatial-query', input => { input.value = 'ENSG00000243485'; });
    await page.click('#spatial-form button');
    await page.waitForFunction(() => !spatial.result.hidden && spatial.gene.textContent === 'MIR1302-2HG · SSC10');
    assert.match(await page.$eval('#spatial-feature-note', node => node.textContent), /Outside the deposited.*Expression is unavailable/);
    await checkLayout(page, width);
    console.log(`${width}px · registered image, gene lookup, slide changes and spot inspection passed`);
}

async function verifyMirna(page, origin, width, screenshots) {
    await page.goto(new URL('/assays/mirna/', origin).href);
    await Promise.all([page.waitForNavigation(), page.click('a[href="/review/mirna/"]')]);
    await page.waitForSelector('#mirna-result', { visible: true });
    assert.match(await page.$eval('#mirna-catalog', node => node.textContent), /18 staged libraries.*2,763/);
    assert.match(await page.$eval('#mirna-feature', node => node.textContent), /hsa-miR-211-5p/);
    assert.equal(await page.$$eval('#mirna-rows tr', nodes => nodes.length), 18);
    await page.click('.mirna-aliases summary');
    assert.match(await page.$eval('#mirna-aliases', node => node.textContent), /MIMAT0000268/);
    await page.select('#mirna-yield', 'clears_threshold');
    assert.equal(await page.$$eval('#mirna-rows tr[data-yield="clears_threshold"]', nodes => nodes.length), 5);
    await page.select('#mirna-yield', 'below_threshold');
    assert.equal(await page.$$eval('#mirna-rows tr[data-yield="below_threshold"]', nodes => nodes.length), 13);
    if (width >= 390) await page.screenshot({ path: path.join(screenshots, `mirna-${width}.png`), fullPage: true });
    await page.$eval('#mirna-query', input => { input.value = 'none-9999999'; });
    await page.click('#mirna-form button');
    await page.waitForFunction(() => document.getElementById('mirna-status').textContent.startsWith('No mature sequence cluster'));
    assert.equal(await page.$eval('#mirna-result', node => node.hidden), true);
    await page.$eval('#mirna-query', input => { input.value = 'MIMAT0000268'; });
    await page.click('#mirna-form button');
    await page.waitForSelector('#mirna-result', { visible: true });
    assert.match(await page.$eval('#mirna-summary', node => node.textContent), /h_mirbase_02621/);
    await checkLayout(page, width);
    console.log(`${width}px · miRNA name and accession lookup, aliases and library QC filtering passed`);
}

verify().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
