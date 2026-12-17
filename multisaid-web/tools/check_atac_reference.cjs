// Run with CHROME_PATH, playwright-core and FOOTPRINT_PYTHON with pysam. Optional staging root.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {execFileSync}=require('node:child_process');
const stage=process.argv[2],base='https://skin-multisaid.com',qa=process.env.QA_DIR;
const study=process.env.REFERENCE_CHECK_DIR;
if (study&&!stage) throw Error('Study header checks are restricted to offline staging.');
const tmp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'refcheck-'));
function create() {
    execFileSync(process.env.FOOTPRINT_PYTHON,['-B','-c',String.raw`
import pysam,hashlib,random,gzip
from pathlib import Path
rng=random.Random(5421)
seqs=[''.join(rng.choices('AGCT',k=i+65)) for i in range(1001)]
header={'CO':['synthetic comment '+str(i) for i in range(1200)],'HD':{'VN':'1.6','SO':'coordinate'},'SQ':[{'SN':'contig'+str(i),'LN':len(s),'M5':hashlib.md5(s.encode()).hexdigest()} for i,s in enumerate(seqs)]}
with pysam.AlignmentFile('input.bam','wb',header=header): pass
with pysam.AlignmentFile('input.bam','rb') as b:
 assert b.nreferences==len(seqs) and len(str(b.header))>65536
 Path('expected.dict').write_text(str(b.header))
with open('input.fa','w') as f, gzip.open('map.tsv.gz','wt') as aliases:
 for i,s in enumerate(seqs):
  name=('other' if i%2 else 'contig')+str(i)
  f.write('>'+name+'\n'+s+'\n')
  if i%2:aliases.write('contig'+str(i)+'\t'+name+'\tlocal\n')
pysam.faidx('input.fa')
`],{cwd:tmp});
}
async function run(browser){
    const page=await browser.newPage({viewport:{width:1440,height:960},acceptDownloads:true});
    const errors=[],traffic=[];
    page.on('pageerror',e=>errors.push(e.message));
    if(stage) await page.route('**/*',route=>{
        const u=new URL(route.request().url());
        const file=path.join(stage,u.pathname,u.pathname.endsWith('/')?'index.html':'');
        if(u.origin===base&&fs.existsSync(file)&&fs.statSync(file).isFile())return route.fulfill({path:file});
        return route.abort();
    });
    await page.goto(base+'/assays/accessibility/?analysis=local#reference-check',{timeout:180000});
    const panel=page.locator('#reference-check'),status=panel.getByRole('status').first();
    await panel.waitFor();await page.evaluate(()=>document.fonts.ready);
    await page.context().setOffline(true);
    page.on('request',r=>{if(/^https?:/.test(r.url()))traffic.push(r.url());});
    const idle=()=>page.locator('.multisaid-loading').waitFor({state:'hidden'});
    const action=name=>panel.getByRole('button',{name,exact:true});
    const check=action('Check reference'),save=action('Export comparison TSV');
    const files=panel.locator('input[type=file]'),filter=panel.getByRole('combobox'),search=panel.getByRole('searchbox');
    const act=async el=>{await el.focus();await el.press('Enter');await idle();assert(await el.evaluate(e=>document.activeElement===e));};
    const download=async()=>{
        await page.waitForTimeout(270);
        const [d]=await Promise.all([page.waitForEvent('download'),act(save)]);
        return fs.readFileSync(await d.path(),'utf8').trim().split('\n').slice(1).map(s=>s.split('\t'));
    };
    const put=async (i,file)=>files.nth(i).setInputFiles(file);
    await act(action('Try synthetic example'));
    const demo=await download();
    assert.deepEqual(demo.map(r=>r[5]),['Exact','Alias','Length differs','M5 differs','Alignment only','Reference only']);
    await filter.selectOption('issues');assert.equal((await download()).length,4);
    for(const width of [1440,390,320]) {
        await page.setViewportSize({width,height:width===1440?960:850});
        await panel.evaluate(e=>e.scrollIntoView({block:'start',behavior:'instant'}));
        await page.waitForTimeout(220);
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        assert(await files.evaluateAll(es=>es.every(e=>e.getBoundingClientRect().right<=innerWidth)));
        if(qa)await page.screenshot({path:path.join(qa,(stage?'stage':'live')+width+'.png')});
    }
    await act(action('Clear'));
    await act(check);assert.match(await status.innerText(),/Choose both/);
    await put(0,path.join(tmp,'input.bam'));await put(1,path.join(tmp,'input.fa.fai'));
    assert(await check.evaluate(e=>{
        e.focus();e.click();
        const spinner=document.querySelector('.multisaid-loading');
        const rect=spinner.getBoundingClientRect();
        const ok=Math.abs(rect.left+rect.width/2-innerWidth/2)<3&&Math.abs(rect.top+rect.height/2-innerHeight/2)<3&&
            document.activeElement===e&&!document.querySelector('#reference-check input').disabled;
        e.click();return ok;
    }));
    await idle();assert.match(await status.innerText(),/cancelled/);assert(await save.isHidden());
    await act(check);const unaliased=await download();
    assert.equal(unaliased.length,1501);assert.equal(unaliased.filter(r=>r[5]==='Exact').length,501);
    await put(2,path.join(tmp,'map.tsv.gz'));assert(await save.isHidden());
    await act(check);const rows=await download();
    assert.equal(rows.length,1001);
    rows.forEach((r,i)=>assert.deepEqual(r.slice(0,7),['local','contig'+i,String(65+i),(i%2?'other':'contig')+i,String(65+i),i%2?'Alias':'Exact','Unavailable']));
    await act(action('Next'));assert.match(await panel.innerText(),/26–50 of 1001/);
    await filter.selectOption('aliases');assert.equal((await download()).length,500);
    await search.fill('other997');assert.equal((await download())[0][1],'contig997');
    await search.fill('other0');assert(await save.isDisabled());
    await put(2,[]);await put(1,path.join(tmp,'expected.dict'));await act(check);
    const hashes=await download();assert.equal(hashes.length,1001);
    assert(hashes.every(r=>r[6]==='Equal'&&r[7]===r[8]&&r[7].length===32));
    const invalid=(name,buffer)=>({name,mimeType:'application/octet-stream',buffer});
    const raw=fs.readFileSync(path.join(tmp,'input.fa'),'utf8');
    await put(2,path.join(tmp,'map.tsv.gz'));
    for(const file of [path.join(tmp,'input.fa'),invalid('ref.fa.gz',require('node:zlib').gzipSync(raw))]){
        await put(1,file);
        await act(check);
        assert.match(await status.innerText(),/All calculated checksums match/);
        const actual=await download();
        assert.equal(actual.length,1001);
        actual.forEach((r,i)=>assert.deepEqual(r,['local-fasta',...rows[i].slice(1,6),'Equal',hashes[i][7],hashes[i][8]]));
    }
    const changed=raw.replace(/(>contig0\n)([ACGT])/,(_,h,c)=>h+(c==='A'?'T':'A'));
    assert.notEqual(raw,changed);
    await put(1,invalid('change.fa',Buffer.from(changed)));
    await act(check);
    assert.match(await status.innerText(),/unconfirmed/);
    await filter.selectOption('issues');
    const conflicts=await download();
    assert.equal(conflicts.length,1);
    assert.deepEqual(conflicts[0].slice(1,7),['contig0','65','contig0','65','M5 differs','Different']);
    await put(1,invalid('bad.fa',Buffer.from('>c\nA!C')));
    await act(check);assert.match(await status.innerText(),/Invalid FASTA/);assert(await save.isHidden());
    await put(0,invalid('missing.sam',Buffer.from('@SQ\tSN:chr1\tLN:4\n')));
    await put(1,invalid('good.fa',Buffer.from('>chr1\nacgt\n')));
    await put(2,[]);await act(check);
    assert.match(await status.innerText(),/unconfirmed/);
    assert.deepEqual((await download())[0].slice(6),['Unavailable','NA','f1f8f4bf413b16ad135722aa4591043e']);
    console.log('PASS 1001 plain and gzip FASTA checksums, mapped aliases, substitution, invalid bases and missing M5');
    await put(0,invalid('truncated.bam',fs.readFileSync(path.join(tmp,'input.bam')).subarray(0,33)));
    await act(check);assert.match(await status.innerText(),/failed/);assert(await save.isHidden());
    await act(action('Clear'));assert(await files.evaluateAll(es=>es.every(e=>!e.files.length)));
    console.log('PASS multi-block pysam BAM, FAI, 1001 M5 checks, 500 gzip aliases, 1501 unaliased rows, filters, paging, keyboard, cancel, errors, clear and 1440/390/320');
    if(study){
        for(const [i,name] of ['sample.sam','candidate.fai','chromAlias.txt.gz'].entries())await put(i,path.join(study,name));
        await act(check);
        const expected=fs.readFileSync(path.join(study,'names.tsv'),'utf8').trim().split('\n').map(x=>x.split('\t'));
        const rows=await download();assert.equal(rows.length,66);assert.equal(expected.length,66);
        for(const [i,[x,y,n]] of expected.entries())assert.deepEqual(rows[i],['local',x,n,y,n,x===y?'Exact':'Alias','Unavailable','NA','NA']);
        assert.equal(rows.filter(r=>r[5]==='Alias').length,44);
        console.log('PASS offline 66-contig comparison against independent processing host output');
    }
    assert.deepEqual(errors,[]);assert.deepEqual(traffic,[]);
    console.log('PASS no network requests during local analysis');
}
(async()=>{
    let browser;
    try {create();browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});await run(browser);}
    finally {await browser?.close();fs.rmSync(tmp,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
