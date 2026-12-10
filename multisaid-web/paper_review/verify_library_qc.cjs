'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {gunzipSync}=require('node:zlib');
const {chromium}=require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const assets=path.join(__dirname,'..','assets');
const folder='atac-native-qc-20261202';
const read=name=>JSON.parse(fs.readFileSync(path.join(assets,name)));
const origin='https://skin-multisaid.com';
const format=new Intl.NumberFormat('en-US',{maximumFractionDigits:5});
const overlay=process.env.QC_OVERLAY;
const full=process.argv.includes('--all');

async function verify() {
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
    try {
        const page=await browser.newPage({viewport:{width:1365,height:900},locale:'en-US'});
        page.setDefaultTimeout(22000);
        const errors=[];
        page.on('pageerror',e=>errors.push(e.message));
        if (overlay) await page.route(origin+'/**',route=>{
            const p=new URL(route.request().url()).pathname;
            const file=path.join(overlay,p.endsWith('/')?p+'index.html':p);
            return fs.existsSync(file) && fs.statSync(file).isFile()?route.fulfill({path:file}):route.continue();
        });
        async function open(assay,id,anchor) {
            const url=new URL('/assays/'+assay+'/',origin);
            url.searchParams.set('dataset',assay==='accessibility'?id.split(':').map(encodeURIComponent).join(':'):id);
            url.hash=anchor;
            await page.goto(url.href,{waitUntil:'domcontentloaded'});
        }
        const index=read(folder+'/index.json').samples;
        const native=Object.entries(index).filter(([,d])=>d.kind==='native');
        assert.equal(native.length,33);
        for (const [i,[id,data]] of native.entries()) {
            if (!full && i && !data.excluded.length && !id.includes('GSE254758_Multiome') && !id.includes('GSE204863')) continue;
            await open('accessibility',id,'clustering');
            const panel=page.locator('#clustering');
            await panel.locator('canvas').waitFor();
            await panel.getByText(data.shown.toLocaleString('en-US')+' displayed cells',{exact:true}).waitFor();
            const first=gunzipSync(fs.readFileSync(path.join(assets,folder,data.file))).toString().split('\n',2)[1].split('\t');
            await panel.getByLabel('Inspect a cell').fill(first[0]);
            await panel.getByRole('button',{name:'Find barcode'}).click();
            const found=panel.getByText(first[0]+' · UMAP 1',{exact:false});
            assert.match(await found.innerText(),new RegExp('native peak count '+Number(first[3]).toLocaleString('en-US')+'$'));
            if (data.excluded.length) {
                await panel.getByText('Projection and QC',{exact:true}).click();
                assert.equal(await panel.getByRole('table',{name:'Excluded nuclei'}).locator('tbody tr').count(),11);
            }
            if (id.includes('GSE204863')) {
                await page.getByRole('table',{name:'Ranked peak count preview',exact:true}).waitFor();
                await page.getByText('Browse the full native matrix',{exact:true}).click();
                await page.getByRole('table',{name:'Full native peak matrix',exact:true}).waitFor();
            }
            console.log('ATAC',id,data.shown,first[0]);
            await page.waitForTimeout(800);
        }
        for (const [id,data] of [Object.entries(index).find(([,x])=>x.kind==='author-labels'),
                                    Object.entries(index).find(([,x])=>!x.kind && x.file)]) {
            await open('accessibility',id,'clustering');
            await page.locator('#clustering canvas').waitFor();
            if (data.kind==='author-labels') await page.getByLabel('Cell type',{exact:true}).selectOption('Schwann Cell');
            console.log('Retained UMAP',id);
        }
        await page.goto(origin+'/assays/accessibility/');
        await page.locator('#inventory-umap').selectOption('Coordinates available');
        await page.waitForFunction(()=>document.querySelector('.catalog-status')?.textContent.includes('66 samples'));
        console.log('ATAC catalog 66/66');
        const chip=read('chip-library-qc-20261202.json').experiments;
        for (const [i,[id,data]] of Object.entries(chip).entries()) {
            if (!full && i && !(id.includes('GSE245773') && id.includes('H3K4me3'))) continue;
            await open('chromatin',id,'library-concordance');
            const qc=page.locator('#library-concordance');
            const table=qc.getByRole('table',{name:'Library concordance by region set'});
            await table.waitFor();
            const rows=await table.locator('tbody tr').evaluateAll(rs=>rs.map(r=>Array.from(r.cells,c=>c.textContent)));
            assert.deepEqual(rows,data.pairs.map(p=>[p.a,p.b,...[p.group.either_positive,p.rhoPositive,p.peak.either_positive,p.peakRhoPositive].map(x=>format.format(x))]));
            await qc.getByText('Region counts and additional correlations',{exact:true}).click();
            assert.equal(await qc.getByRole('table',{name:'Group regions and signal agreement'}).locator('tbody tr').count(),data.pairs.length);
            console.log('ChIP/CUT',id,data.pairs.length);
            await page.waitForTimeout(800);
        }
        const single=Object.keys(read('chip-evidence/GSE111009.json').experiments)[0];
        await open('chromatin',single,'library-concordance');
        await page.getByText('One source library. Within-experiment concordance requires at least two.',{exact:true}).waitFor();
        console.log('Single-library eligibility',single);
        assert.deepEqual(errors,[]);
    } finally {await browser.close();}
}
verify().catch(error=>{console.error(error);process.exitCode=1;});
