// Pass a folder containing E057.bed.gz and E058.bed.gz, then an optional staging root.
// Use the Roadmap hg38lift files specified by downstream/chromatin_states.py.
'use strict';
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs'),zlib=require('node:zlib'),crypto=require('node:crypto');
const [folder,stage]=process.argv.slice(2);
const base='https://skin-multisaid.com';
const sample='EXP__human__CHIP__H3K27ac__GSE68257__GSE68257_H3K27ac_NHEK_D__a5fa2ea0d7';
const pins=['f0e7fda9a80ca911312315e852f2ac04c669397939710998d87a1cae5bde7317',
    '6109653d8cbbadcaaf27850d801539feee330ce81d5b7e957fd3bbf0f73dd2d9'];
const refs=['E057','E058'].map((track,i)=>{
    const bytes=fs.readFileSync(path.join(folder,track+'.bed.gz'));
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),pins[i]);
    return zlib.gunzipSync(bytes).toString().split('\n').filter(l=>l.startsWith('chr1\t')).map(l=>l.split('\t'));
});

// Assign individual reference bases directly, independently of either interval partitioner.
function expected(lo,hi) {
    const tracks=refs.map(entries=>{
        const out=Array(hi-lo).fill('');
        for(const [,start,end,code] of entries){
            for(let x=Math.max(lo,+start); x<Math.min(hi,+end); x++){
                assert.equal(out[x-lo],'');
                out[x-lo]=code;
            }
        }
        return out;
    });
    const rows=[];
    for(let k=0;k<hi-lo;k++){
        const [a,b]=tracks.map(x=>x[k]);
        const kind=(!a||!b)?'Unmapped':a===b?'Same':'Different';
        let last=rows.at(-1);
        if(!last||last[3]!==a||last[4]!==b) rows.push(last=[lo+k,lo+k,0,a,b,kind]);
        last[1]++;last[2]++;
    }
    return rows;
}
async function check(browser) {
    const p=await browser.newPage({viewport:{width:1440,height:960},acceptDownloads:true,locale:'en-US'});
    const errors=[];
    p.on('pageerror',e=>{errors.push(e.message);console.log('Page error',e.message);});
    p.on('response',r=>{const u=new URL(r.url());if(r.status()>=400||u.pathname.endsWith('/states'))console.log(r.status(),u.pathname,u.searchParams.get('track'));});
    p.setDefaultTimeout(120000);
    let mode='real';
    if(stage) await p.route(base+'/**',async route=>{
        const u=new URL(route.request().url());
        const f=path.join(stage,u.pathname,u.pathname.endsWith('/')?'index.html':'');
        if(fs.existsSync(f)&&fs.statSync(f).isFile()) return route.fulfill({path:f});
        if(u.pathname==='/api/chromatin/states' && u.searchParams.has('track') && mode!=='real'){
            const track=u.searchParams.get('track'),a=track==='E057';
            if(mode==='slow') await new Promise(r=>setTimeout(r,1600));
            if(mode==='fail'&&!a) return route.fulfill({status:503});
            const data={track,assembly:'GRCh38',chrom:'chr1',start:825000,end:833000,
                ambiguous_bases:a?4000:0,unmapped_bases:a?0:8000,
                segments:a?[{start:825000,end:829000,states:['1_TssA','4_Tx']},{start:829000,end:833000,states:['4_Tx']}]:
                    [{start:825000,end:833000,states:[]}]};
            if(mode==='bad'&&!a) data.unmapped_bases=25;
            if(mode==='gap'&&a) data.segments[0].end--;
            if(mode==='mixed'&&!a) {
                data.unmapped_bases=0;
                data.segments[0].states=['1_TssA'];
            }
            return route.fulfill({json:data});
        }
        return route.continue();
    });
    await p.goto(base+'/assays/chromatin/?dataset='+sample+'&chrom=chr1&start=825000&end=833000#genome',
        {waitUntil:'domcontentloaded'});
    const panel=p.locator('.state-reference');
    const summary=panel.locator('summary'), select=panel.getByLabel('Reference epigenome');
    const spin=p.locator('.multisaid-loading__ring'), settle=()=>spin.waitFor({state:'hidden'});
    const filter=panel.getByLabel('Show intervals'),button=panel.getByRole('button',{name:'Download comparison TSV'});
    const focused=el=>el.evaluate(x=>x===document.activeElement);
    await summary.waitFor();
    console.log('Reference catalog ready');
    await summary.focus();await summary.press('Enter');
    await panel.getByRole('table').waitFor();
    console.log('First table loaded');
    await settle();
    assert.equal(await select.inputValue(),'E057');
    assert.match(await panel.innerText(),/Weak transcription/);
    await select.focus();
    await select.selectOption('E058');
    await panel.getByRole('table').waitFor();
    assert.match(await panel.innerText(),/825,820/);
    const download=async b=>{
        const [d]=await Promise.all([p.waitForEvent('download'),b.click()]);
        return fs.readFileSync(await d.path(),'utf8').trimEnd().split('\n').slice(1);
    };
    const one=await download(panel.getByRole('button',{name:'Download states TSV'}));
    assert(one[0].includes('E058\tGRCh38\tchr1\t825000\t825820\t5_TxWk\tassigned\t'+pins[1]));
    console.log('Single tracks, keyboard and E058 export passed');
    if(stage) {
        const retry=panel.getByRole('button',{name:'Retry reference'});
        mode='fail';
        await select.focus();await select.selectOption('compare');
        await retry.waitFor();await settle();
        assert(await focused(select));assert.equal(await button.count(),0);
        for(mode of ['bad','gap']){
            await retry.click();await panel.getByText(/inconsistent/).waitFor();
            await settle();assert(await focused(retry));assert.equal(await button.count(),0);
        }
        mode='slow';
        await retry.click();await spin.waitFor();
        const box=await spin.boundingBox();
        assert(Math.abs(box.x+box.width/2-720)<2&&Math.abs(box.y+box.height/2-480)<2);
        assert(await select.isEnabled());
        await summary.press('Enter');await settle();
        mode='mixed';
        await summary.press('Enter');await button.waitFor();
        await p.waitForTimeout(1800);
        assert.match(await panel.innerText(),/Ambiguous · 4,000 bp/);
        assert.match(await panel.innerText(),/Different · 4,000 bp/);
        await select.selectOption('E057');await panel.getByRole('table').waitFor();
        mode='empty';await select.selectOption('compare');await button.waitFor();
        assert.match(await panel.innerText(),/No bases have a unique state/);
        assert.match(await panel.innerText(),/Unmapped · 8,000 bp/);
        await select.selectOption('E058');await panel.getByRole('table').waitFor();
        mode='real';
        console.log('HTTP error, malformed segments, retry, cancellation, gap precedence and ambiguous assignments passed');
    }
    await select.focus();await select.selectOption('compare');await button.waitFor();await settle();
    assert(await focused(select));
    async function verify(lo,hi,kind=''){
        const rows=expected(lo,hi),shown=rows.filter(r=>!kind||r[5]===kind);
        await filter.selectOption(kind);
        const count=k=>rows.filter(r=>r[5]===k).reduce((n,r)=>n+r[2],0);
        for(const k of ['Same','Different','Ambiguous','Unmapped']){
            assert.equal(await panel.locator('.state-key [data-kind="'+k+'"]').innerText(),
                k+' · '+count(k).toLocaleString('en-US')+' bp');
        }
        const denom=count('Same')+count('Different');
        if(denom) assert((await panel.innerText()).includes((count('Same')*100/denom).toFixed(1)+'% agreement'));
        if(!shown.length) {assert(await button.isDisabled());return;}
        const lines=await download(button);
        assert.equal(lines.length,shown.length);
        lines.forEach((line,i)=>{
            const [assembly,chrom,a,b,n,x,y,group,pin1,pin2,url1,url2]=line.split('\t');
            assert.deepEqual([assembly,chrom,+a,+b,+n,x,y,group,pin1,pin2],['GRCh38','chr1',...shown[i],...pins]);
            assert(url1.endsWith('/E057_15_coreMarks_hg38lift_mnemonics.bed.gz')&&url2.endsWith('/E058_15_coreMarks_hg38lift_mnemonics.bed.gz'));
        });
        console.log('Native BED agreement',lo,hi,kind||'all',shown.length,'intervals',count('Same'),count('Different'),count('Unmapped'));
    }
    for(const width of [1440,390,320]){
        await p.setViewportSize({width,height:960});
        await verify(825000,833000);
        await verify(825000,833000,'Different');
        await verify(825000,833000,'Ambiguous');
        await filter.selectOption('');
        await panel.evaluate(el=>el.scrollIntoView({behavior:'instant',block:'start'}));await p.waitForTimeout(350);
        await settle();
        assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
        assert.deepEqual(await panel.evaluate(el=>['summary','button.chip-button:not([hidden])','th','td'].map(s=>getComputedStyle(el.querySelector(s)).fontWeight)),['300','200','300','300']);
        if(process.env.QA_DIR) await p.screenshot({path:path.join(process.env.QA_DIR,(stage?'stage':'live')+width+'.png')});
        console.log('Passed',width,'px');
    }
    const bookmark=await panel.getByRole('link',{name:'Link to comparison'}).getAttribute('href');
    assert.equal(new URL(bookmark).hash,'#state-comparison');
    await p.goto(bookmark,{waitUntil:'domcontentloaded'});
    await button.waitFor();await settle();
    assert.equal(await select.inputValue(),'compare');
    await verify(825000,833000);
    console.log('Comparison bookmark passed');
    const locus=p.getByLabel('Gene or locus · GRCh38');
    for(const [lo,hi] of [[93500,97500],[700000,1200000],[825819,825820]]){
        await locus.fill('chr1:'+lo+'-'+hi);await locus.press('Enter');
        await button.waitFor();await settle();
        await verify(lo,hi);
    }
    assert.deepEqual(errors,[]);
    console.log('PASS reference comparison');
}
(async()=>{
    const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
    try{await check(browser);}finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
