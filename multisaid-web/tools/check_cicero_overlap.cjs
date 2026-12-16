// Run with CHROME_PATH and playwright-core. Use a staged root for private reference files.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright-core');
const base='https://skin-multisaid.com',stage=process.argv[2],native=process.env.CICERO_OVERLAP;
if (native&&!stage) throw Error('Reference files require offline staging.');
const parse=text=>text.trimEnd().split('\n').map(line=>line.split('\t'));
function verify(data,cut) {
    const expected=parse(fs.readFileSync(path.join(native,'ref'+cut+'.tsv'),'utf8')).slice(1);
    const ref=new Map(expected.map(([a,b,...rest])=>[a+'\t'+b,rest]));
    assert.equal(ref.size,expected.length);assert.equal(data.length,ref.size);
    const key=(a,b)=>a==='Absent'?'NA':[a,b].sort().join('|');
    for (const row of data) {
        const [source,assembly,mode,min,percent,a,b,c,d,kind,x,y,status]=row;
        assert.deepEqual([source,assembly,mode,+min,+percent],['local','GRCh38','BED0',0.1,cut]);
        const id=key(a,b)+'\t'+key(c,d);
        assert(ref.has(id));const [type,left,right]=ref.get(id);ref.delete(id);
        assert.equal(kind,type);
        for (const [v,r,p] of [[x,left,a],[y,right,c]]) {
            if (p==='Absent') assert.equal(v,'Absent');
            else if (r==='NA') assert.equal(v,'NA');
            else assert(Math.abs(+v-Number(r))<1e-12);
        }
        const label=a==='Absent'?'Unmatched in second':c==='Absent'?'Unmatched in first':
            [left,right].includes('NA')?'Unscored':+left===0||+right===0?'Measured zero':
            Math.min(Math.abs(left),Math.abs(right))<0.1?'Below cutoff':left*right<0?'Opposite signs':'Same sign';
        assert.equal(status,label);
    }
    assert.equal(ref.size,0);
    console.log('PASS all',data.length,'reference rows at',cut,'percent');
}
async function check(browser) {
    const page=await browser.newPage({acceptDownloads:true,locale:'en-US'});
    const errors=[],requests=[];
    page.on('pageerror',e=>errors.push(e.message));
    if (stage) await page.route('**/*',route=>{
        const u=new URL(route.request().url());
        const f=path.join(stage,u.pathname,u.pathname.endsWith('/')?'index.html':'');
        if (u.origin===base&&fs.existsSync(f)&&fs.statSync(f).isFile()) return route.fulfill({path:f});
        return route.abort();
    });
    await page.goto(base+'/assays/accessibility/?analysis=local#coaccessibility',{timeout:240000});
    await page.evaluate(()=>document.fonts.ready);
    await page.context().setOffline(true);
    page.on('request',r=>{if(['fetch','xhr'].includes(r.resourceType()))requests.push(r.url());});
    const p=page.locator('#coaccessibility'),rows=p.locator('tbody tr'),files=p.locator('input[type=file]');
    const btn=name=>p.getByRole('button',{name,exact:true});
    const select=name=>p.getByRole('combobox',{name,exact:true});
    const idle=()=>page.locator('.multisaid-loading').waitFor({state:'hidden'});
    const press=async name=>{const b=btn(name);await b.focus();await b.press('Enter');await idle();};
    const mode=select('Peak matching'),match=select('Mapping status'),q=p.getByRole('searchbox');
    const change=async v=>{await mode.selectOption(v);await idle();};
    const save=async()=>{
        await page.waitForTimeout(300);
        const [download]=await Promise.all([page.waitForEvent('download'),press('Export filtered TSV')]);
        const data=parse(fs.readFileSync(await download.path(),'utf8')),header=data.shift();
        assert.deepEqual(header.slice(4),['minimum_reciprocal_percent','first_peak1','first_peak2',
            'second_peak1','second_peak2','mapping','first','second','comparison']);
        return data;
    };
    for(const width of [1440,390,320]) {
        await page.setViewportSize({width,height:960});
        await press('Try shifted peaks');
        assert(await btn('Try shifted peaks').evaluate(e=>document.activeElement===e));
        assert.equal(await mode.inputValue(),'80');
        assert.equal(await rows.count(),7);
        assert(await p.evaluate(e=>e.scrollWidth<=e.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1));
        await mode.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
        if (process.env.QA_DIR) await page.screenshot({path:path.join(process.env.QA_DIR,(stage?'stage':'live')+width+'.png')});
        await match.selectOption('Shifted');
        const result=await save();
        assert.deepEqual(result.map(r=>r.at(-1)),['Opposite signs','Below cutoff','Measured zero','Unscored']);
        await q.fill('chr1:515-615');assert.equal(await rows.count(),1);await q.fill('');
        await change('90');
        assert.equal(await rows.count(),9);
        await match.selectOption('Shifted');assert.equal(await rows.count(),2);
        await change('');assert.equal(await rows.count(),11);
        assert(await match.isHidden());
        await press('Try three runs');assert(await mode.isHidden());
        await press('Clear');
        console.log('PASS',width,'thresholds, second coordinates, sign, export, exact reset and multi-run isolation');
    }
    async function setFiles(pair) {
        await select('Assembly').selectOption('GRCh38');await select('Peak format').selectOption('bed');
        for (const [i,f] of pair.entries()) await files.nth(i).setInputFiles(f);
        await press('Compare files');
    }
    await setFiles(['chr1:0-100\tchr1:200-300\t0.6','chr1:0-100\tchr1:200-300\t0.6\nchr1:20-120\tchr1:200-300\t0'].map((s,i)=>
        ({name:'local'+i+'.tsv',mimeType:'text/plain',buffer:Buffer.from('peak1\tpeak2\tcoaccess\n'+s)})));
    await change('80');
    const ambiguous=await save();
    assert.deepEqual(ambiguous.map(r=>r[9]),['Ambiguous','Ambiguous','Ambiguous']);
    assert.deepEqual(ambiguous.map(r=>r[12]),['Unmatched in first','Unmatched in second','Unmatched in second']);
    await select('Comparison').selectOption('Unmatched in first');assert.equal(await rows.count(),1);
    await select('Comparison').selectOption('');
    await change('90');assert.equal(await rows.count(),2);
    assert(await mode.evaluate(e=>{
        e.focus();e.value='80';e.dispatchEvent(new Event('change'));
        const s=document.querySelector('.multisaid-loading'),r=s.getBoundingClientRect();
        const ok=e===document.activeElement&&getComputedStyle(s).pointerEvents==='none'&&
            Math.abs(r.x+r.width/2-innerWidth/2)<2&&Math.abs(r.y+r.height/2-innerHeight/2)<2;
        e.value='';e.dispatchEvent(new Event('change'));return ok;
    }));
    await idle();await page.waitForTimeout(100);assert.equal(await rows.count(),2);
    assert(await match.isHidden());await press('Clear');
    if (native) {
        await setFiles(['first','second'].map(n=>path.join(native,n+'.tsv')));
        for (const cut of [80,90]) {
            await change(String(cut));verify(await save(),cut);
            await press('Next');assert.match(await p.getByRole('status').last().innerText(),/21–40/);
        }
        await press('Clear');
    }
    assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
    console.log('PASS ambiguity, spinner, cancellation, keyboard and offline comparison');
}
(async()=>{
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
    try {await check(browser);} finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
