'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const {MIRNA_STAGE: stage, MIRNA_FIXTURES: fixtures, MIRNA_QA: out} = process.env;
const origin = 'https://skin-multisaid.com';
const supplement = '/data/assay-supplement/20261215-v1/mirna.json';

// Use a clean temporary directory as MIRNA_FIXTURES. Run once with --record,
// then supply MIRNA_STAGE pointing at a built public root for the offline checks.
// Without either option the script exercises the production site directly.
function responseFile(route) {
    return path.join(fixtures,'responses',crypto.createHash('sha256').update(route).digest('hex')+'.json');
}

async function record() {
    assert.ok(fixtures,'Set MIRNA_FIXTURES to a new directory for the public test records');
    fs.mkdirSync(path.join(fixtures,'responses'),{recursive:true});
    const routes = [supplement, '/api/inventory/mirna/detail?dataset=GSM1243287'];
    for (const id of ['GSM893577','GSM832490']) {
        for (const view of ['detail','expression-profile','query']) {
            routes.push('/api/inventory/mirna/'+view+'?dataset='+id+(view==='query'?'&tool=run_qc':''));
        }
    }
    for (const view of ['catalog','qc&study=GSE33665','qc&study=GSE245676','qc&study=GSE36236']) {
        routes.push('/api/review/mirna/analysis?view='+view);
    }
    for (const route of routes) {
        const res = await fetch(origin+route);
        assert.equal(res.status,200);
        const body = await res.text();
        assert.ok(!JSON.parse(body).error);
        const file = route===supplement ? path.join(fixtures,'supplement.json') : responseFile(route);
        fs.writeFileSync(file,body,{flag:'wx'});
    }
}

async function check(browser, width, mode) {
    const mobile = width < 600;
    const page = await browser.newPage({locale:'en-US', viewport:{width,height:930}, isMobile:mobile, hasTouch:mobile});
    page.setDefaultTimeout(stage ? 18000 : 145000);
    const matrix = mode.startsWith('matrix');
    const id = matrix ? 'GSM7846784' : mode === 'alias' ? 'GSM832490' : 'GSM893577';
    const errors = [], requests = [];
    page.on('pageerror', e=>errors.push(e.message));
    page.on('request', req=>requests.push(new URL(req.url()).pathname));
    let release;
    const hold = new Promise(resolve=>{release = resolve;});
    if (stage) await page.route('**/*', async route=>{
        const url = new URL(route.request().url());
        if (url.origin !== origin || route.request().method() !== 'GET') return route.abort();
        const p = url.pathname;
        if (p === supplement) {
            await hold;
            if (mode.endsWith('failure')) return route.fulfill({status:503,body:'unavailable'});
            return route.fulfill({path:path.join(fixtures, 'supplement.json')});
        }
        if (p.startsWith('/api/')) {
            const source = responseFile(p+url.search);
            if (fs.existsSync(source)) return route.fulfill({path:source});
            // Keep unrelated study analyses offline in the isolated failure tests.
            return route.fulfill({status:503,body:'unavailable'});
        }
        const f = path.join(stage,p.endsWith('/')?p+'index.html':p);
        return fs.existsSync(f) && fs.statSync(f).isFile() ? route.fulfill({path:f}) : route.abort();
    });
    try {
        const start = Date.now();
        const response = await page.goto(origin+'/assays/mirna/?dataset='+id+(matrix?'#overview':'#expression'),
            {waitUntil:'domcontentloaded'});
        assert.equal(response.status(), 200);
        const ring = page.locator('.multisaid-loading__ring');
        const host = page.locator('#mirna-detail');
        const hero = page.locator('#mi-hero-summary');
        if (stage) {
            await ring.waitFor();
            if (matrix) {
                assert.equal(await host.count(),0);
                assert.equal(requests.filter(p=>p.includes('/api/inventory/')).length,0);
            } else {
                await hero.getByText(id,{exact:true}).waitFor();
                await page.locator('#expression .mp-pair').waitFor();
                assert.equal(await page.evaluate(()=>!!window.MultiSAIDMirnaReview), false);
                assert.equal(await page.locator('#mr-work').getAttribute('aria-busy'),'true');
                const input = page.locator('.mp-pair input[list]');
                await input.focus();
                const ids = await input.evaluate(el=>Array.from(el.list.options,o=>o.value));
                assert.ok(ids.length && !ids.includes(id));
                if (id==='GSM893577') {
                    assert.equal(ids.length,17);
                    assert.ok(ids.includes('GSM893565'));
                }
                assert.ok(!requests.includes('/api/inventory/mirna/datasets'));
                assert.ok(await input.evaluate(el=>document.activeElement===el));
                if (mode === 'pasted' || mode === 'fallback') {
                    if (mode === 'fallback') await page.evaluate(()=>{ delete window.MultiSAIDMirnaMetadata.samples.GSM1243287; });
                    await input.fill(mode === 'pasted' ? 'GSM7846784' : 'GSM1243287');
                    await page.locator('.mp-pair button[type=submit]').click();
                    assert.equal(requests.filter(p=>p.endsWith('/mirna/detail')).length,1);
                }
                if (mode === 'cancel') {
                    await host.locator('.mi-back').click();
                    assert.equal(await host.count(),0);
                }
            }
            const rect = await ring.boundingBox();
            assert.ok(rect &&
                      Math.abs(rect.x+rect.width/2-width/2)<=1 && Math.abs(rect.y+rect.height/2-465)<=1);
            release();
        }
        if (mode.endsWith('failure')) {
            await page.getByText(/Additional study profiles and clustering/).waitFor();
            if (matrix) await hero.getByText('Sample details unavailable').waitFor();
            else await page.locator('.mp-pair').waitFor();
        } else if (mode === 'cancel') {
            await page.locator('.mr-total').waitFor();
            assert.equal(await host.count(),0);
            assert.equal(await page.evaluate(()=>Object.keys(window.MultiSAIDMirnaMetadata.samples).length),1116);
        } else {
            await hero.getByText(id,{exact:true}).waitFor();
            await page.waitForFunction(()=>window.MultiSAIDMirnaReview?.release==='final_review_20261202');
            if (matrix) {
                await page.getByText(/No separate run-level profile/).waitFor();
                assert.equal(await page.locator('#expression').count(),0);
                if (!stage) {
                    const picker = page.locator('#study-expression [data-key=sample]');
                    await picker.waitFor();
                    assert.equal(await picker.inputValue(),id);
                }
            } else if (mode === 'fallback') {
                await page.locator('.mp-pair').getByText(/same study, species, platform/).waitFor();
                await page.locator('#expression').getByRole('button',{name:'Compare samples',exact:true}).click();
                const area = page.locator('.mirna-comparison');
                await area.locator('input[name=sample]').fill('GSM1243287');
                await area.locator('input[name=feature]').fill('h_mirbase_01919');
                await area.getByRole('button',{name:'Compare expression'}).click();
                await area.getByText(/same study, species and mature reference/).waitFor();
                assert.equal(requests.filter(p=>p.endsWith('/mirna/detail')).length,3);
            } else if (mode === 'pasted') {
                await page.locator('.mp-pair').getByText(/only in the study matrix/).waitFor();
                await page.locator('#expression').getByRole('button',{name:'Compare samples',exact:true}).click();
                const area = page.locator('.mirna-comparison');
                await area.locator('input[name=sample]').fill('GSM7846784');
                await area.locator('input[name=feature]').fill('h_mirbase_01919');
                await area.getByRole('button',{name:'Compare expression'}).click();
                await area.getByText(/only in the study matrix/).waitFor();
                assert.equal(requests.filter(p=>p.endsWith('/mirna/detail')).length,1);
            } else if (mode === 'alias') {
                await page.getByText(/Technical lane pooled under GSM832489/).waitFor();
            } else {
                await page.locator('#expression .mp-pair').waitFor();
            }
        }
        if (matrix) assert.ok(!requests.some(p=>p.includes('/api/inventory/mirna/')));
        await ring.waitFor({state:'hidden'});
        assert.equal(requests.filter(p=>p===supplement).length,1);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        if (mode==='sample' && out) {
            await page.locator('#overview').evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));
            await page.evaluate(async()=>{
                await document.fonts.ready;
                await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
            });
            await page.screenshot({animations:'disabled',path:path.join(out,'startup-'+(stage?'stage':'live')+width+'.png')});
        }
        assert.deepEqual(errors,[]);
        console.log('PASS',stage?'delayed':'public',width,mode,Date.now()-start,'ms');
    } catch (e) {
        console.error(width,mode,errors,(await page.locator('main').innerText()).slice(0,460));
        throw e;
    } finally { release(); await page.close(); }
}

(async()=>{
    if (process.argv.includes('--record')) return record();
    if (stage) assert.ok(fixtures && fs.existsSync(path.join(fixtures,'supplement.json')), 'Run --record first');
    const browser = await chromium.launch({executablePath:process.env.CHROME_PATH || undefined});
    try {
        const cases = stage ? ['sample','matrix','alias','pasted','fallback','cancel','failure','matrix-failure'] : ['sample','matrix'];
        let checks = 0;
        for (const w of [1440,390,320]) for (const mode of cases) {
            if (process.argv.length>2 && !process.argv.slice(2).includes(w+'-'+mode)) continue;
            await check(browser,w,mode);
            ++checks;
        }
        assert.ok(checks, "No matching cases");
    } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
