// Pass a local staging root or omit it for the public page. No study data are used.
'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {chromium}=require('playwright-core');
const stage=process.argv[2],base='https://skin-multisaid.com',output=process.env.QA_DIR;
const source=fs.readFileSync(path.join(__dirname,'../shared_web/assets/atac-samples.js'),'utf8');
const {motifExample,motifWriter}=Function(source.slice(source.indexOf('function motifExample('),
    source.indexOf('function motifCalculator('))+';return {motifExample,motifWriter};')();
const parse=text=>text.trim().split('\n').slice(1).map(line=>line.split('\t'));
function native(tmp,second) {
    const helper=path.join(tmp,'write.R'),lib=path.join(tmp,'lib.tsv'),scores=path.join(tmp,'native.tsv');
    fs.writeFileSync(helper,motifWriter());
    fs.writeFileSync(lib,motifExample(second));
    execFileSync(process.env.RSCRIPT||'Rscript',['--vanilla',path.join(__dirname,'check_chromvar_reference.R'),helper,lib,scores],{stdio:'inherit'});
    const rows=parse(fs.readFileSync(scores+'.variability','utf8')).sort((a,b)=>b[1]-a[1]);
    return new Map(rows.map(([name,sd,mean],i)=>[name,{sd:+sd,mean:+mean,rank:i+1}]));
}
async function check(browser,tmp) {
    const nativeA=native(tmp,false),nativeB=native(tmp,true);
    const page=await browser.newPage({acceptDownloads:true,locale:'en-US'});
    const errors=[],requests=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',r=>{if (['fetch','xhr'].includes(r.resourceType())) requests.push(r.url());});
    if (stage) await page.route(base+'/**',r=>{
        const u=new URL(r.request().url());
        const f=path.join(stage,u.pathname,u.pathname.endsWith('/')?'index.html':'');
        if(fs.existsSync(f)&&fs.statSync(f).isFile()) return r.fulfill({path:f});
        return r.abort('internetdisconnected');
    });
    await page.goto(base+'/assays/accessibility/?analysis=local#motif-deviations',{timeout:240000});
    await page.context().setOffline(true);
    const panel=page.locator('#motif-deviations'),loading=page.locator('.multisaid-loading');
    const idle=()=>loading.waitFor({state:'hidden'});
    const button=name=>panel.getByRole('button',{name,exact:true});
    const press=async name=>{const b=button(name);await b.focus();await b.press('Enter');await idle();};
    const pair=panel.locator('.motif-pair'),items=pair.locator('.motif-comparison-row');
    const file=panel.locator('input[type=file]');
    const load=async text=>{
        await file.setInputFiles({name:'input.tsv',mimeType:'text/plain',buffer:Buffer.from(text)});
        await press('Calculate');
        await panel.locator('tbody tr').first().waitFor();
    };
    const rank=async()=>{
        await press('Rank all motifs');await button('Hide ranking').waitFor();
        assert(await button('Hide ranking').evaluate(el=>el===document.activeElement));
    };
    const result=async()=>{
        const [dl]=await Promise.all([page.waitForEvent('download'),press('Export comparison TSV')]);
        return parse(fs.readFileSync(await dl.path(),'utf8'));
    };
    const begin=async()=>{
        await press('Try synthetic example');
        await rank();await press('Save as reference');
        assert.match(await pair.innerText(),/Synthetic example A/);
        await press('Try second example');
        assert(await button('Try second example').evaluate(el=>el===document.activeElement));
        assert.equal(await items.count(),0);
    };
    await idle();
    for(const width of [1440,390,320]) {
        await page.setViewportSize({width,height:900});
        await begin();await rank();
        await items.first().waitFor();
        assert.equal(await items.count(),3);
        const data=await result();
        assert.equal(new Set(data.map(r=>r[1])).size,3);
        let last=Infinity;
        for(const [source,name,state,delta,draws,...stats] of data) {
            assert.deepEqual([source,state,+draws],['synthetic','Comparable',50]);
            const a=nativeA.get(name),b=nativeB.get(name);
            assert(Math.abs(+delta-b.sd+a.sd)<1e-10 && Math.abs(delta)<=last);
            last=Math.abs(delta);
            for(const [i,n] of [a,b].entries()) {
                const [sd,rnk,mean,cells,na,hits]=stats.slice(i*6,i*6+6);
                assert.deepEqual([+rnk,+cells,+na,+hits],[n.rank,35,1,name==='Demo-C'?12:16]);
                assert(Math.abs(sd-n.sd)<1e-10 && Math.abs(mean-n.mean)<1e-10);
            }
        }
        const layout=await pair.evaluate(el=>[document.documentElement.scrollWidth,el.scrollWidth<=el.clientWidth,
            getComputedStyle(el.querySelector('h4')).fontWeight,getComputedStyle(el.querySelector('button')).fontWeight,
            getComputedStyle(el.querySelector('button')).fontFamily]);
        assert.deepEqual(layout.slice(0,4),[width,true,'300','200']);assert.match(layout[4],/Inter Variable/);
        await pair.evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));
        if(output) await page.screenshot({path:path.join(output,(stage?'stage':'live')+width+'.png')});
        const query=pair.getByLabel('Find comparison');
        await query.fill('demo-c');assert.equal(await items.count(),1);assert.deepEqual(await result(),data);
        await query.fill('none');assert.equal(await items.count(),0);
        await press('Remove reference');assert(await pair.isHidden());assert(await button('Save as reference').isVisible());
        await press('Clear');
        console.log('PASS',width,'native SD, mean, differences, ranks, coverage, keyboard, export, filter and reset');
    }
    await begin();
    assert(await button('Rank all motifs').evaluate(b=>{
        b.focus();b.click();
        const s=document.querySelector('.multisaid-loading'),rect=s.getBoundingClientRect();
        const ok=b===document.activeElement && b.textContent==='Cancel ranking' && getComputedStyle(s).pointerEvents==='none'
            && Math.abs(rect.x+rect.width/2-innerWidth/2)<2 && Math.abs(rect.y+rect.height/2-innerHeight/2)<2;
        b.click();return ok;
    }));
    await idle();await page.waitForTimeout(150);assert.equal(await items.count(),0);
    const a=motifExample().replace('Demo-A','Test-A');
    await load(a);await rank();
    assert.match(await pair.innerText(),/two local/);
    await press('Replace reference');
    await load(motifExample(true).replace('Demo-A','Test-B'));await rank();
    const local=await result();
    assert.equal(local.length,4);assert(local.every(row=>row[0]==='local'));
    assert.equal(local.find(r=>r[1]==='Test-A')[11],'Absent');
    assert.equal(local.find(r=>r[1]==='Test-B')[5],'Absent');
    await load(motifExample());await rank();assert.match(await pair.innerText(),/two local/);
    await press('Clear');assert(await pair.isHidden());
    assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
    console.log('PASS cancellation, provenance, local files, unmatched IDs, reset and offline execution');
}
(async()=>{
    const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'motif-pair-'));
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
    try {await check(browser,tmp);} finally {await browser.close();fs.rmSync(tmp,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
