const {chromium}=require('playwright-core'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
// node tools/check_epigenomics.cjs [browser|details|interact|context] [optional staging overlay]
// Use CHROME_PATH for a standalone Chromium build. Screenshots require QA_DIR.
const suite=process.argv[2]||'browser',overlay=process.argv[3],mode=overlay?'stage':'live';
const host='https://skin-multisaid.com',out=process.env.QA_DIR;
assert(['browser','details','interact','context'].includes(suite));
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
 try{
 const page=await browser.newPage({viewport:{width:1440,height:960},hasTouch:suite==='interact'});
 page.setDefaultTimeout(165000);
 const errors=[];
 page.on('pageerror',e=>{console.log('PAGE ERROR',e.stack?.slice(0,410));errors.push(e.message)});
 page.on('response',r=>{if(r.status()>=400)console.log('HTTP',r.status(),r.url().slice(0,146))});
 page.on('request',r=>{if(/view=terms|result=pathway/.test(r.url()))errors.push(r.url())});
 if(mode==='stage')await page.route(host+'/**',async route=>{
 const p=new URL(route.request().url()).pathname;
 let local=path.join(overlay,p,p.endsWith('/')?'index.html':'');
 if(fs.existsSync(local)&&fs.statSync(local).isFile())return route.fulfill({path:local});
 return route.continue();
 });
 const goto=async p=>{const r=await page.goto(host+p,{waitUntil:'domcontentloaded'});console.log(p,r.status());assert.equal(r.status(),200)};
 const snap=async n=>{
 for(const width of [1440,390,320]){
 await page.setViewportSize({width,height:960});
 await page.evaluate(()=>document.fonts.ready);
 await page.waitForTimeout(400);
 const size=await page.evaluate(()=>document.documentElement.scrollWidth);
 console.log(n,width,size);
 if(out)await page.screenshot({path:path.join(out,mode+n+width+'.png')});assert(size<=width+1);
 }
 await page.setViewportSize({width:1440,height:960});
 };
 const busy=()=>page.locator('.multisaid-loading__ring').waitFor({state:'hidden'});
 try{
 if(suite==='browser'){
 const ready=async()=>{
 await page.waitForFunction(()=>{const s=document.querySelector('.epi-status')?.textContent;return s&& !/Locating|Reading|^Read /.test(s)});
 console.log('status',await page.locator('.epi-status').innerText());await busy();
 assert.match(await page.locator('.epi-status').innerText(),/libraries/);
 };
 await goto('/assays/methylation/?analysis=landscape');
 await ready();await snap('human');
 const axis=await page.locator('.epi-axis span').allTextContents();assert.deepEqual(axis,['41,586,395','41,588,896']);
 const promo=page.locator('rect[fill="#edbd67"]').first();assert.equal(await promo.getAttribute('width'),'1000');
 assert.equal(await promo.getAttribute('y'),'20');
 const maxWidth=await page.locator('.epi-chart').first().evaluate(e=>e.getBoundingClientRect().width);
 console.log('promoter spans exact interval',maxWidth);
 await page.getByText('Mouse DMR example',{exact:true}).click();await ready();
 assert.equal(await page.locator('[data-direction=Lower]').count(),1);
 await snap('mouse');
 await page.getByRole('button',{name:'Zoom in',exact:true}).click();await ready();
 const el=page.locator('.epi-chart').first(),r=await el.boundingBox();
 const p=page.url();
 await page.mouse.move(r.x+230,r.y+40);await page.mouse.down();await page.mouse.move(r.x+320,r.y+40,{steps:8});await page.mouse.up();await ready();assert.notEqual(page.url(),p);
 const download=page.waitForEvent('download');await page.getByText('Download TSV').click();
 const rows=fs.readFileSync(await (await download).path(),'utf8').trim().split('\n');
 console.log('export',rows.length);assert.equal(rows.length,322);
 const mixed=rows.map(line=>line.split('\t'));
 assert.deepEqual(mixed[0].slice(15),['methylated_calls','total_calls','minimum_CpG_depth']);
 assert.ok(mixed.every(row=>row.length===18));
 assert.ok(mixed.some(row=>row[10]==='CPM'));
 for(const row of mixed.slice(1))if(row[10]!=='β')assert.deepEqual(row.slice(15),['NA','NA','NA']);
 await page.getByLabel('Gene, Ensembl ID or interval').fill('chr1:1-800000');
 await page.getByText('View region',{exact:true}).click();await page.getByText('Narrow this interval',{exact:false}).waitFor();await busy();
 }else if(suite==='interact'){
 const button=name=>page.getByRole('button',{name,exact:true});
 const sel=label=>page.getByLabel(label,{exact:true});
 const q=sel('Gene, Ensembl ID or interval');
 const ready=async (n=2)=>{
  await page.waitForFunction(n=>document.querySelector('.epi-status')?.textContent.startsWith(n+' librar'),n);
  await busy();
 };
 for(const assay of ['chromatin','methylation']){
  await goto('/assays/'+assay+'/');
  const a=page.locator('main a.epi-entry');
  await a.waitFor();assert.match(await a.getAttribute('href'),/analysis=landscape/);
 }
 await page.locator('main a.epi-entry').click();await ready();
 await page.locator('#inventory-find-dataset').click();
 await page.locator('dialog[open] input').first().waitFor();await page.keyboard.press('Escape');
 assert.equal(await page.locator('header a[href*="analysis=landscape"][aria-current]').count(),2);
 const first=page.locator('.epi-lane').nth(1);
 assert.match(await first.innerText(),/GSM3633635/);
 const lost=await page.locator('.epi-chips button').first().getAttribute('aria-label');
 await button(lost).click();await ready(1);
 await sel('Reference').selectOption('GRCm38');
 await sel('Assay').selectOption('WGBS');
 await sel('Study').selectOption('GSE231658');
 await sel('Library and mark').selectOption('GSM7295284');
 await button('Add track').click();
 await q.fill('chr3:36532500-36536500');await q.press('Enter');await ready(1);
 await page.locator('[data-direction=Higher]').first().waitFor();
 console.log('higher DMR',await page.locator('[data-direction=Higher] title').first().textContent());
 await page.locator('.epi-browser').scrollIntoViewIfNeeded();await snap('higher');
 const download=page.waitForEvent('download');await page.getByText('Download TSV').click();
 const rows=fs.readFileSync(await (await download).path(),'utf8').trim().split('\n').map(x=>x.split('\t'));
 assert.equal(Number(rows.find(x=>x[7]==='36534000'&&x[10]==='Δβ')[9]),.296521499245285);
 assert.deepEqual(rows.find(x=>x[10]==='Δβ').slice(15),['NA','NA','NA']);
 const site=rows.find(x=>x[10]==='β'&&Number(x[11])>0);
 const match=await page.evaluate(async ([start,end])=>{
  const q=new URLSearchParams({sample:'GSM7295284',assembly:'mm10',view:'sites',locus:'chr3:'+start+'-'+end,depth:5,offset:0});
  const {rows}=await (await fetch('/api/review/wgbs/analysis?'+q)).json();
  return [rows.reduce((a,b)=>a+b.m,0),rows.reduce((a,b)=>a+b.depth,0),rows.length];
 },site.slice(7,9));
 assert.deepEqual(site.slice(15).map(Number),[match[0],match[1],5]);
 assert.equal(Number(site[12]),match[1]);assert.equal(Number(site[11]),match[2]);
 assert.equal(Number(site[9]),match[0]/match[1]);
 const bins=rows.filter(row=>row[10]==='β');
 const track=page.getByRole('slider',{name:'GSM7295284 CpG bin'});
 const selection=track.locator('..').locator('.epi-bin-readout');
 const inspect=async n=>{
  assert.equal(await track.getAttribute('aria-valuenow'),String(n));
  const row=bins[n-1],text=await selection.innerText();
  assert.ok(text.includes(row[6]+':'+row[7]+'–'+row[8]) && text.includes('≥5×'));
  assert.ok((await track.getAttribute('aria-valuetext')).includes(text));
  if(+row[16]){
   assert.ok(text.includes(Number(row[15]).toLocaleString('en-US')+(Number(row[15])===1?' methylated call /':' methylated calls /')));
   assert.ok(text.includes(Number(row[16]).toLocaleString('en-US')+' total calls'));
  }else{
   assert.equal(row[9],'NA');assert.match(text,/No methylation estimate/);
  }
 };
 const initialURL=page.url();
 await track.focus();await track.press('Home');await inspect(1);
 await track.press('ArrowRight');await inspect(2);
 await track.press('End');await inspect(bins.length);
 assert.ok(await track.evaluate(el=>el===document.activeElement));
 await track.tap();
 const tapped=Number(await track.getAttribute('aria-valuenow'));
 assert.ok(tapped>1 && tapped<bins.length);
 await page.locator('.epi-intro h1').click();
 await inspect(tapped);
 assert.equal(page.url(),initialURL);
 console.log('verified positive DMR, independently summed calls, keyboard and tap',match);
 // Intentionally fail one round of site and DMR requests after checking cancellation.
 const block='**/api/review/wgbs/analysis?*';
 let unlock;
 const pause=new Promise(resolve=>unlock=resolve);
 await page.route(block,async r=>{await pause;return r.fulfill({status:503,body:'Unavailable'}).catch(()=>{})});
 await q.fill('chr3:36531000-36535000');await q.press('Enter');
 const spin=page.locator('.multisaid-loading__ring');await spin.waitFor({state:'visible'});
 const b=await spin.boundingBox();
 console.log('spinner',b);
 assert(Math.abs(b.x+b.width/2-720)<3&&Math.abs(b.y+b.height/2-480)<3);
 assert(await q.evaluate(el=>el===document.activeElement));
 assert(await sel('Assay').isEnabled());await button('Cancel load').click();await busy();
 assert.match(await page.locator('.epi-status').innerText(),/cancelled/);
 unlock();await q.press('Enter');await button('Retry').waitFor();await busy();
 await page.unroute(block);await button('Retry').click();await ready(1);
 await goto('/assays/methylation/?analysis=landscape&tracks=GSM7295284&assembly=GRCh38');
 await page.getByText(/A linked assembly or library/).waitFor();await busy();
 assert.equal(await page.locator('.epi-chart').count(),0);
 }else if(suite==='context'){
 const params=()=>new URL(page.url()).searchParams;
 const button=name=>page.getByRole('button',{name,exact:true});
 const sel=label=>page.getByLabel(label,{exact:true});
 const input=sel('Gene, Ensembl ID or interval'),models=sel('Genes in view');
 const state=async()=>{
  await models.waitFor();
  await busy();
  assert.equal(new URL(await page.locator('.epi-browser a').first().getAttribute('href')).href,page.url());
 };
 // The queried model ranks fourth of five on the unprioritized GENCODE axis.
 const hic='ENSG00000177374', smg='ENSG00000070366';
 const base='/assays/methylation/?analysis=landscape&assembly=GRCh38';
 await goto(base+'&gene=HIC1&focus=gene&tracks=GSM3020119');
 await state();
 const checkGene=async()=>{
  assert.equal(params().get('gene'),hic);
  assert.equal(params().get('focus'),'gene');
  assert.equal(params().has('locus'),false);
  assert.equal(await models.inputValue(),hic);
  assert.match(await page.locator('.epi-chart svg title').first().textContent(),/^HIC1 /);
  assert.match(await page.locator('.epi-browser h2').innerText(),/HIC1 .*chr17:2052153-2065241/);
 };
 await checkGene();
 await input.fill('DMD');
 await button('Remove GSM3020119').click();await state();await checkGene();
 assert.equal(await input.inputValue(),'DMD');
 await sel('Assay').selectOption('ChIP-seq');
 await sel('Study').selectOption('GSE111009');
 await sel('Library and mark').selectOption('GSM3020119');
 await button('Add track').click();await state();await checkGene();
 assert.equal(await input.inputValue(),'DMD');
 assert.ok(await button('Download TSV').isEnabled());
 const histone=page.waitForEvent('download');await button('Download TSV').click();
 const histoneRows=fs.readFileSync(await (await histone).path(),'utf8').trim().split('\n');
 assert.ok(histoneRows.every(line=>line.split('\t').length===15));
 assert.equal(await page.getByRole('slider',{name:/CpG bin/}).count(),0);
 await models.selectOption(smg);
 assert.equal(params().get('model'),smg);
 assert.equal(params().get('gene'),hic);
 assert.match(await page.locator('.epi-chart svg title').first().textContent(),/^SMG6 /);
 await button('Remove GSM3020119').click();await state();
 assert.equal(await models.inputValue(),smg);
 await page.reload({waitUntil:'domcontentloaded'});await state();
 assert.equal(await models.inputValue(),smg);
 await input.fill('DMD');await input.press('Enter');await state();
 assert.match(await page.locator('.epi-browser h2').innerText(),/DMD .*chrX:33141609-33341609.*First 200 kb/);
 assert.equal(params().get('gene'),'ENSG00000198947');
 assert.equal(params().has('model'),false);
 await snap('long-gene');
 await goto(base+'&tracks=&locus=chr1:1000-201001');
 await page.getByText(/Narrow this interval/).waitFor();await busy();
 assert.equal(await page.locator('.epi-chart').count(),0);
 await goto(base+'&locus=chr1:500-600&locus=chr1:600-700');
 await page.getByText(/duplicate parameters/).waitFor();await busy();
 assert.equal(await page.locator('.epi-chart').count(),0);
 const dataset='EXP__human__CHIP__H3K27ac__GSE111009__GSE111009_H3K27ac_Skin_Fibroblas__f29fec1a8d';
 const chip='/assays/chromatin/?dataset='+dataset+'&sample=GSM3020119&chrom=chr1&start=825683&end=828573';
 await goto(chip+'&compareSignal=GSM3020123#genome');
 const cross=page.locator('#genome .epi-entry');
 await cross.waitFor();
 const peer=sel('Compare signal with');
 assert.equal(await peer.inputValue(),'GSM3020123');
 const tracks=async()=>new URL(await cross.getAttribute('href')).searchParams.get('tracks');
 assert.equal(await tracks(),'GSM3020119,GSM3020123');
 await peer.selectOption('');assert.equal(await tracks(),'GSM3020119');
 await peer.selectOption('GSM3020123');assert.equal(await tracks(),'GSM3020119,GSM3020123');
 await cross.click();
 await page.waitForURL(/analysis=landscape/);await busy();
 await button('Download TSV').waitFor();
 await page.waitForFunction(()=>document.querySelector('.epi-status')?.textContent.startsWith('2 libraries'));
 assert.equal(params().get('tracks'),'GSM3020119,GSM3020123');
 assert.equal(params().get('locus'),'chr1:825683-828573');
 assert.deepEqual(await page.locator('.epi-label a').allTextContents(),['GSM3020119 · H3K27ac','GSM3020123 · H3K27ac']);
 await snap('peers');
 }else if(suite==='details'){
 await goto('/assays/methylation/?dataset=GSM7295284&locus=chr18:30264000-30271000#genome');
 await page.locator('.wg-locus [data-direction=Lower]').first().waitFor();await busy();await page.locator('#genome').evaluate(el=>el.scrollIntoView());
 console.log('WGBS', (await page.locator('#genome').innerText()).slice(0,760));await snap('wg');
 assert.equal(await page.locator('#enrichment,#wg-private-tss,#landscape').count(),0);
 const choice=page.getByLabel('DMR contrast');
 await choice.selectOption('dorsal_Old_Young');
 await page.getByText(/No DMR calls across 1,841,130/).waitFor();await busy();
 await page.getByRole('button',{name:'Zoom in 2×',exact:true}).first().click();
 await page.getByText(/No DMR calls across 1,841,130/).waitFor();await busy();
 assert.equal(await choice.inputValue(),'dorsal_Old_Young');
 await goto('/assays/chromatin/?dataset=EXP__human__CHIP__H3K27ac__GSE111009__GSE111009_H3K27ac_Skin_Fibroblas__f29fec1a8d#genome');
 await page.locator('#genome .epi-entry').waitFor();await busy();
 console.log('histone', (await page.locator('#enrichment').innerText()).slice(0,110));
 assert.doesNotMatch(await page.locator('body').innerText(),/Ranked GO|KEGG|GO enrichment/);await snap('chip');
 // The corrected TSS panel has a separate download menu outside #enrichment.
 await goto('/assays/chromatin/?dataset=EXP__human__CUTRUN__H3K27ac__GSE226425__GSE226425_H3K27ac_Healthy_1__8e363d882d#landscape');
 await page.getByRole('button',{name:'Load TSS signals'}).click();
 const library=page.getByLabel('Reviewed library',{exact:true});
 await library.selectOption('GSM7074767_dedup');
 const download=page.getByRole('link',{name:'Corrected BigWig',exact:true});
 await download.waitFor();await busy();
 assert.match(await download.getAttribute('href'),/GSM7074767[.]dedup[.]fragment_CPM[.]bw$/);
 for(const name of ['Corrected peaks','Peak annotations','Union regions'])
   assert.ok(await page.locator('#landscape').getByRole('link',{name,exact:true}).isVisible());
 assert.doesNotMatch(await page.locator('body').innerText(),/Ranked GO|KEGG|GO enrichment/);
 assert.equal(await page.locator('a[href*="GO_camera"],a[href*="KEGG_camera"]').count(),0);
 await page.locator('#landscape').evaluate(el=>el.scrollIntoView());await snap('corrected');
 }
 assert.deepEqual(errors,[]);console.log('PASS',mode,suite);
 }catch(e){console.log((await page.locator('body').innerText()).slice(0,1250));throw e}
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
