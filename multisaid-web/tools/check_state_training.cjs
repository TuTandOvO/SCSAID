// CHROMHMM_JAR points to the pinned native reference. Pass a staged public root or omit for production.
'use strict';
const {chromium}=require('playwright-core');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const stage=process.argv[2],base='https://skin-multisaid.com';
const names=['chrExample','chrSecond'];
function native(model,tables,beds) {
    const jar=process.env.CHROMHMM_JAR;
    assert.equal(require('node:crypto').createHash('sha256').update(fs.readFileSync(jar)).digest('hex'),
        '4f87091329df1148db1f3c53286efcae2502e95ca9e2310d9fb88762a1baab6d');
    const tmp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'check-fit-'));
    try {
        const dir=path.join(tmp,'input'),out=path.join(tmp,'out'),param=path.join(tmp,'model_3.txt');
        fs.mkdirSync(dir);
        fs.writeFileSync(param,model);
        tables.forEach((data,i)=>fs.writeFileSync(path.join(dir,'Demo_'+names[i]+'_binary.txt'),data));
        require('node:child_process').execFileSync('java',['-Xmx600m','-jar',jar,'MakeSegmentation','-b','200',param,dir,out]);
        const rows=fs.readFileSync(path.join(out,'Demo_3_segments.bed'),'utf8').trim().split('\n');
        assert.deepEqual(beds.flatMap(b=>b.trim().split('\n')).sort(),rows.sort());
    } finally {fs.rmSync(tmp,{recursive:true,force:true});}
}
async function test(browser) {
    const page=await browser.newPage({viewport:{width:1440,height:900},acceptDownloads:true});
    const errors=[],requests=[];
    page.on('pageerror',e=>errors.push(e.message));
    if(stage) await page.route('**/*',route=>{
        const u=new URL(route.request().url());
        const file=path.join(stage,u.pathname,u.pathname.endsWith('/')?'index.html':'');
        if(u.origin===base&&fs.existsSync(file)&&fs.statSync(file).isFile()) return route.fulfill({path:file});
        return route.abort();
    });
    await page.goto(base+'/assays/chromatin/?analysis=local#chromhmm',{timeout:240000});
    await page.evaluate(()=>document.fonts.ready);
    page.setDefaultTimeout(15000);
    const panel=page.locator('#chromhmm'),training=panel.locator('.chip-training');
    const btn=name=>panel.getByRole('button',{name,exact:true});
    const label=name=>panel.getByLabel(name,{exact:!['Display chromosome','Assembly'].includes(name)});
    const idle=()=>page.locator('.multisaid-loading').waitFor({state:'hidden'});
    const status=panel.locator('[role=status]').first();
    const download=async name=>{
        await page.waitForTimeout(300);
        const [file]=await Promise.all([page.waitForEvent('download'),btn(name).click()]);
        await idle();
        return fs.readFileSync(await file.path(),'utf8');
    };
    await idle();
    await page.context().setOffline(true);
    page.on('request',r=>{if(/^https?:/.test(r.url())) requests.push(r.url());});
    await label('Fit from binary tables').check();
    const demo=btn('Try synthetic example'),run=btn('Fit and segment');
    await demo.focus();await demo.press('Enter');await idle();
    assert(await demo.evaluate(e=>e===document.activeElement));
    assert.equal(await training.locator('tbody tr').count(),3,await status.innerText());
    assert.match(await training.innerText(),/2 chromosomes .*480 bins/);
    for(const width of [1440,390,320]) {
        await page.setViewportSize({width,height:900});
        await training.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
        await page.waitForTimeout(300);
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        assert.equal(await run.evaluate(e=>getComputedStyle(e).fontWeight),'200');
        assert.equal(await training.locator('td').first().evaluate(e=>getComputedStyle(e).fontWeight),'300');
        if(process.env.QA_DIR) await page.screenshot({path:path.join(process.env.QA_DIR,(stage?'stage':'live')+width+'.png')});
    }
    const fitted=await download('Download fitted model');
    const log=(await download('Export training log')).trim().split('\n').slice(1).map(r=>r.split('\t'));
    assert(log.length>1&&log.length<=21);
    log.forEach((r,i)=>{
        assert.equal(r.length,9);
        assert.deepEqual(r.slice(0,7),['synthetic','Synthetic','200','2','480','3',String(i)]);
        if(i) assert(Math.abs((r[7]-log[i-1][7])/480-Number(r[8]))<1e-10&&Number(r[8])>=-1e-8);
    });
    assert.equal(fitted.split('\n')[0].split('\t')[3],log.at(-1)[7]);
    const beds=[await download('Export chromosome BED')];
    await label('Display chromosome').selectOption('1');await idle();
    assert.match(await status.innerText(),/chrSecond/);
    beds.push(await download('Export chromosome BED'));
    await panel.locator('summary').first().click();
    const tables=[await download('Download example bins'),await download('Download second example bins')];
    native(fitted,tables,beds);
    console.log('PASS native model and both BEDs, training trace, keyboard, desktop and mobile');
    const file=(name,s)=>({name:name+'.txt',mimeType:'text/plain',buffer:Buffer.from(s)});
    const input=tables.map((s,i)=>file(names[i],s));
    await label('Assembly').selectOption('Synthetic');await label('Bin size (bp)').fill('200');
    assert(await training.isHidden());
    await label('Chromosome tables').setInputFiles(input);
    assert(await run.evaluate(e=>{
        e.focus();e.click();
        const ok=e===document.activeElement&&!!document.querySelector('.multisaid-loading')&&
            e.textContent==='Cancel training'&&!e.disabled;
        e.click();
        return ok;
    }));
    await idle();
    assert.match(await status.innerText(),/cancelled/i);
    await label('Chromosome tables').setInputFiles([input[0],file('duplicate',tables[0])]);
    await run.click();await idle();
    assert.match(await status.innerText(),/Duplicate chromosome/);
    assert(await training.isHidden());
    await label('Chromosome tables').setInputFiles(input.slice().reverse());
    await run.click();await idle();
    assert.equal(await download('Download fitted model'),fitted);
    await label('Maximum iterations').fill('2');
    assert(await training.isHidden());
    await label('Number of states').fill('2');
    await run.click();await idle();
    assert.equal(await training.locator('tbody tr').count(),2);
    await btn('Clear').click();await label('Binary table').check();
    await label('Model file').setInputFiles(file('model_3',fitted));
    await label('Binary file').setInputFiles(input[1]);
    await label('Assembly').selectOption('Synthetic');await label('Bin size (bp)').fill('200');
    await btn('Segment chromosome').click();await idle();
    assert.equal(await download('Export chromosome BED'),beds[1]);
    assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
    console.log('PASS offline input, cancel, invalid tables, refit, parameter reset and model reuse');
}
(async()=>{
    const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
    try {await test(browser);} finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
