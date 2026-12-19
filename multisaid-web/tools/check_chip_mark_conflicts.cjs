// Run with playwright-core and CHROME_PATH. Pass --stage to exercise the
// local scripts against the public HTML and read-only archive responses.
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright-core');
const host = 'https://skin-multisaid.com';
const base = host + '/assays/chromatin/';
const contrast = 'GSE226425_H3K4me3_HS_vs_Healthy';
const samples = ['GSM7074762','GSM7074763','GSM7074764','GSM7074765','GSM7074766'];
const conflict = /Unresolved mark.*H3K4me3 title.*H3K27me3 antibody/;

async function run() {
    const browser = await chromium.launch({headless: true, executablePath: process.env.CHROME_PATH});
    try {
        const page = await browser.newPage({viewport: {width: 1440, height: 960}});
        page.setDefaultTimeout(45000);
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        if (process.argv.includes('--stage')) {
            for (const file of ['chip-samples.js', 'chip-reviewed.js']) {
                await page.route(host + '/assets/' + file + '*', route =>
                    route.fulfill({path: path.join(__dirname, '../shared_web/assets', file)}));
            }
        }
        async function resize(width) {
            await page.setViewportSize({width, height: 960});
            await page.evaluate(() => document.fonts.ready);
            const actual = await page.evaluate(() => document.documentElement.scrollWidth);
            assert(actual <= width + 1, 'Width ' + actual + ' exceeds ' + width);
        }
        async function download(name, section) {
            const trigger = page.locator(section).getByRole('button', {name, exact: true});
            const [file] = await Promise.all([page.waitForEvent('download'), trigger.click()]);
            let data = '';
            for await (const bytes of await file.createReadStream()) data += bytes.toString();
            return data;
        }
        await page.goto(base + '?study=GSE226425&target=Unresolved+mark');
        const catalog = page.locator('td[data-label="Target"]');
        await catalog.first().waitFor();
        assert.equal(await catalog.count(), 5);
        for (const value of await catalog.allTextContents()) assert.match(value, conflict);
        const links = await page.locator('a.cell-link').evaluateAll(rows => rows.map(a => a.href));
        assert.equal(links.length, 5);
        await resize(390);
        await resize(1440);
        await page.locator('#inventory-target').selectOption('H3K4me3');
        assert.equal(await catalog.count(), 0);
        const seen = new Set();
        for (let i = 0; i < links.length; ++i) {
            // Loss of optional curated metadata must never lose the warning.
            if (i === 4) await page.route('**/assets/epigenomics-metadata-json.txt', route => route.fulfill({status: 404}));
            await page.goto(links[i] + '&contrast=' + contrast + '#differential', {waitUntil: 'domcontentloaded'});
            const evidence = page.locator('#mark-evidence');
            await evidence.waitFor();
            const gsm = await page.locator('.mi-hero code').innerText();
            seen.add(gsm);
            assert.match(await page.title(), conflict);
            assert.match(await page.locator('.mi-hero h1').innerText(), conflict);
            assert.match(await page.locator('.mi-qc-scroll tbody').innerText(), conflict);
            const refs = await evidence.locator('a').evaluateAll(nodes => nodes.map(a => a.href));
            for (const part of ['acc=' + gsm,'PMC10710069/#fig07','pnas.2315096120.sapp.pdf#page=8','MA5-11198']) {
                assert(refs.some(href => href.endsWith(part)), part);
            }
            assert.equal(await page.locator('.chip-panel a[href="#mark-evidence"]').count(), 7);
            assert(await page.getByLabel('Compare signal with').isHidden());
            const cross = page.locator('#genome a.epi-entry');
            assert.equal(new URL(await cross.getAttribute('href')).searchParams.get('tracks'), '');
            assert.match(await cross.textContent(), /excluded/);
            const choice = page.getByLabel('Study comparison');
            assert.equal(await choice.inputValue(), contrast);
            assert.match(await choice.locator('option:checked').textContent(), /Unresolved mark/);
            await page.locator('.chip-diff-heat').waitFor();
            assert.equal(await page.locator('.chip-diff-heat tbody tr').count(), 40);
            if (!i) {
                for (const width of [1440,390,320,1440]) await resize(width);
                for (const name of ['Curve','Matrix page','Regions page','Heatmap']) {
                    const data = await download(name + ' TSV', ['Curve','Matrix page'].includes(name) ? '#landscape' : '#differential');
                    const [columns,...rows] = data.trimEnd().split('\n').map(line => line.split('\t'));
                    assert(rows.length > 0);
                    for (const row of rows) {
                        const get = key => row[columns.indexOf(key)];
                        assert.equal(get('mark_status'), 'unresolved');
                        assert.equal(get('archived_target'), 'H3K4me3');
                        assert.equal(get('documented_antibody'), 'anti-H3K27me3');
                        assert.equal(get('antibody_catalog'), 'MA5-11198');
                        assert.match(get('protocol_url'), /sapp\.pdf#page=8$/);
                        if (name === 'Heatmap') {
                            assert.equal(get('assay_target'), 'Unresolved');
                            assert.equal(get('contrast'), contrast);
                            assert(samples.every(id => Number.isFinite(Number(get(id)))));
                        }
                    }
                }
                for (const section of ['#landscape','#differential']) {
                    const svg = await download('Save SVG', section);
                    assert.match(svg, conflict);
                    assert.match(svg, /MA5-11198/);
                }
            }
            console.log('Conflict, evidence, archive and exclusions verified for', gsm);
        }
        assert.deepEqual(seen, new Set(samples));
        await page.unroute('**/assets/epigenomics-metadata-json.txt');
        await page.goto(base + '?dataset=EXP__human__CUTRUN__H3K27ac__GSE226425__GSE226425_H3K27ac_Healthy_1__8e363d882d');
        assert.match(await page.locator('.mi-hero h1').innerText(), /H3K27ac/);
        assert.equal(await page.locator('#mark-evidence').count(), 0);
        assert.doesNotMatch(await download('Curve TSV', '#landscape'), /mark_status|MA5-11198/);
        await page.locator('.multisaid-loading__ring').waitFor({state:'hidden'});
        assert.deepEqual(errors, []);
        console.log('Verified unaffected H3K27ac and clean page state');
    } finally {
        await browser.close();
    }
}
run().catch(e => { console.error(e); process.exitCode = 1; });
