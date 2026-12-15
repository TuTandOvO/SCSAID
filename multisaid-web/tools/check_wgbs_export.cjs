'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), {createHash} = require('node:crypto');
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const {WGBS_STAGE:stage,WGBS_QA_DIR:out} = process.env;
const origin = 'https://skin-multisaid.com';
const url = origin+'/assays/methylation/?dataset=GSM7295284&wg.diff.contrast=dorsal_Dox_Old&wg.diff.feature=dmc&wg.diff.offset=100#differential';
// Concatenate seven independent API reads in archive order and hash the indicated raw fields.
const digest = '5a410c0f32906213157aa1dc33bd44e9295a548dd1ee220b4796ee2749f279ca';

async function run(browser,width) {
    const page=await browser.newPage({viewport:{width,height:935},isMobile:width<600,hasTouch:width<600,locale:'en-US'});
    page.setDefaultTimeout(105000);
    const errors=[],downloads=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('download',d=>downloads.push(d.suggestedFilename()));
    page.on('response',r=>{if(r.status()>=400)console.log('HTTP',r.status(),r.url().slice(0,150));});
    if (stage) await page.route('**/*',route=>{
        const u=new URL(route.request().url());
        if (u.origin!==origin || route.request().method()!=='GET') return route.abort();
        const file=path.join(stage,u.pathname.endsWith('/') ? u.pathname+'index.html' : u.pathname);
        return fs.existsSync(file)&&fs.statSync(file).isFile()?route.fulfill({path:file}):route.continue();
    });
    const panel=page.locator('#wg-private-diff'), bar=panel.locator('.wg-pagination');
    const spinner=page.locator('.multisaid-loading');
    const all=bar.getByRole('button',{name:'Export all 681 rows (TSV)',exact:true});
    const note=bar.locator('.wg-export-status');
    async function download(button){
        const [d]=await Promise.all([page.waitForEvent('download'),button.click()]);
        const [keys,...lines]=fs.readFileSync(await d.path(),'utf8').trimEnd().split('\n').map(line=>line.split('\t'));
        return lines.map(line=>Object.fromEntries(keys.map((k,i)=>[k,line[i]])));
    }
    try {
        console.log(width,stage?'stage':'live',url);
        assert.ok((await page.goto(url,{waitUntil:'domcontentloaded'})).ok());
        await all.waitFor();
        await spinner.waitFor({state:'hidden'});
        assert.match(await bar.innerText(),/101–200 of 681/);
        await bar.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
        const layout=await bar.evaluate(el=>[document.documentElement.scrollWidth,el.scrollWidth-el.clientWidth,
            getComputedStyle(el.querySelector('button')).fontFamily,getComputedStyle(el.querySelector('button')).fontWeight,
            getComputedStyle(el.querySelector('span')).fontWeight]);
        console.log(width,layout);
        assert.ok(layout[0]<=width+1 && layout[1]<=1);
        assert.match(layout[2],/Inter Variable/);
        assert.deepEqual(layout.slice(3),['200','300']);
        if (out) await page.screenshot({path:path.join(out,'wgbs-all-'+(stage?'stage':'live')+'-'+width+'.png')});
        if(stage && width===1440){
            await page.evaluate(()=>{
                const original=window.fetch;
                window.fetch=async (url,options)=>{
                    if(!String(url).includes('view=diff')) return original(url,options);
                    window.fetch=original;
                    await new Promise(resolve=>window.releaseExport=resolve);
                    return original(url,options);
                };
            });
            await all.click();
            const cancel=bar.getByText('Cancel export',{exact:true});
            await cancel.waitFor();
            await spinner.waitFor({state:'visible'});
            const box=await spinner.boundingBox();
            assert.ok(Math.abs(box.x+box.width/2-width/2)<2 && Math.abs(box.y+box.height/2-467.5)<2);
            assert.ok(await cancel.evaluate(el=>el===document.activeElement));
            assert.ok(await bar.getByText('Next',{exact:true}).isEnabled());
            await cancel.press('Enter');
            await spinner.waitFor({state:'hidden',timeout:5000});
            await page.evaluate(()=>window.releaseExport());
            assert.match(await note.innerText(),/canceled/);
            await page.evaluate(()=>{
                const original=window.fetch;
                window.fetch=async(url,options)=>{
                    const response=await original(url,options);
                    if(!String(url).includes('view=diff'))return response;
                    window.fetch=original;
                    return Response.json({...await response.json(),offset:999});
                };
            });
            await all.click();
            await note.filter({hasText:'No file was saved'}).waitFor();
            await spinner.waitFor({state:'hidden'});
            assert.equal(downloads.length,0);
            console.log('PASS delayed cancellation, centered spinner, keyboard focus, mismatch rejection');
        }
        const local=await download(bar.getByText('Export page TSV',{exact:true}));
        assert.equal(local.length,100);
        const data=await download(all);
        await spinner.waitFor({state:'hidden'});
        assert.equal(data.length,681);
        assert.deepEqual(data.slice(100,200),local);
        const fields=['chrom','start0','end0','q','delta','p','case','ref','stable'];
        const rows=data.map((r,i)=>{
            assert.equal(r.sample,'GSM7295284');
            assert.equal(r.assembly,'mm10');
            assert.equal(r.source_scope,'public');
            assert.equal(r.source_study,'GSE231658');
            assert.equal(r.scientific_review,'HOLD');
            assert.equal(r.source_page_offset,String(i-i%100));
            assert.equal(r.library_in_comparison,'true');
            assert.equal(JSON.parse(r.applied_filters).feature,'dmc');
            assert.equal(r.contrast,'dorsal_Dox_Old');
            return fields.map(k=>k==='start0'||k==='end0'?Number(r[k]):r[k]);
        });
        assert.equal(createHash('sha256').update(JSON.stringify(rows)).digest('hex'),digest);
        assert.match(await bar.innerText(),/101–200 of 681/);
        assert.deepEqual(errors,[]);
        console.log('PASS',width,'all 681 DMCs, seven offsets, separate page download, raw precision, review and filters');
    } catch(error) {
        console.log(errors,(await panel.allInnerTexts()).join('').slice(-360),(await bar.allInnerTexts()).join('').slice(-215));
        throw error;
    } finally {await page.close();}
}
(async()=>{
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined});
    try {for(const width of process.argv.length>2 ? process.argv.slice(2).map(Number) : [1440,390,320])await run(browser,width);}
    finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
