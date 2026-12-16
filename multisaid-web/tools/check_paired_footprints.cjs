// Run with playwright-core, CHROME_PATH and FOOTPRINT_PYTHON. Optional argument is a staged web root.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {reference,matchedFixture}=require('./test_differential_footprints.cjs');
const base='https://skin-multisaid.com',stage=process.argv[2],output=process.env.QA_DIR;
async function verifyPairs(panel,download,ref,origin,start,assembly,chrom) {
    const n=ref.ids.length/2,w=ref.delta.length;
    const scores=await download('Export donor scores TSV');
    assert.equal(scores.length,2*n*w);
    scores.forEach(([src,id,g,a,c,pos,raw,v,design,pairs],k)=>{
        const j=Math.floor(k/w),i=k%w;
        assert.deepEqual([src,id,g,a,c,+pos,+raw,+v,design,+pairs],
            [origin,ref.ids[j],ref.groups[j],assembly,chrom,start+i,ref.raw[j][i],ref.scores[j][i],'paired',n]);
    });
    for(const left of [0,1]) {
        const right=1-left;
        await panel.getByRole('combobox',{name:'Difference',exact:true}).selectOption(String(left));
        const comparisons=await download('Export comparison TSV');
        assert.equal(comparisons.length,w);
        comparisons.forEach(([src,a,c,pos,r,t,n1,n2,x,y,d,p,adj,method,count,seed,design,pairs],i)=>{
            assert.deepEqual([src,a,c,+pos,r,t,+n1,+n2,+p,+adj,method,+count,seed,design,+pairs],
                [origin,assembly,chrom,start+i,ref.labels[left],ref.labels[right],n,n,ref.p[i],ref.adjusted[i],
                    ref.exact?'exact':'Monte Carlo',ref.draws,ref.exact?'NA':'20261216','paired',n]);
            assert(Math.abs(+x-ref.means[left][i])<1e-10&&Math.abs(+y-ref.means[right][i])<1e-10);
            assert(Math.abs(+d-(left?-1:1)*ref.delta[i])<1e-10);
        });
        const changes=await download('Export paired changes TSV');
        assert.equal(changes.length,n*w);
        changes.forEach(([src,id,a,c,pos,r,t,x,y,d],k)=>{
            const j=2*Math.floor(k/w),i=k%w,first=ref.scores[j+left][i],second=ref.scores[j+right][i];
            assert.deepEqual([src,id,a,c,+pos,r,t,+x,+y,+d],
                [origin,ref.ids[j],assembly,chrom,start+i,ref.labels[left],ref.labels[right],first,second,second-first]);
        });
    }
}
module.exports={verifyPairs};
async function check(browser){
    const page=await browser.newPage({viewport:{width:1440,height:960},acceptDownloads:true,locale:'en-US'});
    const errors=[],requests=[];
    page.on('pageerror',e=>errors.push(e.message));
    if(stage)await page.route(base+'/**',route=>{
        const u=new URL(route.request().url()),f=path.join(stage,u.pathname,u.pathname.endsWith('/')?'index.html':'');
        return fs.existsSync(f)&&fs.statSync(f).isFile()?route.fulfill({path:f}):route.abort('internetdisconnected');
    });
    await page.goto(base+'/assays/accessibility/?analysis=local#differential-footprints',{timeout:180000});
    const panel=page.locator('#differential-footprints'),loading=page.locator('.multisaid-loading');
    const idle=()=>loading.waitFor({state:'hidden'});
    const button=name=>panel.getByRole('button',{name,exact:true});
    const design=panel.getByRole('combobox',{name:'Study design',exact:true}),status=panel.getByRole('status');
    const slider=panel.getByRole('slider'),demo=button('Try synthetic cohort'),run=button('Compare groups');
    const put=text=>panel.getByLabel('Donor signals TSV',{exact:true}).setInputFiles({
        name:'local.tsv',mimeType:'text/tab-separated-values',buffer:Buffer.from(text)});
    const save=async name=>{
        const [d]=await Promise.all([page.waitForEvent('download'),button(name).click()]);
        await idle();return fs.readFileSync(await d.path(),'utf8');
    };
    const download=async name=>(await save(name)).trimEnd().split('\n').slice(1).map(x=>x.split('\t'));
    await design.waitFor();await idle();await page.context().setOffline(true);
    page.on('request',r=>{if(['fetch','xhr'].includes(r.resourceType()))requests.push(r.url());});
    assert.equal(await design.inputValue(),'independent');
    await design.focus();await design.press('m');
    assert.equal(await design.inputValue(),'paired');
    const help=panel.getByText('Cohort format and test',{exact:true});
    await help.click();
    const template=await save('Download cohort template');
    const ref=reference(template,true);
    assert.deepEqual(ref.sizes,[8,8]);assert.equal(ref.draws,256);
    await help.click();
    for(const width of [1440,390,320]) {
        await page.waitForTimeout(1300);await page.setViewportSize({width,height:960});
        await demo.focus();await demo.press('Enter');await slider.waitFor();await idle();
        assert(await demo.evaluate(el=>el===document.activeElement));
        assert.match(await status.innerText(),/8 matched pairs · 256 exact/);
        await slider.press('Home');await slider.press('ArrowRight');
        assert.match(await slider.getAttribute('aria-valuetext'),/1031/);
        const details=panel.getByText('Individual donor scores at this base',{exact:true});
        await details.click();assert.match(await panel.innerText(),/D1 · A .*Change/);await details.click();
        await panel.evaluate(e=>window.scrollTo({top:e.getBoundingClientRect().top+scrollY-85,behavior:'instant'}));
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
        if(output)await page.screenshot({path:path.join(output,(stage?'stage':'live')+width+'.png')});
        await verifyPairs(panel,download,ref,'Synthetic example',1030,'Synthetic','chrExample');
        console.log('PASS',width,'keyboard, template, 6400 scores, 3200 changes and 400 tests in both directions');
    }
    await page.waitForTimeout(1300);
    const input=matchedFixture(15,156);
    await put(input.replaceAll('P1\tcontrol','other\tcontrol'));await run.click();await idle();
    assert.match(await status.innerText(),/both groups/);assert(await slider.isHidden());
    await put(input);await run.click();await slider.waitFor();await idle();
    assert.match(await status.innerText(),/15 matched pairs · 9,999 random/);
    await verifyPairs(panel,download,reference(input,true),'Local file',30,'GRCh38','chr3');
    await put(matchedFixture(32,2060));await run.focus();await run.press('Enter');await loading.waitFor();
    assert(await run.evaluate(el=>el===document.activeElement));
    assert(await loading.evaluate(el=>{
        const r=el.getBoundingClientRect();
        return Math.abs(r.x+r.width/2-innerWidth/2)<2&&Math.abs(r.y+r.height/2-innerHeight/2)<2&&getComputedStyle(el).pointerEvents==='none';
    }));
    await design.selectOption('independent');await idle();await page.waitForTimeout(500);
    assert(await slider.isHidden());await demo.click();await slider.waitFor();await idle();
    assert(await button('Export paired changes TSV').isHidden());
    assert.match(await status.innerText(),/252 exact/);
    assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
    console.log('PASS offline sampled comparison, invalid pairs, cancellation, design change and independent rerun');
}
if(require.main===module)(async()=>{
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
    try {await check(browser);}finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
