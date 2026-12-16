// MOTIF_COHORT points to the synthetic files from motif_cohort_fixture.py.
'use strict';
const {chromium}=require('playwright-core');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const stage=process.argv[2],base='https://skin-multisaid.com',out=process.env.QA_DIR;
const local=name=>path.join(process.env.MOTIF_COHORT,name);
const gold=JSON.parse(fs.readFileSync(local('expected.json'),'utf8'));
function near(v,x) {assert(v!==''&&Math.abs(+v-x)<1e-11,v+' != '+x);}
function verify(rows,kind,design,reverse) {
    const seen=new Set(),ref=gold[design],paired=design==='paired';
    const idx=(id,g)=>+id.slice(1)+(paired&&g==='B'?4:0);
    const a=reverse?'B':'A',b=reverse?'A':'B';
    for (const [origin,assembly,method,motif,n,offset,...v] of rows) {
        assert.deepEqual([origin,assembly,method,n],['Local BigWigs','Synthetic',design,'6']);
        const m=gold.names.indexOf(motif),j=+offset+60;
        assert(m>=0&&Number.isInteger(j)&&j>=0&&j<=120);
        const scores=gold.scores.map(s=>s[m][j]);
        if (kind==='donor') {
            const d=idx(v[0],v[1]);
            assert.equal(v[1],d<4?'A':'B');
            near(v[2],gold.signal[d][m][j]);near(v[3],scores[d]);
        } else if (kind==='changes') {
            assert.deepEqual(v.slice(1,3),[a,b]);
            const l=scores[idx(v[0],a)],r=scores[idx(v[0],b)];
            near(v[3],l);near(v[4],r);near(v[5],r-l);
        } else {
            assert.deepEqual(v.slice(0,4),[a,b,'4','4']);
            const mean=g=>scores.slice(g==='A'?0:4,g==='A'?4:8).reduce((s,x)=>s+x,0)/4;
            near(v[4],mean(a));near(v[5],mean(b));near(v[6],mean(b)-mean(a));
            near(v[7],ref.p[m][j]);near(v[8],ref.adjusted[m][j]);
            assert.deepEqual(v.slice(9),['exact',String(ref.n),'NA']);
        }
        const key=[motif,j,...v.slice(0,kind==='donor'?2:1)].join('/');
        assert(!seen.has(key));seen.add(key);
    }
    assert.equal(seen.size,363*(kind==='donor'?8:kind==='changes'?4:1));
}
async function check(browser) {
    const page=await browser.newPage({viewport:{width:1440,height:960},acceptDownloads:true});
    const errors=[],requests=[];
    page.on('pageerror',e=>errors.push(e.message));
    if(stage)await page.route('**/*',route=>{
        const u=new URL(route.request().url()),f=path.join(stage,u.pathname,u.pathname.endsWith('/')?'index.html':'');
        if(u.origin===base&&fs.existsSync(f)&&fs.statSync(f).isFile())return route.fulfill({path:f});
        return route.abort();
    });
    await page.goto(base+'/assays/accessibility/?analysis=local&footprint=motifs#differential-footprints',{timeout:240000});
    await page.evaluate(()=>document.fonts.ready);
    const p=page.locator('#differential-footprints'),status=p.getByRole('status');
    const btn=name=>p.getByRole('button',{name,exact:true});
    const select=name=>p.getByRole('combobox',{name,exact:true});
    const field=name=>p.getByLabel(name,{exact:true});
    const loading=page.locator('.multisaid-loading'),idle=()=>loading.waitFor({state:'hidden',timeout:90000});
    const run=btn('Compare groups'),demo=btn('Try synthetic cohort'),slider=p.getByRole('slider');
    const start=async()=>{await run.click();await idle();};
    const download=async name=>{
        await page.waitForTimeout(300);
        const [dl]=await Promise.all([page.waitForEvent('download'),btn(name).click()]);
        await idle();
        return fs.readFileSync(await dl.path(),'utf8').trimEnd().split('\n').slice(1).map(x=>x.split('\t'));
    };
    await idle();await page.context().setOffline(true);
    page.on('request',r=>{if(/^https?:/.test(r.url())) requests.push(r.url());});
    assert.equal(await select('Input format').inputValue(),'motifs');
    assert(await field('Chromosome').isHidden());
    await demo.focus();await demo.press('Enter');await idle();
    assert(await demo.evaluate(e=>e===document.activeElement));
    assert.match(await status.innerText(),/48 sites .*2 motifs.*924 exact/);
    await select('Inspect motif').selectOption('1');
    await slider.press('Home');await slider.press('ArrowRight');
    assert.match(await slider.getAttribute('aria-valuetext'),/Offset \(bp\) -59/);
    const bed=field('Shared motif sites (BED6)'),flank=field('Flank (bp)');
    const A=field('Group A BigWigs'),B=field('Group B BigWigs');
    await select('Assembly').selectOption('Synthetic');
    await field('Group A name').fill('A');await field('Group B name').fill('B');
    await bed.setInputFiles(local('sites.bed'));
    const track=(d,paired,src='T'+d)=>({
        name:'D'+(paired?d%4+'__'+(d<4?'A':'B'):d)+'.bw',mimeType:'application/octet-stream',buffer:fs.readFileSync(local(src+'.bw'))
    });
    for(const mode of ['independent','paired']) {
        const paired=mode==='paired';
        await select('Study design').selectOption(mode);
        await A.setInputFiles([2,3,0,1].map(d=>track(d,paired)));
        await B.setInputFiles([5,4,6,7].map(d=>track(d,paired)));
        await start();
        assert(await slider.isVisible(),await status.innerText());
        await select('Inspect motif').selectOption('2');
        verify(await download('Export donor scores TSV'),'donor',mode,false);
        for (const reverse of [false,true]) {
            await select('Difference').selectOption(reverse?'1':'0');
            verify(await download('Export comparison TSV'),'comparison',mode,reverse);
            if (paired) verify(await download('Export paired changes TSV'),'changes',mode,reverse);
        }
        console.log('PASS',mode,'all 2904 donor means and signals, 363 exact tests across three motifs, both directions');
    }
    for(const width of [1440,390,320]) {
        await page.setViewportSize({width,height:960});
        await p.evaluate(e=>scrollTo({top:e.getBoundingClientRect().top+scrollY-80,behavior:'instant'}));
        await page.waitForTimeout(250);
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        await select('Inspect motif').evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
        await page.waitForTimeout(250);
        assert.equal(await run.evaluate(e=>getComputedStyle(e).fontWeight),'200');
        assert.equal(await status.evaluate(e=>getComputedStyle(e).fontWeight),'300');
        if(out)await page.screenshot({path:path.join(out,(stage?'stage':'live')+width+'.png')});
    }
    for(const [bad,re] of [['gap',/Missing BigWig/],['short',/lengths differ/]]) {
        await B.setInputFiles([track(4,true,bad),...[5,6,7].map(d=>track(d,true))]);
        await start();
        assert.match(await status.innerText(),re);
        assert(await slider.isHidden());
    }
    await flank.fill('9');await start();assert.match(await status.innerText(),/10–200/);
    await flank.fill('60');
    const text=s=>bed.setInputFiles({name:'test.bed',mimeType:'text/plain',buffer:Buffer.from(s)});
    await text('chrA\t10\t20\tM\t0\t+\n');await start();assert.match(await status.innerText(),/context/);
    await text(Array.from({length:40},(_,i)=>'chrA\t600\t611\tM'+i+'\t0\t+').join('\n'));
    await start();assert.match(await status.innerText(),/4,096/);
    await bed.setInputFiles(local('sites.bed'));
    await B.setInputFiles([4,5,6,7].map(d=>track(d,true)));
    await page.evaluate(()=>{
        const read=Blob.prototype.arrayBuffer;
        Blob.prototype.arrayBuffer=async function(){await new Promise(r=>setTimeout(r,500));return read.call(this);};
    });
    await run.focus();await run.press('Enter');await loading.waitFor();
    const cancel=btn('Cancel comparison');
    assert(await cancel.evaluate(e=>e===document.activeElement));
    assert(await loading.evaluate(e=>{
        const r=e.getBoundingClientRect();
        return Math.abs(r.x+r.width/2-innerWidth/2)<2&&Math.abs(r.y+r.height/2-innerHeight/2)<2&&getComputedStyle(e).pointerEvents==='none';
    }));
    await cancel.click();await idle();await page.waitForTimeout(600);
    assert.match(await status.innerText(),/cancelled/);
    await run.click();await select('Input format').selectOption('tsv');await idle();
    assert(await slider.isHidden());
    await demo.click();await idle();assert.match(await status.innerText(),/8 matched pairs/);
    await btn('Clear cohort').click();
    assert.equal(await bed.inputValue(),'');
    assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
    console.log('PASS offline, keyboard, focus, widths, bad lengths, gaps, flank bounds, panel limit, cancellation and interval reuse');
}
(async()=>{
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
    try {await check(browser);}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
