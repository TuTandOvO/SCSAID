// Run with CHROME_PATH, playwright-core and native R with Cicero 1.3.9.
const {chromium}=require('playwright-core');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const stage=process.argv[2],base='https://skin-multisaid.com';
async function check(browser) {
    const page=await browser.newPage({viewport:{width:1440,height:900},locale:'en-US',acceptDownloads:true});
    page.setDefaultTimeout(360000);
    const pending=new Set();
    page.on('request',r=>pending.add(r));
    for (const event of ['requestfinished','requestfailed']) page.on(event,r=>pending.delete(r));
    page.on('console',msg=>{if (msg.type()==='error') console.log('Browser error',msg.text().slice(0,140));});
    const timer=setInterval(()=>console.log('Waiting for',Array.from(pending,r=>new URL(r.url()).pathname).slice(0,6)),20000);
    timer.unref();
    const errors=[],requests=[];
    page.on('pageerror',err=>errors.push(err.message));
    if(stage) await page.route(base+'/**',r=>{
        const u=new URL(r.request().url());
        const f=path.join(stage,u.pathname,u.pathname.endsWith('/')?'index.html':'');
        if(fs.existsSync(f)&&fs.statSync(f).isFile()) return r.fulfill({path:f});
        return r.continue();
    });
    // Also exercise a degraded connection while the local panel is already usable.
    const delayed=process.env.DELAY_SAMPLE==='1';
    let release;
    const gate=new Promise(resolve=>{release=resolve;});
    if (delayed) await page.route(base+'/**',async route=>{
        const u=new URL(route.request().url());
        if (u.pathname.endsWith('/index.json')) return route.fallback();
        if (/^\/(?:api\/downstream\/|api\/inventory\/atac\/query|assets\/(?:atac-evidence\/(?!catalog\.json)|atac-embeddings\/GSM|atac-native-qc-)|data\/assay-supplement\/)/.test(u.pathname)) {
            await gate;
            return route.abort('internetdisconnected');
        }
        return route.fallback();
    });
    await page.goto(base+'/assays/accessibility/?dataset=human%3AGSE312129%3AGSM9338143#cicero-fit',{waitUntil:'domcontentloaded'});
    const panel=page.locator('#cicero-fit');
    const button=name=>panel.getByRole('button',{name,exact:true});
    const demo=button('Try synthetic example'),run=button('Fit library'),clear=button('Clear');
    const spin=page.locator('.multisaid-loading'),wait=()=>spin.waitFor({state:'hidden'});
    const message=panel.locator('[role=status]').first(),rows=panel.locator('tbody tr');
    const file=panel.locator('input[type=file]'),query=panel.locator('input[type=search]');
    const cutoff=panel.locator('input[type=number]'),sign=panel.locator('select');
    const get=async name=>{
        const download=page.waitForEvent('download');
        await button(name).click();
        return (await download).path();
    };
    const scores=async()=>fs.readFileSync(await get('Export filtered TSV'),'utf8').trim().split('\n').slice(1).map(r=>r.split('\t'));
    const put=t=>file.setInputFiles({name:'my-aggregate.tsv',mimeType:'text/tab-separated-values',buffer:Buffer.from(t)});
    await demo.waitFor();console.log('Fitting panel ready');
    if (delayed) {
        await demo.click();await rows.first().waitFor();
        assert(await spin.isVisible());
        assert.equal(await rows.count(),20);
        await clear.click();release();
        console.log('PASS fitting and clearing while sample data are still pending');
    }
    await wait();clearInterval(timer);console.log('Initial loader cleared');
    await page.locator('a[href="#cicero-fit"]').first().click();
    page.on('request',r=>{if(r.url().startsWith('http')) requests.push([r.method(),r.url()]);});
    await page.context().setOffline(true);
    await panel.locator('summary').click();
    const script=await get('Download R helper'),input=await get('Download example TSV');
    const text=fs.readFileSync(input,'utf8'),ref=input+'.reference';
    const src=fs.readFileSync(path.join(__dirname,'../shared_web/assets/atac-samples.js'),'utf8');
    assert.equal(fs.readFileSync(script,'utf8'),src.split('function ciceroWriter() {')[1].split(String.fromCharCode(96))[1]);
    require('node:child_process').execFileSync(process.env.RSCRIPT||'Rscript',
        ['--vanilla',path.join(__dirname,'check_cicero_reference.R'),script,input,ref],{stdio:'inherit'});
    await panel.locator('summary').click();
    const expected=new Map(fs.readFileSync(ref,'utf8').trim().split('\n').slice(1).map(r=>{
        const [a,b,v]=r.split('\t');return [a+'|'+b,v];
    }));
    const verify=(all,origin)=>{
        assert.equal(all.length*2,expected.size);
        assert.equal(new Set(all.map(r=>r.slice(0,2).join('|'))).size,all.length);
        for(const [a,b,v,n,asm,width,limit,penalty,source] of all) {
            const value=expected.get(a+'|'+b);
            assert(value==='NA'?v==='NA':Math.abs(Number(value)-Number(v))<1e-8);
            assert.deepEqual([asm,+width,+limit,+penalty,source],['GRCh38',500000,200,0.42,origin]);
            assert(+n===1||+n===2);
        }
        assert(all.some(r=>r[3]==='2')&&all.some(r=>+r[2]<0)&&all.some(r=>+r[2]>0));
    };
    for(const width of [1440,390,320]) {
        await page.setViewportSize({width,height:900});
        await demo.focus();await demo.press('Enter');await rows.first().waitFor();await wait();
        assert(await demo.evaluate(el=>el===document.activeElement));
        assert.equal(await rows.count(),20);
        const layout=await panel.evaluate(el=>[document.documentElement.scrollWidth,
            getComputedStyle(el.querySelector('button')).fontWeight,getComputedStyle(el.querySelector('h2')).fontWeight,
            getComputedStyle(el.querySelector('h2')).fontFamily]);
        assert.deepEqual(layout.slice(0,3),[width,'200','300']);assert.match(layout[3],/Inter Variable/);
        await panel.evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));
        if (process.env.QA_DIR) await page.screenshot({path:path.join(process.env.QA_DIR,(stage?'stage':'live')+width+'.png')});
        const all=await scores();verify(all,'synthetic');
        await button('Next').click();assert.match(await panel.locator('[role=status]').last().innerText(),/^21/);
        await button('Previous').click();
        await sign.selectOption('negative');
        assert.deepEqual(await scores(),all.filter(r=>+r[2]<0));
        await sign.selectOption('all');await cutoff.fill('0.1');
        assert.deepEqual(await scores(),all.filter(r=>Math.abs(+r[2])>=0.1));
        await cutoff.fill('1.2');assert(await button('Export filtered TSV').isDisabled());
        await cutoff.fill('0');await query.fill(all[0][0]);
        assert.deepEqual(await scores(),all.filter(r=>r.slice(0,2).includes(all[0][0])));
        await clear.click();assert.equal(await rows.count(),0);
        console.log('PASS',width,all.length,'fitted pairs against native R, filters and controls');
    }
    await put(text);await run.click();await rows.first().waitFor();await wait();verify(await scores(),'local');
    const exported=await get('Export filtered TSV');
    const comparison=page.locator('#coaccessibility');
    await panel.getByText('Open Cicero Comparison').click();
    for (const field of await comparison.locator('input[type=file]').all()) await field.setInputFiles(exported);
    await comparison.locator('select').first().selectOption('GRCh38');
    await comparison.getByRole('button',{name:'Compare files',exact:true}).click();
    await comparison.locator('tbody tr').first().waitFor();await wait();
    const out=page.waitForEvent('download');
    await comparison.getByRole('button',{name:'Export filtered TSV',exact:true}).click();
    const checkRows=fs.readFileSync(await (await out).path(),'utf8').trim().split('\n').slice(1);
    assert.equal(checkRows.length*2,expected.size);
    assert(checkRows.every(r=>r.split('\t')[6]===r.split('\t')[7]));
    await put(text.replace('GRCh38','bad'));await run.click();await wait();
    assert.match(await message.innerText(),/header/);assert.equal(await rows.count(),0);
    await page.evaluate(()=>{
        const original=Blob.prototype.arrayBuffer;
        Blob.prototype.arrayBuffer=async function(){await new Promise(resolve=>setTimeout(resolve,650));return original.call(this);};
    });
    await put(text);await run.focus();await run.press('Enter');await spin.waitFor();
    assert(await spin.evaluate(el=>{
        const r=el.getBoundingClientRect();
        return Math.abs(r.x+r.width/2-innerWidth/2)<2&&Math.abs(r.y+r.height/2-innerHeight/2)<2&&getComputedStyle(el).pointerEvents==='none';
    }));
    assert(await button('Cancel fit').evaluate(el=>el===document.activeElement));
    await button('Cancel fit').click();await wait();
    await page.waitForTimeout(750);assert.equal(await rows.count(),0);assert.match(await message.innerText(),/cancelled/);
    await run.click();await spin.waitFor();await clear.click();await wait();
    await page.waitForTimeout(750);assert.equal(await rows.count(),0);
    assert.deepEqual(errors,[]);
    assert(requests.every(([m,u])=>m==='GET'&&!u.includes('my-aggregate')&&!u.includes('chr1_')));
    console.log('PASS helper, local file, comparison roundtrip, errors, loading and cancellation',requests.map(r=>new URL(r[1]).pathname));
}
(async()=>{
    const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
    try{await check(browser);}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
