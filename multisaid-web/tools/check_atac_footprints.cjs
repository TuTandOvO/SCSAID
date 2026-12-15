// Run with playwright-core and CHROME_PATH. Pass a staging root to test a local build.
'use strict';
const {chromium}=require('playwright-core');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const stage=process.argv[2], base='https://skin-multisaid.com';
const address=base+'/assays/accessibility/?dataset=human%3AGSE312129%3AGSM9338143#footprints';
async function check(browser) {
    const page=await browser.newPage({viewport:{width:1440,height:900},acceptDownloads:true,locale:'en-US'});
    page.setDefaultTimeout(150000);
    const errors=[], out=[];
    page.on('pageerror',e=>errors.push(e.message));
    if (stage) await page.route(base+'/**',route=>{
        const u=new URL(route.request().url());
        const file=path.join(stage,u.pathname,u.pathname.endsWith('/')?'index.html':'');
        if(fs.existsSync(file)&&fs.statSync(file).isFile()) return route.fulfill({path:file});
        return route.continue();
    });
    await page.goto(address,{waitUntil:'domcontentloaded'});
    const panel=page.locator('#footprints');
    const btn=name=>panel.getByRole('button',{name,exact:true});
    const demo=btn('Try synthetic example'),run=btn('Score region');
    const loading=page.locator('.multisaid-loading');
    const slider=panel.locator('input[type=range]');
    const files=panel.locator('input[type=file]');
    const message=panel.locator('[role=status]').first();
    const wait=async()=>loading.waitFor({state:'hidden'});
    await demo.waitFor();
    await wait();
    await page.locator('a[href="#footprints"]').first().click();
    assert.equal(await page.locator('#downstream-paired').count(),1);
    page.on('request',r=>{if(r.url().startsWith('http')) out.push([r.method(),r.url()]);});
    await page.context().setOffline(true);
    const get=async name=>{
        const event=page.waitForEvent('download');
        await btn(name).click();
        const download=await event;
        return download.path();
    };
    const result=async()=>fs.readFileSync(await get('Export scores TSV'),'utf8').trim().split('\n')
        .slice(1).map(r=>r.split('\t'));
    const put=s=>files.setInputFiles({name:'local-corrected.tsv',mimeType:'text/tab-separated-values',buffer:Buffer.from(s)});
    const clear=async()=>{await btn('Clear').click();await wait();assert(!await slider.isVisible());};
    await panel.locator('summary').click();
    const text=fs.readFileSync(await get('Download example TSV'),'utf8');
    await panel.locator('summary').click();
    const values=text.trim().split('\n').slice(1).map(line=>line.split('\t')[3]);
    assert.equal(values.length,600);
    const native=require('node:child_process').execFileSync(process.env.FOOTPRINT_PYTHON||'python3',['-B','-c',[
        'import sys,tobias,numpy as np',
        'from tobias.utils.signals import tobias_footprint_array',
        'assert tobias.__version__=="0.17.5"',
        'x=np.loadtxt(sys.stdin,dtype=np.float32).astype("float64")',
        'np.savetxt(sys.stdout,tobias_footprint_array(x,10,30,20,50)[30:-30])'
    ].join('\n')],{input:values.join('\n'),encoding:'utf8'}).trim().split('\n').map(Number);
    const verify=async source=>{
        const table=await result();
        assert.equal(table.length,540);
        table.forEach(([origin,build,label,pos,value,score],i)=>{
            assert.deepEqual([origin,build,label,pos],[source,'Synthetic','chrExample',String(1030+i)]);
            assert.equal(Number(value),Math.fround(values[30+i]));
            assert.equal(Number(score),native[i]);
        });
    };
    for(const width of [1440,390,320]){
        await page.setViewportSize({width,height:900});
        await demo.click();await slider.waitFor();await wait();
        assert(await demo.evaluate(el=>el===document.activeElement));
        const layout=await panel.evaluate(el=>[document.documentElement.scrollWidth,getComputedStyle(el.querySelector('button')).fontWeight,
            getComputedStyle(el.querySelector('h2')).fontWeight,getComputedStyle(el.querySelector('h2')).fontFamily]);
        assert.equal(layout[0],width);assert.deepEqual(layout.slice(1,3),['200','300']);assert.match(layout[3],/Inter Variable/);
        await panel.evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));
        if(process.env.QA_DIR) await page.screenshot({path:path.join(process.env.QA_DIR,(stage?'stage':'live')+width+'.png')});
        assert.equal(Number(await slider.inputValue()),native.indexOf(Math.max(...native)));
        await slider.press('End');assert.match(await slider.getAttribute('aria-valuetext'),/^1569,/);
        await slider.press('Home');assert.match(await slider.getAttribute('aria-valuetext'),/^1030,/);
        await slider.press('ArrowRight');assert.match(await slider.getAttribute('aria-valuetext'),/^1031,/);
        await btn('Highest score').click();
        assert.equal(Number(await slider.inputValue()),native.indexOf(Math.max(...native)));
        await verify('Example');await clear();
        console.log('PASS',width,'pixels, keyboard, focus, example export and scores');
    }
    await put(text);await run.click();await slider.waitFor();await wait();await verify('Local file');
    for(const bad of [text.replace('1000','1001'),text.replace('position0','position1'),'wrong\n','x'.repeat(4194305)]){
        await put(bad);await run.click();await wait();assert(!await slider.isVisible());
        assert.match(await message.innerText(),/Check|4 MiB/);
    }
    const big=['assembly\tchrom\tposition0\tcorrected',...Array.from({length:20060},(_,i)=>'GRCh38\tchr3\t'+i+'\t1')].join('\n');
    await put(big);
    const action=await panel.evaluate(el=>{
        const [run,,clear]=el.querySelectorAll('button');
        run.focus();run.click();
        const spinner=document.querySelector('.multisaid-loading');
        const active=!!spinner && !spinner.hidden && !clear.disabled && document.activeElement===run;
        clear.click();return active;
    });
    assert(action);await wait();await page.waitForTimeout(300);
    assert(!await slider.isVisible());assert.match(await message.innerText(),/cleared/);
    assert.deepEqual(errors,[]);assert.deepEqual(out.filter(([method,url])=>method!=='GET'||url.includes('local-corrected')),[]);
    console.log('PASS local input, offline use, bad files, oversize, cancellation and loading cleanup');
}
(async()=>{
    const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
    try {await check(browser);} finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
