// Run with playwright-core, CHROME_PATH and an optional staging overlay directory.
'use strict';
const {chromium}=require('playwright-core');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const overlay=process.argv[2], out=process.env.QA_DIR;
const host='https://skin-multisaid.com';
const checks=[
    ['accessibility','atac','human:GSE312129:GSM9338143','motif-donors','footprint=motifs'],
    ['chromatin','chip','EXP__human__CHIP__H3K27ac__GSE68257__GSE68257_H3K27ac_NHEK_D__a5fa2ea0d7','chromhmm','fit=joint']
];
async function check(browser,[route,kind,dataset,anchor,option]){
    const page=await browser.newPage({viewport:{width:1440,height:900}});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',r=>{if(r.url().includes('/atac-bigwig.js'))errors.push('Obsolete reader requested')});
    page.setDefaultTimeout(75000);
    if(overlay) await page.route(host+'/**',r=>{
        const url=new URL(r.request().url());
        const file=path.join(overlay,url.pathname,url.pathname.endsWith('/')?'index.html':'');
        if(fs.existsSync(file)&&fs.statSync(file).isFile())return r.fulfill({path:file});
        return r.continue();
    });
    for(const detail of [false,true]){
        const query=detail?'dataset='+encodeURIComponent(dataset):'species=human&analysis=local&'+option;
        const url=host+'/assays/'+route+'/?'+query+'#'+anchor;
        const res=await page.goto(url,{waitUntil:'domcontentloaded'});
        assert.equal(res.status(),200);
        const root=page.locator('[data-'+kind+'-browser]');
        try{
            await root.locator(detail?'#enrichment':'.page-hero__description').waitFor({state:'attached'});
            await page.locator('.multisaid-loading__ring').waitFor({state:'hidden'});
            const current=new URL(page.url());
            assert(!current.searchParams.has('analysis')&&!current.searchParams.has(option.split('=')[0]));
            assert.equal(current.searchParams.get(detail?'dataset':'species'),detail?dataset:'human');
            assert.notEqual(current.hash,'#'+anchor);
            assert.equal(await page.locator('a[href*="analysis=local"],.atac-local-link,.chip-local-link,script[src*="atac-bigwig"]').count(),0);
            assert.equal(await root.locator('input[type=file],.chip-local-states,.atac-cicero,#'+anchor).count(),0);
            assert.doesNotMatch(await root.textContent(),/Local analysis|Local ChromHMM|ChromHMM Segmentation|Cicero Fitting|chromVAR Donors/i);
            assert(await root.locator('a[download="epigenomics-metadata.tsv"]').count());
            if(detail){
                const groups=root.locator('.'+kind+'-nav-group > h3');
                assert.deepEqual(await groups.allTextContents(),['Data exploration','Downstream analysis']);
                for(const part of ['genome','matrix','regions','differential','genes','enrichment']){
                    assert.equal(await root.locator('nav a[href="#'+part+'"]').count(),1);
                    assert.equal(await root.locator('#'+part).count(),1);
                }
                if(kind==='atac') {
                    await root.locator('#atac-expanded-pairs tbody tr').first().waitFor({state:'attached'});
                    assert.equal(await root.locator('#downstream-pathway').count(),0);
                    assert.equal(await root.locator('#downstream-motif').count(),1);
                    assert.equal(await root.locator('nav a[href="#gene-regions"]').count(),1);
                    const explorer=root.locator('#gene-regions');
                    await explorer.locator('input').fill('COL1A2');
                    await explorer.locator('input').press('Enter');
                    const peak=explorer.locator('button').filter({hasText:'chr7:94367982-94368876'});
                    await peak.press('Enter');
                    await explorer.locator('canvas').waitFor();
                    assert.equal(await peak.getAttribute('aria-pressed'),'true');
                    assert.match(await explorer.locator('.atac-region-activity').innerText(),/71 \/ 5,299 nuclei/);
                }
                else {
                    await root.locator('.state-reference summary').waitFor({state:'attached'});
                    assert.equal(await root.locator('#genome .epi-entry').count(),1);
                    assert.match(await root.locator('#enrichment h2').innerText(),/Motif Enrichment/);
                    assert.doesNotMatch(await root.locator('#enrichment').innerText(),/GO |KEGG/);
                }
            }else await root.locator('tbody tr').first().waitFor({state:'attached'});
            for(const width of [1440,390,320]){
                await page.setViewportSize({width,height:900});
                await page.evaluate(()=>document.fonts.ready);
                await page.waitForTimeout(300);
                const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
                if(out)await page.screenshot({path:path.join(out,[overlay?'stage':'live',kind,detail?'detail':'catalog',width].join('-')+'.png')});
                assert(overflow<=1,'Overflow '+overflow+' at '+width);
            }
            assert.deepEqual(errors,[]);
            console.log('PASS',route,detail?'detail':'catalog',page.url(),'1440/390/320');
        } catch(e){
            console.log(route,page.url(),errors,(await root.innerText()).slice(0,420));
            throw e;
        }
    }
    await page.close();
}
(async()=>{
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
    try{
        const tests=await Promise.allSettled(checks.map(row=>check(browser,row)));
        for(const t of tests)if(t.status==='rejected')throw t.reason;
    } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
