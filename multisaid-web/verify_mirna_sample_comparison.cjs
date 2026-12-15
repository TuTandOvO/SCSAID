'use strict';

const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');

async function verify() {
    const origin = new URL(process.argv[2] || 'http://127.0.0.1:8789');
    assert.ok(origin.hostname === '127.0.0.1' || origin.origin === 'https://skin-multisaid.com',
        'Use the loopback preview or the public MultiSAID origin.');
    const browser = await chromium.launch({executablePath: process.env.CHROME_PATH || undefined});
    try {
        const page = await browser.newPage({locale: 'en-US'});
        const errors = [];
        const evidenceFiles = [];
        page.on('pageerror', error => errors.push(error.message));
        page.on('request', request => {
            const path = new URL(request.url()).pathname;
            if (path.startsWith('/data/mirna-')) evidenceFiles.push(path);
        });
        await page.goto(new URL('/assays/mirna/?dataset=GSM1243287#expression', origin).href);
        const expression = page.locator('#expression');
        await expression.scrollIntoViewIfNeeded();
        const ranked = expression.locator('.mp-table-frame tbody tr');
        await ranked.first().waitFor({timeout: 90_000});
        const counts = await ranked.evaluateAll(rows => rows.map(row => Number(row.cells[3].textContent.replaceAll(',', ''))));
        assert.equal(counts.length, 1110);
        assert.equal(counts.reduce((sum, n) => sum + n, 0), 7704992);
        assert.deepEqual(counts, counts.slice().sort((a, b) => b - a));
        assert.equal(await expression.locator('.mp-bar').count(), 10);
        await expression.getByLabel('Find miRNA or accession').fill('MIMAT0000100');
        await expression.getByRole('button', {name: 'hsa-miR-29b-3p', exact: true}).click();
        assert.match(await expression.locator('.mp-facts').innerText(), /163,459\.352067/);
        await expression.getByRole('button', {name: 'Compare samples', exact: true}).click();
        const comparison = expression.locator('.mirna-comparison');
        const peer = comparison.getByLabel('Second sample from GSE51359');
        assert.equal(await comparison.getByLabel('Mature microRNA', {exact: true}).inputValue(), 'h_mirbase_01909');
        assert.ok(await peer.evaluate(input => input === document.activeElement));
        await peer.fill('GSM1243288');
        const compare = comparison.getByRole('button', {name: 'Compare expression'});
        await compare.click();
        const table = comparison.getByRole('table');
        await table.waitFor();
        const values = await table.locator('tbody tr').evaluateAll(rows =>
            rows.map(row => Array.from(row.cells, cell => cell.textContent)));
        assert.deepEqual(values, [
            ['GSM1243287', '1,259,453', '163,459.352067', 'HOLD'],
            ['GSM1243288', '101,521', '73,147.042697', 'HOLD'],
        ]);
        await peer.fill('GSM893565');
        await compare.click();
        await comparison.getByRole('status').filter({hasText: 'same study, species and mature reference'}).waitFor();
        assert.equal(await table.count(), 0);
        assert.equal(evidenceFiles.length, 0, 'GSE51359 has no eligible focused evidence bundle.');

        // A real detected cluster shared by the archive and the focused GSE36236 library.
        await page.goto(new URL('/assays/mirna/?dataset=GSM893577&mirna=h_mirbase_01919#expression', origin).href);
        await expression.scrollIntoViewIfNeeded();
        await expression.getByRole('heading', {level: 4, name: 'hsa-miR-21-5p', exact: true}).waitFor();
        const facts = expression.locator('.mp-facts');
        await facts.getByText('h_mirbase_01919', {exact: true}).waitFor();
        await facts.getByText('GSM893577', {exact: true}).waitFor();
        const withTargets = await expression.evaluate(el => el.hasAttribute('data-mirna-targets'));
        const withEnrichment = await expression.evaluate(el => el.hasAttribute('data-mirna-enrichment'));
        if (process.argv.includes('--require-evidence')) {
            assert.ok(withTargets && withEnrichment, 'Expected the curated target and enrichment panels.');
        }
        if (withTargets) {
            await expression.getByRole('link', {name:'Regulatory network', exact:true}).click();
            await page.locator('#network [data-mirna-target-gene]').first().waitFor();
            assert.match(await page.locator('#mirna-target-summary').innerText(), /24 target genes · 28 evidence records/);
            const genes = page.locator('#network [data-mirna-target-gene]');
            await page.locator('.mp-target-edges line').first().waitFor({state: 'attached'});
            assert.equal(await page.locator('.mp-target-edges line').count(), await genes.count());
            assert.ok(evidenceFiles.includes('/data/mirna-targets/target-evidence-v4.json'));
        } else {
            assert.equal(await page.locator('#network [data-mirna-target-gene]').count(), 0);
            assert.ok(!evidenceFiles.some(path => path.includes('mirna-targets')));
        }
        if (withEnrichment) {
            await expression.getByRole('link', {name:'Enrichment', exact:true}).click();
            await page.locator('#enrichment [data-mirna-enrich-pathway]').first().waitFor();
            const dots = page.locator('#enrichment .mp-dot');
            await dots.first().waitFor();
            const sourcePath = '/data/mirna-enrichment/target-enrichment-v98.json';
            assert.ok(evidenceFiles.includes(sourcePath));
            const profile = await page.evaluate(async path => {
                const index = await (await fetch(path)).json();
                return index.profiles['hsa-mir-21-5p'];
            }, sourcePath);
            assert.equal(profile.mappedTargets, 22);
            assert.equal(await dots.count(), await page.locator('#enrichment [data-mirna-enrich-pathway]').count());
            const plotted = await dots.evaluateAll(items => items.map(item => [item.dataset.pathway, Number(item.dataset.overlap), Number(item.dataset.q)]));
            for (const [id, count, q] of plotted) {
                const expected = profile.results.find(row => row.pathway === id);
                assert.ok(expected);
                assert.equal(count, expected.overlap.length);
                assert.equal(q, expected.q);
            }
            await dots.last().click();
            assert.ok((await page.locator('#mirna-enrich-pathway-link').getAttribute('href')).includes(plotted.at(-1)[0]));
        } else {
            assert.equal(await page.locator('#enrichment [data-mirna-enrich-pathway]').count(), 0);
            assert.ok(!evidenceFiles.some(path => path.includes('mirna-enrichment')));
        }
        await page.goto(new URL('/assays/mirna/?dataset=GSM893577&mirna=invalid-accession#expression', origin).href);
        await expression.scrollIntoViewIfNeeded();
        await expression.getByRole('status').filter({hasText: 'linked microRNA was not detected'}).waitFor();
        assert.equal(await expression.locator('.mp-bar[aria-pressed="true"]').count(), 0);
        await expression.locator('.mp-link-button').first().click();
        assert.equal(await expression.locator('.mp-bar[aria-pressed="true"]').count(), 1);
        assert.deepEqual(errors, []);
        console.log('Archive totals, chart and selection, sample comparisons, HOLD labels and focused evidence scope passed.');
    } finally {
        await browser.close();
    }
}

verify().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
