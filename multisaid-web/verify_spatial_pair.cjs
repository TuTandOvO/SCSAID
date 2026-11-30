'use strict';

const assert = require('node:assert/strict');
const {parseArgs} = require('node:util');

const apiPrefix = '/api/review/spatial/';
const slideName = 'SSC10';
const geneA = {symbol: 'KRT14', id: 'ENSG00000186847'};
const geneB = {symbol: 'KRT10', id: 'ENSG00000186395'};
const outsidePanel = {symbol: 'MIR1302-2HG', id: 'ENSG00000243485'};

function responseFor(page, endpoint, params) {
    return page.waitForResponse(response => {
        const url = new URL(response.url());
        return url.pathname === apiPrefix + endpoint &&
            Object.entries(params).every(([name, value]) => url.searchParams.get(name) === value);
    });
}

async function jsonResponse(response) {
    assert.equal(response.status(), 200, response.url());
    return response.json();
}

function expectedCounts(section, a, b, region) {
    const detectedA = new Set(a.values.filter(([, count]) => count > 0).map(([index]) => index));
    const detectedB = new Set(b.values.filter(([, count]) => count > 0).map(([index]) => index));
    const members = section.spots.map((spot, index) => ({...spot, a: detectedA.has(index), b: detectedB.has(index)}))
        .filter(spot => !region || (spot.x >= region[0] && spot.y >= region[1] &&
            spot.x <= region[2] && spot.y <= region[3]));
    const counts = {
        'Spots assessed': members.length,
        'Both detected': members.filter(spot => spot.a && spot.b).length,
        'A only': members.filter(spot => spot.a && !spot.b).length,
        'B only': members.filter(spot => !spot.a && spot.b).length,
        'Neither detected': members.filter(spot => !spot.a && !spot.b).length,
        'Adjacent pairs assessed': 0,
        'Adjacent pairs with A/B detection': 0,
    };
    const maximumDistance = 2 * section.slide.spot_diameter;
    for (const [index, first] of members.entries()) {
        for (let next = index + 1; next < members.length; next += 1) {
            const second = members[next];
            if (Math.hypot(first.x - second.x, first.y - second.y) > maximumDistance) continue;
            counts['Adjacent pairs assessed'] += 1;
            if ((first.a && second.b) || (first.b && second.a)) counts['Adjacent pairs with A/B detection'] += 1;
        }
    }
    return counts;
}

async function readFacts(results) {
    await results.waitFor();
    return results.locator('dt').evaluateAll(items => Object.fromEntries(items.map(item => [
        item.textContent.trim(), item.nextElementSibling.textContent.trim(),
    ])));
}

async function assertCounts(results, expected) {
    const facts = await readFacts(results);
    for (const [label, count] of Object.entries(expected)) {
        const displayed = facts[label]?.replaceAll(',', '') || '';
        assert.match(displayed, /^\d+$/, label);
        assert.equal(Number(displayed), count, label);
    }
}

function centralRegion(spots) {
    const xs = spots.map(spot => spot.x);
    const ys = spots.map(spot => spot.y);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    const spanX = Math.max(...xs) - minX;
    const spanY = Math.max(...ys) - minY;
    return [minX + spanX * 0.2, minY + spanY * 0.2, minX + spanX * 0.8, minY + spanY * 0.8];
}

async function selectRegion(page, bounds) {
    for (const [index, name] of ['x1', 'y1', 'x2', 'y2'].entries()) {
        await page.locator(`#spatial-region-${name}`).fill(String(bounds[index]));
    }
    await page.locator('#spatial-region-form').getByRole('button', {name: 'Apply coordinates', exact: true}).click();
}

async function verifyPair(page, section, a) {
    const panel = page.locator('#spatial-pair-panel');
    const pair = Object.fromEntries(['form', 'query', 'scope', 'status', 'results', 'overlay', 'legend'].map(name =>
        [name, page.locator(`#spatial-pair-${name}`)]));
    const singleLegend = page.locator('#spatial-expression-legend');
    const map = page.locator('#spatial-map');
    const mapLink = panel.getByRole('link', {name: 'View on map', exact: true});
    const regionOption = pair.scope.locator('option[value="region"]');

    assert.equal(await panel.evaluate(element => element.open), false);
    await panel.getByText('Spatial Co-detection', {exact: true}).click();
    assert.equal(await panel.evaluate(element => element.open), true);
    assert.equal(await pair.query.inputValue(), geneB.symbol);
    assert.equal(await pair.scope.inputValue(), 'slide');
    assert.equal(await regionOption.evaluate(option => option.disabled), true);
    assert.equal(await pair.results.isVisible(), false);
    const compare = pair.form.getByRole('button', {name: 'Compare genes', exact: true});
    const [bResponse] = await Promise.all([
        responseFor(page, 'expression', {slide: slideName, gene: geneB.id}),
        compare.click(),
    ]);
    const b = await jsonResponse(bResponse);
    assert.equal(b.targeted, true);
    assert.equal(b.symbol, geneB.symbol);
    const full = expectedCounts(section, a, b);
    assert.equal(full['Spots assessed'], section.slide.retained_spots);
    assert.ok(['Both detected', 'A only', 'B only', 'Neither detected'].every(label => full[label] > 0));
    assert.ok(full['Adjacent pairs with A/B detection'] > 0 &&
        full['Adjacent pairs with A/B detection'] < full['Adjacent pairs assessed']);
    await assertCounts(pair.results, full);

    assert.ok(await pair.overlay.isChecked());
    assert.ok(await pair.legend.isVisible());
    for (const label of ['Both detected', `${geneA.symbol} only`, `${geneB.symbol} only`, 'Neither detected']) {
        await pair.legend.getByText(label, {exact: true}).waitFor();
    }
    assert.equal(await singleLegend.isVisible(), false);
    await mapLink.click();
    assert.equal(new URL(page.url()).hash, '#spatial-map');
    assert.equal(await map.evaluate(element => document.activeElement === element), true);
    const outsideRegionLegend = pair.legend.getByText(/outside (?:the |selected )?region/i);
    assert.equal(await outsideRegionLegend.isVisible(), false);

    // Turn the histology off so a late image decode cannot change the map comparison.
    await page.locator('#spatial-histology').uncheck();
    const pairedMap = await map.evaluate(canvas => canvas.toDataURL());
    await pair.overlay.uncheck();
    assert.ok(await singleLegend.isVisible());
    assert.equal(await mapLink.isVisible(), false);
    assert.equal(await pair.legend.isVisible(), false);
    assert.notEqual(await map.evaluate(canvas => canvas.toDataURL()), pairedMap);
    await assertCounts(pair.results, full);
    await pair.overlay.check();
    await pair.legend.waitFor();
    assert.equal(await singleLegend.isVisible(), false);

    const region = centralRegion(section.spots);
    const scoped = expectedCounts(section, a, b, region);
    assert.ok(scoped['Spots assessed'] > 0 && scoped['Spots assessed'] < full['Spots assessed']);
    assert.ok(scoped['Adjacent pairs assessed'] > 0 && scoped['Adjacent pairs assessed'] < full['Adjacent pairs assessed']);
    await selectRegion(page, region);
    const regionResults = page.locator('#spatial-region-results');
    const facts = await readFacts(regionResults);
    assert.equal(Number(facts['Retained spots'].replaceAll(',', '')), scoped['Spots assessed']);
    assert.equal(await regionOption.evaluate(option => option.disabled), false);
    await pair.scope.selectOption('region');
    await assertCounts(pair.results, scoped);
    await outsideRegionLegend.waitFor();
    await page.locator('#spatial-region-clear').click();
    assert.equal(await pair.scope.inputValue(), 'slide');
    assert.equal(await regionOption.evaluate(option => option.disabled), true);
    await assertCounts(pair.results, full);
    assert.equal(await outsideRegionLegend.isVisible(), false);

    await pair.query.fill(outsidePanel.id);
    const [offResponse] = await Promise.all([
        responseFor(page, 'search', {slide: slideName, q: outsidePanel.id}),
        compare.click(),
    ]);
    const off = await jsonResponse(offResponse);
    assert.ok(off.matches.some(match => match.id === outsidePanel.id && !match.targeted));
    await pair.status.filter({hasText: /co-detection is unavailable.*outside the deposited probe panel/i}).waitFor();
    assert.ok((await pair.status.innerText()).includes(outsidePanel.symbol));
    assert.equal(await pair.results.isVisible(), false);
    assert.ok(await pair.overlay.isDisabled());
    assert.equal(await pair.overlay.isChecked(), false);
    assert.ok(await singleLegend.isVisible());

    await pair.query.fill(geneA.id);
    await compare.click();
    await pair.status.filter({hasText: /choose a different gene or feature to compare with KRT14/i}).waitFor();
    assert.equal(await pair.results.isVisible(), false);
    assert.ok(await pair.overlay.isDisabled());

    await pair.query.fill(geneB.symbol);
    await compare.click();
    await assertCounts(pair.results, full);
    await selectRegion(page, region);
    await pair.scope.selectOption('region');
    await assertCounts(pair.results, scoped);
    await page.locator('#spatial-slide').selectOption('SSC1');
    await page.getByText(`${geneA.symbol} · SSC1`, {exact: true}).waitFor();
    assert.equal(await pair.results.isVisible(), false);
    assert.equal(await regionResults.isVisible(), false);
    assert.equal(await pair.scope.inputValue(), 'slide');
    assert.equal(await regionOption.evaluate(option => option.disabled), true);
    assert.equal(await pair.overlay.isChecked(), false);
    assert.ok(await pair.overlay.isDisabled());
    assert.ok(await singleLegend.isVisible());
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
        const [slideResponse, expressionResponse, navigation] = await Promise.all([
            responseFor(page, 'slide', {slide: slideName}),
            responseFor(page, 'expression', {slide: slideName, gene: geneA.id}),
            page.goto(new URL(`/review/spatial/?dataset=${slideName}`, origin).href, {waitUntil: 'domcontentloaded'}),
        ]);
        assert.equal(navigation.status(), 200);
        const [section, a] = await Promise.all([jsonResponse(slideResponse), jsonResponse(expressionResponse)]);
        assert.equal(section.slide.sample, slideName);
        assert.equal(a.symbol, geneA.symbol);
        assert.equal(a.targeted, true);
        await page.locator('#spatial-result').waitFor();
        await verifyPair(page, section, a);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
            `Spatial Co-detection overflows at ${width}px`);
        assert.deepEqual(errors, []);
        console.log(`${width}px · spatial co-detection, adjacency, region, legends, unavailable states and reset passed`);
    } finally {
        await context.unrouteAll({behavior: 'ignoreErrors'});
        await context.close();
    }
}

async function verify() {
    const {positionals, values} = parseArgs({
        allowPositionals: true, options: {'private-inventory': {type: 'boolean'}},
    });
    assert.equal(positionals.length, 1, 'Usage: verify_spatial_pair.cjs URL [--private-inventory]');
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
