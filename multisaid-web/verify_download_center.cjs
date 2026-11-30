'use strict';

const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {readFile} = require('node:fs/promises');
const {parseArgs} = require('node:util');

const downloadPage = '/download.jsp';
const fileRoute = '/download-file';
const workbook = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const files = {
    browse: {name: 'scSAID_Browse_Data.xlsx', size: 25772, type: workbook,
        sha: '35f87e53ed2caa33331b2e4d980ab9eeab15a9f6e137cd000f1056ffab9bd7ac'},
    all: {name: 'scSAID_All_Data.xlsx', size: 59299, type: workbook,
        sha: 'd72193a9ec2061859b9a0a7c1746fd1b720948f04b9dfc9c91aa263e375eb361'},
    integrate: {name: 'scSAID_Integration_Table.xlsx', size: 65029, type: workbook,
        sha: '6d4f68a080825aad0502ae392d734d07d1557d76f7c82c6eeff543ccc9532a36'},
    csv: {name: 'scSAID_sample_metadata.csv', size: 507505, type: 'text/csv',
        sha: '33a254f636f72572574b1a05bf4e348ca17a9b6ad29f0243a60eebad16dd7a0f'},
};
const atlasRecords = ['https://zenodo.org/records/19050479', 'https://zenodo.org/records/19015807'];

function checkBytes(body, file) {
    assert.equal(body.length, file.size, `Native byte count for ${file.name}`);
    assert.equal(createHash('sha256').update(body).digest('hex'), file.sha, `Native bytes for ${file.name}`);
}

function checkManifest(payload) {
    assert.ok(Array.isArray(payload.files));
    assert.deepEqual(payload.files.map(file => file.key).sort(), Object.keys(files).sort());
    for (const file of payload.files) {
        const wanted = files[file.key];
        assert.equal(file.filename, wanted.name);
        assert.equal(file.size, wanted.size);
        assert.equal(file.available, true);
        assert.ok(file.description.trim());
    }
}

function checkAttachment(response, file) {
    assert.equal(response.status(), 200, response.url());
    const headers = response.headers();
    assert.equal(headers['content-type'].split(';')[0], file.type);
    if (file.type === 'text/csv') assert.match(headers['content-type'], /charset\s*=\s*utf-8/i);
    assert.equal(headers['content-disposition'], `attachment; filename="${file.name}"`);
    assert.equal(Number(headers['content-length']), file.size);
}

async function checkEndpoints(context, origin, privateInventory, manifest) {
    const request = (method, target) => context.request.fetch(new URL(target, origin).href, {
        method, headers: privateInventory ? {host: 'skin-multisaid.com'} : undefined, maxRedirects: 0,
    });
    const empty = await request('GET', `${fileRoute}?file=`);
    assert.equal(empty.status(), 200);
    assert.match(empty.headers()['content-type'], /^application\/json/i);
    const listed = await empty.json();
    checkManifest(listed);
    assert.deepEqual([...listed.files].sort((a, b) => a.key.localeCompare(b.key)),
        [...manifest.files].sort((a, b) => a.key.localeCompare(b.key)));

    for (const [key, file] of Object.entries(files)) {
        const target = `${fileRoute}?file=${key}`;
        const head = await request('HEAD', target);
        checkAttachment(head, file);
        assert.equal((await head.body()).length, 0);
        const actual = await request('GET', target);
        checkAttachment(actual, file);
        checkBytes(await actual.body(), file);
    }
    for (const path of [`${fileRoute}?file=unknown`, `${fileRoute}?unexpected=browse`,
        `${fileRoute}?file=browse&file=all`, `${downloadPage}?file=browse`]) {
        assert.equal((await request('GET', path)).status(), 400, path);
    }
    assert.equal((await request('GET', '/download-file/unrecognized')).status(), 404);
    // Temporary loopback proxies may reject unsupported methods before the gateway.
    for (const path of [fileRoute, downloadPage]) {
        const denied = await request('POST', path);
        assert.ok([403, 405, 501].includes(denied.status()), `POST ${path} returned ${denied.status()}`);
    }
}

function viewFor(page) {
    const header = page.locator('header.inventory-topbar--multiomics');
    const mobile = header.locator('#inventory-menu-toggle');
    const drawer = header.locator('#multiomics-mobile-navigation');
    return {header, mobile, drawer, opener: mobile.locator(':scope > summary'),
        desktop: header.locator('.inventory-primary-nav'), main: page.locator('main.download-page')};
}

function cardFor(view, key) {
    const size = view.main.locator(`#${key}-size`);
    const card = view.main.locator(`.download-card:has(#${key}-size)`);
    return {size, card, link: card.locator('.download-card__btn')};
}

function linkFor(nav, label) {
    return nav.getByRole('link', {name: label, exact: true});
}

async function navigate(page, origin, link, pathname) {
    assert.equal(new URL(await link.getAttribute('href'), page.url()).href, new URL(pathname, origin).href);
    const [response] = await Promise.all([
        page.waitForResponse(response => response.request().isNavigationRequest() &&
            new URL(response.url()).origin === origin.origin && new URL(response.url()).pathname === pathname),
        link.click(),
    ]);
    assert.equal(response.status(), 200, response.url());
    await page.waitForURL(new URL(pathname, origin).href, {waitUntil: 'commit'});
}

async function navigationFor(view, mobile) {
    if (!mobile) {
        await view.desktop.waitFor();
        return view.desktop;
    }
    await view.opener.waitFor();
    assert.equal(await view.mobile.evaluate(element => element.open), false);
    await view.opener.click();
    await view.drawer.waitFor();
    return view.drawer;
}

function manifestResponse(page, origin) {
    return page.waitForResponse(response => {
        const url = new URL(response.url());
        return url.origin === origin.origin && url.pathname === fileRoute && !url.search;
    });
}

async function assertCards(page, view, origin, width) {
    await view.main.getByRole('heading', {name: 'Download Center', level: 1, exact: true}).waitFor();
    assert.equal(await view.main.locator('.download-card').count(), 6);
    assert.deepEqual(await view.main.locator('a[href^="https://zenodo.org/records/"]').evaluateAll(links =>
        links.map(link => link.href)), atlasRecords);
    for (const key of Object.keys(files)) {
        const {link} = cardFor(view, key);
        assert.equal(new URL(await link.getAttribute('href'), origin).href, new URL(`${fileRoute}?file=${key}`, origin).href);
    }
    for (const nav of [view.desktop, view.drawer]) {
        const active = nav.locator('a[href="/download.jsp"]');
        assert.equal(await active.count(), 1);
        assert.equal(await active.getAttribute('aria-current'), 'page');
        assert.equal(await nav.locator('.inventory-assay-menu a[href="/download.jsp"]').count(), 0);
    }
    const sizes = await page.evaluate(() => ({viewport: innerWidth,
        document: document.documentElement.scrollWidth, body: document.body.scrollWidth}));
    assert.equal(sizes.viewport, width);
    assert.ok(sizes.document <= width && sizes.body <= width);
}

function renderedSize(size) {
    return `${Number((size / 1024).toFixed(1))} KB`;
}

async function checkLoadedSizes(view) {
    for (const [key, {size}] of Object.entries(files)) {
        const value = renderedSize(size);
        await cardFor(view, key).size.filter({hasText: value}).waitFor();
        assert.equal((await cardFor(view, key).size.textContent()).trim(), value);
    }
}

async function visitWithDelayedManifest(page, origin, view, width, mobile) {
    const route = new URL(fileRoute, origin).href;
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    await page.route(route, async handler => {
        await gate;
        await handler.fallback();
    });
    try {
        await page.goto(origin.href, {waitUntil: 'commit'});
        const nav = await navigationFor(view, mobile);
        const waiting = page.waitForRequest(request => request.url() === route && request.method() === 'GET');
        await Promise.all([navigate(page, origin, linkFor(nav, 'Download'), downloadPage), waiting]);
        await assertCards(page, view, origin, width);
        assert.equal(await view.mobile.evaluate(element => element.open), false);
        for (const key of Object.keys(files)) {
            assert.match((await cardFor(view, key).size.textContent()).trim(), /^(?:—|loading(?: size)?(?:…|\.\.\.)?)$/i);
        }
        const loaded = manifestResponse(page, origin);
        release();
        const response = await loaded;
        assert.equal(response.status(), 200);
        assert.match(response.headers()['content-type'], /^application\/json/i);
        const manifest = await response.json();
        checkManifest(manifest);
        await checkLoadedSizes(view);
        return manifest;
    } finally {
        release();
        await page.unroute(route);
    }
}

async function clickNativeDownload(page, origin, view) {
    const [download] = await Promise.all([page.waitForEvent('download'), cardFor(view, 'browse').link.click()]);
    assert.equal(download.url(), new URL(`${fileRoute}?file=browse`, origin).href);
    assert.equal(download.suggestedFilename(), files.browse.name);
    assert.equal(await download.failure(), null);
    checkBytes(await readFile(await download.path()), files.browse);
    assert.equal(new URL(page.url()).pathname, downloadPage);
}

async function checkFailureStates(page, origin, view, original) {
    const url = new URL(fileRoute, origin).href;
    const incomplete = {...original, files: original.files.map(file => file.key === 'integrate'
        ? {...file, available: false, size: 0} : file)};
    await page.route(url, route => route.fulfill({json: incomplete}), {times: 1});
    await page.reload({waitUntil: 'commit'});
    const unavailable = cardFor(view, 'integrate');
    await unavailable.size.filter({hasText: /unavailable/i}).waitFor();
    assert.equal(await unavailable.link.getAttribute('href'), null);
    assert.equal(await unavailable.link.getAttribute('aria-disabled'), 'true');
    await cardFor(view, 'browse').size.filter({hasText: renderedSize(files.browse.size)}).waitFor();
    assert.ok(await cardFor(view, 'browse').link.getAttribute('href'));

    await page.route(url, route => route.fulfill({status: 503, json: {error: 'Temporary metadata outage'}}), {times: 1});
    await page.reload({waitUntil: 'commit'});
    for (const key of Object.keys(files)) {
        const {size, link} = cardFor(view, key);
        await size.filter({hasText: 'Size unavailable'}).waitFor();
        assert.equal((await size.textContent()).trim(), 'Size unavailable');
        assert.equal(new URL(await link.getAttribute('href'), origin).href, new URL(`${fileRoute}?file=${key}`, origin).href);
        assert.notEqual(await link.getAttribute('aria-disabled'), 'true');
    }
    await page.reload({waitUntil: 'commit'});
    await checkLoadedSizes(view);
}

async function checkViewport(browser, origin, privateInventory, width, height) {
    const mobile = width < 1180;
    const context = await browser.newContext({viewport: {width, height}, locale: 'en-US',
        acceptDownloads: true, serviceWorkers: 'block'});
    try {
        await context.route('**/*', async route => {
            const request = route.request();
            const url = new URL(request.url());
            if (url.origin !== origin.origin || !['GET', 'HEAD'].includes(request.method())) return route.abort();
            if (!privateInventory) return route.continue();
            const response = await route.fetch({headers: {...request.headers(), host: 'skin-multisaid.com'}, maxRedirects: 0});
            return route.fulfill({response});
        });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        page.setDefaultTimeout(30000);
        const view = viewFor(page);
        const manifest = await visitWithDelayedManifest(page, origin, view, width, mobile);
        if (!mobile) {
            await checkEndpoints(context, origin, privateInventory, manifest);
            await clickNativeDownload(page, origin, view);
            await checkFailureStates(page, origin, view, manifest);
        }
        const nav = await navigationFor(view, mobile);
        await navigate(page, origin, linkFor(nav, 'scRNA-seq'), '/browse.jsp');
        await page.locator('table tbody tr').first().waitFor();
        assert.equal(await view.mobile.evaluate(element => element.open), false);
        assert.deepEqual(errors, []);
        console.log(`${width}px · native Download Center passed`);
    } finally {
        await context.unrouteAll({behavior: 'ignoreErrors'});
        await context.close();
    }
}

async function verify() {
    const {positionals, values} = parseArgs({allowPositionals: true, options: {'private-inventory': {type: 'boolean'}}});
    assert.equal(positionals.length, 1, 'Usage: verify_download_center.cjs URL [--private-inventory]');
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

verify().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
