'use strict';

const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {parseArgs} = require('node:util');

const topics = {
    faq: {title: 'FAQ', headings: 10, example: 'What is scSAID?',
        sha: '981eb5a315147c8415454a7b23b58498c460b7e27e636a13516bf3ff8a974b4c'},
    methods: {title: 'Methods', headings: 10, example: 'Species-wise integration with scVI',
        sha: '4ae1636aa971a5cd1a675b8b8add776572a9ff3a9f705e9a68ccc750b80fb882'},
    markers: {title: 'Markers', headings: 4, example: 'Human broad cell types (top 3 markers each)',
        sha: '12107c8007130c9623654a02c3245f9a5f37587551de0d7ad81cd517cf37c25a'},
    pipeline: {title: 'Pipeline', headings: 2, example: 'Overview figure',
        sha: '307f33dce94c0ba4f74e73e1d1ec9afaabd076421bb71b4a8700858f19d4f38b'},
    usage: {title: 'Usage', headings: 14, example: 'Dataset Details page',
        sha: 'da4775a062337b4a1affae00fb268071f5b856e66bf91e8123317a35d003ce8d'},
};
const pdfs = {
    'dotplot_DE_Human_Gross_Map_top3.pdf': '4909ebf29e03295efe0df46456d86808ef8b0b7b7cf4990f0b2627b4ef44a5c2',
    'dotplot_DE_Mouse_Gross_Map_top3.pdf': '1a14b1be447409fc96e4cd0cf71f0249960f85a19ac275ad61d8ea703402d1e2',
    'Fig1-overview.pdf': '6b6770c60d59221a5636c9205dc28ff2b1b06774ec291115b79670e8c25b4290',
};
const pdfTopics = {markers: Object.keys(pdfs).slice(0, 2), pipeline: ['Fig1-overview.pdf']};
const nativeTools = ['gene-search', 'deg-search', 'featureplot', 'compare', 'psospotter'];
const topicPath = topic => `/help?topic=${topic}`;
const main = page => page.locator('main.help-page');
const content = page => main(page).locator('#help-content');

function navViews(page) {
    const header = page.locator('header.inventory-topbar--multiomics');
    const mobile = header.locator('#inventory-menu-toggle');
    return {mobile, opener: mobile.locator(':scope > summary'),
        drawer: header.locator('#multiomics-mobile-navigation'), desktop: header.locator('.inventory-primary-nav')};
}

async function checkTopicLinks(links, origin) {
    assert.deepEqual(await links.evaluateAll(nodes => nodes.map(node => [node.textContent.trim(), node.href])),
        Object.entries(topics).map(([topic, {title}]) => [title, new URL(topicPath(topic), origin).href]));
}

async function clickRoute(page, link, origin, path) {
    const expected = new URL(path, origin).href;
    assert.equal(new URL(await link.getAttribute('href'), page.url()).href, expected);
    const [navigation] = await Promise.all([
        page.waitForResponse(response => response.request().isNavigationRequest() && response.url() === expected),
        link.click(),
    ]);
    assert.equal(navigation.status(), 200, path);
    await page.waitForURL(expected, {waitUntil: 'commit'});
}

async function openFromHome(page, origin, width) {
    const response = await page.goto(origin.href, {waitUntil: 'commit'});
    assert.equal(response.status(), 200);
    const {mobile, opener, drawer, desktop} = navViews(page);
    const isMobile = width < 1180;
    if (isMobile) {
        await opener.click();
        await drawer.waitFor();
        assert.equal(await mobile.evaluate(element => element.open), true);
    }
    const menu = (isMobile ? drawer : desktop).locator('details.inventory-help-menu');
    const summary = menu.locator(':scope > summary');
    assert.equal((await summary.innerText()).trim(), 'Help');
    await summary.focus();
    await summary.press('Enter');
    await menu.getByRole('link', {name: 'FAQ', exact: true}).waitFor();
    assert.equal(await menu.evaluate(element => element.open), true);
    await checkTopicLinks(menu.locator('a[href]'), origin);
    await clickRoute(page, menu.getByRole('link', {name: 'FAQ', exact: true}), origin, topicPath('faq'));
    assert.equal(await navViews(page).mobile.evaluate(element => element.open), false);
}

async function verifyTopic(page, origin, topic, width) {
    const {title, headings, example} = topics[topic];
    const article = content(page);
    await article.and(page.locator('[data-help-state="ready"]')).waitFor();
    assert.equal(await main(page).getAttribute('data-help-topic'), topic);
    await main(page).getByRole('heading', {name: title, exact: true, level: 1}).waitFor();
    await article.getByRole('heading', {name: example, exact: true, level: 2}).waitFor();
    assert.equal(await article.getAttribute('aria-label'), null);
    assert.equal(await article.locator('iframe').count(), 0);

    const linked = await article.locator('h2').evaluateAll(nodes => nodes.map(node => [node.textContent.trim(), node.id]));
    assert.equal(linked.length, headings);
    assert.equal(new Set(linked.map(([, id]) => id)).size, headings);
    assert.ok(linked.every(([, id]) => id.length > 0));
    const toc = main(page).locator('#toc-subheadings .help-sidebar__sublink');
    assert.deepEqual(await toc.evaluateAll(nodes => nodes.map(node => [node.textContent.trim(), node.getAttribute('href')])),
        linked.map(([heading, id]) => [heading, `#${id}`]));

    await checkTopicLinks(main(page).locator('.help-sidebar__topic'), origin);
    const current = main(page).locator('.help-sidebar__topic--active');
    assert.equal(await current.count(), 1);
    assert.equal(await current.getAttribute('aria-current'), 'page');
    assert.equal(await current.evaluate(node => node.href), new URL(topicPath(topic), origin).href);
    for (const nav of [navViews(page).desktop, navViews(page).drawer]) {
        const active = nav.locator('details.inventory-help-menu a[aria-current="page"]');
        assert.equal(await active.count(), 1);
        assert.equal(await active.evaluate(node => node.href), new URL(topicPath(topic), origin).href);
    }

    const layout = await main(page).evaluate(element => {
        const bounds = selector => element.querySelector(selector).getBoundingClientRect().toJSON();
        return {viewport: innerWidth, documentWidth: document.documentElement.scrollWidth,
            bodyWidth: document.body.scrollWidth, sidebar: bounds('.help-sidebar'), article: bounds('#help-content')};
    });
    assert.equal(layout.viewport, width);
    assert.ok(layout.documentWidth <= width && layout.bodyWidth <= width, `${topic} overflows at ${width}px`);
    assert.ok(layout.article.width > 0 && layout.sidebar.width > 0);
    if (width >= 1180) {
        assert.ok(layout.article.left >= layout.sidebar.right, 'Desktop topics should sit next to the article');
    } else {
        assert.ok(layout.article.top >= layout.sidebar.bottom, 'Mobile topics should stack above the article');
    }

    const links = article.locator('figure.help-pdf a');
    assert.deepEqual(await links.evaluateAll(nodes => nodes.map(node => node.href)),
        (pdfTopics[topic] || []).map(name => new URL(`/help/pdf/${name}`, origin).href));
    for (const link of await links.all()) {
        await link.waitFor();
        assert.equal(await link.getAttribute('target'), '_blank');
        assert.match(await link.getAttribute('rel'), /\bnoopener\b/);
        assert.ok(await link.getAttribute('aria-label'));
    }
}

async function headingInView(page, id) {
    await page.waitForFunction(anchor => {
        const heading = document.getElementById(anchor);
        const header = document.querySelector('header.inventory-topbar--multiomics');
        if (!heading || !header) return false;
        const bounds = heading.getBoundingClientRect();
        return bounds.top >= header.getBoundingClientRect().bottom - 1 && bounds.bottom <= innerHeight;
    }, id);
}

async function checkKeyboardToc(page) {
    const id = 'figure-and-table-export';
    const hash = `#${id}`;
    const toc = main(page).locator('#toc-subheadings');
    const link = toc.locator(`a[href="${hash}"]`);
    await page.evaluate(() => document.fonts.ready);
    await link.focus();
    await page.keyboard.press('Enter');
    await page.waitForURL(url => url.hash === hash);
    await page.waitForFunction(anchor => {
        const heading = document.getElementById(anchor);
        if (heading !== document.activeElement) return false;
        const margin = Number.parseFloat(getComputedStyle(heading).scrollMarginTop);
        return Math.abs(heading.getBoundingClientRect().top - margin) <= 3;
    }, id);

    // A scroll observer can replace the correct link after the browser aligns the anchor.
    const settled = await toc.evaluate(async node => {
        const states = [];
        for (let frame = 0; frame < 6; frame++) {
            await new Promise(requestAnimationFrame);
            states.push(Array.from(node.querySelectorAll('[aria-current="location"], .help-sidebar__sublink--active'),
                current => [current.getAttribute('href'), current.getAttribute('aria-current'),
                    current.classList.contains('help-sidebar__sublink--active')]));
        }
        return states;
    });
    for (const state of settled) assert.deepEqual(state, [[hash, 'location', true]], 'Keyboard TOC selection drifted');

    await page.goBack({waitUntil: 'commit'});
    assert.equal(new URL(page.url()).hash, '');
}

async function checkDeepLink(page, origin, width) {
    const id = 'species-wise-integration-with-scvi';
    const methods = `${topicPath('methods')}#${id}`;
    const route = url => url.origin === origin.origin && url.pathname === '/help/methods.md';
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    await page.route(route, async handler => {
        await gate;
        await handler.fallback();
    }, {times: 1});
    try {
        const requested = page.waitForRequest(request => route(new URL(request.url())));
        const result = await page.goto(new URL(methods, origin).href, {waitUntil: 'commit'});
        assert.equal(result.status(), 200);
        await requested;
        await content(page).and(page.locator('[data-help-state="loading"]')).waitFor();
        assert.equal(await content(page).getAttribute('aria-label'), 'Loading');
        assert.equal(await main(page).locator('#toc-subheadings a').count(), 0);
        assert.equal(await content(page).locator('h2').count(), 0);
        release();
        await verifyTopic(page, origin, 'methods', width);
        assert.equal(new URL(page.url()).hash, `#${id}`);
        await headingInView(page, id);
        await main(page).locator(`#toc-subheadings a[href="#${id}"][aria-current="location"]`).waitFor();
    } finally {
        release();
        await page.unroute(route);
    }

    const alternate = 'cell-type-annotation';
    await main(page).locator(`#toc-subheadings a[href="#${alternate}"]`).click();
    assert.equal(new URL(page.url()).hash, `#${alternate}`);
    await headingInView(page, alternate);
    await page.goBack({waitUntil: 'commit'});
    assert.equal(new URL(page.url()).hash, `#${id}`);
    await headingInView(page, id);

    await page.route(route, handler => handler.fulfill({status: 503, body: 'Temporary outage'}), {times: 1});
    await page.reload({waitUntil: 'commit'});
    const error = content(page).locator('.help-content__error[role="status"]');
    await error.waitFor();
    assert.equal(await content(page).getAttribute('data-help-state'), 'error');
    assert.match(await error.innerText(), /unable to load help content.*refresh/i);
    assert.equal(await content(page).locator('h2').count(), 0);
    assert.equal(await main(page).locator('#toc-subheadings a').count(), 0);
    await page.reload({waitUntil: 'commit'});
    await verifyTopic(page, origin, 'methods', width);
    await headingInView(page, id);
}

async function checkUsageLinks(page, origin) {
    const article = content(page);
    for (const tool of nativeTools) {
        const link = article.locator(`a[href="https://skin-scsaid.com/${tool}.jsp"]`);
        assert.equal(await link.count(), 1);
        assert.match(await link.innerText(), /\(scSAID\)$/);
        assert.equal(await link.getAttribute('target'), '_blank');
        assert.match(await link.getAttribute('rel'), /\bnoopener\b/);
        assert.equal(await article.locator(`a[href="/${tool}.jsp"]`).count(), 0);
    }
    const browse = article.getByRole('link', {name: 'Browse datasets', exact: true});
    assert.equal(await browse.evaluate(node => node.href), new URL('/browse.jsp', origin).href);
    await clickRoute(page, article.getByRole('link', {name: 'Download', exact: true}), origin, '/download.jsp');
    await page.getByRole('heading', {name: 'Download Center', level: 1, exact: true}).waitFor();
}

async function checkEndpoints(context, origin, headers) {
    const request = (method, path) => context.request.fetch(new URL(path, origin).href, {method, headers, maxRedirects: 0});
    for (const [path, selected] of [['/help', 'faq'], ['/help?topic=', 'faq'],
        ['/help.jsp', 'faq'], ['/help.jsp?topic=markers', 'markers']]) {
        const response = await request('GET', path);
        assert.equal(response.status(), 200, path);
        assert.match(await response.text(), new RegExp(`data-help-topic="${selected}"`));
    }
    const assets = [
        ...Object.entries(topics).map(([topic, {sha}]) => [`/help/${topic}.md`, /^text\/markdown\b/i, sha]),
        ...Object.entries(pdfs).map(([name, sha]) => [`/help/pdf/${name}`, /^application\/pdf\b/i, sha]),
        ['/CSS/help.css', /^text\/css\b/i],
        ['/lib/marked.min.js', /^(?:text|application)\/javascript\b/i],
    ];
    for (const [path, kind, sha] of assets) {
        const response = await request('GET', path);
        assert.equal(response.status(), 200, path);
        assert.match(response.headers()['content-type'], kind, path);
        if (!sha) continue;
        const body = await response.body();
        assert.equal(createHash('sha256').update(body).digest('hex'), sha, path);
        if (path.endsWith('.pdf')) assert.equal(body.subarray(0, 5).toString(), '%PDF-', path);
    }
    for (const path of ['/help?topic=unknown', '/help.jsp?topic=faq&topic=methods', '/help?topic=faq&extra=1',
        '/help/faq.md?topic=methods', '/help/pdf/Fig1-overview.pdf?v=2']) {
        assert.equal((await request('GET', path)).status(), 400, path);
    }
    for (const path of ['/help', '/help.jsp', '/help/faq.md']) {
        const denied = await request('POST', path);
        assert.ok([403, 405, 501].includes(denied.status()), `POST ${path} returned ${denied.status()}`);
    }
}

async function checkViewport(browser, origin, headers, width, height) {
    const context = await browser.newContext({viewport: {width, height}, locale: 'en-US',
        reducedMotion: 'reduce', serviceWorkers: 'block'});
    try {
        await context.route(url => url.origin !== origin.origin, route => route.abort());
        if (headers) await context.route(url => url.origin === origin.origin, async route => {
            const request = route.request();
            if (!['GET', 'HEAD'].includes(request.method())) return route.abort();
            const response = await route.fetch({headers: {...request.headers(), ...headers}, maxRedirects: 0});
            return route.fulfill({response});
        });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await openFromHome(page, origin, width);
        await verifyTopic(page, origin, 'faq', width);
        for (const topic of Object.keys(topics).slice(1)) {
            const link = main(page).locator('.help-sidebar__topics')
                .getByRole('link', {name: topics[topic].title, exact: true});
            await clickRoute(page, link, origin, topicPath(topic));
            await verifyTopic(page, origin, topic, width);
        }
        if (width === 1440) await checkKeyboardToc(page);
        await checkUsageLinks(page, origin);
        if (width === 1440) await checkEndpoints(context, origin, headers);
        await checkDeepLink(page, origin, width);
        assert.deepEqual(errors, []);
        console.log(`${width}px · native Help Center passed`);
    } finally {
        await context.unrouteAll({behavior: 'ignoreErrors'});
        await context.close();
    }
}

async function verify() {
    const {positionals, values} = parseArgs({allowPositionals: true, options: {'private-inventory': {type: 'boolean'}}});
    assert.equal(positionals.length, 1, 'Usage: verify_help_center.cjs URL [--private-inventory]');
    const origin = new URL(positionals[0]);
    assert.equal(origin.hostname, '127.0.0.1', 'Use the loopback preview');
    const headers = values['private-inventory'] ? {host: 'skin-multisaid.com'} : undefined;
    const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
    const browser = await chromium.launch({executablePath: process.env.CHROME_PATH || undefined, headless: true});
    try {
        for (const [width, height] of [[1440, 1080], [390, 844], [320, 760]]) {
            await checkViewport(browser, origin, headers, width, height);
        }
    } finally {
        await browser.close();
    }
}

verify().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
