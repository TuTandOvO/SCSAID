// Run with playwright-core, CHROME_PATH and the directory of raw public interval pages.
// Pass an optional staging root as argument 3, otherwise the production site is tested.
'use strict';
const {chromium}=require('playwright-core');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const base='https://skin-multisaid.com',dir=process.argv[2],stage=process.argv[3];
const bundled=stage&&!fs.existsSync(path.join(stage,'assets/atac-panel-counts.json'));
const source=new Map();
for(const name of fs.readdirSync(dir).filter(n=>/^GSM\d+-[A-Z0-9]+\.json$/.test(n))){
    const gene=name.split('-')[1].slice(0,-5);
    for(const page of JSON.parse(fs.readFileSync(path.join(dir,name)))) for(const row of page.rows) {
        page.libraries.forEach((lib,i)=>{
            const key=row.element+'/'+lib.accession;
            assert(!source.has(key));
            source.set(key,{gene,chr:page.chrom,start:row.start0,end:row.end0,nuclei:lib.nuclei,total:lib.ccre_insertions,
                count:row.insertions[i],rate:row.per_million_ccre_insertions[i]});
        });
    }
}
assert.equal(source.size,8918);
async function test(browser){
    const p=await browser.newPage({viewport:{width:1440,height:950},locale:'en-US',acceptDownloads:true});
    const errors=[];
    let mode=stage?'bad':'real';
    p.on('pageerror',e=>errors.push(e.message));
    p.setDefaultTimeout(120000);
    if(bundled) assert(fs.readFileSync(path.join(stage,'assets/assay-supplement.js'),'utf8').includes('new Response('));
    if(stage) await p.route(base+'/**',async route=>{
        const {pathname}=new URL(route.request().url());
        const f=path.join(stage,pathname,pathname.endsWith('/')?'index.html':'');
        if(pathname.endsWith('/atac-panel-counts.json')){
            if(mode==='bad') return route.fulfill({json:{counts:{}}});
            if(mode==='fail') return route.fulfill({status:503});
            if(mode==='slow') await new Promise(resolve=>setTimeout(resolve,1600));
        }
        if(fs.existsSync(f)&&fs.statSync(f).isFile()) return route.fulfill({path:f});
        return route.continue();
    });
    await p.goto(base+'/assays/accessibility/?dataset=human%3AGSE312129%3AGSM9338143#atac-expanded-pairs',{waitUntil:'domcontentloaded'});
    const panel=p.locator('#atac-expanded-pairs'), host=panel.locator('#atac-library-counts');
    const btn=name=>panel.getByRole('button',{name,exact:true});
    const show=btn('Compare 14 libraries'),hide=btn('Hide library comparison');
    const spin=p.locator('.multisaid-loading__ring');
    const settle=()=>spin.waitFor({state:'hidden'});
    const gene=panel.getByLabel('Panel gene',{exact:true}),threshold=panel.getByLabel('Show pairs',{exact:true});
    const choose=host.getByLabel('Regulatory element',{exact:true}), units=host.getByLabel('Display',{exact:true});
    const rows=host.locator('li'), download=btn('Download library counts');
    const focused=b=>b.evaluate(e=>e===document.activeElement);
    await show.waitFor();await settle();
    console.log('Loaded the eight-gene panel');
    if(stage&&!bundled) {
        for(mode of ['bad','fail']){
            await show.click();
            await panel.getByText(/Library counts could not be verified/).waitFor({timeout:10000});await settle();
            assert(await focused(show));assert(!await host.isVisible());
        }
        mode='slow';
        await show.click();await spin.waitFor({timeout:6000});
        const box=await spin.boundingBox();
        assert(Math.abs(box.x+box.width/2-720)<2&&Math.abs(box.y+box.height/2-475)<2);
        await gene.selectOption('KRT14');assert.equal(await gene.inputValue(),'KRT14');
        await btn('Cancel library comparison').click();await settle();
        await p.waitForTimeout(1800);assert(!await host.isVisible());assert(await focused(show));
        await gene.selectOption('');mode='real';
        console.log('Passed checksum failure, HTTP error, centered spinner, usable filters and cancellation');
    }
    await show.click();await hide.waitFor();await settle();assert(await focused(hide));
    assert.equal(await rows.count(),14);assert.equal(await choose.locator('option').count(),12);
    await threshold.selectOption('all');assert.equal(await choose.locator('option').count(),637);
    await choose.selectOption('EH38E3229938');
    const read=async expected=>{
        const [file]=await Promise.all([p.waitForEvent('download'),download.click()]);
        const table=fs.readFileSync(await file.path(),'utf8').trimEnd().split('\n').slice(1);
        const seen=new Set();
        for(const line of table){
            const [study,build,scope,gene,region,chrom,lo,hi,label,id,nuclei,count,total,rate]=line.split('\t');
            const key=region+'/'+id,r=source.get(key);assert(r&&!seen.has(key));seen.add(key);
            assert.deepEqual([study,build,scope,gene,chrom,+lo,+hi,+nuclei,+count,+total],
                ['GSE312129','GRCh38','whole_library',r.gene,r.chr,r.start,r.end,r.nuclei,r.count,r.total]);
            assert(Math.abs(+rate-r.rate)<0.00000051 && +rate===r.count*1e6/r.total);
            assert.match(label,/^(SSc|HC)\d+$/);
        }
        assert.equal(seen.size,expected);
        console.log('Verified',expected,'rows against public intervals');
    };
    await read(8918);
    for(const width of [1440,390,320]){
        await p.setViewportSize({width,height:950});
        await units.selectOption('rate');
        await host.evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));
        await p.waitForTimeout(450);
        await settle();
        assert(await host.locator('h4').evaluate(h=>{
            const b=h.getBoundingClientRect();
            return h.contains(document.elementFromPoint(b.left+5,b.top+b.height/2));
        }));
        assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
        assert.equal(await host.locator('.panel-current a').innerText(),'SSc1');
        const weights=await host.evaluate(el=>['button','h4','li'].map(s=>getComputedStyle(el.querySelector(s)).fontWeight));
        assert.deepEqual(weights,['200','300','300']);
        if(process.env.QA_DIR) await p.screenshot({path:path.join(process.env.QA_DIR,(bundled?'preview':stage?'stage':'live')+width+'.png')});
        for(const unit of ['raw','rate']){
            await units.selectOption(unit);
            const values=await rows.evaluateAll(items=>items.map(el=>[el.querySelector('a').href,el.querySelector('span').textContent]));
            for(const [href,display] of values){
                const params=new URL(href).searchParams;
                const r=source.get('EH38E3229938/'+params.get('dataset'));
                assert.deepEqual([params.get('chrom'),+params.get('start'),+params.get('end')],[r.chr,r.start,r.end]);
                const expected=unit==='raw'?r.count:r.count*1e6/r.total;
                assert(Math.abs(Number(display.replaceAll(',',''))-expected)<0.0000051);
            }
        }
        console.log('Passed',width,'px, raw counts, rates, links and typography');
    }
    await host.getByLabel('Library order').selectOption('high');
    const numbers=(await rows.locator('span').allTextContents()).map(s=>Number(s.replaceAll(',','')));
    assert.deepEqual(numbers,[...numbers].sort((a,b)=>b-a));
    const query=panel.getByRole('searchbox');
    await query.fill('absent');assert(await download.isDisabled());assert.equal(await rows.count(),0);
    await query.fill('EH38E3229938');await read(14);
    await query.fill('');await gene.selectOption('ACTA2');await read(71*14);
    await hide.click();assert(await focused(show));assert(!await host.isVisible());
    assert.deepEqual(errors,[]);
    console.log('PASS library comparison and filtered exports');
}
(async()=>{
    const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
    try{await test(browser);}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
