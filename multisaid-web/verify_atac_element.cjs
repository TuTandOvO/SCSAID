'use strict';

const assert = require('node:assert/strict');
const {parseArgs} = require('node:util');

const reviewPath = '/review/atac/';
const apiPath = '/api/review/atac/';
const sample = 'GSM6532931_AA4';
const comparison = 'GSM9338165';
const returnPath = `/assays/accessibility/?q=${sample}&study=GSE212448&dataset=${sample}`;
const shortLocus = {dataset: sample, compare: comparison, chrom: 'chr1', start: '804000', end: '809000', offset: '0'};
const longLocus = {...shortLocus, start: '800000', end: '1300000'};
const zeroElement = 'EH38E2776544';
const detectedElement = 'EH38E1310164';
const lastOnFirstPage = 'EH38E2776658';
const firstOnSecondPage = 'EH38E2776659';
const count = new Intl.NumberFormat('en-US');
const normalized = new Intl.NumberFormat('en-US', {maximumFractionDigits: 6});

function locationFor(origin, fields, element) {
    const url = new URL(reviewPath, origin);
    url.search = new URLSearchParams({...fields, return: returnPath});
    if (element !== undefined) url.searchParams.set('element', element);
    return url;
}

function checkUrl(page, fields, element) {
    const url = new URL(page.url());
    assert.equal(url.pathname, reviewPath);
    for (const [key, value] of Object.entries(fields)) assert.deepEqual(url.searchParams.getAll(key), [value]);
    assert.deepEqual(url.searchParams.getAll('element'), element === undefined ? [] : [element]);
    assert.deepEqual(url.searchParams.getAll('return'), [returnPath]);
}

function viewFor(page) {
    return Object.fromEntries([
        'review-form', 'library', 'compare', 'chrom', 'region-start', 'region-end', 'results-status', 'review-results',
        'region-title', 'locus-figure', 'locus-chart', 'element-rows', 'previous-page', 'next-page', 'page-label',
        'atac-element-inspector', 'atac-element-select', 'atac-element-status', 'atac-element-details',
        'atac-element-meta', 'atac-element-libraries',
    ].map(id => [id, page.locator(`#${id}`)]));
}

async function readApi(page, origin, endpoint, query = {}) {
    const response = await page.waitForResponse(candidate => {
        const url = new URL(candidate.url());
        return url.origin === origin.origin && url.pathname === apiPath + endpoint &&
            url.searchParams.size === Object.keys(query).length &&
            Object.entries(query).every(([key, value]) => url.searchParams.get(key) === value);
    });
    assert.equal(response.status(), 200, response.url());
    return response.json();
}

async function readInterval(page, origin, fields, action) {
    const {dataset: library, compare, chrom, start, end, offset} = fields;
    const [data] = await Promise.all([
        readApi(page, origin, 'interval', {library, compare, chrom, start, end, offset}), action(),
    ]);
    assert.equal(data.assembly, 'GRCh38');
    assert.equal(data.chrom, chrom);
    assert.equal(data.start0, Number(start));
    assert.equal(data.end0, Number(end));
    assert.equal(data.offset, Number(offset));
    assert.deepEqual(data.libraries.map(row => row.accession), [library, compare]);
    return data;
}

function range(chrom, start, end) {
    return `${chrom}:${count.format(start)}–${count.format(end)}`;
}

async function readFacts(list) {
    return list.locator('dt').evaluateAll(terms => Object.fromEntries(terms.map(term => [
        term.textContent.trim(), term.nextElementSibling.textContent.trim(),
    ])));
}

function rowButton(view, accession) {
    return view['element-rows'].locator(`button[data-atac-element="${accession}"]`);
}

async function checkPage(page, view, fields, data, element) {
    await view['review-results'].waitFor();
    await view['atac-element-inspector'].waitFor();
    const select = view['atac-element-select'];
    const rows = data.rows.map(row => row.element);
    assert.equal(await view.library.inputValue(), fields.dataset);
    assert.equal(await view.compare.inputValue(), fields.compare);
    assert.equal(await view.chrom.inputValue(), fields.chrom);
    assert.equal(await view['region-start'].inputValue(), fields.start);
    assert.equal(await view['region-end'].inputValue(), fields.end);
    assert.equal(await view['region-title'].textContent(), range(data.chrom, data.start0, data.end0));
    assert.deepEqual(await view['element-rows'].locator('[data-atac-element]').evaluateAll(buttons =>
        buttons.map(button => button.dataset.atacElement)), rows);
    assert.equal(await view['atac-element-details'].isVisible(), element !== undefined);
    assert.deepEqual(await view['element-rows'].locator('[aria-pressed="true"]').evaluateAll(buttons =>
        buttons.map(button => button.dataset.atacElement)), element === undefined ? [] : [element]);
    if (rows.length) {
        await select.waitFor();
        assert.equal(await select.inputValue(), element ?? '');
        assert.ok(await select.evaluate(control => control.labels.length > 0));
        assert.deepEqual(await select.locator('option').evaluateAll(options => options.map(option => option.value)), ['', ...rows]);
        assert.equal(await select.locator('option').first().textContent(), 'Choose a cCRE');
        assert.equal(await view['page-label'].textContent(), `Elements ${data.offset + 1}–${data.offset + rows.length}`);
    } else {
        assert.equal(await view['locus-figure'].isVisible(), false);
        assert.ok(await select.isDisabled());
        assert.equal(await view['atac-element-status'].textContent(), 'This interval contains zero shared cCREs.');
        assert.equal(await view['page-label'].textContent(), 'No elements');
        assert.match(await view['results-status'].textContent(), /no shared regulatory elements/i);
    }
    assert.equal(await view['previous-page'].isDisabled(), data.offset === 0);
    assert.equal(await view['next-page'].isDisabled(), data.next_offset === null);
    assert.equal(await page.locator('.back-link').getAttribute('href'), returnPath);
    checkUrl(page, fields, element);
}

async function checkDetails(view, catalog, data, element) {
    const row = data.rows.find(value => value.element === element);
    assert.ok(row, `${element} must belong to the displayed page`);
    assert.equal(await view['atac-element-status'].textContent(), `Inspecting ${element}.`);
    const title = range(data.chrom, row.start0, row.end0);
    assert.deepEqual(await readFacts(view['atac-element-meta']), {
        'cCRE accession': element,
        'Assembly': 'GRCh38',
        'Coordinates': title,
        'SCREEN class': row.classes,
    });
    assert.equal(await rowButton(view, element).getAttribute('aria-label'), `Inspect cCRE ${element}`);
    const cards = view['atac-element-libraries'].locator('.atac-element-library[data-library]');
    assert.deepEqual(await cards.evaluateAll(elements => elements.map(card => card.dataset.library)),
        data.libraries.map(library => library.accession));
    for (const [i, library] of data.libraries.entries()) {
        const denominator = catalog.libraries.find(candidate => candidate.accession === library.accession).ccre_insertions;
        assert.equal(library.ccre_insertions, denominator);
        const hits = row.insertions[i];
        const perMillion = hits * 1_000_000 / denominator;
        const reported = row.per_million_ccre_insertions[i];
        assert.ok(Math.abs(perMillion - reported) <= 0.00000051, 'Normalize against the indexed library denominator');
        const card = view['atac-element-libraries'].locator(`.atac-element-library[data-library="${library.accession}"]`);
        assert.deepEqual(await readFacts(card), {
            'Fragment endpoints': count.format(hits),
            'Endpoints per million': normalized.format(reported),
            'Assigned cCRE insertions': count.format(denominator),
        });
    }
    return row;
}

async function chartSelection(view, data, selected) {
    const sampled = await view['locus-chart'].evaluate((canvas, {rows, start, end, libraries}) => {
        const context = canvas.getContext('2d');
        const sx = canvas.width / canvas.clientWidth;
        const sy = canvas.height / (54 + 82 * libraries);
        const isBlue = ([r, g, b, a]) => a >= 22 && g - r >= 20 && b - g >= 22;
        return rows.map(row => {
            const left = Math.max(start, row.start0);
            const right = Math.min(end, row.end0);
            return Array.from({length: libraries}, (_, track) => {
                const bottom = 88 + 82 * track;
                return [0.25, 0.5, 0.75].map(fraction => {
                    const position = left + (right - left) * fraction;
                    const x = Math.round((13 + (canvas.clientWidth - 26) * (position - start) / (end - start)) * sx);
                    return [43, 37, 31, 25, 19, 13, 7].filter(offset =>
                        isBlue(context.getImageData(x, Math.round((bottom - offset) * sy), 1, 1).data)).length;
                });
            });
        });
    }, {rows: data.rows, start: data.start0, end: data.end0, libraries: data.libraries.length});
    for (const [index, row] of data.rows.entries()) {
        for (const [track, columns] of sampled[index].entries()) {
            if (row.element === selected) {
                assert.ok(columns.every(points => points >= 3),
                    `${row.element} track ${track + 1} must show the blue highlight (sample counts ${columns.join(', ')})`);
            } else {
                assert.deepEqual(columns, [0, 0, 0], `${row.element} track ${track + 1} has a spurious blue highlight`);
            }
        }
    }
    const accessible = await view['locus-chart'].getAttribute('aria-label');
    if (selected) assert.ok(accessible.includes(selected), 'Chart description must identify the selected cCRE');
}

async function clickChart(view, data, row, track) {
    const canvas = view['locus-chart'];
    const client = await canvas.evaluate(element => ({width: element.clientWidth, height: element.clientHeight}));
    const midpoint = (Math.max(row.start0, data.start0) + Math.min(row.end0, data.end0)) / 2;
    const x = 13 + (client.width - 26) * (midpoint - data.start0) / (data.end0 - data.start0);
    const y = (88 + 82 * track - 35) * client.height / (54 + 82 * data.libraries.length);
    await canvas.click({position: {x, y}});
}

async function checkShortLocus(page, view, catalog, data, desktop) {
    assert.deepEqual(data.rows.map(row => row.element), [zeroElement, detectedElement]);
    await checkPage(page, view, shortLocus, data, detectedElement);
    const detected = await checkDetails(view, catalog, data, detectedElement);
    assert.deepEqual(detected.insertions, [0, 2]);
    await chartSelection(view, data, detectedElement);

    const record = request => { if (new URL(request.url()).pathname === apiPath + 'interval') requests += 1; };
    let requests = 0;
    page.on('request', record);
    try {
        await view['atac-element-select'].selectOption('');
        await checkPage(page, view, shortLocus, data);
        await chartSelection(view, data);

        if (desktop) await rowButton(view, zeroElement).click();
        else await view['atac-element-select'].selectOption(zeroElement);
        await checkPage(page, view, shortLocus, data, zeroElement);
        const zero = await checkDetails(view, catalog, data, zeroElement);
        assert.deepEqual(zero.insertions, [0, 0]);
        await chartSelection(view, data, zeroElement);

        if (desktop) {
            await clickChart(view, data, detected, 1);
            await checkPage(page, view, shortLocus, data, detectedElement);
            await chartSelection(view, data, detectedElement);
            await clickChart(view, data, zero, 0);
            await checkPage(page, view, shortLocus, data, zeroElement);
            await chartSelection(view, data, zeroElement);
        }
        assert.equal(requests, 0, 'Selecting an already displayed cCRE must reuse its page data');
    } finally {
        page.off('request', record);
    }
}

async function checkPaging(page, origin, view, catalog) {
    const first = await readInterval(page, origin, longLocus, async () => {
        await view['region-start'].fill(longLocus.start);
        await view['region-end'].fill(longLocus.end);
        await view['review-form'].getByRole('button', {name: 'View locus', exact: true}).click();
    });
    await checkPage(page, view, longLocus, first);
    assert.equal(first.rows.at(-1).element, lastOnFirstPage);
    assert.equal(first.next_offset, 80);
    await rowButton(view, lastOnFirstPage).click();
    await checkPage(page, view, longLocus, first, lastOnFirstPage);
    const reversed = await checkDetails(view, catalog, first, lastOnFirstPage);
    assert.deepEqual(reversed.insertions, [14, 24]);
    assert.ok(reversed.per_million_ccre_insertions[0] > reversed.per_million_ccre_insertions[1],
        'The verified rank reversal distinguishes raw counts from normalized counts');

    const pageTwo = {...longLocus, offset: '80'};
    const next = await readInterval(page, origin, pageTwo, () => view['next-page'].click());
    await checkPage(page, view, pageTwo, next);
    assert.equal(next.rows[0].element, firstOnSecondPage);
    assert.equal(await rowButton(view, lastOnFirstPage).count(), 0);
    await view['atac-element-select'].selectOption(firstOnSecondPage);
    await checkPage(page, view, pageTwo, next, firstOnSecondPage);
    const restored = await readInterval(page, origin, pageTwo, () => page.reload());
    await checkPage(page, view, pageTwo, restored, firstOnSecondPage);
    await checkDetails(view, catalog, restored, firstOnSecondPage);

    const previous = await readInterval(page, origin, longLocus, () => view['previous-page'].click());
    await checkPage(page, view, longLocus, previous);
    assert.equal(previous.rows.at(-1).element, lastOnFirstPage);

    const wrongPage = locationFor(origin, pageTwo, lastOnFirstPage);
    const offPage = await readInterval(page, origin, pageTwo, () => page.goto(wrongPage.href));
    await checkPage(page, view, pageTwo, offPage);
    assert.equal(await rowButton(view, lastOnFirstPage).count(), 0);
}

async function checkOverlapEdges(page, origin, view, catalog) {
    for (const [start, end, expected] of [
        ['804780', '804781', []],
        ['804781', '804782', [zeroElement]],
        ['805061', '805062', []],
    ]) {
        const fields = {...shortLocus, start, end};
        const [element] = expected;
        const data = await readInterval(page, origin, fields, () => page.goto(locationFor(origin, fields, element).href));
        assert.deepEqual(data.rows.map(row => row.element), expected);
        await checkPage(page, view, fields, data, element);
        if (element) {
            // Clipping the chart to one base must not change the full cCRE's exact coordinates or library values.
            const row = await checkDetails(view, catalog, data, element);
            assert.equal(row.end0, 805061);
        }
    }
}

async function checkBadLinks(page, origin, view) {
    const requests = [];
    const record = request => {
        if (new URL(request.url()).pathname === apiPath + 'interval') requests.push(request.url());
    };
    page.on('request', record);
    try {
        const {end, ...partialLocus} = shortLocus;
        const duplicate = locationFor(origin, shortLocus, zeroElement);
        duplicate.searchParams.append('element', detectedElement);
        for (const url of [
            locationFor(origin, partialLocus),
            locationFor(origin, {...shortLocus, dataset: 'GSM0'}),
            locationFor(origin, {...shortLocus, compare: sample}),
            locationFor(origin, {...shortLocus, offset: '3'}),
            locationFor(origin, {...shortLocus, end: '1304001'}),
            locationFor(origin, shortLocus, 'bad-id'),
            duplicate,
        ]) {
            const [navigation] = await Promise.all([page.goto(url.href), readApi(page, origin, 'catalog')]);
            assert.equal(navigation.status(), 200);
            await view['results-status'].filter({hasText: /locus link is invalid|requested ATAC dataset is unavailable/i}).waitFor();
            assert.equal(await view['review-results'].isVisible(), false);
            assert.equal(new URL(page.url()).searchParams.get('return'), returnPath);
        }
        assert.deepEqual(requests, [], 'Malformed links must never request a guessed locus');
    } finally {
        page.off('request', record);
    }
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
        const view = viewFor(page);
        const [catalog, data] = await Promise.all([
            readApi(page, origin, 'catalog'),
            readInterval(page, origin, shortLocus, () => page.goto(locationFor(origin, shortLocus, detectedElement).href)),
        ]);
        assert.equal(catalog.registry, 'ENCODE SCREEN v3');
        assert.equal(catalog.assembly, 'GRCh38');
        assert.equal(catalog.species, 'human');
        assert.equal(catalog.coordinate_convention, 'zero_based_half_open');
        assert.equal(catalog.max_window, 500000);
        assert.equal(catalog.libraries.length, 22);
        assert.equal(data.page_size, 80);
        await checkShortLocus(page, view, catalog, data, width === 1440);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
            `ATAC cCRE inspector overflows at ${width}px`);
        if (width === 1440) {
            await checkPaging(page, origin, view, catalog);
            await checkOverlapEdges(page, origin, view, catalog);
            await checkBadLinks(page, origin, view);
        }
        assert.deepEqual(errors, []);
        console.log(`${width}px · ATAC cCRE inspection passed`);
    } finally {
        await context.unrouteAll({behavior: 'ignoreErrors'});
        await context.close();
    }
}

async function verify() {
    const {positionals, values} = parseArgs({
        allowPositionals: true, options: {'private-inventory': {type: 'boolean'}},
    });
    assert.equal(positionals.length, 1, 'Usage: verify_atac_element.cjs URL [--private-inventory]');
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
