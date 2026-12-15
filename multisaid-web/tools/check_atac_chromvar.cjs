// Run with playwright-core and CHROME_PATH. Pass a staging root to test a local build.
'use strict';
const {chromium}=require('playwright-core');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const stage=process.argv[2], base='https://skin-multisaid.com';
const address=base+'/assays/accessibility/?dataset=human%3AGSE312129%3AGSM9338143#motif-deviations';
async function check(browser) {
    const page=await browser.newPage({viewport:{width:1440,height:900},acceptDownloads:true,locale:'en-US'});
    page.setDefaultTimeout(150000);
    const errors=[], out=[];
    page.on('pageerror',e=>errors.push(e.message));
    if (stage) await page.route(base+'/**',route=>{
        const u=new URL(route.request().url());
        const file=path.join(stage,u.pathname,u.pathname.endsWith('/')?'index.html':'');
        if(fs.existsSync(file)&&fs.statSync(file).isFile()) return route.fulfill({path:file});
        return route.continue();
    });
    await page.goto(address,{waitUntil:'domcontentloaded'});
    const panel=page.locator('#motif-deviations');
    const btn=name=>panel.getByRole('button',{name,exact:true});
    const demo=btn('Try synthetic example'),run=btn('Calculate');
    const loading=page.locator('.multisaid-loading');
    const rows=panel.locator('tbody tr');
    const files=panel.locator('input[type=file]');
    const query=panel.getByPlaceholder('Cell ID');
    const select=panel.locator('select');
    const message=panel.locator('[role=status]').first();
    const wait=async()=>loading.waitFor({state:'hidden'});
    await demo.waitFor();
    await wait();
    await page.locator('a[href="#motif-deviations"]').first().click();
    assert.equal(await page.locator('#downstream-paired').count(),1);
    page.on('request',r=>{if(r.url().startsWith('http')) out.push([r.method(),r.url()]);});
    await page.context().setOffline(true);
    const get=async name=>{
        const event=page.waitForEvent('download');
        await btn(name).click();
        const download=await event;
        return download.path();
    };
    const result=async()=>fs.readFileSync(await get('Export filtered TSV'),'utf8').trim().split('\n')
        .slice(1).map(r=>r.split('\t'));
    const put=s=>files.setInputFiles({name:'user-motif.tsv',mimeType:'text/tab-separated-values',buffer:Buffer.from(s)});
    await panel.locator('summary').click();
    const example=await get('Download example TSV'), script=await get('Download R helper');
    const text=fs.readFileSync(example,'utf8');
    assert.equal(text.trim().split('\n').length,67);
    const expected=fs.readFileSync(path.join(__dirname,'../shared_web/assets/atac-samples.js'),'utf8')
        .split('function motifWriter() {')[1].split('String.raw'+String.fromCharCode(96))[1].split(String.fromCharCode(96))[0];
    assert.equal(fs.readFileSync(script,'utf8'),expected);
    const ref=path.join(path.dirname(example),'checked.tsv');
    require('node:child_process').execFileSync(process.env.RSCRIPT||'Rscript',
        ['--vanilla',path.join(__dirname,'check_chromvar_reference.R'),script,example,ref],{stdio:'inherit'});
    const reference=new Map(fs.readFileSync(ref,'utf8').trim().split('\n').slice(1).map(row=>{
        const [m,c,d,z]=row.split('\t');return [m+'-'+c,[d,z]];
    }));
    await panel.locator('summary').click();
    function verify(data,source,idx) {
        assert.equal(data.length,36);
        data.forEach(([type,motif,count,hits,id,z,d,observed,expected,depth,reason],i)=>{
            assert.equal(type,source);
            assert.equal(motif,['Demo-A','Demo-B','Demo-C'][idx]);
            assert.equal(count,'50');
            assert.equal(Number(hits),[16,16,12][idx]);
            assert.equal(id,'Cell'+String(i+1).padStart(2,'0'));
            const [rd,rz]=reference.get(motif+'-'+id);
            assert(Number(observed)>=0&&Number(expected)>0&&Number(depth)>0);
            if (rd==='NA') {
                assert.deepEqual([d,z,reason],['NA','NA','Expected below 1']);
            } else {
                assert.equal(reason,'Scored');
                assert(Math.abs(+z-rz)<1e-10&&Math.abs(+d-rd)<1e-10);
            }
        });
    }
    const expectedRanks=fs.readFileSync(ref+'.variability','utf8').trim().split('\n').slice(1).map(row=>{
        const [name,sd,mean]=row.split('\t');
        return {name,sd:Number(sd),mean:Number(mean)};
    }).sort((a,b)=>b.sd-a.sd);
    const ranking=panel.locator('.motif-ranking'),items=ranking.locator('.motif-rank');
    const rank=btn('Rank all motifs');
    async function rankNow() {
        await rank.click();
        await ranking.waitFor();
        await wait();
        assert(await btn('Hide ranking').evaluate(e=>document.activeElement===e));
    }
    const exportRanks=async()=>fs.readFileSync(await get('Export all motifs'),'utf8').trim()
        .split('\n').slice(1).map(row=>row.split('\t'));
    for (const width of [1440,390,320]) {
        await page.setViewportSize({width,height:900});
        await demo.click();await rows.first().waitFor();await wait();
        await rankNow();
        const data=await exportRanks();
        assert.equal(data.length,3);
        assert.equal(await items.count(),3);
        for (let j=0;j<3;j++) {
            const [source,name,order,sd,mean,n,missing,hits,draws]=data[j],expected=expectedRanks[j];
            assert.deepEqual([source,name,+order,+n,+missing,+hits,+draws],
                ['synthetic',expected.name,j+1,35,1,name==='Demo-C'?12:16,50]);
            assert(Math.abs(sd-expected.sd)<1e-10 && Math.abs(mean-expected.mean)<1e-10);
        }
        const layout=await items.first().evaluate(el=>[document.documentElement.scrollWidth,
            getComputedStyle(el).fontWeight,getComputedStyle(el).fontFamily,el.scrollWidth<=el.clientWidth]);
        assert.deepEqual(layout.slice(0,2),[width,'200']);assert(layout[3]);assert.match(layout[2],/Inter Variable/);
        await ranking.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
        if (process.env.QA_DIR) await page.screenshot({path:path.join(process.env.QA_DIR,(stage?'stage':'live')+width+'.png')});
        const chosen=items.nth(1);
        await chosen.focus();await chosen.press('Enter');await wait();
        assert(await chosen.evaluate(el=>el===document.activeElement && el.getAttribute('aria-pressed')==='true'));
        verify(await result(),'synthetic',['Demo-A','Demo-B','Demo-C'].indexOf(data[1][1]));
        await ranking.locator('input').fill('demo-b');
        assert.equal(await items.count(),1);assert.deepEqual(await exportRanks(),data);
        await ranking.locator('input').fill('missing');assert.equal(await items.count(),0);
        await btn('Hide ranking').click();await btn('Show ranking').click();
        await ranking.locator('input').fill('');assert.equal(await items.count(),3);
        await btn('Clear').click();assert.equal(await items.count(),0);
        console.log('PASS ranking vs native computeVariability at',width,layout);
    }
    // Identical incidences tie even across page boundaries.
    const names=Array.from({length:17},(_,i)=>i===16?'X'.repeat(150):'T'+i);
    const ties=text.replace(/^motifs\t.*$/m,'motifs\t'+names.join('\t'))
        .replace(/^(\d+\tPeak\d+\t)([^\t]+)/gm,(_,prefix,s)=>prefix+
            (s.split(',').includes('1')?names.map((_,i)=>i+1).join(','):'-'));
    await put(ties);await run.click();await rows.first().waitFor();await wait();
    await rankNow();
    const tied=await exportRanks();
    assert.deepEqual(tied.map(r=>r[1]),names);
    assert(tied.every(r=>r[0]==='local'&&r[2]==='1'));
    await btn('Next motifs').click();await btn('Next motifs').click();
    assert.equal(await items.count(),1);
    assert(await items.first().evaluate(el=>el.scrollWidth<=el.clientWidth && document.documentElement.scrollWidth===320));
    await btn('Previous motifs').click();assert.equal(await items.count(),8);
    await demo.click();await rows.first().waitFor();await wait();
    // Cancel before the first scoring slice. Controls and single-motif results remain active.
    await rank.focus();
    assert(await rank.evaluate(button=>{
        button.click();
        const spinner=document.querySelector('.multisaid-loading'),r=spinner.getBoundingClientRect();
        const visible=r.width>0 && Math.abs(r.x+r.width/2-innerWidth/2)<2&&Math.abs(r.y+r.height/2-innerHeight/2)<2;
        const ok=button===document.activeElement && button.textContent==='Cancel ranking' &&
            getComputedStyle(spinner).pointerEvents==='none';
        button.click();
        return ok && visible;
    }));
    await wait();await page.waitForTimeout(100);assert.equal(await items.count(),0);
    verify(await result(),'synthetic',0);
    await btn('Clear').click();
    console.log('PASS tie order, long names, paging and cancellation');
    for (const width of [1440,390,320]) {
        await page.setViewportSize({width,height:900});
        await demo.click();
        await rows.first().waitFor();await wait();
        assert.equal(await panel.locator('.motif-bars span').count(),24);
        const layout=await panel.evaluate(el=>[document.documentElement.scrollWidth,
            getComputedStyle(el.querySelector('button')).fontWeight,getComputedStyle(el.querySelector('h2')).fontWeight,
            getComputedStyle(el.querySelector('h2')).fontFamily]);
        console.log(width,layout);
        assert.equal(layout[0],width);
        assert.deepEqual(layout.slice(1,3),['200','300']);
        assert.match(layout[3],/Inter Variable/);
        await panel.evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));
        if(process.env.QA_DIR) await page.screenshot({path:path.join(process.env.QA_DIR,(stage?'stage':'live')+'-scores'+width+'.png')});
        for(let i=0;i<3;i++) {
            await select.first().selectOption(String(i));
            await wait();
            verify(await result(),'synthetic',i);
        }
        await select.nth(1).selectOption('na');
        const missing=await result();
        assert.equal(missing.length,1);
        assert.equal(missing[0][4],'Cell36');
        await query.fill('Cell01');
        assert.equal(await rows.count(),0);
        assert(await btn('Export filtered TSV').isDisabled());
        await btn('Clear').click();
        assert.equal(await rows.count(),0);
    }
    await put(text);
    await run.click();await rows.first().waitFor();await wait();
    verify(await result(),'local',0);
    await select.nth(2).selectOption('high');
    const sorted=await result();
    assert.equal(sorted[35][5],'NA');
    for(let i=1;i<35;i++)assert(+sorted[i][5]<=+sorted[i-1][5]);
    await btn('Next').click();assert.equal(await rows.count(),16);
    await btn('Previous').click();assert.equal(await rows.count(),20);
    await select.nth(1).selectOption('negative');
    const lower=await result();
    assert(lower.length>0 && lower.every(r=>+r[5]<0));
    for(const [bad,pattern] of [[text.replace('Cell02','Cell01'),/header/],[text.replace('Peak2\t','Peak1\t'),/peak ID/],
        [text.replace('Peak1\t1\t','Peak1\t1,1\t'),/Duplicate motif/],[text.replace(/Peak1\t1\t\d+/, 'Peak1\t1\t70'),/outside/],
        [text.replace(/\t1:\d+,/, '\t1:0,'),/index or count/],[text.split('\n').slice(0,4).join('\n'),/Missing peaks/]]) {
        assert.notEqual(bad,text);
        await put(bad);await run.click();await wait();
        assert.match(await message.innerText(),pattern);
        assert.equal(await rows.count(),0);
    }
    const constant='cells\tA\tB\nmotifs\tX\nindex\tpeak\tmotifs\tbackground\tfragments\n1\tP1\t1\t1,1\t1:2\n2\tP2\t1\t2,2\t2:2\n';
    await put(constant); await run.click();await rows.first().waitFor();await wait();
    await rankNow();
    assert.deepEqual(await exportRanks(),[['local','X','NA','NA','NA','0','2','2','2']]);
    const noVariation=await result();
    assert(noVariation.length===2 && noVariation.every(r=>r[5]==='NA'&&r[6]==='0'&&r[10]==='No background variation'));
    await page.evaluate(()=>{
        const read=Blob.prototype.arrayBuffer;
        Blob.prototype.arrayBuffer=async function(){await new Promise(r=>setTimeout(r,700));return read.call(this);};
    });
    await demo.focus();await demo.press('Enter');
    await loading.waitFor();
    assert(await loading.evaluate(e=>{
        const r=e.getBoundingClientRect();
        return Math.abs(r.x+r.width/2-innerWidth/2)<2&&Math.abs(r.y+r.height/2-innerHeight/2)<2&&getComputedStyle(e).pointerEvents==='none';
    }));
    assert(await demo.evaluate(e=>e===document.activeElement));
    await btn('Clear').click();await wait();await page.waitForTimeout(900);
    assert.equal(await rows.count(),0);assert.equal(await files.evaluate(e=>e.files.length),0);
    assert.deepEqual(out.filter(([method,url])=>method!=='GET'||url.includes('user-motif')||url.includes('Cell01')),[]);
    assert.deepEqual(errors,[]);
    console.log('Offline test requested paths',out.map(([,url])=>new URL(url).pathname));
    console.log('PASS native chromVAR scores, filters, downloads, malformed inputs, undefined Z and cancellation',out.length,'background requests');
}
(async()=>{
    const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
    try {await check(browser);} finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
