'use strict';

const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');

const publicOrigin = 'https://skin-multisaid.com';
const specimen = ['SAID001', 'GSE269455', 'GSM8316001'];
const detailPath = '/details.jsp?said=SAID001';
const searchDetailPath = `${detailPath}#ExperimentInformation`;
const assayLinks = [
    ['Spatial Transcriptomics', '/assays/spatial/'],
    ['WGBS', '/assays/methylation/'],
    ['ATAC-seq', '/assays/accessibility/'],
    ['Histone ChIP/CUT', '/assays/chromatin/'],
    ['microRNA', '/assays/mirna/'],
];
const navigateLinks = [
    ['Search Marker', '/gene-search.jsp', /Search markers across all datasets/i, '#gene-query'],
    ['Search DEG', '/deg-search.jsp', /Search disease and perturbation DEGs/i, '#gene-query'],
    ['Compare conditions', '/compare.jsp', /Condition comparison/i, '#conditionA'],
    ['Expression', '/featureplot.jsp', /\bExpression\b/i, '#geneInput'],
    ['psoSpotter', '/psospotter.jsp', /^psoSpotter\b/i, '#psospotterForm'],
];
const aboutLinks = [
    ['How to Cite', '/cite.jsp', /^How to Cite\b/i],
    ['What’s New', '/whats-new.jsp', /^What’s New$/i],
    ['Feedback', '/feedback', /^Feedback$/i],
    ['Subscribe to updates', '/subscribe', /^Subscribe for updates$/i],
];
const helpTopics = [
    ['faq', 'FAQ', 'What is scSAID?'],
    ['methods', 'Methods', 'Species-wise integration with scVI'],
    ['markers', 'Markers', 'Human broad cell types (top 3 markers each)'],
    ['pipeline', 'Pipeline', 'Overview figure'],
    ['usage', 'Usage', 'Dataset Details page'],
];
const helpFigures = [
    ['dotplot_DE_Human_Gross_Map_top3.pdf', '4909ebf29e03295efe0df46456d86808ef8b0b7b7cf4990f0b2627b4ef44a5c2'],
    ['dotplot_DE_Mouse_Gross_Map_top3.pdf', '1a14b1be447409fc96e4cd0cf71f0249960f85a19ac275ad61d8ea703402d1e2'],
    ['Fig1-overview.pdf', '6b6770c60d59221a5636c9205dc28ff2b1b06774ec291115b79670e8c25b4290'],
];
const downloadFiles = [
    ['browse', 'scSAID_Browse_Data.xlsx', 25772, '35f87e53ed2caa33331b2e4d980ab9eeab15a9f6e137cd000f1056ffab9bd7ac'],
    ['all', 'scSAID_All_Data.xlsx', 59299, 'd72193a9ec2061859b9a0a7c1746fd1b720948f04b9dfc9c91aa263e375eb361'],
    ['integrate', 'scSAID_Integration_Table.xlsx', 65029, '6d4f68a080825aad0502ae392d734d07d1557d76f7c82c6eeff543ccc9532a36'],
    ['csv', 'scSAID_sample_metadata.csv', 507505, '33a254f636f72572574b1a05bf4e348ca17a9b6ad29f0243a60eebad16dd7a0f'],
];
const privateRoutes = [
    '/preview-release.txt', '/data/mirna-targets/target-evidence-v4.json',
    '/data/mirna-enrichment/target-enrichment-v98.json', '/assets/mirna-target-network.js',
    '/assets/mirna-target-enrichment.js',
];
const helpPath = topic => `/help?topic=${topic}`;
const filePath = key => `/download-file?file=${key}`;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

async function assertDocument(response, href) {
    assert.equal(response.status(), 200, href);
    assert.equal(response.url(), href);
    const headers = await response.allHeaders();
    assert.doesNotMatch(headers['x-robots-tag'] || '', /noindex/i, href);
    if (headers['set-cookie'] && new URL(href).pathname === '/details.jsp') {
        assert.match(headers['set-cookie'], /^__Host-MULTISAID_PUBLIC_SCRNA_SESSION=[\w.-]+; Path=\/; HttpOnly; Secure; SameSite=Lax$/, href);
    } else {
        assert.equal(headers['set-cookie'], undefined, href);
    }
    assert.equal(headers['x-content-type-options'], 'nosniff', href);
    assert.match(headers['content-security-policy'] || '', /frame-ancestors 'none'/, href);
}

async function openPage(page, origin, path, link) {
    const target = new URL(path, origin);
    const href = target.href;
    target.hash = '';
    const requested = target.href;
    if (!link) {
        await assertDocument(await page.goto(href, {waitUntil: 'domcontentloaded'}), requested);
    } else {
        assert.equal(await link.evaluate(element => element.href), href);
        const [response] = await Promise.all([
            page.waitForResponse(response => response.url() === requested && response.request().isNavigationRequest()),
            link.click(),
        ]);
        await assertDocument(response, requested);
        await page.waitForURL(href, {waitUntil: 'commit'});
        await page.locator('#main-content').waitFor({state: 'attached'});
    }
    assert.equal(page.url(), href);
    assert.equal(await page.locator('meta[name="robots"][content*="noindex" i]').count(), 0, href);
    await assertNativeLinks(page);
}

async function assertNativeLinks(page) {
    const outbound = await page.locator('a[href], form[action], iframe[src]').evaluateAll(elements => elements.map(element => (
        element.href || element.action || element.src
    )).filter(value => /^https?:\/\/(?:www\.)?skin-scsaid\.com(?:[/:?#]|$)/i.test(value)));
    assert.deepEqual(outbound, [], `${page.url()} links back to the scSAID origin`);
}

async function assertLayout(page, width) {
    const [viewport, documentWidth] = await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth]);
    assert.equal(viewport, width);
    assert.ok(documentWidth <= width, `${page.url()} overflows at ${width}px (${documentWidth})`);
}

async function navigation(page, width) {
    const header = page.locator('header.inventory-topbar--multiomics');
    await header.getByRole('link', {name: 'MultiSAID home', exact: true}).waitFor();
    if (width >= 1180) return header.locator('.inventory-primary-nav');
    await header.locator('#inventory-menu-toggle > summary').click();
    const drawer = header.locator('#multiomics-mobile-navigation');
    await drawer.waitFor();
    return drawer;
}

async function checkMultiomics(page, width) {
    const nav = await navigation(page, width);
    const toggle = nav.locator('summary').filter({hasText: /^Multi-omics$/});
    const menu = toggle.locator('..');
    await toggle.click();
    await menu.getByRole('group', {name: 'Epigenomics', exact: true}).waitFor();
    assert.deepEqual(await menu.locator('a').evaluateAll(links => links.map(link =>
        [link.textContent.trim(), link.getAttribute('href')])), assayLinks);
    await toggle.press('Escape');
    assert.equal(await menu.evaluate(element => element.open), false);
    if (width < 1180) await nav.getByRole('button', {name: 'Close navigation menu'}).click();
}

async function checkDetails(page, width) {
    const hero = page.locator('.dataset-hero');
    await hero.getByRole('heading', {level: 1}).waitFor();
    for (const value of specimen) await hero.getByText(value, {exact: true}).waitFor();
    await page.locator('#ExperimentInformation').waitFor();
    for (const id of ['CellProportion', 'DEGResults', 'GeneSetScoring']) {
        assert.equal(await page.locator(`#${id}`).count(), 1, `Missing native Details section ${id}`);
    }
    await assertLayout(page, width);
}

async function checkSearch(page, origin, width) {
    await page.locator('#inventory-find-dataset').click();
    const dialog = page.locator('#header-search-dialog');
    const input = dialog.getByRole('searchbox', {name: 'scRNA-seq accession'});
    await input.fill(specimen[0]);
    const [result] = await Promise.all([
        page.waitForResponse(response => response.url() === `${origin.origin}/site-search?q=${specimen[0]}`),
        dialog.getByRole('button', {name: 'Search', exact: true}).click(),
    ]);
    assert.equal(result.status(), 200);
    const matches = await result.json();
    assert.ok(matches.some(match => match.url === searchDetailPath));
    assert.ok(matches.every(match => /^\/details\.jsp\?said=SAID\d{3}#ExperimentInformation$/.test(match.url)));
    const link = dialog.locator(`.header-search-results a[href="${searchDetailPath}"]`).first();
    await link.waitFor();
    await openPage(page, origin, searchDetailPath, link);
    await checkDetails(page, width);
}

async function checkHelp(page, origin, width) {
    const nav = await navigation(page, width);
    const menu = nav.locator('.inventory-help-menu');
    await menu.locator(':scope > summary').click();
    assert.deepEqual(await menu.locator('a').evaluateAll(links => links.map(link =>
        [link.textContent.trim(), link.getAttribute('href')])), helpTopics.map(([topic, title]) => [title, helpPath(topic)]));
    for (const [topic, title, example] of helpTopics) {
        const links = topic === 'faq' ? menu : page.locator('.help-sidebar__topics');
        await openPage(page, origin, helpPath(topic), links.getByRole('link', {name: title, exact: true}));
        const main = page.locator(`main.help-page[data-help-topic="${topic}"]`);
        await main.getByRole('heading', {name: title, level: 1, exact: true}).waitFor();
        await main.locator('#help-content[data-help-state="ready"]')
            .getByRole('heading', {name: example, level: 2, exact: true}).waitFor();
        await assertNativeLinks(page);
        await assertLayout(page, width);
    }
    const usage = page.locator('#help-content');
    for (const [label, path] of navigateLinks) {
        const link = usage.getByRole('link', {name: label, exact: true});
        await link.waitFor();
        assert.equal(await link.evaluate(element => element.href), new URL(path, origin).href);
        assert.equal(await link.getAttribute('target'), null);
    }
}

async function menuLinks(menu) {
    return menu.locator('a').evaluateAll(links => links.map(link => [link.textContent.trim(), link.getAttribute('href')]));
}

async function openScrnaMenu(page, width) {
    const nav = await navigation(page, width);
    const menu = nav.locator('.inventory-scrna-menu');
    await menu.locator(':scope > summary').click();
    const group = menu.getByRole('group', {name: 'Navigate', exact: true});
    await group.waitFor();
    assert.deepEqual(await menuLinks(group), navigateLinks.map(([label, path]) => [label, path]));
    assert.deepEqual(await menuLinks(menu), [['Browse', '/browse.jsp'], ...navigateLinks.map(([label, path]) => [label, path])]);
    return menu;
}

async function checkNavigate(page, origin, width) {
    for (const [label, path, title, control] of navigateLinks) {
        const menu = await openScrnaMenu(page, width);
        await openPage(page, origin, path, menu.getByRole('link', {name: label, exact: true}));
        const main = page.getByRole('main');
        await main.locator('h1').filter({hasText: title}).waitFor();
        await main.locator(control).waitFor();
        await assertLayout(page, width);
        if (path === '/compare.jsp') {
            await main.locator('#conditionB option[value="Healthy"]').waitFor({state: 'attached'});
        }
        if (path === '/psospotter.jsp') {
            await page.waitForLoadState('domcontentloaded');
            await main.locator('#quickstartBtn').click();
            assert.match(await main.locator('#geneList').inputValue(), /KRT14/);
        }
    }
}

async function checkAbout(page, origin, width) {
    for (const [label, path, title] of aboutLinks) {
        const nav = await navigation(page, width);
        const menu = nav.locator('.inventory-about-menu');
        await menu.locator(':scope > summary').click();
        assert.deepEqual(await menuLinks(menu), aboutLinks.map(([name, href]) => [name, href]));
        await openPage(page, origin, path, menu.getByRole('link', {name: label, exact: true}));
        await page.getByRole('main').getByRole('heading', {name: title, level: 1}).waitFor();
        await assertLayout(page, width);
    }
}

async function checkDownload(page, origin, width) {
    const nav = await navigation(page, width);
    await openPage(page, origin, '/download.jsp', nav.getByRole('link', {name: 'Download', exact: true}));
    const main = page.locator('main.download-page');
    await main.getByRole('heading', {name: 'Download Center', exact: true, level: 1}).waitFor();
    for (const [key, , bytes] of downloadFiles) {
        const size = main.locator(`#${key}-size`).filter({hasText: `${Number((bytes / 1024).toFixed(1))} KB`});
        await size.waitFor();
        const link = main.locator(`.download-card:has(#${key}-size) .download-card__btn`);
        await link.waitFor();
        assert.equal(await link.evaluate(element => element.href), new URL(filePath(key), origin).href);
    }
    assert.equal(await main.locator('a[href^="https://zenodo.org/records/"]').count(), 2);
    await assertLayout(page, width);
}

async function checkViewport(browser, origin, width, height) {
    const context = await browser.newContext({viewport: {width, height}, reducedMotion: 'reduce', serviceWorkers: 'block'});
    try {
        const blocked = [];
        await context.route('**/*', route => {
            const request = route.request();
            const url = new URL(request.url());
            if (url.origin === origin.origin && ['GET', 'HEAD'].includes(request.method())) return route.continue();
            // Details starts a per-cell-type job during initialization. Keep the smoke run read-only.
            if (url.href === `${origin.origin}/deg-per-celltype` && request.method() === 'POST') return route.abort();
            if (request.method() === 'GET' && (url.origin === 'https://challenges.cloudflare.com' ||
                url.origin === 'https://docs.google.com' && url.pathname.startsWith('/forms/'))) return route.abort();
            blocked.push(`${request.method()} ${url.href}`);
            return route.abort();
        });
        const page = await context.newPage();
        page.setDefaultTimeout(35000);
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await openPage(page, origin, '/');
        await assertLayout(page, width);
        await checkMultiomics(page, width);
        const card = page.getByRole('main').locator('a[data-assay="scrna"]');
        assert.equal(await card.getAttribute('href'), '/browse.jsp');
        const menu = await openScrnaMenu(page, width);
        await openPage(page, origin, '/browse.jsp', menu.getByRole('link', {name: 'Browse', exact: true}));
        const table = page.locator('.browse-table');
        const row = table.locator('tbody tr').filter({has: page.getByText(specimen[0], {exact: true})});
        for (const id of specimen) await row.getByText(id, {exact: true}).waitFor();
        assert.ok(await table.locator('tbody tr').count() > 1);
        const integrate = page.locator('#integrate-button');
        await integrate.waitFor();
        assert.match(await integrate.innerText(), /Generate Integrated UMAP/i);
        const badge = page.locator('#selection-badge');
        await badge.waitFor({state: 'attached'});
        const selection = row.locator('input[name="dataset_checkbox"]');
        await selection.check();
        await badge.filter({hasText: /^1 selected$/}).waitFor();
        assert.equal(await integrate.isEnabled(), true);
        await selection.uncheck();
        await assertLayout(page, width);
        await openPage(page, origin, detailPath, row.locator(`a[href$="${detailPath.slice(1)}"]`).first());
        await checkDetails(page, width);

        await openPage(page, origin, '/');
        await checkSearch(page, origin, width);
        await checkNavigate(page, origin, width);
        await checkHelp(page, origin, width);
        await checkAbout(page, origin, width);
        await checkDownload(page, origin, width);
        assert.deepEqual(errors, [], 'Public page JavaScript errors');
        assert.deepEqual(blocked, [], 'Unexpected off-origin or non-read browser requests');
        console.log(`${width}px · Multi-omics, scRNA-seq Browse and Navigate, Details, search, Help, About and Download passed`);
    } finally {
        await context.unrouteAll({behavior: 'ignoreErrors'});
        await context.close();
    }
}

async function checkPublicEndpoints(request, origin) {
    async function get(path, status = 200, method = 'GET') {
        const response = await request.fetch(new URL(path, origin).href, {method, maxRedirects: 0, timeout: 15000});
        assert.equal(response.status(), status, `${method} ${path}`);
        return response;
    }

    const available = await (await get('/download-file')).json();
    assert.deepEqual(available.files.map(file => file.key).sort(), downloadFiles.map(([key]) => key).sort());
    for (const [key, filename, bytes, sha] of downloadFiles) {
        const entry = available.files.find(file => file.key === key);
        assert.deepEqual([entry.filename, entry.size, entry.available], [filename, bytes, true]);
        const file = await get(filePath(key));
        assert.equal(file.headers()['content-disposition'], `attachment; filename="${filename}"`);
        const body = await file.body();
        assert.equal(body.length, bytes, filename);
        assert.equal(digest(body), sha, filename);
    }
    for (const [filename, sha] of helpFigures) {
        const file = await get(`/help/pdf/${filename}`);
        assert.match(file.headers()['content-type'], /^application\/pdf\b/);
        const body = await file.body();
        assert.equal(body.subarray(0, 5).toString(), '%PDF-', filename);
        assert.equal(digest(body), sha, filename);
    }

    for (const query of ['q=', 'q=Keratinocyte', 'q=SAID001&q=SAID002', 'q=SAID001&extra=1']) {
        await get(`/site-search?${query}`, 400);
    }
    await get(`${detailPath}&action=cell_proportion`, 400);
    const genes = await (await get('/integrated_umap/api/genes?species=human')).json();
    assert.ok(Array.isArray(genes.genes) && genes.genes.includes('KRT14'));
    await get('/integrated_umap/api/genes?species=human&extra=1', 400);
    await get('/gene-search?q=KRT14&q=IL1B', 400);
    await get('/condition-compare/status?jobId=invalid', 400);
    await get('/psospotter/status?jobId=invalid', 400);
    for (const path of privateRoutes) await get(path, 404);
    const rejected = await request.post(new URL('/site-search?q=SAID001', origin).href, {maxRedirects: 0});
    assert.ok([403, 405, 501].includes(rejected.status()), `POST /site-search returned ${rejected.status()}`);
    console.log('Public search and Navigate validation, Help PDFs, verified Download bytes and preview route isolation passed');
}

async function main() {
    assert.equal(process.argv.length, 3, 'Usage: verify_public_scRNA.cjs ORIGIN');
    const origin = new URL(process.argv[2]);
    assert.ok(origin.origin === publicOrigin || (origin.hostname === '127.0.0.1' && origin.protocol === 'http:'),
        'Use a loopback candidate or the MultiSAID public HTTPS origin');
    const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
    const browser = await chromium.launch({executablePath: process.env.CHROME_PATH || undefined, headless: true});
    try {
        for (const [width, height] of [[1440, 1120], [390, 844], [320, 760]]) {
            await checkViewport(browser, origin, width, height);
        }
        const context = await browser.newContext();
        try {
            await checkPublicEndpoints(context.request, origin);
        } finally {
            await context.close();
        }
    } finally {
        await browser.close();
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
