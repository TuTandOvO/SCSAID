// Run with CHROME_PATH and playwright-core. Private reference files require offline staging.
'use strict';
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const stage=process.argv[2],base='https://skin-multisaid.com',native=process.env.CICERO_RETENTION;
if (native&&!stage) throw Error('Private files require offline staging.');
const parse=t=>t.trimEnd().split('\n').map(l=>l.split('\t'));
function verify(dir,summary,rows) {
    const key=(a,b)=>[a,b].sort().join('|');
    const raw=parse(fs.readFileSync(path.join(dir,'expected.tsv'),'utf8')).slice(1);
    const expected=new Map(raw.map(([a,b,...v])=>[key(a,b),v]));
    assert.equal(expected.size,raw.length);assert.equal(rows.length,raw.length);
    const totals=[{},{}];
    let all=0;
    for (const [source,build,coord,ref,min,size,n,a,b,x,kept,retained,y,sy,z,sz] of rows) {
        assert.deepEqual([source,build,coord,ref,min,+n],['local','GRCh38','BED0','1','0.1',raw.length]);
        assert(+size>200000);
        const k=key(a,b),values=expected.get(k);
        assert(values);expected.delete(k);
        const [first,second,left,third,right]=values;
        assert.equal(+x,+first);
        let count=0;
        for(const [i,score,status,val,t] of [[0,y,sy,second,left],[1,z,sz,third,right]]) {
            const label=t==='concordant'?'retained':t;
            assert.equal(status,label);
            if(val==='NA') assert.equal(score,'NA');else assert.equal(+score,+val);
            if(label==='retained') count++;
            totals[i][label]=(totals[i][label]||0)+1;
        }
        assert.equal(+kept,count);
        assert.equal(+retained,Number(count===2));
        all+=Number(count===2);
    }
    assert(!expected.size);
    assert.equal(summary.length,2);
    for (const [i,r] of summary.entries()) {
        assert.equal(+r[7],i+2);
        assert.deepEqual(r.slice(9,15).map(Number),
            ['retained','opposite','below','zero','unscored','absent'].map(k=>totals[i][k]||0));
        assert.equal(+r[15],all);
    }
    console.log('PASS native comparison',path.basename(dir),raw.length,'reference pairs,',all,'retained in both');
}
async function check(browser) {
    const page=await browser.newPage({locale:'en-US',acceptDownloads:true});
    const errors=[],requests=[];
    page.on('pageerror',e=>errors.push(e.message));
    if (stage) await page.route(base+'/**',r=>{
        const u=new URL(r.request().url());
        const f=path.join(stage,u.pathname,u.pathname.endsWith('/')?'index.html':'');
        return fs.existsSync(f)&&fs.statSync(f).isFile()?r.fulfill({path:f}):r.abort();
    });
    await page.goto(base+'/assays/accessibility/?analysis=local#coaccessibility',{timeout:240000});
    await page.evaluate(()=>document.fonts.ready);
    const panel=page.locator('#coaccessibility'),keep=panel.locator('.cicero-retention');
    const idle=()=>page.locator('.multisaid-loading').waitFor({state:'hidden',timeout:150000});
    const btn=name=>panel.getByRole('button',{name,exact:true});
    const press=async name=>{const b=btn(name);await b.focus();await b.press('Enter');await idle();};
    const select=name=>panel.getByRole('combobox',{name,exact:true});
    const min=keep.getByLabel('Minimum absolute score'),ref=select('Reference run');
    const download=async name=>{
        await page.waitForTimeout(320);
        const [d]=await Promise.all([page.waitForEvent('download'),press(name)]);
        const text=fs.readFileSync(await d.path(),'utf8');
        assert(!text.includes('.tsv'));
        return parse(text).slice(1);
    };
    await keep.locator('summary').waitFor();await idle();
    await page.context().setOffline(true);
    page.on('request',r=>{if(['xhr','fetch'].includes(r.resourceType()))requests.push(r.url());});
    await keep.locator('summary').press('Enter');
    const run='Check retention',trial='Try depth example',pairs='Export reference pairs',report='Export retention summary';
    for(const width of [1440,390,320]) {
        await page.setViewportSize({width,height:960});
        await press(trial);
        assert.match(await keep.innerText(),/7 of 10 reference pairs qualify at 0.1. 1 retained in every other run/);
        assert.equal(await keep.locator('.retention-row').count(),2);
        await keep.locator('.retention-row').first().evaluate(e=>e.scrollIntoView({behavior:'instant',block:'center'}));
        await page.waitForTimeout(250);
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        assert(await keep.evaluate(e=>[...e.querySelectorAll('button,p,summary,div')].every(n=>Number(getComputedStyle(n).fontWeight)<=300)));
        if (process.env.QA_DIR) await page.screenshot({path:path.join(process.env.QA_DIR,(stage?'stage':'live')+width+'.png')});
        const rows=await download(pairs),summary=await download(report);
        assert.equal(rows.length,7);
        assert.deepEqual(rows.map(r=>r[13]),['retained','opposite','below','zero','unscored','absent','retained']);
        assert.deepEqual(summary[0].slice(9,16).map(Number),[2,1,1,1,1,1,1]);
        assert(rows.every(r=>r[0]==='synthetic'));
        console.log('PASS',width,'retention, all outcomes and both downloads');
    }
    await ref.selectOption('1');
    assert(!await btn(pairs).isVisible());
    await press(trial);
    assert.match(await keep.innerText(),/Run 2 · 3 of 6/);
    await min.fill('1');await press(trial);assert(await btn(pairs).isDisabled());
    await min.fill('-1');await press(trial);assert.match(await keep.innerText(),/cutoff from 0 to 1/);
    await press('Clear');await press(run);assert.match(await keep.innerText(),/shared assembly/);
    assert(await btn(trial).evaluate(b=>{
        b.focus();b.click();
        const spin=document.querySelector('.multisaid-loading'),r=spin.getBoundingClientRect();
        const ok=b===document.activeElement&&getComputedStyle(spin).pointerEvents==='none'
            &&Math.abs(r.x+r.width/2-innerWidth/2)<2&&Math.abs(r.y+r.height/2-innerHeight/2)<2;
        b.closest('details').querySelector('button').click();return ok;
    }));
    await idle();await page.waitForTimeout(100);
    assert.match(await keep.innerText(),/Cancelled/);
    assert(!await btn(pairs).isVisible());
    await press(trial);
    assert(await btn(pairs).isVisible());
    await press('Clear');
    const upload=async files=>{
        await select('Assembly').selectOption('GRCh38');await select('Peak format').selectOption('bed');
        const [chooser]=await Promise.all([page.waitForEvent('filechooser'),btn('Add TSV runs').press('Enter')]);
        await chooser.setFiles(files);
        await press(run);
    };
    const file=(i,x)=>({name:'private'+i+'.tsv',mimeType:'text/plain',buffer:Buffer.from('Peak1\tPeak2\tcoaccess\nchr1:0-40\tchr1:50-100\t'+x+'\n')});
    await upload([file(1,'0.2'),file(2,'0.2')]);
    assert.match(await keep.innerText(),/identical/);
    await press('Clear');
    await upload([file(1,'0.2'),file(2,'x')]);
    assert.match(await keep.innerText(),/Run 2 .*score/);
    assert(!await btn(pairs).isVisible());
    await press('Clear');
    if(native) for(const lib of ['HC2','HC3']) {
        const dir=path.join(native,lib);
        await upload(['full','thin1','thin2'].map(x=>path.join(dir,x+'.tsv')));
        assert(await btn(pairs).isVisible(),await keep.innerText());
        verify(dir,await download(report),await download(pairs));
        await press('Clear');
    }
    assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
    console.log('PASS run switching, invalid inputs, repeat warning, cancellation, reset and offline operation');
}
(async()=>{
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
    try {await check(browser);} finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
