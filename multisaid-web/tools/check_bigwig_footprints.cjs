// Run with FOOTPRINT_PYTHON, TOBIAS, CHROME_PATH and playwright-core available.
'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process');
const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const base='https://skin-multisaid.com',stage=process.argv[2],output=process.env.QA_DIR;
async function check(browser,dir) {
    const local=name=>path.join(dir,name);
    const {cases,comparison:ref}=JSON.parse(fs.readFileSync(local('reference.json'),'utf8'));
    const page=await browser.newPage({viewport:{width:1440,height:960},acceptDownloads:true,locale:'en-US'});
    const errors=[],requests=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',r=>{if(['fetch','xhr'].includes(r.resourceType()))requests.push(r.url());});
    if(stage) await page.route(base+'/**',route=>{
        const u=new URL(route.request().url()),f=path.join(stage,u.pathname,u.pathname.endsWith('/')?'index.html':'');
        if(fs.existsSync(f)&&fs.statSync(f).isFile()) return route.fulfill({path:f});
        return route.abort('internetdisconnected');
    });
    await page.goto(base+'/assays/accessibility/?analysis=local#footprints',{timeout:300000});
    await page.context().setOffline(true);
    const single=page.locator('#footprints'),multi=page.locator('#differential-footprints');
    const loading=page.locator('.multisaid-loading'),idle=()=>loading.waitFor({state:'hidden'});
    await idle();
    const button=(panel,name)=>panel.getByRole('button',{name,exact:true});
    const field=(panel,name)=>['Assembly','Input format','Difference'].includes(name)?
        panel.getByRole('combobox',{name,exact:true}):panel.getByLabel(name,{exact:true});
    const setRegion=async(panel,start=6000,end=6600,chrom='synthetic')=>{
        await field(panel,'Assembly').selectOption('Synthetic');
        await field(panel,'Chromosome').fill(chrom);
        await field(panel,'Start (0-based)').fill(String(start));
        await field(panel,'End (exclusive)').fill(String(end));
    };
    const run=async(panel,error)=>{
        const b=button(panel,panel===single?'Score region':'Compare groups');
        await b.focus();await b.press('Enter');await idle();
        assert(await b.evaluate(el=>el===document.activeElement));
        const info=await panel.getByRole('status').innerText();
        if(error) {
            assert.match(info,error);assert(await panel.getByRole('slider').isHidden());
        } else {
            assert.match(info,/Local BigWig/);
            assert(await panel.getByRole('slider').isVisible());
        }
    };
    const download=async(p,name)=>{
        console.log('Export',Date.now(),page.viewportSize().width,name);
        const [d]=await Promise.all([page.waitForEvent('download'),button(p,name).click()]);
        await idle();
        return fs.readFileSync(await d.path(),'utf8').trim().split('\n').slice(1).map(r=>r.split('\t'));
    };
    const shot=async(p,width,tag)=>{
        const style=await p.evaluate(el=>{
            const box=el.querySelector('.fp-track');
            return [document.documentElement.scrollWidth,box.scrollWidth<=box.clientWidth,
                getComputedStyle(box.querySelector('label')).fontWeight,
                getComputedStyle(el.querySelector('button')).fontWeight,getComputedStyle(box).fontFamily];
        });
        assert.deepEqual(style.slice(0,4),[width,true,'300','200']);assert.match(style[4],/Inter Variable/);
        await p.evaluate(e=>window.scrollTo({top:e.getBoundingClientRect().top+scrollY-85,behavior:'instant'}));
        if(output)await page.screenshot({path:path.join(output,(stage?'stage':'live')+tag+width+'.png')});
    };
    const file=single.locator('input[type=file]');
    const raw=local('atacorrect/library_corrected.bw');
    await file.setInputFiles(raw);
    const one=async data=>{
        await setRegion(single,data.start,data.end);await run(single);
        const rows=await download(single,'Export scores TSV');
        assert.equal(rows.length,data.end-data.start);
        rows.forEach(([origin,assembly,chrom,pos,value,score],i)=>{
            assert.deepEqual([origin,assembly,chrom,+pos,+value,+score],
                ['Local BigWig','Synthetic','synthetic',data.start+i,data.values[30+i],data.scores[i]]);
        });
    };
    for(const c of cases)await one(c);
    console.log('PASS 2826 native ATACorrect values and ScoreBigwig scores, four retained intervals');
    const input=field(multi,'Input format');
    await input.selectOption('bw');
    const a=field(multi,'Group A BigWigs'),b=field(multi,'Group B BigWigs');
    const put=(el,...names)=>el.setInputFiles(names.map(n=>local(n+'.bw')));
    await put(a,'D1','D0');await put(b,'D4','D2','D3');await setRegion(multi);
    const verify=async(reverse=false)=>{
        const rows=await download(multi,'Export comparison TSV');
        const left=Number(reverse),right=1-left;
        assert.equal(rows.length,600);
        rows.forEach(([type,assembly,chrom,pos,r,t,n,m,x,y,delta,p,adjusted,method,draws],i)=>{
            assert.deepEqual([type,assembly,chrom,+pos,r,t,+n,+m,method,+draws],
                ['Local BigWigs','Synthetic','synthetic',6000+i,ref.labels[left],ref.labels[right],
                    ref.sizes[left],ref.sizes[right],'exact',10]);
            assert(Math.abs(+x-ref.means[left][i])<1e-10&&Math.abs(+y-ref.means[right][i])<1e-10);
            assert(Math.abs(+delta-(reverse?-1:1)*ref.delta[i])<1e-10);
            assert.equal(+p,ref.p[i]);assert.equal(+adjusted,ref.adjusted[i]);
        });
    };
    for(const width of [1440,390,320]) {
        // Separate each four-download burst to avoid browser throttling across viewports.
        await page.waitForTimeout(1200);
        await page.setViewportSize({width,height:960});
        await one(cases[0]);await shot(single,width,'single');
        await run(multi);await shot(multi,width,'group');await verify();
        const rows=await download(multi,'Export donor scores TSV');
        assert.equal(rows.length,3000);
        rows.forEach(([origin,id,group,assembly,chrom,pos,value,score],index)=>{
            const i=index%600,j=Math.floor(index/600);
            assert.deepEqual([origin,id,group,assembly,chrom,+pos,+value,+score],
                ['Local BigWigs',ref.ids[j],ref.groups[j],'Synthetic','synthetic',6000+i,ref.raw[j][i],ref.scores[j][i]]);
        });
        await field(multi,'Difference').selectOption('1');await verify(true);
        console.log('PASS',width,'single and group layouts, all 3000 donor scores and 600 tests in both directions');
    }
    await file.setInputFiles(local('long.bw'));
    await setRegion(single,6000,26000);await run(single);
    const longest=await download(single,'Export scores TSV');
    assert.equal(longest.length,20000);
    longest.forEach((r,i)=>assert.equal(+r[4],(i+30)%17-8));
    await file.setInputFiles(raw);
    await put(b,'D1','D4');await run(multi,/unique/);
    await put(b,'D3','short');await run(multi,/lengths differ/);
    await put(b,'D3','gap30');await run(multi,/Missing BigWig signal/);
    await put(b,'D3');await run(multi,/two independent/);
    await put(b,'D2','D3');await setRegion(multi,6000,8001);await run(multi,/2,000/);
    await setRegion(single,20,220);await run(single,/whole coordinates/);
    await setRegion(single,6000,6600,'unknown');await run(single,/Chromosome not found/);
    await setRegion(single,199800,199999);await run(single,/fit on this chromosome/);
    await setRegion(single);
    for(const n of [0,30,659]){
        await file.setInputFiles(local('gap'+n+'.bw'));
        await run(single,new RegExp('Missing BigWig signal at synthetic:'+(5970+n)));
    }
    await file.setInputFiles({name:'fake.bw',mimeType:'application/octet-stream',buffer:Buffer.from('not a BigWig')});
    await run(single,/valid BigWig/);
    await file.setInputFiles(raw);await setRegion(multi);
    assert.match(await multi.innerText(),/Group A · D1, D0/);
    const {reference}=require('./test_differential_footprints.cjs');
    const {verifyPairs}=require('./check_paired_footprints.cjs');
    const pairedInput=fs.readFileSync(local('cohort.tsv'),'utf8').trimEnd().split('\n')
        .filter(line=>!line.startsWith('D4\t')).map(line=>line.replace(/^D([23])\t/,(_,n)=>'D'+(n-2)+'\t')).join('\n')+'\n';
    const design=multi.getByRole('combobox',{name:'Study design',exact:true});
    ['D0__A','D1__A','D0__B','D1__B','D2__B'].forEach((id,i)=>fs.copyFileSync(local('D'+i+'.bw'),local(id+'.bw')));
    await put(a,'D1__A','D0__A');await put(b,'D0__B','D1__B');
    await run(multi,/Matched pairs/);
    await design.selectOption('paired');
    await put(b,'D1__A','D0__B');await run(multi,/must end/);
    await put(b,'D2__B','D0__B');await run(multi,/both groups/);
    await put(b,'D0__B','D1__B');
    const pairs=reference(pairedInput,true);
    for(const width of [1440,390,320]){
        await page.waitForTimeout(1300);await page.setViewportSize({width,height:960});
        await run(multi);await shot(multi,width,'pairs');
        await verifyPairs(multi,name=>download(multi,name),pairs,'Local BigWigs',6000,'Synthetic','synthetic');
        console.log('PASS',width,'shuffled matched BigWigs, 2400 scores, 1200 donor changes, 600 two-sided tests');
    }
    await design.selectOption('independent');await put(a,'D1','D0');await put(b,'D2','D3');
    await page.evaluate(()=>{
        const read=Blob.prototype.arrayBuffer;
        Blob.prototype.arrayBuffer=async function(){await new Promise(r=>setTimeout(r,400));return read.call(this);};
    });
    for(const [p,action,clear] of [[single,'Score region','Clear'],[multi,'Compare groups','Clear cohort']]){
        const trigger=button(p,action);
        await trigger.focus();await trigger.press('Enter');await loading.waitFor();
        assert(await trigger.evaluate(el=>el===document.activeElement));
        assert(await loading.evaluate(el=>{
            const r=el.getBoundingClientRect();
            return Math.abs(r.x+r.width/2-innerWidth/2)<2&&Math.abs(r.y+r.height/2-innerHeight/2)<2&&getComputedStyle(el).pointerEvents==='none';
        }));
        await button(p,clear).click();await idle();await page.waitForTimeout(550);
        assert(await p.getByRole('slider').isHidden());
        assert.match(await p.getByRole('status').innerText(),/cleared/);
    }
    assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
    console.log('PASS interval bounds, missing context, gaps, invalid files, duplicate donors, cancellation and offline privacy');
}
(async()=>{
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'local-bw-'));
    try {
        execFileSync(process.env.FOOTPRINT_PYTHON||'python3',['-B',path.join(__dirname,'bigwig_footprint_fixture.py'),
            dir,process.env.TOBIAS],{stdio:'inherit'});
        const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
        try {await check(browser,dir);} finally {await browser.close();}
    } finally {fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
