'use strict';

const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');

async function verify() {
    const origin = new URL(process.argv[2] || 'http://127.0.0.1:8789');
    assert.equal(origin.hostname, '127.0.0.1', 'Use the loopback preview.');
    const browser = await chromium.launch({executablePath: process.env.CHROME_PATH || undefined});
    try {
        const page = await browser.newPage({locale: 'en-US'});
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(new URL('/assays/mirna/?q=GSM1243287', origin).href);
        await page.getByRole('button', {name: 'Details for GSM1243287', exact: true}).click();
        await page.getByRole('link', {name: 'Expression explorer', exact: true}).click();
        const lookup = page.locator('.inventory-tool').filter({has: page.getByLabel('Feature name or ID')});
        await lookup.getByLabel('Feature name or ID').fill('MIMAT0000100');
        await lookup.getByRole('button', {name: 'Search', exact: true}).click();
        await lookup.getByRole('button', {name: 'Compare h_mirbase_01909 with another sample'}).click();

        const comparison = page.locator('.mirna-comparison');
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
        // Pinned GSE51359 archive measurements for mature miR-29b-3p.
        assert.deepEqual(values, [
            ['GSM1243287', '1,259,453', '163,459.352067', 'HOLD'],
            ['GSM1243288', '101,521', '73,147.042697', 'HOLD'],
        ]);

        await peer.fill('GSM893565'); // GSE36236
        await compare.click();
        await comparison.getByRole('status').filter({hasText: 'same study, species and mature reference'}).waitFor();
        assert.equal(await table.count(), 0, 'An incompatible pair must clear the previous result.');
        assert.deepEqual(errors, []);
        console.log('Mature lookup, within-study sample comparison, archived HOLD and cross-study rejection passed.');
    } finally {
        await browser.close();
    }
}

verify().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
