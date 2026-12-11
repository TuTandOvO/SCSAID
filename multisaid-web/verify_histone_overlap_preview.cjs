"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const {chromium} = require(process.env.PLAYWRIGHT_PATH || "playwright-core");

const origin = process.argv[2] || "http://127.0.0.1:8789";
const route = "/api/review/chromatin/peak-overlap";
const healthy = "EXP__human__CUTRUN__H3K27ac__GSE226425__GSE226425_H3K27ac_Healthy_2__73f16c0cc2";
const caseSet = "EXP__human__CUTRUN__H3K27ac__GSE226425__GSE226425_H3K27ac_HS_3__0eff567945";
const pair = healthy + "," + caseSet;
const researchSite = "https://skin-scsaid.com/details.jsp?said=SAID001#ExperimentInformation";
const production = process.env.HISTONE_OVERLAP_PRODUCTION === "1";
const publicSite = new URL(origin).hostname === "skin-multisaid.com";

async function verifyAPI(request) {
    const catalog = await request.get(origin + route + "?view=catalog");
    const data = await catalog.json();
    assert.equal(catalog.status(), 200);
    assert.equal(data.scope, production ? "public" : "local-preview");
    assert.equal(data.scientific_status, "HOLD");
    assert.ok(data.overlap.some(row => row.id === healthy) && data.overlap.some(row => row.id === caseSet));
    const parameters = new URLSearchParams({view: "comparison", sets: pair, mask: 3, limit: 2});
    const response = await request.get(origin + route + "?" + parameters);
    const report = await response.json();
    assert.equal(response.status(), 200);
    assert.equal(report.assembly, "GRCh38");
    assert.equal(report.rows.length, 2);
    assert.equal(report.jaccard[0][1], 0.2646427638960286);
    assert.equal(report.intersections[2].bp, 10064065);
    const head = await request.head(origin + route + "?" + parameters);
    assert.equal(head.status(), 200);
    assert.equal((await head.body()).length, 0);
    // The public nginx listener blocks writes before the read-only worker sees them.
    const deniedWrite = await request.post(origin + route, {data: {sets: pair}});
    assert.equal(deniedWrite.status(), publicSite ? 403 : production ? 405 : 501);
    const unknown = new URLSearchParams({view: "comparison", sets: healthy + ",other", mask: 3});
    assert.equal((await request.get(origin + route + "?" + unknown)).status(), 404);
    assert.equal((await request.get(origin + route + "?" + parameters + "&mask=1")).status(), 400);
    return report.intersections[2].regions;
}

async function spinner(page, control) {
    const overlay = page.locator(".multisaid-loading");
    await overlay.waitFor({state: "visible"});
    const box = await overlay.boundingBox();
    const windowSize = page.viewportSize();
    assert.ok(Math.abs(box.x + box.width / 2 - windowSize.width / 2) <= 1.5);
    assert.ok(Math.abs(box.y + box.height / 2 - windowSize.height / 2) <= 1.5);
    if (control) assert.equal(await control.evaluate(element => element === document.activeElement), true);
    return overlay;
}

async function verifyPage(browser, width, expectedSpans) {
    const context = await browser.newContext({
        viewport: {width, height: 900}, isMobile: width === 390, hasTouch: width === 390,
        acceptDownloads: true, reducedMotion: width === 390 ? "reduce" : "no-preference",
    });
    const page = await context.newPage();
    const panel = page.locator("[data-histone-peak-overlap]");
    const out = process.env.HISTONE_OVERLAP_QA_DIR;
    let simulateFailure = false;
    try {
        await page.route("**" + route + "?*", async intercepted => {
            await new Promise(resolve => setTimeout(resolve, 330));
            if (simulateFailure) {
                simulateFailure = false;
                await intercepted.fulfill({status: 503, body: "Simulated test outage"});
                return;
            }
            await intercepted.continue();
        });
        await page.goto(origin + "/assays/chromatin/", {waitUntil: "domcontentloaded"});
        const link = page.getByRole("link", {name: "Compare Histone peak sets"});
        await link.focus();
        await link.press("Enter");
        await panel.getByRole("heading", {name: "Histone peak-set overlap"}).waitFor();
        const indicator = await spinner(page);
        await indicator.waitFor({state: "hidden"});
        const caseCheckbox = panel.getByRole("checkbox", {name: /GSM7074771/});
        const healthyCheckbox = panel.getByRole("checkbox", {name: /GSM7074768/});
        for (const other of await panel.getByRole("checkbox").all()) {
            if (!pair.split(",").includes(await other.inputValue()) && await other.isChecked()) {
                await other.focus();
                await other.press("Space");
            }
        }
        for (const box of [caseCheckbox, healthyCheckbox]) {
            if (!await box.isChecked()) {
                await box.focus();
                await box.press("Space");
            }
        }
        await caseCheckbox.focus();
        await caseCheckbox.press("Space");
        const compare = panel.getByRole("button", {name: "Compare peak sets"});
        await compare.focus();
        await compare.press("Enter");
        assert.match(await panel.getByRole("status").textContent(), /two to four/i);
        await caseCheckbox.focus();
        await caseCheckbox.press("Space");

        await compare.focus();
        await compare.press("Enter");
        await spinner(page, compare);
        await panel.getByRole("table", {name: "Base-pair Jaccard"}).waitFor();
        assert.match(await panel.getByRole("table", {name: "Base-pair Jaccard"}).innerText(), /0\.2646/);
        assert.equal(await compare.evaluate(element => getComputedStyle(element).fontWeight), "200");
        assert.equal(await panel.getByRole("heading", {name: "Histone peak-set overlap"}).evaluate(element => {
            const style = getComputedStyle(element);
            return style.fontFamily.startsWith('"Inter Variable"') && style.fontWeight === "300";
        }), true);
        assert.equal(await panel.getByRole("columnheader").first().evaluate(element => getComputedStyle(element).fontWeight), "300");
        await indicator.waitFor({state: "hidden"});
        assert.equal(await compare.evaluate(element => element === document.activeElement), true);

        const filter = panel.getByLabel("Exact membership");
        await filter.focus();
        await filter.selectOption("3");
        await spinner(page, filter);
        assert.equal(await filter.inputValue(), "3");
        await panel.getByText(expectedSpans.toLocaleString("en-US") + " genomic intervals match this membership.").waitFor();
        const intervals = panel.getByRole("table", {name: "Genomic intervals"});
        assert.equal(await intervals.locator("tbody tr").count(), 40);
        const initial = await intervals.locator("tbody tr").first().innerText();
        const next = panel.getByRole("button", {name: "Next intervals"});
        await next.focus();
        await next.press("Enter");
        await panel.getByText(/^41–80 of /).waitFor();
        assert.notEqual(await intervals.locator("tbody tr").first().innerText(), initial);
        const previous = panel.getByRole("button", {name: "Previous intervals"});
        await previous.focus();
        await previous.press("Enter");
        await panel.getByText(/^1–40 of /).waitFor();
        assert.equal(await intervals.locator("tbody tr").first().innerText(), initial);

        const download = panel.getByRole("button", {name: "Download filtered TSV"});
        const saved = page.waitForEvent("download", {timeout: publicSite ? 120000 : 30000});
        await download.focus();
        await download.press("Enter");
        await spinner(page, download);
        const response = await saved;
        assert.equal(response.suggestedFilename(), "histone-peak-overlap.tsv");
        const lines = (await fs.readFile(await response.path(), "utf8")).trimEnd().split("\n");
        assert.equal(lines.length - 1, expectedSpans);
        assert.equal(lines.slice(1).reduce((total, row) => total + Number(row.split("\t")[3]), 0), 10064065);
        assert.ok(lines.slice(1).every(row => row.split("\t")[4] === "1 & 2"));
        await indicator.waitFor({state: "hidden"});

        simulateFailure = true;
        await compare.focus();
        await compare.press("Enter");
        await spinner(page, compare);
        await panel.getByText("The local overlap data could not be loaded.").waitFor();
        await indicator.waitFor({state: "hidden"});
        assert.equal(await intervals.isVisible(), true);
        const retry = panel.getByRole("button", {name: "Retry", exact: true});
        await retry.focus();
        await retry.press("Enter");
        await spinner(page, retry);
        await panel.getByText("99,998 genomic intervals match this membership.").waitFor();
        await indicator.waitFor({state: "hidden"});
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        if (out) {
            await page.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, 0); });
            await page.screenshot({path: path.join(out, `overlap-${width}.png`)});
            const reference = await context.newPage();
            const hero = await reference.goto(researchSite, {waitUntil: "domcontentloaded", timeout: 25000});
            assert.equal(hero.status(), 200);
            await reference.screenshot({path: path.join(out, `scsaid-${width}.png`)});
            await reference.close();
        }
        console.log(`Verified peak selection, exact membership, keyboard, centered spinner, retry and TSV at ${width}px.`);
    } finally {
        await context.close();
    }
}

(async () => {
    const browser = await chromium.launch({headless: true, executablePath: process.env.CHROME_PATH});
    try {
        const context = await browser.newContext();
        const expectedSpans = await verifyAPI(context.request);
        await context.close();
        for (const width of [1440, 390]) await verifyPage(browser, width, expectedSpans);
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
