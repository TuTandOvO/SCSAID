// Render each detail against a loopback preview backed by a public API census.
// Keep this metadata test independent of large matrices or downstream computations.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const origin = new URL(process.env.BASE_URL).origin;
assert.equal(new URL(origin).hostname, '127.0.0.1');
const index = JSON.parse(fs.readFileSync(path.join(__dirname,'../assets/epigenomics-metadata-json.txt')));
const show = x => (Array.isArray(x) ? x.join(' · ') : x) || 'Not reported';

async function verify(page, assay, id, row) {
    const url = new URL('/assays/' + (assay === 'atac' ? 'accessibility' : 'chromatin') + '/', origin);
    url.searchParams.set('dataset', id);
    await page.goto(url.href, {waitUntil:'domcontentloaded'});
    const facts = page.locator('.mi-qc .mi-facts').first();
    const data = await facts.evaluate(dl => Object.fromEntries([...dl.children].map(pair =>
        [pair.querySelector('dt').textContent, pair.querySelector('dd').textContent])));
    for (const [label, key] of Object.entries({'Condition':'condition','Tissue':'tissue','Disease status':'disease',
        'Treatment':'treatment','Genotype':'genotype','Anatomical site':'site','Developmental stage':'stage'})) {
        assert.equal(data[label], show(row[key]), id + ' ' + label);
    }
    const qc = page.locator('.mi-qc').first();
    const acc = await qc.locator('a').evaluateAll(links => links.map(a => new URL(a.href).searchParams.get('acc')));
    for (const gsm of row.members) assert.ok(acc.includes(gsm), id + ' ' + gsm);
    if (assay === 'chromatin') {
        assert.equal(data['Histone mark'],row.mark === null ? 'Unresolved' : show(row.mark));
        if (row.mark === null) {
            assert.equal(row.study, 'GSE226425');
            assert.equal(data['GEO title target'], row.target);
            assert.equal(data['GEO antibody'], 'anti-H3K27me3 · MA5-11198');
        }
        assert.equal(data['Archived public-use review'],'HOLD');
        const cells = await qc.locator('.mi-qc-scroll tbody tr').evaluateAll(rows =>
            rows.map(tr => [...tr.cells].map(td => td.textContent)));
        assert.deepEqual(cells.map(r => r[0]).sort(), [...row.members].sort());
        for (const cell of cells) {
            const lib = row.libraries[cell[0]];
            assert.equal(cell[1],lib.identity);
            assert.equal(cell[3],show(lib.tissue));
            assert.equal(cell[4],show(lib.condition));
        }
    } else {
        assert.equal(data['Matrix key'],row.matrix);
        assert.match(await qc.innerText(), /HOLD/);
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), id);
}
async function main() {
    const browser = await chromium.launch({executablePath:process.env.CHROME_PATH});
    try {
        const page = await browser.newPage();
        page.setDefaultTimeout(15000);
        await page.route('**/*', route => {
            const u = new URL(route.request().url());
            if (u.origin !== origin || (u.pathname.startsWith('/api/') &&
                !/^\/api\/(inventory\/(atac|chromatin)\/(detail|datasets)|review\/chromatin\/catalog)$/.test(u.pathname))) {
                return route.abort();
            }
            return route.continue();
        });
        for (const [assay, rows] of Object.entries(index)) {
            let count = 0;
            for (const [id, row] of Object.entries(rows)) {
                await page.setViewportSize({width:[1440,390,320][count % 3],height:960});
                try { await verify(page, assay, id, row); }
                catch (err) { console.error(id, page.viewportSize()); throw err; }
                if (++count % 50 === 0) console.log(assay, count);
            }
            assert.equal(count, Object.keys(rows).length);
            console.log(assay, count, 'detail pages, metadata, sample links and HOLD matched.');
        }
    } finally { await browser.close(); }
}
main().catch(err => { console.error(err); process.exitCode = 1; });
