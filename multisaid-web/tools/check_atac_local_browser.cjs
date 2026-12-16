// CHROME_PATH, playwright-core and optional staged public root as argv[2].
const {chromium}=require('playwright-core');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const stage=process.argv[2],base='https://skin-multisaid.com',route=base+'/assays/accessibility/';
const results=process.env.QA_DIR;
const cases=[
    ['cicero-fit','Export filtered TSV',107],
    ['coaccessibility','Export filtered TSV',7],
    ['motif-deviations','Export filtered TSV',36],
    ['motif-footprints','Export profiles TSV',242],
    ['motif-donors','Export motif summary TSV',8],
    ['reference-check','Export comparison TSV',6],
    ['footprints','Export scores TSV',540],
    ['differential-footprints','Export comparison TSV',400],
    ['paired-counts','Export results TSV',12],
    ['label-transfer','Export all TSV',10]
];
async function check(browser) {
    const page=await browser.newPage({viewport:{width:1440,height:900},acceptDownloads:true});
    const errors=[],requests=[],failed=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('requestfailed',r=>failed.push([new URL(r.url()).pathname,r.failure().errorText]));
    page.on('request',r=>{
        if (['fetch','xhr'].includes(r.resourceType()) || /\/(api|data)\/|\.json\b/.test(r.url())) requests.push(r.url());
    });
    if (stage) await page.route(base+'/**',r=>{
        const u=new URL(r.request().url());
        const f=path.join(stage,u.pathname,u.pathname.endsWith('/')?'index.html':'');
        if(fs.existsSync(f)&&fs.statSync(f).isFile()) return r.fulfill({path:f});
        return r.abort('internetdisconnected');
    });
    page.setDefaultNavigationTimeout(360000);
    page.setDefaultTimeout(12000);
    const spin=page.locator('.multisaid-loading'), idle=()=>spin.waitFor({state:'hidden'});
    const shot=async name=>{
        if (results) await page.screenshot({path:path.join(results,(stage?'stage':'live')+name+'.png')});
    };
    const button=(panel,name)=>panel.getByRole('button',{name,exact:true});
    const overflow=()=>page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);
    async function exportRows(panel,title,n) {
        await page.waitForTimeout(300);
        const [download]=await Promise.all([page.waitForEvent('download'),button(panel,title).click()]);
        const rows=fs.readFileSync(await download.path(),'utf8').trim().split('\n');
        assert.equal(rows.length,n+1,title);
        const columns=rows.shift().split('\t').length;
        assert(rows.every(row=>row.split('\t').length===columns));
        await idle();
        return rows;
    }
    const menu=page.locator('.mi-index button.analysis-menu-toggle');
    const home=route+'?species=human&q=KRT14&analysis=local';
    await page.goto(home+'#motif-deviations');
    await idle();
    assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
    console.log('loaded',page.url(),failed);
    assert.equal(await page.locator('.atac-panel').count(),cases.length);
    assert.equal(await page.locator('.mi-index .mi-back').getAttribute('href'),'/assays/accessibility/?species=human&q=KRT14');
    assert(!/displayed sample/i.test(await page.locator('main').innerText()));
    assert.equal(await page.locator('.mi-index [aria-current]').getAttribute('href'),'#motif-deviations');
    const fonts=await page.evaluate(()=>['h1','.mi-subtitle','h2','.atac-panel button'].map(s=>{
        const style=getComputedStyle(document.querySelector('main '+s));return [style.fontFamily,style.fontWeight];
    }));
    assert(fonts.every(([name])=>name.includes('Inter Variable')));
    assert.deepEqual(fonts.map(f=>f[1]),['300','200','300','200']);
    await page.context().setOffline(true);
    for(const width of [1440,390,320]) {
        await page.setViewportSize({width,height:width===1440?900:800});
        await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
        await shot(width);
        if(width<1200) {
            await menu.press('Enter');
            await page.locator('.mi-index nav a').first().press('Escape');
            assert.equal(await menu.getAttribute('aria-expanded'),'false');
            assert(await menu.evaluate(e=>document.activeElement===e));
        }
        for(const [id,action,n] of cases) {
            const panel=page.locator('#'+id);
            if(width<1200) await menu.press('Enter');
            await page.locator('.mi-index nav a[href="#'+id+'"]').press('Enter');
            if(width<1200) assert.equal(await menu.getAttribute('aria-expanded'),'false');
            await page.waitForFunction(id=>location.hash==='#'+id && document.querySelector('.mi-index [aria-current]')?.hash==='#'+id,id);
            const top=(await panel.boundingBox()).y;
            assert(top>=45&&top<220,id+' top '+top);
            const demo=button(panel,id==='differential-footprints'?'Try synthetic cohort':'Try synthetic example');
            await demo.press('Enter');
            await button(panel,action).waitFor();await idle();
            assert(await demo.evaluate(e=>e===document.activeElement));
            assert(!await overflow(),id);
            const rows=await exportRows(panel,action,n);
            if(id==='motif-deviations') {
                await button(panel,'Rank all motifs').click();
                await exportRows(panel,'Export all motifs',3);
            }
            if(id==='differential-footprints') {
                assert(rows.every(r=>r.endsWith('\texact\t252\tNA')));
                await exportRows(panel,'Export donor scores TSV',4000);
            }
            console.log('PASS',width,id,rows.length);
        }
        for (const [id,action] of cases) {
            const panel=page.locator('#'+id);
            assert(await button(panel,action).isVisible());
            await button(panel,id==='differential-footprints'?'Clear cohort':'Clear').click();
            assert(!await button(panel,action).isVisible());
        }
    }
    assert.deepEqual(requests,[]);assert.deepEqual(errors,[]);
    console.log('PASS offline, retained outputs, keyboard navigation, focus, exports and reset',failed);
    await page.context().setOffline(false);
    await page.close();
}
async function catalog(browser) {
    const page=await browser.newPage();
    page.setDefaultTimeout(12000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    let attempts=0,release;
    const gate=new Promise(r=>{release=r;});
    await page.route(base+'/**',async r=>{
        const u=new URL(r.request().url());
        if(u.pathname==='/api/inventory/atac/datasets') {
            if(++attempts===1) {
                await gate;
                return r.fulfill({status:503,body:''});
            }
            return r.fulfill({json:{offset:0,total:1,rows:[{
                id:'human:GSE312129:GSM9338143',sample:'GSM9338143',study:'GSE312129',
                species:'human',reference:'GRCh38',platform:'ATAC'
            }]}});
        }
        if(u.pathname==='/api/downstream/catalog') return r.fulfill({json:{enrichment:[]}});
        if(u.pathname.endsWith('.json')) return r.fulfill({json:{samples:{}}});
        const f=path.join(stage,u.pathname,u.pathname.endsWith('/')?'index.html':'');
        if(fs.existsSync(f)&&fs.statSync(f).isFile()) return r.fulfill({path:f});
        return r.abort('internetdisconnected');
    });
    const link=page.locator('a.atac-local-link'),spin=page.locator('.multisaid-loading');
    const focus=()=>link.evaluate(e=>e===document.activeElement);
    await page.goto(route+'?species=human');
    await spin.waitFor();
    await link.focus();
    assert(await focus());
    release();
    const retry=page.getByRole('button',{name:'Retry',exact:true});
    await retry.waitFor();
    await spin.waitFor({state:'hidden'});
    assert(await focus());
    await retry.evaluate(e=>e.click());
    await page.locator('.page-hero__inner a.atac-local-link').waitFor();
    await spin.waitFor({state:'hidden'});
    assert(await focus());
    assert.equal(await link.count(),1);
    assert.equal(await page.locator('tbody tr').count(),1);
    for (const width of [1440,390,320]) {
        await page.setViewportSize({width,height:850});
        if(results) await page.screenshot({path:path.join(results,'catalog'+width+'.png')});
        assert(!await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1));
    }
    await page.locator('#inventory-find-dataset').click();
    await page.locator('#inventory-search').fill('GSM9338');
    await link.press('Enter');
    await page.waitForURL('**/accessibility/?**analysis=local');
    await page.locator('#cicero-fit').waitFor();
    assert.equal(new URL(page.url()).searchParams.get('q'),'GSM9338');
    assert.equal(new URL(page.url()).searchParams.get('species'),'human');
    await page.locator('#inventory-find-dataset').click();
    await page.locator('#inventory-search').waitFor();
    assert.equal(await page.locator('#inventory-search').inputValue(),'GSM9338');
    await page.goto(route+'#footprints');
    await page.locator('#footprints').waitFor();
    assert.equal(attempts,3);
    assert.deepEqual(errors,[]);
    console.log('PASS pending, HTTP 503, retry, filters, search return and direct hash');
    await page.close();
}
(async()=>{
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
    try {if (stage) await catalog(browser);await check(browser);} finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
