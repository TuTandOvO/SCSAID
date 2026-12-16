// Run with playwright-core and CHROME_PATH. Native study fixtures are restricted to offline staging.
'use strict';
const {chromium}=require('playwright-core');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const stage=process.argv[2],base='https://skin-multisaid.com',native=process.env.STATE_REFERENCE;
if(native&&!stage) throw Error('Use study files only in offline staging.');
async function test(browser) {
    const page=await browser.newPage({viewport:{width:1440,height:960},acceptDownloads:true});
    const errors=[],requests=[];
    page.on('pageerror',e=>errors.push(e.message));
    if(stage) await page.route('**/*',route=>{
        const u=new URL(route.request().url());
        const file=path.join(stage,u.pathname,u.pathname.endsWith('/')?'index.html':'');
        if(u.origin===base&&fs.existsSync(file)&&fs.statSync(file).isFile()) return route.fulfill({path:file});
        return route.abort();
    });
    await page.goto(base+'/assays/chromatin/?analysis=local#state-agreement',{timeout:240000});
    await page.evaluate(()=>document.fonts.ready);
    page.setDefaultTimeout(30000);
    const panel=page.locator('#state-agreement'),table=panel.locator('table');
    const btn=name=>panel.getByRole('button',{name,exact:true});
    const label=name=>panel.getByLabel(name);
    const status=panel.getByRole('status');
    const idle=()=>page.locator('.multisaid-loading').waitFor({state:'hidden',timeout:90000});
    const press=async name=>{const b=btn(name);await b.focus();await b.press('Enter');await idle();};
    const download=async name=>{
        await page.waitForTimeout(310);
        const [d]=await Promise.all([page.waitForEvent('download'),press(name)]);
        const s=fs.readFileSync(await d.path(),'utf8');
        assert(!s.includes('.bed'));
        return s.trim().split('\n').slice(1).map(r=>r.split('\t'));
    };
    const demo='Try comparison example',run='Compare segmentations',clear='Clear comparison';
    const summary='Export agreement TSV',counts='Export state counts TSV';
    const a=label('Model A bin size'),b=label('Model B bin size'),subset=label('Bin subset');
    const first=label('Model A segments'),second=label('Model B segments'),peaks=label('Peak files');
    await btn(run).waitFor();await idle();
    assert.equal(await page.locator('.chip-local-links a[href="#state-agreement"]').count(),1);
    await page.context().setOffline(true);
    page.on('request',r=>{if(['xhr','fetch'].includes(r.resourceType())) requests.push(r.url());});
    for(const width of [1440,390,320]) {
        await page.setViewportSize({width,height:960});
        await press(demo);
        assert.match(await status.innerText(),/Synthetic example/);
        assert.match(await panel.innerText(),/0.9444/);
        assert.equal(await table.locator('tbody tr').count(),4);
        assert.equal(await table.locator('tbody tr').last().locator('td').last().innerText(),'40');
        await panel.locator('.agreement-totals').evaluate(e=>e.scrollIntoView({behavior:'instant',block:'center'}));
        await page.waitForTimeout(250);
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        assert(await panel.evaluate(e=>[...e.querySelectorAll('th,td,h2,button,p,small')].every(n=>Number(getComputedStyle(n).fontWeight)<=300)));
        if (process.env.QA_DIR) await page.screenshot({path:path.join(process.env.QA_DIR,(stage?'stage':'live')+width+'.png')});
        await subset.selectOption('peak');
        assert.equal(await table.locator('tbody tr').last().locator('td').last().innerText(),'10');
        await label('Chromosome scope').selectOption({label:'chr2'});
        assert.equal(await table.locator('tbody tr').last().locator('td').last().innerText(),'4');
        const report=await download(summary),matrix=await download(counts);
        assert.equal(report.length,9);assert.equal(matrix.length,81);
        assert.equal(report[0][7],'1');assert.equal(report[2][10],'NA');
        assert.deepEqual(matrix.slice(0,9).map(r=>+r[13]),[0,0,30,5,0,0,3,2,0]);
        assert(report.every(r=>r[0]==='synthetic'));
        await press(clear);assert(!await table.count());
        console.log('PASS',width,'layout, synthetic results, filters, keyboard and full exports');
    }
    assert(await btn(demo).evaluate(b=>{
        b.focus();b.click();
        const spinner=document.querySelector('.multisaid-loading'),r=spinner.getBoundingClientRect();
        const ok=b===document.activeElement&&getComputedStyle(spinner).pointerEvents==='none'
            &&Math.abs(r.x+r.width/2-innerWidth/2)<2&&Math.abs(r.y+r.height/2-innerHeight/2)<2;
        [...b.parentElement.querySelectorAll('button')].find(x=>x.textContent==='Cancel comparison').click();
        return ok;
    }));
    await idle();await page.waitForTimeout(100);
    assert.match(await status.innerText(),/cancelled/);assert(!await table.count());
    const file=(name,s)=>({name,mimeType:'text/plain',buffer:Buffer.from(s)});
    await first.setInputFiles(file('a.bed','chr1\t0\t400\tE1\nchr1\t400\t800\tE2\n'));
    await second.setInputFiles(file('b.bed','chr1\t0\t400\tE2\nchr1\t400\t800\tE1\n'));
    await label('Shared assembly').selectOption('Synthetic');await a.fill('200');await b.fill('300');await press(run);
    assert.match(await status.innerText(),/multiple/);assert(!await table.count());
    await b.fill('200');await press(run);assert.match(await panel.innerText(),/1\.0000/);
    assert.equal(await subset.locator('option').count(),1);
    await peaks.setInputFiles(file('p.bed','chr2\t0\t1\n'));assert(!await table.count());
    await press(run);assert.match(await status.innerText(),/no overlap/);
    await press(clear);assert.equal(await first.inputValue(),'');
    if(native) {
        const gold=JSON.parse(fs.readFileSync(path.join(native,'readback.json'),'utf8'));
        assert.equal(gold.release_eligible,false);
        const bed=model=>path.join(native,'model-'+model.states+'-'+model.width,'model','WT1_'+model.states+'_segments.bed');
        await first.setInputFiles(bed(gold.models[0]));
        await label('Shared assembly').selectOption('GRCm38');await a.fill('200');
        await peaks.setInputFiles(gold.inputs.libraries.map(r=>path.join(native,'prepared',r.gsm+'.bed')));
        for(const fit of gold.models.slice(1)) {
            await second.setInputFiles(bed(fit));await b.fill(String(fit.width));await press(run);
            assert(await table.count(),await status.innerText());
            const report=await download(summary),matrix=await download(counts);
            assert.equal(report.length,60);assert.equal(matrix.length,60*3*fit.states);
            for(const [i,key,ari] of [[0,'all','adjusted_rand'],[1,'with_peak_at_200bp','adjusted_rand_with_peak']]) {
                const ref=fit.vs_primary[key].flat(),data=matrix.slice(i*ref.length,(i+1)*ref.length);
                assert.deepEqual(data.map(r=>+r[13]),ref);
                assert(Math.abs(+report[i][10]-fit.vs_primary[ari])<1e-12);
                assert.equal(+report[i][9],ref.reduce((a,b)=>a+b));
                assert.equal(+report[i][9],report.slice(3).filter(r=>r[8]===report[i][8]).reduce((n,r)=>n+Number(r[9]),0));
            }
            console.log('PASS native reference',fit.states,fit.width,report[0][9],report[1][9]);
        }
    }
    assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
    console.log('PASS missing inputs, label permutation, reset, cancellation and offline execution');
}
(async()=>{
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
    try {await test(browser);} finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
