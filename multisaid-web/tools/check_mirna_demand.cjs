'use strict';
// Use --record after check_mirna_startup.cjs --record in the same fixture directory.
// With MIRNA_STAGE, replay those HTTP responses and exercise interruptions offline.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const {MIRNA_STAGE: stage, MIRNA_FIXTURES: fixtures, MIRNA_QA: out} = process.env;
const origin = 'https://skin-multisaid.com';
const url = origin + '/assays/mirna/?dataset=GSM893577&mirna=h_mirbase_01919#';
const target = '/data/mirna-targets/target-evidence-v4.json';
const enrichment = '/data/mirna-enrichment/target-enrichment-v98.json';
const supplemental = '/data/assay-supplement/20261215-v1/mirna.json';
function file(route) {
    if (route === supplemental) return path.join(fixtures,'supplement.json');
    if ([target,enrichment].includes(route)) return path.join(fixtures,'evidence',path.basename(route));
    return path.join(fixtures,'responses',crypto.createHash('sha256').update(route).digest('hex')+'.json');
}
async function record() {
    fs.mkdirSync(path.join(fixtures,'evidence'),{recursive:true});
    for (const route of [target,enrichment,'/api/review/mirna/catalog','/api/review/mirna/profile?cluster=h_mirbase_01919',
        '/api/inventory/mirna/detail?dataset=GSM893565',...['GSM893577','GSM893565'].map(id=>
            '/api/inventory/mirna/query?dataset='+id+'&tool=mature_expression&q=h_mirbase_01919&offset=0')]) {
        const res = await fetch(origin+route);
        assert.equal(res.status,200);
        const data = await res.text();
        assert.ok(!JSON.parse(data).error);
        fs.writeFileSync(file(route), data,{flag:'wx'});
    }
}
async function check(browser, width, mode) {
    const mobile = width < 600;
    const page = await browser.newPage({locale:'en-US',viewport:{width,height:910},isMobile:mobile,hasTouch:mobile});
    const requests = [], errors = [];
    let release;
    const wait = new Promise(r=>{release=r;});
    page.setDefaultTimeout(stage ? 12000 : 180000);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',req=>requests.push(new URL(req.url()).pathname));
    if (stage) await page.route('**/*',async route=>{
        const u = new URL(route.request().url());
        if (u.origin!==origin || route.request().method()!=='GET') return route.abort();
        const p = u.pathname;
        if (p===target && mode==='retry' && requests.filter(x=>x===target).length===1)
            return route.fulfill({status:503,body:'unavailable'});
        if (p===target && mode==='cancel') await wait;
        if (p.startsWith('/api/') || p.startsWith('/data/')) {
            const f = file(p+u.search);
            return fs.existsSync(f) ? route.fulfill({path:f}) : route.fulfill({status:503,body:'unavailable'});
        }
        const f = path.join(stage,p.endsWith('/') ? p+'index.html' : p);
        return fs.existsSync(f)&&fs.statSync(f).isFile() ? route.fulfill({path:f}) : route.abort();
    });
    const start = Date.now();
    const ring = page.locator('.multisaid-loading__ring');
    const exp = page.locator('#expression');
    const summary = page.locator('#mirna-target-summary');
    const genes = page.locator('#network [data-mirna-target-gene]');
    const dots = page.locator('#enrichment .mp-dot');
    try {
        const fragment = mode==='deep' ? 'network' : 'expression';
        assert.equal((await page.goto(url+fragment,{waitUntil:'domcontentloaded'})).status(),200);
        await exp.getByRole('heading',{name:'hsa-miR-21-5p',exact:true}).waitFor();
        await page.locator('#network .mp-state').filter({hasText:/Reference evidence for/}).waitFor();
        if (mode!=='deep') {
            await ring.waitFor({state:'hidden'});
            assert.ok(!requests.includes(target) && !requests.includes(enrichment),'offscreen indexes loaded');
            await exp.getByRole('button',{name:'Compare samples',exact:true}).click();
            const area=exp.locator('.mirna-comparison');
            await area.getByLabel('Second sample from GSE36236').fill('GSM893565');
            await area.getByRole('button',{name:'Compare expression'}).click();
            await area.getByText(/No reads were detected in GSM893565/).waitFor();
            await ring.waitFor({state:'hidden'});
            assert.ok(!requests.includes(target) && !requests.includes(enrichment));
            assert.ok(!requests.includes('/assets/nunito.ttf'));
            console.log('PASS',width,mode,'comparison ready, no offscreen evidence requests',Date.now()-start,'ms');
            if(mode==='scroll') await page.locator('#network').evaluate(e=>e.scrollIntoView({behavior:'instant'}));
            else await exp.getByRole('link',{name:'Regulatory network',exact:true}).click();
        }
        if (mode==='cancel') {
            await page.locator('#mirna-target-status').filter({hasText:/Loading curated/}).waitFor();
            await ring.waitFor();
            const rect=await ring.boundingBox();
            assert.ok(Math.abs(rect.x+rect.width/2-width/2)<1 && Math.abs(rect.y+rect.height/2-455)<1);
            const back=page.locator('#mirna-detail .mi-back');
            assert.ok(await back.isEnabled());
            await back.click();
            await page.locator('.mr-total').waitFor();
            await ring.waitFor({state:'hidden'});
            release();
            assert.equal(await page.locator('#mirna-detail').count(),0);
        } else {
            if (mode==='retry') {
                const retry=page.getByRole('button',{name:'Retry target evidence'});
                await retry.waitFor();
                await ring.waitFor({state:'hidden'});
                await retry.click();
            }
            await genes.first().waitFor();
            assert.match(await summary.innerText(),/24 target genes · 28 evidence records/);
            await page.locator('.mp-target-edges line').first().waitFor({state:'attached'});
            assert.equal(await genes.count(),await page.locator('.mp-target-edges line').count());
            await genes.nth(1).click();
            const gene=await genes.nth(1).getAttribute('data-mirna-target-gene');
            assert.equal(await page.locator('#mirna-target-gene').inputValue(),gene);
            if(out) await page.screenshot({path:path.join(out,'demand-'+(stage?'stage':'live')+width+'-'+mode+'.png')});
            await exp.getByRole('link',{name:'Enrichment',exact:true}).click();
            await dots.first().waitFor();
            await ring.waitFor({state:'hidden'});
            const chart=await dots.evaluateAll(els=>els.map(e=>[e.dataset.pathway,+e.dataset.overlap,+e.dataset.q]));
            assert.equal(chart.length,10);
            if (fixtures) {
                const expected=JSON.parse(fs.readFileSync(file(enrichment))).profiles['hsa-mir-21-5p'];
                assert.equal(expected.mappedTargets,22);
                for (const [id,count,q] of chart) {
                    const result=expected.results.find(r=>r.pathway===id);
                    assert.equal(count,result.overlap.length);
                    assert.equal(q,result.q);
                }
            }
            await dots.last().click();
            assert.ok((await page.locator('#mirna-enrich-pathway-link').getAttribute('href')).includes(chart.at(-1)[0]));
            assert.equal(requests.filter(p=>p===target).length,mode==='retry'?2:1);
            assert.equal(requests.filter(p=>p===enrichment).length,1);
            assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        }
        assert.deepEqual(errors,[]);
        console.log('PASS',width,mode,'requests and interactions',Date.now()-start,'ms');
    } catch(e) {
        console.error(width,mode,errors,requests.filter(p=>p.startsWith('/data/')),
            await page.locator('#network .mp-state').allTextContents());
        throw e;
    } finally { release(); await page.close(); }
}
(async()=>{
    if(process.argv.includes('--record')) return record();
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined});
    try {
        const cases=stage?['links','scroll','deep','cancel','retry']:['links'];
        const wanted=process.argv.slice(2);
        let count=0;
        for (const width of [1440,390,320]) for (const mode of cases) {
            if (wanted.length && !wanted.includes(width+'-'+mode)) continue;
            await check(browser,width,mode);
            ++count;
        }
        assert.ok(count>0);
    } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
