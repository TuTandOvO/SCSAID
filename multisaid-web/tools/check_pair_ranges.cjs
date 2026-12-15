'use strict';
// With RANGE_STAGE set, supply RANGE_SOURCE containing the released atac.json.
// Without it, check production directly. RANGE_QA optionally saves screenshots.
const assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path');
const {createHash}=require('node:crypto');
const {chromium}=require('playwright-core');
const {RANGE_STAGE:stage,RANGE_SOURCE:source,RANGE_QA:out}=process.env;
const base='https://skin-multisaid.com';
const url=base+'/cross-omics/research/?mode=rna-atac';
const panel='/data/assay-supplement/20261214-v1/atac.json';
const hash='271e16f35c0047279682c4cc6d02562e0c428936e2ef6f4eb0b1f48b59ba1ac6';
function verify(dump, archived){
    const byID=new Map(archived.map(x=>[x.region,x]));
    assert.equal(dump.length,637);
    let q=1;
    const ranked=archived.slice().sort((a,b)=>a.p-b.p);
    for(let i=ranked.length-1;i>=0;i--){
        q=Math.min(q,ranked.length*ranked[i].p/(i+1));
        assert.ok(Math.abs(q-ranked[i].fdr)<1e-12);
    }
    const counts={positive:0,negative:0,touches:0,crosses:0};
    for(const row of dump){
        const r=byID.get(row.region);
        assert.ok(r);
        byID.delete(row.region);
        for(const [key,value] of Object.entries(r))assert.equal(row[key],String(value));
        const lo=Number(r.loo_min.toFixed(12)),hi=Number(r.loo_max.toFixed(12));
        const sign=lo*hi<0?'crosses':lo*hi===0?'touches':hi<0?'negative':'positive';
        assert.equal(row.loo_sign,sign);
        counts[sign]++;
        assert.equal(+row.loo_span,r.loo_max-r.loo_min);
        assert.equal(+row.max_abs_shift,Math.max(r.loo_max-r.rho,r.rho-r.loo_min));
        assert.deepEqual([row.study,row.assembly,row.scientific_status,+row.donors,+row.nuclei,+row.tests,row.source_sha256,+row.zero_tolerance],
            ['GSE312129','GRCh38','HOLD',14,39493,637,hash,1e-12]);
    }
    assert.equal(byID.size,0);
    assert.deepEqual(counts,{positive:379,negative:90,touches:2,crosses:166});
}
async function run(browser,width){
    const p=await browser.newPage({viewport:{width,height:920},isMobile:width<600,hasTouch:width<600,locale:'en-US'});
    p.setDefaultTimeout(stage?9000:125000);
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    const section=p.locator('#research-paired-catalog');
    const button=name=>section.getByRole('button',{name,exact:true});
    const input=label=>section.getByRole(label==='Candidate element'?'searchbox':'combobox',{name:label,exact:true});
    const current=section.locator('button[aria-current=true]');
    const detail=section.locator('.research-pair-detail');
    const ring=p.locator('.multisaid-loading__ring');
    const idle=()=>ring.waitFor({state:'hidden'});
    const focused=async loc=>assert.ok(await loc.evaluate(e=>document.activeElement===e));
    let fault='wait',release,doc;
    const hold=new Promise(resolve=>{release=resolve});
    if(stage){
        doc=fs.readFileSync(source);
        await p.route('**/*',async r=>{
            const u=new URL(r.request().url());
            if(u.origin!==base||r.request().method()!=='GET')return r.abort();
            if(u.pathname===panel){
                if(fault==='wait'){await hold;return r.abort().catch(()=>{})}
                if(fault==='fail')return r.fulfill({status:503,body:'Unavailable'});
                if(fault==='corrupt'){
                    const data=JSON.parse(doc);
                    data.rows[0].loo_min=-.33;
                    return r.fulfill({json:data});
                }
                return r.fulfill({body:doc,contentType:'application/json'});
            }
            const file=path.join(stage,u.pathname+(u.pathname.endsWith('/')?'index.html':''));
            return fs.existsSync(file)?r.fulfill({path:file}):r.abort();
        });
    }
    async function download(){
        const [d]=await Promise.all([p.waitForEvent('download'),button('Download filtered TSV').click()]);
        const [keys,...lines]=fs.readFileSync(await d.path(),'utf8').trim().split(/\r?\n/).map(s=>s.split('\t'));
        return lines.map(row=>Object.fromEntries(keys.map((name,i)=>[name,row[i]])));
    }
    try{
        if(stage){
            await p.goto(base+'/cross-omics/research/?mode=shared-program',{waitUntil:'domcontentloaded'});
            const tab=p.locator('[data-research-mode=rna-atac]');
            await tab.focus();await tab.press('Enter');await ring.waitFor();await focused(tab);
            assert.ok(await ring.evaluate(el=>{const b=el.getBoundingClientRect();return Math.abs(b.x+b.width/2-innerWidth/2)<2&&Math.abs(b.y+b.height/2-innerHeight/2)<2}));
            await p.locator('[data-research-mode=shared-program]').click();
            await idle();release();
            fault='fail';await tab.click();
            const retry=button('Try again');await retry.waitFor();await idle();
            assert.match(await section.innerText(),/503/);
            fault='corrupt';await retry.focus();await retry.press('Enter');
            await section.getByText(/checksum/).waitFor();await idle();await focused(retry);
            fault='';await retry.press('Enter');await input('Panel gene').waitFor();await focused(input('Panel gene'));
        }else{
            const [response]=await Promise.all([p.waitForResponse(r=>r.url()===base+panel),p.goto(url,{waitUntil:'domcontentloaded'})]);
            assert.ok(response.ok());doc=await response.body();
        }
        assert.equal(createHash('sha256').update(doc).digest('hex'),hash);
        await detail.waitFor();await idle();
        await p.evaluate(()=>document.fonts.ready);
        const layout=await section.evaluate(e=>[document.documentElement.scrollWidth,getComputedStyle(e.querySelector('select')).fontFamily,
            getComputedStyle(e.querySelector('label')).fontWeight,getComputedStyle(e.querySelector('button')).fontWeight]);
        console.log(width,layout);
        assert.ok(layout[0]<=width+1);assert.match(layout[1],/Inter Variable/);assert.deepEqual(layout.slice(2),['300','200']);
        assert.match(await section.innerText(),/637 of 637.*12 pass FDR.*166 cross zero.*2 reach zero/);
        const all=await download();
        verify(all,JSON.parse(doc).rows);
        console.log('PASS',width,'all 637 ranges, independent BH family, shifts, signs and provenance');
        const sign=input('Leave-one-out sign'),order=input('Order by'),evidence=input('Evidence');
        await sign.selectOption('touches');
        assert.deepEqual((await download()).map(r=>r.region).sort(),['EH38E1612693','EH38E3229896']);
        await evidence.selectOption('passed');
        assert.ok(await button('Download filtered TSV').isDisabled());assert.equal(await detail.count(),0);
        await sign.selectOption('positive');
        const hits=await download();assert.equal(hits.length,12);assert.ok(hits.every(x=>+x.fdr<.05));
        await button('Reset filters').click();await order.selectOption('span');
        await sign.selectOption('crosses');
        const crossing=await download();
        assert.equal(crossing.length,166);
        assert.ok(crossing.every((x,i)=>x.loo_sign==='crosses'&&(!i||+x.loo_span<=+crossing[i-1].loo_span)));
        assert.equal(crossing[0].region,'EH38E3786433');
        const point=crossing[1];
        const canvas=section.locator('canvas');
        await canvas.evaluate((e,x)=>{
            const b=e.getBoundingClientRect();
            e.dispatchEvent(new MouseEvent('click',{bubbles:true,
                clientX:b.left+50+(+x.distance_tss+50000)*(e.clientWidth-78)/100000,
                clientY:b.top+18+(1-x.rho)*(e.clientHeight-68)/2}));
        },point);
        assert.equal(await current.textContent(),point.region);
        await button('Next pair').press('Home');
        const jump=detail.getByText('View cCRE in genome browser');
        const target=new URL(await jump.getAttribute('href'),base);
        assert.deepEqual(['genes','assembly','chrom','start','end'].map(key=>target.searchParams.get(key)),
            ['COL1A2','GRCh38','chr7','94396746','94396903']);
        assert.equal(target.hash,'#integration');
        await section.locator('.research-paired-plot').evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
        if(out)await p.screenshot({path:path.join(out,'ranges-'+(stage?'stage':'live')+width+'.png')});
        const next=button('Next pair');
        await next.focus();await next.press('End');await focused(next);
        assert.equal(await current.textContent(),crossing.at(-1).region);
        assert.equal(new URL(p.url()).searchParams.get('pairSelected'),crossing.at(-1).region);
        assert.equal(await section.locator('tbody tr').count(),6);
        await next.press('ArrowLeft');assert.equal(await current.textContent(),crossing.at(-2).region);
        if(stage||width===390){
            await p.reload({waitUntil:'domcontentloaded'});await detail.waitFor();await idle();
            assert.equal(await current.textContent(),crossing.at(-2).region);
            assert.equal(await order.inputValue(),'span');assert.equal(await sign.inputValue(),'crosses');
        }
        await next.press('Home');await next.press('ArrowRight');assert.equal(await current.textContent(),crossing[1].region);
        await button('Next').click();
        const item=section.locator('tbody button').first();
        await item.click();assert.equal(await current.textContent(),crossing[40].region);
        assert.ok((await detail.innerText()).includes(crossing[40].region));
        await button('Reset filters').click();await input('Candidate element').fill('eh38e3786433');
        assert.equal((await download()).length,1);
        await input('Panel gene').selectOption('KRT5');
        assert.equal(await detail.count(),0);
        await button('Reset filters').click();await order.selectOption('shift');
        const shifts=await download();
        assert.ok(shifts.every((x,i)=>!i||+x.max_abs_shift<=+shifts[i-1].max_abs_shift));
        await order.selectOption('distance');
        const distances=await download();
        assert.ok(distances.every((x,i)=>!i||Math.abs(x.distance_tss)>=Math.abs(distances[i-1].distance_tss)));
        assert.deepEqual(errors,[]);
        console.log('PASS',width,'zero tolerance, filters, sorting, selection, URL, keyboard, pagination and genome link');
    }catch(e){
        console.error(errors,(await section.allTextContents()).join('').slice(-320));
        throw e;
    }finally{release();await p.close()}
}
(async()=>{
    const b=await chromium.launch({executablePath:process.env.CHROME_PATH});
    try{for(const w of process.argv.length>2?process.argv.slice(2).map(Number):[1440,390,320])await run(b,w)}
    finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
