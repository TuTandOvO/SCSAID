// Run with playwright-core and CHROME_PATH. Pass a staging root to test a local build.
'use strict';
const {chromium}=require('playwright-core');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const stage=process.argv[2], base='https://skin-multisaid.com';
const address='https://skin-multisaid.com/assays/chromatin/?dataset=EXP__mouse__CUTRUN__H3K4me2__GSE302477__GSE302477_H3K4me2_NKC32_WT1__ab01e4d33e#chromhmm';
async function check(browser) {
    const page=await browser.newPage({viewport:{width:1440,height:900},acceptDownloads:true,locale:'en-US'});
    page.setDefaultTimeout(360000);
    const local=process.env.LOCAL_ANALYSIS==='1';
    const dataRequests=[];
    if(local) page.on('request',r=>{
        if (['xhr','fetch'].includes(r.resourceType()) || /\/(api|data)\/|\.json\b/.test(r.url())) dataRequests.push(r.url());
    });
    const errors=[], out=[];
    page.on('pageerror',e=>errors.push(e.message));
    const pending=new Set();
    page.on('request',r=>pending.add(r));
    for(const event of ['requestfailed','requestfinished']) page.on(event,r=>pending.delete(r));
    const timer=setInterval(()=>console.log('Waiting for',Array.from(pending,r=>new URL(r.url()).pathname).slice(0,8)),20000);
    timer.unref();
    page.once('close',()=>clearInterval(timer));
    if (stage) await page.route(base+'/**',route=>{
        const u=new URL(route.request().url());
        const file=path.join(stage,u.pathname,u.pathname.endsWith('/')?'index.html':'');
        if(fs.existsSync(file)&&fs.statSync(file).isFile()) return route.fulfill({path:file});
        // Exercise local segmentation while secondary experiment services are offline.
        if(process.env.INTERRUPT_TRACKS==='1' && !['/api/review/chromatin/catalog','/api/inventory/chromatin/detail'].includes(u.pathname)) {
            console.log('Simulated interruption',u.pathname);
            return route.abort('internetdisconnected');
        }
        return route.continue();
    });
    page.on('requestfailed',r=>console.log('Failed',new URL(r.url()).pathname,r.failure().errorText));
    page.on('response',r=>{if (r.status()>=400) console.log(r.status(),new URL(r.url()).pathname);});
    const target=local ? base+'/assays/chromatin/?target=H3K4me2&analysis=local' : address.replace('#chromhmm','#overview');
    await page.goto(target,{waitUntil:'domcontentloaded'});
    const panel=page.locator('#chromhmm');
    const btn=name=>panel.getByRole('button',{name,exact:true});
    const demo=btn('Try synthetic example'), run=btn('Segment chromosome');
    const loading=page.locator('.multisaid-loading'),wait=()=>loading.waitFor({state:'hidden'});
    const rows=panel.locator('tbody tr'),inputs=panel.locator('input[type=file]');
    const widthBox=panel.getByLabel('Bin size (bp)'),select=panel.locator('select');
    const start=panel.getByLabel('Start (0-based)'),end=panel.getByLabel('End (exclusive)');
    const message=panel.locator('[role=status]').first();
    const click=async label=>{await btn(label).click();await wait();};
    const download=async name=>{
        const event=page.waitForEvent('download');
        await btn(name).click();
        const file=await event;
        return fs.readFileSync(await file.path(),'utf8');
    };
    if (local) {
        await demo.waitFor();
        await page.waitForLoadState('load');await wait();
        assert.equal(await page.locator('.chip-local-links a').first().getAttribute('href'),'/assays/chromatin/?target=H3K4me2');
        assert(!/displayed experiment/.test(await panel.innerText()));
        assert.deepEqual(dataRequests,[]);
        for(const width of [1440,390,320]) {
            await page.setViewportSize({width,height:900});
            if(process.env.QA_DIR) await page.screenshot({path:path.join(process.env.QA_DIR,(stage?'stage':'live')+'Home'+width+'.png')});
        }
        console.log('Loaded ChromHMM without sample requests');
    } else {
        await Promise.race([demo.waitFor(),page.locator('[data-chip-browser]').getByRole('button',{name:'Retry',exact:true}).first().waitFor()]);
        if (!await demo.isVisible()) {
            console.log('Retrying sample load',errors);
            await page.locator('[data-chip-browser]').getByRole('button',{name:'Retry',exact:true}).first().click();
        }
        console.log('Opening sample',await panel.count());
        await demo.waitFor();await wait();
        console.log('Loaded Histone panel');
        const qc=page.getByRole('region',{name:'Source library metadata and QC'});
        assert.deepEqual((await qc.locator('th').allTextContents()).slice(6,10),
            ['Post-trim reads','Mapped after trimming','Filtered reads','Reads retained']);
        const cells=await qc.locator('tbody tr').first().locator('td').allTextContents();
        assert.equal(cells[0],'GSM9104763');
        assert.deepEqual(cells.slice(6,10),['77,203,954','95.03%','59,404,616','76.95%']);
        for (const width of [1440,390,320]) {
            await page.setViewportSize({width,height:900});
            await page.waitForLoadState('load');
            assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
            await wait();
            await page.waitForFunction(()=>getComputedStyle(document.body).opacity==='1');
            await page.evaluate(()=>document.fonts.ready);
            await qc.focus();
            assert(await qc.evaluate(el=>[...el.querySelectorAll('td')].slice(6,11).every(td=>getComputedStyle(td).whiteSpace==='nowrap')));
            await qc.evaluate(el=>{
                el.scrollIntoView({block:'center',behavior:'instant'});
                el.scrollLeft=el.querySelector('th:nth-child(10)').offsetLeft-el.querySelector('th').offsetLeft-24;
            });
            await page.waitForTimeout(500);
            await qc.locator('th').nth(9).scrollIntoViewIfNeeded();
            assert(await qc.evaluate(el=>el===document.activeElement && el.getBoundingClientRect().top<innerHeight));
            assert(await qc.evaluate(el=>el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})));
            if(process.env.QA_DIR) await page.screenshot({animations:'disabled',path:path.join(process.env.QA_DIR,(stage?'stage':'live')+'QC'+width+'.png')});
        }
        await page.setViewportSize({width:1440,height:900});
        console.log('Verified paired library counts, retention, focus and overflow');
        await page.locator('a[href="#chromhmm"]').first().click();
    }
    assert.equal(await page.locator('a[href="/assays/chromatin/overlap/"]').count(),1);
    page.on('request',r=>{if(r.url().startsWith('http'))out.push(r.url());});
    await page.context().setOffline(true);
    await panel.locator('summary').click();
    const model=await download('Download example model'),bins=await download('Download example bins');
    await panel.locator('summary').click();
    const {bed,posterior}=reference(model,bins);
    const verify=async source=>{
        assert.equal(await download('Export chromosome BED'),bed);
        const lines=(await download('Export filtered TSV')).trimEnd().split('\n').slice(1);
        assert.equal(lines.length,bed.trimEnd().split('\n').length);
        lines.forEach((line,i)=>{
            const [kind,assembly,sample,chrom,a,b,state,n,p,w]=line.split('\t');
            assert.deepEqual([kind,assembly,sample,chrom,w],[source,'Synthetic','Demo','chrExample','200']);
            assert.equal([chrom,a,b,state].join('\t'),bed.split('\n')[i]);
            assert.equal((b-a)/200,+n);
            const scores=posterior.slice(+a/200,+b/200).map(row=>row[Number(state.slice(1))-1]);
            assert(Math.abs(scores.reduce((sum,v)=>sum+v,0)/+n-Number(p))<0.000051);
        });
    };
    for(const width of [1440,390,320]){
        await page.setViewportSize({width,height:900});
        await demo.click();await rows.first().waitFor();await wait();
        const layout=await panel.evaluate(el=>[document.documentElement.scrollWidth,
            getComputedStyle(el.querySelector('button')).fontWeight,getComputedStyle(el.querySelector('h2')).fontWeight,
            getComputedStyle(el.querySelector('h2')).fontFamily]);
        console.log(width,layout);
        assert.equal(layout[0],width);assert.deepEqual(layout.slice(1,3),['200','300']);assert.match(layout[3],/Inter Variable/);
        assert.equal(await panel.locator('.chip-state-key span').count(),3);
        await panel.evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));
        if(process.env.QA_DIR) await page.screenshot({path:path.join(process.env.QA_DIR,(stage?'stage':'live')+width+'.png')});
        await verify('synthetic');
        await click('Next');assert(await btn('Next').isDisabled());await click('Previous');
        await select.last().selectOption('2');
        const filtered=(await download('Export filtered TSV')).trim().split('\n').slice(1);
        assert(filtered.length>1 && filtered.every(x=>x.split('\t')[6]==='E2'));
        await start.fill('2000');await end.fill('4000');
        assert.equal(await rows.count(),1);
        await end.fill('2000');
        assert.equal(await rows.count(),0);assert(await btn('Export filtered TSV').isDisabled());
        await click('Whole chromosome');
        await panel.getByRole('button',{name:/Zoom to E1/}).first().click();
        assert.equal(await rows.count(),1);assert.equal(await end.inputValue(),'2000');
        assert.equal(await download('Export chromosome BED'),bed);
        await click('Clear');
    }
    const put=(i,s)=>inputs.nth(i).setInputFiles({name:'private_'+i+'.txt',mimeType:'text/plain',buffer:Buffer.from(s)});
    await put(0,model);await put(1,bins);
    await click('Segment chromosome');assert.match(await message.innerText(),/assembly/);
    await select.first().selectOption('Synthetic');await widthBox.fill('200');
    await run.click();await rows.first().waitFor();await wait();
    await verify('local');
    for (const [i,bad,re] of [[1,bins.replace('MarkA\tMarkB','MarkB\tMarkA'),/order/],
        [1,bins.replace('2\t2','9\t2'),/tab-separated/],[1,'Sample\tchr1\nMarkA\tMarkB\n',/No genomic bins/],
        [0,model.replace('probinit\t1\t0.8','probinit\t1\t0.5'),/normalized/],
        [0,model+'probinit\t1\t0.8\n',/Repeated/]]) {
        await put(i,bad);await click('Segment chromosome');assert.equal(await rows.count(),0);
        assert.match(await message.innerText(),re);
        await put(i,i===1?bins:model);
    }
    const delayReads=()=>page.evaluate(()=>{
        const read=Blob.prototype.arrayBuffer;
        Blob.prototype.arrayBuffer=async function(){await new Promise(r=>setTimeout(r,750));return read.call(this);};
    });
    if (local) {
        await page.waitForTimeout(1200);
        const userField=name=>panel.getByLabel(name,{exact:true});
        const file=(name,buffer)=>({name,mimeType:'application/octet-stream',buffer:Buffer.from(buffer)});
        const putFile=(label,filename,content)=>userField(label).setInputFiles(file(filename,content));
        const gzip=require('node:zlib').gzipSync;
        await panel.locator('summary').click();
        const a=await download('Download MarkA BED'),b=await download('Download MarkB BED');
        await panel.locator('summary').click();
        await userField('Binary table').focus();
        await page.keyboard.press('ArrowRight');
        assert(await userField('Peak files').isChecked());
        assert(!await userField('Binary file').isVisible());
        await putFile('Model file','bad.txt','bad model');
        await panel.getByText(/Use a ChromHMM model/).waitFor({timeout:4000});
        await putFile('Model file','example.txt',model);
        await userField('MarkA').waitFor({timeout:4000});
        await panel.getByLabel('Assembly').selectOption('Synthetic');
        await widthBox.fill('200');
        await userField('Sample').fill('Demo');
        await userField('Chromosome').fill('chrExample');
        const size=userField('Chromosome length (bp)');
        await size.fill('48003');
        await putFile('MarkA','private_A.bed',a);
        await click('Segment chromosome');
        assert.match(await message.innerText(),/each model mark/);
        await putFile('MarkB','private_B.bed','chr1\t0\t1');
        await click('Segment chromosome');
        assert.match(await message.innerText(),/no peaks/);
        const confirm=panel.getByLabel(/Treat marks/);
        await confirm.check();
        await click('Segment chromosome');
        assert.match(await panel.innerText(),/MarkB in 0 bins/);
        await putFile('MarkB','private_B.bed.gz',gzip(b));
        assert(!await confirm.isChecked());
        assert.equal(await rows.count(),0);
        const expected=['Demo\tchrExample','MarkA\tMarkB'];
        for (let i=0;i<48000;i+=200) {
            const bits=[a,b].map(s=>Number(s.trimEnd().split('\n').some(row=>{
                const [,start,end]=row.split('\t');
                return +start<i+200 && +end>i;
            })));
            expected.push(bits.join('\t'));
        }
        const binary=expected.join('\n')+'\n',expectedBed=reference(model,binary).bed;
        for (const width of [1440,390,320]) {
            await page.setViewportSize({width,height:900});
            await run.focus();
            await run.press('Enter');
            await rows.first().waitFor({timeout:6000});
            await wait();
            assert(await run.evaluate(e=>e===document.activeElement));
            assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
            assert.match(await panel.innerText(),/Last 3 bp omitted/);
            await panel.locator('fieldset').evaluate(e=>e.scrollIntoView({block:'start',behavior:'instant'}));
            await page.evaluate(()=>window.scrollBy({top:-80,behavior:'instant'}));
            if(process.env.QA_DIR) await page.screenshot({path:path.join(process.env.QA_DIR,(stage?'stage':'live')+'Peaks'+width+'.png')});
            assert.equal(await download('Export binary table'),binary);
            assert.equal(await download('Export chromosome BED'),expectedBed);
            await start.fill('4000');await end.fill('4200');
            assert.equal((await download('Export filtered TSV')).trimEnd().split('\n').length,2);
            await size.fill('48003');
            await size.dispatchEvent('input');
            assert.equal(await rows.count(),0);
            await page.waitForTimeout(1200);
        }
        await delayReads();
        await run.focus();await run.press('Enter');await loading.waitFor({timeout:4000});
        assert(await run.evaluate(e=>e===document.activeElement));
        await click('Clear');await page.waitForTimeout(950);
        assert.equal(await rows.count(),0);
        assert.equal(await userField('MarkA').count(),0);
        assert.equal(await size.inputValue(),'');
        await userField('Binary table').check();
        assert(await userField('Binary file').isVisible());
        assert.equal(await userField('Binary file').evaluate(e=>e.files.length),0);
        await put(0,model);await put(1,bins);
        await select.first().selectOption('Synthetic');await widthBox.fill('200');
        console.log('PASS keyboard input, dynamic mark labels, missing chromosome, gzip, binary, filtered TSV and native BED at 1440, 390, 320');
    } else await delayReads();
    await run.focus();await run.press('Enter');await loading.waitFor({timeout:4000});
    assert(await loading.evaluate(e=>{
        const r=e.getBoundingClientRect();
        return Math.abs(r.x+r.width/2-innerWidth/2)<2&&Math.abs(r.y+r.height/2-innerHeight/2)<2&&getComputedStyle(e).pointerEvents==='none';
    }));
    assert(await run.evaluate(e=>e===document.activeElement));
    await click('Clear');await page.waitForTimeout(950);
    assert.equal(await rows.count(),0);assert.equal(await inputs.first().evaluate(e=>e.files.length),0);
    assert.deepEqual(out.filter(u=>u.includes('private_')||u.includes('chrExample')),[]);
    assert.deepEqual(dataRequests,[]);
    assert.deepEqual(errors,[]);
    console.log('PASS native segments and posterior means, both exports, filters, zoom, errors, cancellation and offline use');
}
function reference(model,bins){
    const jar=process.env.CHROMHMM_JAR;
    assert.equal(require('crypto').createHash('sha256').update(fs.readFileSync(jar)).digest('hex'),
        '4f87091329df1148db1f3c53286efcae2502e95ca9e2310d9fb88762a1baab6d');
    const tmp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'check-hmm-'));
    try {
        const dir=path.join(tmp,'input'),out=path.join(tmp,'out'),param=path.join(tmp,'model_3.txt');
        fs.mkdirSync(dir);
        fs.writeFileSync(param,model);
        fs.writeFileSync(path.join(dir,'Demo_chrExample_binary.txt'),bins);
        require('child_process').execFileSync('java',['-Xmx600m','-jar',jar,'MakeSegmentation','-b','200','-printposterior',param,dir,out]);
        const bed=fs.readFileSync(path.join(out,'Demo_3_segments.bed'),'utf8');
        const posterior=fs.readFileSync(path.join(out,'POSTERIOR','Demo_3_chrExample_posterior.txt'),'utf8')
            .trim().split('\n').slice(2).map(row=>row.split('\t').map(Number));
        assert.equal(posterior.length,240);
        return {bed,posterior};
    } finally {fs.rmSync(tmp,{recursive:true,force:true});}
}
async function catalog(browser) {
    const page=await browser.newPage();
    page.setDefaultTimeout(12000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const pending=new Set();
    page.on('request',r=>pending.add(r));
    for(const event of ['requestfailed','requestfinished']) page.on(event,r=>pending.delete(r));
    const timer=setInterval(()=>console.log('Waiting for',Array.from(pending,r=>new URL(r.url()).pathname).slice(0,8)),20000);
    timer.unref();
    page.once('close',()=>clearInterval(timer));
    let attempts=0,release;
    const gate=new Promise(r=>{release=r;});
    await page.route(base+'/**',async r=>{
        const u=new URL(r.request().url());
        if(u.pathname==='/api/review/chromatin/catalog') {
            if(++attempts===1) {
                await gate;
                return r.fulfill({status:503,headers:{'Retry-After':'2'},body:''});
            }
            return r.fulfill({json:{summary:{experiments:1},experiments:[{
                id:'EXP__example',study:'GSE312129',replicates:['GSM9338143'],species:'human',
                target:'H3K4me2',assay:'CHIP',assembly:'GRCh38'
            }]}});
        }
        if(u.pathname.endsWith('.json')) return r.fulfill({json:{experiments:{}}});
        const f=path.join(stage,u.pathname,u.pathname.endsWith('/')?'index.html':'');
        if(fs.existsSync(f)&&fs.statSync(f).isFile()) return r.fulfill({path:f});
        return r.abort('internetdisconnected');
    });
    const route=base+'/assays/chromatin/',results=process.env.QA_DIR;
    const link=page.locator('a.chip-local-link'),spin=page.locator('.multisaid-loading');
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
    await page.locator('.page-hero__inner a.chip-local-link').waitFor();
    await spin.waitFor({state:'hidden'});
    assert(await focus());
    assert.equal(await link.count(),1);
    assert.equal(await page.locator('a[href="/assays/chromatin/overlap/"]').count(),1);
    assert.equal(await page.locator('tbody tr').count(),1);
    for (const width of [1440,390,320]) {
        await page.setViewportSize({width,height:850});
        if(results) await page.screenshot({path:path.join(results,'catalog'+width+'.png')});
        assert(!await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1));
    }
    await page.locator('#inventory-find-dataset').click();
    await page.locator('#inventory-search').fill('GSM9338');
    await link.press('Enter');
    await page.waitForURL('**/chromatin/?**analysis=local');
    await page.locator('#chromhmm').waitFor();
    assert.equal(new URL(page.url()).searchParams.get('q'),'GSM9338');
    assert.equal(new URL(page.url()).searchParams.get('species'),'human');
    await page.locator('#inventory-find-dataset').click();
    await page.locator('#inventory-search').waitFor();
    assert.equal(await page.locator('#inventory-search').inputValue(),'GSM9338');
    await page.goto(route+'#chromhmm');
    await page.locator('#chromhmm').waitFor();
    assert.equal(attempts,3);
    assert.deepEqual(errors,[]);
    console.log('PASS pending, HTTP 503, retry, filters, search return and direct hash');
    await page.close();
}

(async()=>{
    const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
    try {
        if (stage && process.env.LOCAL_ANALYSIS==='1') await catalog(browser);
        await check(browser);
    } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
