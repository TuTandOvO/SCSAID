'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const assets=path.join(__dirname,'..','assets');
const read=(file)=>JSON.parse(fs.readFileSync(path.join(assets,file)));
const origin='https://skin-multisaid.com';
const overlay=process.argv[2];

async function verify() {
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
    try {
        const page=await browser.newPage({viewport:{width:1280,height:900}});
        page.setDefaultTimeout(45000);
        const errors=[];
        page.on('pageerror',e=>errors.push(e.message));
        if (overlay) await page.route(origin+'/**',route=>{
            const pathname=new URL(route.request().url()).pathname;
            const local=path.join(overlay,pathname.endsWith('/')?pathname+'index.html':pathname);
            return fs.existsSync(local) && fs.statSync(local).isFile() ? route.fulfill({path:local}) : route.continue();
        });
        async function open(assay,dataset) {
            const url=new URL('/assays/'+assay+'/',origin);
            url.searchParams.set('dataset',dataset);
            await page.goto(url.href,{waitUntil:'domcontentloaded'});
            await page.getByRole('link',{name:'View paper comparison'}).waitFor();
            await page.getByRole('link',{name:'View paper comparison'}).click();
            await page.locator('#paper-comparison table').first().waitFor();
            return page.locator('#paper-comparison');
        }
        const atac=read('atac-studies.json').samples;
        const cases=[
            ['GSM4156597','GSE140203','Neighborhood agreement by author cell type',23],
            ['GSM6052781','GSE201213','Barcode filtering',1],
            ['GSM9338147','GSE312129','COL1A2 accessibility by window',4],
            ['GSM5397134','GSE178758','Whole-sample promoter accessibility',3],
        ];
        for (const [gsm,study,name,count] of cases) {
            const ids=Object.keys(atac).filter(k=>atac[k]?.gsm===gsm && k.includes(study));
            assert.equal(ids.length,1);
            const card=await open('accessibility',ids[0]);
            const table=card.getByRole('table',{name,exact:true});
            assert.equal(await table.locator('tbody tr').count(),count);
            if (study==='GSE140203') {
                await page.getByLabel('Cell type',{exact:true}).selectOption('Schwann Cell');
                await page.getByText('119 displayed cells',{exact:true}).waitFor();
                await page.getByLabel('Cell type',{exact:true}).selectOption('');
                await page.getByText('27,985 displayed cells',{exact:true}).waitFor();
            }
            if (study==='GSE201213') {
                assert.match(await table.innerText(),/6946/);
                await card.getByLabel('Cell barcode').fill('AAACGAAAGCCTCGCA-1');
                await card.getByRole('button',{name:'Find barcode decision'}).click();
                await card.getByRole('table',{name:'Barcode decision'}).getByText('singlet',{exact:true}).first().waitFor();
            }
            if (study==='GSE312129') assert.equal(await table.getByText('NA',{exact:true}).count(),4);
            if (study==='GSE178758') assert.equal(await table.getByText('NA',{exact:true}).count(),2);
            console.log('ATAC',study,gsm,count,urlOf(page));
        }
        const tests=[
            ...['GSM7074767','GSM7074768','GSM7074769','GSM7074770','GSM7074771'].map((g,i)=>['GSE226425',g,[0,0,1,0,0][i]]),
            ['GSE111009','GSM3020122'],['GSE212824','GSM6553050'],['GSE84657','GSM2247241'],
        ];
        for (const [study,gsm,expected] of tests) {
            const records=read('chip-evidence/'+study+'.json').experiments;
            const ids=Object.keys(records).filter(k=>records[k].libraries.some(l=>l.gsm===gsm));
            assert.equal(ids.length,1);
            const card=await open('chromatin',ids[0]);
            if (study==='GSE226425') {
                const summary=card.getByRole('row').filter({hasText:'Reviewed MACS2 (deduplicated BAM)'});
                assert.equal(await summary.locator('td').last().innerText(),String(expected));
                const peaks=page.getByRole('heading',{name:'Reviewed peaks in the displayed interval'}).locator('..');
                await peaks.scrollIntoViewIfNeeded();
                await peaks.getByText(gsm+' · '+expected+' overlapping intervals · Reviewed MACS2 peaks',{exact:true}).waitFor();
                if (expected) {
                    const row=peaks.getByRole('table',{name:'Reviewed peak calls'}).locator('tbody tr');
                    assert.equal(await row.count(),1);
                    // Reviewed narrowPeak stores score in column five and summit as an offset of 412.
                    assert.deepEqual(await row.locator('td').allTextContents(),
                        ['GSM7074769_peak_4086','153,390,605','153,391,095','153,391,017','2.93035','8.42535','6.19142','61']);
                    const [file]=await Promise.all([page.waitForEvent('download'),peaks.getByText('Download this page (TSV)').click()]);
                    const [columns,values]=fs.readFileSync(await file.path(),'utf8').trimEnd().split('\n').map(r=>r.split('\t'));
                    const record=Object.fromEntries(columns.map((k,i)=>[k,values[i]]));
                    assert.deepEqual([record.source_libraries,record.peak_set,record.peak,record.signal_value,record.caller_score,record.summit0],
                        [gsm,'reviewed_MACS2','GSM7074769_peak_4086','2.93035','61','153391017']);
                }
                if (gsm==='GSM7074767') {
                    await peaks.getByLabel('Peak set').selectOption('other-project-intervals');
                    await peaks.getByRole('table',{name:'Original intervals by support'}).waitFor();
                }
            }
            if (study==='GSE111009') {
                const vals=await card.locator('tbody tr').first().locator('td').allTextContents();
                assert.deepEqual(vals.slice(3,5),['7','1']);
            }
            if (study==='GSE212824') assert.equal(await card.locator('tbody tr').count(),4);
            if (study==='GSE84657') assert.equal(await card.locator('tbody tr').count(),26);
            console.log('ChIP/CUT',study,gsm,urlOf(page));
        }
        assert.deepEqual(errors,[]);
    } finally {await browser.close();}
}
function urlOf(page){return page.url().split('#')[0];}
verify().catch(e=>{console.error(e);process.exitCode=1;});
