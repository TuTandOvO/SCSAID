'use strict';

// Test the real downloads from a browser using the public miRNA APIs.
// Set MIRNA_STAGE to a static release root to intercept only this page and its changed assets.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const origin = 'https://skin-multisaid.com';
const stage = process.env.MIRNA_STAGE;
const out = process.env.MIRNA_QA;
const source = stage || path.resolve(__dirname, '../shared_web');
const pagePath = '/assays/mirna/';
const assets = ['mirna-studies.js','mirna-demo-panels.js','mirna-sample-comparison.js','mirna-samples.css']
    .map(s => '/assets/' + s);
const asset = file => path.join(source, file === pagePath ? file + 'index.html' : file);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const first = 'GSM1243287', cluster = 'h_mirbase_01909';
const layer = '772615f49d3e24e6';
const prefix = 'GSE51359-' + layer + '-';
const cpmUnit = 'CPM per selected library’s full mature matrix total';

async function download(page, button, filename) {
    const [file] = await Promise.all([page.waitForEvent('download'), button.click()]);
    assert.equal(file.suggestedFilename(), filename);
    const text = fs.readFileSync(await file.path(), 'utf8');
    await file.delete();
    // The site quotes all CSV fields. Preserve embedded commas and escaped quotes.
    const [keys, ...rows] = text.trimEnd().split(/\r?\n/).map(line => {
        if (filename.endsWith('.tsv')) return line.split('\t');
        const fields = [...line.matchAll(/"((?:[^"]|"")*)"/g)];
        assert.equal(fields.map(m => m[0]).join(','), line);
        return fields.map(m => m[1].replaceAll('""', '"'));
    });
    assert.equal(new Set(keys).size, keys.length);
    assert.ok(rows.length > 0);
    return rows.map(values => {
        assert.equal(values.length, keys.length);
        return Object.fromEntries(keys.map((key, i) => [key, values[i]]));
    });
}

function checkFields(row, fields) {
    for (const [key, value] of Object.entries(fields)) assert.equal(row[key], String(value), key);
}

async function layout(page, marker, width, label) {
    await page.evaluate(() => document.fonts.ready);
    await marker.evaluate(node => node.scrollIntoView({block:'center', behavior:'instant'}));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), label + ' overflow');
    if (out) await page.screenshot({path:path.join(out, label + '-' + width + '.png')});
}

async function study(page, width) {
    const studyURL = pagePath + '?' + new URLSearchParams({tab:'expression', study:'GSE51359',
        sample:first, mirna:cluster, search:cluster, color:'value'}) + '#study-expression';
    const matrix = page.waitForResponse(r => {
        const u = new URL(r.url());
        return u.pathname === '/api/review/mirna/analysis' && u.searchParams.get('view') === 'matrix' &&
            u.searchParams.get('layer') === layer && u.searchParams.get('scale') === 'source';
    });
    const [doc, result, ...loaded] = await Promise.all([
        page.goto(origin + studyURL, {waitUntil:'domcontentloaded'}), matrix,
        ...assets.map(s => page.waitForResponse(r => new URL(r.url()).pathname === s)),
    ]);
    assert.equal(doc.status(), 200);
    for (const response of loaded) {
        const url = new URL(response.url());
        assert.equal(url.origin, origin);
        assert.equal(url.searchParams.get('v'), '20261220-counts');
        assert.equal(sha(await response.body()), sha(fs.readFileSync(asset(url.pathname))), url.pathname);
    }
    const data = await result.json();
    const values = data.rows.find(row => row.id === cluster).values;
    const i = data.samples.findIndex(s => s.gsm === first);
    const total = data.rows.reduce((n, row) => n + row.values[i], 0);
    assert.deepEqual([data.samples.length, values[i], total], [23, 1259453, 7704992]);
    const rank = page.locator('#mr-rank tbody tr');
    await rank.first().waitFor();
    assert.equal(await rank.count(), 1);
    assert.deepEqual(await rank.locator('td').allTextContents(), ['hsa-miR-29b-3p','MIMAT0000100',cluster,'1259453']);
    assert.ok((await page.locator('.mr-profile svg text').allTextContents()).includes('1259453'));
    assert.ok((await page.locator('#heatmap rect title').allTextContents()).includes('hsa-miR-29b-3p · GSM1243287 · 1259453'));
    await layout(page, rank.locator('td').last(), width, 'study');
    const context = {study:'GSE51359', species:'human', layer:'core_mature', layer_id:layer, scale:'source',
        measurement_unit:'mature sequence cluster reads', source_release:'final_review_20261202',
        id:cluster, name:'hsa-miR-29b-3p', accession:'MIMAT0000100'};
    const ranked = await download(page, page.locator('#mr-rank [data-csv]'), prefix + 'source-' + first + '-rank.csv');
    assert.equal(ranked.length, 1);
    checkFields(ranked[0], {...context, sample:first, value:values[i]});
    const matrixCSV = await download(page, page.locator('#mr-matrix-export'), prefix + 'source-matrix.csv');
    assert.equal(matrixCSV.length, 1);
    checkFields(matrixCSV[0], context);
    await page.getByText('Profile values by library', {exact:true}).click();
    assert.equal(await page.locator('#mr-profile tbody tr').first().locator('td').last().textContent(), '1259453');
    const profile = await download(page, page.locator('#mr-profile [data-csv]'), prefix + 'source-profile.csv');
    assert.equal(profile.length, data.samples.length);
    for (const [index, sample] of data.samples.entries()) {
        assert.equal(matrixCSV[0][sample.gsm], String(values[index]));
        checkFields(profile.find(r => r.gsm === sample.gsm), {...context, value:values[index]});
    }
    await page.locator('#study-expression select[data-key=scale]').selectOption('normalized');
    await page.locator('.mr-profile .mr-note').filter({hasText:cpmUnit}).first().waitFor();
    const normalized = await download(page, page.locator('#mr-matrix-export'), prefix + 'normalized-matrix.csv');
    assert.equal(normalized.length, 1);
    checkFields(normalized[0], {...context, scale:'normalized', measurement_unit:cpmUnit});
    for (const [index, sample] of data.samples.entries()) {
        const denominator = data.rows.reduce((n,r) => n + r.values[index], 0);
        assert.ok(Math.abs(Number(normalized[0][sample.gsm]) - values[index] * 1e6 / denominator) < 1e-9);
    }
    console.log('PASS', width, 'exact counts in rank, profile, bar and heatmap. Study exports match all 23 public libraries.');
}

async function archive(page, width) {
    const a = 'GSM893577', b = 'GSM893565', feature = 'h_mirbase_01919';
    const url = pagePath + '?' + new URLSearchParams({dataset:a, tab:'expression', mirna:feature,
        search:feature, profileSearch:feature}) + '#expression';
    await page.goto(origin + url, {waitUntil:'domcontentloaded'});
    const section = page.locator('#expression');
    const sample = await download(page, section.locator('.mp-download'), a + '-expression.csv');
    assert.equal(sample.length, 1);
    checkFields(sample[0], {Sample:a, Cluster:feature, 'Mapped reads':8, CPM:296296.296296,
        Study:'GSE36236', Species:'human', Reference:'miRBase 23.1 mature clusters',
        'Mature-assigned reads':27, 'Public review':'HOLD', 'Source release':'mirna_processed_v1'});
    assert.equal(Number(sample[0]['log2(CPM + 1)']), Math.log2(1 + Number(sample[0].CPM)));
    assert.match(await section.innerText(), /27 mature-assigned reads/);
    await section.getByRole('button', {name:'Compare samples',exact:true}).click();
    const compare = section.locator('.mirna-comparison');
    await compare.getByLabel('Second sample from GSE36236').fill(b);
    await compare.getByLabel('Mature microRNA', {exact:true}).fill('MIMAT0000076');
    await compare.getByRole('button', {name:'Compare expression'}).click();
    const table = compare.getByRole('table');
    await table.waitFor();
    assert.match(await table.locator('caption').innerText(), /GSM893577 \(27 assigned reads\) · GSM893565 \(46 assigned reads\)/);
    assert.deepEqual(await table.locator('tbody tr').evaluateAll(rows => rows.map(r => Array.from(r.cells,c => c.innerText))),
        [[a,'8','296,296.296296','HOLD'], [b,'0','0','HOLD']]);
    await layout(page, table, width, 'lookup');
    assert.ok(await table.locator('tbody :is(th,td)').evaluateAll(cells => cells.every(cell => {
        const range = document.createRange();
        range.selectNodeContents(cell);
        return range.getClientRects().length === 1;
    })), 'A sample ID or numeric measurement wraps across lines');
    assert.equal(await compare.getByRole('region', {name:'Sample comparison results'}).getAttribute('tabindex'), '0');
    const pair = section.locator('.mp-pair');
    await pair.getByLabel('Second profile from GSE36236').fill(b);
    await pair.getByRole('button', {name:'Compare profiles'}).click();
    await pair.getByLabel('Find a cluster').fill(feature);
    const rows = await download(page, pair.getByRole('button', {name:'Download filtered TSV'}), a + '-' + b + '-detected-miRNA.tsv');
    assert.equal(rows.length, 1);
    checkFields(rows[0], {cluster:feature,sample_A:a,reads_A:8,assigned_reads_A:27,CPM_A:296296.296296,review_A:'HOLD',
        sample_B:b,reads_B:0,assigned_reads_B:46,CPM_B:0,review_B:'HOLD',source_release:'mirna_processed_v1'});
    // Same sample and cluster, distinct quantification method and denominator.
    const exact = await download(page, page.locator('#mr-matrix-export'), 'GSE36236-885e555c6e87f17d-source-matrix.csv');
    assert.equal(exact.length, 1);
    checkFields(exact[0], {id:feature, [a]:1, layer:'exact_canonical', study:'GSE36236',
        measurement_unit:'exact mature 18–30 nt', source_release:'final_review_20261202'});
    console.log('PASS', width, 'archive sample CSV, MIMAT lookup, measured zero, paired TSV and separate exact-canonical layer.');
}

(async () => {
    if (out) fs.mkdirSync(out,{recursive:true});
    const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME_PATH || undefined});
    try {
        for (const width of [1440,390,320]) {
            const page = await browser.newPage({viewport:{width,height:930}, locale:'en-US', isMobile:width<600,
                hasTouch:width<600, serviceWorkers:'block'});
            page.setDefaultTimeout(90000);
            const errors = [];
            page.on('pageerror', e => errors.push(e.message));
            if (stage) await page.route('**/*', route => {
                const u = new URL(route.request().url());
                if (u.origin !== origin || route.request().method() !== 'GET') return route.abort();
                return u.pathname === pagePath || assets.includes(u.pathname)
                    ? route.fulfill({path:asset(u.pathname)}) : route.continue();
            });
            try {
                await study(page, width);
                await archive(page, width);
                assert.deepEqual(errors, []);
            } finally { await page.close(); }
        }
    } finally { await browser.close(); }
})().catch(error => {console.error(error); process.exitCode = 1;});
