// CHROME_PATH and playwright-core. Optional public build path enables offline reference checks.
'use strict';
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const stage=process.argv[2],base='https://skin-multisaid.com',out=process.env.QA_DIR;
const native=process.env.CICERO_TRIO;
if (native&&!stage) throw Error('Reference files are restricted to offline staging.');
const parse=s=>s.trimEnd().split('\n').map(line=>line.split('\t'));
const key=(a,b)=>[a,b].sort().join('|');
function reference(files) {
    const rows=new Map();
    for (const [i,file] of files.entries()) {
        const source=parse(fs.readFileSync(file,'utf8'));
        assert.deepEqual(source.shift(),['peak1','peak2','coaccess']);
        for (const [a,b,x] of source) {
            const pair=key(a,b),scores=rows.get(pair)||['Absent','Absent','Absent'];
            assert.equal(scores[i],'Absent');scores[i]=x;rows.set(pair,scores);
        }
    }
    return rows;
}
function verify(rows,ref,min=0.1,all=false) {
    const seen=new Set(),counts={};
    for(const [source,assembly,mode,threshold,a,b,n,x,y,z,kind] of rows) {
        assert.deepEqual([source,assembly,mode,+threshold],['local','GRCh38','BED0',min]);
        const pair=key(a,b),scores=ref.get(pair);
        assert(scores&&!seen.has(pair));seen.add(pair);
        const present=scores.filter(v=>v!=='Absent').length;
        assert.equal(+n,present);
        if (all) assert.equal(present,3);
        for (const [i,v] of [x,y,z].entries()) {
            if (scores[i]==='Absent'||scores[i]==='NA') assert.equal(v,scores[i]);
            else assert.equal(Number(v),Number(scores[i]));
        }
        const values=scores.map(Number);
        const expected=present<3?'Missing in some runs':scores.includes('NA')?'Unscored':
            values.includes(0)?'Measured zero':values.some(v=>Math.abs(v)<min)?'Below cutoff':
            values.every(v=>v>0)||values.every(v=>v<0)?'Same sign':'Mixed signs';
        assert.equal(kind,expected);
        counts[kind]=(counts[kind]||0)+1;
    }
    assert.equal(seen.size,all?1162:12057);
    if (min===0.1&&!all)assert.deepEqual(counts,{'Missing in some runs':10895,Unscored:11,
        'Measured zero':842,'Below cutoff':269,'Same sign':38,'Mixed signs':2});
}
async function check(browser) {
    const page=await browser.newPage({viewport:{width:1440,height:960},acceptDownloads:true,locale:'en-US'});
    const errors=[],requests=[];
    page.on('pageerror',e=>errors.push(e.message));
    if(stage) await page.route('**/*',route=>{
        const u=new URL(route.request().url());
        const f=path.join(stage,u.pathname,u.pathname.endsWith('/')?'index.html':'');
        if (u.origin===base&&fs.existsSync(f)&&fs.statSync(f).isFile())return route.fulfill({path:f});
        return route.abort('internetdisconnected');
    });
    page.setDefaultTimeout(10000);
    console.log('Loading the calculator');
    await page.goto(base+'/assays/accessibility/?analysis=local#coaccessibility',{timeout:240000});
    const panel=page.locator('#coaccessibility'),button=name=>panel.getByRole('button',{name,exact:true});
    const spin=page.locator('.multisaid-loading'),idle=()=>spin.waitFor({state:'hidden'});
    const status=panel.getByRole('status').first(),table=panel.locator('tbody tr');
    const coverage=panel.getByRole('combobox',{name:'Minimum runs present'}),category=panel.getByRole('combobox',{name:'Comparison',exact:true});
    const min=panel.locator('input[type=number]'),query=panel.locator('input[type=search]');
    const focused=loc=>loc.evaluate(el=>document.activeElement===el);
    const press=async name=>{
        const b=button(name);await b.focus();await b.press('Enter');await idle();assert(await focused(b));
    };
    const save=async()=>{
        const [dl]=await Promise.all([page.waitForEvent('download'),button('Export filtered TSV').click()]);
        await idle();const data=parse(fs.readFileSync(await dl.path(),'utf8'));
        const h=data.shift();
        assert.deepEqual(h.slice(0,7),['source','assembly','coordinates','minimum_abs_score','peak1','peak2','runs_present']);
        assert.deepEqual(h.slice(7),[...Array.from({length:h.length-8},(_,i)=>'run_'+(i+1)),'comparison']);
        return data;
    };
    const add=async files=>{
        const [chooser]=await Promise.all([page.waitForEvent('filechooser'),button('Add TSV runs').press('Enter')]);
        assert(chooser.isMultiple());await chooser.setFiles(files);await idle();
    };
    await button('Try three runs').waitFor();await idle();await page.context().setOffline(true);
    page.on('request',r=>{if(['xhr','fetch'].includes(r.resourceType()))requests.push(r.url());});
    for(const width of [1440,390,320]) {
        await page.setViewportSize({width,height:960});
        console.log('Checking',width);
        await press('Try three runs');
        assert.match(await status.innerText(),/8 unique pairs · 5 present in all runs/);
        assert.equal(await table.count(),8);
        const rows=await save();
        assert.deepEqual(rows.map(r=>r.at(-1)),['Same sign','Mixed signs','Below cutoff','Measured zero','Unscored',
            'Missing in some runs','Missing in some runs','Missing in some runs']);
        assert.deepEqual(rows.map(r=>+r[6]),[3,3,3,3,3,2,1,1]);
        assert.deepEqual(rows[4].slice(7,10),['NA','0.3','0']);
        assert.deepEqual(rows[7].slice(7,10),['Absent','Absent','-0.2']);
        const same=panel.getByRole('combobox',{name:'Minimum same-sign runs'});
        const direction=panel.getByRole('combobox',{name:'Direction',exact:true});
        await same.selectOption('2');assert.equal(await table.count(),3);
        await direction.selectOption('unopposed');assert.equal(await table.count(),2);
        await direction.selectOption('positive');assert.equal(await table.count(),3);
        await direction.selectOption('negative');assert.equal(await table.count(),0);
        await direction.selectOption('opposed');assert.equal(await table.count(),1);
        const [subset]=await Promise.all([page.waitForEvent('download'),button('Export filtered TSV').click()]);
        const [columns,record]=parse(fs.readFileSync(await subset.path(),'utf8'));
        assert.deepEqual(columns.slice(4,11),['minimum_same_sign_runs','direction','peak1','peak2','runs_present','positive_runs','negative_runs']);
        assert.deepEqual(record.slice(4),['2','opposed','chr1:100-200','chr1:500-600','3','2','1','0.4','-0.5','0.2','Mixed signs']);
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
        if(out){
            await same.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
            await page.waitForTimeout(250);
            await page.screenshot({path:path.join(out,(stage?'stage':'live')+'signs'+width+'.png')});
        }
        await same.selectOption('0');assert(await direction.isHidden());
        assert.equal(await table.count(),8);
        console.log('PASS',width,'same-sign support, opposition and full score export');
        await coverage.selectOption('3');assert.equal(await table.count(),5);
        await category.selectOption('Same sign');assert.equal(await table.count(),1);
        await min.fill('0.11');assert.equal(await table.count(),0);
        await min.fill('0.1');assert.deepEqual(await save(),[rows[0]]);
        await category.selectOption('');await query.fill('chr1:500-600');assert.equal(await table.count(),1);
        await query.fill('');await panel.evaluate(el=>scrollTo({top:el.getBoundingClientRect().top+scrollY-85,behavior:'instant'}));
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
        if(out)await page.screenshot({path:path.join(out,(stage?'stage':'live')+width+'.png')});
        await press('Clear');await page.waitForTimeout(1100);
        console.log('PASS',width,'all categories, minimum coverage, cutoff, keyboard, filters and export');
    }
    const assembly=panel.getByRole('combobox',{name:'Assembly',exact:true});
    const file=(i,x=i%2?0.25:-0.5,build='GRCh38',source='local')=>({
        name:'library-'+i+'.tsv',mimeType:'text/tab-separated-values',
        buffer:Buffer.from('Peak1\tPeak2\tcoaccess\tassembly\tsource\n'+
            (i%2?'chr2_11_20\tchr2_301_350':'chr2_301_350\tchr2_11_20')+'\t'+x+'\t'+build+'\t'+source+'\n')
    });
    const run=()=>press('Compare files');
    await assembly.selectOption('GRCh38');
    await add([file(1),file(2),file(3,0,'GRCh37')]);await run();
    assert.match(await status.innerText(),/Run 3.*assembly/);
    await button('Remove run 3').click();await add([file(3,0,'GRCh38','synthetic')]);await run();
    assert.match(await status.innerText(),/Keep synthetic/);
    await button('Remove run 3').click();await add([file(3,2)]);await run();
    assert.match(await status.innerText(),/score from/);assert.equal(await table.count(),0);
    await button('Remove run 3').click();
    await add(Array.from({length:30},(_,i)=>file(i+3,(i+1)/31)));await run();
    assert.match(await status.innerText(),/32 runs · 1 unique/);
    const [row]=await save();assert.equal(+row[6],32);assert.equal(row.length,40);
    assert.equal(row.at(-1),'Below cutoff');
    await min.fill('0.03');assert.equal((await save())[0].at(-1),'Mixed signs');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320);
    await add([file(33)]);assert.match(await status.innerText(),/up to 32/);
    await button('Remove run 18').click();await run();
    assert.match(await status.innerText(),/31 runs/);
    await press('Clear');assert.equal(await panel.locator('.cicero-saved:visible').count(),0);
    console.log('PASS bulk upload, BED conversion, reverse order, removal, 32 runs, capacity, source and assembly checks');
    await assembly.selectOption('GRCh38');
    await add([file(1,0.5),file(2,0.5),file(3,-0.5)]);await run();
    assert.match(await status.innerText(),/identical pairs and scores include 2 and 1/);
    await press('Clear');
    if (stage) {
        await assembly.selectOption('GRCh38');
        const rows=Array.from({length:250000},(_,i)=>'chr2_11_20\tchr2_'+(301+i)+'_'+(350+i)+'\t0.3\n');
        const large=(id,count)=>({...file(id),buffer:Buffer.from('Peak1\tPeak2\tcoaccess\n'+rows.slice(0,count).join(''))});
        const exact=[large(1,250000),large(2,250000),large(3,250000),large(4,250000)];
        const timed=async()=>{
            await button('Compare files').press('Enter');await spin.waitFor();
            await spin.waitFor({state:'hidden',timeout:90000});
        };
        await add(exact);await timed();assert.match(await status.innerText(),/250000 unique pairs · 250000 present in all/);
        const support=panel.getByRole('combobox',{name:'Minimum same-sign runs'});
        await support.focus();await support.selectOption('4');
        assert(await focused(support));assert(await button('Clear').isEnabled());await idle();
        assert.match(await panel.getByRole('status').last().innerText(),/250000 pairs/);
        await min.fill('0.4');await min.fill('0.2');await idle();
        assert.match(await panel.getByRole('status').last().innerText(),/250000 pairs/);
        await support.selectOption('2');await idle();
        await add([file(5)]);await timed();assert.match(await status.innerText(),/1,000,000/);
        assert.equal(await table.count(),0);await press('Clear');
        await assembly.selectOption('GRCh38');
        await add([file(1),file(2),{...file(3),buffer:Buffer.alloc(32*1024**2+1)}]);
        await run();assert.match(await status.innerText(),/32 MiB/);await press('Clear');
        console.log('PASS 1000000 entries, rejection at 1000001, overlapping filters, file size and no partial tables');
    }
    if (native) {
        const sources=[1,2,3].map(i=>path.join(native,'s'+i+'.tsv'));
        const ref=reference(sources);
        await assembly.selectOption('GRCh38');await panel.getByRole('combobox',{name:'Peak format'}).selectOption('bed');
        await add(sources);await run();verify(await save(),ref);
        await coverage.selectOption('3');await min.fill('0.2');verify(await save(),ref,0.2,true);
        await button('Next').click();assert.match(await panel.getByRole('status').last().innerText(),/21–40/);
        await press('Clear');
        console.log('PASS all 12057 native pairs, every per-run value, 1162 complete rows, threshold changes and paging');
    }
    const fit=page.locator('#cicero-fit'),fitButton=name=>fit.getByRole('button',{name,exact:true});
    for(const demo of ['Try synthetic example','Try second example']) {
        await fitButton(demo).click();await fit.locator('tbody tr').first().waitFor();await idle();
        await fitButton('Add as next run').click();
    }
    assert.equal(await panel.locator('.cicero-saved:visible').count(),2);
    await fitButton('Add as next run').click();assert.match(await fit.innerText(),/already in the other run/);
    await add([file(3,0.3,'GRCh38','synthetic')]);await press('Compare runs');
    assert.match(await status.innerText(),/Synthetic example.*3 runs/);
    await page.evaluate(()=>{
        const read=Blob.prototype.arrayBuffer;
        Blob.prototype.arrayBuffer=async function(){await new Promise(resolve=>setTimeout(resolve,650));return read.call(this);};
    });
    const trigger=button('Compare runs');await trigger.focus();await trigger.press('Enter');await spin.waitFor();
    assert(await focused(trigger));assert(await spin.evaluate(el=>{
        const box=el.getBoundingClientRect();
        return Math.abs(box.x+box.width/2-innerWidth/2)<2&&Math.abs(box.y+box.height/2-innerHeight/2)<2&&getComputedStyle(el).pointerEvents==='none';
    }));
    await button('Clear').click();await idle();await page.waitForTimeout(800);
    assert.equal(await table.count(),0);assert.match(await status.innerText(),/cleared/);
    assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
    console.log('PASS saved fits plus TSV, focus, cancellation, no stale output and offline privacy');
}
(async()=>{
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
    try {await check(browser);} catch(error) {console.error(error);process.exitCode=1;} finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
