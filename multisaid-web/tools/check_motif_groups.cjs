// Run with CHROME_PATH, playwright-core and chromVAR. Optional positional argument is a staged site root.
'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {chromium}=require('playwright-core');
const stage=process.argv[2],base='https://skin-multisaid.com';
const source=fs.readFileSync(path.join(__dirname,'../shared_web/assets/atac-samples.js'),'utf8');
const {motifExample,motifWriter}=Function(source.slice(source.indexOf('function motifExample('),
    source.indexOf('function motifCalculator('))+';return {motifExample,motifWriter};')();

function reference(dir) {
    const file=name=>path.join(dir,name);
    fs.writeFileSync(file('helper.R'),motifWriter());
    fs.writeFileSync(file('library.tsv'),motifExample());
    execFileSync(process.env.RSCRIPT||'Rscript',['--vanilla',path.join(__dirname,'check_chromvar_reference.R'),
        file('helper.R'),file('library.tsv'),file('native.tsv')],{stdio:'inherit'});
    return fs.readFileSync(file('native.tsv'),'utf8').trim().split('\n').slice(1).map(line=>line.split('\t'));
}

function verify(text,ref,reverse) {
    const lines=text.trim().split('\n').slice(1);
    assert.equal(lines.length,3);
    const seen=new Set();
    let prev=Infinity;
    for (const line of lines) {
        const fields=line.split('\t'),name=fields[1];
        assert.equal(fields.length,17);
        assert.equal(fields[0],'synthetic');
        assert.equal(fields[4],'36');assert.equal(fields[5],'0');
        const mean=[];
        for (const offset of [6,11]) {
            const early=(offset===6)!==reverse;
            assert.equal(fields[offset],early?'Early':'Late');
            const z=ref.filter(([motif,id,,v])=>motif===name&&(+id.slice(4)<=18)===early&&v!=='NA').map(row=>+row[3]);
            const avg=z.reduce((a,b)=>a+b,0)/z.length;
            const sd=Math.sqrt(z.reduce((s,v)=>s+(v-avg)**2,0)/(z.length-1));
            assert.equal(+fields[offset+1],18);
            assert.equal(+fields[offset+2],z.length);
            assert(Math.abs(+fields[offset+3]-avg)<1e-10);
            assert(Math.abs(+fields[offset+4]-sd)<1e-10);
            mean.push(avg);
        }
        assert(Math.abs(+fields[16]-mean[1]+mean[0])<1e-10);
        assert(Math.abs(+fields[16])<=prev);
        prev=Math.abs(+fields[16]);
        seen.add(name);
    }
    assert.equal(seen.size,3);
}

async function check(browser,dir) {
    const page=await browser.newPage({locale:'en-US',acceptDownloads:true});
    const errors=[],requests=[];
    page.on('pageerror',e=>errors.push(e.message));
    if (stage) await page.route(base+'/**',r=>{
        const u=new URL(r.request().url());
        const f=path.join(stage,u.pathname,u.pathname.endsWith('/')?'index.html':'');
        return fs.existsSync(f)&&fs.statSync(f).isFile()?r.fulfill({path:f}):r.abort();
    });
    await page.goto(base+'/assays/accessibility/?analysis=local#motif-deviations',{timeout:180000});
    await page.evaluate(()=>document.fonts.ready);
    await page.context().setOffline(true);
    page.on('request',r=>{if(['fetch','xhr'].includes(r.resourceType())) requests.push(r.url());});
    const ref=reference(dir);
    const panel=page.locator('#motif-deviations'),group=panel.locator('.motif-groups');
    const idle=()=>page.locator('.multisaid-loading').waitFor({state:'hidden'});
    const button=name=>panel.getByRole('button',{name,exact:true});
    const press=async name=>{const b=button(name);await b.focus();await b.press('Enter');await idle();};
    const download=async name=>{
        // Space out automated saves to avoid Chromium's burst limit across viewport runs.
        await page.waitForTimeout(300);
        const [d]=await Promise.all([page.waitForEvent('download'),press(name)]);
        return fs.readFileSync(await d.path(),'utf8');
    };
    const run='Compare all motifs',save='Export group TSV';
    const rows=group.locator('.motif-group-row'),find=group.getByRole('searchbox');
    const upload=async s=>{
        await group.locator('input[type=file]').setInputFiles({name:'labels.tsv',mimeType:'text/plain',buffer:Buffer.from(s)});
        await idle();
    };
    for (const width of [1440,390,320]) {
        await page.setViewportSize({width,height:950});
        await press('Try synthetic example');
        await press('Compare cell groups');
        await press('Try example groups');
        await press(run);
        await rows.first().waitFor();
        assert.equal(await rows.count(),3);
        assert(await button(run).evaluate(b=>b===document.activeElement));
        assert(await group.evaluate(e=>e.scrollWidth<=e.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1));
        await group.evaluate(e=>e.scrollIntoView({block:'start',behavior:'instant'}));
        await page.waitForTimeout(200);
        if (process.env.QA_DIR) await page.screenshot({path:path.join(process.env.QA_DIR,(stage?'stage':'live')+width+'.png')});
        await rows.first().evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
        if (process.env.QA_DIR) await page.screenshot({path:path.join(process.env.QA_DIR,(stage?'stage':'live')+'-bars'+width+'.png')});
        const rawFile=await download(save);
        await press('Check depth sensitivity');
        assert(await button('Hide depth check').evaluate(b=>b===document.activeElement));
        const min=group.getByLabel('Minimum per group per band'),widthSelect=group.getByLabel('Band width');
        const direction=group.getByLabel('Depth result');
        await min.selectOption('10');await widthSelect.selectOption('1');
        assert.match(await group.innerText(),/3 of 3 motifs have shared depth support/);
        assert(await group.evaluate(e=>e.scrollWidth<=e.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1));
        await min.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
        if (process.env.QA_DIR) await page.screenshot({path:path.join(process.env.QA_DIR,(stage?'stage':'live')+'-depth'+width+'.png')});
        const depthFile='Export depth TSV';
        const depthRows=async()=> (await download(depthFile)).trim().split('\n').slice(1).map(l=>l.split('\t'));
        const counts=Array(37).fill(0);
        for(const line of motifExample().trim().split('\n').slice(3)) {
            for(const item of line.split('\t')[4].split(',')) {
                const [id,n]=item.split(':').map(Number);counts[id]+=n;
            }
        }
        for (const res of ['1','2']) {
            await widthSelect.selectOption(res);
            const data=await depthRows();
            assert.equal(data.length,3);
            for(const fields of data) {
                assert.equal(fields.length,13);
                assert.deepEqual(fields.slice(2,6),['Early','Late',res,'10']);
                // The synthetic library has only one shared band at this threshold.
                const sums=[0,0],ns=[0,0];
                for(const [motif,id,,z] of ref) {
                    const cell=+id.slice(4),side=Number(cell>18);
                    if (motif!==fields[1]||z==='NA'||counts[cell]<128||counts[cell]>=128*(res==='1'?2:Math.SQRT2)) continue;
                    sums[side]+=Number(z);ns[side]++;
                }
                assert(ns.every(n=>n>=10));
                assert.deepEqual(fields.slice(9).map(Number),[1,...ns,Math.min(...ns)]);
                const expected=sums[1]/ns[1]-sums[0]/ns[0];
                assert(Math.abs(+fields[7]-expected)<1e-10);
                assert.equal(fields[8],expected*Number(fields[6])<0?'Direction changed':'Same direction');
            }
        }
        await min.selectOption('20');
        assert.match(await group.innerText(),/No band meets the minimum/);
        await direction.selectOption('Direction changed');assert.equal(await rows.count(),0);
        const empty=await depthRows();
        assert.equal(empty.length,3);
        assert(empty.every(f=>f[7]==='NA'&&f[8]==='Insufficient support'&&f[12]==='0'));
        await direction.selectOption('Insufficient support');assert.equal(await rows.count(),3);
        await min.selectOption('5');assert.equal(await rows.count(),0);
        assert.equal(await download(save),rawFile);
        await press('Hide depth check');
        assert.equal(await rows.count(),3);
        assert(await button(depthFile).isHidden());
        console.log('PASS',width,'depth sensitivity, both band widths against native R, thresholds, filters, export and reset');
        await find.fill('Demo-B');assert.equal(await rows.count(),1);
        await rows.first().press('Enter');await idle();
        assert.equal(await panel.locator('select').first().inputValue(),'1');
        verify(await download(save),ref,false);
        await group.getByLabel('Group A').selectOption('Late');
        assert.equal(await rows.count(),0);
        await press(run);
        assert.match(await group.innerText(),/two different/);
        await group.getByLabel('Group B').selectOption('Early');
        await press(run);
        verify(await download(save),ref,true);
        await press('Clear');assert.equal(await group.count(),0);
        console.log('PASS',width,'group scores, SD, omissions, sign, filters, keyboard, export and reset');
    }
    await press('Try synthetic example');await press('Compare cell groups');
    assert.equal((await download('Download cell list')).split('\n').length,38);
    for(const input of ['Cell01\tA\nCell01\tB','Cell01\tA\nCell99\tB','Cell01\tA\nCell02\t=B']) {
        await upload('cell\tgroup\n'+input);
        assert(await button(run).isHidden());assert.equal(await rows.count(),0);
    }
    await upload('cell\tgroup\nCell01\tOne\nCell36\tTwo\nCell02\t\n');
    await press(run);
    assert.match(await group.innerText(),/34 unassigned/);
    for (const line of (await download(save)).trim().split('\n').slice(1)) {
        const values=line.split('\t');
        assert.equal(values[10],'NA');assert.deepEqual(values.slice(13),['0','NA','NA','NA']);
    }
    assert(await button(run).evaluate(b=>{
        b.focus();b.click();
        const spinner=document.querySelector('.multisaid-loading'),r=spinner.getBoundingClientRect();
        const ok=b===document.activeElement&&b.textContent==='Cancel comparison'&&getComputedStyle(spinner).pointerEvents==='none'
            &&Math.abs(r.x+r.width/2-innerWidth/2)<2&&Math.abs(r.y+r.height/2-innerHeight/2)<2;
        b.click();return ok;
    }));
    await idle();await page.waitForTimeout(100);
    assert.match(await group.innerText(),/cancelled/);assert.equal(await rows.count(),0);
    await button(run).evaluate(b=>{
        b.click();
        const select=b.parentElement.querySelector('select');
        select.selectedIndex=1;select.dispatchEvent(new Event('change'));
    });
    await idle();assert.equal(await rows.count(),0);
    await press('Clear');
    const names=Array.from({length:17},(_,i)=>i===16?'X'.repeat(150):'T'+i);
    const tied=motifExample().replace(/^motifs\t.*$/m,'motifs\t'+names.join('\t'))
        .replace(/^(\d+\tPeak\d+\t)([^\t]+)/gm,(_,prefix,s)=>prefix+
            (s.split(',').includes('1')?names.map((_,i)=>i+1).join(','):'-'));
    await panel.locator('input[type=file]').setInputFiles({name:'local.tsv',mimeType:'text/plain',buffer:Buffer.from(tied)});
    await press('Calculate');await press('Compare cell groups');
    assert(await button('Try example groups').isHidden());
    await upload('\uFEFFcell\tgroup\r\nCell28\tType B\r\nCell13\t细胞 A\r\nCell14\tOther\r\nCell15\tType B\r\n');
    await press(run);
    assert.equal(await rows.count(),8);
    await press('Next differences');await press('Next differences');
    assert.equal(await rows.count(),1);
    assert(await rows.first().evaluate(e=>e.clientWidth>=e.scrollWidth&&document.documentElement.scrollWidth<=innerWidth+1));
    const exported=(await download(save)).trim().split('\n').slice(1).map(s=>s.split('\t'));
    assert.deepEqual(exported.map(row=>row[1]),names);
    for (const row of exported) {
        assert.deepEqual(row.slice(4,9),['36','32','Type B','2','2']);
        assert.deepEqual(row.slice(11,14),['细胞 A','1','1']);
        assert.equal(row[0],'local');
    }
    await press('Previous differences');assert.equal(await rows.count(),8);
    await press('Try synthetic example');assert.equal(await group.count(),0);
    assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
    console.log('PASS template, cancellation, loading, invalid labels, unassigned cells and offline execution');
}

(async()=>{
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'motif-groups-'));
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
    try {await check(browser,dir);} finally {await browser.close();fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
