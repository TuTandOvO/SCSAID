'use strict';
// Set WGBS_STAGE and WGBS_CAPTURE for offline replay. With WGBS_CAPTURE alone,
// save public responses by SHA-256 of pathname+search. No flags tests production.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto');
const {WGBS_STAGE:stage,WGBS_CAPTURE:archive,WGBS_QA_DIR:out}=process.env;
const url='https://skin-multisaid.com/assays/methylation/?dataset=GSM3633635&wg.pair.sample=GSM3633992&wg.pair.locus=chr17%3A41618000-41628000&wg.pair.depth=5#wg-private-matrix';
const locus='chr17:41618000-41628000',ids=['GSM3633635','GSM3633992'];
const file=u=>path.join(archive,crypto.createHash('sha256').update(u.pathname+u.search).digest('hex'));
const isPair=u=>u.searchParams.get('locus')===locus;
async function check(browser,width) {
    const p=await browser.newPage({viewport:{width,height:920},isMobile:width<600,hasTouch:width<600});
    p.setDefaultTimeout(stage?12000:190000);
    const box=p.locator('#wg-private-matrix');
    const btn=label=>box.getByRole('button',{name:label,exact:true});
    const filter=box.getByLabel('Coverage',{exact:true});
    const spinner=p.locator('.multisaid-loading__ring');
    const idle=()=>spinner.waitFor({state:'hidden'});
    const run=box.locator('form button[type=submit]');
    const pending=[],errors=[],calls=ids.map(()=>new Map());
    let fault='',release;
    const wait=new Promise(resolve=>{release=resolve});
    p.on('pageerror',e=>errors.push(e.message));
    p.on('response',res=>{
        const u=new URL(res.url());
        if(u.origin!==new URL(url).origin)return;
        if(!res.ok()){console.log('HTTP',res.status(),u.pathname);return}
        if(!fault&&(isPair(u)||(archive&&!stage)))pending.push(res.body().then(body=>{
            if(!stage&&archive)fs.writeFileSync(file(u),body);
            if(!isPair(u))return;
            const index=ids.indexOf(u.searchParams.get('sample'));
            for(const x of JSON.parse(body).rows)calls[index].set(x.start0,x);
        }).catch(e=>errors.push(e.message)));
    });
    if(stage)await p.route('**/*',r=>{
        const u=new URL(r.request().url());
        if(u.origin!==new URL(url).origin||r.request().method()!=='GET')return r.abort();
        const local=path.join(stage,u.pathname+(u.pathname.endsWith('/')?'index.html':''));
        if(fs.existsSync(local)&&fs.statSync(local).isFile())return r.fulfill({path:local});
        if(!fs.existsSync(file(u))){console.log('Missing',u.pathname+u.search);return r.abort()}
        const body=fs.readFileSync(file(u));
        if(isPair(u)&&u.searchParams.get('sample')===ids[1]){
            if(fault==='held')return wait.then(()=>r.abort().catch(()=>{}));
            if(fault==='corrupt'&&u.searchParams.get('offset')==='100'){
                const doc=JSON.parse(body);doc.rows[0].depth+=1;return r.fulfill({json:doc});
            }
            if(fault==='empty')return r.fulfill({json:{state:'no_covered_sites',total:0,limit:100,offset:0,scope:'public',rows:[]}});
        }
        return r.fulfill({body,contentType:u.pathname.startsWith('/api/')?'application/json':undefined});
    });
    async function verify(mode){
        const [download]=await Promise.all([p.waitForEvent('download'),btn('Export matrix TSV').click()]);
        assert.equal(download.suggestedFilename(),ids[0]+'-matched-cpg.tsv');
        const [keys,...lines]=fs.readFileSync(await download.path(),'utf8').trimEnd().split('\n').map(x=>x.split('\t'));
        await Promise.all(pending);
        assert.deepEqual(calls.map(c=>c.size),[191,195]);
        const anchors=[...new Set(calls.flatMap(c=>[...c.keys()]))].sort((a,b)=>a-b)
            .filter(pos=>mode==='all'||calls.every(c=>c.has(pos)));
        assert.equal(lines.length,mode==='both'?178:208);
        assert.equal(anchors.length,lines.length);
        let sum=0;
        lines.forEach((line,i)=>{
            const row=Object.fromEntries(keys.map((k,j)=>[k,line[j]]));
            assert.deepEqual([row.chrom,+row.start0,+row.end0,row.assembly,row.sample,row.comparator,row.source_scope],
                ['chr17',anchors[i],anchors[i]+1,'hg38',...ids,'public']);
            assert.deepEqual(JSON.parse(row.applied_filters),{locus,minimum_depth:'5',libraries:ids,coverage:mode});
            const [a,b]=calls.map((c,index)=>{
                const x=c.get(anchors[i]);
                for(const key of ['m','u','depth','beta'])assert.equal(row[ids[index]+'_'+key],String(x?.[key]??'NA'));
                return x;
            });
            assert.equal(row.coverage,a&&b?'both':a?'current_only':'comparator_only');
            if(a&&b){
                const delta=a.m/(a.m+a.u)-b.m/(b.m+b.u);
                assert.ok(Math.abs(delta-Number(row.delta_beta_current_minus_comparator))<1e-12);
                sum+=delta;
            }else assert.equal(row.delta_beta_current_minus_comparator,'NA');
        });
        assert.ok(Math.abs(sum+16.22193414652969)<1e-10);
        console.log('PASS',width,mode,lines.length,'rows, all counts, coverage, provenance and signed differences');
    }
    try{
        await p.goto(url,{waitUntil:'domcontentloaded'});
        await filter.waitFor();await idle();
        assert.match(await box.innerText(),/208 positions · 178 covered in both/);
        assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        await run.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
        if(out)await p.screenshot({path:path.join(out,'pair-'+(stage?'stage':'live')+width+'.png')});
        await verify('all');
        await btn('More sites').click();
        const rows=box.locator('table[aria-label="Corrected single CpG matrix"] tbody tr');
        assert.equal(await rows.count(),58);
        await filter.focus();await filter.selectOption('both');
        assert.equal(new URL(p.url()).searchParams.get('wg.pair.coverage'),'both');
        assert.equal(await rows.count(),150);
        await verify('both');
        await btn('More sites').click();assert.equal(await rows.count(),28);
        if(stage){
            await p.reload({waitUntil:'domcontentloaded'});await filter.waitFor();await idle();
            assert.equal(await filter.inputValue(),'both');
            fault='held';await run.focus();await run.press('Enter');await spinner.waitFor();
            assert.ok(await run.evaluate(e=>e===document.activeElement));
            assert.ok(await spinner.evaluate(e=>{const b=e.getBoundingClientRect();
                return Math.abs(b.x+b.width/2-innerWidth/2)<2&&Math.abs(b.y+b.height/2-innerHeight/2)<2}));
            await run.press('Enter');await idle();release();
            assert.match(await box.innerText(),/Matrix canceled/);
            fault='corrupt';await run.press('Enter');await box.getByText(/Could not verify all/).waitFor();await idle();
            assert.equal(await btn('Export matrix TSV').count(),0);
            fault='empty';await run.press('Enter');await filter.waitFor();await idle();
            await filter.selectOption('both');
            assert.match(await box.innerText(),/No CpGs meet/);assert.ok(await btn('Export matrix TSV').isDisabled());
            await filter.selectOption('all');assert.ok(await btn('Export matrix TSV').isEnabled());
            fault='';await filter.selectOption('both');await run.click();await filter.waitFor();await idle();
            assert.equal(await filter.inputValue(),'both');
            await box.getByLabel('Compare with').selectOption('');await run.click();
            await btn('Export matrix TSV').waitFor();await idle();
            assert.equal(await filter.count(),0);
            assert.match(await box.innerText(),/191 positions/);
            console.log('PASS',width,'reload, centered spinner, cancel, focus, corrupt page, empty comparator and single library');
        }
        assert.deepEqual(errors,[]);
    }catch(e){
        console.error(width,errors,(await box.allTextContents()).join('').slice(0,580));throw e;
    }finally{release();await p.close()}
}
(async()=>{
    if(archive&&!stage)fs.mkdirSync(archive,{recursive:true});
    const b=await chromium.launch({executablePath:process.env.CHROME_PATH});
    try{for(const width of process.argv.length>2?process.argv.slice(2).map(Number):[1440,390,320])await check(b,width)}
    finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
