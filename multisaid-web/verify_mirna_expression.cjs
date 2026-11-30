'use strict';

const assert = require('node:assert/strict');
const {parseArgs} = require('node:util');

const apiPath = '/api/review/mirna/';
const reviewPath = '/review/mirna/';
const inventoryPath = '/api/inventory/mirna/';
const browsePath = '/assays/mirna/';
const aliasCluster = 'h_mirbase_00268';
const mainCluster = 'h_mirbase_02621';
const zeroCluster = 'h_mirbase_01461';
const selectedRun = 'SRR444048';
const otherPositive = 'SRR444049';
const catalogSample = 'GSM893567';
const catalogRun = 'SRR444043';
const returnPath = `${browsePath}?q=GSM893572&dataset=GSM893572`;
const anchor = '#mirna-expression';
const matched = {cluster: aliasCluster, group: 'matched_2', library: selectedRun};
const whole = new Intl.NumberFormat('en-US');
const rounded = new Intl.NumberFormat('en-US', {maximumFractionDigits: 2});
const precise = new Intl.NumberFormat('en-US', {maximumFractionDigits: 6});

function urlFor(origin, params, returnTo = returnPath) {
    const url = new URL(reviewPath, origin);
    url.search = new URLSearchParams({...params, return: returnTo});
    url.hash = anchor;
    return url;
}

function checkShare(page, state, returnTo = returnPath, hash = anchor) {
    const url = new URL(page.url());
    assert.equal(url.pathname, reviewPath);
    assert.equal(url.hash, hash);
    assert.deepEqual(url.searchParams.getAll('return'), [returnTo]);
    for (const key of ['cluster', 'group', 'yield', 'library', 'dataset']) {
        const values = url.searchParams.getAll(key);
        if (['group', 'yield'].includes(key) && (state[key] ?? 'all') === 'all') {
            assert.ok(values.length === 0 || (values.length === 1 && values[0] === 'all'), `${key} must use its default scope`);
        } else {
            assert.deepEqual(values, state[key] ? [state[key]] : [], key);
        }
    }
}

function viewFor(page) {
    return Object.fromEntries([
        'form', 'query', 'status', 'search-status', 'match', 'match-control', 'result', 'feature', 'summary', 'aliases',
        'group', 'yield', 'library', 'rows', 'matched-link', 'filter-status', 'expression-rows', 'expression-scale',
        'expression-inspector', 'expression-inspector-status', 'expression-details', 'expression-meta',
    ].map(key => [key, page.locator(`#mirna-${key}`)]));
}

async function readApi(page, origin, path, query = {}) {
    const response = await page.waitForResponse(candidate => {
        const url = new URL(candidate.url());
        return url.origin === origin.origin && url.pathname === path &&
            Object.entries(query).every(([key, value]) => url.searchParams.get(key) === value);
    });
    assert.equal(response.status(), 200, response.url());
    return response.json();
}

function profileFor(page, origin, cluster) {
    return readApi(page, origin, apiPath + 'profile', {cluster});
}

function chartRun(view, run) {
    return view['expression-rows'].locator(`[data-mirna-expression-run="${run}"]`);
}

function tableRun(view, run) {
    return view.rows.locator(`[data-mirna-run="${run}"]`);
}

function checkedValues(catalog, profile, cluster) {
    assert.equal(profile.id, cluster);
    assert.equal(catalog.study, 'GSE36236');
    assert.equal(catalog.normalization, 'cpm_of_exact_canonical_reads');
    assert.equal(catalog.yield_review_threshold_pct, 10);
    assert.equal(catalog.libraries.length, 18);
    assert.equal(catalog.feature_count, 2763);
    assert.ok(!catalog.libraries.some(library => library.run === 'SRR444040'));
    assert.deepEqual(profile.values.map(value => value.run), catalog.libraries.map(library => library.run));
    const entries = profile.values.map((value, index) => {
        const library = catalog.libraries[index];
        assert.ok(Number.isSafeInteger(value.count) && value.count >= 0 && value.count <= library.canonical_reads);
        const cpm = value.count * 1_000_000 / library.canonical_reads;
        assert.ok(Math.abs(cpm - value.cpm) <= 0.00000051, `CPM must use exact-canonical library reads for ${value.run}`);
        return {...library, count: value.count, cpm: value.cpm};
    });
    assert.equal(profile.detected_libraries, entries.filter(entry => entry.count > 0).length);
    assert.equal(profile.total_count, entries.reduce((total, entry) => total + entry.count, 0));
    return entries;
}

function visibleEntries(entries, {group = 'all', yield: qc = 'all', dataset}) {
    return entries.filter(entry => (!dataset || entry.run === dataset) &&
        (group === 'all' || (entry.matched_group || 'unmatched') === group) &&
        (qc === 'all' || entry.mature_yield_review === qc));
}

async function checkTable(view, shown, selected) {
    const rows = await view.rows.locator('[data-mirna-run]').evaluateAll(elements => elements.map(row => {
        const {cells} = row;
        return {
            run: row.dataset.mirnaRun, yield: row.dataset.yield,
            count: Array.from(cells[2].childNodes).find(node => node.nodeType === Node.TEXT_NODE).textContent.trim(),
            denominator: cells[2].querySelector('small').textContent,
            cpm: Array.from(cells[3].childNodes).find(node => node.nodeType === Node.TEXT_NODE).textContent.trim(),
            pressed: row.querySelector('[data-mirna-select]').getAttribute('aria-pressed'),
        };
    }));
    assert.deepEqual(rows.map(row => row.run).sort(), shown.map(entry => entry.run).sort());
    for (const {run, count, cpm, canonical_reads: denominator, mature_yield_review: qc} of shown) {
        assert.deepEqual(rows.find(row => row.run === run), {
            run, yield: qc, count: whole.format(count), cpm: rounded.format(cpm),
            denominator: `of ${whole.format(denominator)} exact-canonical reads`, pressed: String(run === selected),
        });
    }
}

async function checkChart(view, entries, shown, selected) {
    const plotted = await view['expression-rows'].locator('[data-mirna-expression-run]').evaluateAll(elements => elements.map(row => ({
        run: row.dataset.mirnaExpressionRun,
        width: row.querySelector('.mirna-expression-bar')?.style.getPropertyValue('--mirna-cpm-width'),
        zero: row.classList.contains('mirna-expression-zero'),
        pressed: row.getAttribute('aria-pressed'), label: row.getAttribute('aria-label'),
    })));
    assert.deepEqual(plotted.map(row => row.run).sort(), shown.map(entry => entry.run).sort());
    const max = Math.max(1, ...entries.map(entry => entry.cpm));
    for (const row of plotted) {
        const entry = shown.find(candidate => candidate.run === row.run);
        assert.equal(row.zero, entry.count === 0, `${row.run} measured zero marker`);
        assert.match(row.width, /%$/);
        assert.ok(Math.abs(parseFloat(row.width) - 100 * entry.cpm / max) < 0.001, `${row.run} width uses the full profile scale`);
        assert.equal(row.pressed, String(row.run === selected));
        assert.ok(row.label.includes(row.run) && row.label.includes(precise.format(entry.cpm)));
    }
    assert.equal(await view['expression-scale'].textContent(), `Scale 0–${precise.format(max)} CPM across all libraries for this cluster`);
    if (!shown.length) await view['expression-rows'].getByText('No libraries match this view.', {exact: true}).waitFor();
    return plotted;
}

async function checkInspector(view, shown, selected) {
    if (!selected) {
        assert.equal(await view['expression-details'].isVisible(), false);
        return;
    }
    await view['expression-details'].waitFor();
    const entry = shown.find(row => row.run === selected);
    const labels = {
        count: whole.format(entry.count), denominator: whole.format(entry.canonical_reads), cpm: precise.format(entry.cpm),
        specimen: entry.specimen, preservation: entry.preservation === 'FF' ? 'Fresh frozen' : entry.preservation,
        'matched-set': entry.matched_group ? `Matched set ${entry.matched_group.split('_')[1]}` : 'No recorded matched set',
    };
    for (const [key, text] of Object.entries(labels)) {
        assert.equal(await view['expression-meta'].locator(`[data-mirna-metric="${key}"]`).textContent(), text);
    }
    assert.equal(await view['expression-inspector-status'].textContent(), `Inspecting ${entry.run} · ${entry.geo_sample}.`);
}

async function checkExpression(view, catalog, profile, state) {
    const entries = checkedValues(catalog, profile, state.cluster ?? mainCluster);
    const shown = visibleEntries(entries, state);
    const selected = state.library ?? state.dataset;
    await view.result.waitFor();
    assert.equal(await view.feature.textContent(), profile.name);
    const focused = entries.find(entry => entry.run === state.dataset);
    assert.equal(await view.summary.textContent(), focused
        ? `${profile.id} · ${focused.run} · ${whole.format(focused.count)} reads`
        : `${profile.id} · Detected in ${profile.detected_libraries} of 18 libraries · ${whole.format(profile.total_count)} reads`);
    assert.equal(await view.group.inputValue(), state.group ?? 'all');
    assert.equal(await view.yield.inputValue(), state.yield ?? 'all');
    assert.deepEqual(await view.group.locator('option').evaluateAll(options => options.map(option => option.value)),
        ['all', 'matched_1', 'matched_2', 'matched_3', 'unmatched']);
    assert.deepEqual(await view.aliases.locator('li').allTextContents(), profile.aliases.map(alias => `${alias.name} · ${alias.accession}`));
    await checkTable(view, shown, selected);
    const chart = await checkChart(view, entries, shown, selected);
    await checkInspector(view, shown, selected);
    return {entries, shown, chart};
}

async function loadDirect(page, origin, view, state, reload = false) {
    const [catalog, profile, navigation] = await Promise.all([
        readApi(page, origin, apiPath + 'catalog'), profileFor(page, origin, state.cluster),
        reload ? page.reload() : page.goto(urlFor(origin, state).href),
    ]);
    assert.equal(navigation.status(), 200);
    const displayed = await checkExpression(view, catalog, profile, state);
    checkShare(page, state);
    return {catalog, profile, ...displayed};
}

async function testFilters(page, view, live) {
    const requests = [];
    const record = request => {
        if (new URL(request.url()).pathname.startsWith(apiPath)) requests.push(request.url());
    };
    page.on('request', record);
    try {
        const scale = await view['expression-scale'].textContent();
        await chartRun(view, otherPositive).click();
        let state = {...matched, library: otherPositive};
        await checkExpression(view, live.catalog, live.profile, state);
        checkShare(page, state);

        await view.yield.selectOption('clears_threshold');
        state = {...matched, library: undefined, yield: 'clears_threshold'};
        const empty = await checkExpression(view, live.catalog, live.profile, state);
        assert.deepEqual(empty.shown, []);
        checkShare(page, state);

        await view.yield.selectOption('below_threshold');
        state.yield = 'below_threshold';
        const restored = await checkExpression(view, live.catalog, live.profile, state);
        const measuredZero = restored.shown.find(entry => entry.count === 0).run;
        await tableRun(view, measuredZero).getByRole('button', {name: `Inspect expression for ${measuredZero}`, exact: true}).click();
        state.library = measuredZero;
        await checkExpression(view, live.catalog, live.profile, state);
        checkShare(page, state);

        await view.group.selectOption('matched_1');
        state = {...state, group: 'matched_1', library: undefined};
        await checkExpression(view, live.catalog, live.profile, state);
        checkShare(page, state);
        for (const group of ['matched_3', 'unmatched']) {
            await view.group.selectOption(group);
            state.group = group;
            await checkExpression(view, live.catalog, live.profile, state);
            checkShare(page, state);
        }
        assert.equal(await view['expression-scale'].textContent(), scale);
        assert.deepEqual(requests, [], 'Group, yield and library selection must use the loaded profile');
    } finally {
        page.off('request', record);
    }
}

async function searchFor(page, origin, view, text, cluster) {
    const expectedSearch = readApi(page, origin, apiPath + 'search', {q: text});
    const expectedProfile = cluster ? profileFor(page, origin, cluster) : null;
    await view.query.fill(text);
    await view.form.getByRole('button', {name: 'Find microRNA', exact: true}).click();
    return Promise.all([expectedSearch, expectedProfile]);
}

async function testSearchAndZeros(page, origin, view, catalog) {
    await page.locator('.mirna-aliases summary').click();
    await view.aliases.getByText('hsa-miR-199b-3p · MIMAT0004563', {exact: true}).waitFor();
    const [sameAlias, sameProfile] = await searchFor(page, origin, view, 'MIMAT0004563', aliasCluster);
    assert.deepEqual(sameAlias.matches.map(item => item.id), [aliasCluster]);
    assert.deepEqual(sameProfile.aliases.map(alias => alias.accession), ['MIMAT0000232', 'MIMAT0004563']);
    await checkExpression(view, catalog, sameProfile, matched);
    checkShare(page, matched);

    await view.group.selectOption('all');
    const [multiple, main] = await searchFor(page, origin, view, 'hsa-miR-211-', mainCluster);
    assert.deepEqual(multiple.matches.map(item => item.id), [mainCluster, 'h_mirbase_01518']);
    await view['match-control'].waitFor();
    assert.equal(await view.match.inputValue(), mainCluster);
    const live = await checkExpression(view, catalog, main, {cluster: mainCluster, library: selectedRun});
    assert.equal(main.total_count, 5177);
    assert.equal(main.detected_libraries, 14);
    const lower = live.entries.find(entry => entry.run === otherPositive);
    const higher = live.entries.find(entry => entry.run === 'SRR444050');
    assert.deepEqual([lower.count, higher.count], [1491, 2015]);
    assert.ok(lower.cpm > higher.cpm);
    const greaterWidth = live.chart.find(row => row.run === lower.run).width;
    const lesserWidth = live.chart.find(row => row.run === higher.run).width;
    assert.ok(parseFloat(greaterWidth) > parseFloat(lesserWidth));
    checkShare(page, {cluster: mainCluster, library: selectedRun});

    const [alternate] = await Promise.all([
        profileFor(page, origin, 'h_mirbase_01518'), view.match.selectOption('h_mirbase_01518'),
    ]);
    await checkExpression(view, catalog, alternate, {cluster: alternate.id, library: selectedRun});
    checkShare(page, {cluster: alternate.id, library: selectedRun});

    const [, zero] = await searchFor(page, origin, view, 'hsa-miR-6859-5p', zeroCluster);
    assert.equal(zero.total_count, 0);
    assert.equal(zero.detected_libraries, 0);
    const undetected = await checkExpression(view, catalog, zero, {cluster: zeroCluster, library: selectedRun});
    assert.equal(undetected.chart.length, 18);
    assert.ok(undetected.chart.every(row => row.zero));
    const scale = await view['expression-scale'].textContent();
    await view.yield.selectOption('clears_threshold');
    const filtered = await checkExpression(view, catalog, zero, {cluster: zeroCluster, yield: 'clears_threshold'});
    assert.equal(filtered.chart.length, 5);
    assert.equal(await view['expression-scale'].textContent(), scale);
    const [absent] = await searchFor(page, origin, view, 'none-9999999');
    assert.deepEqual(absent.matches, []);
    await view.status.filter({hasText: 'No mature sequence cluster matches this query.'}).waitFor();
    assert.equal(await view.result.isVisible(), false);
}

async function testInvalidLinks(page, origin, view) {
    const requests = [];
    const record = request => {
        if ([apiPath + 'search', apiPath + 'profile'].includes(new URL(request.url()).pathname)) requests.push(request.url());
    };
    page.on('request', record);
    try {
        const duplicate = urlFor(origin, matched);
        duplicate.searchParams.append('group', 'matched_3');
        for (const url of [
            duplicate,
            urlFor(origin, {...matched, cluster: 'unexpected'}),
            urlFor(origin, {...matched, group: 'invented'}),
            urlFor(origin, {...matched, yield: 'invented'}),
            urlFor(origin, {...matched, yield: 'clears_threshold'}),
            urlFor(origin, {...matched, library: 'SRR444040'}),
            urlFor(origin, {...matched, library: 'SRR444059'}),
            urlFor(origin, {dataset: 'GSM1243287'}),
        ]) {
            const [navigation] = await Promise.all([page.goto(url.href), readApi(page, origin, apiPath + 'catalog')]);
            assert.equal(navigation.status(), 200);
            await view.status.filter({hasText: /this expression link is invalid|requested microRNA dataset is unavailable/i}).waitFor();
            assert.equal(await view.result.isVisible(), false);
            assert.equal(new URL(page.url()).searchParams.get('return'), returnPath);
        }
        assert.deepEqual(requests, [], 'Invalid links must not guess and query a feature');
    } finally {
        page.off('request', record);
    }
}

async function openDataset(page, origin, sample) {
    const browse = new URL(browsePath, origin);
    browse.searchParams.set('q', sample);
    const [inventory, navigation] = await Promise.all([
        readApi(page, origin, inventoryPath + 'datasets', {q: sample}), page.goto(browse.href),
    ]);
    assert.equal(navigation.status(), 200);
    const row = inventory.rows.find(record => record.sample.split(', ').includes(sample));
    assert.ok(row, `${sample} must exist in live inventory`);
    const label = row.sample === row.label ? row.label : `${row.label}, ${row.sample}`;
    const browser = page.locator('[data-full-inventory="mirna"]');
    const [details] = await Promise.all([
        readApi(page, origin, inventoryPath + 'detail', {dataset: row.id}),
        browser.getByRole('button', {name: `Details for ${label}`, exact: true}).click(),
    ]);
    assert.equal(details.id, row.id);
    assert.equal(details.sample, row.sample);
    const pane = browser.locator('.dataset-detail');
    await pane.getByRole('heading', {name: 'Processing and quality evidence', exact: true}).waitFor();
    const catalogUrl = new URL(page.url());
    assert.equal(catalogUrl.searchParams.get('dataset'), row.id);
    return {pane, returnTo: catalogUrl.pathname + catalogUrl.search};
}

async function testCatalogHandoff(page, origin, view) {
    const unrelated = await openDataset(page, origin, 'GSM1243287');
    assert.equal(await unrelated.pane.locator('a[data-focused-analysis]').count(), 0);
    const {pane, returnTo} = await openDataset(page, origin, catalogSample);
    const link = pane.locator('a[data-focused-analysis]');
    await link.waitFor();
    const target = new URL(await link.getAttribute('href'), origin);
    assert.equal(target.origin, origin.origin);
    assert.equal(target.pathname, reviewPath);
    assert.equal(target.searchParams.get('dataset'), catalogRun);
    assert.equal(target.searchParams.get('return'), returnTo);
    const [catalog, profile] = await Promise.all([
        readApi(page, origin, apiPath + 'catalog'), profileFor(page, origin, mainCluster), link.click(),
    ]);
    await checkExpression(view, catalog, profile, {dataset: catalogRun});
    assert.equal(await view.library.inputValue(), catalogRun);
    assert.equal(await view.group.isVisible(), false);
    assert.equal(await page.locator('.back-link').getAttribute('href'), returnTo);
    checkShare(page, {dataset: catalogRun}, returnTo, target.hash);

    await view['matched-link'].waitFor();
    const expanded = new URL(await view['matched-link'].getAttribute('href'), origin);
    assert.equal(expanded.origin, origin.origin);
    assert.equal(expanded.pathname, reviewPath);
    assert.equal(expanded.searchParams.get('group'), 'matched_1');
    assert.equal(expanded.searchParams.get('library'), catalogRun);
    assert.equal(expanded.searchParams.get('cluster'), mainCluster);
    assert.equal(expanded.searchParams.has('dataset'), false);
    const [matchedProfile] = await Promise.all([profileFor(page, origin, mainCluster), view['matched-link'].click()]);
    const state = {cluster: mainCluster, group: 'matched_1', library: catalogRun};
    const results = await checkExpression(view, catalog, matchedProfile, state);
    assert.deepEqual(results.shown.map(entry => entry.run).sort(), ['SRR444043', 'SRR444044']);
    checkShare(page, state, returnTo, expanded.hash);

    const back = page.locator('.back-link');
    assert.equal(await back.getAttribute('href'), returnTo);
    const expectedDataset = new URL(returnTo, origin).searchParams.get('dataset');
    const [restored] = await Promise.all([
        readApi(page, origin, inventoryPath + 'detail', {dataset: expectedDataset}), back.click(),
    ]);
    assert.equal(restored.id, expectedDataset);
    assert.equal(restored.sample, catalogSample);
    assert.equal(new URL(page.url()).pathname + new URL(page.url()).search, returnTo);
    await page.locator('.dataset-detail').getByRole('heading', {name: 'Processing and quality evidence', exact: true}).waitFor();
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
        const live = await loadDirect(page, origin, view, matched);
        assert.deepEqual(live.shown.filter(row => row.count > 0).map(row => [row.run, row.count, row.canonical_reads, row.cpm]),
            [[selectedRun, 1, 3428, 291.715286], [otherPositive, 2, 5757, 347.403161]]);
        assert.equal(live.chart.filter(row => row.zero).length, 2);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
            `Mature microRNA expression overflows at ${width}px`);
        if (width === 1440) {
            await loadDirect(page, origin, view, matched, true);
            await testSearchAndZeros(page, origin, view, live.catalog);
            await testInvalidLinks(page, origin, view);
            await testCatalogHandoff(page, origin, view);
        } else {
            await testFilters(page, view, live);
        }
        assert.deepEqual(errors, []);
        console.log(`${width}px · Mature microRNA expression passed`);
    } finally {
        await context.unrouteAll({behavior: 'ignoreErrors'});
        await context.close();
    }
}

async function verify() {
    const {positionals, values} = parseArgs({
        allowPositionals: true, options: {'private-inventory': {type: 'boolean'}},
    });
    assert.equal(positionals.length, 1, 'Usage: verify_mirna_expression.cjs URL [--private-inventory]');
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
