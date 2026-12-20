// Run against a local build with the inventory and review APIs enabled.
// BASE_URL=http://127.0.0.1:8000 node metadata/verify_ui.cjs
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const origin = new URL(process.env.BASE_URL).origin;
const asset = kind => path.join(__dirname, '../assets/epigenomics-metadata-' + kind + '.txt');
const downloadLink = 'a[download="epigenomics-metadata.tsv"]';
const show = value => (Array.isArray(value) ? value.join(' · ') : value) || 'Not reported';
const normalize = value => value.trim().toLowerCase();
const route = assay => origin + '/assays/' + (assay === 'atac' ? 'accessibility' : 'chromatin') + '/';

async function checkWidth(page) {
    await page.evaluate(() => document.fonts.ready);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(overflow <= 1, page.url() + ' overflows by ' + overflow + 'px');
}

async function verifyCatalog(page, assay, rows) {
    await page.goto(route(assay), {waitUntil: 'domcontentloaded'});
    const catalog = page.locator('.assay-demo-catalog');
    await catalog.locator('tbody a.cell-link').first().waitFor();
    await checkWidth(page);
    const [file] = await Promise.all([page.waitForEvent('download'), catalog.locator(downloadLink).click()]);
    assert.equal(file.suggestedFilename(), 'epigenomics-metadata.tsv');
    assert.ok((await fs.readFile(await file.path())).equals(await fs.readFile(asset('tsv'))));

    // The downloadable V8 index omits the supplementary ATAC collections.
    // Include those rows in browser counts and sorting without changing the index.
    if (assay === 'atac') {
        rows = Object.fromEntries(Object.entries(rows).map(([id,row]) => [id, {...row,collection:'V8'}]));
        const verified = {species:'mouse', assay:'Single-cell ATAC-seq', collection:'Verified supplement'};
        rows['mouse:GSE178758:GSM5397136'] = {...verified,study:'GSE178758',condition:'Inner wound · POD7',tissue:'Dorsal wound'};
        rows['mouse:GSE189210:GSM5696149'] = {...verified,study:'GSE189210',condition:'Postnatal day 0 · Wild type',tissue:'Trunk skin'};
        rows['mouse:GSE227783:GSM7108146'] = {...verified,study:'GSE227783',condition:'12-month control',tissue:'Skin'};
        rows['human:GSE230842:GSM7244926'] = {...verified,species:'human',study:'GSE230842',condition:'Psoriasis',tissue:'Skin'};
        rows['mouse:GSE278069:GSM8539201'] = {...verified,study:'GSE278069',condition:'Unwounded · Wildtype',tissue:'Skin'};
        for (const [gsm,day] of [['GSM8539202',12],['GSM8539203',21],['GSM8539204',28]]) {
            rows['mouse:GSE278069:' + gsm] = {...verified,study:'GSE278069',condition:'Day ' + day + ' · Wildtype',tissue:'Skin'};
        }
        if (await page.locator('[data-downstream-module="ATAC"]').count()) {
            const archive = {...verified, collection:'Archive supplement', tissue:'Skin'};
            rows['extra:GSM7108145'] = {...archive,study:'GSE227783',condition:'P28 control'};
            rows['extra:GSM7761852'] = {...archive,study:'GSE227783',condition:'24-month control'};
            for (const [gsm,sample] of [['GSM8515688','pm1'],['GSM8515689','pm2'],['GSM8515691','pm4'],
                                        ['GSM8515692','pm5'],['GSM8515693','pm6']]) {
                rows['extra:' + gsm] = {...archive,species:'human',study:'GSE277165',condition:'Primary melanoma · ' + sample};
            }
        }
    }

    // Capture the full, paged catalog before testing the facet controls.
    const visible = await catalog.evaluate(host => {
        const records = [];
        const next = host.querySelector('#next');
        for (let n = 0; n < 1000; n++) {
            for (const tr of host.querySelectorAll('tbody tr')) {
                const id = new URL(tr.querySelector('a.cell-link').href).searchParams.get('dataset');
                const cells = Object.fromEntries([...tr.cells].map(td => [td.dataset.label, td.textContent]));
                records.push({id, ...cells});
            }
            if (next.disabled) break;
            next.click();
        }
        return records;
    });
    assert.deepEqual(visible.map(r => r.id).sort(), Object.keys(rows).sort());
    const facets = {};
    for (const record of visible) {
        const row = rows[record.id];
        assert.equal(record.Study, row.study);
        assert.equal(record.Assay, row.assay);
        assert.equal(record.Condition, show(row.condition), record.id);
        assert.equal(record.Tissue, show(row.tissue), record.id);
        if (assay === 'chromatin') {
            assert.equal(record.Target, row.mark === null ?
                'Unresolved mark · H3K4me3 title · H3K27me3 antibody' : row.target);
            assert.deepEqual(record['Source libraries'].split(' · ').sort(), [...row.members].sort());
        } else assert.equal(record.Collection, row.collection, record.id);
        const values = {species:row.species, study:row.study, platform:record.Assay, assembly:record.Assembly,
            umap:record.UMAP, collection:row.collection, target:row.mark === null ? 'Unresolved mark' : row.target,
            condition:row.condition, tissue:row.tissue};
        for (const [field, value] of Object.entries(values)) {
            const terms = Array.isArray(value) && value.length ? value : [show(value)];
            const counts = facets[field] ||= {};
            for (const term of new Set(terms.map(normalize))) counts[term] = (counts[term] || 0) + 1;
        }
    }
    await catalog.locator('#previous').click();
    assert.equal(+await catalog.locator('#page-number').inputValue(), Math.ceil(visible.length / 10) - 1);
    const compare = new Intl.Collator('en', {numeric:true, sensitivity:'base'}).compare;
    for (const field of ['condition', 'tissue']) {
        for (const order of [1, -1]) {
            await catalog.locator('th button').filter({hasText: new RegExp(field, 'i')}).click();
            const expected = Object.keys(rows).sort((a,b) => order * compare(rows[a][field] || '', rows[b][field] || '') || compare(a,b));
            const actual = await catalog.locator('tbody a.cell-link').evaluateAll(links =>
                links.map(a => new URL(a.href).searchParams.get('dataset')));
            assert.deepEqual(actual, expected.slice(0,10));
        }
    }
    await page.locator('#inventory-find-dataset').click();
    const observed = await catalog.evaluate(host => {
        const counts = {};
        for (const field of host.querySelectorAll('select')) {
            const entries = counts[field.name] = {};
            for (const option of [...field.options].slice(1)) {
                field.value = option.value;
                field.dispatchEvent(new Event('change', {bubbles:true}));
                entries[option.value.trim().toLowerCase()] = parseInt(host.querySelector('.catalog-status').textContent, 10);
            }
            field.value = '';
            field.dispatchEvent(new Event('change', {bubbles:true}));
        }
        return counts;
    });
    for (const field of assay === 'atac' ? ['species','study','assembly','collection','condition','tissue'] :
        ['species','study','platform','target','condition','tissue']) assert.ok(observed[field], field);
    for (const [field, counts] of Object.entries(observed)) assert.deepEqual(counts, facets[field], field);
    console.log(assay, visible.length, 'rows and download verified, options tested',
        Object.fromEntries(Object.entries(observed).map(([key,v]) => [key, Object.keys(v).length])));
}

async function verifyDetail(page, assay, rows, query) {
    const [id, row] = Object.entries(rows).find(([,r]) => r.study === query || r.members.includes(query));
    await page.goto(route(assay), {waitUntil:'domcontentloaded'});
    const catalog = page.locator('.assay-demo-catalog');
    await catalog.locator('tbody a.cell-link').first().waitFor();
    await page.locator('#inventory-find-dataset').click();
    const search = catalog.locator('#inventory-search');
    for (const key of ['condition','tissue']) {
        const value = Array.isArray(row[key]) ? row[key][0] : row[key];
        await catalog.locator('select[name=' + key + ']').selectOption(value || 'Not reported');
    }
    const keyword = row.stage || row.disease || row.site || row.genotype || row.treatment || row.assay;
    await search.fill(keyword.toLowerCase());
    assert.ok(await catalog.locator('tbody a.cell-link').count(), keyword);
    await search.fill(query.toLowerCase());
    const links = catalog.locator('tbody a.cell-link');
    assert.equal(await links.count(), 1);
    assert.equal(new URL(await links.first().getAttribute('href'),origin).searchParams.get('dataset'), id);
    await checkWidth(page);
    await links.first().click();
    const qc = page.locator('.mi-qc').first();
    await qc.locator('.mi-facts').first().waitFor();
    await page.locator(downloadLink).first().waitFor();
    const facts = await qc.locator('.mi-facts').first().evaluate(dl =>
        Object.fromEntries([...dl.children].map(pair => [pair.querySelector('dt').textContent, pair.querySelector('dd').textContent])));
    for (const [key, label] of Object.entries({condition:'Condition', tissue:'Tissue', disease:'Disease status',
        treatment:'Treatment', genotype:'Genotype', stage:'Developmental stage', site:'Anatomical site'})) {
        assert.equal(facts[label], show(row[key]), id + ' ' + key);
    }
    for (const gsm of row.members) assert.ok(await qc.locator('a[href$="acc=' + gsm + '"]').count(), gsm);
    if (assay === 'chromatin') {
        assert.equal(facts['Archived public-use review'], 'HOLD');
        assert.equal(facts['Histone mark'], row.mark === null ? 'Unresolved' : show(row.mark));
        if (row.mark === null) {
            assert.equal(facts['GEO title target'], row.target);
            assert.equal(facts['GEO antibody'], 'anti-H3K27me3 · MA5-11198');
        }
        const libs = qc.locator('.mi-qc-scroll tbody tr');
        assert.equal(await libs.count(), row.members.length);
        for (const tr of await libs.all()) {
            const cells = await tr.locator('td').allTextContents();
            const lib = row.libraries[cells[0]];
            assert.equal(cells[3], show(lib.tissue));
            assert.equal(cells[4], show(lib.condition));
        }
    } else assert.match(await qc.innerText(), /HOLD/);
    await checkWidth(page);
    console.log(assay, page.viewportSize().width, query, 'metadata, links, layout and HOLD verified');
}

async function verifyMismatchFallback(page, assay, data) {
    // An otherwise valid record with unrelated members must not supply a label.
    const query = assay === 'atac' ? 'GSM4156597' : 'GSM7074769';
    const copy = structuredClone(data);
    const changed = Object.values(copy[assay]).find(r => r.members.includes(query));
    changed.members = ['GSM0'];
    changed.condition = assay === 'atac' ? 'Mismatched' : ['Mismatched'];
    await page.route('**/assets/epigenomics-metadata-json.txt', route => route.fulfill({json:copy}));
    await page.goto(route(assay) + '?q=' + query, {waitUntil:'domcontentloaded'});
    const row = page.locator('.browse-table tbody tr');
    await row.locator('.cell-link').waitFor();
    assert.notEqual(await row.locator('[data-label="Condition"]').textContent(), 'Mismatched');
    assert.equal(await page.locator(downloadLink).count(), 0);
    assert.ok(await page.getByText(/Curated metadata is unavailable/).isVisible());
    console.log(assay, 'mismatched GSM rejected');
}

async function main() {
    const data = JSON.parse(await fs.readFile(asset('json'), 'utf8'));
    const browser = await chromium.launch({executablePath:process.env.CHROME_PATH ||
        (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined)});
    try {
        for (const assay of ['atac', 'chromatin']) {
            const page = await browser.newPage({viewport:{width:1440,height:960}});
            page.setDefaultTimeout(30000);
            await verifyCatalog(page, assay, data[assay]);
            const queries = assay === 'atac' ? ['GSM4156597', 'GSM9338166', 'GSM8057288'] :
                ['GSM7074762','GSM7074769','GSM5048191'];
            for (const [i, query] of queries.entries()) {
                if (i === 2) await page.setViewportSize({width:390,height:844});
                await verifyDetail(page, assay, data[assay], query);
            }
            await verifyMismatchFallback(page, assay, data);
            await page.close();
        }
    } finally {
        await browser.close();
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
