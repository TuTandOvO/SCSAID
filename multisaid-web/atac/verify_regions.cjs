// node atac/verify_regions.cjs [public-root overlay ...] with playwright-core and CHROME_PATH.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright-core');
const origin = 'https://skin-multisaid.com';
const overlays = process.argv.slice(2);
const cases = [
    ['human:GSE312129:GSM9338143','COL1A2','237 / 5,299',1440],
    ['GSM5397136','Col1a2','538 / 1,601',390],
    ['GSM5696149','Col1a2','3,218 / 7,440',320],
    ['mouse:GSE189210:GSM5696149','Krt14','291 / 7,440',1440],
    ['GSM7108146','Col1a2','383 / 7,696',320],
    ['mouse:GSE227783:GSM7108146','Krt14','1,250 / 7,696',1440],
    ['human:GSE230842:GSM7244926','KRT14','3,255 / 16,863',1440],
    ['GSM7244926','COL1A2','49 / 16,863',320],
    ['GSM8539201','Col1a2','120 / 2,602',320],
    ['mouse:GSE278069:GSM8539201','Krt14','653 / 2,602',1440],
    ['GSM8539202','Col1a2','107 / 3,002',320],
    ['GSM8539203','Col1a2','158 / 1,534',320],
    ['mouse:GSE278069:GSM8539203','Vim','335 / 1,534',1440],
    ['GSM8539204','Vim','348 / 2,661',390],
    ['extra:GSM7108145','Krt14','3,367 / 6,454',320],
    ['extra:GSM7761852','Krt14','2,726 / 7,817',390],
    ['extra:GSM8515688','ACTB','213 / 1,151',1440],
    ['extra:GSM8515689','ACTB','580 / 9,708',1440],
    ['extra:GSM8515691','ACTB','329 / 3,885',390],
    ['extra:GSM8515692','ACTB','310 / 6,160',390],
    ['extra:GSM8515693','ACTB','243 / 5,880',1440],
    ['human:GSE308361:GSM9244046_SC3-38','ENSG00000241860','13 / 481',1440],
    ['human:GSE308361:GSM9244049_SC6-68','ENSG00000237491','165 / 1,615',320],
    ['human:GSE308361:GSM9244050_SC7-19','ENSG00000237491','62 / 848',320],
    ['human:GSE308361:GSM9244051_SC8-4R','ENSG00000237491','145 / 697',320]
];
async function errorAndCancellation(page,panel) {
    const peak=panel.getByRole('button',{name:/chr7:94367982-94368876/});
    const chart=panel.locator('.atac-region-activity'),ring=page.locator('.multisaid-loading__ring');
    let resume;
    const gate=new Promise(resolve=>{resume=resolve;});
    let mode='wait';
    await page.route(origin+'/api/downstream/marker_view?*',async route=>{
        if (mode==='wait') {
            await gate;
            await route.abort().catch(()=>{});
        } else if (mode==='bad') {
            await route.fulfill({json:{study:'wrong library',points:[]}});
        } else await route.continue();
    });
    try {
        await peak.press('Enter');
        await ring.waitFor({state:'visible'});
        assert(await ring.evaluate(element=>{
            const r=element.getBoundingClientRect();
            return Math.abs(r.x+r.width/2-innerWidth/2)<2 && Math.abs(r.y+r.height/2-innerHeight/2)<2;
        }));
        assert(await peak.evaluate(b=>b===document.activeElement));
        mode='bad';
        await panel.locator('.atac-region-list button').first().press('Enter');
        await chart.getByText(/could not be loaded or verified/).waitFor();
        await ring.waitFor({state:'hidden'});
        assert.equal(await chart.locator('canvas').count(),0);
        resume();
        mode='normal';
        await peak.press('Enter');
        await chart.locator('canvas').waitFor();
        assert.match(await chart.innerText(),/71 \/ 5,299/);
        assert(await peak.evaluate(b=>b===document.activeElement));
        const select=chart.locator('select');
        await select.selectOption('Fibroblast');
        assert.match(await chart.innerText(),/Fibroblast · .+ plotted nuclei/);
        const url=new URL(await chart.getByText('Link to this region').getAttribute('href'));
        assert.equal(url.searchParams.get('atacPeak'),'chr7:94367982-94368876');
        await panel.locator('input').fill('NO_MATCH_1');
        await panel.locator('input').press('Enter');
        await panel.getByText(/No gene matched/).waitFor();
        assert.equal(await chart.locator('canvas').count(),0);
    } finally {resume();}
}
async function check(browser,[dataset,gene,expected,width]) {
    const page=await browser.newPage({viewport:{width,height:900}});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(90000);
    if (overlays.length) await page.route(origin+'/**',route=>{
        const pathname=new URL(route.request().url()).pathname;
        for (const base of overlays) {
            const file=path.join(base,pathname,pathname.endsWith('/')?'index.html':'');
            if (fs.existsSync(file)&&fs.statSync(file).isFile()) return route.fulfill({path:file});
        }
        return route.continue();
    });
    const panel=page.locator('#gene-regions');
    try {
        await page.goto(origin+'/assays/accessibility/?dataset='+encodeURIComponent(dataset)+'#gene-regions',
            {waitUntil:'domcontentloaded'});
        const input=panel.locator('input');
        await input.fill(gene);
        await input.press('Enter');
        await panel.locator('canvas').waitFor();
        assert((await panel.locator('.atac-region-activity').innerText()).includes(expected+' nuclei'));
        assert.equal(await panel.locator('button[aria-pressed=true]').count(),1);
        assert.equal(await page.locator('#downstream-pathway').count(),0);
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        assert.deepEqual(errors,[]);
        if (dataset.endsWith('GSM7244926')) {
            const hero=await page.locator('.mi-hero').innerText();
            assert.match(hero,/Human .*Psoriasis/);
            assert.match(hero,/GRCh38/);
            assert.match(await page.locator('.mi-study').innerText(),/one ATAC library/);
            const qc=page.locator('.mi-qc');
            await qc.locator('summary').press('Enter');
            const source=await qc.innerText();
            assert.match(source,/GSM7244926_ATAC_PSORIASIS_peaks\.bed\.gz/);
            assert.match(source,/reconstructed fragments/);
            assert.match(source,/UMAP trustworthiness at 15 neighbors/);
        }
        if (dataset.endsWith('GSM7108146')) {
            const hero=await page.locator('.mi-hero').innerText();
            assert.match(hero,/12-month control/);
            assert.match(hero,/172,155/);
            assert.match(await page.locator('.mi-study').innerText(),/12-month control/);
            const qc=page.locator('.mi-qc');
            await qc.locator('summary').press('Enter');
            assert.match(await qc.innerText(),/GSM7108146_12month_Ctrl_matrix.mtx.gz/);
            assert.doesNotMatch(await qc.innerText(),/fragment file deposited by the authors/);
        }
        if (dataset.endsWith('GSM5696149')) {
            assert.match(await page.locator('.mi-hero').innerText(),/Postnatal day 0 .*Trunk skin/);
            const study=page.locator('.mi-study');
            assert.match(await study.innerText(),/four wild-type littermates/);
            assert.equal(await study.locator('a[href="https://pubmed.ncbi.nlm.nih.gov/34922949/"]').count(),1);
            for (const acc of ['GSE189210','GSM5696149']) {
                assert.equal(await page.locator('.study-supplement a[href$="acc='+acc+'"]').count(),1);
            }
            const details=page.locator('.mi-qc details');
            await details.locator('summary').press('Enter');
            assert.match(await details.innerText(),/all 8,618 input barcodes/);
            for (const file of ['fragments.tsv.gz','singlecell.csv.gz','peaks.bed.gz']) {
                assert.ok((await details.innerText()).includes('GSM5696149_'+file));
            }
        }
        if (dataset.startsWith('human:GSE312129')) await errorAndCancellation(page,panel);
        console.log('PASS',dataset,gene,width,expected);
    } catch (error) {
        console.error('FAIL',dataset,gene,errors,(await panel.allInnerTexts()).join(' ').slice(0,450));
        throw error;
    } finally {await page.close();}
}
(async()=>{
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
    try {
        for (let i=0;i<cases.length;i+=3) {
            const batch=await Promise.allSettled(cases.slice(i,i+3).map(row=>check(browser,row)));
            for (const result of batch) if (result.status==='rejected') throw result.reason;
        }
    } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
