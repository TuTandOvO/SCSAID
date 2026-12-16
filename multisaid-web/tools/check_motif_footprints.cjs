// Generate MOTIF_FIXTURES with motif_footprint_fixture.py. Optional argument is the staged public root.
'use strict';
const {chromium}=require('playwright-core');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const stage=process.argv[2],base='https://skin-multisaid.com',dir=process.env.MOTIF_FIXTURES;
const fixture=name=>path.resolve(dir,name);
const sites=fs.readFileSync(fixture('sites.bed'),'utf8').trim().split('\n').map(s=>s.split('\t'));
const gold=JSON.parse(fs.readFileSync(fixture('expected.json'),'utf8'));
function check(rows,means,radius) {
    const width=radius*2+1,seen=new Set(),totals=new Map();
    assert.equal(rows.length,sites.length*width);
    for (const r of rows) {
        const [origin,assembly,flank,motif,line,chrom,a,b,strand,anchor,pos,offset,value,score]=r;
        const i=+line-1,j=+offset+200;
        assert.deepEqual([origin,assembly,+flank],['local','Synthetic',radius]);
        assert.deepEqual([chrom,a,b,motif,'.',strand],sites[i]);
        assert.equal(+anchor,gold[i][0]);
        assert.equal(+pos,+anchor+(strand==='+'?1:-1)*offset);
        assert(Number.isInteger(j)&&Math.abs(+offset)<=radius);
        assert.equal(+value,gold[i][1][j]);
        assert.equal(+score,gold[i][2][j]);
        const id=i+':'+j;
        assert(!seen.has(id));seen.add(id);
        const key=motif+':'+offset;
        if(!totals.has(key)) totals.set(key,[0,0,0]);
        const t=totals.get(key);t[0]++;t[1]+=+value;t[2]+=+score;
    }
    assert.equal(means.length,totals.size);
    for(const r of means) {
        const [origin,assembly,flank,motif,n,offset,value,score]=r;
        assert.deepEqual([origin,assembly,+flank],['local','Synthetic',radius]);
        const key=motif+':'+offset;
        const [count,v,s]=totals.get(key);totals.delete(key);
        assert.equal(+n,count);assert.equal(+value,v/count);assert.equal(+score,s/count);
    }
    assert.equal(totals.size,0);
    console.log('PASS',rows.length,'oriented site positions,',means.length,'means at radius',radius);
}
async function run(browser) {
    const page=await browser.newPage({viewport:{width:1440,height:900},acceptDownloads:true});
    const errors=[],requests=[];
    page.on('pageerror',e=>errors.push(e.message));
    if(stage) await page.route('**/*',route=>{
        const u=new URL(route.request().url()),file=path.join(stage,u.pathname,u.pathname.endsWith('/')?'index.html':'');
        if(u.origin===base&&fs.existsSync(file)&&fs.statSync(file).isFile()) return route.fulfill({path:file});
        return route.abort();
    });
    await page.goto(base+'/assays/accessibility/?analysis=local#motif-footprints',{timeout:240000});
    await page.evaluate(()=>document.fonts.ready);
    await page.context().setOffline(true);
    page.on('request',r=>{if(/^https?:/.test(r.url())) requests.push(r.url());});
    const p=page.locator('#motif-footprints'),msg=p.getByRole('status');
    const btn=name=>p.getByRole('button',{name,exact:true});
    const label=name=>p.getByLabel(name);
    const spinner=page.locator('.multisaid-loading'),idle=()=>spinner.waitFor({state:'hidden'});
    const start=btn('Profile sites'),demo=btn('Try synthetic example');
    const save=btn('Export profiles TSV');
    const download=async name=>{
        await page.waitForTimeout(300);
        const [file]=await Promise.all([page.waitForEvent('download'),btn(name).click()]);
        const result=fs.readFileSync(await file.path(),'utf8').trim().split('\n').slice(1).map(line=>line.split('\t'));
        await idle();
        return result;
    };
    const bed=label('Motif sites (BED6)'),track=label('Corrected BigWig');
    const upload=async s=>bed.setInputFiles({name:'test.bed',buffer:Buffer.from(s),mimeType:'text/plain'});
    const radius=label('Flank (bp)'),offset=label('Offset from center');
    await demo.focus();await demo.press('Enter');await idle();
    assert(await demo.evaluate(e=>e===document.activeElement));
    assert.match(await msg.innerText(),/48 of 48/);
    for(const width of [1440,390,320]) {
        await page.setViewportSize({width,height:900});
        await p.locator('figure').evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
        await page.waitForTimeout(350);
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        if(process.env.QA_DIR) await page.screenshot({path:path.join(process.env.QA_DIR,(stage?'stage':'live')+width+'.png')});
    }
    await offset.press('ArrowRight');assert.equal(await offset.inputValue(),'1');
    await label('Measure').selectOption('signal');
    await p.getByRole('combobox',{name:'Motif',exact:true}).selectOption('1');
    assert.equal(await label('Compare with').inputValue(),'0');
    await label('Inspect site').selectOption('1');
    assert.match(await p.locator('.atac-note').last().innerText(),/BED line 26/);
    await p.locator('.fp-heat').click({position:{x:2,y:1}});
    assert.equal(await label('Inspect site').inputValue(),'0');
    await btn('Clear').click();assert(await save.isHidden());
    await label('Assembly').selectOption('Synthetic');
    await track.setInputFiles(fixture('corrected.bw'));await bed.setInputFiles(fixture('sites.bed'));
    await start.focus();await start.press('Enter');await spinner.waitFor();
    const bounds=await spinner.boundingBox();
    assert(Math.abs(bounds.x+bounds.width/2-160)<3&&Math.abs(bounds.y+bounds.height/2-450)<3);
    assert(await btn('Cancel').evaluate(e=>e===document.activeElement&&e.textContent==='Cancel'&&!e.disabled));
    await btn('Cancel').evaluate(e=>e.click());await idle();
    assert.match(await msg.innerText(),/Cancelled/);
    for(const n of [10,60,200]) {
        await radius.fill(String(n));assert(await save.isHidden());
        await start.click();await idle();
        assert(await save.isVisible(),await msg.innerText());
        check(await download('Export site values TSV'),await download('Export profiles TSV'),n);
        await label('Inspect site').selectOption('55');
        assert.match(await p.locator('.fp-heat').getAttribute('aria-label'),/41–80/);
    }
    const local=JSON.parse(fs.readFileSync(fixture('library.json'),'utf8'));
    await radius.fill('60');await track.setInputFiles(fixture('library.bw'));
    await upload(local.map(r=>r.bed.join('\t')).join('\n'));
    await start.click();await idle();assert(await save.isVisible(),await msg.innerText());
    const native=await download('Export site values TSV');
    assert.equal(native.length,121*local.length);
    native.forEach((r,index)=>{
        const ref=local[Math.floor(index/121)];
        const j=ref.bed[5]==='+'?index%121:120-index%121;
        assert.equal(+r[10],ref.bed[1]+5-60+j);
        assert.equal(+r[12],ref.values[j]);
        assert.equal(+r[13],ref.scores[j]);
    });
    console.log('PASS',native.length,'site values and scores from native ATACorrect and ScoreBigwig');
    await track.setInputFiles(fixture('corrected.bw'));
    const valid='chrA\t800\t810\tTF1\t0\t+\n';
    await radius.fill('60');
    for (const [s,re] of [[valid+valid,/Repeated/],[valid.replace('TF1','=1'),/Invalid/],
        [valid.replace('+','.'),/Invalid/],[valid.replace('chrA','chrOther'),/Chromosome not found/],
        [valid.repeat(40000).replaceAll('TF1','X'.repeat(42)),/2 MiB/]]) {
        await upload(s);await start.click();await idle();
        assert.match(await msg.innerText(),re);assert(await save.isHidden());
    }
    await track.setInputFiles(fixture('gap.bw'));
    await upload(valid+'chrA\t495\t506\tTF1\t0\t-\n');
    await start.click();await idle();assert.match(await msg.innerText(),/Missing BigWig signal/);
    await label('Skip sites').check();await start.click();await idle();
    assert.match(await msg.innerText(),/1 of 2/);
    const excluded=await download('Export exclusions TSV');
    assert.equal(excluded.length,1);assert.equal(excluded[0][4],'2');
    assert((await download('Export profiles TSV')).every(r=>+r[6]===0&&+r[7]===0));
    await btn('Clear').click();assert(await save.isHidden());
    assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
    console.log('PASS offline, keyboard, heatmap, focus, centered spinner, cancellation, malformed input, signal gaps and measured zeros');
}
(async()=>{
    const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
    try {await run(browser);} finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
