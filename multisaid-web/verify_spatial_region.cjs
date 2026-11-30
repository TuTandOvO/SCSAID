'use strict';

const assert = require('node:assert/strict');
const {parseArgs} = require('node:util');

const apiPrefix = '/api/review/spatial/';
const slideName = 'SSC10';
const defaultGene = 'ENSG00000186847';
const secondGene = 'ENSG00000108821';
const offPanelGene = 'ENSG00000243485';
const fields = ['x1', 'y1', 'x2', 'y2'];
const exportColumns = [
    'study', 'slide', 'geo_sample', 'barcode', 'x_image_px', 'y_image_px',
    'total_spot_umi', 'panel_spot_umi', 'registered_stain_fraction', 'gene_id',
    'gene_umi', 'log1p_umi_per_10000_panel_umi',
];

function responseFor(page, endpoint, params) {
    return page.waitForResponse(response => {
        const url = new URL(response.url());
        return url.pathname === apiPrefix + endpoint &&
            Object.entries(params).every(([key, value]) => url.searchParams.get(key) === value);
    });
}

async function jsonResponse(response) {
    assert.equal(response.status(), 200, response.url());
    return response.json();
}

function regionView(page) {
    return {
        form: page.locator('#spatial-region-form'),
        inputs: fields.map(field => page.locator(`#spatial-region-${field}`)),
        toggle: page.locator('#spatial-region-toggle'),
        clear: page.locator('#spatial-region-clear'),
        download: page.locator('#spatial-region-download'),
        status: page.locator('#spatial-region-status'),
        results: page.locator('#spatial-region-results'),
        map: page.locator('#spatial-map'),
    };
}

function mixedRectangle(spots, expression) {
    const detected = new Set(expression.values.map(([index]) => index));
    const positive = spots.find((spot, index) => detected.has(index));
    assert.ok(positive, 'The test feature must be detected in at least one spot');
    const distance = spot => Math.hypot(positive.x - spot.x, positive.y - spot.y);
    const [zero] = spots.filter((spot, index) => !detected.has(index)).sort((a, b) => distance(a) - distance(b));
    assert.ok(zero, 'The test feature must have an undetected spot');
    const x1 = Math.min(positive.x, zero.x);
    const y1 = Math.min(positive.y, zero.y);
    return [x1, y1, Math.max(positive.x, zero.x, x1 + 0.01), Math.max(positive.y, zero.y, y1 + 0.01)];
}

function expectedRegion(spots, expression, [x1, y1, x2, y2]) {
    const rawCounts = new Map(expression.values.map(([index, count]) => [index, count]));
    const rows = spots.flatMap((spot, index) => {
        if (spot.x < x1 || spot.x > x2 || spot.y < y1 || spot.y > y2) return [];
        const count = rawCounts.get(index) || 0;
        return [{...spot, count, normalized: Math.log1p(10_000 * count / spot.panel_umi)}];
    });
    return {
        rows,
        detected: rows.filter(row => row.count > 0).length,
        umi: rows.reduce((sum, row) => sum + row.count, 0),
        mean: rows.reduce((sum, row) => sum + row.normalized, 0) / rows.length,
    };
}

async function submitRectangle(region, rectangle) {
    for (const [index, value] of rectangle.entries()) await region.inputs[index].fill(String(value));
    await region.form.locator('button[type="submit"]').click();
}

async function readCoordinates(region) {
    return Promise.all(region.inputs.map(input => input.inputValue()));
}

async function readMetrics(region) {
    await region.results.waitFor();
    return region.results.locator('dt').evaluateAll(items => Object.fromEntries(
        items.map(item => [item.textContent.trim(), item.nextElementSibling.textContent.trim()]),
    ));
}

function shownNumber(value) {
    return Number(value?.replace(/[,%]/g, ''));
}

async function checkMetrics(region, expected, targeted = true) {
    const metrics = await readMetrics(region);
    assert.equal(shownNumber(metrics['Retained spots']), expected.rows.length);
    if (!targeted) {
        for (const label of ['Detected spots', 'Detection fraction', 'Gene UMIs', 'Mean log-normalized expression']) {
            assert.match(metrics[label], /unavailable|outside (?:the )?panel/i);
        }
        return metrics;
    }
    assert.equal(shownNumber(metrics['Detected spots']), expected.detected);
    assert.equal(shownNumber(metrics['Gene UMIs']), expected.umi);
    if (!expected.rows.length) {
        assert.equal(metrics['Detection fraction'], 'Unavailable');
        assert.equal(metrics['Mean log-normalized expression'], 'Unavailable');
        return metrics;
    }
    assert.match(metrics['Detection fraction'], /%$/);
    assert.ok(Math.abs(shownNumber(metrics['Detection fraction']) -
        expected.detected * 100 / expected.rows.length) <= 0.051, 'Incorrect detection fraction');
    assert.ok(Math.abs(shownNumber(metrics['Mean log-normalized expression']) - expected.mean) <= 0.00051,
        'Mean expression must include zero-count retained spots');
    return metrics;
}

async function checkDownload(page, region, section, expression, expected) {
    const [download] = await Promise.all([page.waitForEvent('download'), region.download.click()]);
    assert.match(download.suggestedFilename(), /\.csv$/i);
    const stream = await download.createReadStream();
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    // The selected fields (accessions, barcodes and numeric measurements) have no embedded commas.
    const [header, ...rows] = Buffer.concat(chunks).toString('utf8').trimEnd().split(/\r?\n/).map(line =>
        line.split(',').map(value => value.replace(/^"|"$/g, '')));
    assert.deepEqual(header, exportColumns);
    assert.equal(rows.length, expected.rows.length);
    const byBarcode = new Map(rows.map(row => [row[3], row]));
    assert.equal(byBarcode.size, rows.length);
    for (const spot of expected.rows) {
        const row = byBarcode.get(spot.barcode);
        assert.ok(row, `Missing region spot ${spot.barcode} in CSV`);
        assert.equal(row.length, exportColumns.length);
        assert.deepEqual(row.slice(0, 3), [section.slide.study, slideName, section.slide.geo_sample]);
        assert.deepEqual(row.slice(4, 9).map(Number),
            [spot.x, spot.y, spot.total_umi, spot.panel_umi, spot.stain_fraction]);
        assert.equal(row[9], expression.id);
        if (expression.targeted) {
            assert.equal(Number(row[10]), spot.count);
            assert.ok(Math.abs(Number(row[11]) - spot.normalized) <= 0.000001);
        } else {
            assert.deepEqual(row.slice(10), ['', ''], 'Off-panel CSV measurements must stay blank');
        }
    }
}

async function selectGene(page, gene, expectedSymbol) {
    await page.locator('#spatial-query').fill(gene);
    const [response] = await Promise.all([
        responseFor(page, 'expression', {slide: slideName, gene}),
        page.locator('#spatial-form').getByRole('button', {name: 'Find gene', exact: true}).click(),
    ]);
    await page.getByText(`${expectedSymbol} · ${slideName}`, {exact: true}).waitFor();
    return jsonResponse(response);
}

async function checkDrag(page, region, section, expression, rectangle, touch = false) {
    const {image_width: width, image_height: height} = section.slide;
    await page.locator('#spatial-fit').uncheck();
    if (await region.toggle.getAttribute('aria-pressed') === 'false') await region.toggle.click();
    assert.equal(await region.toggle.getAttribute('aria-pressed'), 'true');
    await region.map.scrollIntoViewIfNeeded();
    const box = await region.map.boundingBox();
    assert.ok(box);
    const [x1, y1, x2, y2] = rectangle;
    const target = [Math.max(0, x1 - 15), Math.max(0, y1 - 15), Math.min(width, x2 + 15), Math.min(height, y2 + 15)];
    const first = {x: box.x + box.width * target[0] / width, y: box.y + box.height * target[1] / height};
    const last = {x: box.x + box.width * target[2] / width, y: box.y + box.height * target[3] / height};
    if (touch) {
        const cdp = await page.context().newCDPSession(page);
        try {
            await cdp.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [first]});
            await cdp.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [last]});
            await cdp.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
        } finally {
            await cdp.detach();
        }
    } else {
        await page.mouse.move(first.x, first.y);
        await page.mouse.down();
        await page.mouse.move(last.x, last.y, {steps: 6});
        await page.mouse.up();
    }

    const actual = (await readCoordinates(region)).map(Number);
    for (const [index, value] of actual.entries()) {
        const pixelScale = index % 2 === 0 ? width / box.width : height / box.height;
        assert.ok(Math.abs(value - target[index]) <= pixelScale * 2,
            `Drag coordinate ${fields[index]} differs from the map position`);
    }
    const expected = expectedRegion(section.spots, expression, actual);
    assert.ok(expected.rows.length > 0);
    await checkMetrics(region, expected);
    assert.equal(await page.locator('#spatial-spot').inputValue(), '', 'Drawing must not select a single spot');
}

async function checkDesktop(page, region, section, expression, rectangle, expected) {
    await checkDownload(page, region, section, expression, expected);
    const coordinates = await readCoordinates(region);
    await page.locator('#spatial-fit').uncheck();
    await page.locator('#spatial-histology').uncheck();
    assert.deepEqual(await readCoordinates(region), coordinates);
    await checkMetrics(region, expected);
    await page.locator('#spatial-fit').check();
    await page.locator('#spatial-histology').check();

    const second = await selectGene(page, secondGene, 'COL1A1');
    assert.equal(second.targeted, true);
    assert.deepEqual(await readCoordinates(region), coordinates);
    await checkMetrics(region, expectedRegion(section.spots, second, rectangle));

    const offPanel = await selectGene(page, offPanelGene, 'MIR1302-2HG');
    assert.equal(offPanel.targeted, false);
    await page.locator('#spatial-feature-note').waitFor();
    assert.deepEqual(await readCoordinates(region), coordinates);
    await checkMetrics(region, expected, false);
    await checkDownload(page, region, section, offPanel, expected);

    await selectGene(page, defaultGene, 'KRT14');
    const empty = [0, 0, 0.5, 0.5];
    const emptyExpected = expectedRegion(section.spots, expression, empty);
    assert.equal(emptyExpected.rows.length, 0);
    await submitRectangle(region, empty);
    await checkMetrics(region, emptyExpected);
    assert.ok(await region.download.isDisabled());

    await checkDrag(page, region, section, expression, rectangle);
    await region.clear.click();
    assert.equal(await region.results.isVisible(), false);
    assert.deepEqual(await readCoordinates(region), ['', '', '', '']);
    assert.ok(await region.download.isDisabled());
    await submitRectangle(region, rectangle);
    await checkMetrics(region, expected);
    await region.toggle.click();
    assert.equal(await region.toggle.getAttribute('aria-pressed'), 'true');

    const slide = page.locator('#spatial-slide');
    await slide.selectOption('SSC1');
    await page.getByText('KRT14 · SSC1', {exact: true}).waitFor();
    assert.equal(await region.results.isVisible(), false);
    assert.deepEqual(await readCoordinates(region), ['', '', '', '']);
    assert.ok(await region.download.isDisabled());
    assert.equal(await region.toggle.getAttribute('aria-pressed'), 'false');
}

async function checkViewport(browser, origin, privateInventory, width, height) {
    const mobile = width < 600;
    const context = await browser.newContext({
        viewport: {width, height}, locale: 'en-US', acceptDownloads: true, hasTouch: mobile,
    });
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
        const [slideResponse, expressionResponse, histology, navigation] = await Promise.all([
            responseFor(page, 'slide', {slide: slideName}),
            responseFor(page, 'expression', {slide: slideName, gene: defaultGene}),
            responseFor(page, 'histology', {slide: slideName}),
            page.goto(new URL(`/review/spatial/?dataset=${slideName}`, origin).href, {waitUntil: 'domcontentloaded'}),
        ]);
        assert.equal(navigation.status(), 200);
        assert.equal(histology.status(), 200);
        assert.equal(await histology.finished(), null);
        const [section, expression] = await Promise.all([jsonResponse(slideResponse), jsonResponse(expressionResponse)]);
        assert.equal(section.slide.sample, slideName);
        assert.equal(expression.targeted, true);

        const region = regionView(page);
        await region.form.waitFor();
        assert.match(await region.status.innerText(), /draw a rectangle or enter its coordinates/i);
        const rectangle = mixedRectangle(section.spots, expression);
        const expected = expectedRegion(section.spots, expression, rectangle);
        assert.ok(expected.detected > 0 && expected.detected < expected.rows.length,
            'Fixture region must include detected and undetected spots');
        await submitRectangle(region, rectangle);
        await checkMetrics(region, expected);
        if (mobile) await checkDrag(page, region, section, expression, rectangle, true);
        else await checkDesktop(page, region, section, expression, rectangle, expected);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
            `Spatial reviewer overflows at ${width}px`);
        assert.deepEqual(errors, []);
        console.log(`${width}px · spatial Region Explorer passed`);
    } finally {
        await context.unrouteAll({behavior: 'ignoreErrors'});
        await context.close();
    }
}

async function verify() {
    const {positionals, values} = parseArgs({
        allowPositionals: true, options: {'private-inventory': {type: 'boolean'}},
    });
    assert.equal(positionals.length, 1, 'Usage: verify_spatial_region.cjs URL [--private-inventory]');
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
