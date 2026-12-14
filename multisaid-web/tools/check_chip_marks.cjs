'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), {createHash} = require('node:crypto');
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const origin = 'https://skin-multisaid.com', stage = process.env.CHIP_STAGE, out = process.env.CHIP_QA_DIR;
// Independent BED oracle. Set one bit per source for every covered base, group consecutive
// equal nonzero masks, hash JSON of [start0,end0,mask] in coordinate order.
const trials = [
    ['EXP__mouse__CUTRUN__H3K4me2__GSE302477__GSE302477_H3K4me2_NKC32_WT1__ab01e4d33e',
     'EXP__mouse__CUTRUN__H3K4me3__GSE302477__GSE302477_H3K4me3_NKC33_WT1__83cac5b507',
     'chr1',3669700,[437,44,1159],'e0618b0f9946631f3077d26ba6cacb5152dae699144a2ab1d15a7fbb61b6083e'],
    ['EXP__human__CHIP__H3K27ac__GSE111009__GSE111009_H3K27ac_Skin_Fibroblas__f29fec1a8d',
     'EXP__human__CHIP__H3K4me2__GSE111009__GSE111009_H3K4me2_Skin_Fibroblas__8852fb0bed',
     'chr15',39000000,[34785,6205,19913],'82878f4d23eaf4df634cf9666656f9c92a02aada9bb8f3d8a8c446db717c7565'],
    ['EXP__mouse__CUTTAG__H3K27ac__GSE212824__GSE212824_H3K27ac_Tet2_3_DKO_hai__18f1e30223',
     'EXP__mouse__CUTTAG__H3K27me3__GSE212824__GSE212824_H3K27me3_Tet2_3_DKO_ha__6c458d6bce',
     'chr2',150500000,[46054,10828,1162],'5442a19c530253af2af7942f2d0423d7cf9df6dd5acc4cb4b2b5c7d2bc26b8fb']
];
function url([dataset,comparePeaks,chrom,start]) {
    return origin+'/assays/chromatin/?'+new URLSearchParams({dataset,comparePeaks,chrom,start,end:start+500000})+'#genome';
}
async function test(browser,width) {
    const page = await browser.newPage({viewport:{width,height:930},isMobile:width<600,hasTouch:width<600});
    const errors = [];
    page.on('pageerror',e => errors.push(e.message));
    page.on('response',r => { if (r.status()>=400) console.log(r.status(),r.url().slice(0,140)); });
    page.setDefaultTimeout(60000);
    if (stage) await page.route('**/*',route => {
        const {origin:host,pathname} = new URL(route.request().url());
        if(host!==origin || route.request().method()!=='GET') return route.abort();
        const target = path.join(stage,pathname.endsWith('/') ? pathname+'index.html' : pathname);
        return fs.existsSync(target) && fs.statSync(target).isFile() ? route.fulfill({path:target}) : route.continue();
    });
    const card = page.locator('.chip-marks'), result = card.locator('.chip-mark-result');
    const picker = card.getByLabel('Compare peaks with',{exact:true});
    const spinner = page.locator('.multisaid-loading');
    const bookmark = page.getByText('Link to this interval',{exact:true});
    try {
        for (const trial of width===1440 ? trials : trials.slice(0,1)) {
            const [a,b,chrom,start,bp,pin]=trial;
            console.log(width,url(trial));
            assert.equal((await page.goto(url(trial),{waitUntil:'domcontentloaded'})).status(),200);
            await result.waitFor();
            assert.equal(await picker.inputValue(),b);
            if (width<600) {
                const selection=card.locator('.chip-mark-selection');
                assert.ok(await selection.isVisible());
                assert.match(await selection.innerText(),/NKC33_H3K4me3_WT1/);
            }
            assert.equal(new URL(await bookmark.getAttribute('href')).searchParams.get('comparePeaks'),b);
            assert.equal(await result.locator('svg').count(),3);
            assert.match(await result.innerText(),/Scientific use HOLD/);
            await spinner.waitFor({state:'hidden'});
            const button = result.getByText('Download overlap TSV',{exact:true});
            const [download] = await Promise.all([page.waitForEvent('download'),button.click()]);
            const [header,...lines] = fs.readFileSync(await download.path(),'utf8').trimEnd().split('\n').map(r=>r.split('\t'));
            const union=bp.reduce((x,y)=>x+y);
            const spans=lines.map(line=>{
                const r=Object.fromEntries(header.map((h,i)=>[h,line[i]]));
                assert.ok(r.review==='HOLD' && r.experiment_A===a && r.experiment_B===b && r.chrom===chrom &&
                    +r.window_start0===start && +r.window_end0===start+500000 && +r.bp===r.end0-r.start0 &&
                    +r.shared_bp===bp[2] && +r.union_bp===union && +r.jaccard===bp[2]/union);
                return [+r.start0,+r.end0,['',a.split('__')[3]+' only',b.split('__')[3]+' only','Both'].indexOf(r.membership)];
            });
            assert.equal(createHash('sha256').update(JSON.stringify(spans)).digest('hex'),pin);
            await card.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
            const layout=await card.evaluate(el=>[document.documentElement.scrollWidth,el.scrollWidth-el.clientWidth,
                getComputedStyle(el.querySelector('h3')).fontFamily,getComputedStyle(el.querySelector('button')).fontWeight,
                getComputedStyle(el.querySelector('p')).fontWeight,getComputedStyle(el.querySelector('select')).height]);
            assert.equal(layout[0],width);
            assert.equal(layout[1],0);
            assert.match(layout[2],/Inter Variable/);
            assert.deepEqual(layout.slice(3,5),['200','300']);
            console.log('PASS',width,a.split('__')[2],spans.length,'exact BED segments',bp,layout);
            if(out) await page.screenshot({path:path.join(out,'marks-'+(stage?'stage':'live')+'-'+width+'-'+a.split('__')[2]+'.png')});
            await result.getByText(/^Inspect .*segments$/).click();
            assert.equal(await result.locator('table[aria-label="Peak membership"] tbody tr').count(),spans.length);
            await picker.focus();
            await picker.selectOption('');
            assert.equal(await result.count(),0);
            assert.equal(new URL(page.url()).searchParams.has('comparePeaks'),false);
            if (trial!==trials[0]) continue;
            if(stage && width===1440) {
                await page.evaluate(id=>{
                    const real=window.fetch;
                    window.fetch=async (input,...args)=>{
                        const response=await real(input,...args);
                        if(!String(input).includes('experiment='+id)) return response;
                        window.fetch=real;
                        await new Promise(resolve=>window.finishMarks=resolve);
                        return response;
                    };
                },b);
                await picker.selectOption(b);
                await page.waitForFunction(()=>!!window.finishMarks);
                const box=await spinner.boundingBox();
                assert.ok(box && Math.abs(box.x+box.width/2-width/2)<2 && Math.abs(box.y+box.height/2-465)<2);
                assert.ok(await picker.evaluate(el=>el===document.activeElement));
                assert.ok(await page.getByRole('button',{name:'Zoom in',exact:true}).isEnabled());
                await picker.selectOption('');
                await spinner.waitFor({state:'hidden',timeout:5000});
                await page.evaluate(()=>window.finishMarks());
                await page.evaluate(()=>new Promise(requestAnimationFrame));
                assert.equal(await result.count(),0);
                await page.evaluate(id=>{
                    const real=window.fetch;
                    window.fetch=async (input,...args)=>{
                        const response=await real(input,...args);
                        if(!String(input).includes('experiment='+id)) return response;
                        window.fetch=real;
                        return Response.json({...await response.json(),assembly:'wrong'});
                    };
                },b);
                await picker.selectOption(b);
                const retry = card.getByText('Retry overlap',{exact:true});
                await retry.waitFor();
                await spinner.waitFor({state:'hidden'});
                assert.equal(await result.count(),0);
                await retry.click();
                console.log('PASS cancellation, spinner, malformed response, focus and retry');
            } else await picker.selectOption(b);
            await result.waitFor();
            await page.getByRole('button',{name:'Zoom in',exact:true}).click();
            await result.waitFor();
            assert.equal(new URL(await bookmark.getAttribute('href')).searchParams.get('start'),String(start+125000));
            assert.equal(await picker.inputValue(),b);
            await spinner.waitFor({state:'hidden'});
        }
        if(width===1440) {
            await page.goto(url(trials[0]).replace(trials[0][1],trials[1][1]),{waitUntil:'domcontentloaded'});
            await card.getByText(/linked peak comparison is unavailable/).waitFor();
            assert.equal(await picker.inputValue(),'');
            assert.equal(await result.count(),0);
        }
        assert.deepEqual(errors,[]);
    } catch(e) {
        console.log(errors,(await page.locator('body').innerText()).slice(0,220),await card.allInnerTexts().then(x=>x.join('').slice(-420)));
        throw e;
    } finally {await page.close();}
}
(async()=>{
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || undefined});
    const widths = process.argv.length>2 ? process.argv.slice(2).map(Number) : [1440,390,320];
    try {for(const width of widths) await test(browser,width);}
    finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
