'use strict';

const assert = require('node:assert/strict');
const {parseArgs} = require('node:util');

const apiPath = '/api/review/chromatin/';
const reviewPath = '/review/chromatin/';
const tagExperiment = 'EXP__mouse__CUTTAG__H3K4me3__GSE212824__GSE212824_H3K4me3_Wild_type_hair__865007ea8e';
const runExperiment = 'EXP__mouse__CUTRUN__H3K9me3__GSE300343__GSE300343_H3K9me3_BasalCells_E15__2ed3c92cf5';
const chipExperiment = 'EXP__human__CHIP__H3K4me3__GSE111009__GSE111009_H3K4me3_Skin_Fibroblas__b6d1c51920';
const tag = {
    dataset: tagExperiment, peak_set: 'GSM6553065_archive_policy_no_control',
    compare_peak_set: 'GSM6553065_archive_policy_matched_control', chrom: 'chr1', start: '3005000', end: '3018000', offset: '0',
};
const cutRun = {
    dataset: runExperiment, peak_set: 'GSM9058786_deduplicated_sensitivity_matched_control',
    compare_peak_set: 'GSM9058786_deduplicated_sensitivity_no_control', chrom: 'chr1', start: '3053400', end: '3055000', offset: '0',
};
const anchor = '#chromatin-overlap';
const integer = new Intl.NumberFormat('en-US');
const percent = new Intl.NumberFormat('en-US', {style: 'percent', maximumFractionDigits: 2});

function returnFor(fields) {
    return `/assays/chromatin/?dataset=${fields.dataset}`;
}

function urlFor(origin, fields) {
    const url = new URL(reviewPath, origin);
    url.search = new URLSearchParams({...fields, return: returnFor(fields)});
    url.hash = anchor;
    return url;
}

function assertUrl(page, fields) {
    const url = new URL(page.url());
    assert.equal(url.pathname, reviewPath);
    assert.equal(url.hash, anchor);
    assert.deepEqual(url.searchParams.getAll('return'), [returnFor(fields)]);
    for (const [name, value] of Object.entries(fields)) assert.deepEqual(url.searchParams.getAll(name), [value]);
    if (!fields.compare_peak_set) assert.equal(url.searchParams.has('compare_peak_set'), false);
}

function viewFor(page) {
    return Object.fromEntries([
        'form', 'experiment', 'peak-set', 'compare-set', 'chrom', 'start', 'end', 'result', 'region', 'rows',
        'page', 'status', 'previous', 'next', 'overlap', 'overlap-status', 'overlap-results', 'overlap-provenance', 'overlap-chart',
    ].map(id => [id, page.locator(`#chromatin-${id}`)]));
}

function intervalQuery(fields, secondary = false, offset = fields.offset) {
    return {experiment: fields.dataset, chrom: fields.chrom, start: fields.start, end: fields.end,
        peak_set: secondary ? fields.compare_peak_set : fields.peak_set, offset};
}

function matchesApi(url, endpoint, query) {
    return url.pathname === apiPath + endpoint && url.searchParams.size === Object.keys(query).length &&
        Object.entries(query).every(([key, value]) => url.searchParams.get(key) === value);
}

async function readApi(page, origin, endpoint, query = {}) {
    const response = await page.waitForResponse(candidate => {
        const url = new URL(candidate.url());
        return url.origin === origin.origin && matchesApi(url, endpoint, query);
    });
    assert.equal(response.status(), 200, response.url());
    return response.json();
}

function mainRows(data) {
    return data.rows.map(row => [row.name, integer.format(row.start0), integer.format(row.end0),
        row.summit0 === null ? '—' : integer.format(row.summit0), integer.format(row.caller_score),
        ...[row.signal_value, row.minus_log10_p, row.minus_log10_q].map(metric => metric === null ? '—' : String(metric))]);
}

async function assertMain(page, view, fields, data) {
    await view.result.waitFor();
    assertUrl(page, fields);
    assert.equal(await page.locator('.back-link').getAttribute('href'), returnFor(fields));
    assert.equal(await view.experiment.inputValue(), fields.dataset);
    assert.equal(await view['peak-set'].inputValue(), fields.peak_set);
    assert.equal(await view['compare-set'].inputValue(), fields.compare_peak_set || '');
    for (const key of ['chrom', 'start', 'end']) assert.equal(await view[key].inputValue(), fields[key]);
    assert.match(await view.region.textContent(), new RegExp(`^${data.assembly} · ${fields.chrom}:`));
    assert.deepEqual(await view.rows.locator('tr').evaluateAll(rows => rows.map(row =>
        Array.from(row.cells, cell => cell.textContent))), mainRows(data));
    assert.equal(await view.previous.isDisabled(), data.offset === 0);
    assert.equal(await view.next.isDisabled(), data.next_offset === null);
}

function independentOverlap(first, second) {
    assert.equal(first.start0, second.start0);
    assert.equal(first.end0, second.end0);
    const start = first.start0;
    const end = first.end0;
    const coveredBases = rows => {
        const bases = new Set();
        for (const row of rows) {
            for (let coordinate = Math.max(start, row.start0); coordinate < Math.min(end, row.end0); coordinate += 1) {
                bases.add(coordinate);
            }
        }
        return bases;
    };
    // Small known loci permit enumerating unique bases independently of the app's interval merge.
    const a = coveredBases(first.rows);
    const b = coveredBases(second.rows);
    const shared = new Set(Array.from(a).filter(base => b.has(base)));
    const union = a.size + b.size - shared.size;
    return {
        a, b, shared, values: {
            'primary-peaks': first.rows.length, 'secondary-peaks': second.rows.length,
            'primary-bp': a.size, 'secondary-bp': b.size, 'shared-bp': shared.size,
            'primary-only': a.size - shared.size, 'secondary-only': b.size - shared.size,
            'union-bp': union, jaccard: union ? percent.format(shared.size / union) : 'N/A',
        },
    };
}

async function assertOverlap(view, first, second) {
    const expected = independentOverlap(first, second);
    await view['overlap-results'].waitFor();
    for (const [key, value] of Object.entries(expected.values)) {
        const locator = view.overlap.locator(`[data-chromatin-overlap="${key}"]`);
        assert.equal(await locator.textContent(), typeof value === 'number' ? integer.format(value) : value, key);
    }
    assert.ok(first.sample && first.control);
    assert.equal(second.sample, first.sample);
    assert.equal(second.control, first.control);
    assert.ok((first.arm === second.arm) !== (first.policy === second.policy), 'Exactly one processing factor must change');
    const provenance = await view['overlap-provenance'].textContent();
    for (const detail of [first.assembly, first.sample, first.control]) assert.ok(provenance.includes(detail));
    const message = expected.values['union-bp'] ? 'Compared both complete peak sets at this locus.' :
        'Both profiles contain zero peaks in this interval.';
    assert.equal(await view['overlap-status'].textContent(), message);
    return expected;
}

async function loadPair(page, origin, view, fields, reload = false) {
    const [catalog, first, second, navigation] = await Promise.all([
        readApi(page, origin, 'catalog'), readApi(page, origin, 'interval', intervalQuery(fields)),
        readApi(page, origin, 'interval', intervalQuery(fields, true, '0')),
        reload ? page.reload() : page.goto(urlFor(origin, fields).href),
    ]);
    assert.equal(navigation.status(), 200);
    const experiment = catalog.experiments.find(row => row.id === fields.dataset);
    assert.ok(experiment);
    for (const [data, expected] of [[first, intervalQuery(fields)], [second, intervalQuery(fields, true, '0')]]) {
        assert.equal(data.experiment, fields.dataset);
        assert.equal(data.assembly, experiment.assembly);
        assert.equal(data.peak_type, experiment.peak_type);
        assert.equal(data.peak_set, expected.peak_set);
        assert.equal(data.chrom, fields.chrom);
        assert.equal(data.start0, Number(fields.start));
        assert.equal(data.end0, Number(fields.end));
        assert.equal(data.offset, Number(expected.offset));
        assert.equal(data.page_size, 80);
        assert.equal(data.next_offset, null, 'Each measured fixture must be complete in its first response');
    }
    await assertMain(page, view, fields, first);
    const overlap = await assertOverlap(view, first, second);
    return {experiment, first, second, overlap};
}

async function assertOptions(view, experiment, selected) {
    const pair = experiment.control_comparisons.find(record => record.profiles.some(profile => profile.id === selected));
    const primary = pair.profiles.find(profile => profile.id === selected);
    const allowed = pair.profiles.filter(profile =>
        (profile.arm === primary.arm) !== (profile.policy === primary.policy)).map(profile => profile.id);
    const present = await view['compare-set'].locator('option').evaluateAll(options => options.map(option => option.value));
    assert.equal(present[0], '');
    assert.deepEqual(present.slice(1).sort(), allowed.sort());
}

function interior(start, end, qualifier) {
    let best = {end: start, length: 0};
    let length = 0;
    for (let base = start; base < end; base += 1) {
        length = qualifier(base) ? length + 1 : 0;
        if (length > best.length) best = {end: base + 1, length};
    }
    return best.length ? best.end - best.length / 2 : null;
}

async function assertChart(view, data, overlap) {
    const {start0: start, end0: end} = data;
    const {a, b, shared, values} = overlap;
    const colors = [[51, 122, 183], [155, 85, 60], [69, 83, 97]];
    const samples = [
        {position: interior(start, end, base => shared.has(base)), tracks: [true, true, true]},
        {position: interior(start, end, base => a.has(base) && !b.has(base)), tracks: [true, false, false]},
        {position: interior(start, end, base => b.has(base) && !a.has(base)), tracks: [false, true, false]},
        {position: interior(start, end, base => !a.has(base) && !b.has(base)), tracks: [false, false, false]},
    ].filter(sample => sample.position !== null);
    assert.ok(samples.length);
    const pixels = await view['overlap-chart'].evaluate((canvas, {start, end, samples}) => {
        const context = canvas.getContext('2d');
        return samples.map(({position}) => {
            const x = 12 + (canvas.clientWidth - 24) * (position - start) / (end - start);
            return [27, 60, 93].map(y => Array.from(context.getImageData(Math.round(x * canvas.width / canvas.clientWidth),
                Math.round(y * canvas.height / 128), 1, 1).data));
        });
    }, {start, end, samples});
    for (const [index, sample] of samples.entries()) {
        for (const [track, pixel] of pixels[index].entries()) {
            if (sample.tracks[track]) {
                assert.ok(pixel[3] >= 250 && colors[track].every((channel, i) => Math.abs(pixel[i] - channel) <= 4),
                    `Track ${track + 1} at ${sample.position} expected opaque coverage, found ${pixel}`);
            } else {
                assert.ok(pixel[3] <= 15, `Track ${track + 1} at ${sample.position} expected no coverage, found ${pixel}`);
            }
        }
    }
    assert.ok((await view['overlap-chart'].getAttribute('aria-label')).includes(
        `${integer.format(values['shared-bp'])} shared bases out of ${integer.format(values['union-bp'])} bases in the union.`));
}

async function changeSecondary(page, origin, view, primary) {
    const fields = {...tag, compare_peak_set: 'GSM6553065_deduplicated_sensitivity_no_control'};
    const requests = [];
    const record = request => { if (new URL(request.url()).pathname === apiPath + 'interval') requests.push(request.url()); };
    page.on('request', record);
    try {
        const [comparison] = await Promise.all([
            readApi(page, origin, 'interval', intervalQuery(fields, true)),
            view['compare-set'].selectOption(fields.compare_peak_set),
        ]);
        await assertOverlap(view, primary, comparison);
        await assertMain(page, view, fields, primary);
        assert.equal(requests.length, 1, 'Changing the secondary peak set must not refetch the primary or the table');
    } finally {
        page.off('request', record);
    }
}

async function assertSingle(page, origin, view, fields) {
    const [data, navigation] = await Promise.all([
        readApi(page, origin, 'interval', intervalQuery(fields)), page.goto(urlFor(origin, fields).href),
    ]);
    assert.equal(navigation.status(), 200);
    await assertMain(page, view, fields, data);
    assert.equal(await view['compare-set'].isVisible(), false);
    assert.equal(await view.overlap.isVisible(), false);
}

function fixturePage(template, total, offset) {
    const row = template.rows[0];
    return {...template, offset, next_offset: total > offset + 80 ? offset + 80 : null,
        rows: Array.from({length: Math.min(80, total - offset)}, (_, index) => {
            const start = template.start0 + 2 * (offset + index);
            return {...row, name: `peak_${String(offset + index + 1).padStart(7, '0')}`,
                start0: start, end0: start + 2, summit0: start};
        })};
}

async function assertCapAndPaging(page, origin, view, template) {
    const offsets = [];
    const intercept = url => url.origin === origin.origin && url.pathname === apiPath + 'interval' &&
        url.searchParams.get('experiment') === tag.dataset && url.searchParams.get('start') === tag.start &&
        url.searchParams.get('end') === tag.end && [tag.peak_set, tag.compare_peak_set].includes(url.searchParams.get('peak_set'));
    // Keep the native response identity; only these isolated cap/pagination responses have synthetic rows.
    await page.route(intercept, route => {
        const {searchParams} = new URL(route.request().url());
        const offset = Number(searchParams.get('offset'));
        const secondary = searchParams.get('peak_set') === tag.compare_peak_set;
        if (secondary) offsets.push(offset);
        return route.fulfill({json: fixturePage(secondary ? template.second : template.first, secondary ? 241 : 82, offset)});
    });
    try {
        const [data] = await Promise.all([
            readApi(page, origin, 'interval', intervalQuery(tag)), page.goto(urlFor(origin, tag).href),
        ]);
        await assertMain(page, view, tag, data);
        const limit = 'Shorten the genomic interval to compare both complete peak sets.';
        await view['overlap-status'].filter({hasText: limit}).waitFor();
        assert.equal(await view['overlap-results'].isVisible(), false);
        assert.deepEqual(offsets, [0, 80, 160]);
        await view.next.click();
        await view.page.filter({hasText: 'Peaks 81–82'}).waitFor();
        const pageTwo = {...tag, offset: '80'};
        await assertMain(page, view, pageTwo, fixturePage(template.first, 82, 80));
        assert.equal(await view['overlap-status'].textContent(), limit);
        assert.equal(await view['overlap-results'].isVisible(), false);
        assert.deepEqual(offsets, [0, 80, 160], 'Table paging must not repeat the comparison');
    } finally {
        await page.unroute(intercept);
    }
}

async function assertInvalidLinks(page, origin, view) {
    const requests = [];
    const record = request => { if (new URL(request.url()).pathname === apiPath + 'interval') requests.push(request.url()); };
    page.on('request', record);
    try {
        const {end, ...partial} = tag;
        const duplicate = urlFor(origin, tag);
        duplicate.searchParams.append('compare_peak_set', tag.compare_peak_set);
        for (const url of [
            urlFor(origin, {...tag, compare_peak_set: tag.peak_set}),
            urlFor(origin, {...tag, compare_peak_set: 'GSM6553065_deduplicated_sensitivity_matched_control'}),
            urlFor(origin, {...tag, peak_set: 'archive'}),
            urlFor(origin, {...tag, compare_peak_set: cutRun.compare_peak_set}),
            urlFor(origin, {...tag, offset: '7'}),
            urlFor(origin, partial),
            duplicate,
        ]) {
            const [navigation] = await Promise.all([page.goto(url.href), readApi(page, origin, 'catalog')]);
            assert.equal(navigation.status(), 200);
            await view.status.filter({hasText: 'This locus link is invalid.'}).waitFor();
            assert.equal(await view.result.isVisible(), false);
            assert.equal(await view['overlap-results'].isVisible(), false);
        }
        assert.deepEqual(requests, [], 'An invalid comparison link must never query a guessed peak set or locus');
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
        const live = await loadPair(page, origin, view, tag);
        assert.deepEqual(Object.values(live.overlap.values), [2, 1, 1066, 477, 477, 589, 0, 1066, '44.75%']);
        await assertOptions(view, live.experiment, tag.peak_set);
        await assertChart(view, live.first, live.overlap);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
            `Chromatin peak-set overlap overflows at ${width}px`);
        if (width === 1440) {
            await loadPair(page, origin, view, tag, true);
            await changeSecondary(page, origin, view, live.first);
            const empty = await loadPair(page, origin, view, {...tag,
                peak_set: 'GSM6553065_deduplicated_sensitivity_no_control',
                compare_peak_set: 'GSM6553065_deduplicated_sensitivity_matched_control'});
            assert.deepEqual(Object.values(empty.overlap.values), [0, 0, 0, 0, 0, 0, 0, 0, 'N/A']);
            await assertChart(view, empty.first, empty.overlap);
            const clipped = await loadPair(page, origin, view, cutRun);
            assert.deepEqual(Object.values(clipped.overlap.values), [1, 1, 1600, 1524, 1524, 76, 0, 1600, '95.25%']);
            assert.ok(clipped.first.rows[0].start0 < clipped.first.start0 && clipped.first.rows[0].end0 > clipped.first.end0);
            assert.equal(clipped.first.rows[0].summit0, null);
            for (const fields of [
                {...cutRun, peak_set: 'archive'},
                {...tag, dataset: chipExperiment, peak_set: 'matched_input', start: '825599', end: '828564'},
            ]) {
                delete fields.compare_peak_set;
                await assertSingle(page, origin, view, fields);
            }
            await assertCapAndPaging(page, origin, view, live);
            await assertInvalidLinks(page, origin, view);
        }
        assert.deepEqual(errors, []);
        console.log(`${width}px · Chromatin Peak-set overlap passed`);
    } finally {
        await context.unrouteAll({behavior: 'ignoreErrors'});
        await context.close();
    }
}

async function verify() {
    const {positionals, values} = parseArgs({
        allowPositionals: true, options: {'private-inventory': {type: 'boolean'}},
    });
    assert.equal(positionals.length, 1, 'Usage: verify_chromatin_overlap.cjs URL [--private-inventory]');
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
