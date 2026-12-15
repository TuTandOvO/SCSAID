'use strict';

const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright-core');
const fs=require('node:fs'), path=require('node:path');
const origin='https://skin-multisaid.com', stage=process.env.MIRNA_STAGE;
async function exercise(browser,width){
    const page=await browser.newPage({locale:'en-US',viewport:{width,height:920},isMobile:width<600,hasTouch:width<600});
    const primary='GSM893577', valid='GSM893565', invalid='GSM1243287';
    const requests=[],errors=[];
    page.setDefaultTimeout(100000);
    page.on('pageerror',error=>errors.push(error.message));
    page.on('request',req=>{
        const url=new URL(req.url());
        if (url.pathname==='/api/inventory/mirna/detail') requests.push(url.searchParams.get('dataset'));
    });
    if(stage)await page.route('**/*',route=>{
        const u=new URL(route.request().url());
        if (u.origin!==origin||route.request().method()!=='GET') return route.abort();
        const f=path.join(stage,u.pathname.endsWith('/')?u.pathname+'index.html':u.pathname);
        return fs.existsSync(f)&&fs.statSync(f).isFile()?route.fulfill({path:f}):route.continue();
    });
    try{
        assert.equal((await page.goto(origin+'/assays/mirna/?dataset='+primary+'&mirna=h_mirbase_01919#expression',
            {waitUntil:'domcontentloaded'})).status(),200);
        const exp=page.locator('#expression');
        await exp.getByRole('button',{name:'Compare samples',exact:true}).click();
        const area=exp.locator('.mirna-comparison');
        const peer=area.getByLabel('Second sample from GSE36236');
        const compare=area.getByRole('button',{name:'Compare expression'});
        const notice=area.locator(':scope > p[role=status]');
        const table=area.getByRole('table');
        await peer.fill(valid);
        await compare.click();
        await notice.filter({hasText:/No reads were detected in GSM893565/}).waitFor();
        assert.deepEqual(await table.locator('tbody tr').evaluateAll(rows=>rows.map(r=>[...r.cells].map(c=>c.innerText))),
            [[primary,'8','296,296.296296','HOLD'],[valid,'0','0','HOLD']]);
        assert.ok(requests.includes(valid));
        await peer.fill(' '+invalid.toLowerCase()+' ');
        await compare.click();
        assert.match(await notice.innerText(),/same study, species and mature reference/);
        assert.equal(await table.count(),0);
        assert.ok(!requests.includes(invalid));
        assert.ok(await compare.evaluate(el=>document.activeElement===el));
        if(process.env.MIRNA_QA){
            await page.evaluate(()=>document.fonts.ready);
            await area.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
            await page.screenshot({path:path.join(process.env.MIRNA_QA,'peer-'+(stage?'stage':'live')+width+'.png')});
        }
        assert.ok(await area.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1));
        const panel=exp.locator('.mp-pair');
        const profile=panel.getByLabel('Second profile from GSE36236');
        const button=panel.getByRole('button',{name:'Compare profiles'});
        await profile.fill(invalid);
        await button.click();
        assert.match(await panel.innerText(),/same study, species, platform and mature reference/);
        assert.ok(!requests.includes(invalid));
        console.log('PASS',width,'measured zero, cleared old results, immediate rejection for both comparison tools');
        if(stage&&width===1440){
            await page.evaluate(id=>{delete window.MultiSAIDMirnaMetadata.samples[id];},invalid);
            await peer.fill(invalid);
            await compare.click();
            await notice.filter({hasText:/same study, species and mature reference/}).waitFor();
            assert.ok(requests.includes(invalid));
            assert.equal(await table.count(),0);
            console.log('PASS fallback to inventory for missing metadata');
        }
        assert.deepEqual(errors,[]);
    }finally{await page.close();}
}
(async()=>{
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined});
    try{for(const w of process.argv.length>2?process.argv.slice(2).map(Number):[1440,390,320])await exercise(browser,w);}
    finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
