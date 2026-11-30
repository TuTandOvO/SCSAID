'use strict';

const assert = require('node:assert/strict');
const {parseArgs} = require('node:util');

const browsePath = '/assays/spatial/';
const reviewPath = '/review/spatial/';
const inventoryPath = '/api/inventory/spatial/';
const reviewApi = '/api/review/spatial/';
const focusedCatalog = reviewApi + 'catalog';
const registeredStudy = 'GSE312129';
const registeredSample = 'SSC10';
const registeredId = 'human:GSE312129:SSC10';
const inlineStudy = 'E-MTAB-13084';
const inlineSample = 'WSSKNKCLsp10446613';
const inlineId = 'human:E-MTAB-13084:WSSKNKCLsp10446613';

function responseFor(page, path, matches = () => true) {
    return page.waitForResponse(response => {
        const url = new URL(response.url());
        return url.pathname === path && matches(url.searchParams);
    });
}

async function jsonResponse(response) {
    assert.equal(response.status(), 200, response.url());
    return response.json();
}

function browseView(page) {
    const browser = page.locator('[data-full-inventory="spatial"]');
    const table = browser.getByRole('region', {name: 'Processed datasets', exact: true});
    const rows = table.locator('tbody tr');
    return {
        browser,
        rows,
        row: sample => rows.filter({has: page.getByText(sample, {exact: true})}),
        filters: {
            q: browser.locator('#inventory-search'),
            species: browser.locator('#inventory-species'),
            study: browser.locator('#inventory-study'),
            platform: browser.locator('#inventory-platform'),
            viewer: browser.getByLabel('Tissue viewer', {exact: true}),
        },
        pager: browser.getByRole('navigation', {name: 'Dataset pages', exact: true}),
        detail: browser.locator('.dataset-detail'),
    };
}

async function startBrowse(page, origin) {
    const [inventory, navigation] = await Promise.all([
        responseFor(page, inventoryPath + 'datasets', params => !params.get('study') && !Number(params.get('offset'))),
        page.goto(new URL(browsePath, origin).href, {waitUntil: 'domcontentloaded'}),
    ]);
    assert.equal(navigation.status(), 200);
    const initial = await jsonResponse(inventory);
    assert.equal(initial.total, 406);
    assert.equal(initial.matches, 406);
    assert.equal(initial.rows.length, 25);
    const view = browseView(page);
    await view.pager.getByText('1–25 of 406', {exact: true}).waitFor();
    assert.equal(await view.rows.count(), 25);
    const options = await view.filters.viewer.locator('option').evaluateAll(elements =>
        elements.map(option => [option.value, option.textContent.trim()]));
    assert.deepEqual(options, [['', 'All datasets'], ['registered', 'Viewer available']]);
    assert.equal(await view.filters.viewer.inputValue(), '');
    return view;
}

async function chooseViewerAvailable(page, view) {
    const [response] = await Promise.all([
        responseFor(page, inventoryPath + 'datasets',
            params => params.get('study') === registeredStudy && !Number(params.get('offset'))),
        view.filters.viewer.selectOption('registered'),
    ]);
    assert.equal(new URL(response.url()).searchParams.has('viewer'), false, 'The native API must keep its existing contract');
    const narrowed = await jsonResponse(response);
    assert.equal(narrowed.total, 406);
    assert.equal(narrowed.matches, 10);
    assert.equal(narrowed.rows.length, 10);
    assert.equal(Number(new URL(page.url()).searchParams.get('offset')), 0);
    assert.equal(new URL(page.url()).searchParams.get('viewer'), 'registered');
    return narrowed;
}

async function assertExactViewerRows(view, origin, focused, narrowed) {
    const samples = focused.slides.map(slide => slide.sample);
    assert.equal(new Set(samples).size, 10);
    assert.deepEqual([...narrowed.rows.map(row => row.sample)].sort(), [...samples].sort());
    await view.rows.last().waitFor();
    assert.equal(await view.rows.count(), samples.length);
    assert.equal(await view.browser.locator('a[data-spatial-viewer]').count(), samples.length);
    for (const sample of samples) {
        const row = view.row(sample);
        const action = row.locator('a[data-spatial-viewer]');
        await action.and(row.getByRole('link', {name: new RegExp(`\\b${sample}\\b`)})).waitFor();
        const target = new URL(await action.getAttribute('href'), origin);
        assert.equal(target.origin, origin.origin);
        assert.equal(target.pathname, reviewPath);
        assert.equal(target.searchParams.get('dataset'), sample);
    }
}

async function verifyInlineOnly(page, view) {
    await view.filters.study.selectOption(inlineStudy);
    await view.browser.getByText(/no datasets match/i).waitFor();
    assert.equal(await view.rows.count(), 0);
    assert.equal(await view.browser.locator('a[data-spatial-viewer]').count(), 0);
    assert.equal(new URL(page.url()).searchParams.get('viewer'), 'registered');
    assert.equal(new URL(page.url()).searchParams.get('study'), inlineStudy);

    await view.filters.viewer.selectOption('');
    const row = view.row(inlineSample);
    await row.waitFor();
    assert.equal(await row.locator('a[data-spatial-viewer]').count(), 0);
    assert.ok(await row.getByText('Visium', {exact: true}).isVisible());
    const [detail] = await Promise.all([
        responseFor(page, inventoryPath + 'detail', params => params.get('dataset') === inlineId),
        row.getByRole('button', {name: `Details for ${inlineSample}`, exact: true}).click(),
    ]);
    assert.equal((await jsonResponse(detail)).id, inlineId);
    const tool = view.detail.getByText('Feature summary', {exact: true});
    await tool.waitFor();
    assert.equal(await view.detail.locator('a[data-focused-analysis]').count(), 0);
    const [query] = await Promise.all([
        responseFor(page, inventoryPath + 'query',
            params => params.get('dataset') === inlineId && params.get('tool') === 'features'),
        tool.click(),
    ]);
    assert.ok((await jsonResponse(query)).rows.length, 'The inline-only dataset must retain native feature results');
}

async function assertFormValues(view, url) {
    for (const [name, control] of Object.entries(view.filters)) {
        assert.equal(await control.inputValue(), url.searchParams.get(name) || '', name);
    }
}

function sortedParams(url) {
    return [...url.searchParams].sort(([a], [b]) => a.localeCompare(b));
}

async function verifyDirectViewer(page, origin, mobile) {
    const deepLink = new URL(browsePath, origin);
    deepLink.search = new URLSearchParams({
        q: registeredSample, species: 'human', study: registeredStudy, platform: 'Visium', viewer: 'registered',
    });
    const navigation = await page.goto(deepLink.href, {waitUntil: 'domcontentloaded'});
    assert.equal(navigation.status(), 200);
    const view = browseView(page);
    const action = view.row(registeredSample).locator('a[data-spatial-viewer]');
    await action.waitFor();
    const before = new URL(page.url());
    assert.deepEqual(sortedParams(before), sortedParams(deepLink));
    await assertFormValues(view, before);
    assert.equal(await view.detail.isVisible(), false);
    const expectedReturn = new URL(before);
    expectedReturn.searchParams.set('dataset', registeredId);
    const href = new URL(await action.getAttribute('href'), origin);
    assert.equal(href.origin, origin.origin);
    assert.equal(href.pathname, reviewPath);
    assert.equal(href.searchParams.get('dataset'), registeredSample);
    const returnPath = href.searchParams.get('return');
    assert.ok(returnPath?.startsWith(browsePath + '?'));
    const backTarget = new URL(returnPath, origin);
    assert.equal(backTarget.origin, origin.origin);
    assert.equal(backTarget.pathname, browsePath);
    assert.deepEqual(sortedParams(backTarget), sortedParams(expectedReturn));

    async function openViewer() {
        const [expression] = await Promise.all([
            responseFor(page, reviewApi + 'expression', params => params.get('slide') === registeredSample),
            action.click(),
        ]);
        const record = await jsonResponse(expression);
        assert.equal(record.slide, registeredSample);
        await page.locator('#spatial-result').waitFor();
        assert.equal(await page.locator('#spatial-slide').inputValue(), registeredSample);
        assert.equal(page.url(), href.href);
    }

    const detailsRequests = [];
    const observe = request => {
        if (new URL(request.url()).pathname === inventoryPath + 'detail') detailsRequests.push(request.url());
    };
    page.on('request', observe);
    try {
        await openViewer();
        assert.deepEqual(detailsRequests, [], 'The row action must open the viewer without requesting Details');
    } finally {
        page.off('request', observe);
    }
    if (mobile) return;

    await page.goBack({waitUntil: 'domcontentloaded'});
    await action.waitFor();
    assert.equal(page.url(), before.href);
    await assertFormValues(view, before);
    assert.equal(await view.detail.isVisible(), false);
    await page.reload({waitUntil: 'domcontentloaded'});
    await action.waitFor();
    await assertFormValues(view, before);

    await openViewer();
    const back = page.locator('.back-link');
    assert.equal(new URL(await back.getAttribute('href'), origin).href, backTarget.href);
    const [detail] = await Promise.all([
        responseFor(page, inventoryPath + 'detail', params => params.get('dataset') === registeredId),
        back.click(),
    ]);
    assert.equal((await jsonResponse(detail)).id, registeredId);
    await view.detail.getByText(registeredId, {exact: true}).waitFor();
    assert.equal(page.url(), backTarget.href);
    await assertFormValues(view, before);
}

async function verifyAvailabilityRetry(page, origin) {
    let failures = 0;
    const endpoint = new URL(focusedCatalog, origin).href;
    await page.route(endpoint, route => {
        if (failures === 2) return route.fallback();
        failures += 1;
        return route.fulfill({status: 503, json: {error: 'Temporary verifier outage'}});
    });
    try {
        const initialFailure = responseFor(page, focusedCatalog);
        const view = await startBrowse(page, origin);
        assert.equal((await initialFailure).status(), 503);
        await view.browser.getByText(/Tissue viewer availability is temporarily unavailable\./).waitFor();
        assert.equal(await view.rows.count(), 25);
        assert.equal(await view.filters.viewer.inputValue(), '');
        assert.equal(await view.browser.locator('a[data-spatial-viewer]').count(), 0);

        const [retryFailure] = await Promise.all([
            responseFor(page, focusedCatalog), view.filters.viewer.selectOption('registered'),
        ]);
        assert.equal(retryFailure.status(), 503);
        const retry = view.browser.getByRole('button', {name: 'Retry catalog', exact: true});
        await retry.waitFor();
        assert.equal(await view.rows.count(), 0);
        assert.equal(new URL(page.url()).searchParams.get('viewer'), 'registered');

        const [focused, narrowed] = await Promise.all([
            responseFor(page, focusedCatalog),
            responseFor(page, inventoryPath + 'datasets', params => params.get('study') === registeredStudy),
            retry.click(),
        ]);
        await assertExactViewerRows(view, origin, await jsonResponse(focused), await jsonResponse(narrowed));
        assert.equal(failures, 2);
    } finally {
        await page.unroute(endpoint);
    }
}

async function checkViewport(browser, origin, privateInventory, width, height) {
    const mobile = width < 780;
    const context = await browser.newContext({viewport: {width, height}, locale: 'en-US'});
    try {
        if (privateInventory) {
            await context.route(`${origin.origin}/**`, async route => {
                const response = await route.fetch({
                    headers: {...route.request().headers(), host: 'skin-multisaid.com'}, maxRedirects: 0,
                });
                await route.fulfill({response});
            });
        }
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        page.setDefaultTimeout(30000);
        const focused = responseFor(page, focusedCatalog);
        const view = await startBrowse(page, origin);
        if (!mobile) {
            await view.pager.getByRole('button', {name: 'Next', exact: true}).click();
            await view.pager.getByText('26–50 of 406', {exact: true}).waitFor();
            assert.equal(new URL(page.url()).searchParams.get('offset'), '25');
        }
        const narrowed = await chooseViewerAvailable(page, view);
        await assertExactViewerRows(view, origin, await jsonResponse(await focused), narrowed);
        if (!mobile) await verifyInlineOnly(page, view);
        await verifyDirectViewer(page, origin, mobile);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
            `Spatial workflow overflows at ${width}px`);
        if (!mobile) await verifyAvailabilityRetry(page, origin);
        assert.deepEqual(errors, []);
        console.log(`${width}px · Spatial Atlas viewer availability and exact row handoff passed`);
    } finally {
        await context.unrouteAll({behavior: 'ignoreErrors'});
        await context.close();
    }
}

async function verify() {
    const {positionals, values} = parseArgs({
        allowPositionals: true, options: {'private-inventory': {type: 'boolean'}},
    });
    assert.equal(positionals.length, 1, 'Usage: verify_spatial_atlas.cjs URL [--private-inventory]');
    const origin = new URL(positionals[0]);
    assert.equal(origin.hostname, '127.0.0.1', 'Use the loopback preview');
    const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
    const browser = await chromium.launch({executablePath: process.env.CHROME_PATH || undefined, headless: true});
    try {
        for (const [width, height] of [[1440, 1120], [320, 760]]) {
            await checkViewport(browser, origin, values['private-inventory'], width, height);
        }
    } finally {
        await browser.close();
    }
}

verify().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
