// Synthetic-only local and production test. Set CHROME_PATH and CHROMHMM_JAR.
'use strict';
const {chromium}=require('playwright-core');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const peaks=process.env.JOINT_PEAKS==='1';
const stage=process.argv[2],base='https://skin-multisaid.com';
const samples=['SampleA','SampleB','SampleC'],chroms=['chrExample','chrSecond'];
function native(model,tables,beds) {
    const jar=process.env.CHROMHMM_JAR;
    assert.equal(require('node:crypto').createHash('sha256').update(fs.readFileSync(jar)).digest('hex'),
        '4f87091329df1148db1f3c53286efcae2502e95ca9e2310d9fb88762a1baab6d');
    const tmp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'joint-check-'));
    try {
        const dir=path.join(tmp,'input'),out=path.join(tmp,'out'),param=path.join(tmp,'model_3.txt');
        fs.mkdirSync(dir);
        fs.writeFileSync(param,model);
        for(const [key,text] of tables) fs.writeFileSync(path.join(dir,key+'_binary.txt'),text);
        require('node:child_process').execFileSync('java',['-Xmx600m','-jar',jar,'MakeSegmentation','-b','200',param,dir,out]);
        for(const sample of samples) {
            const rows=fs.readFileSync(path.join(out,sample+'_3_segments.bed'),'utf8').trim().split('\n');
            const view=chroms.flatMap(c=>beds.get(sample+'_'+c).trim().split('\n'));
            assert.deepEqual(view.sort(),rows.sort());
        }
    } finally {fs.rmSync(tmp,{recursive:true,force:true});}
}
function verifyPair(tsv,tables,beds,a,b,source) {
    const records=tsv.trim().split('\n').slice(1).map(s=>s.split('\t'));
    assert.equal(records.length,18);
    const decode=(name,chrom)=>{
        const key=name+'_'+chrom;
        const obs=tables.get(key).trim().split('\n').slice(2);
        const bins=[];
        for(const line of beds.get(key).trim().split('\n')){
            const [chr,l,r,label]=line.split('\t');
            assert.equal(chr,chrom);assert.equal(+l,bins.length*200);
            while(bins.length*200<+r)bins.push(label);
        }
        assert.equal(bins.length,240);
        return bins.map((label,i)=>obs[i].includes('2')?null:label);
    };
    for(const chr of chroms){
        const left=decode(a,chr),right=decode(b,chr);
        const valid=left.filter((x,i)=>x&&right[i]).length;
        for(let i=1;i<=3;i++)for(let j=1;j<=3;j++){
            const n=left.filter((x,t)=>x==='E'+i&&right[t]==='E'+j).length;
            assert.deepEqual(records.shift(),[source,'Synthetic','200',a,b,chr,'E'+i,'E'+j,n,n*200,valid,240-valid].map(String));
        }
    }
}
async function run(browser){
    const page=await browser.newPage({viewport:{width:1440,height:930},acceptDownloads:true,locale:'en-US'});
    const errors=[],requests=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(15000);
    if(stage) await page.route('**/*',route=>{
        const u=new URL(route.request().url()),p=path.join(stage,u.pathname,u.pathname.endsWith('/')?'index.html':'');
        return u.origin===base&&fs.existsSync(p)&&fs.statSync(p).isFile()?route.fulfill({path:p}):route.abort();
    });
    await page.goto(base+'/assays/chromatin/?analysis=local&fit=joint'+(peaks?'-peaks':'')+'#chromhmm',{timeout:180000});
    await page.evaluate(()=>document.fonts.ready);
    const panel=page.locator('#chromhmm'),training=panel.locator('.chip-training');
    const status=panel.locator('[role=status]').first();
    const btn=name=>panel.getByRole('button',{name,exact:true}),label=name=>panel.getByLabel(name,{exact:false});
    const idle=()=>page.locator('.multisaid-loading').waitFor({state:'hidden'});
    const act=async el=>{await el.focus();await el.press('Enter');await idle();assert(await el.evaluate(e=>e===document.activeElement));};
    const save=async name=>{
        // Space successive keyboard downloads to avoid a browser burst limit.
        await page.waitForTimeout(250);
        const download=page.waitForEvent('download');
        await act(btn(name));
        const d=await download;
        return [fs.readFileSync(await d.path(),'utf8'),d.suggestedFilename()];
    };
    const choose=async (name,value)=>{
        const el=label(name);await el.focus();await el.selectOption(value);await idle();
        assert(await el.evaluate(e=>e===document.activeElement));
    };
    const display=(s,c)=>choose('Display chromosome',{label:s+' · '+c});
    await idle();await page.context().setOffline(true);
    page.on('request',r=>{if(/^https?:/.test(r.url())) requests.push(r.url());});
    assert(await label(peaks?'Fit from peak files':'Fit samples jointly').isChecked());
    await act(btn('Try synthetic example'));
    assert.match(await training.innerText(),/3 samples .*2 chromosomes per sample .*1,440 bins/);
    const model=(await save('Download fitted model'))[0],trace=(await save('Export training log'))[0];
    const logs=trace.trim().split('\n').slice(1).map(r=>r.split('\t'));
    assert.equal(logs[0][3],samples.join(','));
    assert(logs.length>=2&&logs.every((r,i)=>r[4]==='2'&&r[5]==='1440'&&(!i||+r[8]>=+logs[i-1][8]-1e-8)));
    const tables=new Map(),beds=new Map();
    for(const s of samples)for(const c of chroms){
        await display(s,c);
        const [bins,file]=await save('Export binary table'),[bed,name]=await save('Export chromosome BED');
        assert.equal(file,s+'_'+c+'_binary.txt');assert(name.includes(s+'-'+c+'.bed'));
        assert.equal(bins.split('\n')[0],s+'\t'+c);
        tables.set(s+'_'+c,bins);beds.set(s+'_'+c,bed);
    }
    native(model,tables,beds);
    console.log('PASS 6 native segmentations, shared trace, model, headers and sample-specific BED names');
    for(const a of samples){
        await display(a,chroms[0]);
        for(const b of samples.filter(x=>x!==a)){
            await choose('Compare with sample',b);
            const [tsv]=await save('Export state counts (TSV)');
            verifyPair(tsv,tables,beds,a,b,'synthetic');
            const cells=await panel.locator('.chip-joint tbody td').allTextContents();
            assert.deepEqual(cells,tsv.trim().split('\n').slice(1,10).map(r=>r.split('\t')[8]));
        }
    }
    for(const width of [1440,390,320]){
        await page.setViewportSize({width,height:width===1440?930:844});
        for(const [tag,loc] of [['pair',training.locator('.chip-joint')],['fit',panel.locator('.chip-state-modes')]]){
            await loc.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
            await page.waitForTimeout(240);
            assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
            assert(await loc.evaluate(e=>e.getBoundingClientRect().right<=innerWidth));
            if(process.env.QA_DIR)await page.screenshot({path:path.join(process.env.QA_DIR,(stage?'stage':'live')+tag+width+'.png')});
        }
    }
    console.log('PASS 108 pair counts, complete-case denominators, keyboard, focus, 1440, 390 and 320');
    const inputs=[...tables.entries()].reverse().map(([name,s])=>({name:name+'.txt',mimeType:'text/plain',buffer:Buffer.from(s)}));
    const upload=label('Chromosome tables'),go=btn('Fit and segment');
    await choose('Assembly','Synthetic');
    await label('Bin size (bp)').fill('200');
    if(peaks){
        const input=name=>panel.getByLabel(name,{exact:true});
        const file=(name,text)=>({name,mimeType:'text/plain',buffer:Buffer.from(text)});
        const marks=['MarkA','MarkB'];
        const lengths='chrSecond\t48000\nchrExample\t48015\n';
        await input('Chromosome sizes').setInputFiles(file('sizes.tsv',lengths));
        for(const [k,mark] of marks.entries())await input('Mark '+(k+1)).fill(mark);
        await act(btn('Add sample'));
        await input('Sample 1').fill('SampleA');
        await input('Sample 2').fill('SampleB');
        await input('Sample 3').fill('SampleC');
        await act(go);assert.match(await status.innerText(),/SampleA needs one peak file/);
        assert(await training.isHidden());
        // Independent interval-overlap oracle, including a peak entirely in the partial last bin.
        for(const [i,sample] of samples.entries()){
            for(const [k,mark] of marks.entries()){
                const peaks=[];
                for(const [j,chrom] of chroms.entries()){
                    const d=200*(i*12+j*23+k*8);
                    const intervals=[[d+1,d+3975],[25750+d,28200+d]];
                    if(!j)intervals.push([48000,48015]);
                    const expected=tables.get(sample+'_'+chrom).trim().split('\n').slice(2);
                    assert.equal(expected.length,240);
                    expected.forEach((line,t)=>{
                        const hit=intervals.some(([a,b])=>b>t*200&&a<(t+1)*200);
                        assert.equal(line.split('\t')[k],hit?'1':'0');
                    });
                    for(const [a,b] of intervals)peaks.push([chrom,a,b,mark].join('\t'));
                }
                const bed=file(sample+'-'+mark+'.bed',peaks.join('\n')+'\n');
                if(i===1) {
                    bed.name+='.gz';bed.mimeType='application/gzip';
                    bed.buffer=require('node:zlib').gzipSync(bed.buffer);
                }
                await input(i?'Sample '+(i+1)+' · '+mark:'Peak file '+(k+1)).setInputFiles(bed);
            }
        }
        await input('Sample 3').fill('SampleB');
        await act(go);assert.match(await status.innerText(),/unique sample/);assert(await training.isHidden());
        await input('Sample 3').fill('SampleC');
        await input('Chromosome sizes').setInputFiles(file('bad.tsv','chrExample\t48000\nchrSecond\t48000\n'));
        await act(go);assert.match(await status.innerText(),/SampleA .*MarkA .*exceeds/);
        await input('Chromosome sizes').setInputFiles(file('sizes.tsv',lengths));
        await act(btn('Add mark'));assert(await input('Sample 3 · Mark 3').isVisible());
        await act(btn('Remove last mark'));assert.equal(await input('Sample 3 · Mark 3').count(),0);
        for(const width of [1440,390,320]){
            await page.setViewportSize({width,height:900});
            await input('Sample 2').evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
            await page.waitForTimeout(250);
            assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
            assert(await panel.locator('.chip-fit-peaks input').evaluateAll(es=>es.every(e=>e.getBoundingClientRect().right<=innerWidth)));
            if(process.env.QA_DIR)await page.screenshot({path:path.join(process.env.QA_DIR,(stage?'stage':'live')+'files'+width+'.png')});
        }
        await act(go);
        assert.match(await training.innerText(),/3 samples .*1,440 bins/);
        assert.equal((await save('Download fitted model'))[0],model);
        verifyPair((await save('Export state counts (TSV)'))[0],tables,beds,'SampleA','SampleB','local');
        for(const s of samples)for(const c of chroms){
            await display(s,c);
            assert.equal((await save('Export binary table'))[0],tables.get(s+'_'+c));
            assert.equal((await save('Export chromosome BED'))[0],beds.get(s+'_'+c));
            assert.equal((await panel.innerText()).includes('Last 15 bp omitted'),c===chroms[0]);
        }
        await act(btn('Remove last sample'));assert(await training.isHidden());
        await act(go);assert.match(await training.innerText(),/2 samples .*960 bins/);
        assert(await go.evaluate(e=>{
            e.focus();e.click();
            const spin=document.querySelector('.multisaid-loading');
            const ok=e===document.activeElement&&spin&&e.textContent==='Cancel training'&&!e.disabled;
            e.click();return ok;
        }));
        await idle();assert.match(await status.innerText(),/cancelled/);assert(await training.isHidden());
        await act(btn('Clear'));assert.equal(await input('Sample 2').count(),0);
        assert.equal(await input('Peak file 1').inputValue(),'');
        await label('Fit samples jointly').check();
        await choose('Assembly','Synthetic');
        await label('Bin size (bp)').fill('200');
        console.log('PASS all 2880 peak indicators, gzip, incomplete tails, sample-specific exports, invalid input, 2 and 3 samples, cancellation and clear');
    }
    await upload.setInputFiles(inputs);
    assert(await go.evaluate(e=>{
        e.focus();e.click();
        const spin=document.querySelector('.multisaid-loading');
        const ok=e===document.activeElement&&spin&&e.textContent==='Cancel training'&&!e.disabled;
        e.click();return ok;
    }));
    await idle();assert.match(await status.innerText(),/cancelled/);assert(await training.isHidden());
    for(const [files,re] of [[inputs.slice(0,2),/two sample/],[inputs.slice(1),/same chromosomes/],
        [[...inputs,inputs[0]],/Duplicate chromosome/]]){
        await upload.setInputFiles(files);
        await act(go);
        assert.match(await status.innerText(),re);assert(await training.isHidden());
    }
    await upload.setInputFiles(inputs);await act(go);
    assert.equal((await save('Download fitted model'))[0],model);
    verifyPair((await save('Export state counts (TSV)'))[0],tables,beds,'SampleA','SampleB','local');
    await label('Fit from binary tables').check();await idle();
    assert(await training.isHidden());
    await act(go);
    assert.match(await status.innerText(),/one sample/);
    await btn('Clear').click();await idle();
    assert.equal(await upload.inputValue(),'');
    assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
    console.log('PASS offline refit, single-sample guard, partial design, duplicate inputs, cancellation and reset');
}
(async()=>{
    const b=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
    try {await run(b);} finally {await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
