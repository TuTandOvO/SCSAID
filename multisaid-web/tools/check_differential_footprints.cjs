// Set CHROME_PATH, FOOTPRINT_PYTHON and a playwright-core module path. Optionally pass a staging root.
'use strict';
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs');
const {fixture,reference}=require('./test_differential_footprints.cjs');
const base='https://skin-multisaid.com',stage=process.argv[2];
const address=base+'/assays/accessibility/?dataset=human%3AGSE312129%3AGSM9338143#differential-footprints';
async function check(browser) {
    const page=await browser.newPage({viewport:{width:1440,height:980},acceptDownloads:true,locale:'en-US'});
    const errors=[],requests=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(120000);
    if(stage) await page.route(base+'/**',r=>{
        const file=path.join(stage,new URL(r.request().url()).pathname);
        const asset=file.endsWith('/')?file+'index.html':file;
        return fs.existsSync(asset)&&fs.statSync(asset).isFile()?r.fulfill({path:asset}):r.continue();
    });
    await page.goto(address,{waitUntil:'domcontentloaded'});
    const panel=page.locator('#differential-footprints');
    const btn=name=>panel.getByRole('button',{name,exact:true});
    const demo=btn('Try synthetic cohort'),run=btn('Compare groups'),clear=btn('Clear cohort');
    const file=panel.getByLabel('Donor signals TSV'),slider=panel.getByRole('slider');
    const direction=panel.getByRole('combobox',{name:'Difference',exact:true});
    const message=panel.getByRole('status'),spin=page.locator('.multisaid-loading__ring');
    const wait=()=>spin.waitFor({state:'hidden'});
    const focused=loc=>loc.evaluate(el=>el===document.activeElement);
    await demo.waitFor();await wait();
    assert.equal(await page.locator('#footprints').count(),1);
    await page.locator('a[href="#differential-footprints"]').first().click();
    await wait();
    page.on('request',r=>{if(r.url().startsWith('http')) requests.push([r.method(),r.url()]);});
    await page.context().setOffline(true);
    console.log('Loaded panel and disconnected network');
    const get=async name=>{
        const [d]=await Promise.all([page.waitForEvent('download'),btn(name).click()]);
        return fs.readFileSync(await d.path(),'utf8');
    };
    const put=text=>file.setInputFiles({name:'cohort.tsv',mimeType:'text/tab-separated-values',buffer:Buffer.from(text)});
    await panel.getByText('Cohort format and test',{exact:true}).click();
    const template=await get('Download cohort template');
    const native=reference(template);
    await panel.getByText('Cohort format and test',{exact:true}).click();
    const verify=async(r,reverse,example)=>{
        const lines=(await get('Export comparison TSV')).trim().split('\n').slice(1);
        const a=reverse?1:0,b=1-a;
        assert.equal(lines.length,r.delta.length);
        const first=example?1030:30;
        const coord=example?['Synthetic','chrExample']:['GRCh38','chr3'];
        for(const [i,line] of lines.entries()){
            const [source,assembly,chrom,pos,ref,test,na,nb,ma,mb,d,p,adj,method,draws,seed]=line.split('\t');
            assert.deepEqual([source,assembly,chrom,+pos,ref,test,+na,+nb],
                [example?'Synthetic example':'Local file',...coord,first+i,r.labels[a],r.labels[b],r.sizes[a],r.sizes[b]]);
            assert.deepEqual([+ma,+mb,+d||0,+p,+adj],[r.means[a][i],r.means[b][i],(reverse?-1:1)*r.delta[i]||0,r.p[i],r.adjusted[i]]);
            assert.deepEqual([method,+draws,seed],[r.exact?'exact':'Monte Carlo',r.draws,r.exact?'NA':'20261216']);
        }
        if(reverse) return;
        const table=(await get('Export donor scores TSV')).trim().split('\n').slice(1);
        assert.equal(table.length,r.ids.length*lines.length);
        for(const [k,line] of table.entries()){
            const [source,id,group,assembly,chrom,pos,corrected,score]=line.split('\t');
            const j=Math.floor(k/lines.length),i=k%lines.length;
            assert.deepEqual([source,id,group,assembly,chrom,+pos,+corrected,+score],
                [example?'Synthetic example':'Local file',r.ids[j],r.groups[j],...coord,first+i,r.raw[j][i],r.scores[j][i]]);
        }
    };
    page.setDefaultTimeout(14000);
    for(const width of [1440,390,320]){
        await page.setViewportSize({width,height:980});
        await demo.focus();await demo.press('Enter');await slider.waitFor();await wait();
        assert(await focused(demo));
        assert.match(await message.innerText(),/252 exact assignments/);
        const peak=native.delta.map(Math.abs).indexOf(Math.max(...native.delta.map(Math.abs)));
        assert.equal(Number(await slider.inputValue()),peak);
        const layout=await panel.evaluate(el=>[document.documentElement.scrollWidth,...['button','h2','h3','p'].map(s=>getComputedStyle(el.querySelector(s)).fontWeight),
            getComputedStyle(el.querySelector('h2')).fontFamily]);
        assert.deepEqual(layout.slice(0,5),[width,'200','300','300','300']);assert.match(layout[5],/Inter Variable/);
        await panel.evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));
        if(process.env.QA_DIR) await page.screenshot({path:path.join(process.env.QA_DIR,(stage?'stage':'live')+width+'.png')});
        console.log('Testing slider',width);await slider.press('Home');await slider.press('ArrowRight');assert.match(await slider.getAttribute('aria-valuetext'),/Position 1031/);
        await slider.press('End');assert.match(await slider.getAttribute('aria-valuetext'),/Position 1429/);
        await btn('Largest absolute difference').click();assert.equal(Number(await slider.inputValue()),peak);
        await panel.getByText('Individual donor scores at this base',{exact:true}).click();
        assert.equal(await panel.locator('.fp-donors > div').count(),10);
        console.log('Testing exports',width);await verify(native,false,true);
        console.log('Testing reversed groups',width);await direction.selectOption('1');await verify(native,true,true);
        await clear.click();assert(!await slider.isVisible());
        console.log('Passed',width,'px, keyboard, layout, all scores, both contrast directions and exports');
    }
    const groups=fixture(18,9,183);
    await put(groups);await run.click();await slider.waitFor();await wait();
    assert(await focused(run));await verify(reference(groups),false,false);
    for(const bad of [groups.replace('donor_17','-A'),groups.replace('position0','position1'),fixture(4,1,152),fixture(4,2,110),'x'.repeat(16*1024**2+1)]){
        await put(bad);await run.click();await wait();assert(!await slider.isVisible());
        assert.match(await message.innerText(),/Check|two groups|16 MiB/);
    }
    await put(fixture(30,15,800));await run.click();await spin.waitFor();
    const box=await spin.boundingBox();
    assert(Math.abs(box.x+box.width/2-160)<2&&Math.abs(box.y+box.height/2-490)<2);
    assert(await focused(run)&&await clear.isEnabled()&&await demo.isEnabled());
    await clear.click();await wait();await page.waitForTimeout(500);
    assert(await focused(clear));assert(!await slider.isVisible());
    await put(fixture(28,14,800));await run.click();await spin.waitFor();
    await demo.click();await slider.waitFor();await wait();await page.waitForTimeout(500);
    assert.match(await message.innerText(),/Synthetic example/);
    await verify(native,false,true);
    assert.deepEqual(errors,[]);
    assert(requests.every(([m,u])=>m==='GET'&&!u.includes('donor_')&&!u.includes('chrExample')));
    console.log('Passed local file, sampled permutations, offline use, cancellation and replacement. Background requests',requests.map(r=>new URL(r[1]).pathname));
}
(async()=>{
    const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
    try{await check(browser);}finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
