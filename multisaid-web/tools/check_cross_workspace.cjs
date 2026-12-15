'use strict';
// CROSS_STAGE points at a public build. Use --record once with CROSS_DATA to
// save public responses, then omit --record for offline failure injection.
// Without CROSS_STAGE, use the public website with real API calls.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {CROSS_STAGE:stage,CROSS_DATA:data,CROSS_QA:out}=process.env;
const record=process.argv.includes('--record');
const origin='https://skin-multisaid.com';
const checkUrl=origin+'/cross-omics/?genes=KRT14,KRT5#integration';
const expected=[['KRT14','22.352','49.389','7','50.388','7'],['KRT5','26.624','46.404','10','49.649','8']];
async function check(browser,width){
    const p=await browser.newPage({viewport:{width,height:900},isMobile:width<600,hasTouch:width<600,locale:'en-US'});
    const errors=[],requests=[];
    const el=id=>p.locator('#co-'+id);
    const tab=name=>p.locator('[data-tool="'+name+'"]');
    const ring=p.locator('.multisaid-loading__ring');
    const idle=()=>ring.waitFor({state:'hidden'});
    const focus=async x=>assert.ok(await x.evaluate(n=>n===document.activeElement),'Focus lost');
    async function busy(){
        await ring.waitFor();
        const b=await ring.boundingBox();
        assert.ok(Math.abs(b.x+b.width/2-width/2)<2&&Math.abs(b.y+b.height/2-450)<2,JSON.stringify(b));
        assert.equal(await ring.evaluate(n=>getComputedStyle(n).pointerEvents),'none');
    }
    let failure,hold,release;
    function delay(match){
        const promise=new Promise(r=>{release=r});
        hold={match,promise};
    }
    function resume(){hold=null;release?.()}
    p.setDefaultTimeout(stage&&!record?10000:150000);
    p.on('pageerror',e=>errors.push(e.message));
    if(stage)await p.route('**/*',async r=>{
        const u=new URL(r.request().url()),key=u.pathname+u.search;
        if(u.origin!==origin||r.request().method()!=='GET')return r.abort();
        if(u.pathname.startsWith('/api/')||u.pathname.startsWith('/cross-omics/data/')){
            requests.push(key);
            if(hold&&hold.match(key))await hold.promise;
            if(failure?.(key))return r.fulfill({status:503,body:'unavailable'});
            const file=path.join(data,crypto.createHash('sha256').update(key).digest('hex')+'.json');
            if(record&&!fs.existsSync(file)){
                const res=await r.fetch({timeout:120000});
                if(res.ok())fs.writeFileSync(file,await res.body(),{flag:'wx'});
                return r.fulfill({response:res});
            }
            return fs.existsSync(file)?r.fulfill({path:file}):r.fulfill({status:503,body:'missing fixture'});
        }
        const file=path.join(stage,u.pathname+(u.pathname.endsWith('/')?'index.html':''));
        return fs.existsSync(file)?r.fulfill({path:file}):r.abort();
    });
    const staged=stage&&!record;
    const cells=()=>el('matrix').locator('tbody tr').evaluateAll(rows=>rows.map(r=>Array.from(r.cells,c=>c.textContent)));
    async function exportMatrix(){
        const wait=p.waitForEvent('download');
        await el('export').click();
        const dl=await wait;
        assert.equal(dl.suggestedFilename(),'GRCh38-evidence.tsv');
        return fs.readFileSync(await dl.path(),'utf8').trim().split('\n').map(line=>line.split('\t'));
    }
    const second=el('matrix').getByRole('button',{name:'KRT5',exact:true});
    try {
        if(staged)delay(k=>k.includes('spatial/expression?gene=ENSG00000186081'));
        assert.equal((await p.goto(checkUrl,{waitUntil:'domcontentloaded'})).status(),200);
        const first=el('matrix').getByRole('button',{name:'KRT14',exact:true});
        await first.waitFor();
        if(staged){
            await busy();
            await first.focus();
            assert.ok(await el('genes').isEnabled());
            resume();
        }
        await el('export').and(p.locator(':enabled')).waitFor();
        await idle();
        if(staged)await focus(first);
        assert.deepEqual(await cells(),expected);
        if(staged)delay(k=>k.includes('locus=chr12%3A52518393'));
        await second.focus();
        await p.keyboard.press('Enter');
        await focus(second);
        if(staged){await busy();resume()}
        await el('summary').locator('tbody').waitFor();
        await idle();
        await focus(second);
        assert.equal(await second.getAttribute('aria-pressed'),'true');
        assert.equal(await el('range').inputValue(),'chr12:52518393-52522394');
        assert.ok(!/Unavailable/.test(await el('summary').innerText()));
        assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        if(out)await p.screenshot({path:path.join(out,'cross-'+(stage?'stage':'live')+width+'.png')});
        const baseline=await exportMatrix();
        assert.equal(baseline.length,3);
        for(const row of baseline.slice(1)){
            assert.equal(row.at(-2),'Complete');
            const value=name=>Number(row[baseline[0].indexOf(name)]);
            assert.ok(Math.abs(value('ST · spots %')-100*value('ST detected')/value('ST spots'))<1e-10);
            assert.ok(Math.abs(value('RNA · nuclei %')-100*value('RNA detected')/value('RNA nuclei'))<1e-10);
            assert.ok(Math.abs(value('WGBS · corrected %')-100*value('Methylated')/(value('Methylated')+value('Unmethylated')))<1e-10);
        }
        const zoom=p.locator('[data-scale="0.5"]');
        if(staged)delay(k=>k.includes('atac/interval'));
        await zoom.focus();await p.keyboard.press('Enter');
        if(staged){await busy();resume()}
        await el('summary').locator('tbody').waitFor();
        await idle();await focus(zoom);
        assert.equal(await el('range').inputValue(),'chr12:52519393-52521394');
        assert.ok(!/Unavailable/.test(await el('summary').innerText()));
        console.log('PASS',width,'measurements, focus, tracks, zoom, export');
        const submit=el('query').locator('button');
        if(staged){
            const fail=k=>k.includes('atac/interval?chrom=chr12');
            failure=fail;
            await submit.click();
            await el('retry').waitFor();await idle();
            assert.equal((await cells())[1][3],'Read failed');
            assert.equal((await exportMatrix())[2].at(-2),'Incomplete');
            const start=requests.length;
            failure=null;delay(fail);
            await el('retry').focus();await p.keyboard.press('Enter');
            await busy();
            assert.ok(await el('export').isDisabled());
            resume();await idle();await focus(el('retry'));
            assert.equal(await el('retry').getAttribute('aria-disabled'),'true');
            assert.deepEqual(await cells(),expected);
            assert.equal(requests.length-start,1);
            assert.ok(fail(requests[start]));
            const recovered=await exportMatrix();
            assert.deepEqual(recovered.map(r=>r.slice(0,-1)),baseline.map(r=>r.slice(0,-1)));
            assert.ok(await el('retry').isHidden());
            for(const needle of ['locus=chr12%3A52519393','spatial/expression?gene=ENSG00000186081','chromatin/interval?chrom=chr12']){
                failure=k=>k.includes(needle);
                await submit.click();await el('retry').waitFor();await idle();
                assert.ok((await cells())[1].includes('Read failed'));
                const offset=requests.length;
                failure=null;
                await el('retry').click();await idle();
                assert.deepEqual(await cells(),expected);
                assert.equal(requests.length-offset,1);
                assert.ok(requests[offset].includes(needle));
            }
            console.log('PASS',width,'selective recovery for WGBS, spatial and histone');
            delay(k=>k.includes('spatial/expression'));
            await submit.click();await busy();
            await el('genes').fill('KRT14');
            await tab('regulatory').click();
            resume();
            console.log('PASS',width,'503, missing value, targeted retry, full precision TSV, cancel matrix');
        } else await tab('regulatory').click();
        await el('network-work').waitFor();await idle();
        assert.ok(await el('table').locator('tbody tr').count()>0);
        const load=el('filter').locator('button');
        if(staged){
            delay(k=>k.includes('view=network'));
            await load.click();await busy();
            await el('direction').selectOption('down');await idle();resume();
            await el('direction').selectOption('up');
            failure=k=>k.includes('view=network');
            await load.click();
            await el('feedback').filter({hasText:'Could not verify'}).waitFor();await idle();
            failure=null;
        }
        await load.focus();await p.keyboard.press('Enter');
        await el('network-work').waitFor();await idle();await focus(load);
        await tab('priority').click();await el('rules').waitFor();
        assert.ok(await el('table').locator('tbody tr').count()>0);
        if(staged){
            await tab('evidence').click();
            await idle();
            const q=p.locator('#cross-gene');
            await q.fill('KRT5');await q.press('Enter');
            await p.locator('#cross-symbol').filter({hasText:'KRT5'}).waitFor();
            await idle();await focus(q);
            delay(k=>k.includes('symbol-ZZ'));
            await q.fill('ZZTEST');await q.press('Enter');await busy();await focus(q);
            await tab('priority').click();await idle();resume();
            console.log('PASS',width,'gene search focus and tab cancellation');
        }
        assert.deepEqual(errors,[]);
        console.log('PASS',width,'regulatory evidence and target ranking');
    }catch(e){
        console.error(width,errors,await el('load').textContent(),await el('feedback').textContent(),requests.slice(-4));
        throw e;
    }finally{resume();await p.close()}
}
(async()=>{
    if(record){assert.ok(stage&&data);fs.mkdirSync(data,{recursive:true})}
    const b=await chromium.launch({executablePath:process.env.CHROME_PATH});
    try{
        const widths=process.argv.slice(2).filter(s=>/^\d+$/.test(s)).map(Number);
        for(const width of widths.length?widths:record?[1440]:[1440,390,320])await check(b,width);
    }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
