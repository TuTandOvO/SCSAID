// PAIRED_DATA points to the verified pilot files. PAIRED_EXPECTED is from paired_reference.py.
'use strict';
const {chromium}=require('playwright-core');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const stage=process.argv[2],base='https://skin-multisaid.com',out=process.env.QA_DIR;
const file=path.join(process.env.PAIRED_DATA,'donor-values.tsv.gz');
const pilot='/data/20261204-atac-downstream-v1/paired/GSE312129/donor-values.tsv.gz';
const gold=JSON.parse(fs.readFileSync(process.env.PAIRED_EXPECTED,'utf8'));
const ref=new Map(gold.map(r=>[r.gene+'/'+r.region,r]));
const close=(v,x)=>assert(v!==''&&Math.abs(Number(v)-Number(x))<1e-12,v+' vs '+x);
function verify(rows,origin) {
    assert.equal(rows.length,357);
    const seen=new Set();
    for (const [source,g,r,n,rho,p,q,lo,hi,count,stable,family,b,seed] of rows) {
        const key=g+'/'+r,a=ref.get(key);
        assert(a&&!seen.has(key));seen.add(key);
        assert.deepEqual([source,n,count,family,b,seed],[origin,'14',a.loo_count,'357','9999','20261203']);
        close(rho,a.rho);close(p,a.p);close(q,a.fdr);close(lo,a.loo_min);close(hi,a.loo_max);
        assert.equal(stable,Math.abs(a.rho)>1e-12&&Object.values(a.omissions).every(v=>Math.abs(v)>1e-12&&v*a.rho>0)?'yes':'no');
    }
}
async function check(browser) {
    const page=await browser.newPage({viewport:{width:1440,height:960},acceptDownloads:true});
    const errors=[],calls=[];
    page.on('pageerror',err=>errors.push(err.message));
    let tamper=false;
    if(stage)await page.route('**/*',r=>{
        const u=new URL(r.request().url()),f=path.join(stage,u.pathname,u.pathname.endsWith('/')?'index.html':'');
        if(u.origin===base&&u.pathname===pilot)return tamper?r.fulfill({body:'corrupt'}):r.fulfill({path:file});
        if(u.origin===base&&fs.existsSync(f)&&fs.statSync(f).isFile())return r.fulfill({path:f});
        return r.abort();
    });
    await page.goto(base+'/assays/accessibility/?analysis=local#paired-counts',{timeout:240000});
    await page.evaluate(()=>document.fonts.ready);
    const panel=page.locator('#paired-counts'),input=panel.getByLabel('Paired counts TSV');
    const msg=panel.getByRole('status').first(),btn=name=>panel.getByRole('button',{name,exact:true});
    const field=name=>panel.getByRole('combobox',{name,exact:true});
    const spin=page.locator('.multisaid-loading'),idle=()=>spin.waitFor({state:'hidden',timeout:90000});
    const pilotButton=btn('Run published pilot'),test=btn('Test pairs');
    const read=async name=>{
        await page.waitForTimeout(270);
        const [dl]=await Promise.all([page.waitForEvent('download'),btn(name).click()]);
        await idle();return fs.readFileSync(await dl.path(),'utf8').trimEnd().split('\n');
    };
    const download=async name=>(await read(name)).slice(1).map(s=>s.split('\t'));
    await idle();
    page.on('request',r=>{if(/^https?:/.test(r.url())) calls.push([r.method(),r.url()]);});
    if(stage) {
        tamper=true;await pilotButton.click();await idle();
        assert.match(await msg.innerText(),/differ from the verified/);tamper=false;calls.length=0;
    }
    await pilotButton.focus();await pilotButton.press('Enter');await idle();
    assert.match(await msg.innerText(),/GSE312129 pilot .*14 donors .*357 tested .*0 excluded .*17 at FDR/);
    assert(await pilotButton.evaluate(e=>e===document.activeElement));
    assert.deepEqual(calls,[['GET',base+pilot]]);
    await page.context().setOffline(true);calls.length=0;
    verify(await download('Export results TSV'),'pilot');
    const omissions=await download('Export donor omissions TSV'),seen=new Set();
    assert.equal(omissions.length,4998);
    for(const [origin,g,r,id,cond,cells,umi,cuts,rdepth,adepth,rna,atac,rho] of omissions) {
        const key=g+'/'+r+'/'+id;
        assert(!seen.has(key)&&origin==='pilot'&&+cells>0&&cond);seen.add(key);
        close(rna,Math.log1p(1e6*umi/rdepth));close(atac,Math.log1p(1e6*cuts/adepth));
        close(rho,ref.get(g+'/'+r).omissions[id]);
    }
    await field('Filter pairs').selectOption('fdr');
    const passing=await download('Export results TSV');assert.equal(passing.length,17);
    for (const r of passing) {assert(+r[6]<.05);close(r[6],ref.get(r[1]+'/'+r[2]).fdr);}
    await field('Gene').selectOption('KRT14');
    assert.equal(await field('Gene and region').locator('option').count(),1);
    await field('Inspect donor').selectOption('3');
    await field('Plot values').selectOption('log');
    assert.match(await panel.locator('figcaption').innerText(),/Log counts per million/);
    assert.match(await panel.getByRole('img').getAttribute('aria-label'),/SSc4/);
    console.log('PASS 357 tests and BH, 4998 normalized values and donor omissions, 17 filtered rows, public checksum and request scope');
    for(const width of [1440,390,320]) {
        await page.setViewportSize({width,height:960});
        await panel.locator('figure').evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
        await page.waitForTimeout(250);
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        assert.equal(await test.evaluate(e=>getComputedStyle(e).fontWeight),'200');
        assert.equal(await msg.evaluate(e=>getComputedStyle(e).fontWeight),'300');
        assert(await panel.locator('canvas').evaluate(e=>e.width===e.clientWidth*2&&e.width>300));
        if(out)await page.screenshot({path:path.join(out,(stage?'stage':'live')+width+'.png')});
    }
    if (process.env.PAIRED_RERUN) {
        const expected=JSON.parse(fs.readFileSync(process.env.PAIRED_RERUN,'utf8'));
        const box=panel.locator('.paired-rerun'),action=btn('Rerun without donor');
        const omit=field('Donor to omit'),mode=field('Comparison filter');
        await box.locator('summary').press('Enter');
        assert(await action.evaluate(e=>{
            e.focus();e.click();
            const spinner=document.querySelector('.multisaid-loading'),r=spinner.getBoundingClientRect();
            const ok=e.textContent==='Cancel rerun'&&e===document.activeElement&&getComputedStyle(spinner).pointerEvents==='none'&&
                Math.abs(r.x+r.width/2-innerWidth/2)<2&&Math.abs(r.y+r.height/2-innerHeight/2)<2;
            e.click();return ok;
        }));
        await idle();assert.match(await box.innerText(),/Rerun cancelled/);
        let tests=0;
        for (const [id,answers] of Object.entries(expected)) {
            await omit.selectOption(id);
            await action.focus();await action.press('Enter');await idle();
            assert(await action.evaluate(e=>e===document.activeElement));
            assert((await box.innerText()).includes('Without '+id+' · 13 donors'));
            const seen=new Set();
            const all=await download('Export comparison TSV');
            assert.equal(all.length,357);
            for(const [src,g,r,d,cond,n,k,before,after,r0,r1,delta,p0,p1,f0,f1,change,x,y,b,seed] of all) {
                const key=g+'/'+r,initial=ref.get(key),v=answers[key];
                assert(!seen.has(key)&&v&&initial);seen.add(key);
                assert.deepEqual([src,d,n,k,before,after,x,y,b,seed],['pilot',id,'14','13','357','357','NA','NA','9999','20261203']);
                assert.equal(cond,id.startsWith('HC')?'HC':'SSc');
                close(r0,initial.rho);close(r1,v[0]);close(delta,v[0]-initial.rho);
                close(p0,initial.p);close(p1,v[1]);close(f0,initial.fdr);close(f1,v[2]);
                assert.equal(change,initial.fdr<.05?(v[2]<.05?'Below in both':'Below only before'):
                    (v[2]<.05?'Below only after':'Neither below'));
                tests++;
            }
            if (id==='HC3') {
                const crossed=all.filter(r=>(+r[14]<.05)!==(+r[15]<.05));
                assert(crossed.length);
                await mode.selectOption('cross');
                assert.deepEqual(await download('Export comparison TSV'),crossed);
                await field('Compare pair').selectOption(String(crossed.length-1));
                assert.equal(await box.locator('tbody tr').count(),5);
                await mode.selectOption('lost');
                assert(await btn('Export comparison TSV').isDisabled());
                assert.equal(await box.locator('table').count(),0);
                await mode.selectOption('all');
                for (const width of [1440,390,320]) {
                    await page.setViewportSize({width,height:960});
                    await box.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
                    await page.waitForTimeout(280);
                    assert(await box.evaluate(e=>e.scrollWidth<=e.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth&&
                        [...e.querySelectorAll('th,td')].every(c=>+getComputedStyle(c).fontWeight<=300)));
                    if(out)await page.screenshot({path:path.join(out,(stage?'stage':'live')+'rerun'+width+'.png')});
                }
            }
        }
        assert.equal(tests,4998);assert.equal(await field('Gene').inputValue(),'KRT14');
        assert.equal(await field('Filter pairs').inputValue(),'fdr');
        assert.equal((await download('Export results TSV')).length,1);
        await action.evaluate(e=>e.click());await omit.selectOption('HC2');await idle();
        assert(await btn('Export comparison TSV').isHidden());
        assert.deepEqual(calls,[]);
        console.log('PASS 4998 full reruns, adjusted P values, filters, exports, cancellation and unchanged main results');
    }
    await input.setInputFiles(file);await test.click();await idle();
    verify(await download('Export results TSV'),'local');
    await panel.getByText('Input format and statistical test',{exact:true}).click();
    const lines=await read('Download example TSV');
    await panel.getByText('Input format and statistical test',{exact:true}).click();
    const upload=async rows=>{
        await input.setInputFiles({name:'local.tsv',mimeType:'text/plain',buffer:Buffer.from(rows.join('\n'))});
        await test.click();await idle();
    };
    await upload(lines);assert.match(await msg.innerText(),/12 tested/);
    await upload([...lines,lines[1]]);assert.match(await msg.innerText(),/Duplicate/);
    await upload(lines.slice(0,-1));assert.match(await msg.innerText(),/per donor/);
    assert(await btn('Export results TSV').isHidden());
    const constant=lines.map((s,i)=>i?s.split('\t').map((v,j)=>j===6?'0':v).join('\t'):s);
    await upload(constant);assert.match(await msg.innerText(),/0 tested .*12 excluded/);
    assert.equal((await download('Export exclusions TSV')).length,12);
    const box=panel.locator('.paired-rerun'),repeat=btn('Rerun without donor');
    const compact=[lines[0]];
    for(let i=1;i<=10;i++)for(const [region,cuts] of [['Keep',i],['Rare',i<=8?i:0],['Ties',i===1?2:1]])
        compact.push(['G',region,'D'+i,'A',50,i,cuts,1000,1000].join('\t'));
    await upload(compact);
    await box.locator('summary').press('Enter');await repeat.click();await idle();
    await field('Comparison filter').selectOption('lost');
    assert.match(await box.innerText(),/2 of 3 input pairs/);
    const dropped=await download('Export comparison TSV');
    assert.equal(dropped.length,2);
    assert(dropped.every(r=>r[7]==='3'&&r[8]==='1'&&r[10]==='NA'&&r[16]==='No longer eligible'));
    await upload(compact.slice(0,25));
    await box.locator('summary').press('Enter');await repeat.click();await idle();
    assert.match(await box.innerText(),/eight donors must remain/);
    assert(await btn('Export comparison TSV').isHidden());
    assert.equal((await download('Export results TSV')).length,3);
    console.log('PASS changed eligibility, filtered exclusions, invalid donor omission and preserved original results');
    await input.setInputFiles(file);
    assert(await test.evaluate(e=>{
        e.focus();e.click();
        const sp=document.querySelector('.multisaid-loading'),r=sp.getBoundingClientRect();
        const ok=e===document.activeElement&&e.textContent==='Cancel analysis'&&getComputedStyle(sp).pointerEvents==='none'&&
            Math.abs(r.x+r.width/2-innerWidth/2)<2&&Math.abs(r.y+r.height/2-innerHeight/2)<2;
        e.click();return ok;
    }));
    await idle();await page.waitForTimeout(300);
    assert.match(await msg.innerText(),/cancelled/);
    await test.click();await spin.waitFor();await btn('Clear').click();await idle();
    assert.equal(await input.inputValue(),'');assert(await panel.locator('figure').isHidden());
    assert.deepEqual(calls,[]);assert.deepEqual(errors,[]);
    console.log('PASS gzip and TSV offline, bad coverage, duplicates, exclusions, reset, keyboard, focus, cancellation and responsive plot');
}
(async()=>{
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
    try {await check(browser);}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
