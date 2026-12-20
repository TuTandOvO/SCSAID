'use strict';
// Run with CROSS_DATA and --record to capture production responses. Supply
// CROSS_STAGE and CROSS_DATA to replay them with client-side faults offline.
// With no arguments, run against the live site and verify every exported row.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path'),crypto=require('node:crypto');
const {CROSS_STAGE:stage,CROSS_DATA:data,CROSS_QA:out}=process.env;
const record=process.argv.includes('--record');
const origin='https://skin-multisaid.com';
const range='chr17:41540000-41640000';
const url=origin+'/cross-omics/?genes=KRT14&assembly=GRCh38&chrom=chr17&start=41540000&end=41640000#integration';
const file=u=>path.join(data,crypto.createHash('sha256').update(u.pathname+u.search).digest('hex')+'.json');
const isData=u=>u.pathname.startsWith('/api/')||u.pathname.startsWith('/cross-omics/data/');
const isSites=u=>u.searchParams.get('locus')===range;
const isInterval=u=>u.searchParams.get('start')==='41540000'&&u.pathname.endsWith('/interval');
const download=async p=>{
    const wait=p.waitForEvent('download');
    await p.locator('#co-download').click();
    const d=await wait;
    assert.equal(d.suggestedFilename(),'GRCh38-tracks.tsv');
    const [header,...rows]=fs.readFileSync(await d.path(),'utf8').replace(/\n$/,'').split('\n').map(x=>x.split('\t'));
    assert.deepEqual(header.slice(-4),['ccre_insertions_denominator','per_million_ccre_insertions','caller_score','summit0']);
    assert.ok(rows.every(row=>row.length===header.length));
    return rows.map(row=>Object.fromEntries(header.map((name,i)=>[name,row[i]])));
};
function verify(records,source){
    const total=source.wgbs;
    assert.deepEqual([total.length,source.atac.length,source.chip.length],[1334,98,39]);
    assert.equal(total.reduce((a,b)=>a+b.m,0),16294);
    assert.equal(total.reduce((a,b)=>a+b.u,0),6380);
    assert.equal(records.length,source.atac.length+source.chip.length+2*total.length);
    for(const track of ['atac','chip','wgbs','depth']){
        const raw=track==='depth'?total:source[track];
        const exported=records.filter(v=>v.track===track);
        assert.equal(exported.length,raw.length);
        exported.forEach((x,i)=>{
            const row=raw[i];
            assert.deepEqual([x.caller_score,x.summit0],track==='chip'?
                [String(row.caller_score??''),String(row.summit0??'')]:['','']);
            assert.deepEqual([x.assembly,x.chrom,+x.start0,+x.end0,x.window,x.partial,x.missing_tracks],
                ['GRCh38','chr17',row.start0,row.end0,range,'false','']);
            const q=new URL(x.reproduce).searchParams;
            assert.equal(q.get('start'),'41540000');
            assert.equal(q.get('end'),'41640000');
            assert.equal(x.source,q.get(({atac:'library',chip:'experiment'})[track]||'methylome'));
            if(track==='atac'){
                assert.equal(+x.value,row.insertions[0]);
                assert.equal(+x.ccre_insertions_denominator,30002288);
                assert.equal(+x.per_million_ccre_insertions,row.per_million_ccre_insertions[0]);
            }else if(track==='chip'){
                assert.equal(x.value,String(row.signal_value??''));
                assert.equal(x.annotation,row.name);
            }else{
                assert.deepEqual([+x.methylated,+x.unmethylated,+x.depth,+x.min_depth],[row.m,row.u,row.depth,5]);
                assert.equal(+x.value,track==='depth'?row.m+row.u:row.m/(row.m+row.u));
            }
        });
    }
}
async function check(browser,width){
    const p=await browser.newPage({viewport:{width,height:920},hasTouch:width<600,isMobile:width<600,locale:'en-US'});
    p.setDefaultTimeout(stage?18000:260000);
    const el=id=>p.locator('#co-'+id);
    const action=el('track-action'),ring=p.locator('.multisaid-loading__ring');
    const idle=()=>ring.waitFor({state:'hidden'});
    const focused=async n=>assert.ok(await n.evaluate(e=>e===document.activeElement),'Focus moved');
    const errors=[],pending=[],requests=[],sources={wgbs:new Map(),chip:new Map(),atac:new Map()};
    let fault=stage?'pause':'',release;
    const hold=new Promise(resolve=>{release=resolve});
    p.on('pageerror',e=>errors.push(e.message));
    p.on('request',r=>requests.push(new URL(r.url())));
    p.on('response',res=>{
        const u=new URL(res.url());
        if(!isData(u)||!res.ok()||fault==='corrupt')return;
        if(record||isSites(u)||isInterval(u)){
            pending.push(res.body().then(body=>{
                if(record)fs.writeFileSync(file(u),body);
                if(!isSites(u)&&!isInterval(u))return;
                const kind=isSites(u)?'wgbs':u.pathname.includes('atac')?'atac':'chip';
                const page=JSON.parse(body);
                sources[kind].set(page.offset,page.rows);
            }).catch(e=>errors.push(e.message)));
        }
    });
    const windows=[];
    if(stage)await p.route('**/*',async r=>{
        const u=new URL(r.request().url());
        if(u.origin!==origin||r.request().method()!=='GET')return r.abort();
        if(!isData(u)){
            const name=path.join(stage,u.pathname+(u.pathname.endsWith('/')?'index.html':''));
            return fs.existsSync(name)?r.fulfill({path:name}):r.abort();
        }
        const offset=+u.searchParams.get('offset');
        if(isSites(u)){
            if(fault==='pause'&&offset===200)await hold;
            else if(fault==='fail'&&offset===1200)return r.fulfill({status:503,body:'unavailable'});
            else if(fault==='corrupt'&&offset===100){
                const doc=JSON.parse(fs.readFileSync(file(u)));
                doc.rows[0]=doc.rows[1];
                return r.fulfill({json:doc});
            }
        }
        if(fault==='windows'||fault==='scores'){
            const locus=u.searchParams.get('locus');
            if(locus){
                const [start,end]=locus.split(':')[1].split('-').map(Number);
                windows.push([start,end]);
                const rows=[start,end-1].map(start0=>({chrom:'chr1',start0,end0:start0+1,m:0,u:8,depth:8,beta:0}));
                return r.fulfill({json:{state:'available',scope:'public',offset:0,limit:100,total:2,rows}});
            }
            if(u.pathname.endsWith('/interval')){
                const fields={assembly:'GRCh38',chrom:'chr1',start0:0,end0:500000,offset:0,next_offset:null,page_size:80,rows:[]};
                if(u.pathname.includes('atac'))fields.libraries=[{accession:'GSM9338143',ccre_insertions:30002288,study:'GSE312129',nuclei:5299}];
                else {
                    fields.experiment=u.searchParams.get('experiment');
                    if(fault==='scores')fields.rows=[
                        {name:'peak_0000001',start0:0,end0:3,signal_value:0,caller_score:0,summit0:0},
                        {name:'peak_0000002',start0:10,end0:20,signal_value:null,caller_score:null,summit0:null},
                        {name:'peak_0000003',start0:25,end0:30,signal_value:2.08,caller_score:1620}
                    ];
                }
                return r.fulfill({json:fields});
            }
        }
        return fs.existsSync(file(u))?r.fulfill({path:file(u)}):r.fulfill({status:503,body:'missing'});
    });
    try{
        assert.equal((await p.goto(url,{waitUntil:'domcontentloaded'})).status(),200);
        if(stage){
            await el('status').filter({hasText:'200 of 1,334'}).waitFor();
            if(!requests.some(u=>isSites(u)&&u.searchParams.get('offset')==='200'))await p.waitForRequest(req=>isSites(new URL(req.url()))&&req.url().endsWith('offset=200')).catch(e=>{
                if(!requests.some(u=>isSites(u)&&u.searchParams.get('offset')==='200'))throw e;
            });
            const box=await ring.boundingBox();
            assert.ok(box&&Math.abs(box.x+box.width/2-width/2)<2&&Math.abs(box.y+box.height/2-460)<2);
            assert.ok(await el('genes').isEnabled());
            await action.focus();await p.keyboard.press('Enter');await idle();await focused(action);
            assert.equal(await action.textContent(),'Resume tracks');
            assert.ok(await el('download').isDisabled());
            fault='fail';release();
            await p.keyboard.press('Enter');
            await action.filter({hasText:'Retry missing tracks'}).waitFor();await idle();await focused(action);
            const partial=await download(p);
            assert.equal(partial.length,137);
            assert.ok(partial.every(x=>x.missing_tracks==='WGBS'&&x.partial==='true'&&['atac','chip'].includes(x.track)));
            const n=requests.length;
            fault='';
            await action.focus();await p.keyboard.press('Enter');
            await idle();await focused(action);
            assert.deepEqual(requests.slice(n).filter(isData).map(u=>+u.searchParams.get('offset')),[1200,1300]);
            assert.equal(requests.filter(u=>isSites(u)&&u.searchParams.get('offset')==='0').length,1);
            console.log('PASS',width,'pause, resume, late 503 and targeted retry');
        }
        await el('summary').locator('table').waitFor();await idle();
        assert.equal(await el('range').inputValue(),range);
        const wg=new URL(await el('links').getByText('WGBS browser ↗').getAttribute('href'),origin);
        assert.equal(wg.searchParams.get('wg.sites'),range);
        assert.equal(wg.searchParams.get('depth'),'5');
        assert.equal(wg.hash,'#wg-private-sites');
        assert.equal(await el('download').textContent(),'Export tracks');
        const summary=await el('summary').innerText();
        for(const expected of ['1,334 CpGs','98 cCREs','39 peaks',(1629400/22674).toFixed(3)+'%'])assert.ok(summary.includes(expected),summary);
        const points=el('tracks').locator('circle[role=button]');
        assert.equal(await points.count(),1334);
        assert.equal(await el('tracks').locator('[tabindex="0"]').count(),3);
        await points.first().focus();await p.keyboard.press('End');await focused(points.last());
        assert.match(await el('reading').textContent(),/41639900-41639901/);
        await p.keyboard.press('ArrowLeft');await focused(points.nth(1332));
        await p.keyboard.press('Home');await focused(points.first());
        await p.keyboard.press('Tab');
        assert.ok((await p.evaluate(()=>document.activeElement.getAttribute('aria-label'))).startsWith('Histone peaks'));
        const firstPeak='peak_0127005 · Signal 3.41775 · Caller score 93 · Summit (0-based) 41540451';
        assert.ok((await el('reading').textContent()).includes(firstPeak));
        await p.keyboard.press('ArrowRight');
        assert.match(await el('reading').textContent(),/peak_0127006 .*Caller score 295 · Summit \(0-based\) 41547905/);
        await p.keyboard.press('Home');
        assert.ok((await el('reading').textContent()).includes(firstPeak));
        if(width<600){
            await el('tracks').locator('[aria-label^="Histone peaks ·"]').nth(1).tap();
            assert.match(await el('reading').textContent(),/peak_0127006 .*Caller score 295 · Summit \(0-based\) 41547905/);
        }
        assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        if(out){
            await el('locus').evaluate(n=>n.scrollIntoView({behavior:'instant',block:'start'}));
            await p.screenshot({path:path.join(out,'tracks-'+(stage?'stage':'live')+width+'.png')});
        }
        const rows=await download(p);
        await Promise.all(pending);
        const all={};
        for(const [kind,map] of Object.entries(sources))all[kind]=[...map.keys()].sort((a,b)=>a-b).flatMap(i=>map.get(i));
        verify(rows,all);
        console.log('PASS',width,'all',rows.length,'TSV records, depth, denominator, keyboard and layout');
        if(stage){
            fault='corrupt';await el('locus').getByRole('button',{name:'Go',exact:true}).click();
            await action.filter({hasText:'Retry missing tracks'}).waitFor();await idle();
            assert.equal(await points.count(),0);
            assert.match(await el('status').textContent(),/Missing tracks.*WGBS/);
            fault='windows';await el('range').fill('chr1:0-500000');await el('range').press('Enter');
            await el('summary').getByText('6 CpGs',{exact:true}).waitFor();await idle();
            assert.deepEqual(windows,[[0,166666],[166666,333333],[333333,500000]]);
            const wide=await download(p);
            assert.deepEqual(wide.filter(x=>x.track==='wgbs').map(x=>+x.start0),[0,166665,166666,333332,333333,499999]);
            assert.equal(wide.length,12);
            assert.equal(await el('links').getByText(/WGBS/).count(),3);
            assert.ok(wide.filter(x=>x.track==='wgbs').every(x=>x.value==='0'));
            console.log('PASS',width,'rejected duplicate, 500 kb seams and measured zero');
            fault='scores';
            await el('locus').getByRole('button',{name:'Go',exact:true}).click();
            await el('summary').getByText('3 peaks',{exact:true}).waitFor();await idle();
            const chip=el('tracks').locator('[aria-label^="Histone peaks ·"]');
            await chip.first().focus();
            assert.match(await el('reading').textContent(),/Signal 0 · Caller score 0 · Summit \(0-based\) 0/);
            await p.keyboard.press('ArrowRight');
            assert.match(await el('reading').textContent(),/Signal — · Caller score — · Summit \(0-based\) —/);
            assert.deepEqual((await download(p)).filter(x=>x.track==='chip').map(x=>[x.value,x.caller_score,x.summit0]),
                [['0','0','0'],['','',''],['2.08','1620','']]);
            console.log('PASS',width,'caller scores and summits retain zero, missing values and scores over 1000');
        }
        assert.deepEqual(errors,[]);
    }catch(e){
        console.error(width,errors,await el('status').textContent(),await el('load').textContent());
        throw e;
    }finally{release();await p.close()}
}
(async()=>{
    if(record){assert.ok(data&&!stage);fs.mkdirSync(data,{recursive:true})}
    const b=await chromium.launch({executablePath:process.env.CHROME_PATH});
    try{
        const widths=process.argv.slice(2).filter(s=>/^\d+$/.test(s)).map(Number);
        for(const w of widths.length?widths:record?[1440]:[1440,390,320])await check(b,w);
    }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
