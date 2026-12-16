// QA_DIR for screenshots. Provide SOURCE_RECORDS with saved detail JSON to test offline drift cases.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright-core');
const stage=process.argv[2],host='https://skin-multisaid.com',mock=process.env.SOURCE_RECORDS;
const mode=mock?'fixture':stage?'stage':'live',output=process.env.QA_DIR;
const src=fs.readFileSync(path.join(__dirname,'../shared_web/assets/atac-samples.js'),'utf8');
const rows=JSON.parse(src.match(/const sourceChecks = (\[[\s\S]*?\n    \]);/)[1]);
const records=mock&&rows.map(r=>JSON.parse(fs.readFileSync(path.join(mock,r.matrix+'.json'))));
const fmt=v=>v.toLocaleString('en-US');
const coverage=r=>r.changedCells?'Regional mismatch':r.allPeakEntries?'All peaks match':'Regional match';
async function run(browser){
    const page=await browser.newPage({acceptDownloads:true,viewport:{width:1440,height:900}});
    const errors=[];
    let mutate;
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(mock?10000:150000);
    if(stage) await page.route('**/*',route=>{
        const url=new URL(route.request().url()),p=url.pathname;
        const file=path.join(stage,p,p.endsWith('/')?'index.html':'');
        if(url.origin===host&&fs.existsSync(file)&&fs.statSync(file).isFile()) return route.fulfill({path:file});
        if(!mock) return route.continue();
        if(p==='/api/inventory/atac/datasets') return route.fulfill({json:{offset:0,total:14,rows:records}});
        if(p==='/api/inventory/atac/detail'){
            const record=structuredClone(records.find(x=>x.id===url.searchParams.get('dataset')));
            if(mutate) mutate(record);
            return route.fulfill({json:record});
        }
        return route.fulfill({status:404,body:''});
    });
    const report=page.locator('#atac-input-checks'),summary=report.locator(':scope > summary');
    const cohort=report.locator('.atac-source-cohort'),filter=cohort.getByLabel('Fragment check');
    const button=report.getByRole('button',{name:'Download all 14 source checks (TSV)'});
    const table=cohort.locator('tbody tr'),idle=()=>page.locator('.multisaid-loading').waitFor({state:'hidden'});
    const ready=page.locator('[data-atac-browser]:not([aria-busy])');
    async function go(row,hash) {
        const url=host+'/assays/accessibility/?dataset=human%3AGSE312129%3A'+row.matrix+'#'+hash;
        assert.equal((await page.goto(url,{waitUntil:'domcontentloaded',timeout:210000})).status(),200);
        if(!mutate) await page.locator('.mi-qc').first().waitFor();
        await ready.waitFor();
    }
    async function shot(label,width,where) {
        await where.evaluate(e=>e.scrollIntoView({behavior:'instant',block:'start'}));
        await page.waitForTimeout(300);
        const sizes=await report.evaluate(e=>[document.documentElement.scrollWidth,e.scrollWidth-e.clientWidth,
            getComputedStyle(e.querySelector('summary')).fontWeight,getComputedStyle(e.querySelector('button')).fontWeight]);
        assert(sizes[0]<=width+1&&sizes[1]<=1&&+sizes[2]<=300&&+sizes[3]===200,JSON.stringify(sizes));
        const grid=await cohort.locator('.mi-qc-scroll').evaluate(e=>{
            const first=e.querySelector('th'),before=first.getBoundingClientRect().left;
            e.scrollLeft=e.scrollWidth;
            const after=first.getBoundingClientRect().left;
            const headerHeight=e.querySelector('thead').getBoundingClientRect().height;
            const last=e.querySelector('thead th:last-child').getBoundingClientRect().right;
            const right=e.getBoundingClientRect().right;
            e.scrollLeft=0;
            return {before,after,headerHeight,last,right};
        });
        assert(grid.headerHeight<65&&Math.abs(grid.before-grid.after)<=1&&grid.last<=grid.right+1,JSON.stringify(grid));
        if(output) await page.screenshot({path:path.join(output,mode+label+width+'.png')});
    }
    for(const row of mock?rows:[rows[7],rows[9],rows[12],rows[11]]){
        await go(row,mock?'overview':'atac-input-checks');
        await summary.waitFor();
        assert.equal(await report.evaluate(e=>e.open),!!row.changedCells||!mock);
        assert((await summary.innerText()).includes(coverage(row)));
        assert.equal(await report.locator(':scope > .atac-source-caution').count(),Number(row.changedCells>0));
        if (!await report.evaluate(e=>e.open)) await summary.press('Enter');
        const expected=[row.matrixInsertions,row.fragmentInsertions,row.changedCells];
        if(row.allPeakEntries)expected.unshift(row.retained*row.nativePeaks,row.allPeakInsertions,0);
        assert.deepEqual(await report.locator('dd').allTextContents(),expected.map(fmt));
        const text=await report.innerText();
        for(const val of [row.matrix,row.fragments,row.nativePeaks,row.retained,row.rnaEligible,row.peaksChecked])assert(text.includes(fmt(val)));
        await cohort.locator('summary').press('Enter');
        assert.equal(await table.count(),14);
        assert.equal(await cohort.locator('[aria-current=page]').innerText(),row.label);
        const all=await table.evaluateAll(rs=>rs.map(r=>[r.querySelector('a').getAttribute('href'),...Array.from(r.cells,c=>c.textContent)]));
        for(const [i,r] of rows.entries()) {
            const [url,...cols]=all[i];
            assert.equal(new URL(url,host).searchParams.get('dataset'),'human:GSE312129:'+r.matrix);
            assert(url.endsWith('#atac-input-checks'));
            assert.deepEqual(cols,[r.label,coverage(r),fmt(r.nativePeaks),fmt(r.retained),r.allPeakEntries?fmt(r.allPeakInsertions):'—',
                fmt(r.matrixInsertions),fmt(r.fragmentInsertions),fmt(r.changedCells)]);
        }
        if(!mock){
            await page.evaluate(()=>document.fonts.ready);await idle();
            for(const width of [1440,390,320]){
                await page.setViewportSize({width,height:width===1440?900:844});
                await shot(row.label,width,report);
                if(row.allPeakEntries) await shot('table',width,cohort);
            }
        }
        for(const code of ['All peaks match','Regional match','Regional mismatch']) {
            await filter.selectOption(code);
            assert.deepEqual(await table.locator('a').allTextContents(),rows.filter(r=>coverage(r)===code).map(r=>r.label));
        }
        const scope=report.getByLabel('Nuclei in regional check');
        await filter.selectOption('All peaks match');
        for(const key of ['all','excluded','retained']){
            await scope.focus();
            await scope.selectOption(key);
            assert(await scope.evaluate(e=>e===document.activeElement));
            assert.equal(await filter.inputValue(),'All libraries');
            assert.equal(await filter.evaluate(e=>e.options[1].disabled && e.options[1].matches(':disabled')),key!=='retained');
            const scoped=(r,field,geo)=>key==='retained'?r[field]:r[geo]-(key==='excluded'?r[field]:0);
            const values=r=>[scoped(r,'retained','geoNuclei'),scoped(r,'matrixInsertions','geoMatrixInsertions'),
                scoped(r,'fragmentInsertions','geoFragmentInsertions'),scoped(r,'changedCells','geoChangedCells')];
            const [count,...facts]=values(row);
            assert.deepEqual(await report.locator('[aria-live=polite] dd').allTextContents(),facts.map(fmt));
            assert((await report.innerText()).includes(fmt(count)+' of '+fmt(row.geoNuclei)));
            const contents=await table.evaluateAll(rs=>rs.map(r=>Array.from(r.cells,c=>c.textContent)));
            assert.equal(contents.length,14);
            for(const [i,r] of rows.entries()){
                const [n,...numbers]=values(r);
                const full=key==='retained'&&r.allPeakEntries;
                assert.deepEqual(contents[i],[r.label,numbers[2]?'Regional mismatch':full?'All peaks match':'Regional match',
                    fmt(r.nativePeaks),fmt(n),full?fmt(r.allPeakInsertions):'—',...numbers.map(fmt)]);
            }
            assert.equal(await cohort.locator('[aria-current=page]').innerText(),row.label);
            await filter.selectOption('Regional mismatch');
            assert.deepEqual(await table.locator('a').allTextContents(),['HC3']);
            await filter.selectOption('All libraries');
            if(!mock&&row.changedCells&&key==='excluded'){
                for(const width of [1440,390,320]){
                    await page.setViewportSize({width,height:width===1440?900:844});
                    await shot('excluded',width,scope);
                    assert(await scope.evaluate(e=>{
                        const box=e.getBoundingClientRect();
                        return document.elementFromPoint(box.left+8,box.top+4)===e;
                    }));
                }
            }
        }
        if(!mock||row.changedCells){
            await button.focus();
            const event=page.waitForEvent('download');
            await button.press('Enter');
            const file=await event;
            const data=fs.readFileSync(await file.path(),'utf8').trim().split('\n');
            await idle();assert(await button.evaluate(e=>e===document.activeElement));
            const keys=data.shift().split('\t');
            assert.equal(data.length,14);
            for(const [i,line] of data.entries()){
                const fields=line.split('\t');
                assert.equal(fields.length,keys.length);
                assert.deepEqual(fields.slice(0,7),['ATAC v8','GRCh38','chr1','0','1000000','true','1048576']);
                for(const [key,val] of Object.entries(rows[i]))assert.equal(fields[keys.indexOf(key)],String(val??'NA'));
                assert.equal(fields.at(-1),coverage(rows[i]));
            }
        }
        await summary.press('Space');assert(!await report.evaluate(e=>e.open));
        assert(await summary.evaluate(e=>e===document.activeElement));
        console.log('PASS',row.label,coverage(row));
    }
    if(mock) for(const replace of [r=>r.reference='mm10',r=>r.metrics['Retained nuclei']--,r=>r.metrics['Native peaks']++,
        r=>r.metrics['Source SHA-256']='0',r=>r.metrics['Frozen release']='v9',r=>r.study='GSE254758',r=>r.sample='GSM9338145']){
        mutate=replace;await page.goto('about:blank');await go(rows[9],'atac-input-checks');assert.equal(await report.count(),0);
    }
    assert.deepEqual(errors,[]);
    console.log(mode,'PASS three scopes, filters, links, TSV, keyboard and focus',mock?'plus seven metadata mismatches':'at 1440, 390 and 320');
}
(async()=>{
    const b=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
    try{await run(b);}finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
