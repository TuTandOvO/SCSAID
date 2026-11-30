'use strict';

const assert = require('node:assert/strict');
const {parseArgs} = require('node:util');

const apiPrefix = '/api/review/spatial/';
const primarySlide = 'SSC1';
const initialComparison = 'SSC10';
const alternateSlide = 'SSC2';
const primaryGene = {symbol: 'KRT14', id: 'ENSG00000186847'};
const offPanelGene = {symbol: 'MIR1302-2HG', id: 'ENSG00000243485'};
const countFormat = new Intl.NumberFormat('en-US');
const valueFormat = new Intl.NumberFormat('en-US', {maximumFractionDigits: 3});
const percentFormat = new Intl.NumberFormat('en-US', {style: 'percent', maximumFractionDigits: 1});
const palette = ['#e9c552', '#ee9b48', '#dc663d', '#bb3e4b', '#7a225e', '#3d184f'];

function isApi(url, endpoint, params) {
    const {pathname, searchParams} = new URL(url);
    return pathname === apiPrefix + endpoint &&
        Object.entries(params).every(([key, value]) => searchParams.get(key) === value);
}

async function readApi(page, endpoint, params) {
    const response = await page.waitForResponse(value => isApi(value.url(), endpoint, params));
    assert.equal(response.status(), 200, response.url());
    return response.json();
}

function readSection(page, slide) {
    return readApi(page, 'slide', {slide});
}

async function readExpression(page, slide, gene) {
    const response = await readApi(page, 'expression', {slide, gene: gene.id});
    assert.equal(response.id, gene.id);
    assert.equal(response.symbol, gene.symbol);
    return response;
}

function viewFor(page) {
    return Object.fromEntries([
        'panel', 'form', 'slide', 'histology', 'status', 'results', 'scale', 'zero',
        'a', 'b', 'a-title', 'b-title', 'a-stats', 'b-stats', 'a-source', 'b-source',
    ].map(name => [name, page.locator(`#spatial-patterns-${name}`)]));
}

function urlFor(origin, compare) {
    const url = new URL('/review/spatial/', origin);
    url.searchParams.set('dataset', primarySlide);
    url.searchParams.set('layer', 'coverage');
    if (compare) url.searchParams.set('compare', compare);
    return url.href;
}

function checkUrl(page, compare) {
    const {pathname, searchParams} = new URL(page.url());
    assert.equal(pathname, '/review/spatial/');
    assert.equal(searchParams.get('dataset'), primarySlide);
    assert.equal(searchParams.get('layer'), 'coverage');
    assert.equal(searchParams.get('compare'), compare);
}

function expected(section, expression) {
    const {slide, spots} = section;
    assert.equal(expression.slide, slide.sample);
    assert.equal(expression.total_spots, spots.length);
    assert.ok(expression.targeted, `${expression.symbol} must be on the ${slide.sample} probe panel`);
    const detected = new Map(expression.values.map(([i, raw, normalized]) => {
        assert.ok(Number.isInteger(raw) && raw > 0 && raw <= spots[i].panel_umi);
        const value = Math.log1p(10_000 * raw / spots[i].panel_umi);
        assert.ok(Math.abs(normalized - value) <= 0.00000051, 'API normalization differs from the registered panel depth');
        return [i, {raw, value: normalized}];
    }));
    const umi = Array.from(detected.values()).reduce((sum, spot) => sum + spot.raw, 0);
    assert.equal(detected.size, expression.detected_spots);
    assert.equal(umi, expression.umi);
    const depths = spots.map(spot => spot.panel_umi).sort((a, b) => a - b);
    return {
        section, detected, umi, feature: expression.symbol, medianDepth: depths[Math.floor(depths.length / 2)],
        max: Math.max(0, ...Array.from(detected.values(), spot => spot.value)),
    };
}

async function readFacts(list) {
    await list.waitFor();
    return list.locator('dt').evaluateAll(items => Object.fromEntries(items.map(item => [
        item.textContent.trim(), item.nextElementSibling.textContent.trim(),
    ])));
}

async function checkSummary(view, side, result) {
    const {slide, spots} = result.section;
    await view[`${side}-title`].filter({hasText: new RegExp(`\\b${slide.sample}\\b`)}).waitFor();
    const actual = await readFacts(view[`${side}-stats`]);
    assert.equal(actual['Detected spots'], `${countFormat.format(result.detected.size)} of ${countFormat.format(spots.length)}`);
    assert.equal(actual['Detection fraction'], percentFormat.format(result.detected.size / spots.length));
    assert.equal(actual['Gene UMIs'], countFormat.format(result.umi));
    assert.match(await view[side].getAttribute('aria-label'), new RegExp(`^${result.feature} expression on ${slide.sample}\\.`));
    const source = new URL(await view[`${side}-source`].getAttribute('href'));
    assert.equal(source.origin, 'https://www.ncbi.nlm.nih.gov');
    assert.equal(source.pathname, '/geo/query/acc.cgi');
    assert.equal(source.searchParams.get('acc'), slide.geo_sample);
}

function colorFor(value, max) {
    return value > 0 ? palette[Math.min(palette.length - 1, Math.floor(palette.length * value / max))] : '#ffffff';
}

function rgb(hex) {
    return hex.slice(1).match(/.{2}/g).map(channel => parseInt(channel, 16));
}

async function checkMap(canvas, result, sharedMax) {
    const {slide, spots} = result.section;
    const samples = new Map();
    const contrast = [];
    const zeroSamples = [];
    for (const [index, spot] of spots.entries()) {
        const value = result.detected.get(index)?.value ?? 0;
        const color = colorFor(value, sharedMax);
        if (!samples.has(color)) samples.set(color, {x: spot.x, y: spot.y, color});
        const localColor = colorFor(value, result.max);
        if (localColor !== color) contrast.push({x: spot.x, y: spot.y, color});
        if (!result.detected.size && index % 31 === 0) zeroSamples.push({x: spot.x, y: spot.y, color});
    }
    const centers = [...samples.values(), ...contrast.slice(0, 12), ...zeroSamples];
    const {image_width: imageWidth, image_height: imageHeight, spot_diameter: diameter} = slide;
    const padding = Math.max(2 * diameter, 0.035 * imageWidth);
    const xs = spots.map(spot => spot.x);
    const ys = spots.map(spot => spot.y);
    const left = Math.max(0, Math.min(...xs) - padding);
    const top = Math.max(0, Math.min(...ys) - padding);
    const right = Math.min(imageWidth, Math.max(...xs) + padding);
    const bottom = Math.min(imageHeight, Math.max(...ys) + padding);
    const zoom = 1600 / Math.max(right - left, bottom - top);
    const pixels = await canvas.evaluate((element, geometry) => {
        const context = element.getContext('2d');
        return {
            width: element.width, height: element.height,
            centers: geometry.centers.map(({x, y}) => [...context.getImageData(
                Math.round((x - geometry.left) * geometry.zoom),
                Math.round((y - geometry.top) * geometry.zoom), 1, 1,
            ).data]),
        };
    }, {left, top, zoom, centers});
    assert.equal(pixels.width, Math.round((right - left) * zoom));
    assert.equal(pixels.height, Math.round((bottom - top) * zoom));
    assert.deepEqual(pixels.centers, centers.map(({color}) => [...rgb(color), 255]),
        `${slide.sample} spot colors must use measured expression and the shared scale`);
    return {classes: samples.size, localScaleContrasts: contrast.length};
}

async function checkMeasured(view, first, second) {
    await view.results.waitFor();
    const sharedMax = Math.max(first.max, second.max);
    await view.scale.filter({hasText: `Shared scale: 0–${valueFormat.format(sharedMax)} log(1 + UMI per 10,000 panel UMIs)`}).waitFor();
    await view.zero.filter({hasText: 'Undetected retained spot (0)'}).waitFor();
    await Promise.all([checkSummary(view, 'a', first), checkSummary(view, 'b', second)]);
    const [mapA, mapB] = await Promise.all([checkMap(view.a, first, sharedMax), checkMap(view.b, second, sharedMax)]);
    return [mapA, mapB];
}

async function loadDirect(page, origin, compare) {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const hold = url => isApi(url.href, 'expression', {slide: compare, gene: primaryGene.id});
    const view = viewFor(page);
    // Delay the second live expression response so loading is observable without network timing assumptions.
    await page.route(hold, async route => {
        await gate;
        await route.fallback();
    });
    try {
        const pendingRequest = page.waitForRequest(request => hold(new URL(request.url())));
        const responses = Promise.all([
            readSection(page, primarySlide), readSection(page, compare),
            readExpression(page, primarySlide, primaryGene), readExpression(page, compare, primaryGene),
        ]);
        responses.catch(() => {});
        const [navigation] = await Promise.all([
            page.goto(urlFor(origin, compare), {waitUntil: 'domcontentloaded'}), pendingRequest,
        ]);
        assert.equal(navigation.status(), 200);
        assert.equal(await view.panel.evaluate(element => element.open), true);
        assert.equal(await view.slide.inputValue(), compare);
        await view.status.filter({hasText: /loading/i}).waitFor();
        assert.equal(await view.results.isVisible(), false);
        assert.ok(await view.histology.isDisabled());
        checkUrl(page, compare);
        release();
        const [firstSection, secondSection, firstGene, secondGene] = await responses;
        return {view, first: expected(firstSection, firstGene), second: expected(secondSection, secondGene)};
    } finally {
        release();
        await page.unroute(hold);
    }
}

async function checkBackdrop(page, view, first, second) {
    const sampleGrid = side => {
        const canvas = document.getElementById(`spatial-patterns-${side}`);
        const context = canvas.getContext('2d');
        const sample = [];
        for (let row = 1; row < 8; row += 1) {
            for (let column = 1; column < 8; column += 1) {
                sample.push(...context.getImageData(
                    Math.floor(canvas.width * column / 8), Math.floor(canvas.height * row / 8), 1, 1,
                ).data);
            }
        }
        return sample;
    };
    const maps = ['a', 'b'];
    const backdropOff = await Promise.all(maps.map(side => page.evaluate(sampleGrid, side)));
    await view.histology.check();
    await view.status.filter({hasNotText: 'Loading registered histology'}).waitFor();
    const status = await view.status.textContent();
    assert.doesNotMatch(status, /histology is unavailable/i);
    for (const [index, side] of maps.entries()) {
        const after = await page.evaluate(sampleGrid, side);
        const changed = after.filter((channel, i) => Math.abs(channel - backdropOff[index][i]) > 5).length;
        assert.ok(changed > 10, `Showing registered histology changed only ${changed} sampled channels on map ${side}`);
    }
    await checkMeasured(view, first, second);
    await view.histology.uncheck();
}

async function switchComparison(page, view, first) {
    await view.slide.selectOption(alternateSlide);
    assert.equal(await view.results.isVisible(), false);
    checkUrl(page, null);
    const [section, expression] = await Promise.all([
        readSection(page, alternateSlide),
        readExpression(page, alternateSlide, primaryGene),
        view.form.getByRole('button', {name: 'Compare slides', exact: true}).click(),
    ]);
    const second = expected(section, expression);
    await checkMeasured(view, first, second);
    checkUrl(page, alternateSlide);
    assert.equal(await view.histology.isChecked(), false);

    const [freshA, freshB, geneA, geneB, navigation] = await Promise.all([
        readSection(page, primarySlide), readSection(page, alternateSlide),
        readExpression(page, primarySlide, primaryGene), readExpression(page, alternateSlide, primaryGene),
        page.reload({waitUntil: 'domcontentloaded'}),
    ]);
    assert.equal(navigation.status(), 200);
    await view.results.waitFor();
    assert.equal(await view.panel.evaluate(element => element.open), true);
    assert.equal(await view.slide.inputValue(), alternateSlide);
    checkUrl(page, alternateSlide);
    await view.histology.uncheck();
    const firstAfterReload = expected(freshA, geneA);
    await checkMeasured(view, firstAfterReload, expected(freshB, geneB));
    return {firstAfterReload, freshB, geneB};
}

async function findGene(page, gene) {
    await page.locator('#spatial-query').fill(gene.id);
    await page.locator('#spatial-form').getByRole('button', {name: 'Find gene', exact: true}).click();
}

async function checkOffPanel(page, view) {
    const [response] = await Promise.all([readExpression(page, primarySlide, offPanelGene), findGene(page, offPanelGene)]);
    assert.equal(response.targeted, false);
    assert.equal(response.detected_spots, null);
    assert.equal(response.umi, null);
    await view.status.filter({hasText: /outside.*(?:probe )?panel/i}).waitFor();
    assert.equal(await view.results.isVisible(), false, 'Off-panel expression is unavailable rather than measured zero');
    checkUrl(page, alternateSlide);
}

async function checkZero(page, view, {firstAfterReload, freshB, geneB}) {
    // Exercise the complete zero-vector state while keeping the measured A vector and both real coordinate sets.
    const zero = {...geneB, detected_spots: 0, umi: 0, values: []};
    const matches = url => isApi(url.href, 'expression', {slide: alternateSlide, gene: primaryGene.id});
    await page.route(matches, route => route.fulfill({json: zero}));
    try {
        await Promise.all([
            readExpression(page, alternateSlide, primaryGene),
            view.form.getByRole('button', {name: 'Compare slides', exact: true}).click(),
        ]);
        const [, mapB] = await checkMeasured(view, firstAfterReload, expected(freshB, zero));
        assert.equal(mapB.classes, 1, 'A zero-vector map must use the undetected mark for each retained spot');
        checkUrl(page, alternateSlide);
    } finally {
        await page.unroute(matches);
    }
}

async function checkSameSlideLink(page, origin, view) {
    const [navigation] = await Promise.all([
        page.goto(urlFor(origin, primarySlide), {waitUntil: 'domcontentloaded'}),
        readExpression(page, primarySlide, primaryGene),
    ]);
    assert.equal(navigation.status(), 200);
    await view.status.filter({hasText: 'Choose a different slide for comparison.'}).waitFor();
    assert.equal(await view.panel.evaluate(element => element.open), true);
    assert.equal(await view.slide.inputValue(), '');
    assert.equal(await view.results.isVisible(), false);
    checkUrl(page, null);
}

async function checkViewport(browser, origin, privateInventory, width, height) {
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
        const {view, first, second} = await loadDirect(page, origin, initialComparison);
        await view.results.waitFor();
        await view.histology.uncheck();
        const [mapA, mapB] = await checkMeasured(view, first, second);
        assert.notEqual(first.medianDepth, second.medianDepth, 'SSC1 and SSC10 must exercise different panel depths');
        assert.ok(mapA.classes > 1 && mapB.classes > 1);
        assert.ok(mapA.localScaleContrasts + mapB.localScaleContrasts > 0,
            'Real spot centers must distinguish pooled from per-slide colors');
        const [aBox, bBox] = await Promise.all([view.a.boundingBox(), view.b.boundingBox()]);
        if (width === 320) {
            assert.ok(bBox.y >= aBox.y + aBox.height, 'Narrow comparisons must place B below A');
        } else {
            assert.ok(bBox.x >= aBox.x + aBox.width, 'Desktop comparisons must place B beside A');
            await checkBackdrop(page, view, first, second);
            const afterReload = await switchComparison(page, view, first);
            await checkZero(page, view, afterReload);
            await checkOffPanel(page, view);
            await checkSameSlideLink(page, origin, view);
        }
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
            `Spatial Molecular Patterns overflows at ${width}px`);
        assert.deepEqual(errors, []);
        console.log(`${width}px · Spatial Molecular Patterns passed`);
    } finally {
        await context.unrouteAll({behavior: 'ignoreErrors'});
        await context.close();
    }
}

async function verify() {
    const {positionals, values} = parseArgs({
        allowPositionals: true, options: {'private-inventory': {type: 'boolean'}},
    });
    assert.equal(positionals.length, 1, 'Usage: verify_spatial_patterns.cjs URL [--private-inventory]');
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
