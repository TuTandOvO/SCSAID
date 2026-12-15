// Run with playwright-core and CHROME_PATH. Pass a staging root to test a local build.
'use strict';
const {chromium}=require('playwright-core');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const stage=process.argv[2], base='https://skin-multisaid.com';
const address=base+'/assays/accessibility/?dataset=human%3AGSE312129%3AGSM9338143#coaccessibility';
async function check(browser) {
    const page=await browser.newPage({viewport:{width:1440,height:900},acceptDownloads:true,locale:'en-US'});
    page.setDefaultTimeout(90000);
    const errors=[], out=[];
    page.on('pageerror',e=>errors.push(e.message));
    if (stage) await page.route(base+'/**',route=>{
        const u=new URL(route.request().url());
        const file=path.join(stage,u.pathname,u.pathname.endsWith('/')?'index.html':'');
        if(fs.existsSync(file)&&fs.statSync(file).isFile()) return route.fulfill({path:file});
        return route.continue();
    });
    await page.goto(address,{waitUntil:'domcontentloaded'});
    const panel=page.locator('#coaccessibility');
    const btn=name=>panel.getByRole('button',{name,exact:true});
    const demo=btn('Try synthetic example'),compare=btn('Compare files');
    const loading=page.locator('.multisaid-loading');
    const rows=panel.locator('tbody tr');
    const files=panel.locator('input[type=file]');
    const cutoff=panel.locator('input[type=number]'), query=panel.locator('input[type=search]');
    const select=panel.locator('select');
    const message=panel.locator('[role=status]').first();
    const wait=async()=>loading.waitFor({state:'hidden'});
    await demo.waitFor();
    await wait();
    await page.locator('a[href="#coaccessibility"]').first().click();
    assert.equal(await page.locator('#downstream-paired').count(),1);
    page.on('request',r=>{if(r.url().startsWith('http')) out.push([r.method(),r.url()]);});
    const tsv=async()=>{
        const event=page.waitForEvent('download');
        await btn('Export filtered TSV').click();
        const file=await event;
        const text=fs.readFileSync(await file.path(),'utf-8');
        return text.trim().split('\n').slice(1).map(r=>r.split('\t'));
    };
    for (const width of [1440,390,320]) {
        await page.setViewportSize({width,height:900});
        await demo.click();
        await rows.first().waitFor();
        await wait();
        assert.deepEqual(await rows.locator('td:last-child').allInnerTexts(),
            ['Same sign','Opposite signs','Below cutoff','Measured zero','Unscored','First run only','Second run only']);
        const layout=await panel.evaluate(el=>[document.documentElement.scrollWidth,
            getComputedStyle(el.querySelector('button')).fontWeight,getComputedStyle(el.querySelector('h2')).fontWeight,
            getComputedStyle(el.querySelector('h2')).fontFamily]);
        console.log(width,layout);
        assert.equal(layout[0],width);
        assert.deepEqual(layout.slice(1,3),['200','300']);
        assert.match(layout[3],/Inter Variable/);
        await panel.evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));
        if(process.env.QA_DIR) await page.screenshot({path:path.join(process.env.QA_DIR,(stage?'stage':'live')+width+'.png')});
        const all=await tsv();
        assert.equal(all.length,7);
        assert.deepEqual(all[0],['synthetic','GRCh38','BED0','0.1','chr1:100-200','chr1:300-400','0.6','0.4','Same sign']);
        assert.equal(all[3][7],'0');assert.equal(all[4][6],'NA');assert.equal(all[5][7],'Absent');assert.equal(all[6][6],'Absent');
        await select.nth(2).selectOption('Opposite signs');
        assert.deepEqual(await tsv(),[all[1]]);
        await cutoff.fill('0.5');
        assert.equal(await rows.count(),0);
        await select.nth(2).selectOption('');
        await query.fill('chr1:500-600');
        assert.equal(await rows.count(),1);
        assert.equal((await tsv())[0][8],'Below cutoff');
        await cutoff.fill('1.1');
        assert(await btn('Export filtered TSV').isDisabled());
        await btn('Clear').click();
        assert.equal(await rows.count(),0);
    }
    const put=(i,s)=>files.nth(i).setInputFiles({name:'QA-private-file.tsv',mimeType:'text/tab-separated-values',
        buffer:Buffer.from('Peak1\tPeak2\tcoaccess\n'+s)});
    await select.first().selectOption('GRCh38');
    await select.nth(1).selectOption('bed');
    const lines=Array.from({length:42},(_,i)=>'chr2:10-20\tchr2:'+(300+i*50)+'-'+(350+i*50)+'\t-0.1');
    await put(0,lines.join('\n')+'\n'+lines[0]);
    await put(1,'chr2:300-350\tchr2:10-20\t-1e-1');
    await compare.click();
    await rows.first().waitFor();
    await wait();
    assert.equal(await rows.count(),20);
    const local=await tsv();
    assert.equal(local.length,42);
    assert.equal(local[0][0],'local');
    assert.equal(local[0][8],'Same sign');
    await btn('Next').click();await btn('Next').click();
    assert.equal(await rows.count(),2);
    await btn('Previous').click();
    assert.equal(await rows.count(),20);
    for (const [line,error] of [['chr2:300-350\tchr2:10-20\t-1e-1\n'+lines[0].replace('-0.1','0.5'),'Conflicting'],
        ['chr2:300-350\tchr2:10-20\t1.1','score from'],['chr23:30-35\tchr23:50-60\t0','coordinates'],['chr2:9-3\tchr2:10-20\t0','coordinates'],
        ['chr2:10-20\tchr2:10-20\t0','distinct'],['chr1:30-35\tchr2:10-20\t0','chromosome']]) {
        await put(1,line);
        await compare.click();await wait();
        assert.match(await message.innerText(),new RegExp(error));
        assert.equal(await rows.count(),0);
    }
    await page.evaluate(()=>{
        const text=Blob.prototype.text;
        Blob.prototype.text=async function(){await new Promise(r=>setTimeout(r,550));return text.call(this);};
    });
    await demo.focus();await demo.press('Enter');
    await loading.waitFor();
    assert(await loading.evaluate(e=>{
        const r=e.getBoundingClientRect();
        return Math.abs(r.x+r.width/2-innerWidth/2)<2&&Math.abs(r.y+r.height/2-innerHeight/2)<2&&getComputedStyle(e).pointerEvents==='none';
    }));
    assert(await demo.evaluate(e=>e===document.activeElement));
    await btn('Clear').click();await wait();
    await page.waitForTimeout(1300);
    assert.equal(await rows.count(),0);
    assert.equal(await files.first().evaluate(e=>e.files.length),0);
    assert.deepEqual(out.filter(([method,url])=>method!=='GET'||url.includes('QA-private-file')||url.includes('chr2%3A10-20')),[]);
    assert.deepEqual(errors,[]);
    console.log('PASS local files, all result classes, precision, export, filtering, paging, errors and cancellation',out.length,'background requests');
}
(async()=>{
    const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
    try {await check(browser);} finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
