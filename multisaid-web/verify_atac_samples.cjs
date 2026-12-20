'use strict';
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const fs=require('node:fs/promises');
const path=require('node:path');

const id='human:GSE312129:GSM9338165';
const firstPeak=['chr1','629,520','630,398','41','83'];
async function verifyAtacCatalog(page, origin, width) {
    const url=new URL('/assays/accessibility/',origin);
    await page.goto(url.href);
    const catalog=page.locator('[data-atac-browser] .assay-demo-catalog');
    await catalog.getByRole('heading',{name:'Browse ATAC-seq Datasets'}).waitFor();
    assert.match(await catalog.locator('.catalog-status').textContent(),/81 samples/);
    const scope=catalog.locator('select[name=collection]');
    for (const [filter,n] of [['V8',66],['Archive supplement',7],['Verified supplement',8],['',81]]) {
        await scope.selectOption(filter);
        assert.match(await catalog.locator('.catalog-status').textContent(),new RegExp(n+' samples'));
    }
    const newborn='mouse:GSE189210:GSM5696149';
    const entries=await page.evaluate(()=>window.MultiSAIDSearchRecords(window.MultiSAIDSearchRecords([])));
    assert.equal(entries.filter(r=>r.id===newborn).length,1);
    assert.ok((await catalog.innerText()).includes('81 ATAC-seq libraries across 19 studies'));
    const studyFilter=catalog.locator('select[name=study]');
    await studyFilter.selectOption('GSE189210');
    await catalog.getByRole('link',{name:'View details for '+newborn,exact:true}).waitFor();
    assert.match(await catalog.locator('.catalog-status').innerText(),/^1 samples?/);
    await studyFilter.selectOption('');
    const forward=catalog.getByRole('button',{name:'Next ›'});
    await forward.click();
    assert.equal(await catalog.locator('#page-number').inputValue(),'2');
    await catalog.locator('select[name=study]').selectOption('GSE312129');
    assert.match(await catalog.locator('.catalog-status').textContent(),/14 samples/);
    await catalog.locator('#next').click();
    const back=catalog.getByRole('link',{name:'View details for '+id,exact:true});
    await back.waitFor();
    const catalogUrl=page.url();
    await back.click();
    await page.getByRole('heading',{name:'Metadata & QC'}).waitFor();
    assert.equal(new URL(page.url()).searchParams.get('dataset'),id);
    assert.equal(await page.locator('.mi-index nav a').count(),12);
    assert.match(await page.locator('.mi-qc').innerText(),/HOLD/);
    assert.match(await page.locator('.mi-hero code').innerText(), /GSM9338166.*HC2/);
    for (const source of ['GSM9338165','GSM9338166']) {
        assert.ok(await page.locator(`.mi-qc a[href$="acc=${source}"]`).count());
    }
    const native=page.getByRole('table',{name:'Native peak records'});
    await native.waitFor();
    assert.deepEqual(await native.locator('tbody tr').first().locator('td').allTextContents(),firstPeak);
    await page.locator('#clustering canvas').waitFor();
    const focused=page.locator('#regions [data-focused-analysis]');
    const target=new URL(await focused.getAttribute('href'),origin);
    assert.equal(target.searchParams.get('dataset'),'GSM9338165');
    const selection=new URL(page.url());
    const interval=await page.getByLabel('Genomic interval · GRCh38',{exact:true}).inputValue();
    const [chrom,start,end]=interval.split(/[:-]/);
    assert.deepEqual(['chrom','start','end'].map(key=>target.searchParams.get(key)),[chrom,start,end]);
    selection.searchParams.set('locus',interval);
    selection.hash='genome';
    assert.equal(target.searchParams.get('return'),selection.pathname+selection.search);
    if (width===1440) {
        await focused.click();
        await page.locator('#review-results').waitFor({timeout:30000});
        assert.equal(await page.locator('#library').inputValue(),'GSM9338165');
        assert.equal(await page.locator('#chrom').inputValue(),chrom);
        assert.equal(await page.locator('#region-start').inputValue(),start);
        assert.equal(await page.locator('#region-end').inputValue(),end);
        assert.ok(await page.locator('#element-rows tr').count() > 0 ||
            (await page.locator('#results-status').innerText()).includes('No shared regulatory elements'));
        await page.locator('a.back-link').click();
        await page.locator('.mi-qc').waitFor();assert.equal(page.url(),selection.href);
    }
    const menu=page.locator('.mi-index .analysis-menu-toggle');
    const link=page.locator('.mi-index a[href="#clustering"]');
    if (width<1200) {
        await menu.waitFor();
        assert.equal(await menu.getAttribute('aria-expanded'),'false');
        await menu.click();
        assert.equal(await menu.getAttribute('aria-expanded'),'true');
    }
    await link.click();
    await page.waitForURL(url=>url.hash==='#clustering');
    if (width<1200) {
        assert.equal(await menu.getAttribute('aria-expanded'),'false');
        await link.waitFor({state:'hidden'});
    }
    const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
    assert.ok(overflow<=1,'ATAC detail overflow '+overflow+' at '+width);
    if (width===390 && process.env.ATAC_QA_DIR) await page.screenshot({path:path.join(process.env.ATAC_QA_DIR,'atac-mobile.png')});
    await page.locator('.mi-back').click();
    await catalog.locator('#page-number').waitFor();
    assert.equal(page.url(),catalogUrl);assert.equal(await catalog.locator('#page-number').inputValue(),'2');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Catalog layout overflow');
}
async function verifyAnalyses(page,origin,save,requireFullMatrix) {
    const root=new URL('/assays/accessibility/',origin);
    const url=new URL(root);
    url.searchParams.set('dataset',id);url.hash='clustering';
    await page.goto(url.href);
    await page.locator('#clustering canvas').waitFor();
    const clustering=page.locator('#clustering');
    assert.match(await clustering.innerText(),/3,944 of 3,944/);
    await clustering.getByLabel('Inspect a cell').fill('AAACAGCCAGCTTAGC-1');
    await clustering.getByRole('button',{name:'Find barcode'}).click();
    assert.match(await clustering.getByRole('status').innerText(),/17\.7963.*15\.2295.*Fibroblast/);
    await clustering.getByLabel('Cell type',{exact:true}).selectOption('Fibroblast');
    assert.match(await clustering.locator('.atac-legend').innerText(),/Fibroblast/);
    await clustering.getByLabel('Cell type',{exact:true}).selectOption('');
    if (save) await clustering.locator('.atac-card').screenshot({path:path.join(save,'atac-umap.png')});
    await page.getByText('Inspect all chromosomes',{exact:true}).click();
    const chrom=page.getByRole('table',{name:'Native peaks by chromosome'});
    const raw=await chrom.locator('tbody tr').evaluateAll(trs=>trs.map(r=>Number(r.cells[1].textContent.replaceAll(',',''))));
    assert.equal(raw.reduce((a,b)=>a+b,0),92404);
    await page.getByLabel('QC metric').selectOption({index:1});
    await page.getByRole('table',{name:'Per-cell QC summaries'}).waitFor();
    const preview=page.getByRole('table',{name:'Ranked peak count preview'});
    await preview.waitFor();assert.equal(await preview.locator('tbody tr').count(),24);
    const chosenCell=await preview.locator('thead th').nth(1).textContent();
    const chosenPeak=await preview.locator('tbody tr').first().locator('td').first().textContent();
    const expected=await preview.locator('tbody tr').first().locator('td').nth(1).textContent();
    if (requireFullMatrix) assert.ok(await page.locator('[data-atac-matrices]').count());
    if (await page.locator('[data-atac-matrices]').count()) {
        await page.getByText('Browse the full native matrix',{exact:true}).click();
        const full=page.getByRole('table',{name:'Full native peak matrix'});
        await full.waitFor({timeout:30000});
        const before=await full.locator('tbody tr:first-child td').first().innerText();
        await page.getByRole('button',{name:'Next peaks',exact:true}).click();
        await page.waitForFunction(value=>document.querySelector('[aria-label="Full native peak matrix"] tbody td')?.textContent &&
            document.querySelector('[aria-label="Full native peak matrix"] tbody td').textContent!==value,before);
        const sample=await full.locator('thead th').nth(1).innerText();
        await page.getByRole('button',{name:'Next cells',exact:true}).click();
        await page.waitForFunction(value=>document.querySelector('[aria-label="Full native peak matrix"] thead th:nth-child(2)')?.textContent &&
            document.querySelector('[aria-label="Full native peak matrix"] thead th:nth-child(2)').textContent!==value,sample);
        await page.getByLabel('Cell ID',{exact:true}).fill(chosenCell);
        await page.getByLabel('Peak ID',{exact:true}).fill(chosenPeak);
        await page.getByRole('button',{name:'Find matrix window'}).click();
        await page.waitForFunction(([c,p])=>document.querySelector('[aria-label="Full native peak matrix"] thead th:nth-child(2)')?.textContent===c &&
            document.querySelector('[aria-label="Full native peak matrix"] tbody td')?.textContent===p,[chosenCell,chosenPeak]);
        assert.equal(await full.locator('tbody tr:first-child td').nth(1).textContent(),expected);
    }
    const genes=page.getByRole('table',{name:'Native promoter count ranking'});
    await genes.waitFor();
    const first=await genes.locator('tbody tr').first().locator('td').allTextContents();
    assert.deepEqual(first.slice(0,5),['DNAJC16','ENSG00000116138','chr1:15524812-15527313','2','4,256']);
    await page.getByLabel('Find a gene · GRCh38').fill('KRT14');
    await page.getByRole('button',{name:'Search genes'}).click();
    await page.getByRole('button',{name:/KRT14.*View TSS/}).click();
    const linked=page.getByRole('link',{name:'Link to this interval'});
    await page.waitForFunction(()=>document.querySelector('a[href*="locus=chr17"]')!==null);
    const share=new URL(await linked.getAttribute('href'),origin);
    assert.match(share.searchParams.get('locus'),/^chr17:/);
    await page.goto(share.href);
    assert.equal(await page.getByLabel('Genomic interval · GRCh38').inputValue(),share.searchParams.get('locus'));
    const none=new URL(root);none.searchParams.set('dataset','mouse:GSE140203:GSM4156597_skin.late.anagen.counts.txt_processed');
    await page.goto(none.href);await page.locator('#clustering canvas').waitFor();
    assert.equal(await page.locator('#clustering canvas').count(),1);
    assert.equal(await page.locator('[data-focused-analysis]').count(),0);
    const mouse=new URL(root);mouse.searchParams.set('dataset','mouse:GSE287431:GSM9559624_LFD_filtered_peak_bc_matrix.h5_processed');mouse.hash='genes';
    await page.goto(mouse.href);
    await page.getByLabel('Find a gene · GRCm39').fill('Krt14');
    await page.getByRole('button',{name:'Search genes'}).click();
    await page.getByRole('button',{name:/Krt14.*View TSS/}).click();
    await page.waitForFunction(()=>document.querySelector('a[href*="locus=chr11"]')!==null);
    await page.goto(root.href);await page.locator('#inventory-umap').selectOption('Coordinates available');
    assert.match(await page.locator('.catalog-status').textContent(),/81 samples/);
    if (save) await page.screenshot({path:path.join(save,'atac-catalog.png')});
}
module.exports={verifyAtacCatalog};
if (require.main===module) (async()=>{
    const origin=new URL(process.argv[2] || 'http://127.0.0.1:8794');
    assert.ok(origin.hostname==='127.0.0.1' || origin.origin==='https://skin-multisaid.com');
    const save=process.env.ATAC_QA_DIR;if(save) await fs.mkdir(save,{recursive:true});
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || undefined});
    try {
        const page=await browser.newPage({locale:'en-US'});
        const errors=[];page.on('pageerror',e=>errors.push(e.message));
        for(const width of [1440,390,320]) {
            await page.setViewportSize({width,height:900});
            await verifyAtacCatalog(page,origin,width);
            console.log(width+' px · 81 real samples, scoped filters, native peaks, reviewed cCRE handoff and responsive navigation');
        }
        await page.setViewportSize({width:1440,height:1000});
        await verifyAnalyses(page,origin,save,process.argv.includes('--full-matrices'));
        assert.deepEqual(errors,[]);
        console.log('PASS · Verified cell coordinates and candidate labels, native QC, matrix window values, gene locus query, missing evidence and eligible filters.');
    } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
