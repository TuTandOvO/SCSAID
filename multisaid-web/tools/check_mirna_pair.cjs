'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');

const origin = 'https://skin-multisaid.com';
const stage = process.env.MIRNA_STAGE;
const out = process.env.MIRNA_QA;
const mobile = process.argv.includes('--mobile');
const [a,b] = mobile ? ['GSM1262633','GSM1262634'] : ['GSM1243287','GSM1243288'];
const url = origin + '/assays/mirna/?dataset=' + a;
const assets = ['/assays/mirna/', '/assets/mirna-sample-comparison.js', '/assets/mirna-demo-panels.js',
    '/assets/mirna-demo-panels.css','/assets/mirna-sample-detail.js'];

async function readExport(page, trigger) {
    const [download] = await Promise.all([page.waitForEvent('download'), trigger.click()]);
    assert.equal(download.suggestedFilename(), a + '-' + b + '-detected-miRNA.tsv');
    const text = fs.readFileSync(await download.path(), 'utf8');
    const [keys, ...lines] = text.trimEnd().split('\n').map(line => line.split('\t'));
    return lines.map(values => Object.fromEntries(keys.map((key, index) => [key, values[index]])));
}

async function verify(page) {
    const errors = [];
    const profiles = {};
    page.on('pageerror', e => errors.push(e.message));
    page.on('response', async response => {
        if (response.ok() && response.url().includes('/api/inventory/mirna/expression-profile?')) {
            const doc = await response.json().catch(() => null);
            if (doc) profiles[doc.dataset] = doc.rows;
        }
    });
    if (stage) await page.route('**/*', request => {
        const u = new URL(request.request().url());
        if (u.origin !== origin || request.request().method() !== 'GET') return request.abort();
        if (!assets.includes(u.pathname)) return request.continue();
        const source = path.join(stage, u.pathname + (u.pathname.endsWith('/') ? 'index.html' : ''));
        return request.fulfill({path: source});
    });
    await page.goto(url + '#expression', {waitUntil:'domcontentloaded'});
    const panel = page.locator('#expression .mp-pair');
    const peer = panel.getByLabel('Second profile from', {exact:false});
    const submit = panel.getByRole('button',{name:'Compare profiles'});
    const save = panel.getByRole('button',{name:'Download filtered TSV'});
    const progress = page.locator('.multisaid-loading__ring');
    await panel.waitFor();
    await peer.fill(b);
    await submit.click();
    await save.waitFor();
    await progress.waitFor({state:'hidden'});
    assert.ok(await submit.evaluate(el => document.activeElement === el));
    const rows = panel.locator('tbody tr');
    const filter = panel.getByLabel('Detected in');
    const search = panel.getByLabel('Find a cluster');
    const order = panel.getByLabel('Order by');
    const link = await panel.getByRole('link',{name:'Link to this pair'}).getAttribute('href');
    assert.equal(link, url + '&profilePeer=' + b + '#expression');
    const data = await readExport(page, save);
    const maps = [a,b].map(id => new Map(profiles[id].map(row => [row[2],row])));
    const totals = [a,b].map(id => profiles[id].reduce((n, r) => n + r[3], 0));
    assert.deepEqual(totals, mobile ? [10698,16541] : [7704992,1387903]);
    const union = new Set([...maps[0].keys(), ...maps[1].keys()]);
    assert.equal(data.length, union.size);
    assert.deepEqual(new Set(data.map(r => r.cluster)), union);
    assert.equal(await rows.count(), union.size);
    assert.equal(await panel.locator('svg circle[data-group]').count(), union.size);
    assert.equal(await panel.locator('.mp-pair-summary').getByText(/HOLD/).count(),2);
    let lastGap = Infinity;
    const groups = {both:0,A:0,B:0};
    for (const r of data) {
        const first = maps[0].get(r.cluster), second = maps[1].get(r.cluster);
        const key = first && second ? 'both' : first ? 'A' : 'B';
        assert.equal(r.detected_in, key);
        groups[key]++;
        assert.equal(r.mature_names, (first || second)[0]);
        assert.equal(r.accessions, (first || second)[1]);
        assert.equal(r.species, mobile ? 'mouse' : 'human');
        assert.equal(r.study, mobile ? 'GSE52299' : 'GSE51359');
        assert.equal(r.source_release, 'mirna_processed_v1');
        for (const [i,tag] of ['A','B'].entries()) {
            const reads = maps[i].get(r.cluster)?.[3] || 0;
            assert.equal(r['sample_' + tag], [a,b][i]);
            assert.equal(+r['assigned_reads_' + tag],totals[i]);
            assert.equal(+r['reads_' + tag],reads);
            assert.equal(r['review_' + tag],'HOLD');
            assert.ok(Math.abs(+r['CPM_' + tag] - reads * 1e6 / totals[i]) < 0.00000051);
        }
        assert.equal(+r.CPM_B_minus_A, Number((r.CPM_B - r.CPM_A).toFixed(6)));
        assert.ok(Math.abs(+r.CPM_B_minus_A) <= lastGap);
        lastGap = Math.abs(+r.CPM_B_minus_A);
    }
    if (!mobile) assert.deepEqual(groups,{both:498,A:612,B:29});
    console.log('Verified each cluster against the released profiles',a,b,groups);
    for (const width of mobile ? [390,320] : [1440,1024]) {
        await page.setViewportSize({width,height:990});
        await page.evaluate(() => document.fonts.ready);
        await panel.evaluate(el => el.scrollIntoView({behavior:'instant',block:'start'}));
        await page.waitForTimeout(300);
        const stats = await panel.evaluate(el => {
            const font = target => [getComputedStyle(target).fontFamily.split(',')[0],getComputedStyle(target).fontWeight];
            return {body:document.documentElement.scrollWidth, panel:el.clientWidth, content:el.scrollWidth,
                heading:font(el.querySelector('h3')),button:font(el.querySelector('button')),
                cell:font(el.querySelector('td')),x:el.getBoundingClientRect().x};
        });
        console.log(width,stats);
        if (out) await page.screenshot({path:path.join(out,'mirna-' + (stage?'stage':'live') + width + '.png')});
        assert.ok(stats.body <= width+1 && stats.content <= stats.panel+1);
        for (const key of ['heading','button','cell']) {
            assert.match(stats[key][0],/Inter Variable/);
            assert.equal(stats[key][1], key === 'button' ? '200':'300');
        }
    }
    const second = rows.nth(1).getByRole('button');
    await second.focus();
    await page.keyboard.press('Enter');
    assert.match(await panel.locator('.mp-pair-focus').innerText(),new RegExp(data[1].cluster));
    const point = panel.locator('svg circle[data-group]').first();
    if (mobile) await point.tap(); else await point.hover();
    assert.match(await panel.locator('.mp-pair-focus').innerText(),new RegExp(data[0].cluster));
    for (const key of ['both','A','B']) {
        await filter.selectOption(key.toLowerCase());
        assert.equal(await rows.count(),groups[key]);
        const sub = await readExport(page, save);
        assert.deepEqual(sub,data.filter(r => r.detected_in === key));
    }
    await filter.selectOption('all');
    await order.selectOption('b');
    const sorted = await readExport(page,save);
    assert.ok(sorted.every((r,i) => i === 0 || +r.CPM_B <= +sorted[i-1].CPM_B));
    await search.fill(data[1].cluster);
    assert.equal(await rows.count(),1);
    assert.deepEqual(await readExport(page,save), [data[1]]);
    await search.fill('unlisted_value');
    assert.equal(await rows.count(),0);
    assert.ok(await save.isDisabled());
    await page.goto(link, {waitUntil:'domcontentloaded'});
    await save.waitFor();
    assert.equal(await rows.count(),data.length);
    assert.equal(await peer.inputValue(), b);
    assert.ok(!(await page.locator('#mirna-detail .mi-back').getAttribute('href')).includes('profilePeer'));
    assert.deepEqual(await readExport(page,save),data);
    await peer.fill(a);
    await submit.click();
    await panel.getByText(/different sample/).waitFor();
    assert.equal(await rows.count(),0);
    await peer.fill(mobile ? 'GSM1243287' : 'GSM1262633');
    await submit.click();
    await panel.getByText(/same study, species, platform/).waitFor();
    assert.equal(await rows.count(),0);
    await progress.waitFor({state:'hidden'});
    assert.deepEqual(errors, []);
    console.log('PASS sizes, interaction, sorts and filters, TSV exports, link, self and mismatched samples');
    if (!stage || mobile) return;
    const profileURL = origin + '/api/inventory/mirna/expression-profile?dataset=' + b;
    const fake = {dataset:b, columns:['Mature names','Accessions','Cluster','Reads','CPM'],rows:profiles[b]};
    let release;
    const paused = new Promise(r => release = r);
    let started;
    const arrived = new Promise(r => started = r);
    await page.route(profileURL,async route => {
        started();
        await paused;
        await route.fulfill({json:fake}).catch(() => {});
    },{times:1});
    await peer.fill(b);
    await submit.click();
    await arrived;
    const rect = await progress.boundingBox();
    const vp = page.viewportSize();
    assert.ok(Math.abs(rect.x + rect.width/2 - vp.width/2) <= 1);
    assert.ok(Math.abs(rect.y + rect.height/2 - vp.height/2) <= 1);
    assert.ok(await submit.evaluate(el => el === document.activeElement));
    assert.ok(await peer.isEnabled());
    await panel.getByRole('button',{name:'Cancel'}).click();
    await progress.waitFor({state:'hidden'});
    release();
    assert.equal(await rows.count(),0);
    for (const [payload, message] of [
        [{...fake,dataset:a}, /differs from/],
        [{...fake,rows:fake.rows.slice(1)}, /incomplete/],
        [{...fake,rows:[...fake.rows, fake.rows[0]]}, /reconcile/],
        [{...fake,rows:fake.rows.map((r,i) => i ? r : [...r.slice(0,4), r[4]+2])}, /reconcile/],
        [{...fake,rows:fake.rows.map((r,i) => i ? r : ['wrong-alias',...r.slice(1)])}, /identities/],
    ]) {
        await page.route(profileURL,r => r.fulfill({json:payload}),{times:1});
        await submit.click();
        await panel.getByText(message).waitFor({timeout:20000});
        assert.equal(await rows.count(),0);
        await progress.waitFor({state:'hidden'});
        assert.ok(await submit.evaluate(el => el === document.activeElement));
    }
    await submit.click();
    await save.waitFor();
    assert.equal(await rows.count(),data.length);
    assert.deepEqual(errors, []);
    console.log('PASS centered spinner, cancellation, wrong sample, partial, duplicate, wrong CPM, alias conflict and retry');
}

(async () => {
    const browser = await chromium.launch({executablePath:process.env.CHROME_PATH || undefined});
    try {
        const page = await browser.newPage({locale:'en-US',viewport:{width:mobile?390:1440,height:990},
            hasTouch:mobile,isMobile:mobile});
        page.setDefaultTimeout(85000);
        try { await verify(page); }
        catch (error) {
            console.error((await page.locator('.mp-pair').first().textContent({timeout:2000}).catch(() => 'no panel')).slice(0,550));
            throw error;
        }
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
