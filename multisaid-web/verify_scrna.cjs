'use strict';

const assert = require('node:assert/strict');
const {parseArgs} = require('node:util');

const browsePath = '/browse.jsp';
const representative = {
    said: 'SAID001', study: 'GSE269455', sample: 'GSM8316001',
};
const nativePanels = [
    ['CellProportion', /Cell Proportion/i, ['#proportionMapType', '#proportionBarChart', '#proportionDonutChart']],
    ['CellClustering', /Cell Clustering/i, ['#umapColorBy', '#umap-image', '#downloadUmapPdf']],
    ['DEGResults', /Differentially Expressed Genes/i, ['#degTable', '#degCompareSelect', '#degRunCompareBtn']],
    ['GeneSetScoring', /Gene Set Scoring/i, ['#gssGeneInput', '#gssMethod', '#gssRunBtn']],
    ['CellPhoneDBAnalysis', /Cell.Cell Communication/i, ['#cpdbCellTypeList', '#runCpdbAnalysisBtn']],
    ['EnrichmentAnalysis', /Enrichment Analysis/i, ['#enrichMethod', '#enrichGeneSet', '#enrichChart']],
    ['RegulatoryNetwork', /Regulatory Network/i, ['#scorpionTfSelect', '#scorpionRegChart', '#scorpion-empty']],
    ['AIInterpretation', /LLM Interpretation/i, ['#aiProviderKey', '#aiInterpretRun']],
];

function isRepresentativeUmapMetadata(url) {
    return url.pathname === '/umap_obs_options' &&
        url.searchParams.get('gse') === representative.study &&
        url.searchParams.get('gsm') === representative.sample;
}

function assertSameOrigin(actual, expected) {
    assert.equal(new URL(actual).origin, expected.origin, `Navigation left ${expected.origin}: ${actual}`);
}

async function clickPage(page, link, target) {
    assert.equal(new URL(await link.getAttribute('href'), page.url()).href, target.href);
    const [response] = await Promise.all([
        page.waitForResponse(response => response.request().isNavigationRequest() &&
            new URL(response.url()).pathname === target.pathname),
        link.click(),
    ]);
    assert.equal(response.status(), 200, response.url());
    await page.waitForURL(target.href, {waitUntil: 'commit'});
    assertSameOrigin(page.url(), target);
}

async function checkHeader(page, origin, mobile, follow = false) {
    await page.waitForLoadState('domcontentloaded');
    const brand = page.getByRole('link', {name: 'MultiSAID home', exact: true});
    await brand.waitFor();
    assert.equal(new URL(await brand.getAttribute('href'), page.url()).href, origin.href);
    const mobileMenu = page.locator('#inventory-menu-toggle');
    const mobileToggle = mobileMenu.locator('summary').first();
    if (mobile) {
        assert.equal(await mobileMenu.evaluate(element => element.open), false);
        await mobileToggle.click();
        assert.equal(await mobileMenu.evaluate(element => element.open), true);
    } else {
        assert.equal(await mobileMenu.isVisible(), false);
    }
    const navigation = page.getByRole('navigation', {name: 'Main navigation', exact: true});
    await navigation.waitFor();
    const scrnaMenu = navigation.locator('.inventory-scrna-menu');
    const grouped = await scrnaMenu.count() === 1;
    const module = grouped ? scrnaMenu.getByRole('link', {name: 'Browse', exact: true})
        : navigation.getByRole('link', {name: 'scRNA-seq', exact: true});
    const navigate = grouped ? scrnaMenu.locator(':scope > summary')
        : navigation.locator('summary').filter({hasText: /^\s*Navigate\s*$/});
    const openedNavigate = !await module.isVisible();
    if (openedNavigate) await navigate.click();
    await module.waitFor();
    const target = new URL(browsePath, origin);
    if (follow) {
        await clickPage(page, module, target);
        return;
    }
    assert.equal(new URL(await module.getAttribute('href'), page.url()).href, target.href);
    if (openedNavigate) await navigate.click();
    if (mobile) await mobileToggle.click();
}

async function checkIntegratedUmap(page, row, origin) {
    const integrate = page.locator('#integrate-button');
    await integrate.waitFor();
    assert.match(await integrate.innerText(), /Generate Integrated UMAP/i);
    const selection = row.locator('input[name="dataset_checkbox"]');
    await selection.check();
    const badge = page.locator('#selection-badge');
    await badge.waitFor();
    assert.equal(await badge.innerText(), '1 selected');
    // The context blocks this navigation before it reaches the analysis service.
    const [request] = await Promise.all([
        page.context().waitForEvent('request', request => new URL(request.url()).pathname === '/integrated_umap/'),
        integrate.click(),
    ]);
    const target = new URL(request.url());
    assertSameOrigin(target.href, origin);
    assert.equal(request.method(), 'GET');
    assert.deepEqual([...target.searchParams], [['saids', representative.said]]);
    await selection.uncheck();
}

async function checkCatalog(page, origin, mobile, verifyUmap = false) {
    await checkHeader(page, origin, mobile);
    const table = page.locator('.browse-table');
    const row = table.locator('tbody tr').filter({has: page.getByText(representative.said, {exact: true})});
    await row.getByText(representative.study, {exact: true}).waitFor();
    await row.getByText(representative.sample, {exact: true}).waitFor();
    assert.ok(await table.locator('tbody tr').count() > 1, 'Expected a populated scRNA-seq catalog');
    if (verifyUmap) await checkIntegratedUmap(page, row, origin);
    return row.locator('a[href*="details.jsp?"]');
}

async function checkDetails(page, origin, mobile) {
    await checkHeader(page, origin, mobile);
    const hero = page.locator('.dataset-hero');
    await hero.getByRole('heading', {level: 1}).waitFor();
    for (const value of Object.values(representative)) {
        await hero.getByText(value, {exact: true}).waitFor();
    }
}

async function checkNativePanels(page, mobile) {
    const sidebar = page.locator('.details-box aside.sidebar');
    assert.equal(await sidebar.count(), 1);
    assert.equal(await sidebar.isVisible(), !mobile);
    const rail = sidebar.locator('.sidebar__nav');
    assert.equal(await rail.locator('a[href="#ExperimentInformation"]').count(), 1);
    for (const [id, title, selectors] of nativePanels) {
        const panel = page.locator(`#${id}`);
        await panel.waitFor();
        assert.match(await panel.locator('.header-title').first().innerText(), title);
        assert.equal(await rail.locator(`a[href="#${id}"]`).count(), 1, `Missing sidebar link for ${id}`);
        for (const selector of selectors) {
            assert.equal(await panel.locator(selector).count(), 1, `Missing native ${id} control ${selector}`);
        }
    }

    if (!mobile) {
        await rail.locator('a[href="#GeneSetScoring"]').click();
        await page.waitForFunction(() => {
            const top = document.querySelector('#GeneSetScoring').getBoundingClientRect().top;
            return top >= 0 && top < 175;
        });
    }
    // Verify the native tab handlers without loading a library or submitting a job.
    const scoring = page.locator('#GeneSetScoring');
    await scoring.locator('.gss-input-tab[data-mode="upload"]').click();
    await scoring.locator('#gssUploadPanel').waitFor();
    assert.equal(await scoring.locator('#gssCustomPanel').isVisible(), false);
    await scoring.locator('.gss-input-tab[data-mode="custom"]').click();
    await scoring.locator('#gssCustomPanel').waitFor();
    assert.equal(await scoring.locator('#gssUploadPanel').isVisible(), false);
}

async function checkViewport(browser, origin, privateInventory, width, height) {
    const mobile = width < 768;
    let allowUmapMetadata = !mobile;
    const context = await browser.newContext({viewport: {width, height}, serviceWorkers: 'block'});
    try {
        await context.route('**/*', async route => {
            const request = route.request();
            const url = new URL(request.url());
            if (url.origin !== origin.origin || !['GET', 'HEAD'].includes(request.method())) {
                return route.abort();
            }
            if (url.pathname === '/integrated_umap' || url.pathname.startsWith('/integrated_umap/') ||
                ['/umap_png', '/umap_pdf'].includes(url.pathname)) {
                return route.abort();
            }
            if (['fetch', 'xhr'].includes(request.resourceType())) {
                // Native Details initializes several tools on page load. Only read one bounded metadata response.
                if (!allowUmapMetadata || !isRepresentativeUmapMetadata(url)) return route.abort();
                allowUmapMetadata = false;
            }
            if (!privateInventory) return route.continue();
            const response = await route.fetch({
                headers: {...request.headers(), host: 'skin-multisaid.com'},
                maxRedirects: 0,
            });
            return route.fulfill({response});
        });
        const page = await context.newPage();
        page.setDefaultTimeout(30000);
        const navigations = [];
        page.on('request', request => {
            if (request.isNavigationRequest()) navigations.push(request.url());
        });

        const home = await page.goto(origin.href, {waitUntil: 'commit'});
        assert.equal(home.status(), 200, home.url());
        await checkHeader(page, origin, mobile);
        const card = page.getByRole('main').getByRole('link', {name: /\bscRNA-seq\b/i});
        await clickPage(page, card, new URL(browsePath, origin));
        await checkCatalog(page, origin, mobile, true);

        const spatial = await page.goto(new URL('/assays/spatial/', origin).href, {waitUntil: 'commit'});
        assert.equal(spatial.status(), 200, spatial.url());
        await checkHeader(page, origin, mobile, true);
        const detailLink = await checkCatalog(page, origin, mobile);
        const detailUrl = new URL('/details.jsp', origin);
        detailUrl.searchParams.set('said', representative.said);
        const [metadata] = await Promise.all([
            mobile ? null : page.waitForResponse(response => isRepresentativeUmapMetadata(new URL(response.url()))),
            clickPage(page, detailLink, detailUrl),
        ]);
        if (metadata) {
            assert.equal(metadata.status(), 200, metadata.url());
            const {obs_columns} = await metadata.json();
            const groups = obs_columns.filter(column => column === 'Gross_Map' || column === 'Fine_Map');
            assert.ok(groups.length, 'The native UMAP metadata lacks annotation groups');
            const picker = page.locator('#umapColorBy');
            await picker.locator(`option[value="${groups[0]}"]`).waitFor({state: 'attached'});
            assert.deepEqual(await picker.locator('option').evaluateAll(options => options.map(option => option.value)), groups);
        }
        await checkDetails(page, origin, mobile);
        await checkNativePanels(page, mobile);

        detailUrl.hash = 'ExperimentInformation';
        await page.goto(origin.href, {waitUntil: 'commit'});
        const direct = await page.goto(detailUrl.href, {waitUntil: 'commit'});
        assert.equal(direct.status(), 200, direct.url());
        assert.equal(page.url(), detailUrl.href);
        await page.locator('#ExperimentInformation').waitFor();
        await checkDetails(page, origin, mobile);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
            `scRNA-seq Details overflows at ${width}px`);
        for (const url of navigations) assertSameOrigin(url, origin);
        console.log(`${width}px · scRNA-seq navigation, native Browse/UMAP controls, and all native Details panels passed`);
    } finally {
        await context.unrouteAll({behavior: 'ignoreErrors'});
        await context.close();
    }
}

async function verify() {
    const {positionals, values} = parseArgs({
        allowPositionals: true,
        options: {'private-inventory': {type: 'boolean'}},
    });
    assert.equal(positionals.length, 1, 'Usage: verify_scrna.cjs MULTISAID_ORIGIN [--private-inventory]');
    const origin = new URL('/', positionals[0]);
    const loopback = origin.hostname === '127.0.0.1';
    assert.ok(loopback || origin.origin === 'https://skin-multisaid.com', 'Expected a MultiSAID preview or public origin');
    assert.ok(!values['private-inventory'] || loopback, 'The private listener requires a loopback origin');
    const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
    const browser = await chromium.launch({executablePath: process.env.CHROME_PATH || undefined, headless: true});
    try {
        for (const [width, height] of [[1440, 1120], [390, 844]]) {
            await checkViewport(browser, origin, values['private-inventory'], width, height);
        }
        const context = await browser.newContext();
        try {
            const headers = values['private-inventory'] ? {host: 'skin-multisaid.com'} : undefined;
            for (const query of ['', '?saids=SAID001', '?gene=KRT14']) {
                const shell = await context.request.get(new URL('/integrated_umap/' + query, origin).href, {headers});
                assert.equal(shell.status(), 200, shell.url());
                assert.match(await shell.text(), /<title>Integrated UMAP Viewer<\/title>/);
            }
        } finally {
            await context.close();
        }
    } finally {
        await browser.close();
    }
}

verify().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
