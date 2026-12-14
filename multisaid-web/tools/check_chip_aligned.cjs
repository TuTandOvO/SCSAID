'use strict';
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const fs=require('node:fs'), path=require('node:path'), {createHash}=require('node:crypto');
const origin='https://skin-multisaid.com', stage=process.env.CHIP_STAGE, out=process.env.CHIP_QA_DIR;
const mobile=process.argv.includes('--mobile');
const id='EXP__human__CHIP__H3K27ac__GSE111009__GSE111009_H3K27ac_Skin_Fibroblas__f29fec1a8d';
const base=origin+'/assays/chromatin/?dataset='+id;
const primary='GSM3020119', other='GSM3020123';
// SHA-256 of JSON arrays [start0,end0,covered,mean] derived independently with
// pyBigWig.values("chr1",825683,828573). Skip NaN before averaging each floor-defined bin.
const pins=['fc1b34a8ed01b25e05a3d9223e4e8a489e2587b112e4be923f9f4ca00bd0267f',
    'cb8e3b8059ccba7c32440e2c9a0ee7787816064ffc069da6c4280ed2c9024c10'];

async function checkCut(page) {
    // Independent native bigWig readback, same digest convention as the ChIP-seq case.
    for(const [dataset,a,b,start,end,assembly,pinA,pinB] of [
        ['EXP__mouse__CUTTAG__H3K27ac__GSE212824__GSE212824_H3K27ac_Tet2_3_DKO_hai__18f1e30223',
            'GSM6553050','GSM6553062',3002547,3004935,'GRCm38',
            '8baad126547597d612951c5fef85cd36768f12bc2f348e46dacd2bd62191b6d0',
            '5cf8bf2feb2d5b2d8985fbb726474943ebff3b95075b56fd72d44f9a80801c82'],
        ['EXP__human__CUTRUN__H3K27me3__GSE305083__GSE305083_H3K27me3_Epi_1__0bb2f2bbb1',
            'GSM9161892','GSM9161893',868697,871146,'GRCh38',
            'dfbe5c3ec1ca447763d64d6ee0960e50bb8ce86a73b62b2af185a93a90f59d9f',
            '8b5d2e41431a501c48baeb5c9c3cba8536fe06b1dae008aa4225740bd4efb130']
    ]) {
        const params=new URLSearchParams({dataset,sample:a,compareSignal:b,chrom:'chr1',start,end});
        assert.equal((await page.goto(origin+'/assays/chromatin/?'+params+'#genome',{waitUntil:'domcontentloaded'})).status(),200);
        await page.getByLabel('Compare signal with',{exact:true}).waitFor({state:'attached'});
        assert.equal(await page.getByLabel('Compare signal with',{exact:true}).inputValue(),b);
        const panel=page.locator('.chip-aligned');
        await panel.waitFor();
        const [download]=await Promise.all([page.waitForEvent('download'),panel.getByText('Download aligned TSV').click()]);
        const data=fs.readFileSync(await download.path(),'utf8');
        const [header,...lines]=data.trimEnd().split('\n').map(r=>r.split('\t'));
        assert.equal(lines.length,96);
        const rows=lines.map(line=>Object.fromEntries(header.map((h,i)=>[h,line[i]])));
        assert.ok(rows.every(r=>r.library_A===a && r.library_B===b && r.assembly===assembly && r.review==='HOLD' && r.experiment_A===dataset && r.chrom==='chr1'));
        for(const [tag,pin] of [['A',pinA],['B',pinB]]){
            const vals=rows.map(r=>[+r.start0,+r.end0,+r['covered_bp_'+tag],r['mean_CPM_'+tag]==='NA'?null:+r['mean_CPM_'+tag]]);
            assert.equal(createHash('sha256').update(JSON.stringify(vals)).digest('hex'),pin);
        }
        if(out) {
            fs.writeFileSync(path.join(out,a+'-'+(stage?'stage':'live')+'.tsv'),data);
            await panel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
            await page.screenshot({path:path.join(out,a+'-'+(stage?'stage':'live')+'.png')});
        }
        console.log('PASS',a,b,assembly,'192 signal bins match native bigWigs.');
    }
}

async function run(browser) {
    const page=await browser.newPage({viewport:{width:mobile?390:1440,height:950},hasTouch:mobile,isMobile:mobile,locale:'en-US'});
    page.setDefaultTimeout(100000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('response',r=>{if(r.status()>=400) console.log(r.status(),r.url().slice(0,145));});
    if(stage) await page.route('**/*',r=>{
        const url=new URL(r.request().url());
        if(url.origin!==origin||r.request().method()!=='GET') return r.abort();
        if(['/assays/chromatin/','/assets/chip-aligned.js','/assets/chip-analysis.js',
            '/assets/chip-samples.js','/assets/chip-analysis.css'].includes(url.pathname)) {
            const file=url.pathname.endsWith('/')?url.pathname+'index.html':url.pathname;
            return r.fulfill({path:path.join(stage,file)});
        }
        return r.continue();
    });
    if(process.argv.includes('--cut')) {
        await checkCut(page);
        assert.deepEqual(errors,[]);
        return;
    }
    const compare=page.getByLabel('Compare signal with',{exact:true});
    const panel=page.locator('.chip-aligned');
    const bookmark=page.getByRole('link',{name:'Link to this interval'});
    const inspect=page.getByRole('slider',{name:'Inspect aligned bins'});
    const single=page.getByText('Inspect signal bins',{exact:true});
    const url=base+'#genome';
    assert.equal((await page.goto(url,{waitUntil:'domcontentloaded'})).status(),200);
    await compare.waitFor();
    assert.equal(await page.locator('a[href="/assays/chromatin/overlap/"]').count(),1);
    assert.deepEqual(await compare.locator('option').evaluateAll(opts=>opts.map(o=>o.value)),['',other]);
    await single.waitFor();
    console.log('Primary loaded with only the compatible H3K27ac peer.');
    await compare.focus();
    await compare.selectOption(other);
    assert.ok(await compare.evaluate(el=>el===document.activeElement));
    await panel.waitFor();
    assert.equal(await panel.locator('svg').count(),2);
    assert.match(await panel.innerText(),/HOLD/);
    const share=new URL(await bookmark.getAttribute('href'));
    for(const [key,v] of Object.entries({sample:primary,compareSignal:other,chrom:'chr1',start:'825683',end:'828573'})) assert.equal(share.searchParams.get(key),v);
    const [download]=await Promise.all([page.waitForEvent('download'),panel.getByText('Download aligned TSV').click()]);
    const data=fs.readFileSync(await download.path(),'utf8');
    if(out) fs.writeFileSync(path.join(out,'aligned-'+(stage?'stage':'live')+'.tsv'),data);
    const [header,...lines]=data.trimEnd().split('\n').map(r=>r.split('\t'));
    assert.equal(lines.length,96);
    const rows=lines.map(line=>Object.fromEntries(header.map((h,i)=>[h,line[i]])));
    for(const r of rows) {
        assert.equal(r.library_A,primary);assert.equal(r.library_B,other);
        assert.equal(r.review,'HOLD');assert.equal(r.assembly,'GRCh38');assert.equal(r.chrom,'chr1');
        assert.equal(r.experiment_A,id);assert.equal(r.release,'20261125-chromatin-v1');
    }
    for(const [i,tag] of ['A','B'].entries()){
        const vals=rows.map(r=>[+r.start0,+r.end0,+r['covered_bp_'+tag],r['mean_CPM_'+tag]==='NA'?null:+r['mean_CPM_'+tag]]);
        assert.equal(createHash('sha256').update(JSON.stringify(vals)).digest('hex'),pins[i]);
    }
    console.log('192 CPM means and covered lengths matched the independent pyBigWig readback.');
    await inspect.press('Home');
    for(let i=0;i<47;i++) await inspect.press('ArrowRight');
    assert.match(await inspect.getAttribute('aria-valuetext'),/Bin 48 of 96.*0\.67009 CPM.*0\.81 CPM/);
    for(const width of (mobile?[390,320]:[1440,390,320])){
        await page.setViewportSize({width,height:950});
        await page.evaluate(()=>document.fonts.ready);
        await panel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
        await page.waitForTimeout(350);
        const stats=await panel.evaluate(el=>[document.documentElement.scrollWidth,el.clientWidth,el.scrollWidth,
            getComputedStyle(el).fontWeight,getComputedStyle(el.querySelector('a')).fontWeight]);
        console.log(width,stats);
        assert.ok(stats[0]<=width+1&&stats[2]<=stats[1]+1);
        assert.deepEqual(stats.slice(3),['300','300']);
        assert.ok(await panel.evaluate(el=>getComputedStyle(el).fontFamily.startsWith('"Inter Variable"') && document.fonts.check('300 14px "Inter Variable"')));
        assert.equal(await page.getByRole('button',{name:'Pan right',exact:true}).evaluate(el=>getComputedStyle(el).fontWeight),'200');
        if(out) await page.screenshot({path:path.join(out,'chip-'+(stage?'stage':'live')+width+'.png')});
    }
    if(mobile) await panel.locator('svg').last().tap({position:{x:20,y:20}});
    else await panel.locator('svg').last().click({position:{x:20,y:20}});
    assert.ok(+await inspect.inputValue()<25);
    await page.getByRole('button',{name:'Pan right',exact:true}).click();
    await panel.waitFor();
    assert.equal(new URL(await bookmark.getAttribute('href')).searchParams.get('start'),'827128');
    assert.equal(await compare.inputValue(),other);
    await compare.selectOption('');
    await single.waitFor();
    assert.equal(await panel.count(),0);
    assert.equal(new URL(await bookmark.getAttribute('href')).searchParams.has('compareSignal'),false);
    if(stage) {
        // Delay a genuine, already-fetched result until after a change of selection.
        const spinner=page.locator('.multisaid-loading');
        await spinner.waitFor({state:'hidden'});
        await page.evaluate(id=>{
            const original=window.readChipSignal;
            window.readChipSignal=async args=>{
                const result=await original(args);
                if(args.sample!==id) return result;
                window.readChipSignal=original;
                await new Promise(resolve=>window.releaseLateSignal=resolve);
                return result;
            };
        },other);
        await compare.focus();
        await compare.selectOption(other);
        await page.waitForFunction(()=>!!window.releaseLateSignal);
        const box=await spinner.boundingBox(), size=page.viewportSize();
        assert.ok(box && Math.abs(box.x+box.width/2-size.width/2)<2 && Math.abs(box.y+box.height/2-size.height/2)<2);
        assert.ok(await compare.evaluate(el=>el===document.activeElement));
        assert.ok(await page.getByRole('button',{name:'Pan right',exact:true}).isEnabled());
        await compare.selectOption('');
        await single.waitFor();
        await spinner.waitFor({state:'hidden',timeout:5000});
        await page.evaluate(()=>window.releaseLateSignal());
        await page.evaluate(()=>new Promise(requestAnimationFrame));
        assert.equal(await panel.count(),0);
        await page.evaluate(id=>{
            const original=window.readChipSignal;
            window.readChipSignal=async args=>{
                const result=await original(args);
                if(args.sample===id) {
                    window.readChipSignal=original;
                    result.bins[0].start++;
                }
                return result;
            };
        },other);
        await compare.selectOption(other);
        await page.getByText('Signal bins do not match the requested interval or coverage.').waitFor();
        await spinner.waitFor({state:'hidden',timeout:5000});
        assert.equal(await panel.count(),0);
        await page.getByRole('button',{name:'Retry signal'}).click();
        await panel.waitFor();
        await spinner.waitFor({state:'hidden',timeout:5000});
        console.log('PASS centered spinner, focus, cancel, late response, malformed bins and retry.');
    }
    if(!mobile) {
        await page.goto(share.href);
        await panel.waitFor();
        assert.equal(await compare.inputValue(),other);
        share.searchParams.set('compareSignal','GSM3020117');
        await page.goto(share.href);
        await page.getByText(/linked comparison is unavailable/).waitFor();
        await single.waitFor();
        assert.equal(await panel.count(),0);
        assert.equal(await compare.inputValue(),'');
    }
    assert.deepEqual(errors,[]);
    console.log('PASS aligned signal navigation, keyboard and pointer inspection, export, scope and return to single track.');
}
(async()=>{
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || undefined});
    try {await run(browser);} finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
