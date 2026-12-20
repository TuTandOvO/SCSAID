'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

const route = '/assays/methylation/';
const human = 'GSM3633635';
const reviewed = 'GSM7295284';
const testedLibraryBins = ['chr1','1,000,000','1,010,000','297','2,032','1,134','0.642','10.66'];

async function openArchive(page){
    await page.locator('#genome .wg-locus').waitFor();
    await page.locator('[data-wgbs-browser]:not([aria-busy])').waitFor();
    assert.equal(await page.locator('#landscape,#enrichment,#wg-private-tss,#wg-private-terms').count(),0);
    assert.equal(await page.locator('#genome .epi-entry').count(),1);
    // The corrected browser stays primary. Open the archived controls explicitly.
    for (const selector of ['#study-overview','details:has(> #wg-library-qc)','#study-overview .wg-original','#genome .wg-original','#genes .wg-original','#matrix .wg-original']) {
        const folds=page.locator(selector);
        for (const fold of await folds.all()) if(!await fold.evaluate(e=>e.open))
            await fold.locator(':scope > summary').click();
    }
}

async function verifyWgbsCatalog(page, origin, width) {
    const listing = new URL(route,origin);
    await page.goto(listing.href);
    await page.getByRole('heading',{name:'Browse WGBS Datasets'}).waitFor();
    const scope=page.locator('[data-wgbs-browser]');
    assert.match(await scope.locator('.catalog-status').textContent(),/26 samples/);
    await page.locator('#inventory-find-dataset').click();
    await scope.getByLabel('Read-2 QC').selectOption('Unresolved R2 M-bias');
    assert.match(await scope.locator('.catalog-status').textContent(),/25 samples/);
    await scope.getByLabel('Read-2 QC').selectOption('Single-end · R2 not applicable');
    assert.match(await scope.locator('.catalog-status').textContent(),/1 samples?/);
    await scope.getByLabel('Read-2 QC').selectOption('');
    await scope.getByLabel('Mask comparison').selectOption('Available');
    assert.match(await scope.locator('.catalog-status').textContent(),/3 samples/);
    const browseURL=page.url();
    await scope.getByRole('link',{name:'View details for '+reviewed,exact:true}).click();
    await openArchive(page);
    await page.getByRole('heading',{name:'Metadata & QC'}).waitFor();
    assert.match(await page.locator('.mi-qc').innerText(),/HOLD/);
    const bins=page.getByRole('table',{name:'Methylation bins'});
    await bins.waitFor();
    const mask=page.getByRole('link',{name:'Compare trimming profiles'});
    const target=new URL(await mask.getAttribute('href'),listing);
    assert.equal(target.searchParams.get('dataset'),reviewed);
    assert.equal(target.searchParams.get('support'),'common');
    assert.equal(new URL(target.searchParams.get('return'),listing).searchParams.get('mask'),'Available');
    if(width===1440){
        await mask.click();
        await page.locator('#wgbs-result:not([hidden])').waitFor();
        assert.equal(await page.locator('#wgbs-sample').inputValue(),reviewed);
        await page.locator('.review-page a.back-link').click();await openArchive(page);
        await bins.waitFor();
    }
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.getByRole('link',{name:/Sample Browser/}).click();
    await page.getByRole('heading',{name:'Browse WGBS Datasets'}).waitFor();
    assert.equal(page.url(),browseURL);
}

async function verifyMeasurements(page, origin, dir) {
    const target=new URL(route,origin);
    target.searchParams.set('dataset',human);
    await page.goto(target.href,{waitUntil:'domcontentloaded'});await openArchive(page);
    const bins=page.getByRole('table',{name:'Methylation bins'});
    await page.getByLabel('Genomic interval · GRCh38').fill('chr1:1000000-1100000');
    await page.getByRole('button',{name:'View interval',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('[aria-label="Methylation bins"] tbody tr td:nth-child(2)')?.textContent==='1,000,000');
    await bins.waitFor();
    assert.deepEqual(await bins.locator('tbody tr').first().locator('td').allTextContents(),testedLibraryBins);
    await page.getByRole('img',{name:'CpG methylation percentage by sequencing cycle for '+human}).waitFor();
    await page.getByText('Inspect per-cycle counts',{exact:true}).click();
    const readTwo=page.getByRole('table',{name:'R2 per-cycle CpG counts'});
    await readTwo.waitFor();
    assert.deepEqual((await readTwo.locator('tbody tr').first().locator('td').allTextContents()).slice(0,3),['1','319,005','5,143,343']);
    await page.getByText('Inspect per-cycle counts',{exact:true}).click();
    const comparison=page.locator('.mi-qc details').filter({has:page.getByText('Comparison with published data',{exact:true})});
    await comparison.locator('summary').click();
    await comparison.getByRole('link',{name:/ENCODE CpG track/}).waitFor();
    if(dir) {
        await page.locator('.wg-cycle-review').screenshot({path:path.join(dir,'wgbs-cycle-qc.png')});
        await comparison.screenshot({path:path.join(dir,'wgbs-published-comparison.png')});
    }
    assert.equal(await page.getByRole('link',{name:'Compare trimming profiles'}).count(),0);
    await page.getByLabel('Inspect a bin').selectOption('1');
    assert.match(await page.locator('#genome').innerText(), /344 positions/);
    await page.getByRole('button',{name:'Save interval'}).click();
    await page.reload();await openArchive(page);await bins.waitFor();
    await page.locator('#saved').getByRole('button',{name:'chr1:1000000-1100000',exact:true}).waitFor();
    await page.locator('#saved').getByRole('button',{name:'Remove'}).click();
    const input=page.getByLabel('Genomic interval · GRCh38');
    await input.fill('chr999:0-10000');
    await page.getByRole('button',{name:'View interval',exact:true}).click();
    await page.locator('#genome').getByText('No indexed bins with qualifying CpGs in this interval.').waitFor();
    await page.getByLabel('Find a gene · GRCh38').fill('KRT14');
    await page.getByRole('button',{name:'Search genes',exact:true}).click();
    await page.getByRole('button',{name:/KRT14.*TSS/}).click();await bins.waitFor();
    const shared=new URL(await page.getByRole('link',{name:'Link to this interval'}).getAttribute('href'),target);
    assert.match(shared.searchParams.get('locus'),/^chr17:/);
    await page.goto(shared.href);await openArchive(page);await bins.waitFor();assert.equal(await input.inputValue(),shared.searchParams.get('locus'));
    if(dir)await page.locator('#genome').screenshot({path:path.join(dir,'wgbs-genome.png')});

    const sample=await page.evaluate(async()=>{
        const url='/assets/wgbs-evidence/GSM3633635.json';
        const data=await fetch(url).then(r=>r.json());
        return data.genes.find(g=>g.sites.length>0);
    });
    assert.ok(sample && sample.id);
    await page.getByLabel('Matrix gene').selectOption(sample.id);
    const mat=page.getByRole('table',{name:'Native CpG methylation matrix'});
    await mat.waitFor();
    const site=sample.sites[0], fraction=site.methylated/(site.methylated+site.unmethylated);
    const pos=sample.chrom+':'+site.pos0;
    const read=mat.getByRole('row').filter({has:page.getByRole('button',{name:pos,exact:true})});
    assert.equal(await read.locator('td').nth(1).innerText(),fraction.toLocaleString('en-US',{maximumFractionDigits:3}));
    assert.equal(await page.getByLabel('Matrix columns').locator('option').count(),1);
    assert.equal(await page.getByLabel('Profile genes').count(),0);
    assert.equal(await page.getByRole('img',{name:'TSS methylation profile'}).count(),0);
    assert.equal(await page.getByRole('table',{name:'TSS methylation heatmap'}).count(),0);
    await page.locator('[data-wgbs-browser]:not([aria-busy])').waitFor();
    const corrected = page.locator('#wg-private-diff');
    if (await corrected.count()) {
        assert.match(await corrected.innerText(), /No eligible independent group contrast was archived/i);
    } else {
        assert.match(await page.locator('#differential').innerText(), /no released replicate-aware/i);
    }
    if(dir) await page.locator('#study-overview').screenshot({path:path.join(dir,'wgbs-study-overview.png')});
    target.searchParams.set('dataset',reviewed);
    await page.goto(target.href,{waitUntil:'domcontentloaded'});await openArchive(page);
    await page.getByLabel('Matrix columns').selectOption('study');
    await page.waitForFunction(()=>document.querySelectorAll('table[aria-label="Native CpG methylation matrix"] thead th').length>2);
    assert.ok(await mat.locator('thead th').count()>2);
    await page.setViewportSize({width:390,height:844});
    const matrixNav=page.locator('.mi-index a[href="#matrix"]');
    const analysisMenu=page.getByRole('button',{name:'Analysis menu',exact:true});
    if (!await matrixNav.isVisible()) {
        await analysisMenu.click();
        assert.equal(await analysisMenu.getAttribute('aria-expanded'),'true');
    }
    await matrixNav.click();
    assert.equal(new URL(page.url()).hash,'#matrix');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    if(dir) await page.screenshot({path:path.join(dir,'wgbs-mobile.png')});
    target.searchParams.set('dataset','GSM1051162');
    await page.goto(target.href,{waitUntil:'domcontentloaded'});await openArchive(page);
    await page.getByText(/Single-end library\. The R2 screen does not apply/).waitFor();
    await page.getByText('Inspect per-cycle counts',{exact:true}).click();
    const readOne=page.getByRole('table',{name:'R1 per-cycle CpG counts'});
    await readOne.waitFor();
    assert.deepEqual((await readOne.locator('tbody tr').first().locator('td').allTextContents()).slice(0,3),['1','3,067,518','854,137']);
}

async function verifyEveryLibrary(page, origin) {
    const catalog=await (await page.request.get(new URL('/assets/wgbs-evidence/catalog.json',origin).href)).json();
    assert.equal(Object.keys(catalog.samples).length,26);
    const studies=new Set();
    let unresolved=0, external=0, sampled=0, unavailable=0;
    for(const [gsm,entry] of Object.entries(catalog.samples)) {
        const target=new URL(route,origin);
        target.searchParams.set('dataset',gsm);
        await page.goto(target.href,{waitUntil:'domcontentloaded'});await openArchive(page);
        await page.getByRole('img',{name:'CpG methylation percentage by sequencing cycle for '+gsm}).waitFor();
        await page.getByRole('table',{name:'Methylation bins'}).waitFor();
        assert.equal(await page.getByRole('img',{name:'TSS methylation profile'}).count(),0);
        assert.match(await page.locator('.mi-hero').innerText(), /HOLD/);
        assert.equal(await page.getByRole('table',{name:'Selected promoter methylation'}).locator('tbody tr').count(),8);
        assert.equal(await page.getByRole('table',{name:'TSS methylation heatmap'}).count(),0);
        const details=page.locator('.mi-qc details').filter({has:page.getByText('Comparison with published data',{exact:true})});
        await details.locator('summary').click();
        await details.getByRole('link').first().waitFor();
        assert.doesNotMatch(await details.innerText(),/could not be loaded|unavailable|No published-data comparison/i);
        const evidence=await details.innerText();
        if (entry.study==='GSE231658') {
            assert.match(evidence,/Original group means/);
            assert.match(evidence,/both strands at CpGs with at least five reads after masking/);
            assert.equal(evidence.includes('same four aged controls'),gsm.startsWith('GSM729'));
        } else if (gsm==='GSM1051162') {
            assert.match(evidence,/15 sequencing runs.*one mouse/);
        } else {
            assert.match(evidence,/GSM3633681 and GSM3633992 share a donor/);
            assert.match(evidence,/Original counts.*summed depth/);
            assert.match(evidence,/Matched sites after masking/);
            const expectedSites = {
                GSM3633635: /108 CpGs.*87\.23%.*88\.55%.*1\.32 percentage points/,
                GSM3633681: /10\.30 points.*90 CpGs.*65\.73%.*63\.23%.*2\.50 percentage points.*2\.96 points at chr1:1,060,000–1,070,000/s,
                GSM3633992: /235 CpGs.*76\.10%.*77\.19%.*1\.09 percentage points.*1\.75 points at chrX:1,040,000–1,050,000/
            };
            assert.match(evidence,expectedSites[gsm]);
        }
        const review=page.locator('.wg-cycle-review');
        const original=review.getByRole('button',{name:'Original',exact:true});
        const masked=review.getByRole('button',{name:'After masking',exact:true});
        if((await review.innerText()).includes('Unresolved R2 M-bias'))unresolved++;
        await masked.press('Enter');
        assert.equal(await masked.getAttribute('aria-pressed'),'true');
        assert.ok(await masked.evaluate(el=>el===document.activeElement));
        assert.match(await review.innerText(),/Scientific use remains on hold/);
        const data=await page.evaluate(id=>window.wgbsCorrectedQC.samples[id],gsm);
        assert.equal(data.study,entry.study);
        const control=await review.locator('.wg-control-evidence').innerText();
        if(data.conversion.scope==='external_library'){
            assert.ok(control.includes(data.conversion.library));
            external++;
        } else if(data.conversion.prefixPct) {
            assert.ok(control.includes(data.conversion.prefixPct.toFixed(3)+'%'));
            assert.doesNotMatch(control,/lambda control only/);
            const check = await page.evaluate(id=>window.wgbsControlReview.samples[id],gsm);
            assert.equal(control.includes('The sampled check is partial'),check.discarded>0);
            assert.equal(control.includes('Full-input check · partial'),Boolean(check.full));
            if(gsm==='GSM1051162') assert.match(control,/40 unique mouse matches, 53,362 reads remained.*123 reads with ambiguous mouse matches/);
            if(check.full) {
                const panel=review.locator('.wg-control-evidence');
                await panel.locator('summary').press('Enter');
                const text=await panel.innerText();
                for(const [n,total] of [check.full.before,check.full.after]) {
                    assert.ok(text.includes((100*n/total).toFixed(3)+'% ('+n.toLocaleString('en-US')+
                        ' of '+total.toLocaleString('en-US')+' calls)'));
                }
                if(gsm==='GSM1051162') assert.match(text,/3.91%.*85.54%/);
            }
            sampled++;
        } else {
            assert.match(control,/only mouse-aligned reads/);
            assert.doesNotMatch(control,/0% conversion/);
            unavailable++;
        }
        await review.getByText('Inspect per-cycle counts',{exact:true}).click();
        for(const [mate,end] of Object.entries(data.ends)){
            await review.locator('select').selectOption(mate);
            const rows=review.locator('tbody tr');
            if(end.start>1) assert.match(await rows.first().innerText(),/Masked/);
            const values=await rows.nth(end.start-1).locator('td').allTextContents();
            assert.deepEqual(values.slice(1,3),data.countsByCycle[mate][end.start-1].map(n=>n.toLocaleString('en-US')));
        }
        await original.press('Space');
        assert.equal(await original.getAttribute('aria-pressed'),'true');
        studies.add(entry.study);
        console.log('Verified',gsm,entry.study);
    }
    assert.equal(studies.size,5);
    assert.equal(unresolved,25);
    assert.deepEqual([external,sampled,unavailable],[3,11,12]);
    console.log('PASS · All 26 library pages, five source studies, 25 read-2 flags, 26 scientific holds; raw cycle plots, region tables, archived bins, and study references render. Global TSS views absent.');
}

module.exports = {verifyWgbsCatalog};
if (require.main === module) (async()=>{
    const origin=new URL(process.argv[2]);
    assert.ok(origin.hostname==='127.0.0.1'||origin.origin==='https://skin-multisaid.com');
    const {chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright-core');
    const dir=process.env.WGBS_QA_DIR;if(dir)await fs.mkdir(dir,{recursive:true});
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined});
    try {
        const page=await browser.newPage({locale:'en-US'});
        page.setDefaultTimeout(150000);
        const errors=[];page.on('pageerror',e=>errors.push(e.message));
        for(const width of [1440,390,320]){
            await page.setViewportSize({width,height:920});
            await verifyWgbsCatalog(page,origin,width);
            console.log(width+' px · WGBS sample selection, mask availability and return state.');
        }
        await page.setViewportSize({width:1440,height:960});
        await verifyMeasurements(page,origin,dir);
        await verifyEveryLibrary(page,origin);assert.deepEqual(errors,[]);
        console.log('PASS · Native β and depth, source CpG matrix, within-study columns, promoter lookup, eligible mask handoff, saved and shared intervals.');
    } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
