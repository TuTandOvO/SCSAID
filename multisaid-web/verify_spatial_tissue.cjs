'use strict';

const assert = require('node:assert/strict');
const {parseArgs} = require('node:util');

const apiPrefix = '/api/review/spatial/';
const slideName = 'SSC1';
const primaryGene = 'ENSG00000186847';
const secondaryGene = 'ENSG00000186395';
const binLabels = ['50% to <60%', '60% to <70%', '70% to <80%', '80% to <90%', '90%–100%'];
const percent = new Intl.NumberFormat('en-US', {style: 'percent', maximumFractionDigits: 1});

function responseFor(page, endpoint, params) {
    return page.waitForResponse(response => {
        const url = new URL(response.url());
        return url.pathname === apiPrefix + endpoint &&
            Object.entries(params).every(([key, value]) => url.searchParams.get(key) === value);
    });
}

function reviewUrl(origin, layer) {
    const url = new URL('/review/spatial/', origin);
    url.searchParams.set('dataset', slideName);
    url.searchParams.set('layer', layer);
    return url.href;
}

function viewFor(page) {
    return Object.fromEntries([
        'tissue-panel', 'tissue-overview', 'tissue-scope', 'tissue-summary', 'tissue-bins', 'map', 'map-layer',
        'map-status', 'fit', 'histology', 'expression-legend', 'pair-legend', 'histology-legend', 'coverage-legend',
    ].map(name => [name, page.locator(`#spatial-${name}`)]));
}

async function readFacts(list) {
    await list.waitFor();
    return list.locator('dt').evaluateAll(terms => Object.fromEntries(terms.map(term => [
        term.textContent.trim(), term.nextElementSibling.textContent.trim(),
    ])));
}

function binIndex(coverage) {
    assert.ok(coverage >= 0.5 && coverage <= 1);
    return [0.6, 0.7, 0.8, 0.9, Infinity].findIndex(upper => coverage < upper);
}

async function checkSummary(view, spots, scope) {
    await view['tissue-scope'].filter({hasText: scope}).waitFor();
    const values = spots.map(spot => spot.stain_fraction).sort((a, b) => a - b);
    const middle = Math.floor(values.length / 2);
    const median = values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
    const summary = await readFacts(view['tissue-summary']);
    assert.equal(Number(summary['Spots assessed'].replaceAll(',', '')), spots.length);
    assert.equal(summary['Median stain coverage'], percent.format(median));
    assert.equal(summary['Stain coverage range'].replace(/\s/g, ''),
        `${percent.format(values[0])}–${percent.format(values.at(-1))}`);
    const expected = [0, 0, 0, 0, 0];
    for (const value of values) expected[binIndex(value)] += 1;
    const bins = await readFacts(view['tissue-bins']);
    assert.deepEqual(Object.keys(bins), binLabels);
    assert.deepEqual(Object.values(bins).map(value => Number(value.replaceAll(',', ''))), expected);
}

async function checkLegend(view, mode) {
    for (const legend of ['expression', 'pair', 'histology', 'coverage']) {
        await view[`${legend}-legend`].waitFor({state: legend === mode ? 'visible' : 'hidden'});
    }
}

async function changeLayer(page, view, mode, legend = mode === 'analysis' ? 'expression' : mode) {
    await view['map-layer'].selectOption(mode);
    await checkLegend(view, legend);
    const params = new URL(page.url()).searchParams;
    assert.equal(params.get('dataset'), slideName);
    assert.equal(params.get('layer'), mode === 'analysis' ? null : mode);
}

async function loadSlide(page, origin, mode, imageStatus = 200) {
    const [navigation, slide, histology] = await Promise.all([
        page.goto(reviewUrl(origin, mode), {waitUntil: 'domcontentloaded'}),
        responseFor(page, 'slide', {slide: slideName}),
        responseFor(page, 'histology', {slide: slideName}),
    ]);
    assert.equal(navigation.status(), 200);
    assert.equal(slide.status(), 200);
    assert.equal(histology.status(), imageStatus);
    const section = await slide.json();
    assert.equal(section.slide.sample, slideName);
    assert.equal(section.spots.length, section.slide.retained_spots);
    await page.getByText('KRT14 · SSC1', {exact: true}).waitFor();
    const view = viewFor(page);
    assert.equal(await view['tissue-panel'].evaluate(panel => panel.open), true);
    const overview = await readFacts(view['tissue-overview']);
    assert.equal(Number(overview['Deposited in-tissue spots'].replaceAll(',', '')), section.slide.author_tissue_spots);
    assert.equal(Number(overview['Retained spots'].replaceAll(',', '')), section.spots.length);
    assert.equal(overview['Retained fraction'], percent.format(section.spots.length / section.slide.author_tissue_spots));
    await checkSummary(view, section.spots, 'Whole slide');
    return {view, section, histology};
}

async function checkRawHistology(page, view, histology) {
    assert.equal(await view['map-layer'].inputValue(), 'histology');
    await checkLegend(view, 'histology');
    assert.ok(await view.histology.isChecked());
    assert.ok(await view.histology.isDisabled());
    assert.match(histology.headers()['content-type'], /^image\/png/);
    const png = await histology.body();
    assert.deepEqual(png.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    await page.waitForFunction(url => image?.src === url && image.complete && image.naturalWidth > 0,
        histology.url(), {timeout: 10000});
    await page.evaluate(() => image.decode());
    await view.fit.uncheck();

    // Use the browser's decoded image from the checked response. A separate ImageBitmap and
    // software-only context can resample differently from the viewer's native Image path.
    const comparison = await page.evaluate(() => {
        const registered = image;
        const displayed = document.getElementById('spatial-map');
        const {width, height} = displayed;
        const reference = document.createElement('canvas');
        reference.width = width;
        reference.height = height;
        const context = reference.getContext('2d');
        const scale = registered.naturalWidth >= registered.naturalHeight
            ? width / registered.naturalWidth : height / registered.naturalHeight;
        context.scale(scale, scale);
        context.drawImage(registered, 0, 0);

        const expected = context.getImageData(0, 0, width, height).data;
        const actual = displayed.getContext('2d').getImageData(0, 0, width, height).data;
        const difference = (x, y) => {
            const offset = 4 * (y * width + x);
            return Math.max(...[0, 1, 2, 3].map(channel => Math.abs(actual[offset + channel] - expected[offset + channel])));
        };

        let interiorMax = 0;
        // Sample the interior and explicitly check all registered spot centers to detect spot overlays.
        for (let y = 1; y < height - 1; y += 13) {
            for (let x = 1; x < width - 1; x += 13) interiorMax = Math.max(interiorMax, difference(x, y));
        }
        const spots = activeSlide.spots;
        const spotMax = Math.max(...spots.map(({x, y}) => difference(Math.round(x * scale), Math.round(y * scale))));
        return {interiorMax, spotMax, spotCount: spots.length};
    });
    assert.ok(comparison.spotCount > 0);
    // Allow at most two 8-bit levels of interpolation rounding, far below a wash or filled spot.
    assert.ok(comparison.interiorMax <= 2 && comparison.spotMax <= 2,
        `Unexpected histology modification (max interior delta ${comparison.interiorMax}, spot delta ${comparison.spotMax})`);
}

async function checkCoveragePixels(view, section) {
    const representatives = Array.from({length: 5}, (_, bin) =>
        section.spots.find(spot => binIndex(spot.stain_fraction) === bin));
    assert.ok(representatives.every(Boolean), 'SSC1 must exercise all five coverage bins');
    const classes = await view['coverage-legend'].locator('.tissue-swatch').evaluateAll(swatches =>
        swatches.map(swatch => getComputedStyle(swatch, '::before').backgroundColor.match(/\d+/g)?.map(Number)));
    assert.equal(classes.length, representatives.length);
    assert.equal(new Set(classes.map(channels => String(channels))).size, representatives.length);
    const colors = await view.map.evaluate((canvas, {spots, width, height}) => {
        const context = canvas.getContext('2d');
        const scale = width >= height ? canvas.width / width : canvas.height / height;
        return spots.map(({x, y}) => [...context.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data]
            .slice(0, 3));
    }, {spots: representatives, width: section.slide.image_width, height: section.slide.image_height});
    assert.deepEqual(colors, classes, 'Coverage classes must match the legend at real spot centers');
}

async function checkRegion(page, view, section) {
    const {spots} = section;
    const xs = spots.map(spot => spot.x);
    const ys = spots.map(spot => spot.y);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    const innerRight = minX + 0.8 * (Math.max(...xs) - minX);
    const innerBottom = minY + 0.8 * (Math.max(...ys) - minY);
    const anchor = spots.find(spot => spot.x > minX && spot.y > minY && spot.x < innerRight && spot.y < innerBottom);
    assert.ok(anchor, 'SSC1 must provide a retained spot on a test rectangle boundary');
    const bounds = [anchor.x, anchor.y, innerRight, innerBottom];
    const retained = spots.filter(spot =>
        spot.x >= bounds[0] && spot.y >= bounds[1] && spot.x <= bounds[2] && spot.y <= bounds[3]);
    assert.ok(retained.includes(anchor) && retained.length < spots.length);
    for (const [index, key] of ['x1', 'y1', 'x2', 'y2'].entries()) {
        await page.locator(`#spatial-region-${key}`).fill(String(bounds[index]));
    }
    await page.locator('#spatial-region-form').getByRole('button', {name: 'Apply coordinates', exact: true}).click();
    const region = await readFacts(page.locator('#spatial-region-results'));
    assert.equal(Number(region['Retained spots'].replaceAll(',', '')), retained.length);
    await checkSummary(view, retained, 'Selected region');
    await page.locator('#spatial-region-clear').click();
    await checkSummary(view, spots, 'Whole slide');
}

async function checkPair(page, view) {
    const panel = page.locator('#spatial-pair-panel');
    const overlay = page.locator('#spatial-pair-overlay');
    await panel.locator('summary').click();
    await page.locator('#spatial-pair-query').fill(secondaryGene);
    const [response] = await Promise.all([
        responseFor(page, 'expression', {slide: slideName, gene: secondaryGene}),
        panel.getByRole('button', {name: 'Compare genes', exact: true}).click(),
    ]);
    assert.equal(response.status(), 200);
    assert.equal((await response.json()).symbol, 'KRT10');
    await page.locator('#spatial-pair-results').waitFor();
    assert.ok(await overlay.isChecked());
    assert.equal(await view['map-layer'].inputValue(), 'coverage');
    await checkLegend(view, 'coverage');
    await panel.getByRole('link', {name: 'View on map', exact: true}).click();
    assert.equal(await view['map-layer'].inputValue(), 'analysis');
    await checkLegend(view, 'pair');
    await changeLayer(page, view, 'coverage');
    assert.ok(await overlay.isChecked());
    await changeLayer(page, view, 'analysis', 'pair');
    await overlay.uncheck();
    await checkLegend(view, 'expression');
}

async function checkMissingHistology(page, origin) {
    const route = new URL(`${apiPrefix}histology?slide=${slideName}`, origin).href;
    await page.route(route, request => request.fulfill({status: 404, json: {error: 'No test image'}}));
    try {
        const {view} = await loadSlide(page, origin, 'histology', 404);
        await view['map-status'].filter({hasText: /registered image is unavailable/i}).waitFor();
        assert.equal(await view['map-layer'].inputValue(), 'coverage');
        assert.ok(await view['map-layer'].locator('option[value="histology"]').isDisabled());
        assert.ok(await view.histology.isDisabled());
        await checkLegend(view, 'coverage');
        await changeLayer(page, view, 'analysis');
        assert.equal(await page.locator('#spatial-slide').inputValue(), slideName);
        const [expression] = await Promise.all([
            responseFor(page, 'expression', {slide: slideName, gene: primaryGene}),
            page.locator('#spatial-form').getByRole('button', {name: 'Find gene', exact: true}).click(),
        ]);
        assert.equal(expression.status(), 200);
        assert.equal((await expression.json()).symbol, 'KRT14');
        await checkLegend(view, 'expression');
    } finally {
        await page.unroute(route);
    }
}

async function checkMissingExpression(page, view, section) {
    await changeLayer(page, view, 'coverage');
    const absent = 'MULTISAID_UNMATCHED_TEST_FEATURE';
    await page.locator('#spatial-query').fill(absent);
    await page.locator('#spatial-form').getByRole('button', {name: 'Find gene', exact: true}).click();
    await page.getByText('No matching feature on this slide.', {exact: true}).waitFor();
    assert.equal(await page.locator('#spatial-gene').textContent(), section.slide.sample);
    assert.equal(await page.locator('#spatial-pair-panel').isVisible(), false);
    await checkLegend(view, 'coverage');
    await checkSummary(view, section.spots, 'Whole slide');

    const [slide] = await Promise.all([
        responseFor(page, 'slide', {slide: 'SSC10'}),
        page.locator('#spatial-slide').selectOption('SSC10'),
    ]);
    assert.equal(slide.status(), 200);
    await page.locator('#spatial-gene').filter({hasText: /^SSC10$/}).waitFor();
    const url = new URL(page.url());
    assert.equal(url.searchParams.get('dataset'), 'SSC10');
    assert.equal(url.searchParams.get('layer'), 'coverage');
    await checkSummary(view, (await slide.json()).spots, 'Whole slide');
}

async function checkViewport(browser, origin, privateInventory, width, height) {
    const desktop = width === 1440;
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
        const mode = desktop ? 'histology' : 'coverage';
        const {view, section, histology} = await loadSlide(page, origin, mode);
        assert.equal(await view['map-layer'].inputValue(), mode);
        await checkLegend(view, mode);
        if (desktop) {
            await checkRawHistology(page, view, histology);
            await changeLayer(page, view, 'analysis');
            await view.histology.uncheck();
            await view.fit.check();
            await changeLayer(page, view, 'histology');
            assert.ok(await view.histology.isChecked());
            assert.ok(await view.histology.isDisabled());
            assert.ok(await view.fit.isChecked());
            await changeLayer(page, view, 'coverage');
            assert.equal(await view.histology.isChecked(), false);
            assert.equal(await view.histology.isDisabled(), false);
            assert.ok(await view.fit.isChecked());
        } else {
            await view.histology.uncheck();
        }
        await view.fit.uncheck();
        await checkCoveragePixels(view, section);
        await checkRegion(page, view, section);
        if (desktop) {
            await checkPair(page, view);
            await checkMissingExpression(page, view, section);
            await checkMissingHistology(page, origin);
        }
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
            `Tissue Architecture overflows at ${width}px`);
        assert.deepEqual(errors, []);
        console.log(`${width}px · Spatial Tissue Architecture passed`);
    } finally {
        await context.unrouteAll({behavior: 'ignoreErrors'});
        await context.close();
    }
}

async function verify() {
    const {positionals, values} = parseArgs({
        allowPositionals: true, options: {'private-inventory': {type: 'boolean'}},
    });
    assert.equal(positionals.length, 1, 'Usage: verify_spatial_tissue.cjs URL [--private-inventory]');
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
