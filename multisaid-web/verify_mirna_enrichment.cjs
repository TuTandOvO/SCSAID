'use strict';

const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const path = require('node:path');
const {parseArgs} = require('node:util');

const reviewPath = '/review/mirna/';
const apiPath = '/api/review/mirna/';
const indexPath = '/data/mirna-enrichment/target-enrichment-v98.json';
const networkPath = '/data/mirna-targets/target-evidence-v4.json';
const anchor = '#mirna-target-enrichment';
const returnPath = '/assays/mirna/?q=GSM893572&dataset=GSM893572';
const positiveName = 'hsa-miR-29c-3p';
const positiveAlias = 'MIMAT0000681';
const topPathway = 'R-HSA-3000171';
const initial = {cluster: 'h_mirbase_01910', group: 'matched_2', library: 'SRR444048',
    target_mirna: positiveAlias, target_gene: 'ENSG00000108821', enrich_mirna: positiveAlias, enrich_pathway: topPathway};
const population = 697;
const knownOverlap = ['COL1A1 · ENSG00000108821', 'COL3A1 · ENSG00000168542', 'COL4A2 · ENSG00000134871',
    'ITGA6 · ENSG00000091409', 'ITGB1 · ENSG00000150093', 'LAMC2 · ENSG00000058085'];

function urlFor(origin, state) {
    const url = new URL(reviewPath, origin);
    url.search = new URLSearchParams({...state, return: returnPath});
    url.hash = anchor;
    return url;
}

function checkUrl(page, state) {
    const url = new URL(page.url());
    assert.equal(url.pathname, reviewPath);
    assert.equal(url.hash, anchor);
    assert.deepEqual(url.searchParams.getAll('return'), [returnPath]);
    for (const key of ['cluster', 'group', 'library', 'yield', 'target_mirna', 'target_gene',
        'enrich_mirna', 'enrich_pathway', 'enrich_top', 'enrich_filter']) {
        assert.deepEqual(url.searchParams.getAll(key), state[key] === undefined ? [] : [state[key]], key);
    }
}

function viewFor(page) {
    return {
        expression: Object.fromEntries(['result', 'form', 'query', 'feature', 'group', 'yield', 'rows']
            .map(id => [id, page.locator(`#mirna-${id}`)])),
        network: Object.fromEntries(['gene', 'evidence', 'evidence-rows']
            .map(id => [id, page.locator(`#mirna-target-${id}`)])),
        enrichment: Object.fromEntries(['alias', 'top', 'filter', 'plot', 'detail', 'pathway-label', 'pathway-link',
            'metrics', 'overlap', 'content', 'status', 'retry', 'scale', 'summary', 'unmapped', 'unmapped-genes', 'example']
            .map(id => [id, page.locator(`#mirna-enrich-${id}`)])),
        panel: page.locator('#mirna-target-enrichment'),
    };
}

async function responseFor(page, origin, route, query = {}) {
    return page.waitForResponse(response => {
        const url = new URL(response.url());
        return url.origin === origin.origin && url.pathname === route &&
            Object.entries(query).every(([key, value]) => url.searchParams.get(key) === value);
    });
}

async function bodyFor(page, origin, route, query = {}) {
    const response = await responseFor(page, origin, route, query);
    assert.equal(response.status(), 200, response.url());
    return response.body();
}

async function loadProfile(page, origin, view, state, reload = false) {
    const [body, navigation] = await Promise.all([
        bodyFor(page, origin, apiPath + 'profile', {cluster: state.cluster}),
        reload ? page.reload() : page.goto(urlFor(origin, state).href),
    ]);
    const profile = JSON.parse(body);
    assert.equal(navigation.status(), 200);
    assert.equal(profile.id, state.cluster);
    assert.equal(profile.values.length, 18);
    await view.expression.result.waitFor();
    assert.equal(await view.expression.feature.textContent(), profile.name);
    return profile;
}

function verifyReleasedBytes(bytes, options) {
    const verifier = path.join(__dirname, 'mirna', 'verify_enrichment_index.py');
    const args = [verifier, '--enrichment', '-'];
    if (options['source-dir']) {
        const directory = options['source-dir'];
        args.push('--mapping', path.join(directory, 'Ensembl2Reactome_All_Levels.txt'),
            '--pathways', path.join(directory, 'ReactomePathways.txt'));
    }
    const summary = JSON.parse(execFileSync('python3', args, {input: bytes, encoding: 'utf8'}));
    assert.deepEqual([summary.background, summary.family, summary.tested, summary.significantProfiles, summary.verifiedHits],
        [697, 852, 89, 12, 13821]);
    assert.equal(summary.examples['hsa-mir-29c-3p'].top, topPathway);
    assert.equal(summary.examples['hsa-mir-29c-3p'].positivePathways, 30);
}

async function checkAttribution(view) {
    await view.panel.getByRole('heading', {name: 'Enrichment Analysis', exact: true}).waitFor();
    const reactome = view.panel.getByRole('link', {name: 'Reactome v98', exact: true});
    assert.equal(await reactome.getAttribute('href'), 'https://doi.org/10.5281/zenodo.24067822');
    const evidence = view.panel.getByRole('link', {name: 'miRVerified v4', exact: true});
    assert.equal(await evidence.getAttribute('href'), 'https://doi.org/10.5281/zenodo.19744622');
    const method = view.panel.locator('details').filter({hasText: 'Method and background'});
    assert.match(await method.textContent(), /one-sided hypergeometric/i);
    assert.match(await method.textContent(), /Benjamini.*Hochberg.*every eligible pathway.*zero overlap/i);
}

function resultFor(index, name) {
    return index.profiles[name.toLowerCase()];
}

function plotted(view) {
    return view.enrichment.plot.locator('button[data-mirna-enrich-pathway]');
}

async function checkPlot(view, index, record, {top = 10, significant = false, picked} = {}) {
    await view.enrichment.content.waitFor();
    assert.equal(await view.enrichment.top.inputValue(), String(top));
    assert.equal(await view.enrichment.filter.inputValue(), significant ? 'significant' : 'all');
    const rows = (significant ? record.results.filter(result => result.q < 0.05) : record.results).slice(0, top);
    const bars = await plotted(view).evaluateAll(buttons => buttons.map(button => ({
        id: button.dataset.mirnaEnrichPathway, pressed: button.getAttribute('aria-pressed'),
        width: button.querySelector('.mirna-enrich-fill').style.getPropertyValue('--mirna-enrich-width'),
        label: button.getAttribute('aria-label'),
    })));
    assert.deepEqual(bars.map(bar => bar.id), rows.map(row => row.pathway));
    const maximum = Math.max(1, ...record.results.map(row => -Math.log10(row.q)));
    for (const [i, bar] of bars.entries()) {
        const row = rows[i];
        const pathway = index.pathways[row.pathway];
        assert.equal(bar.pressed, String(row.pathway === picked));
        assert.match(bar.width, /%$/);
        assert.ok(Math.abs(parseFloat(bar.width) - 100 * -Math.log10(row.q) / maximum) < 1e-8);
        assert.ok(bar.label.includes(pathway.name) && bar.label.includes(`${row.overlap.length} of ${pathway.size}`) &&
            bar.label.includes(String(row.q)));
    }
    assert.match(await view.enrichment.scale.textContent(), /−log₁₀\(FDR\)/);
}

async function checkDetail(view, index, record, pathwayId) {
    const row = record.results.find(result => result.pathway === pathwayId);
    const pathway = index.pathways[pathwayId];
    await view.enrichment.detail.waitFor();
    assert.equal(await view.enrichment['pathway-label'].textContent(), pathway.name);
    assert.equal(await view.enrichment['pathway-link'].getAttribute('href'), `https://reactome.org/content/detail/${pathwayId}`);
    const details = await view.enrichment.metrics.locator('[data-mirna-enrich-metric]').evaluateAll(elements =>
        Object.fromEntries(elements.map(element => [element.dataset.mirnaEnrichMetric,
            {text: element.textContent.trim(), exact: element.dataset.exactValue}])));
    const facts = Object.fromEntries(Object.entries(details).map(([key, value]) => [key, value.exact ?? value.text]));
    const expected = record.mappedTargets * pathway.size / population;
    const round = number => new Intl.NumberFormat('en-US', {maximumFractionDigits: 3}).format(number);
    assert.deepEqual(facts, {
        'raw-p': String(row.p), fdr: String(row.q), overlap: `${row.overlap.length} of ${pathway.size}`,
        'pathway-size': String(pathway.size), 'mapped-targets': String(record.mappedTargets), background: String(population),
        expected: round(expected), fold: `${round(row.overlap.length / expected)}×`,
    });
    for (const [key, truth] of [['raw-p', row.p], ['fdr', row.q]]) {
        assert.equal(details[key].exact, String(truth));
        assert.ok(Math.abs(Number(details[key].text.replaceAll(',', '')) - truth) / truth < 0.000006,
            `${key} must remain numerically accurate at display precision`);
    }
    assert.deepEqual(await view.enrichment.overlap.locator('li').allTextContents(),
        row.overlap.map(gene => `${gene.symbol} · ${gene.id}`));
}

async function checkPositive(page, view, index) {
    const record = resultFor(index, positiveName);
    assert.deepEqual([record.totalTargets, record.mappedTargets, record.results.length, record.results.filter(row => row.q < 0.05).length],
        [13, 13, 264, 30]);
    assert.deepEqual(record.results[0].overlap.map(gene => `${gene.symbol} · ${gene.id}`), knownOverlap);
    assert.equal(record.results[0].p, 1.237412174653318e-7);
    assert.equal(record.results[0].q, 0.0001054275172804627);
    await checkAttribution(view);
    await checkPlot(view, index, record, {picked: topPathway});
    await checkDetail(view, index, record, topPathway);
    assert.equal(await view.enrichment.alias.inputValue(), positiveAlias);
    assert.match(await view.enrichment.summary.textContent(), /13 of 13.*697.*852/);
    checkUrl(page, initial);
    return record;
}

async function checkControlsIsolated(page, view, index, record) {
    const requests = [];
    const recordRequest = request => {
        if ([indexPath, networkPath, apiPath + 'profile'].includes(new URL(request.url()).pathname)) requests.push(request.url());
    };
    page.on('request', recordRequest);
    try {
        await view.network.evidence.waitFor();
        const scale = await view.enrichment.scale.textContent();
        const targetSite = await view.network['evidence-rows'].textContent();
        const originalRows = await view.expression.rows.locator('tr[data-mirna-run]').count();
        const second = record.results[1].pathway;
        await view.enrichment.plot.locator(`button[data-mirna-enrich-pathway="${second}"]`).click();
        await checkDetail(view, index, record, second);
        let state = {...initial, enrich_pathway: second};
        checkUrl(page, state);
        assert.equal(await view.network['evidence-rows'].textContent(), targetSite);
        assert.equal(await view.expression.rows.locator('tr[data-mirna-run]').count(), originalRows);
        await view.enrichment.top.selectOption('30');
        await view.enrichment.filter.selectOption('significant');
        await checkPlot(view, index, record, {top: 30, significant: true, picked: second});
        state = {...state, enrich_top: '30', enrich_filter: 'significant'};
        checkUrl(page, state);

        const distant = record.results.filter(row => row.q < 0.05)[22].pathway;
        await view.enrichment.plot.locator(`button[data-mirna-enrich-pathway="${distant}"]`).click();
        await checkDetail(view, index, record, distant);
        checkUrl(page, {...state, enrich_pathway: distant});
        await view.enrichment.top.selectOption('10');
        await checkPlot(view, index, record, {significant: true, picked: topPathway});
        state = {...state, enrich_top: undefined, enrich_pathway: topPathway};
        checkUrl(page, state);

        await view.network.gene.selectOption('ENSG00000134871');
        state.target_gene = 'ENSG00000134871';
        checkUrl(page, state);
        await view.expression.group.selectOption('matched_3');
        await view.expression.yield.selectOption('clears_threshold');
        await checkDetail(view, index, record, topPathway);
        assert.equal(await view.enrichment.scale.textContent(), scale);
        assert.equal(await view.network.gene.inputValue(), state.target_gene);
        assert.deepEqual(await view.expression.rows.locator('tr[data-mirna-run]').evaluateAll(rows =>
            rows.map(row => row.dataset.mirnaRun)), ['SRR444059']);
        checkUrl(page, {...state, group: 'matched_3', yield: 'clears_threshold', library: undefined});
        assert.deepEqual(requests, [], 'UI selection and independent views must reuse the loaded artifacts and profile');
    } finally {
        page.off('request', recordRequest);
    }
}

async function checkNoSignificant(page, origin, view, index) {
    const state = {cluster: 'h_mirbase_02395'};
    const profile = await loadProfile(page, origin, view, state);
    const record = resultFor(index, 'hsa-miR-34a-5p');
    assert.equal(profile.name, 'hsa-miR-34a-5p');
    assert.deepEqual([record.mappedTargets, record.totalTargets], [29, 34]);
    assert.equal(record.results[0].pathway, 'R-HSA-9856651');
    assert.equal(record.results[0].q, 0.05621939023613406);
    await checkPlot(view, index, record, {picked: record.results[0].pathway});
    await checkDetail(view, index, record, record.results[0].pathway);
    checkUrl(page, state);
    await view.enrichment.unmapped.locator('summary').click();
    assert.deepEqual(await view.enrichment['unmapped-genes'].locator('li').allTextContents(),
        record.unmappedGenes.map(gene => `${gene.symbol} · ${gene.id}`));
    await view.enrichment.filter.selectOption('significant');
    await view.enrichment.status.filter({hasText: /no pathways meet FDR/i}).waitFor();
    await checkPlot(view, index, record, {significant: true});
    assert.equal(await view.enrichment.detail.isVisible(), false);
    assert.equal(await view.enrichment.retry.isVisible(), false);
    assert.equal(await view.expression.result.isVisible(), true);
    const accession = profile.aliases.find(alias => alias.name === profile.name).accession;
    checkUrl(page, {...state, enrich_mirna: accession, enrich_filter: 'significant'});
    await view.enrichment.filter.selectOption('all');
    await checkDetail(view, index, record, record.results[0].pathway);
}

async function checkInsufficient(view, mapped) {
    await view.enrichment.status.filter({hasText: /at least 5 mapped target genes/i}).waitFor();
    assert.match(await view.enrichment.summary.textContent(), new RegExp(`${mapped} of ${mapped}.*697.*852`));
    assert.equal(await view.enrichment.content.isVisible(), false);
    assert.equal(await view.enrichment.retry.isVisible(), false);
    assert.equal(await view.enrichment.detail.isVisible(), false);
    assert.equal(await plotted(view).count(), 0);
    await view.enrichment.example.waitFor();
    assert.equal(await view.expression.result.isVisible(), true);
}

async function checkSmallOrUnindexed(page, origin, view) {
    await loadProfile(page, origin, view, {cluster: 'h_mirbase_02621'});
    await checkInsufficient(view, 3);
    const example = new URL(await view.enrichment.example.getAttribute('href'), origin);
    assert.equal(example.pathname, reviewPath);
    assert.equal(example.searchParams.get('cluster'), initial.cluster);
    assert.equal(example.searchParams.get('enrich_pathway'), topPathway);

    const state = {cluster: 'h_mirbase_00268', enrich_mirna: 'MIMAT0000232',
        target_mirna: 'MIMAT0000232', target_gene: 'ENSG00000105976'};
    await loadProfile(page, origin, view, state);
    await checkInsufficient(view, 4);
    await view.network.evidence.waitFor();
    assert.equal(await view.network.gene.inputValue(), state.target_gene);
    await view.enrichment.alias.selectOption('MIMAT0004563');
    await checkInsufficient(view, 1);
    assert.equal(await view.network.gene.inputValue(), state.target_gene);
    checkUrl(page, {...state, enrich_mirna: 'MIMAT0004563'});

    await loadProfile(page, origin, view, {cluster: 'h_mirbase_01518'});
    await view.enrichment.status.filter({hasText: /no indexed enrichment input/i}).waitFor();
    assert.equal(await view.enrichment.content.isVisible(), false);
    assert.equal(await view.enrichment.retry.isVisible(), false);
    assert.equal(await view.expression.result.isVisible(), true);
}

async function checkInvalidAndRetry(page, origin, view, index) {
    for (const state of [
        {cluster: initial.cluster, enrich_pathway: topPathway},
        {...initial, enrich_mirna: 'MIMAT0000268'},
        {...initial, enrich_top: '99'},
        {cluster: 'h_mirbase_02395', enrich_mirna: 'MIMAT0000255', enrich_pathway: 'R-HSA-9856651', enrich_filter: 'significant'},
    ]) {
        await loadProfile(page, origin, view, state);
        await view.enrichment.status.filter({hasText: /enrichment link is invalid/i}).waitFor();
        assert.equal(await view.enrichment.content.isVisible(), false);
        assert.equal(await view.enrichment.detail.isVisible(), false);
        assert.equal(await plotted(view).count(), 0);
    }

    const route = new URL(indexPath, origin).href;
    let attempts = 0;
    await page.route(route, handler => {
        attempts += 1;
        return attempts === 1 ? handler.fulfill({status: 503, json: {error: 'Temporary verifier outage'}}) : handler.fallback();
    });
    try {
        await loadProfile(page, origin, view, initial);
        await view.enrichment.status.filter({hasText: /enrichment is temporarily unavailable/i}).waitFor();
        await view.enrichment.retry.waitFor();
        assert.equal(await view.enrichment.content.isVisible(), false);
        assert.equal(await view.expression.result.isVisible(), true);
        await view.network.evidence.waitFor();
        await Promise.all([bodyFor(page, origin, indexPath), view.enrichment.retry.click()]);
        await checkPositive(page, view, index);
        assert.equal(await view.enrichment.retry.isVisible(), false);
        assert.equal(attempts, 2);
    } finally {
        await page.unroute(route);
    }
}

async function checkViewport(browser, origin, options, width, height) {
    const context = await browser.newContext({viewport: {width, height}, locale: 'en-US'});
    try {
        if (options['private-inventory']) {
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
        const [bytes, profile] = await Promise.all([bodyFor(page, origin, indexPath), loadProfile(page, origin, view, initial)]);
        assert.equal(profile.name, positiveName);
        assert.ok(profile.aliases.some(alias => alias.accession === positiveAlias && alias.name === positiveName));
        const index = JSON.parse(bytes);
        assert.deepEqual([index.source.version, index.summary.backgroundGenes, index.summary.testedPathways], [98, 697, 852]);
        if (width === 1440) verifyReleasedBytes(bytes, options);
        const record = await checkPositive(page, view, index);
        await loadProfile(page, origin, view, initial, true);
        await checkPositive(page, view, index);
        await checkControlsIsolated(page, view, index, record);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
            `MicroRNA target enrichment overflows at ${width}px`);
        if (width === 1440) {
            await checkNoSignificant(page, origin, view, index);
            await checkSmallOrUnindexed(page, origin, view);
            await checkInvalidAndRetry(page, origin, view, index);
        }
        assert.deepEqual(errors, []);
        console.log(`${width}px · Reactome target enrichment passed`);
    } finally {
        await context.unrouteAll({behavior: 'ignoreErrors'});
        await context.close();
    }
}

async function verify() {
    const {positionals, values} = parseArgs({allowPositionals: true,
        options: {'source-dir': {type: 'string'}, 'private-inventory': {type: 'boolean'}},
    });
    assert.equal(positionals.length, 1, 'Usage: verify_mirna_enrichment.cjs URL [--source-dir DIR] [--private-inventory]');
    const origin = new URL(positionals[0]);
    assert.equal(origin.hostname, '127.0.0.1', 'Use the loopback preview');
    const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
    const browser = await chromium.launch({executablePath: process.env.CHROME_PATH || undefined, headless: true});
    try {
        for (const [width, height] of [[1440, 1120], [320, 760]]) {
            await checkViewport(browser, origin, values, width, height);
        }
    } finally {
        await browser.close();
    }
}

verify().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
