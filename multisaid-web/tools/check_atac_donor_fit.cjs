// Run with playwright-core and CHROME_PATH. Optionally pass a staging web root.
'use strict';
const {chromium}=require('playwright-core');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const stage=process.argv[2], base='https://skin-multisaid.com';
const address=base+'/assays/accessibility/?dataset=human%3AGSE312129%3AGSM9338143#downstream-paired';
const close=(x,y)=>assert.ok(Math.abs(x-y)<1e-12, 'Correlation differs from independent calculation');
function estimate(rows) {
    function normalized(key) {
        const vals=rows.map(r=>r[key]);
        const ranks=vals.map(v=>vals.reduce((n,w)=>n+(w<v?1:w===v ? 0.5 : 0),0));
        const centered=ranks.map((r,i)=>{
            const subset=ranks.filter((_,j)=>rows[j].condition===rows[i].condition);
            return r-subset.reduce((a,b)=>a+b)/subset.length;
        });
        return centered.map(x=>x/Math.hypot(...centered));
    }
    const x=normalized('atac_log_cpm'), y=normalized('rna_log_cpm');
    return x.reduce((n,v,i)=>n+v*y[i],0);
}
async function check(browser) {
    const page=await browser.newPage({viewport:{width:1440,height:900},acceptDownloads:true,locale:'en-US'});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(140000);
    let corrupt=false, delay=0;
    if(stage) await page.route(base+'/**',async route=>{
        const u=new URL(route.request().url());
        const file=path.join(stage,u.pathname,u.pathname.endsWith('/')?'index.html':'');
        if(fs.existsSync(file)&&fs.statSync(file).isFile()) return route.fulfill({path:file});
        if(u.pathname==='/api/downstream/paired-links'&&u.searchParams.has('region')){
            if(delay){const pause=delay;delay=0;await page.waitForTimeout(pause);}
            if(corrupt){
                const response=await route.fetch();
                const json=await response.json();
                json.donor_values[0].rna_library=0;
                return route.fulfill({response,json});
            }
        }
        return route.continue();
    });
    await page.goto(address,{waitUntil:'domcontentloaded'});
    const panel=page.locator('#downstream-paired');
    const plot=panel.getByRole('button',{name:'View donor plot',exact:true});
    const fit=panel.locator('.ds-donor-omissions'), select=fit.locator('select');
    const loading=page.locator('.multisaid-loading');
    await plot.first().waitFor();
    await loading.waitFor({state:'hidden'});
    const detail=()=>page.waitForResponse(r=>r.url().includes('/paired-links?')&&r.url().includes('region=')&&r.status()===200);
    if(stage)delay=1600;
    const response=detail();
    await plot.first().click();
    if(stage){
        await loading.waitFor();
        assert(await loading.evaluate(e=>{
            const r=e.getBoundingClientRect();
            return Math.abs(r.x+r.width/2-innerWidth/2)<2&&Math.abs(r.y+r.height/2-innerHeight/2)<2&&getComputedStyle(e).pointerEvents==='none';
        }));
        assert(await plot.first().evaluate(e=>e===document.activeElement));
        assert(await plot.nth(1).isEnabled());
    }
    const data=await (await response).json();
    await fit.waitFor();
    await loading.waitFor({state:'hidden'});
    const rows=data.donor_values;
    const pair=data.rows[0];
    close(estimate(rows),pair.rho);
    assert.equal(await fit.locator('tbody tr').count(),14);
    for(const d of rows){
        await select.selectOption(d.donor);
        assert((await fit.getByRole('status').innerText()).includes(estimate(rows.filter(r=>r!==d)).toFixed(4)));
        assert.equal(await fit.locator('circle[fill-opacity="0"]').count(),1);
        assert((await fit.locator('circle[fill-opacity="0"] title').textContent()).startsWith(d.donor+' ·'));
    }
    for(const width of [1440,390,320]){
        await page.setViewportSize({width,height:900});
        await select.selectOption('HC2');
        await fit.evaluate(e=>e.scrollIntoView({block:'start',behavior:'instant'}));
        await page.waitForTimeout(400);
        const visual=await fit.evaluate(e=>[document.documentElement.scrollWidth,e.scrollWidth-e.clientWidth,
            getComputedStyle(e.querySelector('button')).fontWeight,getComputedStyle(e.querySelector('h4')).fontWeight]);
        if(process.env.QA_DIR)await page.screenshot({path:path.join(process.env.QA_DIR,(stage?'stage':'live')+width+'.png')});
        assert(await fit.locator('figure').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
        console.log(width,visual);
        assert(visual[0]<=width+1&&visual[1]<=1&&visual[2]==='200'&&visual[3]==='300');
        const [file]=await Promise.all([page.waitForEvent('download'),fit.getByText('Download all 14 omissions (TSV)').click()]);
        const [head,...lines]=fs.readFileSync(await file.path(),'utf8').trim().split('\n');
        const keys=head.split('\t');
        assert.equal(lines.length,14);
        const seen=new Set();
        for(const line of lines){
            const values=line.split('\t'), item=Object.fromEntries(keys.map((k,i)=>[k,values[i]]));
            const d=rows.find(r=>r.donor===item.omitted_donor);
            seen.add(d.donor);
            assert.deepEqual([item.region,item.gene,item.condition,item.scientific_status,+item.remaining_nuclei,+item.remaining_donors],
                [pair.region,pair.gene,d.condition,'HOLD',39493-d.cells,13]);
            const rho=estimate(rows.filter(r=>r!==d));
            close(+item.full_rho,pair.rho);
            close(+item.omission_rho,rho);
            close(+item.change_in_rho,rho-pair.rho);
        }
        assert.equal(seen.size,14);
    }
    const [saved]=await Promise.all([page.waitForEvent('download'),fit.getByRole('button',{name:'SVG',exact:true}).click()]);
    const svg=fs.readFileSync(await saved.path(),'utf8');
    assert(svg.includes('Without HC2')&&svg.includes('fill-opacity="0"'));
    await select.selectOption('');
    assert.equal(await fit.locator('circle[fill-opacity="0"]').count(),0);
    if(stage){
        corrupt=true;
        await plot.nth(1).click();
        const retry=panel.locator('.ds-paired-detail').getByRole('button',{name:'Retry'});
        await retry.waitFor();
        await loading.waitFor({state:'hidden'});
        assert.equal(await fit.count(),0);
        corrupt=false;
        await retry.click();
        await fit.waitFor();
        await loading.waitFor({state:'hidden'});
        const second=await fit.locator('h4').innerText();
        delay=3000;
        await plot.first().click();
        await loading.waitFor();
        await plot.nth(1).click();
        await fit.waitFor();
        await loading.waitFor({state:'hidden'});
        await page.waitForTimeout(3100);
        assert.equal(await fit.locator('h4').innerText(),second);
    }
    assert.deepEqual(errors,[]);
    console.log('PASS',pair.gene,pair.region);
}
(async()=>{
    const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
    try {await check(browser);} finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
