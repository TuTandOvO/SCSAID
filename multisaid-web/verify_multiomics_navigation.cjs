'use strict';

const assert = require('node:assert/strict');
const {parseArgs} = require('node:util');

const assays = new Map([
    ['Spatial Transcriptomics', '/assays/spatial/'],
    ['WGBS', '/assays/methylation/'],
    ['ATAC-seq', '/assays/accessibility/'],
    ['Histone ChIP/CUT', '/assays/chromatin/'],
    ['microRNA', '/assays/mirna/'],
]);
const reviewPages = new Map([
    ['/review/spatial/?dataset=SSC10', assays.get('Spatial Transcriptomics')],
    ['/review/wgbs/?dataset=GSM7295284', assays.get('WGBS')],
    ['/review/atac/?dataset=GSM6532931_AA4', assays.get('ATAC-seq')],
    ['/review/chromatin/?dataset=EXP__mouse__CUTRUN__H3K9me3__GSE300343__GSE300343_H3K9me3_BasalCells_E15__2ed3c92cf5',
        assays.get('Histone ChIP/CUT')],
    ['/review/mirna/?cluster=h_mirbase_01910', assays.get('microRNA')],
]);

function views(page) {
    const header = page.locator('header.inventory-topbar--multiomics');
    const mobile = header.locator('#inventory-menu-toggle');
    const drawer = header.locator('#multiomics-mobile-navigation');
    return {header, mobile, drawer, opener: mobile.locator(':scope > summary'),
        desktop: header.locator('.inventory-primary-nav'), close: drawer.locator('[data-close-navigation]'),
        backdrop: header.locator('[data-navigation-backdrop]')};
}

function assayMenu(nav) {
    return nav.locator('details.inventory-assay-menu:not(.inventory-help-menu)');
}

function linkFor(nav, label) {
    return nav.getByRole('link', {name: label, exact: true});
}

async function checkOverflow(page, expectedWidth) {
    const {width, layout, body} = await page.evaluate(() => ({width: innerWidth,
        layout: document.documentElement.scrollWidth, body: document.body.scrollWidth}));
    assert.equal(width, expectedWidth);
    assert.ok(layout <= width && body <= width, `Horizontal page overflow at ${width}px (${layout} / ${body})`);
}

async function currentPage(nav, relative, kind) {
    const active = nav.locator('a[aria-current]');
    assert.deepEqual(await active.evaluateAll(links => links.map(link => [link.getAttribute('href'), link.getAttribute('aria-current')])),
        [[relative, kind]]);
}

async function headerReady(page, expectedWidth, active, kind = 'page') {
    const view = views(page);
    await view.header.waitFor();
    assert.equal(await view.header.count(), 1);
    const mobile = expectedWidth <= 1179;
    await Promise.all([view.opener.waitFor({state: mobile ? 'visible' : 'hidden'}),
        view.desktop.waitFor({state: mobile ? 'hidden' : 'visible'})]);
    assert.equal(await view.mobile.evaluate(element => element.open), false);
    const nav = mobile ? view.drawer : view.desktop;
    await currentPage(nav, active, kind);
    await checkOverflow(page, expectedWidth);
    return view;
}

async function openMenu(nav) {
    const menu = assayMenu(nav);
    assert.equal(await menu.evaluate(element => element.open), false);
    const toggle = menu.locator(':scope > summary');
    assert.equal((await toggle.textContent()).trim(), 'Multi-omics');
    await toggle.click();
    assert.equal(await menu.evaluate(element => element.open), true);
    const epigenomics = menu.getByRole('group', {name: 'Epigenomics', exact: true});
    await epigenomics.waitFor();
    assert.deepEqual(await epigenomics.locator('a[href]').evaluateAll(links => links.map(link =>
        [link.textContent.trim(), link.getAttribute('href')])), Array.from(assays).slice(1, 4));
    assert.deepEqual(await menu.locator('a[href]').evaluateAll(links => links.map(link =>
        [link.textContent.trim(), link.getAttribute('href')])), Array.from(assays));
    return {menu, toggle};
}

async function clickRoute(page, link, origin, relative) {
    const target = new URL(relative, origin);
    assert.equal(new URL(await link.getAttribute('href'), page.url()).href, target.href);
    const [navigation] = await Promise.all([
        page.waitForResponse(response => {
            const url = new URL(response.url());
            return response.request().isNavigationRequest() && url.origin === origin.origin &&
                url.pathname === target.pathname && url.search === target.search;
        }),
        link.click(),
    ]);
    assert.equal(navigation.status(), 200, navigation.url());
    await page.waitForURL(target.href, {waitUntil: 'commit'});
    assert.equal(new URL(page.url()).origin, origin.origin);
}

async function directRoute(page, origin, relative) {
    const target = new URL(relative, origin);
    const response = await page.goto(target.href, {waitUntil: 'commit'});
    assert.equal(response.status(), 200, response.url());
    assert.equal(new URL(page.url()).origin, origin.origin);
    assert.equal(new URL(page.url()).pathname, target.pathname);
}

async function verifyDesktop(page, origin, width) {
    await directRoute(page, origin, '/');
    let view = await headerReady(page, width, '/');
    const card = page.getByRole('main').locator('a[href="/browse.jsp"]');
    await card.waitFor();
    await linkFor(view.desktop, 'scRNA-seq').waitFor();
    assert.equal(await linkFor(view.desktop, 'scRNA-seq').getAttribute('href'), '/browse.jsp');
    assert.equal(await assayMenu(view.desktop).evaluate(menu => menu.open), false);
    await clickRoute(page, card, origin, '/browse.jsp');
    view = await headerReady(page, width, '/browse.jsp');
    await page.locator('table tbody tr').first().waitFor();

    for (const [label, relative] of assays) {
        await openMenu(view.desktop);
        await clickRoute(page, linkFor(view.desktop, label), origin, relative);
        view = await headerReady(page, width, relative);
        await page.getByRole('heading', {level: 1}).first().waitFor();
        assert.equal(await assayMenu(view.desktop).evaluate(menu => menu.open), false);
        await linkFor(view.desktop, 'scRNA-seq').waitFor();
    }
    await clickRoute(page, linkFor(view.desktop, 'Releases'), origin, '/releases/');
    view = await headerReady(page, width, '/releases/');
    await clickRoute(page, linkFor(view.desktop, 'Home'), origin, '/');
    await headerReady(page, width, '/');

    for (const [reviewer, parent] of reviewPages) {
        await directRoute(page, origin, reviewer);
        await headerReady(page, width, parent, 'location');
    }
    await directRoute(page, origin, '/details.jsp?said=SAID001#ExperimentInformation');
    view = await headerReady(page, width, '/browse.jsp');
    await page.locator('#ExperimentInformation').waitFor();
    await openMenu(view.desktop);
    await clickRoute(page, linkFor(view.desktop, 'Spatial Transcriptomics'), origin, assays.get('Spatial Transcriptomics'));
    await headerReady(page, width, assays.get('Spatial Transcriptomics'));
}

async function openDrawer(page, view, width) {
    const {mobile, drawer, opener, close, backdrop} = view;
    await opener.click();
    assert.equal(await mobile.evaluate(element => element.open), true);
    await drawer.waitFor();
    await close.waitFor();
    await backdrop.waitFor();
    assert.match((await close.getAttribute('aria-label')) || (await close.innerText()), /close/i);
    // Native details sends its toggle event after the disclosure becomes visible.
    await close.and(page.locator(':focus')).waitFor({timeout: 3000});
    const [panelBox, backdropBox, headerBox] = await Promise.all([drawer.boundingBox(), backdrop.boundingBox(), view.header.boundingBox()]);
    assert.ok(Math.abs(panelBox.y - backdropBox.y) <= 1, 'Drawer and backdrop should start at the same height');
    assert.ok(Math.abs(panelBox.y - (headerBox.y + headerBox.height)) <= 3,
        `Drawer starts at ${panelBox.y}px and header ends at ${headerBox.y + headerBox.height}px`);
    await checkOverflow(page, width);
}

async function closedDrawer(view) {
    await view.drawer.waitFor({state: 'hidden'});
    assert.equal(await view.mobile.evaluate(element => element.open), false);
    assert.ok(await view.opener.evaluate(element => document.activeElement === element), 'Closing the drawer should restore opener focus');
}

async function clickBackdrop(page, view) {
    const point = await view.backdrop.evaluate(element => {
        const bounds = element.getBoundingClientRect();
        for (const x of [bounds.left + 4, bounds.right - 4, bounds.left + bounds.width / 2]) {
            for (const y of [bounds.top + 4, bounds.bottom - 4, bounds.top + bounds.height / 2]) {
                if (document.elementFromPoint(x, y) === element) return {x, y};
            }
        }
        return null;
    });
    assert.ok(point, 'Drawer backdrop should expose a clickable area outside the navigation');
    await page.mouse.click(point.x, point.y);
}

async function tabWrap(page, view) {
    const focusable = await view.drawer.evaluate(nav => {
        const nodes = Array.from(nav.querySelectorAll('button, a[href], summary'))
            .filter(element => element.getClientRects().length && element.tabIndex >= 0 && !element.disabled);
        nodes.at(-1).focus();
        return nodes.length;
    });
    assert.ok(focusable >= 5);
    await page.keyboard.press('Tab');
    assert.ok(await view.close.evaluate(button => document.activeElement === button), 'Tab from the last control should wrap to Close');
    await page.keyboard.press('Shift+Tab');
    assert.ok(await view.drawer.evaluate(nav => {
        const nodes = Array.from(nav.querySelectorAll('button, a[href], summary'))
            .filter(element => element.getClientRects().length && element.tabIndex >= 0 && !element.disabled);
        return document.activeElement === nodes.at(-1);
    }), 'Shift+Tab from Close should wrap to the last drawer control');
}

async function verifyMobile(page, origin, width) {
    await directRoute(page, origin, '/');
    let view = await headerReady(page, width, '/');
    await openDrawer(page, view, width);
    await linkFor(view.drawer, 'scRNA-seq').waitFor();
    const {menu, toggle} = await openMenu(view.drawer);
    await page.keyboard.press('Escape');
    assert.equal(await menu.evaluate(element => element.open), false);
    assert.equal(await view.mobile.evaluate(element => element.open), true);
    assert.ok(await toggle.evaluate(element => document.activeElement === element));
    await page.keyboard.press('Escape');
    await closedDrawer(view);

    await openDrawer(page, view, width);
    await tabWrap(page, view);
    await view.close.click();
    await closedDrawer(view);
    await openDrawer(page, view, width);
    await clickBackdrop(page, view);
    await closedDrawer(view);
    await openDrawer(page, view, width);
    await openMenu(view.drawer);
    await clickRoute(page, linkFor(view.drawer, 'WGBS'), origin, assays.get('WGBS'));
    view = await headerReady(page, width, assays.get('WGBS'));

    await openDrawer(page, view, width);
    await clickRoute(page, linkFor(view.drawer, 'scRNA-seq'), origin, '/browse.jsp');
    view = await headerReady(page, width, '/browse.jsp');
    await page.locator('table tbody tr').first().waitFor();
    await directRoute(page, origin, '/details.jsp?said=SAID001#ExperimentInformation');
    view = await headerReady(page, width, '/browse.jsp');
    await page.locator('#ExperimentInformation').waitFor();
    await openDrawer(page, view, width);
    await openMenu(view.drawer);
    await clickRoute(page, linkFor(view.drawer, 'microRNA'), origin, assays.get('microRNA'));
    await headerReady(page, width, assays.get('microRNA'));
}

async function verifyBreakpoint(page, origin) {
    await page.setViewportSize({width: 1179, height: 840});
    await directRoute(page, origin, '/');
    const view = await headerReady(page, 1179, '/');
    await openDrawer(page, view, 1179);
    await openMenu(view.drawer);
    await page.setViewportSize({width: 1180, height: 840});
    await view.desktop.waitFor();
    await page.waitForFunction(() => !document.querySelector('#inventory-menu-toggle').open);
    await headerReady(page, 1180, '/');
}

async function checkViewport(browser, origin, rewriteHost, width, height) {
    const context = await browser.newContext({viewport: {width, height}, locale: 'en-US', serviceWorkers: 'block'});
    try {
        await context.route('**/*', async route => {
            const request = route.request();
            const url = new URL(request.url());
            if (url.origin !== origin.origin || !['GET', 'HEAD'].includes(request.method())) return route.abort();
            if (['fetch', 'xhr'].includes(request.resourceType()) && !/^\/(?:api|data)\//.test(url.pathname)) {
                // Native scRNA tools can start background work when Details opens; navigation needs only the document.
                return route.abort();
            }
            if (['/umap_png', '/umap_pdf'].includes(url.pathname)) return route.abort();
            if (!rewriteHost) return route.continue();
            const response = await route.fetch({headers: {...request.headers(), host: 'skin-multisaid.com'}, maxRedirects: 0});
            return route.fulfill({response});
        });
        const page = await context.newPage();
        page.setDefaultTimeout(25000);
        if (width === 1440) await verifyDesktop(page, origin, width);
        else await verifyMobile(page, origin, width);
        if (width === 390) await verifyBreakpoint(page, origin);
        console.log(`${width}px · shared Multi-omics navigation passed`);
    } finally {
        await context.unrouteAll({behavior: 'ignoreErrors'});
        await context.close();
    }
}

async function main() {
    const {positionals, values} = parseArgs({allowPositionals: true, options: {'private-inventory': {type: 'boolean'}}});
    assert.equal(positionals.length, 1, 'Usage: verify_multiomics_navigation.cjs URL [--private-inventory]');
    const origin = new URL(positionals[0]);
    assert.equal(origin.hostname, '127.0.0.1', 'Use the loopback preview');
    const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
    const browser = await chromium.launch({executablePath: process.env.CHROME_PATH || undefined, headless: true});
    try {
        for (const [width, height] of [[1440, 1120], [390, 844], [320, 760]]) {
            await checkViewport(browser, origin, values['private-inventory'], width, height);
        }
    } finally {
        await browser.close();
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
