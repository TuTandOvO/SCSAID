'use strict';

const assert = require('node:assert/strict');
const {isDeepStrictEqual, parseArgs} = require('node:util');

const PUBLIC = 'https://skin-multisaid.com';
const CASES = {
    human: {
        a: 'SAID214', b: 'SAID120', comparison: '5334fc8abeff56ad', cellType: 'Immune',
        library: 'MSigDB_Hallmark_2020.gmt', ranked: 36601,
        rankHash: 'dd7b8d20b3b6109c26e509dadb873f8c546256bcbc9b90f33e96e391af790e44',
        gmtHash: '12c40cd91f9252bb8286c5b097d0798f37d986dc8cfcbf1b67667815ec5eb9a5',
    },
    mouse: {
        a: 'SAID090', b: 'SAID092', comparison: '554d204dfc1c7572', cellType: 'Keratinocyte',
        library: 'mh.all.v2026.1.Mm.symbols.gmt', ranked: 32285,
        rankHash: 'dcff4f1f3619feaa73a59fd991950d316924b567d3a385ce51b6874810b60081',
        gmtHash: '3a21be724a87dc0375955e725ca9688b87a26e7b74b62fba0c62da0967b789f7',
    },
};
const DESKTOP = {width: 1440, height: 900};
const MOBILE = {width: 390, height: 844};
const USAGE = 'node multisaid-web/verify_details_gsea_live.cjs ORIGIN --run '
    + '[--desktop] [--mobile] [--pair=human|mouse|both] [--timeout=300]';
const LOADER = '.multisaid-loading:popover-open, .multisaid-loading:not([popover]):not([hidden])';
const RETRYABLE_READ = new Set([429, 502, 503, 504]);

function options() {
    const {positionals, values} = parseArgs({
        allowPositionals: true,
        options: {
            run: {type: 'boolean'}, desktop: {type: 'boolean'}, mobile: {type: 'boolean'},
            pair: {type: 'string', default: 'human'}, timeout: {type: 'string', default: '300'},
            help: {type: 'boolean'},
        },
    });
    if (values.help) {
        console.log(USAGE);
        console.log('Use --run to submit the selected archived comparison and its Details GSEA job.');
        return null;
    }
    assert.equal(positionals.length, 1, USAGE);
    const origin = new URL(positionals[0]);
    assert.equal(origin.href, origin.origin + '/', 'Supply an origin without a path, credentials, or query');
    assert.ok(origin.origin === PUBLIC || /^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(origin.origin),
        'Use the public MultiSAID or a numeric loopback HTTP origin');
    assert.ok(values.run, 'This browser verifier submits analysis jobs. Pass --run to proceed.');
    assert.ok(['human', 'mouse', 'both'].includes(values.pair), 'Select human, mouse, or both');
    assert.match(values.timeout, /^[1-9][0-9]*$/, 'Use a positive timeout in seconds');
    const timeout = Number(values.timeout) * 1000;
    assert.ok(Number.isSafeInteger(timeout) && timeout < 2 ** 31, 'The timeout is too large');
    const viewports = [];
    if (values.desktop || !values.mobile) viewports.push(DESKTOP);
    if (values.mobile) viewports.push(MOBILE);
    const pairs = values.pair === 'both' ? Object.keys(CASES) : [values.pair];
    return {origin: origin.origin, timeout, viewports, pairs};
}

function matches(request, origin, method, path) {
    const url = new URL(request.url());
    return url.origin === origin && url.pathname === path && request.method() === method;
}

async function readJson(response, expected, label) {
    assert.equal(response.status(), expected, `${label} returned HTTP ${response.status()}`);
    assert.match(response.headers()['content-type'] ?? '', /^application\/json(?:\s*;|$)/i, label);
    return response.json();
}

async function guardRequests(context, origin, pair) {
    const allowedPosts = new Map();
    const posts = [];
    const unexpectedPosts = [];
    let releaseGsea;
    const inspectGsea = new Promise(resolve => { releaseGsea = resolve; });
    const comparisonBody = {saidA: pair.a, saidB: pair.b};
    const gseaBody = {...comparisonBody, comparisonJobId: pair.comparison,
        cellType: pair.cellType, gmtFile: pair.library};
    await context.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== origin) return route.abort();
        if (['GET', 'HEAD'].includes(request.method())) return route.continue();
        if (url.pathname === '/deg-per-celltype' && request.method() === 'POST') return route.abort();

        const expected = allowedPosts.get(url.pathname);
        let body;
        try { body = request.postDataJSON(); } catch { /* The guard rejects malformed JSON. */ }
        if (request.method() !== 'POST' || url.search || !expected || !isDeepStrictEqual(body, expected)) {
            unexpectedPosts.push(`${request.method()} ${url.pathname}`);
            return route.abort();
        }
        allowedPosts.delete(url.pathname);
        if (url.pathname === '/details-gsea' && !await inspectGsea) return route.abort();
        posts.push(url.pathname);
        return route.continue();
    });
    return {
        posts, unexpectedPosts, releaseGsea,
        allowComparison: () => allowedPosts.set('/deg-compare', comparisonBody),
        allowGsea: () => allowedPosts.set('/details-gsea', gseaBody),
    };
}

async function compareOnDetails(page, origin, pair, guard) {
    const query = new URLSearchParams({jobId: pair.comparison});
    const archived = await page.request.get(`${origin}/deg-compare/status?${query}`, {maxRedirects: 0});
    const status = await readJson(archived, 200, 'Archived comparison status');
    assert.equal(status.state, 'done', 'The selected comparison must already be archived');
    assert.ok(status.cellTypes.includes(pair.cellType), 'The expected cell type is absent from the archive');

    const panel = page.locator('#detailsGsea');
    await panel.waitFor();
    assert.match(await panel.innerText(), /exploratory analysis of one archived sample per side/i);
    const link = page.locator('#detailsGseaLink');
    assert.equal(await link.isVisible(), false);
    const differential = page.locator('#DEGResults');
    await differential.scrollIntoViewIfNeeded();
    const reference = differential.locator('#degCompareSelect');
    await reference.focus();
    await reference.locator(`option[value="${pair.b}"]`).waitFor({state: 'attached'});
    await reference.selectOption(pair.b);
    guard.allowComparison();
    const librariesResponse = page.waitForResponse(item => item.status() === 200 &&
        matches(item.request(), origin, 'GET', '/gmt-catalog'));
    librariesResponse.catch(() => {});
    const [response] = await Promise.all([
        page.waitForResponse(item => matches(item.request(), origin, 'POST', '/deg-compare')),
        page.locator('#degRunCompareBtn').click(),
    ]);
    const comparison = await readJson(response, 200, 'Native comparison');
    assert.equal(comparison.jobId, pair.comparison);
    assert.equal(comparison.cached, true, 'The native comparison must reuse the completed archive');

    await link.waitFor();
    assert.equal(await link.getAttribute('href'), '#detailsGsea');
    await link.click();
    await page.waitForFunction(() => {
        const heading = document.getElementById('detailsGseaTitle');
        const top = heading.getBoundingClientRect().top;
        return top >= 0 && top < innerHeight / 2;
    });
    assert.equal(await panel.locator('[data-gsea-pair]').innerText(),
        `${pair.a} vs ${pair.b}. Positive NES favors ${pair.a}.`);
    await panel.locator(`#detailsGseaCellType option[value="${pair.cellType}"]`).waitFor({state: 'attached'});
    const libraries = await readJson(await librariesResponse, 200, 'Registered GSEA libraries');
    assert.ok(libraries.libraries.some(item => item.file === pair.library));
    await panel.locator(`#detailsGseaLibrary option[value="${pair.library}"]`).waitFor({state: 'attached'});
    await panel.locator('#detailsGseaCellType').selectOption(pair.cellType);
    await panel.locator('#detailsGseaLibrary').selectOption(pair.library);
    await page.locator(LOADER).waitFor({state: 'hidden'});
    return panel;
}

async function pendingUi(page, panel, run) {
    const loader = page.locator(LOADER);
    await loader.waitFor({state: 'visible'});
    assert.equal(await run.evaluate(element => document.activeElement === element), true,
        'The loading indicator must leave focus on Run GSEA');
    assert.equal(await run.getAttribute('aria-disabled'), 'true');
    assert.equal(await panel.locator('[data-gsea-stop]').getAttribute('aria-disabled'), 'false');
    assert.ok(await panel.locator('#detailsGseaCellType').isEnabled());
    assert.ok(await panel.locator('#detailsGseaLibrary').isEnabled());
    assert.ok(await page.locator('#enrichMethod').isEnabled());

    const {horizontal, vertical, fixed, transparent} = await loader.evaluate(element => {
        const rect = element.getBoundingClientRect();
        const x = innerWidth / 2;
        const y = innerHeight / 2;
        const style = getComputedStyle(element);
        return {
            horizontal: Math.abs(rect.left + rect.width / 2 - x),
            vertical: Math.abs(rect.top + rect.height / 2 - y),
            fixed: style.position === 'fixed',
            transparent: style.pointerEvents === 'none' && !element.contains(document.elementFromPoint(x, y)),
        };
    });
    assert.ok(fixed && horizontal <= 2 && vertical <= 2, 'The loader must be centered in the viewport');
    assert.ok(transparent, 'The loader must leave underlying controls reachable');
}

async function runGsea(page, origin, panel, guard, timeout) {
    const run = panel.locator('[data-gsea-run]');
    const alert = panel.locator('[data-gsea-error]');
    assert.equal(await run.getAttribute('aria-disabled'), 'false');
    const statusResponses = [];
    const collectStatus = response => {
        if (matches(response.request(), origin, 'GET', '/details-gsea/status') &&
                !RETRYABLE_READ.has(response.status())) statusResponses.push(response);
    };
    page.on('response', collectStatus);
    try {
        const submission = page.waitForResponse(item => matches(item.request(), origin, 'POST', '/details-gsea'), {timeout});
        const result = page.waitForResponse(item => matches(item.request(), origin, 'GET', '/details-gsea/result') &&
            !RETRYABLE_READ.has(item.status()), {timeout});
        const failedSubmission = page.waitForEvent('requestfailed', {
            predicate: request => matches(request, origin, 'POST', '/details-gsea'), timeout,
        }).then(request => {
            const failure = request.failure();
            throw new Error(`Comparison GSEA submission failed in the browser: ${failure?.errorText ?? 'no HTTP response'}`);
        });
        const uiFailure = alert.waitFor({state: 'visible', timeout}).then(async () => {
            throw new Error(await alert.innerText());
        });
        // A failure before the held POST is sent closes the browser context.
        for (const pending of [submission, result, failedSubmission, uiFailure]) pending.catch(() => {});
        guard.allowGsea();
        await run.focus();
        await Promise.all([
            page.waitForRequest(item => matches(item, origin, 'POST', '/details-gsea')),
            run.press('Enter'),
        ]);
        await pendingUi(page, panel, run);
        guard.releaseGsea(true);

        const submitted = await Promise.race([submission, failedSubmission, uiFailure]);
        const accepted = await readJson(submitted, 202, 'Details GSEA submission');
        assert.match(accepted.jobId, /^[a-f0-9]{32}$/);
        assert.ok(['queued', 'running', 'done'].includes(accepted.state), 'Unexpected submission state');
        const response = await Promise.race([result, uiFailure]);
        assert.deepEqual([...new URL(response.url()).searchParams], [['jobId', accepted.jobId]]);
        const statuses = await Promise.all(statusResponses.map(async item => {
            assert.deepEqual([...new URL(item.url()).searchParams], [['jobId', accepted.jobId]]);
            return readJson(item, 200, 'Details GSEA status');
        }));
        assert.ok(statuses.every(item => ['queued', 'running', 'done'].includes(item.state)));
        assert.equal(statuses.at(-1)?.state, 'done');
        const data = await readJson(response, 200, 'Details GSEA result');
        await panel.locator('[data-gsea-results]').waitFor();
        await page.locator(LOADER).waitFor({state: 'hidden'});
        assert.equal(await run.evaluate(element => document.activeElement === element), true);
        assert.equal(await run.getAttribute('aria-disabled'), 'false');
        assert.equal(await panel.locator('[data-gsea-stop]').getAttribute('aria-disabled'), 'true');
        assert.equal(await alert.isVisible(), false);
        return data;
    } finally {
        guard.releaseGsea(false);
        page.off('response', collectStatus);
    }
}

function verifyResult(data, pair, species) {
    assert.equal(data.status, 'completed');
    const source = data.provenance;
    assert.deepEqual([source.source_job_id, source.said_a, source.said_b, source.species, source.cell_type],
        [pair.comparison, pair.a, pair.b, species, pair.cellType]);
    assert.equal(source.scope, 'exploratory');
    assert.deepEqual(source.samples_per_side, {A: 1, B: 1});
    assert.equal(source.positive_nes_side, 'A');
    assert.equal(source.ranking.ranked_genes, pair.ranked);
    assert.equal(source.ranking.rank_sha256, pair.rankHash);
    assert.deepEqual(source.gmt, {file: pair.library, sha256: pair.gmtHash, terms: 50});
    assert.equal(source.tested_terms, 50);
    assert.equal(source.method.version, '1.1.13');
    assert.equal(data.rows.length, 50);
    assert.equal(new Set(data.rows.map(row => row.term)).size, 50);
    assert.ok(data.rows.every(row => typeof row.term === 'string' && row.term && Number.isFinite(row.es)
        && Number.isFinite(row.nes) && row.es * row.nes >= 0
        && Number.isFinite(row.pval) && row.pval >= 0 && row.pval <= 1
        && Number.isFinite(row.fdr) && row.fdr >= 0 && row.fdr <= 1
        && Number.isInteger(row.size) && row.size >= 15 && row.size <= 500 && Array.isArray(row.leading)));
    if (species === 'mouse') {
        assert.ok(data.rows.every(row => row.nes < 0), 'Expected 50 negative NES in the archived mouse case');
    } else {
        assert.ok(data.rows.some(row => row.nes > 0) && data.rows.some(row => row.nes < 0),
            'Expected both NES directions in the archived human case');
    }
}

async function verifyRendered(panel, pair, rows) {
    assert.equal(await panel.locator('[data-gsea-provenance]').innerText(),
        `${pair.a} vs ${pair.b} · ${pair.cellType} · ${pair.library}`);
    const results = panel.locator('tbody tr');
    assert.equal(await results.count(), 25);
    await panel.locator('[data-gsea-more]').click();
    assert.equal(await panel.locator('[data-gsea-status]').innerText(), 'Showing 50 of 50 pathways.');
    const displayed = await results.evaluateAll(items => items.map(row => [row.cells[0].textContent, row.cells[2].textContent]));
    assert.deepEqual(displayed, rows.map(row => [row.term, row.nes.toFixed(3)]));
}

async function verifyLegacySample(page, origin, pair) {
    const sampleMethod = page.locator('#enrichMethod');
    assert.match(await page.locator('#enrichSource').textContent(), /cluster markers of this sample/i);
    const catalog = page.waitForResponse(response => matches(response.request(), origin, 'GET', '/enrichment') &&
        new URL(response.url()).searchParams.get('action') === 'ora-list');
    const result = page.waitForResponse(response => matches(response.request(), origin, 'GET', '/enrichment') &&
        new URL(response.url()).searchParams.get('method') === 'ora');
    catalog.catch(() => {});
    result.catch(() => {});
    await sampleMethod.selectOption('ora');
    for (const response of [await catalog, await result]) {
        const query = new URL(response.url()).searchParams;
        assert.equal(query.get('said'), pair.a, 'Legacy enrichment must keep the native sample scope');
        assert.equal(query.has('jobId'), false, 'Legacy enrichment must not use a comparison job ID');
        const data = await readJson(response, 200, 'Legacy sample enrichment');
        if (query.has('action')) assert.ok(Array.isArray(data.gene_sets) && data.gene_sets.length > 0);
        else assert.ok(Array.isArray(data), 'Legacy sample enrichment must keep its result array');
    }
}

async function verifyCase(browser, config, viewport, species) {
    const pair = CASES[species];
    const context = await browser.newContext({viewport, serviceWorkers: 'block', reducedMotion: 'reduce',
        isMobile: viewport === MOBILE, hasTouch: viewport === MOBILE});
    const errors = [];
    const responses = [];
    try {
        const guard = await guardRequests(context, config.origin, pair);
        const page = await context.newPage();
        page.setDefaultTimeout(35_000);
        page.setDefaultNavigationTimeout(config.timeout);
        page.on('pageerror', error => errors.push(error.message));
        page.on('response', response => {
            const path = new URL(response.url()).pathname;
            if (['/datasets', '/gmt-catalog', '/enrichment', '/details-gsea'].includes(path) && response.status() >= 400) {
                responses.push(`${path}: ${response.status()}`);
            }
        });

        const url = `${config.origin}/details.jsp?said=${pair.a}`;
        const document = await page.goto(url, {waitUntil: 'domcontentloaded'});
        assert.equal(document.status(), 200);
        assert.equal(page.url(), url);
        await page.locator('.dataset-hero').getByText(pair.a, {exact: true}).waitFor();
        const panel = await compareOnDetails(page, config.origin, pair, guard);
        const result = await runGsea(page, config.origin, panel, guard, config.timeout);
        verifyResult(result, pair, species);
        await verifyRendered(panel, pair, result.rows);
        await verifyLegacySample(page, config.origin, pair);

        await page.locator('#degCompareSelect').selectOption('');
        assert.equal(await page.locator('#detailsGseaLink').isVisible(), false);
        assert.equal(await panel.locator('#detailsGseaCellType').isEnabled(), false);
        assert.equal(await panel.locator('[data-gsea-results]').isVisible(), false);
        assert.deepEqual(guard.posts, ['/deg-compare', '/details-gsea']);
        assert.deepEqual(guard.unexpectedPosts, []);
        assert.deepEqual(errors, []);
        console.log(`PASS ${species} ${viewport.width}px · native Details, ${pair.ranked} ranked genes, 50 pathways, loading and legacy enrichment`);
    } catch (error) {
        if (responses.length) console.error(`Unsuccessful native requests: ${responses.join(', ')}`);
        if (errors.length) console.error(`Page errors: ${errors.join(', ')}`);
        throw error;
    } finally {
        await context.close();
    }
}

async function main() {
    const config = options();
    if (!config) return;
    const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
    const browser = await chromium.launch({headless: true, executablePath: process.env.CHROME_PATH || undefined});
    try {
        for (const species of config.pairs) {
            for (const viewport of config.viewports) await verifyCase(browser, config, viewport, species);
        }
    } finally {
        await browser.close();
    }
}

main().catch(error => {
    console.error(error.stack ?? error.message);
    process.exitCode = 1;
});
