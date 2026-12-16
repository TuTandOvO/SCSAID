// CHROME_PATH and playwright-core. Optionally supply a staged public root.
// CICERO_NATIVE points to private s1/s2.tsv and native s1/s2.expected in staging only.
const {chromium}=require('playwright-core');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const stage=process.argv[2],base='https://skin-multisaid.com';
const output=process.env.QA_DIR;
async function check(browser) {
    const page=await browser.newPage({viewport:{width:1440,height:900},acceptDownloads:true});
    const errors=[],requests=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',r=>{if (['fetch','xhr'].includes(r.resourceType())) requests.push(r.url());});
    page.setDefaultNavigationTimeout(360000);
    page.setDefaultTimeout(30000);
    if (stage) await page.route(base+'/**',route=>{
        const u=new URL(route.request().url());
        const f=path.join(stage,u.pathname,u.pathname.endsWith('/')?'index.html':'');
        if(fs.existsSync(f)&&fs.statSync(f).isFile()) return route.fulfill({path:f});
        return route.abort('internetdisconnected');
    });
    await page.goto(base+'/assays/accessibility/?analysis=local#cicero-fit');
    await page.context().setOffline(true);
    const loading=page.locator('.multisaid-loading'),idle=()=>loading.waitFor({state:'hidden'});
    await idle();
    const fit=page.locator('#cicero-fit'),comparison=page.locator('#coaccessibility');
    const button=(panel,name)=>panel.getByRole('button',{name,exact:true});
    const use=i=>button(fit,'Use as '+i+' run');
    const saved=comparison.locator('.cicero-saved:visible');
    const files=comparison.locator('input[type=file]'),select=comparison.locator('select');
    const compare=async name=>{
        const run=button(comparison,name);
        await run.press('Enter');await idle();
        assert(await run.evaluate(e=>document.activeElement===e));
    };
    const download=async(panel,name='Export filtered TSV')=>{
        const [dl]=await Promise.all([page.waitForEvent('download'),button(panel,name).click()]);
        return fs.readFileSync(await dl.path(),'utf8');
    };
    const put=async (field,text)=>field.setInputFiles({name:'local.tsv',mimeType:'text/plain',buffer:Buffer.from(text)});
    const parse=s=>s.trim().split('\n').slice(1).map(r=>r.split('\t'));
    const clear=async()=>{await button(comparison,'Clear').click();await idle();};
    const calc=async name=>{
        await button(fit,name).click();
        await fit.locator('tbody tr').first().waitFor({timeout:180000});await idle();
    };
    const demo='Try synthetic example',other='Try second example';
    const screen=async width=>{
        if(!output) return;
        await comparison.evaluate(e=>e.scrollIntoView({block:'start',behavior:'instant'}));
        await page.screenshot({path:path.join(output,(stage?'stage':'live')+width+'.png')});
    };
    let rawA,rawB,template;
    for (const width of [1440,390,320]) {
        await page.setViewportSize({width,height:900});
        await calc(demo);rawA=await download(fit);
        await fit.locator('input[type=search]').fill('no_match');
        assert.equal(await fit.locator('tbody tr').count(),0);
        await use('first').press('Enter');
        assert(await use('first').evaluate(e=>document.activeElement===e));
        assert.equal(await saved.count(),1);
        assert.match(await saved.first().innerText(),/107 pairs/);
        await use('second').click();
        assert.match(await fit.innerText(),/already in the other run/);
        assert.equal(await saved.count(),1);
        await calc(demo);
        await use('second').click();
        assert.match(await fit.innerText(),/already in the other run/);
        assert.equal(await saved.count(),1);
        await calc(other);rawB=await download(fit);
        assert.notEqual(rawA,rawB);
        await use('second').click();
        assert.equal(await saved.count(),2);
        await button(fit,'Clear').click();
        assert.equal(await saved.count(),2);
        assert(await select.first().isDisabled()&&await select.nth(1).isDisabled());
        assert.equal(await select.first().inputValue(),'GRCh38');
        assert.equal(await select.nth(1).inputValue(),'closed');
        await compare('Compare runs');
        await screen(width);
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
        const direct=await download(comparison);
        const rows=parse(direct);
        assert.equal(rows.length,107);
        assert(rows.every(r=>r[0]==='synthetic'&&r[1]==='GRCh38'&&r[2]==='BED0'));
        assert(rows.some(r=>r[6]!==r[7]));
        const matching=comparison.getByRole('combobox',{name:'Peak matching'});
        await matching.selectOption('80');await idle();
        assert.equal(await comparison.locator('tbody tr').count(),20);
        await matching.selectOption('');await idle();
        assert.equal(await comparison.locator('thead th').count(),5);
        await button(comparison,'Remove second run').click();
        assert(await files.nth(1).evaluate(e=>document.activeElement===e));
        assert.equal(await comparison.locator('tbody tr').count(),0);
        await put(files.nth(1),rawB);await compare('Compare runs');
        assert.equal(await download(comparison),direct);
        await clear();
        assert.equal(await saved.count(),0);
        assert(!await select.first().isDisabled()&&!await select.nth(1).isDisabled());
        await put(files.first(),rawA);await put(files.nth(1),rawB);
        await select.first().selectOption('GRCh38');
        await compare('Compare files');
        assert.equal(await download(comparison),direct);
        await clear();
        console.log('PASS',width,'full fit, saved + TSV and two TSV files agree on all 107 pairs');
    }
    await calc(demo);await use('first').click();
    await calc(other);await use('first').click();
    assert.equal(await saved.count(),1);
    assert.match(await saved.first().innerText(),/Synthetic example B/);
    await clear();
    const message=comparison.locator('[role=status]').first();
    await put(files.first(),rawA);await select.first().selectOption('GRCh38');
    for (const [test,re] of [[rawB.replace('GRCh38','GRCh37'),/assembly/],
        [rawB.replace('synthetic','local'),/Mixed synthetic/],[rawB.replaceAll('synthetic','local'),/Keep synthetic/]]) {
        await put(files.nth(1),test);await compare('Compare files');
        assert.match(await message.innerText(),re);
        assert.equal(await comparison.locator('tbody tr').count(),0);
    }
    await clear();
    await fit.locator('summary').click();
    template=await download(fit,'Download example TSV');
    await fit.locator('summary').click();
    await put(fit.locator('input[type=file]'),template);
    await calc('Fit library');await use('first').click();
    await put(fit.locator('input[type=file]'),template.replace('GRCh38','GRCh37'));
    await calc('Fit library');await use('second').click();
    assert.equal(await saved.count(),1);
    assert.match(await fit.innerText(),/matching assembly/);
    await calc(demo);await use('second').click();
    assert.match(await fit.innerText(),/separate/);
    assert.equal(await saved.count(),1);
    await clear();
    await use('first').click();
    await put(files.nth(1),rawB);
    await page.evaluate(()=>{
        const text=Blob.prototype.text;
        Blob.prototype.text=async function(){await new Promise(r=>setTimeout(r,650));return text.call(this);};
    });
    const run=button(comparison,'Compare runs');
    await run.press('Enter');await loading.waitFor();
    assert(await loading.evaluate(e=>{
        const r=e.getBoundingClientRect();
        return Math.abs(r.x+r.width/2-innerWidth/2)<2 && Math.abs(r.y+r.height/2-innerHeight/2)<2 && getComputedStyle(e).pointerEvents==='none';
    }));
    assert(await run.evaluate(e=>document.activeElement===e));
    await clear();await page.waitForTimeout(750);
    assert.equal(await comparison.locator('tbody tr').count(),0);
    assert.equal(await saved.count(),0);
    console.log('PASS assembly, source, reset, spinner, focus and cancellation');
    if (stage && process.env.CICERO_NATIVE) {
        const expected=new Map();
        const source=i=>path.join(process.env.CICERO_NATIVE,'s'+(i+1));
        for(const [i,slot] of ['first','second'].entries()) {
            await fit.locator('input[type=file]').setInputFiles(source(i)+'.tsv');
            await calc('Fit library');await use(slot).click();
            for(const [a,b,x] of parse(fs.readFileSync(source(i)+'.expected','utf8'))) {
                const key=[a,b].sort().join('|');
                const pair=expected.get(key) || ['Absent','Absent'];
                pair[i]=x;expected.set(key,pair);
            }
        }
        await compare('Compare runs');
        const rows=parse(await download(comparison));
        assert.equal(rows.length,expected.size);
        for(const [origin,asm,mode,,a,b,x,y,kind] of rows) {
            assert.deepEqual([origin,asm,mode],['local','GRCh38','BED0']);
            const key=[a,b].sort().join('|');
            const pair=expected.get(key);assert(pair);expected.delete(key);
            for (const [i,value] of [x,y].entries()) {
                if (['NA','Absent','0'].includes(pair[i])) assert.equal(value,pair[i]);
                else assert(Math.abs(+value-Number(pair[i]))<1e-8);
            }
            const [left,right]=pair;
            const label=left==='Absent'?'Second run only':right==='Absent'?'First run only':
                pair.includes('NA')?'Unscored':pair.includes('0')?'Measured zero':
                Math.min(Math.abs(+left),Math.abs(+right))<0.1?'Below cutoff':
                Math.sign(+left)===Math.sign(+right)?'Same sign':'Opposite signs';
            assert.equal(kind,label);
        }
        assert.equal(expected.size,0);
        console.log('PASS all',rows.length,'unique pairs and classes against independent native R runs');
    }
    assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
    console.log('PASS offline and no data requests');
}
(async()=>{
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
    try {await check(browser);} finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
