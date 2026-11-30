'use strict';

const assert = require('node:assert/strict');
const {parseArgs} = require('node:util');

const reviewPath = '/review/wgbs/';
const apiPath = '/api/review/wgbs/';
const returnPath = '/assays/methylation/?q=GSM7295284&study=GSE231658&dataset=GSM7295284';
const example = {dataset: 'GSM7295284', chrom: 'chr1', start: '3000123', end: '3010001', support: 'common'};
const secondLibrary = 'GSM7295278';
const firstBin = '3000000';
const secondBin = '3010000';
const integer = new Intl.NumberFormat('en-US');
const percent = new Intl.NumberFormat('en-US', {style: 'percent', maximumFractionDigits: 2});
const depthFormat = new Intl.NumberFormat('en-US', {maximumFractionDigits: 2});
const signed = new Intl.NumberFormat('en-US', {maximumFractionDigits: 2, signDisplay: 'exceptZero'});

function locusUrl(origin, args) {
    const url = new URL(reviewPath, origin);
    url.search = new URLSearchParams({...args, return: returnPath});
    return url;
}

function checkUrl(page, args, bin) {
    const url = new URL(page.url());
    assert.equal(url.pathname, reviewPath);
    for (const [key, value] of Object.entries(args)) assert.deepEqual(url.searchParams.getAll(key), [value]);
    assert.deepEqual(url.searchParams.getAll('bin'), bin === undefined ? [] : [bin]);
    assert.equal(url.searchParams.get('return'), returnPath);
}

function viewFor(page) {
    return Object.fromEntries([
        'catalog', 'form', 'sample', 'chrom', 'start', 'end', 'support', 'status', 'result', 'region', 'description', 'geo',
        'chart', 'rows', 'bin-scope', 'bin-locus', 'bin-profiles', 'bin-note',
    ].map(name => [name, page.locator(`#wgbs-${name}`)]));
}

async function readApi(page, origin, endpoint, query = {}) {
    const response = await page.waitForResponse(candidate => {
        const url = new URL(candidate.url());
        return url.origin === origin.origin && url.pathname === apiPath + endpoint &&
            url.searchParams.size === Object.keys(query).length &&
            Object.entries(query).every(([name, value]) => url.searchParams.get(name) === value);
    });
    assert.equal(response.status(), 200, response.url());
    return response.json();
}

async function readBins(page, origin, locus, action) {
    const {dataset: sample, chrom, start, end, support} = locus;
    const [data] = await Promise.all([readApi(page, origin, 'bins', {sample, chrom, start, end, support}), action()]);
    assert.equal(data.sample, sample);
    assert.equal(data.chrom, chrom);
    assert.equal(data.support, support);
    assert.equal(data.requested_start0, Number(start));
    assert.equal(data.requested_end0, Number(end));
    return data;
}

function metrics(rows, index) {
    const counts = {positions: 0, methylated: 0, unmethylated: 0};
    for (const row of rows) {
        for (const name of Object.keys(counts)) counts[name] += row.values[index][name];
    }
    const calls = counts.methylated + counts.unmethylated;
    return {...counts, calls, fraction: calls ? counts.methylated / calls : null,
        depth: counts.positions ? calls / counts.positions : null};
}

function locusText(chrom, start, end) {
    return `${chrom}:${integer.format(start)}–${integer.format(end)}`;
}

async function checkLocus(page, view, locus, data, bin) {
    const selected = bin === undefined ? undefined : data.rows.find(row => row.start0 === Number(bin));
    const range = locusText(data.chrom, selected?.start0 ?? data.start0, selected?.end0 ?? data.end0);
    await view['bin-locus'].filter({hasText: range}).waitFor();
    checkUrl(page, locus, bin);
    assert.equal(await view['bin-scope'].inputValue(), bin ?? '');
    assert.equal(await view['bin-scope'].evaluate(select => Array.from(select.labels).length), 1);
    const expectedOptions = ['', ...data.rows.map(row => String(row.start0))];
    assert.deepEqual(await view['bin-scope'].locator('option').evaluateAll(elements => elements.map(option => option.value)), expectedOptions);
    assert.equal(await view['bin-scope'].locator('option').first().textContent(), 'Displayed interval');
    assert.equal(await view.start.inputValue(), locus.start);
    assert.equal(await view.end.inputValue(), locus.end);
    assert.equal(await view.sample.inputValue(), locus.dataset);
    assert.equal(await view.support.inputValue(), locus.support);
    await view.region.filter({hasText: locusText(data.chrom, data.start0, data.end0)}).waitFor();
    const source = new URL(await view.geo.getAttribute('href'));
    assert.equal(source.origin, 'https://www.ncbi.nlm.nih.gov');
    assert.equal(source.searchParams.get('acc'), locus.dataset);
    const back = page.locator('.back-link');
    assert.equal(await back.getAttribute('href'), returnPath);
    return range;
}

async function getCards(view) {
    await view['bin-profiles'].waitFor();
    return view['bin-profiles'].locator('[data-profile]').evaluateAll(cards => cards.map(card => ({
        id: card.dataset.profile,
        title: card.querySelector('h4').textContent.trim(),
        facts: Object.fromEntries(Array.from(card.querySelectorAll('dt'), term => [
            term.textContent.trim(), term.nextElementSibling.textContent.trim(),
        ])),
    })));
}

async function checkCards(view, data, bin) {
    const rows = bin === undefined ? data.rows : data.rows.filter(row => row.start0 === Number(bin));
    assert.ok(rows.length);
    const expected = data.profiles.map((_, index) => metrics(rows, index));
    for (const [index, totals] of expected.entries()) {
        const reported = bin === undefined ? data.summaries[index] : rows[0].values[index];
        assert.deepEqual(reported, {
            positions: totals.positions, methylated: totals.methylated, unmethylated: totals.unmethylated,
            methylation_fraction: totals.fraction, mean_depth: totals.depth,
        });
    }
    const cards = await getCards(view);
    assert.deepEqual(cards.map(card => card.id), data.profiles);
    const baseline = expected[data.profiles.indexOf('baseline')];
    assert.ok(baseline);
    for (const [index, card] of cards.entries()) {
        const totals = expected[index];
        assert.equal(card.title, card.id === 'baseline' ? 'Unmasked baseline' : card.id.split('-').join(' / '));
        const facts = {
            'Qualifying CpGs': integer.format(totals.positions),
            'Methylated calls': integer.format(totals.methylated),
            'Unmethylated calls': integer.format(totals.unmethylated),
            'Methylation': totals.fraction === null ? 'Unavailable' : percent.format(totals.fraction),
            'Mean depth': totals.depth === null ? 'Unavailable' : `${depthFormat.format(totals.depth)}×`,
        };
        if (data.support === 'common') {
            assert.equal(totals.positions, baseline.positions, 'Matched CpG denominators differ');
            const delta = !totals.positions ? 'Unavailable' : card.id === 'baseline' ? 'Reference profile' :
                `${signed.format(100 * (totals.fraction - baseline.fraction))} pp`;
            const depth = !totals.positions ? 'Unavailable' : card.id === 'baseline' ? 'Reference profile' :
                `${depthFormat.format(totals.depth / baseline.depth)}×`;
            Object.assign(facts, {'Methylation change': delta, 'Mean-depth ratio': depth});
        }
        assert.deepEqual(card.facts, facts, card.id);
    }
    if (data.support === 'profile') {
        await view['bin-note'].filter({hasText: 'Choose Shared across profiles to compare changes against the unmasked baseline.'}).waitFor();
    } else if (!baseline.positions) {
        await view['bin-note'].filter({hasText: 'No qualifying CpGs in this selection.'}).waitFor();
    }
    return cards;
}

async function chartPixels(chart, data) {
    return chart.evaluate((canvas, {start, end, rows}) => {
        const context = canvas.getContext('2d');
        const scaleX = canvas.width / canvas.clientWidth;
        const scaleY = canvas.height / 246;
        return rows.map(row => [32, 146].map(top => [0.25, 0.5, 0.75].map(fraction => {
            const position = row.start0 + (row.end0 - row.start0) * fraction;
            const x = Math.round((16 + (canvas.clientWidth - 32) * (position - start) / (end - start)) * scaleX);
            return [8, 17, 26, 35, 44, 53, 62].map(offset => [
                ...context.getImageData(x, Math.round((top + offset) * scaleY), 1, 1).data,
            ]);
        })));
    }, {start: data.start0, end: data.end0, rows: data.rows});
}

async function checkChartHighlight(view, data, original, selection, range) {
    assert.ok(data.rows.some(row => String(row.start0) === selection));
    const pixels = await chartPixels(view.chart, data);
    // The blue band differs in hue from the gray, green, and brown traces, even when the traces are redrawn.
    const selectionBlue = ([r, g, b, a]) => a >= 24 && g - r >= 20 && b - g >= 25;
    for (const [rowIndex, row] of data.rows.entries()) {
        for (const [track, observed] of pixels[rowIndex].entries()) {
            assert.equal(original[rowIndex][track].flat().some(selectionBlue), false,
                `Track ${track + 1} must have no blue band before selection`);
            if (String(row.start0) === selection) {
                const blueInEachColumn = observed.map(column => column.filter(selectionBlue).length);
                assert.ok(blueInEachColumn.every(count => count >= 3),
                    `Track ${track + 1} must fill the selected bin in blue (samples: ${blueInEachColumn.join(', ')})`);
            } else {
                assert.equal(observed.flat().some(selectionBlue), false,
                    `Track ${track + 1} must have no blue band in nonselected bins`);
            }
        }
    }
    const aria = await view.chart.getAttribute('aria-label');
    assert.ok(aria.includes(locusText(data.chrom, data.start0, data.end0)));
    assert.ok(aria.includes(`Selected bin ${range.split(':')[1]}`), 'Plot should expose the highlighted bin to assistive technology');
}

async function clickBin(view, data, index, y) {
    const row = data.rows[index];
    const width = await view.chart.evaluate(canvas => canvas.clientWidth);
    const ratio = ((row.start0 + row.end0) / 2 - data.start0) / (data.end0 - data.start0);
    const x = 16 + (width - 32) * ratio;
    await view.chart.click({position: {x, y}});
}

async function checkBinInteractions(page, view, data, desktop) {
    const scope = view['bin-scope'];
    let requests = 0;
    const record = request => { if (new URL(request.url()).pathname === apiPath + 'bins') requests += 1; };
    page.on('request', record);
    try {
        await checkCards(view, data, firstBin);
        await scope.selectOption('');
        await checkLocus(page, view, example, data);
        const cards = await checkCards(view, data);
        assert.deepEqual(cards.slice(1).map(card => card.facts['Methylation change']), ['+1.26 pp', '+1.42 pp']);
        const original = await chartPixels(view.chart, data);
        if (desktop) await clickBin(view, data, 1, 65);
        else await scope.selectOption(secondBin);
        const secondRange = await checkLocus(page, view, example, data, secondBin);
        await checkCards(view, data, secondBin);
        await checkChartHighlight(view, data, original, secondBin, secondRange);
        if (desktop) {
            await clickBin(view, data, 0, 169);
            const firstRange = await checkLocus(page, view, example, data, firstBin);
            await checkCards(view, data, firstBin);
            await checkChartHighlight(view, data, original, firstBin, firstRange);
        }
        assert.equal(requests, 0, 'Bin inspection must reuse the displayed API result');
    } finally {
        page.off('request', record);
    }
}

async function checkCoverageModes(page, origin, view) {
    const profile = {...example, support: 'profile'};
    const profileResult = await readBins(page, origin, profile, () => view.support.selectOption('profile'));
    await checkLocus(page, view, profile, profileResult, firstBin);
    await checkCards(view, profileResult, firstBin);
    await view['bin-scope'].selectOption('');
    const cards = await checkCards(view, profileResult);
    assert.deepEqual(cards.map(card => card.facts['Qualifying CpGs']), ['100', '95', '92']);

    await view['bin-scope'].selectOption(secondBin);
    const sample = {...profile, dataset: secondLibrary};
    const sampleResult = await readBins(page, origin, sample, () => view.sample.selectOption(secondLibrary));
    await checkLocus(page, view, sample, sampleResult);
    assert.deepEqual(sampleResult.profiles, ['baseline', '5-20-5']);
    await checkCards(view, sampleResult);
    const common = {...sample, support: 'common'};
    const commonResult = await readBins(page, origin, common, () => view.support.selectOption('common'));
    await checkLocus(page, view, common, commonResult);
    await checkCards(view, commonResult);
    return common;
}

async function checkEmptyBin(page, origin, view, locus) {
    const empty = {...locus, start: '0', end: '10000'};
    const result = await readBins(page, origin, empty, async () => {
        await view.start.fill(empty.start);
        await view.end.fill(empty.end);
        await view.form.getByRole('button', {name: 'View locus', exact: true}).click();
    });
    await checkLocus(page, view, empty, result);
    assert.equal(result.rows.length, 1);
    assert.equal(result.rows[0].start0, 0);
    assert.ok(result.summaries.every(values => values.positions === 0 && values.methylation_fraction === null));
    const original = await chartPixels(view.chart, result);
    await view['bin-scope'].selectOption('0');
    const range = await checkLocus(page, view, empty, result, '0');
    await checkCards(view, result, '0');
    await checkChartHighlight(view, result, original, '0', range);

    const restored = await readBins(page, origin, empty, () => page.reload());
    await checkLocus(page, view, empty, restored, '0');
    await checkCards(view, restored, '0');
}

async function checkBadLinks(page, origin, view) {
    const requests = [];
    const record = request => {
        if (new URL(request.url()).pathname === apiPath + 'bins') requests.push(request.url());
    };
    page.on('request', record);
    try {
        const {end, ...partialInterval} = example;
        const duplicate = locusUrl(origin, example);
        duplicate.searchParams.append('chrom', 'chr2');
        const duplicateBin = locusUrl(origin, {...example, bin: firstBin});
        duplicateBin.searchParams.append('bin', secondBin);
        for (const url of [
            duplicate,
            duplicateBin,
            locusUrl(origin, partialInterval),
            locusUrl(origin, {...example, support: 'unexpected'}),
            locusUrl(origin, {...example, start: '0', end: '1000001'}),
            locusUrl(origin, {...example, bin: 'not-an-integer'}),
            locusUrl(origin, {...example, dataset: 'GSM0'}),
        ]) {
            await Promise.all([page.goto(url.href), readApi(page, origin, 'catalog')]);
            await view.status.filter({hasText: /locus link is invalid|requested WGBS dataset is unavailable/i}).waitFor();
            assert.equal(await view.result.isVisible(), false, `A malformed locus loaded results for ${url.search}`);
            assert.equal(new URL(page.url()).searchParams.get('return'), returnPath);
        }
        assert.deepEqual(requests, [], 'Malformed locus links must not request a different interval');
    } finally {
        page.off('request', record);
    }
    const valid = await readBins(page, origin, example, () => page.goto(locusUrl(origin, {...example, bin: '1000000'}).href));
    await checkLocus(page, view, example, valid);
    await checkCards(view, valid);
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
            readBins(page, origin, example, () => page.goto(locusUrl(origin, {...example, bin: firstBin}).href)),
        ]);
        assert.equal(catalog.study, 'GSE231658');
        assert.equal(catalog.assembly, 'GRCm38');
        assert.equal(catalog.bin_width, 10000);
        assert.equal(catalog.minimum_depth, 5);
        assert.equal(catalog.max_bins, 100);
        assert.deepEqual(await view.sample.locator('option').evaluateAll(options => options.map(option => option.value)),
            catalog.libraries.map(library => library.sample));
        assert.equal(data.start0, Number(firstBin));
        assert.equal(data.end0, 3020000);
        assert.deepEqual(data.profiles, ['baseline', '0-5-5', '5-20-5']);
        await view.status.filter({hasText: '2 bins · Expanded to whole bins'}).waitFor();
        await checkLocus(page, view, example, data, firstBin);
        await checkBinInteractions(page, view, data, width === 1440);
        if (width === 1440) {
            const locus = await checkCoverageModes(page, origin, view);
            await checkEmptyBin(page, origin, view, locus);
            await checkBadLinks(page, origin, view);
        }
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
            `WGBS Mask Sensitivity overflows at ${width}px`);
        assert.deepEqual(errors, []);
        console.log(`${width}px · WGBS Mask Sensitivity passed`);
    } finally {
        await context.unrouteAll({behavior: 'ignoreErrors'});
        await context.close();
    }
}

async function verify() {
    const {positionals, values} = parseArgs({
        allowPositionals: true, options: {'private-inventory': {type: 'boolean'}},
    });
    assert.equal(positionals.length, 1, 'Usage: verify_wgbs_sensitivity.cjs URL [--private-inventory]');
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
