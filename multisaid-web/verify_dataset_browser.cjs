'use strict';

const assert = require('node:assert/strict');
const {parseArgs} = require('node:util');
const {verifyAtacCatalog} = require('./verify_atac_samples.cjs');
const {verifyWgbsCatalog} = require('./verify_wgbs_samples.cjs');

const assays = {
    atac: {
        path: 'accessibility', collection: 'libraries', id: 'accession', example: 'GSM9338165',
        selector: '#library', status: '#results-status', result: '#review-results',
        endpoint: 'interval', argument: 'library', metric: 'Retained nuclei',
    },
    spatial: {
        path: 'spatial', collection: 'slides', id: 'sample', example: 'SSC10',
        selector: '#spatial-slide', status: '#spatial-status', result: '#spatial-result',
        endpoint: 'expression', argument: 'slide', metric: 'Retained spots',
    },
    wgbs: {
        path: 'methylation', collection: 'libraries', id: 'sample', example: 'GSM7295278',
        selector: '#wgbs-sample', status: '#wgbs-status', result: '#wgbs-result',
        endpoint: 'bins', argument: 'sample', metric: 'Minimum CpG coverage (calls)',
    },
    mirna: {
        path: 'mirna', collection: 'libraries', id: 'run', example: 'SRR444045',
        selector: '#mirna-library', status: '#mirna-status', result: '#mirna-result',
        endpoint: 'profile', metric: 'Exact-canonical reads',
    },
    chromatin: {
        path: 'chromatin', collection: 'experiments', id: 'id', example: 'GSM9058786',
        selector: '#chromatin-experiment', status: '#chromatin-status', result: '#chromatin-result',
        endpoint: 'interval', argument: 'experiment', metric: 'Archived peak count',
    },
};

const retainedInventory = {
    atac: {total: 66, sample: 'GSM9338165'},
    spatial: {total: 406, sample: 'SSC10', study: 'GSE312129'},
    wgbs: {total: 26, sample: 'GSM7295278'},
    mirna: {total: 741, sample: 'GSM1243287', hasReviewer: false},
    chromatin: {total: 324, sample: 'GSM9058786'},
};

function resultRoute(assay, endpoint) {
    return `/api/review/${assay}/${endpoint}`;
}

async function checkWidth(page, width) {
    const {viewport, documentWidth} = await page.evaluate(() => ({
        viewport: window.innerWidth,
        documentWidth: document.documentElement.scrollWidth,
    }));
    assert.equal(viewport, width);
    assert.ok(documentWidth <= width, `${page.url()} overflows at ${width}px (${documentWidth}px)`);
}

async function loadCatalog(page, origin, assay, config) {
    const path = resultRoute(assay, 'catalog');
    const [response, navigation] = await Promise.all([
        page.waitForResponse(response => new URL(response.url()).pathname === path),
        page.goto(new URL(`/assays/${config.path}/`, origin).href),
    ]);
    assert.equal(navigation.status(), 200);
    assert.equal(response.status(), 200);
    return response.json();
}

async function openDataset(page, origin, assay, config, width) {
    const catalog = await loadCatalog(page, origin, assay, config);
    const records = catalog[config.collection];
    const record = records.find(record => assay === 'chromatin'
        ? record.replicates.includes(config.example) : record[config.id] === config.example);
    assert.ok(record, `${config.example} is absent from the ${assay} API catalog`);
    const id = record[config.id];
    const browser = page.locator(`[data-dataset-browser="${assay}"]`);
    const search = browser.getByRole('searchbox', {name: 'Search datasets'});
    const rows = browser.locator('.dataset-table tbody tr');
    const headers = () => rows.evaluateAll(items => items.map(row => row.dataset.datasetId).filter(Boolean));
    const reset = browser.getByRole('button', {name: 'Reset', exact: true});
    const next = browser.locator('.dataset-next');
    const previous = browser.locator('.dataset-previous');

    await rows.first().waitFor({state: 'visible'});
    const firstPage = await headers();
    assert.deepEqual(firstPage, records.slice(0, 12).map(record => record[config.id]));
    assert.equal(await previous.isDisabled(), true);
    if (records.length > firstPage.length) {
        await next.click();
        assert.deepEqual(await headers(), records.slice(12, 24).map(record => record[config.id]));
        await previous.click();
        assert.deepEqual(await headers(), firstPage);
    }
    if (assay === 'chromatin') {
        await browser.getByLabel('Species', {exact: true}).selectOption('Mouse');
        assert.deepEqual(await headers(), records.filter(record => record.species === 'mouse').slice(0, 12).map(record => record.id));
        await reset.click();
    }

    await search.fill(config.example);
    const button = browser.getByRole('button', {name: `Details for ${id}`, exact: true});
    await button.click();
    const details = browser.locator('.dataset-detail');
    const heading = details.locator('.dataset-detail-header h3');
    await heading.waitFor({state: 'visible'});
    assert.equal(await button.getAttribute('aria-expanded'), 'true');
    assert.equal(await heading.evaluate(node => node === document.activeElement), true);
    const facts = await details.locator('dl > div').evaluateAll(items => Object.fromEntries(
        items.map(item => [item.querySelector('dt').textContent, item.querySelector('dd').textContent]),
    ));
    const expectedStudy = record.study || catalog.study;
    assert.equal(facts.Study, expectedStudy);
    if (assay === 'chromatin') {
        assert.equal(facts['Experiment ID'], id);
        assert.ok((await heading.textContent()).startsWith(record.target));
    } else {
        assert.equal(await heading.textContent(), id);
    }
    assert.ok(facts[config.metric] && facts[config.metric] !== 'Unavailable', `${id} lacks ${config.metric}`);
    const source = new URL(await details.getByRole('link', {name: 'Study in GEO'}).getAttribute('href'));
    assert.equal(source.hostname, 'www.ncbi.nlm.nih.gov');
    assert.equal(source.searchParams.get('acc'), expectedStudy);
    const destination = details.locator('.dataset-review-link');
    const reviewUrl = new URL(await destination.getAttribute('href'), origin);
    assert.equal(reviewUrl.pathname, `/review/${assay}/`);
    assert.deepEqual([...reviewUrl.searchParams], [['dataset', id]]);
    await checkWidth(page, width);

    await search.fill('no-dataset-matches-this-test-string');
    await browser.getByText('No datasets match these filters.').waitFor({state: 'visible'});
    assert.equal(await details.isVisible(), false);
    assert.equal(await next.isDisabled(), true);
    await reset.click();
    assert.equal(await search.inputValue(), '');
    assert.deepEqual(await headers(), firstPage);

    await search.fill(config.example);
    await button.click();
    const [result] = await Promise.all([
        page.waitForResponse(response => new URL(response.url()).pathname === resultRoute(assay, config.endpoint)),
        destination.click(),
    ]);
    assert.equal(page.url(), reviewUrl.href);
    assert.equal(result.status(), 200);
    if (config.argument) {
        assert.equal(new URL(result.url()).searchParams.get(config.argument), id);
    }
    await page.locator(config.result).waitFor({state: 'visible'});
    assert.equal(await page.locator(config.selector).inputValue(), id);
    if (assay === 'mirna') {
        assert.deepEqual(await page.locator('#mirna-rows tr th a').allTextContents(), [id]);
    }
    if (width === 1440 && ['atac', 'wgbs', 'chromatin'].includes(assay)) {
        const controls = page.getByRole('group', {name: 'Genome navigation'});
        const before = new URL(result.url()).searchParams;
        const [zoomed] = await Promise.all([
            page.waitForResponse(response => new URL(response.url()).pathname === resultRoute(assay, config.endpoint)),
            controls.getByRole('button', {name: 'Zoom in', exact: true}).click(),
        ]);
        assert.equal(zoomed.status(), 200);
        const after = new URL(zoomed.url()).searchParams;
        assert.equal(after.get(config.argument), id);
        assert.equal(after.get('chrom'), before.get('chrom'));
        const span = params => Number(params.get('end')) - Number(params.get('start'));
        assert.ok(span(after) > 0 && span(after) < span(before), `${assay} zoom did not narrow the locus`);
    }
    await checkWidth(page, width);
    return reviewUrl;
}

async function verifyUnavailable(page, assay, config, reviewUrl, width) {
    const id = reviewUrl.searchParams.get('dataset');
    for (const invalid of [['missing-dataset-test'], [''], [id, id]]) {
        const url = new URL(reviewUrl.pathname, reviewUrl);
        for (const value of invalid) url.searchParams.append('dataset', value);
        const dataRequests = [];
        const trackRequest = request => {
            const route = new URL(request.url()).pathname;
            if (route.startsWith(`/api/review/${assay}/`) && route !== resultRoute(assay, 'catalog')) {
                dataRequests.push(route);
            }
        };
        page.on('request', trackRequest);
        try {
            assert.equal((await page.goto(url.href)).status(), 200);
            await page.waitForFunction(selector => /requested .* dataset is unavailable/i.test(
                document.querySelector(selector)?.textContent || ''),
            config.status);
            assert.equal(await page.locator(config.result).isVisible(), false);
            assert.deepEqual(dataRequests, []);
            await checkWidth(page, width);
        } finally {
            page.off('request', trackRequest);
        }
    }
}

async function verifyPublic(page, origin, width) {
    for (const [assay, {path}] of Object.entries(assays)) {
        const response = await page.goto(new URL(`/assays/${path}/`, origin).href);
        assert.equal(response.status(), 200);
        assert.equal(await page.locator('[data-dataset-browser], [href^="/review/"]').count(), 0);
        assert.equal((await page.request.get(new URL(`/review/${assay}/`, origin).href)).status(), 404);
        assert.equal((await page.request.get(new URL(resultRoute(assay, 'catalog'), origin).href)).status(), 404);
        await checkWidth(page, width);
    }
}

async function checkInventoryTools(detail, details, responseFor, requests) {
    const hasAnalyses = Boolean(details.review_url || details.tools.some(tool => tool.kind !== 'table'));
    const hasEvidence = details.tools.some(tool => tool.kind === 'table');
    assert.equal(await detail.getByRole('heading', {name: 'Available analyses', exact: true}).count(),
        Number(hasAnalyses));
    assert.equal(await detail.getByRole('heading', {name: 'Supporting evidence', exact: true}).count(),
        Number(hasEvidence));
    assert.equal(await detail.locator('.inventory-panel').count(), details.tools.length);
    assert.equal(await detail.locator('.inventory-panel[open]').count(), 0, 'Tools must start collapsed');
    assert.deepEqual(requests, [], 'Opening Details must not start a tool query');

    for (const tool of details.tools) {
        const panel = detail.locator('.inventory-panel').filter({hasText: tool.title});
        const summary = panel.locator('summary').filter({hasText: tool.title});
        const result = await responseFor(() => summary.click(), 'query',
            params => params.get('dataset') === details.id && params.get('tool') === tool.id);
        assert.deepEqual(result.columns, tool.columns);
        assert.equal(result.offset, 0);
        assert.ok(result.rows.length, `${tool.title} returned no rows for ${details.id}`);
        await panel.locator('.dataset-table tbody tr').first().waitFor({state: 'visible'});
    }
    assert.deepEqual(requests, details.tools.map(tool => [details.id, tool.id]));
}

async function checkSpatialBrowse(page, catalog, search, width) {
    const navigation = page.getByRole('navigation', {name: 'Main navigation', exact: true});
    const menu = page.locator('details#inventory-menu-toggle');
    if (width <= 780) {
        const toggle = menu.locator(':scope > summary');
        assert.equal(await menu.evaluate(element => element.open), false);
        assert.equal(await navigation.isVisible(), false);
        await toggle.click();
        await navigation.waitFor();
        assert.equal(await menu.evaluate(element => element.open), true);
        await toggle.click();
        assert.equal(await navigation.isVisible(), false);
    } else {
        await navigation.waitFor();
        assert.equal(await menu.isVisible(), false);
    }

    const filters = catalog.getByRole('form', {name: 'Filter processed datasets', exact: true});
    const table = catalog.getByRole('region', {name: 'Processed datasets', exact: true});
    const pager = catalog.getByRole('navigation', {name: 'Dataset pages', exact: true});
    await pager.getByText('1–25 of 406', {exact: true}).waitFor();
    assert.equal(await catalog.locator('.dataset-catalog').count(), 1);
    assert.equal(await table.locator('tbody tr').count(), 25);
    assert.ok(await filters.getByRole('button', {name: 'Clear filters', exact: true}).isVisible());
    assert.ok(await pager.getByRole('button', {name: 'Previous', exact: true}).isDisabled());
    assert.ok(await pager.getByRole('button', {name: 'Next', exact: true}).isEnabled());

    const [panelBox, filterBox, tableBox, pagerBox] = await Promise.all(
        [catalog, filters, table, pager].map(locator => locator.boundingBox()),
    );
    assert.ok(panelBox && filterBox && tableBox && pagerBox, 'Spatial catalog, filters, table and pager must be visible');
    assert.ok(panelBox.width >= width * 0.88, 'Spatial catalog must occupy the main content width');
    assert.ok(Math.abs(panelBox.x + panelBox.width / 2 - width / 2) <= 2, 'Spatial catalog must be centered');
    assert.ok(filterBox.y + filterBox.height <= tableBox.y + 1, 'Filters must sit above the dataset table');
    assert.ok(tableBox.y + tableBox.height <= pagerBox.y + 1, 'The pager must sit below the dataset table');
    await checkWidth(page, width);
    assert.equal(await search.isVisible(), false);
    await page.locator('#inventory-find-dataset').click();
    assert.ok(await search.evaluate(element => element === document.activeElement));
}

async function openInventoryDataset(page, origin, assay, config, width, privateInventory,
    {total, sample, study, hasReviewer = true} = retainedInventory[assay]) {
    const inventoryPath = `/api/inventory/${assay}/`;
    async function responseFor(action, endpoint, predicate = () => true) {
        const [response] = await Promise.all([
            page.waitForResponse(response => {
                const url = new URL(response.url());
                return url.pathname === inventoryPath + endpoint && predicate(url.searchParams);
            }),
            action(),
        ]);
        assert.equal(response.status(), 200, response.url());
        return response.json();
    }
    const catalog = await responseFor(() => page.goto(new URL(`/assays/${config.path}/`, origin).href,
        {waitUntil: 'domcontentloaded'}), 'datasets');
    const release = await page.locator('body').getAttribute('data-release');
    assert.equal(release, privateInventory ? null : 'public-data');
    assert.equal(catalog.total, total);
    assert.equal(catalog.rows.length, 25);
    const browser = page.locator(`[data-full-inventory="${assay}"]`);
    const search = browser.getByRole('searchbox', {name: 'Search datasets', includeHidden: true});
    const studyFilter = browser.getByLabel('Study', {exact: true});
    if (assay === 'spatial' && sample === retainedInventory.spatial.sample) {
        await checkSpatialBrowse(page, browser, search, width);
    } else {
        await page.locator('#inventory-find-dataset').click();
    }
    const matches = await responseFor(() => search.fill(sample), 'datasets',
        params => params.get('q') === sample);
    const row = matches.rows.find(item => item.sample.split(', ').includes(sample) &&
        (!study || item.study === study));
    assert.ok(row, `${sample} is absent from the ${assay} inventory`);
    const filtered = await responseFor(() => studyFilter.selectOption(row.study), 'datasets',
        params => params.get('q') === sample && params.get('study') === row.study);
    assert.ok(filtered.rows.some(item => item.id === row.id));
    const label = row.sample === row.label ? row.label : `${row.label}, ${row.sample}`;
    const dataset = browser.locator('.dataset-catalog .dataset-table tbody tr')
        .filter({has: page.getByText(row.study, {exact: true})});
    const trigger = dataset.getByRole('button', {name: `Details for ${label}`, exact: true, includeHidden: true});
    const detail = browser.locator('.dataset-detail');
    const queryRequests = [];
    const observeQueries = request => {
        const url = new URL(request.url());
        if (url.pathname === inventoryPath + 'query') {
            queryRequests.push([url.searchParams.get('dataset'), url.searchParams.get('tool')]);
        }
    };
    let details;
    page.on('request', observeQueries);
    try {
        details = await responseFor(() => trigger.click(), 'detail',
            params => params.get('dataset') === row.id);
        assert.equal(details.id, row.id);
        assert.equal(details.sample, row.sample);
        assert.equal(details.study, row.study);
        assert.equal(Boolean(details.review_url), hasReviewer);
        await detail.getByRole('heading', {name: 'Processing and quality evidence', exact: true}).waitFor();
        assert.equal(await search.isVisible(), false);
        assert.equal(await detail.getByRole('heading', {level: 1}).textContent(), details.label);
        await detail.getByText(row.id, {exact: true}).first().waitFor();
        await detail.getByText(row.sample, {exact: true}).first().waitFor();
        await checkInventoryTools(detail, details, responseFor, queryRequests);
    } finally {
        page.off('request', observeQueries);
    }
    await checkWidth(page, width);
    const catalogUrl = new URL(page.url());
    assert.equal(catalogUrl.searchParams.get('dataset'), row.id);
    assert.equal(catalogUrl.searchParams.get('q'), sample);
    assert.equal(catalogUrl.searchParams.get('study'), row.study);

    if (row.study === 'E-MTAB-13084') {
        const arrayExpress = detail.getByRole('link', {name: 'Study in ArrayExpress', exact: true});
        await arrayExpress.waitFor();
        assert.equal(await arrayExpress.getAttribute('href'),
            'https://www.ebi.ac.uk/biostudies/arrayexpress/studies/E-MTAB-13084');
    } else if (row.study === 'S-BIAD2376') {
        const archive = detail.getByRole('link', {name: 'Study in BioImage Archive', exact: true});
        await archive.waitFor();
        assert.equal(await archive.getAttribute('href'),
            'https://www.ebi.ac.uk/biostudies/bioimages/studies/S-BIAD2376');
    }
    const reviewer = detail.locator('a[data-focused-analysis]');
    if (!hasReviewer) {
        assert.equal(await reviewer.count(), 0);
        assert.equal(await detail.locator('a[href^="/review/"]').count(), 0);
        if (assay === 'mirna') {
            assert.ok(details.tools.some(tool => tool.id === 'run_qc'), 'Expected miRNA run QC evidence');
        }
        return;
    }
    const target = new URL(details.review_url, origin);
    assert.equal(target.origin, origin.origin);
    assert.equal(target.pathname, `/review/${assay}/`);
    const selected = target.searchParams.get('dataset');
    assert.ok(selected === row.id || row.sample.split(', ').includes(selected));
    target.searchParams.set('return', catalogUrl.pathname + catalogUrl.search);
    assert.equal(new URL(await reviewer.getAttribute('href'), origin).href, target.href);
    const image = assay === 'spatial' ? page.waitForResponse(response => {
        const url = new URL(response.url());
        return url.pathname === resultRoute(assay, 'histology') && url.searchParams.get('slide') === selected;
    }) : null;
    const [result, , histology] = await Promise.all([
        page.waitForResponse(response => new URL(response.url()).pathname === resultRoute(assay, config.endpoint)),
        reviewer.click(),
        image,
    ]);
    assert.equal(result.status(), 200);
    assert.equal(page.url(), target.href);
    if (config.argument) assert.equal(new URL(result.url()).searchParams.get(config.argument), selected);
    await page.locator(config.result).waitFor({state: 'visible'});
    assert.equal(await page.locator(config.selector).inputValue(), selected);
    if (assay === 'spatial') {
        assert.equal(histology.status(), 200);
        assert.match(histology.headers()['content-type'], /^image\//);
        assert.equal(await histology.finished(), null);
        const spot = page.locator('#spatial-spot');
        const value = await spot.locator('option').nth(1).getAttribute('value');
        await spot.selectOption(value);
        assert.ok(await page.locator('#spatial-spot-details').getByText('Gene UMI', {exact: true}).isVisible());
    }
    await checkWidth(page, width);

    const back = page.locator('.back-link');
    assert.equal(new URL(await back.getAttribute('href'), origin).href, catalogUrl.href);
    const restored = await responseFor(() => back.click(), 'detail',
        params => params.get('dataset') === row.id);
    assert.equal(restored.id, row.id);
    assert.equal(restored.sample, row.sample);
    assert.equal(page.url(), catalogUrl.href);
    await detail.getByText(row.id, {exact: true}).first().waitFor();
    assert.equal(await search.inputValue(), sample);
    assert.equal(await studyFilter.inputValue(), row.study);
    assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
    assert.equal(await detail.locator('.inventory-panel[open]').count(), 0);
    await checkWidth(page, width);
}

async function verifyMirnaBrowse(page, origin, width) {
    const sample = 'GSM1243287';
    const path = new URL('/assays/mirna/', origin);
    await page.goto(path.href);
    const catalog = page.locator('[data-mirna-catalog]');
    await catalog.getByRole('heading', {name: 'Browse microRNA Datasets'}).waitFor();
    const rows = catalog.locator('tbody tr');
    assert.equal(await rows.count(), 10);
    const firstSample = await rows.first().locator('.cell-id').textContent();
    assert.equal(await catalog.locator('#page-total').textContent(), 'of 75');
    if (width > 639) {
        const sort = catalog.getByRole('button', {name: /Dataset ID/});
        await sort.click();
        assert.notEqual(await rows.first().locator('.cell-id').textContent(), firstSample);
        await sort.click();
        assert.equal(await rows.first().locator('.cell-id').textContent(), firstSample);
    }
    await catalog.getByRole('button', {name: /Next/}).click();
    assert.notEqual(await rows.first().locator('.cell-id').textContent(), firstSample);
    await catalog.getByRole('button', {name: /Previous/}).click();
    assert.equal(await rows.first().locator('.cell-id').textContent(), firstSample);
    await catalog.getByLabel('Species', {exact: true}).selectOption('mouse');
    assert.ok((await rows.locator('.species-badge').allTextContents()).every(value => value === 'Mouse'));
    await catalog.getByRole('button', {name: 'Clear Filters'}).click();
    const condition = 'primary cutaneous diffuse large B-cell lymphoma, leg type';
    const tissue = 'skin tumor (lymphoma)';
    await catalog.getByLabel('Condition', {exact: true}).selectOption(condition);
    await catalog.getByLabel('Tissue', {exact: true}).selectOption(tissue);
    await page.locator('#inventory-find-dataset').click();
    await catalog.getByRole('searchbox').fill(sample);
    assert.equal(await rows.count(), 1);
    const row = rows.first();
    assert.equal(await row.locator('[data-label="Condition"]').innerText(), condition);
    assert.equal(await row.locator('[data-label="Tissue"]').innerText(), tissue);
    const link = catalog.locator('#view-selected');
    assert.equal(await link.getAttribute('aria-disabled'), 'true');
    await row.getByRole('checkbox').check();
    assert.equal(await link.getAttribute('href'), await row.getByRole('link').getAttribute('href'));
    await checkWidth(page, width);

    const [response] = await Promise.all([
        page.waitForResponse(r => {
            const u = new URL(r.url());
            return u.pathname === '/api/inventory/mirna/detail' && u.searchParams.get('dataset') === sample;
        }),
        link.click(),
    ]);
    assert.equal(response.status(), 200);
    const details = await response.json();
    assert.equal(details.study, 'GSE51359');
    assert.equal(details.metrics['Public review'], 'HOLD');
    for (const id of ['overview', 'expression', 'enrichment', 'network']) {
        await page.locator('#' + id).waitFor({state: 'attached'});
    }
    assert.equal(new URL(page.url()).searchParams.get('dataset'), sample);
    await checkWidth(page, width);
    await page.goBack();
    await catalog.getByLabel('Tissue', {exact: true}).waitFor();
    assert.equal(await catalog.getByLabel('Tissue', {exact: true}).inputValue(), tissue);
    assert.equal(await catalog.getByRole('searchbox').inputValue(), sample);
}

async function verifyChromatinBrowse(page, origin, width, isPrivate) {
    const path = new URL('/assays/chromatin/', origin);
    await page.goto(path.href);
    const catalog = page.locator('[data-chip-browser]');
    await catalog.getByRole('heading', {name: 'Browse Histone ChIP/CUT Datasets'}).waitFor();
    assert.equal(await page.locator('body').getAttribute('data-release'), isPrivate ? null : 'public-data');
    assert.match(await catalog.locator('.page-hero__description').textContent(), /324 .*45 studies/);
    const rows = catalog.locator('.browse-table tbody tr');
    assert.equal(await rows.count(), 10);
    assert.equal(await catalog.locator('#page-total').textContent(), 'of 33');
    const first = await rows.first().locator('.cell-id').textContent();
    await catalog.locator('#next').click();
    assert.notEqual(await rows.first().locator('.cell-id').textContent(), first);
    await catalog.locator('#previous').click();
    assert.equal(await rows.first().locator('.cell-id').textContent(), first);
    if (width === 1440) {
        await catalog.getByLabel('Tissue', {exact: true}).selectOption('Epidermis');
        await catalog.getByLabel('Condition', {exact: true}).selectOption('Hidradenitis suppurativa (Hurley II)');
        await page.locator('#inventory-find-dataset').click();
        await catalog.getByRole('searchbox').fill('GSM7074769');
        assert.equal(await rows.count(), 1);
        assert.equal(await rows.locator('[data-label="Study"]').textContent(), 'GSE226425');
        await catalog.getByRole('button', {name: 'Clear Filters'}).click();
    }
    await catalog.getByLabel('Species', {exact: true}).selectOption('human');
    await catalog.getByLabel('Assay', {exact: true}).selectOption('ChIP-seq');
    assert.ok((await rows.locator('.species-badge').allTextContents()).every(value => value === 'Human'));
    await catalog.locator('#next').click();
    const selection = rows.first();
    const link = selection.locator('a.cell-link');
    const exp = new URL(await link.getAttribute('href'), origin).searchParams.get('dataset');
    await selection.getByRole('checkbox').check();
    const selected = catalog.locator('#view-selected');
    assert.equal(await selected.getAttribute('href'), await link.getAttribute('href'));
    const returnTo = page.url();
    await checkWidth(page, width);
    const [reply] = await Promise.all([
        page.waitForResponse(r => new URL(r.url()).pathname === '/api/inventory/chromatin/detail'),
        selected.click(),
    ]);
    assert.equal(reply.status(), 200);
    const details = await reply.json();
    assert.equal(details.id, exp);
    await page.getByRole('heading', {name: 'Metadata & QC'}).waitFor();
    assert.equal(await page.locator('.chip-identifier code').textContent(), exp);
    assert.equal(await page.locator('.chip-detail .mi-index nav a').count(), 8);
    const study = page.locator('.chip-overview').getByRole('link', {name: details.study, exact: true});
    assert.equal(new URL(await study.getAttribute('href')).searchParams.get('acc'), details.study);
    await page.getByRole('region', {name: 'Source library metadata and QC'}).waitFor();
    const detailUrl = page.url();
    const focused = page.locator('a[data-focused-analysis]');
    const reviewUrl = new URL(await focused.getAttribute('href'), origin);
    assert.equal(reviewUrl.searchParams.get('dataset'), exp);
    assert.equal(reviewUrl.searchParams.get('return'), new URL(detailUrl).pathname + new URL(detailUrl).search);
    if (width === 1440) {
        await focused.click();
        await page.locator('#chromatin-result').waitFor();
        assert.equal(await page.locator('#chromatin-experiment').inputValue(), exp);
        await page.locator('.back-link').click();
        await page.getByRole('heading', {name: 'Metadata & QC'}).waitFor();
        assert.equal(page.url(), detailUrl);
    }
    const anchor = page.locator('.chip-detail .mi-index nav a[href="#genes"]');
    await anchor.click();
    assert.equal(new URL(page.url()).hash, '#genes');
    await page.reload();
    await page.locator('#genes > h2').waitFor();
    assert.equal(new URL(page.url()).searchParams.get('dataset'), exp);
    await checkWidth(page, width);
    await page.locator('.chip-detail .mi-back').click();
    await rows.first().locator('.cell-id').waitFor();
    assert.equal(page.url(), returnTo);
    assert.equal(await catalog.locator('#page-number').inputValue(), '2');
    assert.equal(await catalog.getByLabel('Assay', {exact: true}).inputValue(), 'ChIP-seq');
    assert.equal(new URL(await rows.first().locator('a.cell-link').getAttribute('href'), origin).searchParams.get('dataset'), exp);
    await catalog.getByRole('button', {name: 'Clear Filters'}).click();
    assert.equal(new URL(page.url()).search, '');
    await checkWidth(page, width);
    await page.goto(new URL('?dataset=human%3AGSE312129%3ASSC10', path).href);
    await catalog.getByText('Select a valid experiment from the catalog.').waitFor();
    assert.equal(await catalog.locator('a[data-focused-analysis]').count(), 0);
}

async function verify() {
    const {positionals, values} = parseArgs({
        allowPositionals: true,
        options: {assay: {type: 'string', multiple: true}, public: {type: 'boolean'},
            'public-data': {type: 'boolean'}, 'private-inventory': {type: 'boolean'}, 'wgbs-sample-review': {type:'boolean'}},
    });
    assert.equal(positionals.length, 1,
        'Usage: verify_dataset_browser.cjs URL [--public | --public-data | --private-inventory] [--assay NAME …]');
    const origin = new URL(positionals[0]);
    const publicData = Boolean(values['public-data']);
    const privateInventory = Boolean(values['private-inventory']);
    const fullInventory = publicData || privateInventory;
    if (values['wgbs-sample-review']) assert.ok(fullInventory, 'The WGBS sample review requires a full inventory');
    assert.ok(origin.hostname === '127.0.0.1' || (publicData && origin.origin === 'https://skin-multisaid.com'),
        'Browser testing requires loopback or the public MultiSAID origin');
    assert.ok(!values.public || !values.assay, '--public cannot be combined with --assay');
    assert.ok([values.public, publicData, privateInventory].filter(Boolean).length <= 1, 'Select one build mode');
    const selected = values.assay || (fullInventory ? Object.keys(assays) : ['atac', 'wgbs', 'mirna', 'chromatin']);
    for (const assay of selected) assert.ok(Object.hasOwn(assays, assay), `Unknown assay ${assay}`);

    const engine = process.env.PLAYWRIGHT_ENGINE || 'chromium';
    assert.ok(['chromium', 'firefox', 'webkit'].includes(engine), `Unknown browser engine ${engine}`);
    const browser = await require(process.env.PLAYWRIGHT_PATH || 'playwright-core')[engine].launch({
        executablePath: process.env.CHROME_PATH || undefined, headless: true,
    });
    let page;
    try {
        console.log(`${engine} ${browser.version()}`);
        page = await browser.newPage({locale: 'en-US'});
        page.setDefaultTimeout(fullInventory ? 45000 : 15000);
        if (privateInventory && !process.env.MULTISAID_LOCAL_PREVIEW) {
            // The private nginx listener requires the MultiSAID virtual host on loopback.
            await page.route(`${origin.origin}/**`, async route => {
                const response = await route.fetch({
                    headers: {...route.request().headers(), host: 'skin-multisaid.com'},
                    maxRedirects: 0,
                });
                await route.fulfill({response});
            });
        }
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        let wgbsSampleReview = values['wgbs-sample-review'];
        if (!wgbsSampleReview && publicData && selected.includes('wgbs')) {
            const response = await page.goto(new URL('/assays/methylation/', origin).href);
            assert.equal(response.status(), 200);
            wgbsSampleReview = await page.locator('[data-wgbs-browser]').count() === 1;
        }
        for (const [width, height] of [[1440, 1120], [390, 844], [320, 760]]) {
            await page.setViewportSize({width, height});
            if (values.public) {
                await verifyPublic(page, origin, width);
                console.log(`${width}px · public assay pages and reviewer route isolation passed`);
                continue;
            }
            for (const assay of selected) {
                const config = assays[assay];
                if (fullInventory && assay === 'atac') {
                    await verifyAtacCatalog(page, origin, width);
                    console.log(`${width}px · ATAC catalog, quality evidence, locus and reviewer handoff passed`);
                } else if (wgbsSampleReview && assay === 'wgbs') {
                    await verifyWgbsCatalog(page, origin, width);
                    console.log(`${width}px · WGBS sample catalog and measured methylation detail passed`);
                } else if (fullInventory && assay === 'mirna') {
                    await verifyMirnaBrowse(page, origin, width);
                    console.log(`${width}px · microRNA catalog, sample metadata filters, selection and detail sections passed`);
                } else if (fullInventory && assay === 'chromatin') {
                    await verifyChromatinBrowse(page, origin, width, privateInventory);
                    console.log(`${width}px · ChIP/CUT catalog, filters, QC, detail anchors, bookmarks and return links passed`);
                } else if (fullInventory) {
                    await openInventoryDataset(page, origin, assay, config, width, privateInventory);
                    console.log(`${width}px · ${assay} catalog, dataset tool and applicable focused view passed`);
                    if (assay === 'spatial' && width === 1440) {
                        await openInventoryDataset(page, origin, assay, config, width, privateInventory, {
                            total: retainedInventory.spatial.total, sample: 'WSSKNKCLsp10446613',
                            study: 'E-MTAB-13084', hasReviewer: false,
                        });
                        console.log('1440px · inline spatial Details and ArrayExpress provenance passed');
                        await openInventoryDataset(page, origin, assay, config, width, privateInventory, {
                            total: retainedInventory.spatial.total, sample: 'D004_SKIN_NS_S03_R01',
                            study: 'S-BIAD2376', hasReviewer: false,
                        });
                        console.log('1440px · inline spatial Details and BioImage Archive provenance passed');
                    }
                } else {
                    const reviewUrl = await openDataset(page, origin, assay, config, width);
                    await verifyUnavailable(page, assay, config, reviewUrl, width);
                    console.log(`${width}px · ${assay} filters, dataset details, exact handoff and invalid links passed`);
                }
            }
        }
        assert.deepEqual(errors, []);
    } finally {
        if (privateInventory) await page?.unrouteAll({behavior: 'ignoreErrors'});
        await browser.close();
    }
}

verify().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
