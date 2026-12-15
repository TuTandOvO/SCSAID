'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');

// A loopback target should replay the released read-only APIs, including corrected WGBS.
const origin = new URL(process.argv[2] || 'https://skin-multisaid.com');
assert.ok(origin.hostname === '127.0.0.1' || origin.origin === 'https://skin-multisaid.com',
    'Use the loopback preview or the public MultiSAID origin.');
const readOnly = new Set(['GET', 'HEAD']);
const assay = process.argv[3]?.toLowerCase();
assert.ok(!assay || ['spatial', 'wgbs', 'microrna'].includes(assay), 'Choose spatial, wgbs or microrna.');

async function go(page, pathname, params = {}, hash = '') {
    const url = new URL(pathname, origin);
    url.search = new URLSearchParams(params);
    url.hash = hash;
    const response = await page.goto(url.href, {waitUntil: 'domcontentloaded'});
    assert.ok(response?.ok(), `Could not open ${url.href}`);
}

async function exportTSV(page, button) {
    const pending = page.waitForEvent('download');
    await button.click();
    const download = await pending;
    const text = await fs.readFile(await download.path(), 'utf8');
    const [header, ...lines] = text.trimEnd().split('\n');
    const fields = header.split('\t');
    const rows = lines.map(line => {
        const values = line.split('\t');
        assert.equal(values.length, fields.length);
        return Object.fromEntries(fields.map((key, index) => [key, values[index]]));
    });
    assert.ok(rows.length, 'The export should contain measurements.');
    return {filename: download.suggestedFilename(), rows};
}

async function verifySpatial(page) {
    const molecular = '/assays/spatial/molecular.html';
    const sample = 'human:GSE312129:SSC1';
    await go(page, molecular, {dataset: sample}, 'svg-go');
    const goPanel = page.locator('#svg-go');
    await goPanel.getByRole('combobox', {name: 'GO FDR cutoff', exact: true}).selectOption('1');
    const download = goPanel.getByRole('button', {name: 'Download TSV', exact: true});
    const enrichment = await exportTSV(page, download);
    assert.match(enrichment.filename, /GSE312129_SSC1-GO-page/);
    for (const row of enrichment.rows) {
        assert.equal(row.source_dataset, sample);
        assert.equal(row.source_result_id, '4');
        assert.equal(row.source_review_status, 'HOLD');
        assert.equal(row.source_access, 'public');
        assert.match(row.source_release, /^st_scientific_review_/);
        assert.equal(JSON.parse(row.source_filters).fdr, '1');
        assert.match(row.go_id, /^GO:\d+$/);
    }

    const cohort = 'human:GSE166120:GSE166120';
    await go(page, molecular, {dataset: cohort}, 'deg');
    const deg = page.locator('#deg');
    await deg.getByText('This comparison has no adjusted P values. The table shows descriptive effects.').waitFor();
    const comparison = await exportTSV(page, deg.getByRole('button', {name: 'Download TSV', exact: true}));
    assert.match(comparison.filename, /GSE166120/);
    for (const row of comparison.rows) {
        assert.equal(row.source_dataset, cohort);
        assert.equal(row.source_result_id, '2');
        assert.equal(row.source_result_status, 'descriptive_only');
        assert.equal(row.source_review_status, 'HOLD');
    }
    console.log('PASS · Spatial GO and descriptive contrasts preserve their archived identity, HOLD and filter context in TSV exports.');
}

async function verifyWgbsReview(page, sample) {
    const review = page.locator('.mi-hero .wg-review-status');
    const summary = review.locator('summary');
    await summary.waitFor();
    assert.match(await summary.innerText(), /Archive QC · PASS/);
    assert.match(await summary.innerText(), /Visualization review · HOLD/);
    await summary.press('Enter');
    await review.locator('li').last().waitFor();
    assert.ok(await summary.evaluate(element => element === document.activeElement));
    assert.ok((await review.innerText()).includes(sample+' · strict_release_20261120'));
    const labels = await review.locator('li').allTextContents();
    assert.equal(labels.length,6);
    assert.ok(labels.every(label => label.endsWith(' · HOLD')));
    assert.deepEqual(labels, await page.locator('.wg-cycle-review details ul li').allTextContents());
    await summary.press('Enter');
    assert.equal(await review.locator('ul').isVisible(),false);
}

async function verifyWgbs(page) {
    const route = '/assays/methylation/';
    await go(page, route, {dataset: 'GSM7295284'}, 'differential');
    const diff = page.locator('#wg-private-diff');
    await diff.getByText('1–58 of 58', {exact: true}).waitFor();
    assert.equal(await diff.getByLabel('Within-tissue comparison', {exact: true}).inputValue(), 'dorsal_Dox_Old');
    await diff.getByLabel('Within-tissue comparison', {exact: true}).selectOption('dorsal_Old_Young');
    await diff.getByText('No regions meet the archived criteria in this comparison.', {exact: true}).waitFor();
    const comparison = diff.getByLabel('Within-tissue comparison', {exact: true});
    const delayed = (url) => url.origin === origin.origin && url.pathname === '/api/review/wgbs/analysis' &&
        url.searchParams.get('view') === 'diff' && url.searchParams.get('contrast') === 'dorsal_Dox_Old';
    const delayResponse = async route => {
        if (!readOnly.has(route.request().method())) return route.abort();
        await new Promise(resolve => setTimeout(resolve, 500));
        return route.continue();
    };
    const spinner = page.locator('.multisaid-loading:popover-open');
    await spinner.waitFor({state: 'hidden'});
    await page.route(delayed, delayResponse);
    try {
        await comparison.focus();
        await comparison.selectOption('dorsal_Dox_Old');
        await spinner.waitFor({state: 'visible'});
        assert.ok(await comparison.evaluate(input => document.activeElement === input));
        await diff.getByText('1–58 of 58', {exact: true}).waitFor();
        await spinner.waitFor({state: 'hidden'});
    } finally {
        await page.unroute(delayed, delayResponse);
    }
    const result = await exportTSV(page, diff.getByRole('button', {name: 'Export page TSV', exact: true}));
    assert.equal(result.rows.length, 58);
    for (const row of result.rows) {
        assert.equal(row.sample, 'GSM7295284');
        assert.equal(row.source_study, 'GSE231658');
        assert.equal(row.source_scope, 'public');
        assert.equal(row.source_page_offset, '0');
        assert.equal(row.contrast, 'dorsal_Dox_Old');
        assert.equal(row.feature, 'dmr');
        assert.ok(row.version);
        assert.ok(Number.isFinite(Number(row.delta)));
    }

    const enrichment = page.locator('#wg-private-terms');
    await enrichment.getByLabel('Comparison', {exact: true}).selectOption('dorsal_Dox_Old');
    await enrichment.getByText('Terms were tested, but none met the selected adjusted threshold.', {exact: true}).waitFor();
    await enrichment.getByLabel('Collection', {exact: true}).selectOption('KEGG');
    await enrichment.getByText('No eligible gene set was tested for this selection.', {exact: true}).waitFor();
    assert.equal(await enrichment.getByRole('button', {name: 'Export page TSV'}).count(), 0);
    assert.match(await page.locator('.mi-hero').innerText(), /HOLD/);
    await verifyWgbsReview(page, 'GSM7295284');

    await go(page, route, {dataset: 'GSM3633635'}, 'differential');
    await page.locator('#wg-private-diff').getByText(
        'Not applicable. No eligible independent group contrast was archived for this study.',
        {exact: true},
    ).waitFor();
    await verifyWgbsReview(page, 'GSM3633635');
    console.log('PASS · WGBS scientific use decisions, corrected DMR export and scoped no-call, no-significant-term, no-eligible-test and no-contrast states.');
}

async function verifyMirna(page) {
    await go(page, '/assays/mirna/', {dataset: 'GSM893577', mirna: 'h_mirbase_01919'}, 'expression');
    const expression = page.locator('#expression');
    await expression.getByRole('button', {name: 'Compare samples', exact: true}).click();
    const comparison = expression.locator('.mirna-comparison');
    const input = comparison.getByLabel('Second sample from GSE36236');
    const compare = comparison.getByRole('button', {name: 'Compare expression'});
    await input.fill('GSM893565');
    await compare.click();
    await comparison.getByRole('status').filter({hasText: 'No reads were detected in GSM893565.'}).waitFor();
    const table = comparison.getByRole('table');
    const values = await table.locator('tbody tr').evaluateAll(rows =>
        rows.map(row => Array.from(row.cells, cell => cell.textContent)));
    assert.deepEqual(values, [
        ['GSM893577', '8', '296,296.296296', 'HOLD'],
        ['GSM893565', '0', '0', 'HOLD'],
    ]);
    await input.fill('GSM1243287');
    await compare.click();
    await comparison.getByRole('status').filter({hasText: 'same study, species and mature reference'}).waitFor();
    assert.equal(await table.count(), 0);
    console.log('PASS · miRNA archived sample comparison preserves measured zero, HOLD and cross-study exclusion.');
}

async function main() {
    const browser = await chromium.launch({headless: true, executablePath: process.env.CHROME_PATH || undefined});
    try {
        for (const [label, check, width] of [
            ['Spatial', verifySpatial, 1440],
            ['WGBS', verifyWgbs, 390],
            ['microRNA', verifyMirna, 390],
        ]) {
            if (assay && assay !== label.toLowerCase()) continue;
            const page = await browser.newPage({locale: 'en-US', viewport: {width, height: 900}});
            page.setDefaultTimeout(55000);
            const errors = [];
            page.on('pageerror', error => errors.push(String(error)));
            await page.route('**/*', route => {
                const request = route.request();
                return readOnly.has(request.method()) && new URL(request.url()).origin === origin.origin ?
                    route.continue() : route.abort();
            });
            try {
                await check(page);
                assert.deepEqual(errors, [], label + ' must complete without browser exceptions.');
            } finally {
                await page.close();
            }
        }
    } finally {
        await browser.close();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
