'use strict';
// With WGBS_STAGE, replay captured public responses from WGBS_CAPTURE only.
// Otherwise read the production page and compare every export to its API calls.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {WGBS_STAGE:stage,WGBS_CAPTURE:archive,WGBS_QA_DIR:out}=process.env;
const base='https://skin-multisaid.com',human='chr17:41618000-41628000',mouse='chr11:100201161-100209548';
const scenarios={
    human:['GSM3633635','human',human,3,208,139],
    dorsal:['GSM7295273','dorsal',mouse,12,131,70],
    tail:['GSM8800284','tail',mouse,10,131,71],
    short:['GSM7295273','dorsal','chr11:100201161-100202661',12,7,7]
};
const fixture=u=>path.join(archive,crypto.createHash('sha256').update(u.pathname+u.search).digest('hex'));
const close=(actual,x)=>assert(Math.abs(+actual-x)<1e-12,actual+' differs from '+x);
async function check(browser,name,width) {
    const [sample,cohort,locus,n,total,common]=scenarios[name];
    const page=await browser.newPage({viewport:{width,height:980},hasTouch:width<600,isMobile:width<600,acceptDownloads:true});
    page.setDefaultTimeout(stage?15000:210000);
    const url=new URL('/assays/methylation/',base);
    url.search=new URLSearchParams({dataset:sample,'wg.pair.sample':'cohort','wg.pair.locus':locus,'wg.pair.depth':'5'});
    url.hash='wg-private-matrix';
    const box=page.locator('#wg-private-matrix'),spin=page.locator('.multisaid-loading__ring');
    const idle=()=>spin.waitFor({state:'hidden'}),button=label=>box.getByRole('button',{name:label,exact:true});
    const submit=box.locator('form button[type=submit]'),filter=box.getByLabel('Coverage',{exact:true});
    const matrix='Export matrix TSV',summary='Export region summary TSV';
    const errors=[],pending=[],columns=new Map(),missing=[];
    let doc,fault='';
    const sites=u=>u.searchParams.get('view')==='sites'&&u.searchParams.get('locus')===locus;
    page.on('pageerror',e=>errors.push(e.message));
    page.on('response',r=>{
        const u=new URL(r.url());
        if(!r.ok()||fault||u.origin!==base)return;
        if (u.pathname.endsWith('/wgbs.json')) pending.push(r.json().then(data=>{if(data.cohorts)doc=data;}));
        if (sites(u)) pending.push(r.json().then(data=>{
            const s=u.searchParams.get('sample');
            if (!columns.has(s)) columns.set(s,new Map());
            for(const row of data.rows)columns.get(s).set(row.start0,{...row,source_page_offset:data.offset});
        }));
    });
    if(stage)await page.route('**/*',r=>{
        const u=new URL(r.request().url());
        if(u.origin!==base||r.request().method()!=='GET') return r.abort();
        const local=path.join(stage,u.pathname,u.pathname.endsWith('/')?'index.html':'');
        if(fs.existsSync(local)&&fs.statSync(local).isFile())return r.fulfill({path:local});
        if(!fs.existsSync(fixture(u))){missing.push(u.pathname+u.search);return r.abort();}
        const body=fs.readFileSync(fixture(u));
        if(sites(u)&&u.searchParams.get('sample')!==sample&&fault) {
            if(fault==='slow')return new Promise(resolve=>setTimeout(resolve,800)).then(()=>r.abort().catch(()=>{}));
            if(fault==='empty')return r.fulfill({json:{state:'no_covered_sites',total:0,limit:100,offset:0,scope:'public',rows:[]}});
            const data=JSON.parse(body);data.rows[0].m++;
            return r.fulfill({json:data});
        }
        return r.fulfill({body,contentType:u.pathname.startsWith('/api/')?'application/json':undefined});
    });
    const download=async label=>{
        const [dl]=await Promise.all([page.waitForEvent('download'),button(label).click()]);
        const [header,...lines]=fs.readFileSync(await dl.path(),'utf8').trimEnd().split('\n').map(x=>x.split('\t'));
        return lines.map(fields=>Object.fromEntries(header.map((k,i)=>[k,fields[i]])));
    };
    try{
        console.log('Loading',name,width);
        await page.goto(url.href,{waitUntil:'domcontentloaded'});
        await filter.waitFor();await idle();await Promise.all(pending);
        const ids=[sample,...doc.cohorts[cohort].scores.map(x=>x.sample).filter(x=>x!==sample)];
        assert.equal(ids.length,n);assert.equal(columns.size,n);
        assert.equal(await box.getByRole('checkbox',{checked:true}).count(),n-1);
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
        const keys=[...new Set(ids.flatMap(s=>[...columns.get(s).keys()]))].sort((a,b)=>a-b);
        const valid=keys.filter(k=>ids.every(id=>columns.get(id).has(k)));
        assert.equal(keys.length,total);assert.equal(valid.length,common);
        const regions=await download(summary);
        assert.equal(regions.length,n);
        for(const [i,id] of ids.entries()){
            const row=regions[i],lib=doc.libraries[id],col=columns.get(id);
            assert.deepEqual([row.sample,row.source_study,row.tissue,row.group,row.source_scope,row.locus,row.scientific_review],
                [id,lib.study,lib.tissue,lib.group,'public',locus,'HOLD']);
            assert.deepEqual([+row.covered_cpgs,+row.shared_cpgs],[col.size,common]);
            const calls=valid.map(k=>col.get(k));
            const m=calls.reduce((sum,v)=>sum+v.m,0),u=calls.reduce((sum,v)=>sum+v.u,0);
            assert.deepEqual([+row.shared_m,+row.shared_u],[m,u]);
            assert.deepEqual(JSON.parse(row.applied_filters),{locus,minimum_depth:'5',libraries:ids,coverage:'every'});
            if(common<10)assert.deepEqual([row.mean_site_beta,row.weighted_beta],['NA','NA']);
            else {
                close(row.mean_site_beta,calls.reduce((sum,v)=>sum+v.m/(v.m+v.u),0)/common);
                close(row.weighted_beta,m/(m+u));
            }
        }
        for(const mode of ['all','2','every']) {
            await filter.selectOption(mode);
            const rows=await download(matrix);
            const expected=keys.filter(k=>ids.filter(id=>columns.get(id).has(k)).length>=(mode==='all'?1:mode==='every'?n:2));
            assert.equal(rows.length,expected.length);
            for (const [i,row] of rows.entries()) {
                const pos=expected[i],values=[];
                assert.deepEqual([row.chrom,+row.start0,+row.end0,row.assembly,row.sample,row.source_scope],
                    [locus.split(':')[0],pos,pos+1,name==='human'?'hg38':'mm10',sample,'public']);
                assert.deepEqual(JSON.parse(row.applied_filters),{locus,minimum_depth:'5',libraries:ids,coverage:mode});
                for(const id of ids){
                    assert.equal(row[id+'_study'],doc.libraries[id].study);
                    const call=columns.get(id).get(pos);
                    for(const key of ['m','u','depth','beta','source_page_offset'])assert.equal(row[id+'_'+key],String(call?.[key]??'NA'));
                    if(call)values.push(call.m/(call.m+call.u));
                }
                assert.equal(+row.libraries_covered,values.length);
                if(values.length===n) {
                    close(row.beta_range,Math.max(...values)-Math.min(...values));
                    close(row.mean_beta,values.reduce((a,b)=>a+b)/n);
                } else assert.deepEqual([row.mean_beta,row.beta_range],['NA','NA']);
            }
        }
        assert.deepEqual(await download(summary),regions);
        assert.equal(new URL(page.url()).searchParams.get('wg.pair.coverage'),'every');
        if(out){
            for(const [tag,el] of [['input',box],['output',box.getByRole('heading',{name:'Region summary on shared CpGs'})]]) {
                await el.evaluate(e=>scrollTo({top:e.getBoundingClientRect().top+scrollY-(innerWidth<1200?150:90),behavior:'instant'}));
                await page.screenshot({path:path.join(out,[name,stage?'stage':'live',tag,width].join('-')+'.png')});
            }
        }
        console.log('PASS',name,width,n,'libraries,',total,'anchors,',common,'shared, summary counts and means, all coverage exports');
        if(stage&&name==='dorsal') {
            await button('Clear selection').click();await submit.press('Enter');
            assert.match(await box.innerText(),/at least one additional/);
            for(const i of [1,5,8])await box.getByRole('checkbox').nth(i-1).press('Space');
            await submit.press('Enter');await filter.waitFor();await idle();
            assert.deepEqual((await download(summary)).map(x=>x.sample),[ids[0],ids[1],ids[5],ids[8]]);
            await filter.selectOption('every');await page.reload({waitUntil:'domcontentloaded'});await filter.waitFor();await idle();
            assert.equal(await filter.inputValue(),'every');assert.equal(await box.getByRole('checkbox',{checked:true}).count(),3);
            assert.deepEqual((await download(summary)).map(x=>x.sample),[ids[0],ids[1],ids[5],ids[8]]);
            await button('Clear selection').click();
            await box.getByRole('checkbox').first().check();
            await submit.press('Enter');await filter.waitFor();await idle();
            assert.equal(await filter.inputValue(),'both');assert.equal((await download(summary)).length,2);
            await button('Select all').click();
            fault='slow';await submit.focus();await submit.press('Enter');await spin.waitFor();
            assert(await submit.evaluate(el=>el===document.activeElement));
            assert(await spin.evaluate(el=>{const r=el.getBoundingClientRect();return Math.abs(r.x+r.width/2-innerWidth/2)<2&&Math.abs(r.y+r.height/2-innerHeight/2)<2;}));
            await submit.press('Enter');await idle();await page.waitForTimeout(850);
            assert.match(await box.innerText(),/canceled/);assert.equal(await button(summary).count(),0);
            fault='corrupt';await submit.press('Enter');await box.getByText(/Could not verify all/).waitFor();await idle();
            assert.equal(await button(matrix).count(),0);assert.equal(await button(summary).count(),0);
            fault='empty';await submit.press('Enter');await filter.waitFor();await idle();
            await filter.selectOption('every');assert(await button(matrix).isDisabled());
            assert((await download(summary)).every(x=>x.mean_site_beta==='NA'&&x.shared_m==='NA'));
            fault='';url.searchParams.set('wg.pair.members','GSM3633635');
            await page.goto(url.href,{waitUntil:'domcontentloaded'});await box.getByText(/does not belong/).waitFor();
            assert.equal(await button(matrix).count(),0);
            console.log('PASS keyboard subset and link, cancellation, invalid page, empty columns and cross-cohort rejection');
        }
        assert.deepEqual(errors,[]);assert.deepEqual(missing,[]);
    }catch(e){
        console.error(name,width,missing,errors,(await box.allTextContents()).join('').slice(0,720));throw e;
    }finally{await page.close();}
}
(async()=>{
    if (process.argv.length<3) throw Error('Pass scenarios such as human-1440 dorsal-390 tail-320.');
    const b=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
    try{
        for(const c of process.argv.slice(2)){
            const [name,w]=c.split('-');await check(b,name,Number(w));
        }
    }finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
