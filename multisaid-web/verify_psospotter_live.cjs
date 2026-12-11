#!/usr/bin/env node
// Submit exactly two reviewed synthetic jobs to the public psoSpotter UI.

const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {readFileSync, statSync} = require('node:fs');

const ORIGIN = 'https://skin-multisaid.com';
const GENES = {
    human: ['KRT14', 'COL1A1', 'ACTA2', 'PECAM1', 'CD3E', 'VIM'],
    mouse: ['Krt14', 'Col1a1', 'Acta2', 'Pecam1', 'Cd3e', 'Vim'],
};
const FIXTURE_SHA256 = {
    human: 'e3f83103dd34568eafc37397a53cb1b4f275924cbf1e6795f66a639b396fc46c',
    mouse: 'f8dd6ae6e5513080eb4deba2612de58fb42bb3e7f40953f85b2f60cfe3bac44a',
};
const PANEL_SIZE = 5;
const JOB_TIMEOUT = 180_000;
const HELP = 'Usage: verify_psospotter_live.cjs --run-live HUMAN_FIXTURE.h5ad MOUSE_FIXTURE.h5ad [--assert-editable]';

function fixture(species, path) {
    const stat = statSync(path);
    assert(stat.isFile() && stat.size > 0 && stat.size < 1_048_576, 'Use the reviewed small ' + species + ' fixture');
    const buffer = readFileSync(path);
    assert.equal(createHash('sha256').update(buffer).digest('hex'), FIXTURE_SHA256[species],
        'The ' + species + ' upload must match the reviewed synthetic fixture');
    return {name: 'fixture-' + species + '.h5ad', mimeType: 'application/x-hdf5', buffer};
}

function isJobResponse(response, path, method) {
    const url = new URL(response.url());
    return url.origin === ORIGIN && url.pathname === path && response.request().method() === method;
}

async function verifyLoading(page, requireEditable) {
    const ring = page.locator('.multisaid-loading__ring');
    await ring.waitFor({state: 'visible', timeout: 10_000});
    const bounds = await ring.boundingBox();
    assert(bounds, 'Expected a visible viewport spinner');
    const viewport = page.viewportSize();
    assert(Math.abs(bounds.x + bounds.width / 2 - viewport.width / 2) < 2, 'Spinner is not horizontally centered');
    assert(Math.abs(bounds.y + bounds.height / 2 - viewport.height / 2) < 2, 'Spinner is not vertically centered');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'runBtn', 'The Run button lost focus while loading');
    assert.equal(await ring.evaluate(element => getComputedStyle(element).pointerEvents), 'none');
    assert.equal(await page.locator('#jobLoader').isVisible(), false, 'The inline spinner duplicates the shared spinner');
    assert(await page.locator('#clearBtn').isEnabled(), 'Clear results became unavailable');
    if (requireEditable) {
        for (const id of ['crossDirection', 'panelK', 'geneList', 'trainH5ad', 'testH5ad']) {
            assert(await page.locator('#' + id).isEnabled(), id + ' became unavailable while loading');
        }
    }
}

function verifyResult(payload, train, test) {
    assert.equal(payload.status, 'succeeded');
    assert.equal(payload.mode, 'cross');
    assert.equal(payload.input.train_species, train);
    assert.equal(payload.input.test_species, test);
    const {panel, external} = payload.result;
    assert(Array.isArray(panel) && panel.length > 0 && panel.length <= PANEL_SIZE, 'Expected a mapped gene panel');
    const expected = new Map(GENES[train].map((gene, index) => [gene, GENES[test][index]]));
    const selected = new Set();
    for (const pair of panel) {
        assert(expected.has(pair.train_gene) && expected.get(pair.train_gene) === pair.test_gene,
            'The panel contains an incorrect fixture ortholog pair');
        assert(!selected.has(pair.train_gene), 'The panel contains a duplicate training gene');
        selected.add(pair.train_gene);
    }
    assert(Number.isFinite(external.auc) && external.auc >= 0 && external.auc <= 1, 'Expected a finite external AUC');
    assert.equal(external.proba.length, 240, 'Expected one external prediction per fixture cell');
    assert(external.proba.every(value => Number.isFinite(value) && value >= 0 && value <= 1),
        'Every external prediction must be a valid probability');
    return {panel, auc: external.auc};
}

async function verifyDirection(browser, fixtures, train, test, viewport, requireEditable) {
    const context = await browser.newContext({
        viewport,
        acceptDownloads: true,
        isMobile: viewport.width < 500,
        hasTouch: viewport.width < 500,
    });
    try {
        const page = await context.newPage();
        page.setDefaultTimeout(15_000);
        let submissions = 0;
        page.on('request', request => {
            const url = new URL(request.url());
            if (url.origin === ORIGIN && url.pathname === '/psospotter' && request.method() === 'POST') {
                submissions += 1;
            }
        });
        const response = await page.goto(ORIGIN + '/psospotter.jsp', {waitUntil: 'domcontentloaded', timeout: 75_000});
        assert.equal(response?.status(), 200, 'Could not open the public psoSpotter page');
        assert.equal(new URL(page.url()).origin, ORIGIN, 'Unexpected public page origin');
        await page.locator('#psospotterForm').getByText('Cross species', {exact: true}).click();
        assert(await page.locator('input[name="mode"][value="cross"]').isChecked());
        await page.locator('#crossDirection').selectOption(train + '_to_' + test);
        await page.locator('#panelK').selectOption(String(PANEL_SIZE));
        await page.locator('#geneList').fill(GENES.human.join(', '));
        await page.locator('#trainH5ad').setInputFiles(fixtures[train]);
        await page.locator('#testH5ad').setInputFiles(fixtures[test]);

        const submit = page.waitForResponse(
            reply => isJobResponse(reply, '/psospotter', 'POST'), {timeout: JOB_TIMEOUT},
        ).then(reply => {
            assert.equal(reply.status(), 200, 'The public psoSpotter server rejected the synthetic submission');
        });
        const result = page.waitForResponse(
            reply => isJobResponse(reply, '/psospotter/result', 'GET'), {timeout: JOB_TIMEOUT},
        );
        const interact = async () => {
            await page.locator('#runBtn').click();
            await verifyLoading(page, requireEditable);
        };
        const [, resultResponse] = await Promise.all([submit, result, interact()]);
        assert.equal(resultResponse.status(), 200, 'The public psoSpotter result request failed');
        const original = await resultResponse.body();
        const {panel, auc} = verifyResult(JSON.parse(original.toString('utf8')), train, test);
        await page.locator('.multisaid-loading__ring').waitFor({state: 'hidden'});
        await page.getByRole('heading', {name: 'Mapped panel', exact: true}).waitFor();
        assert.equal(await page.evaluate(() => document.activeElement.id), 'runBtn', 'Results moved focus from Run');
        const displayed = await page.locator('#resultPanels tbody tr').evaluateAll(rows =>
            rows.map(row => Array.from(row.cells, cell => cell.textContent.trim())),
        );
        assert.deepEqual(displayed, panel.map(pair => [pair.train_gene, pair.test_gene]));
        const value = await page.locator('#resultMetrics .psospotter-metric')
            .filter({has: page.getByText('External AUC', {exact: true})})
            .locator('.psospotter-metric__value').innerText();
        assert(value.trim() && Math.abs(Number(value) - auc) <= 0.0005 + Number.EPSILON,
            'The displayed external AUC does not match the exported result');

        const [download] = await Promise.all([
            page.waitForEvent('download'), page.locator('#downloadJsonBtn').click(),
        ]);
        assert.equal(download.suggestedFilename(), 'psospotter-result.json');
        const exported = readFileSync(await download.path());
        assert(exported.equals(original), 'Downloaded JSON differs from the exact result response');
        assert.equal(submissions, 1, 'Expected a single POST for this browser session');
        console.log(train + ' to ' + test + ' at ' + viewport.width + 'px: ' + panel.length
            + ' mapped pairs, external AUC ' + auc.toFixed(3) + ', JSON bytes and loading verified');
    } finally {
        await context.close();
    }
}

async function main() {
    const [mode, human, mouse, options, ...extra] = process.argv.slice(2);
    if (mode === '--help') {
        console.log(HELP);
        return;
    }
    assert(mode === '--run-live' && human && mouse
        && (options === undefined || options === '--assert-editable') && extra.length === 0, HELP);
    const fixtures = {human: fixture('human', human), mouse: fixture('mouse', mouse)};
    const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
    const browser = await chromium.launch({executablePath: process.env.CHROME_PATH || undefined, headless: true});
    try {
        await verifyDirection(browser, fixtures, 'human', 'mouse', {width: 1440, height: 900}, Boolean(options));
        await verifyDirection(browser, fixtures, 'mouse', 'human', {width: 390, height: 844}, Boolean(options));
    } finally {
        await browser.close();
    }
}

main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
