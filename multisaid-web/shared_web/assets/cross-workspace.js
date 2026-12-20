/* Linked views of released measurements. No contrasts are fitted in this browser. */
(() => {
  'use strict';
  const source = window.crossSource;
  const $ = id => document.getElementById('co-' + id);
  const get = id => $(id).value;
  const node = (tag, value) => {
    const n = document.createElement(tag);
    if (value != null) n.textContent = value;
    return n;
  };
  const link = (label, path, query, hash = '') => {
    const a = node('a', label);
    a.href = path + '?' + new URLSearchParams(query) + hash;
    return a;
  };
  const button = (label, fn, plain = false) => {
    const b = node('button', label);
    b.type = 'button';
    if (plain) b.className = 'co-pick';
    b.onclick = fn;
    return b;
  };
  const svg = (parent, tag, attrs, title) => {
    const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key,v] of Object.entries(attrs)) n.setAttribute(key, v);
    if (title != null) n.textContent = title;
    parent.append(n);
    return n;
  };
  const pick = (n, label, fn) => {
    svg(n,'title',{},label);
    n.setAttribute('tabindex','0');
    n.setAttribute('role','button');
    n.setAttribute('aria-label',label);
    n.onclick = fn;
    n.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } };
  };
  const number = x => x == null || x === '' || !Number.isFinite(+x) ? '—' :
    +x !== 0 && Math.abs(+x) < .001 ? (+x).toExponential(2) : (+x).toLocaleString('en-US',{maximumFractionDigits:3});
  const table = (id, columns, rows) => {
    const t = node('table');
    const tr = t.createTHead().insertRow();
    for (const c of columns) tr.append(node('th',c));
    const body = t.createTBody();
    for (const values of rows) {
      const r = body.insertRow();
      for (const v of values) r.insertCell().append(v ?? '—');
    }
    $(id).replaceChildren(t);
    return body;
  };
  const save = (name, rows) => {
    const clean = x => {
      const value = String(x ?? '').replace(/[\t\r\n]/g,' ');
      return /^[\s]*[=+@-]/.test(value) && !Number.isFinite(+value) ? "'" + value : value;
    };
    const a = node('a');
    a.href = URL.createObjectURL(new Blob([rows.map(r=>r.map(clean).join('\t')).join('\n')+'\n'],{type:'text/tab-separated-values'}));
    a.download = name + '.tsv'; a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  };
  async function api(path, params, signal) {
    const url = path+'?'+new URLSearchParams(params);
    for (let i=0;;i++) {
      const r = await fetch(url,{signal,headers:{Accept:'application/json'}});
      if (r.status===429 && i<2) {
        await new Promise(done=>setTimeout(done,1300*(i+1)));
        continue;
      }
      if (!r.ok) throw Error('Query unavailable (HTTP '+r.status+').');
      return r.json();
    }
  }
  const rangeText = r => r.chrom+':'+r.start+'-'+r.end;
  const view = () => location.hash.slice(1);
  const path = '/api/review/';
  const mr = (params, signal) => api(path+'mirna/analysis',params,signal);
  let initial = new URLSearchParams(location.search), renderedURL=location.href;
  for (const key of ['direction','kind']) {
    if ([...$(key).options].some(o=>o.value===initial.get(key))) $(key).value=initial.get(key);
  }
  if (/^(?:[0-9]{1,2}|100)$/.test(initial.get('cut'))) $('cut').value=initial.get('cut');
  // Separate the applied GRCh38 query from species-specific target filters.
  // Keep the inactive workspace in this document only, never in shared URLs.
  const snapshots = new Map();
  const panel = () => ['integration','regulatory','priority'].includes(view()) ? view() : 'evidence';
  const familyKey = id => ['regulatory','priority'].includes(id) ? 'network' : id;
  const fields = {
    evidence:'gene assembly chrom start end slide library methylome experiment',
    integration:'gene genes assembly chrom start end slide library methylome experiment focus tracks flank',
    network:'species contrast direction kind cut mature target sort min page picked'
  };
  function syncLinks() {
    const here=panel(), group=familyKey(here);
    const input=new URLSearchParams(location.search), applied=new URLSearchParams();
    for(const k of fields[group].split(' ')) if(input.has(k)) applied.set(k,input.get(k));
    snapshots.set(group,applied);
    for(const a of document.querySelectorAll('.co-tabs a')) {
      const next=a.dataset.tool;
      const dest=new URL(next?'/cross-omics/':'/cross-omics/research/',location.origin);
      const prior=next?snapshots.get(familyKey(next)):applied;
      const params=new URLSearchParams(prior);
      if(group!=='network'&&applied.has('gene')&&next&&familyKey(next)!=='network'&&
         (!prior || next==='evidence'&&here==='integration'&&prior.get('gene')!==applied.get('gene'))) {
        params.delete('chrom');params.delete('start');params.delete('end');
        params.set('gene',applied.get('gene'));
        if(applied.has('assembly'))params.set('assembly',applied.get('assembly'));
      }
      dest.search=params.toString();
      dest.hash=next||'';
      a.href=dest.href;
    }
  }
  function go(next,extra) {
    const dest=new URL(document.querySelector('.co-tabs [data-tool="'+next+'"]').href);
    if(extra)for(const [k,v] of Object.entries(extra)) {
      if(v==null)dest.searchParams.delete(k);else dest.searchParams.set(k,v);
    }
    if(dest.href===location.href)return;
    history.pushState(null,'',dest);
    window.dispatchEvent(new PopStateEvent('popstate'));
    window.scrollTo({top:0,behavior:'instant'});
  }
  window.addEventListener('cross-gene-ready',()=>{renderedURL=location.href;syncLinks();});
  document.querySelector('.co-tabs').addEventListener('click',event=>{
    const a=event.target.closest('[data-tool]');
    if(!a||event.button||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
    event.preventDefault();
    if(a.dataset.tool!==panel())go(a.dataset.tool);
  });
  const putQuery = params => {
    const current=new URL(location.href);
    for(const key of Object.keys(fields))if(key!==familyKey(panel())) {
      for(const k of fields[key].split(' ')) if(!fields[familyKey(panel())].split(' ').includes(k))current.searchParams.delete(k);
    }
    for (const [key,val] of Object.entries(params)) {
      if (val==null||val==='') current.searchParams.delete(key);
      else current.searchParams.set(key,String(val));
    }
    if(current.href!==location.href) {
      $('copied').textContent='';
      history.replaceState(history.state,'',current);
      renderedURL=location.href;
      syncLinks();
    }
  };
  const compactSite = id => {
    const a=window.atacSources.info(atacLibraries.find(x=>x.accession===id)||{accession:id});
    return a.atac||id;
  };
  let firstNetwork=true, firstMatrix=true, atacLibraries=[], matrixConfig, sourceWarning='';
  const visibleAssay=()=>!$('integration').hidden;
  function remember(row=selected,r=region) {
    if(!visibleAssay()||!matrixConfig)return;
    $('copy').disabled=false;
    const {ids,choice,flank}=matrixConfig;
    putQuery({genes:ids.join(','),flank,library:choice.library,methylome:choice.dataset,experiment:choice.experiment,
      assembly:'GRCh38',slide:source.slide,focus:row?.id,chrom:r?.chrom,start:r?.start,end:r?.end,
      gene:row&&r&&row.r.chrom===r.chrom&&row.locus.left<r.end&&row.locus.right>r.start?row.symbol:null,
      tracks:[...enabled].join(',')||'none'});
  }
  const assay = () => ({library:get('atac'),dataset:get('wgbs'),experiment:get('chip')});
  let matrix = [], selected, region, activeMatrix, activeTracks, latestTracks, sourceReady;
  const trackNames = {atac:'ATAC insertions',wgbs:'CpG methylation β',depth:'CpG depth',chip:'Histone peaks'};
  const shortLabel = id => $(id).selectedOptions[0]?.textContent;
  async function fetchSources(signal) {
    const [a,w,c] = await Promise.all([api(path+'atac/catalog',{},signal),api('/api/inventory/wgbs/datasets',{},signal),api(path+'chromatin/catalog',{},signal)]);
    while(w.next_offset!=null) {
      if(w.next_offset!==w.rows.length||!w.rows.length)throw Error('Incomplete dataset list.');
      const more=await api('/api/inventory/wgbs/datasets',{offset:w.next_offset},signal);
      if(!more.rows.length||more.total!==w.total)throw Error('Inconsistent dataset list.');
      w.rows.push(...more.rows);w.next_offset=more.next_offset;
    }
    if(w.total!==w.rows.length)throw Error('Incomplete dataset list.');
    signal.throwIfAborted();
    atacLibraries=a.libraries;
    if (a.assembly!=='GRCh38') throw Error('The ATAC reference is incompatible.');
    for (const [id,list,def] of [
      ['atac',a.libraries.map(x=>[x.accession,x.study+' · '+window.atacSources.label(x)]),source.library],
      ['wgbs',w.rows.filter(x=>x.reference==='GRCh38'&&x.species==='human').map(x=>[x.sample,x.study+' · '+x.sample]),source.methylome],
      ['chip',c.experiments.filter(x=>x.species==='human'&&x.assembly==='GRCh38'&&x.study!=='GSE226425').map(x=>[x.id,x.target+' · '+x.study+' · '+x.replicates.join(', ')]),source.experiment],
    ]) {
      $(id).replaceChildren(...list.map(([v,label])=>new Option(label,v)));
      const chosen = initial.get({atac:'library',wgbs:'methylome',chip:'experiment'}[id]);
      const requested = id === 'atac' && chosen ? window.atacSources.resolve(a.libraries,chosen)?.accession : chosen;
      if (list.some(([v])=>v===requested)) $(id).value=requested;
      else if(chosen){
        $(id).add(new Option('Choose a compatible assay',''),0);
        $(id).value='';$('sources').open=true;
      } else if (list.some(([v])=>v===def)) $(id).value=def;
      else throw Error('Missing reference assay.');
      $(id).onchange=loadMatrix;
    }
  }
  // The site service accepts at most 200 kb. Group adjacent half-open ranges
  // without creating a tiny trailing window at the edge of a chromosome.
  function siteWindows(r) {
    const span=r.end-r.start, n=Math.ceil(span/200000);
    const edge=i=>r.start+Math.floor(i*span/n);
    return Array.from({length:n},(_,i)=>({chrom:r.chrom,start:edge(i),end:edge(i+1)}));
  }
  function verifySites(page,r,part,offset,choice) {
    const {total,limit,rows}=page;
    if(!Number.isSafeInteger(total)||total<0||total>r.end-r.start||
       !Number.isSafeInteger(limit)||limit<=0||limit>100||page.offset!==offset||
       (page.state!=='available'&&!(page.state==='no_covered_sites'&&total===0))||
       !page.scope||(document.body.dataset.release==='public-data'&&!document.querySelector('meta[name=multisaid-internal]')&&page.scope!=='public')||
       rows.length!==Math.min(limit,total-offset)||
       (page.sample!=null&&page.sample!==choice.dataset)||
       (page.assembly!=null&&!['hg38','GRCh38'].includes(page.assembly))||
       (part.total!=null&&(total!==part.total||page.scope!==part.scope||limit!==part.limit)))
      throw Error('CpG page mismatch');
    let last=part.rows.at(-1)?.start0??-1;
    for(const x of rows){
      if(x.chrom!==r.chrom||!Number.isSafeInteger(x.start0)||x.start0<r.start||x.start0>=r.end||
         x.start0<=last||x.end0!==x.start0+1||!Number.isSafeInteger(x.m)||!Number.isSafeInteger(x.u)||
         x.m<0||x.u<0||!Number.isSafeInteger(x.depth)||x.depth!==x.m+x.u||x.depth<5||
         !Number.isFinite(x.beta)||Math.abs(x.beta-x.m/x.depth)>1e-6)
        throw Error('Invalid CpG call');
      last=x.start0;
    }
    return {total,limit,scope:page.scope,more:offset+rows.length<total};
  }
  function verifyPeaks(page,r,part,offset,choice,kind){
    const {rows,page_size:limit,next_offset:next}=page;
    const atac=kind==='atac';
    if(page.assembly!=='GRCh38'||page.chrom!==r.chrom||page.start0!==r.start||page.end0!==r.end||
       page.offset!==offset||limit!==80||rows.length>limit||(!rows.length&&offset>0)||
       (next!==null&&(next!==offset+limit||rows.length!==limit))||
       (atac&&offset===20000&&rows.length===limit))
      throw Error('Mismatched genomic page');
    const lib=page.libraries?.[0], catalog=atacLibraries.find(v=>v.accession===choice.library);
    if(atac?(page.libraries?.length!==1||lib?.accession!==choice.library||
         !Number.isSafeInteger(lib.ccre_insertions)||lib.ccre_insertions<=0||
         !catalog||['nuclei','study','ccre_insertions'].some(k=>lib[k]!==catalog[k]||(offset&&lib[k]!==part.lib[k]))):
       (page.experiment!==choice.experiment||(page.peak_set&&page.peak_set!=='archive')||
         (offset&&page.peak_type!==part.peakType)))throw Error('Track source changed');
    const keys=new Set();
    let last=part.rows.at(-1)?.start0??-1;
    for(const x of rows) {
      const key=atac?x.element:[x.start0,x.end0,x.name].join('|');
      if(!Number.isSafeInteger(x.start0)||!Number.isSafeInteger(x.end0)||x.start0<0||x.start0<last||
         x.end0<=x.start0||x.end0>size(r.chrom)||x.start0>=r.end||x.end0<=r.start||
         !key||keys.has(key)||part.seen.has(key))throw Error('Invalid or repeated interval');
      if(atac?(!/^EH38E[0-9]+$/.test(x.element)||typeof x.classes!=='string'||
          !Array.isArray(x.insertions)||x.insertions.length!==1||x.insertions[0]>lib.ccre_insertions||!Number.isSafeInteger(x.insertions[0])||x.insertions[0]<0||
          !Array.isArray(x.per_million_ccre_insertions)||x.per_million_ccre_insertions.length!==1||
          !Number.isFinite(x.per_million_ccre_insertions[0])||
          Math.abs(x.per_million_ccre_insertions[0]-1e6*x.insertions[0]/lib.ccre_insertions)>1e-6):
          ((x.signal_value!==null&&!Number.isFinite(x.signal_value))||
           (x.caller_score!=null&&(!Number.isSafeInteger(x.caller_score)||x.caller_score<0))||
           (x.summit0!=null&&(!Number.isSafeInteger(x.summit0)||x.summit0<x.start0||x.summit0>=x.end0))))
        throw Error('Invalid track measurement');
      last=x.start0;
      keys.add(key);
    }
    for(const key of keys)part.seen.add(key);
    return {lib,peakType:page.peak_type,more:next!==null};
  }
  async function intervals(kind,r,choice,signal,checkpoint={},progress=()=>{}) {
    const sites=kind==='wgbs';
    const windows=sites?siteWindows(r):[r];
    const parts=checkpoint.parts??=windows.map(()=>({rows:[],seen:new Set()}));
    const url=path+({wgbs:'wgbs/analysis',atac:'atac/interval',chip:'chromatin/interval'})[kind];
    for(const [i,window] of windows.entries()){
      const part=parts[i];
      const params=sites?{view:'sites',sample:choice.dataset,assembly:'hg38',locus:rangeText(window),depth:5}:
        kind==='chip'?{...r,experiment:choice.experiment,peak_set:'archive'}:{...r,library:choice.library};
      while(part.more!==false){
        signal.throwIfAborted();
        const offset=part.rows.length;
        const page=await api(url,{...params,offset},signal);
        signal.throwIfAborted();
        if(!Array.isArray(page.rows))throw Error('Missing records');
        const metadata=sites?verifySites(page,window,part,offset,choice):verifyPeaks(page,r,part,offset,choice,kind);
        if(sites&&i&&parts[0].scope!==page.scope)throw Error('CpG archive changed');
        // Commit a page only after every row passes. Never export a prefix.
        part.rows.push(...page.rows);
        Object.assign(part,metadata);
        if(sites)progress(i+1,parts.length,part.rows.length,part.total);
        if(part.more)await new Promise(resolve=>setTimeout(resolve,150));
      }
    }
    return {rows:parts.flatMap(part=>part.rows),lib:parts[0].lib};
  }
  const settle = promise=>promise.catch(e=>{if(e.name==='AbortError')throw e;return null;});
  const countAtac = d=>d ? d.rows.filter(x=>x.insertions[0]>0).length:null;
  const countChip = d=>d ? d.rows.length:null;
  const keys = ['Gene','RNA · nuclei %','ST · spots %','ATAC · cCREs with signal','WGBS · corrected %','Histone · peaks'];
  const statusOf = d=>!d?'Read failed':d.rows.length?'Complete':'No records';
  function cpgStats(d) {
    if(!d||!d.rows.length)return {status:d?'No CpGs at ≥5×':statusOf(d)};
    const m=d.rows.reduce((n,v)=>n+v.m,0),u=d.rows.reduce((n,v)=>n+v.u,0);
    return {m,u,count:d.rows.length,pct:100*m/(m+u),status:'Complete'};
  }
  const values = row => [row.symbol,...(row.v||[null,null,null,null,null])];
  function paintMatrix() {
    // Reuse the gene buttons so later rows and track changes preserve keyboard focus.
    const body=$('matrix').querySelector('tbody') ||
      table('matrix',keys,matrix.map(row=>[row.symbol,row.message,'','','','']));
    const scale=[100,100,Math.max(1,...matrix.map(row=>row.v?.[2]||0)),100,Math.max(1,...matrix.map(row=>row.v?.[4]||0))];
    matrix.forEach((r,i)=>{
      const tr=body.rows[i]; tr.classList.toggle('co-active',selected===r);
      if(!r.v){tr.cells[1].textContent=r.message;return;}
      if(!tr.cells[0].firstElementChild)tr.cells[0].replaceChildren(button(r.symbol,()=>openRow(r),true));
      tr.cells[0].firstElementChild.setAttribute('aria-pressed',String(selected===r));
      r.v.forEach((v,j)=>{
        tr.cells[j+1].textContent=number(v);
        if(v==null){
          tr.cells[j+1].textContent=r.notes[j];
          tr.cells[j+1].className='co-missing';return;
        }
        tr.cells[j+1].title=r.notes[j];
        tr.cells[j+1].className='co-cell';
        tr.cells[j+1].style.setProperty('--v',Math.min(100,100*v/scale[j])+'%');
      });
    });
  }
  async function resolveRow(row,choice,signal,flank) {
    const {genes,index}=await source.lookup(row.input,signal);
    if (genes.length!==1) {row.message=genes.length?'Use Ensembl ID':'Not indexed';return;}
    const gene=genes[0], locus=source.locusFor(gene.tss);
    if (!locus) {row.message='No compatible TSS';return;}
    const {chrom}=locus.region;
    const r={chrom,start:Math.max(0,locus.left-flank),end:Math.min(size(chrom),locus.right+flank)};
    if(r.end-r.start>500000){row.message='TSS range too wide';return;}
    const cp=source.cpgWindow(locus);
    const [st,a,w,c]=await Promise.all([
      row.spatial ?? api(path+'spatial/expression',{gene:gene.id,slide:source.slide},signal),
      row.a ?? intervals('atac',r,choice,signal),
      row.w ?? intervals('wgbs',cp,choice,signal),
      row.c ?? intervals('chip',r,choice,signal)
    ].map(value=>settle(Promise.resolve(value))));
    signal.throwIfAborted();
    const methyl=cpgStats(w);
    const spatial=st?.slide===source.slide&&st.id===gene.id&&st.targeted&&st.total_spots>0;
    const outside=st?.slide===source.slide&&st.id===gene.id&&st.targeted===false;
    Object.assign(row,{spatial:spatial||outside?st:null,symbol:gene.symbol,id:gene.id,r,locus,a,w,c,cp,methyl,choice,
      rna:[gene.detected,index.nuclei],st:spatial?[st.detected_spots,st.total_spots]:[],
      notes:[gene.detected+' / '+index.nuclei+' nuclei',spatial?st.detected_spots+' / '+st.total_spots+' spots':
        outside?'Outside panel':'Read failed',statusOf(a),
        methyl.count?methyl.count+' CpGs · '+methyl.m+' methylated of '+(methyl.u+methyl.m)+' reads':methyl.status,statusOf(c)],
      v:[100*gene.detected/index.nuclei,spatial?100*st.detected_spots/st.total_spots:null,countAtac(a),methyl.pct??null,countChip(c)]});
  }
  function size(chrom) {
    return chrom==='chrX'?156040895:chrom==='chrY'?57227415:source.chromosomes[Number(chrom.slice(3))-1];
  }
  function clearTracks() {
    activeTracks?.abort();activeTracks=null;latestTracks=null;trackJob=null;
    control.hidden=true;
    $('download').onclick=null;
    for(const id of ['tracks','summary','links','reading','status'])$(id).replaceChildren();
    $('download').disabled=true;$('download').textContent='Export tracks';
  }
  function openRow(row,custom) {
    selected=row;paintMatrix();openInterval(custom||row.r);
  }
  async function loadMatrix(event,fromTargets=false) {
    event?.preventDefault();
    const ids=[...new Set(get('genes').trim().toUpperCase().split(/[\s,;]+/).filter(Boolean))];
    activeMatrix?.abort();activeMatrix=null;
    const restore=firstMatrix;
    const focus=fromTargets?null:restore?initial.get('focus'):selected?.id;
    matrixConfig=null;
    if(visibleAssay())$('copy').disabled=true;
    selected=null;region=null;matrix=[];clearTracks();$('range').value='';
    $('retry').hidden=true;
    $('export').disabled=true;$('matrix').replaceChildren();$('design').textContent='';
    if (!ids.length||ids.length>12||ids.some(x=>!/^[A-Z0-9][A-Z0-9_.-]{0,63}$/.test(x))) {
      $('load').textContent='Enter 1–12 different gene symbols or Ensembl IDs.';return;
    }
    if(restore && initial.has('assembly') && !['GRCh38','hg38'].includes(initial.get('assembly'))) {
      firstMatrix=false;
      $('load').textContent='This matrix requires human GRCh38. Check the genes and choose Compare genes to start a separate human query.';
      return;
    }
    const ctrl=activeMatrix=new AbortController(), {signal}=ctrl;
    const done=window.MultiSAIDLoading?.start('Comparing genes…',{signal});
    try {
      await compare(ids,signal,restore,focus,fromTargets);
    } finally {
      done?.();
      if(activeMatrix===ctrl)activeMatrix=null;
    }
  }
  async function compare(ids,signal,restore,focus,fromTargets) {
    $('load').textContent='Opening the assay indexes…';
    try {
      if(!sourceReady) {
        await fetchSources(signal);
        signal.throwIfAborted();
        sourceReady=true;
      }
    } catch {
      if(signal.aborted)return;
      sourceReady=null;
      $('load').textContent='Assay indexes unavailable. Use Compare genes to retry.';return;
    }
    if(signal.aborted)return;
    firstMatrix=false;
    const choice=assay(), flank=+get('flank');
    if(!choice.library||!choice.dataset||!choice.experiment){
      $('load').textContent='Requested assay is outside this GRCh38 index. Choose a compatible source above.';return;
    }
    const hasRegion=restore&&!fromTargets&&['chrom','start','end'].some(k=>initial.has(k));
    const given=hasRegion?{chrom:initial.get('chrom')||'',start:Number(initial.get('start')),end:Number(initial.get('end'))}:null;
    const custom=given&&['start','end'].every(k=>/^\d+$/.test(initial.get(k)))&&validate(given)?given:null;
    sourceWarning=hasRegion&&!custom?'Invalid or oversized interval. Showing indexed TSS windows instead. ':'';
    if(restore&&initial.has('slide')&&initial.get('slide')!==source.slide) sourceWarning+='The requested slide is not in the reference index. ST uses '+source.slide+'. ';
    matrixConfig={ids,choice,flank};
    $('design').textContent=sourceWarning+'GRCh38 · GSE312129 SSc1 RNA and SSC1 Visium from separate biopsies. '+(choice.library===source.library?'ATAC and RNA share the Multiome specimen. ':'ATAC is an independent selection. ')+'WGBS and histone signals are contextual tracks. No donor pairing is assumed.';
    matrix=ids.map(symbol=>({symbol,input:symbol,message:'Loading…'}));paintMatrix();
    let loaded=0;
    for (const row of matrix) {
      if(signal.aborted)return;
      try {await resolveRow(row,choice,signal,flank);} catch {row.message='Read failed';}
      if(signal.aborted)return;
      $('load').textContent=(++loaded)+' of '+ids.length+' loci checked.';
      if(!selected&&!region&&row.v&&(!focus||focus===row.id))openRow(row,custom);else paintMatrix();
    }
    if(!selected&&!region){
      const first=matrix.find(row=>row.v);
      if(first)openRow(first,custom);
      else if(custom)openInterval(custom);
      else {
        $('status').textContent='Select a gene with an indexed TSS or enter a GRCh38 interval.';
        remember();
      }
    }
    finishMatrix();
  }
  const failedRow=row=>row.v ? !row.spatial||!row.a||!row.w||!row.c : row.message==='Read failed';
  function finishMatrix(){
    $('export').disabled=false;
    const failures=matrix.filter(failedRow).length;
    $('retry').hidden=!failures && document.activeElement!==$('retry');
    $('retry').setAttribute('aria-disabled',String(!failures));
    $('retry').textContent=failures?'Retry failed requests':'Requests recovered';
    $('load').textContent+=' RNA and ST report detection. WGBS pools methylated and total reads at CpGs with ≥5× depth within 1 kb of the TSS midpoint. ATAC and histone counts use the selected flanks.';
    if(failures)$('load').textContent+=' Some requests failed for '+failures+(failures===1?' gene.':' genes.');
  }
  $('retry').onblur=()=>{
    if(!activeMatrix&&!matrix.some(failedRow))$('retry').hidden=true;
  };
  $('retry').onclick=async()=>{
    if(activeMatrix||!matrixConfig||!matrix.some(failedRow))return;
    const ctrl=activeMatrix=new AbortController(), {signal}=ctrl;
    const done=window.MultiSAIDLoading?.start('Retrying failed requests…',{signal});
    const {choice,flank}=matrixConfig;
    $('retry').setAttribute('aria-disabled','true');
    $('export').disabled=true;
    $('load').textContent='Retrying failed requests…';
    try {
      for(const row of matrix.filter(failedRow)){
        const refresh=!row.a||!row.c;
        try {await resolveRow(row,choice,signal,flank);} catch {if(!signal.aborted)row.message='Read failed';}
        if(signal.aborted)return;
        paintMatrix();
        if(row.v&&!selected&&!region)openRow(row);
        else if(refresh&&selected===row&&region&&rangeText(region)===rangeText(row.r))openInterval(region,latestTracks?.sites);
      }
      $('load').textContent=matrix.some(failedRow)?'Retry finished.':'All failed requests recovered.';
      finishMatrix();
    } finally {
      done?.();
      if(activeMatrix===ctrl)activeMatrix=null;
    }
  };
  $('export').onclick=()=>{
    const {choice,flank}=matrixConfig;
    const header=[...keys,'Input','Ensembl ID','GRCh38 window [start,end)','Flank bp','TSS midpoint 0-based','RNA catalog key','Visium slide',
      'ATAC catalog key','ATAC fragment GSM','WGBS sample','Histone experiment','RNA detected','RNA nuclei','ST detected','ST spots',
      'CpG window [start,end)','CpG count ≥5x','Methylated','Unmethylated','ATAC status','WGBS status','Histone status','ST status','Row status','Reproduce'];
    save('GRCh38-evidence',[header,...matrix.map(row=>[...values(row),row.input,row.id,row.r&&rangeText(row.r),flank,row.locus?.anchor,
      source.library,source.slide,choice.library,compactSite(choice.library),choice.dataset,choice.experiment,row.rna?.[0],row.rna?.[1],row.st?.[0],row.st?.[1],
      row.cp&&rangeText(row.cp),row.methyl?.count,row.methyl?.m,row.methyl?.u,row.v&&statusOf(row.a),row.methyl?.status,
      row.v&&statusOf(row.c),row.notes?.[1],row.v?(row.v.includes(null)?'Incomplete':'Complete'):row.message,location.href])]);
  };
  $('query').onsubmit=loadMatrix;
  $('flank').onchange=loadMatrix;
  const preferred=initial.get('tracks')?.split(',');
  const enabled=new Set(preferred?.every(k=>k==='none'||Object.hasOwn(trackNames,k))?preferred.filter(k=>k!=='none'):['atac','wgbs','chip']);
  for (const [id,title] of Object.entries(trackNames)) {
    const label=node('label'),check=node('input');check.type='checkbox';check.checked=enabled.has(id);
    check.onchange=()=>{if(check.checked)enabled.add(id);else enabled.delete(id);if(latestTracks)drawTracks();remember();};
    label.append(check,title);$('track-tools').append(label);
  }
  function validate(r) {
    return r&&/^chr(?:[1-9]|1\d|2[0-2]|X|Y)$/.test(r.chrom)&&Number.isInteger(r.start)&&Number.isInteger(r.end)&&size(r.chrom)&&r.start>=0&&r.end<=size(r.chrom)&&r.end>r.start&&r.end-r.start<=500000;
  }
  $('locus').onsubmit=e=>{
    e.preventDefault();
    const m=get('range').trim().replaceAll(',','').match(/^(chr(?:[1-9]|1\d|2[0-2]|X|Y)):(\d+)[-–](\d+)$/);
    const r=m&&{chrom:m[1],start:+m[2],end:+m[3]};
    if(!validate(r)){$('status').textContent='Use a valid GRCh38 interval of 1–500,000 bases. The displayed range is unchanged.';return;}
    openInterval(r);
  };
  function move(factor,delta=0,anchor=.5) {
    if(!region)return;
    const {chrom,start,end}=region,span=end-start,w=Math.max(10,Math.min(500000,Math.round(span*factor)));
    const x=Math.max(0,Math.min(size(chrom)-w,Math.round(start+delta*span+(span-w)*anchor)));
    openInterval({chrom,start:x,end:x+w});
  }
  document.querySelectorAll('#co-locus [data-shift]').forEach(b=>b.onclick=()=>move(1,+b.dataset.shift*.4));
  document.querySelectorAll('#co-locus [data-scale]').forEach(b=>b.onclick=()=>move(+b.dataset.scale));
  $('reset').onclick=()=>selected&&openInterval(selected.r);
  const control=$('track-action');
  let trackJob;
  function setAction(text,disabled=false){
    control.textContent=text;
    control.setAttribute('aria-disabled',String(disabled));
    control.hidden=disabled&&document.activeElement!==control;
  }
  control.onblur=()=>{if(control.getAttribute('aria-disabled')==='true')control.hidden=true;};
  control.onclick=()=>{
    if(!trackJob||control.getAttribute('aria-disabled')==='true')return;
    if(activeTracks){
      activeTracks.abort();
      activeTracks=null;
      setAction('Resume tracks');
      $('status').textContent=rangeText(trackJob.r)+' · Paused. Verified pages are saved for this interval.';
    }else loadTracks(trackJob);
  };
  function openInterval(r,sites) {
    if(!validate(r)||!get('atac')||!get('wgbs')||!get('chip')||!matrixConfig)return;
    clearTracks();
    region=r;remember();$('range').value=rangeText(r);
    const same=selected&&rangeText(r)===rangeText(selected.r);
    trackJob={r,choice:assay(),sources:{atac:{result:same?selected.a:null},
      wgbs:{result:sites},chip:{result:same?selected.c:null}}};
    return loadTracks(trackJob);
  }
  async function loadTracks(job){
    const {r,choice,sources}=job;
    const ctrl=activeTracks=new AbortController(), {signal}=ctrl;
    const done=window.MultiSAIDLoading?.start('Reading genome tracks…',{signal});
    const prefix=rangeText(r)+' · ';
    $('status').textContent=prefix+'Reading tracks…';
    setAction('Pause tracks');
    const progress=(i,n,count,total)=>{
      if(signal.aborted)return;
      $('status').textContent=prefix+(n===1?'':'Window '+i+' of '+n+' · ')+
        number(count)+' of '+number(total)+' CpGs checked';
    };
    try {
      await Promise.all(Object.entries(sources).map(async ([kind,state])=>{
        if(state.result)return;
        try {
          const result=await intervals(kind,r,choice,signal,state,progress);
          if(!signal.aborted)state.result=result;
        }catch(err){
          if(!signal.aborted)state.result=null;
        }
      }));
      if(signal.aborted||trackJob!==job)return;
      const missing=Object.keys(sources).filter(k=>!sources[k].result);
      const complete=!missing.length;
      setAction(complete?'Tracks loaded':'Retry missing tracks',complete);
      renderTracks(r,choice,sources.atac.result,sources.wgbs.result,sources.chip.result,missing);
    } finally {
      done?.();
      if(activeTracks===ctrl)activeTracks=null;
    }
  }
  function renderTracks(r,choice,a,w,c,missing) {
    const rows = {
      atac:a?.rows.map(x=>[x.start0,x.end0,x.insertions[0],x.element+' · '+x.classes]),
      chip:c?.rows.map(x=>[x.start0,x.end0,x.signal_value,x.name]),
      wgbs:w?.rows.map(x=>[x.start0,x.end0,x.beta,'Depth '+x.depth]),
      depth:w?.rows.map(x=>[x.start0,x.end0,x.depth,'CpG β '+number(x.beta)])
    };
    latestTracks={r,rows,sites:w,peaks:c?.rows};
    const inGene=selected&&r.chrom===selected.r.chrom&&selected.locus.left<r.end&&selected.locus.right>r.start;
    const q={assembly:'GRCh38',...r,library:choice.library,methylome:choice.dataset,
      experiment:choice.experiment,slide:source.slide,...(inGene?{gene:selected.symbol}:{})};
    const windows=siteWindows(r);
    const labels={atac:'ATAC',chip:'Histone',wgbs:'WGBS'};
    const unavailable=missing.map(k=>labels[k]).join(', ');
    $('status').textContent=rangeText(r)+' · '+(inGene?'TSS range for '+selected.symbol:'Custom interval')+
      ' · CpGs require ≥5× depth.'+(missing.length?' Missing tracks — '+unavailable+'. Retry to resume or use Go to restart.':'');
    $('links').replaceChildren(
      link('ATAC reviewer ↗','/review/atac/',{...q,dataset:choice.library}),
      ...windows.map((part,i)=>link(windows.length===1?'WGBS browser ↗':'WGBS '+(i+1)+' of '+windows.length+' ↗',
        '/assays/methylation/',{...q,...part,dataset:choice.dataset,locus:rangeText(part),'wg.sites':rangeText(part),depth:5},'#wg-private-sites')),
      link('Histone reviewer ↗','/review/chromatin/',{...q,dataset:choice.experiment,peak_set:'archive'}),
      ...(inGene?[link('Reference gene evidence ↗','/cross-omics/',{gene:selected.id,assembly:'GRCh38',...r})]:[])
    );
    const summary=(d,label)=>!d?'Unavailable':number(d.rows.length)+' '+label;
    table('summary',['Assay','Source','Results in view','Measurement'],[
      ['ATAC',shortLabel('atac'),summary(a,'cCREs'),'Fragment endpoints'],
      ['WGBS',shortLabel('wgbs'),summary(w,'CpGs'),w?.rows.length?
        'Depth-weighted methylation '+number(cpgStats(w).pct)+'% · ≥5×':'Single-site β and depth · ≥5×'],
      ['Histone',shortLabel('chip'),summary(c,'peaks'),'Native peak signal']
    ]);
    if(inGene&&['COL1A1','COL1A2','KRT14','KRT5','KRT10','IVL','ACTA2','DCN'].includes(selected.symbol))
      $('links').append(link('Paired donor panel ↗','/cross-omics/research/',{mode:'rna-atac',gene:selected.symbol}));
    $('download').disabled=!Object.values(rows).some(x=>x?.length);
    $('download').textContent=missing.length?'Export available tracks':'Export tracks';
    $('download').onclick=()=>save('GRCh38-tracks',[['track','source','window','chrom','start0','end0','value','annotation','partial','assembly','unit','visible','reproduce',
      'missing_tracks','methylated','unmethylated','depth','min_depth','ccre_insertions_denominator','per_million_ccre_insertions',
      'caller_score','summit0'],
      ...Object.entries(rows).flatMap(([k,v])=>(v||[]).map((x,i)=>{
        const site=k==='wgbs'||k==='depth'?w.rows[i]:null;
        const peak=k==='chip'?c.rows[i]:null;
        return [k,choice[{atac:'library',chip:'experiment'}[k]||'dataset'],rangeText(r),r.chrom,...x,missing.length>0,
          'GRCh38',trackNames[k],enabled.has(k),location.href,unavailable,site?.m,site?.u,site?.depth,site?5:null,
          k==='atac'?a.lib.ccre_insertions:null,k==='atac'?a.rows[i].per_million_ccre_insertions[0]:null,
          peak?.caller_score,peak?.summit0];
      }))]);
    drawTracks();
  }
  function drawTracks() {
    const {r,rows,peaks}=latestTracks, left=165,width=890;
    if(!enabled.size){$('tracks').replaceChildren();$('reading').textContent='Choose a track to display.';return;}
    const map=x=>Math.max(left,Math.min(left+width,left+(x-r.start)*width/(r.end-r.start)));
    const height=72+enabled.size*87;
    $('tracks').replaceChildren();
    const plot=svg($('tracks'),'svg',{viewBox:'0 0 1080 '+height,role:'group','aria-label':'Aligned GRCh38 measurements'});
    const caption=(x,y,value,attr={})=>svg(plot,'text',{x,y,...attr},value);
    caption(6,21,'GRCh38 · '+r.chrom);
    for(let i=0;i<=5;i++){
      const x=left+width*i/5;
      svg(plot,'line',{x1:x,y1:30,x2:x,y2:height,stroke:'#e0e8ef'});
      caption(x,21,number(Math.round(r.start+(r.end-r.start)*i/5)),{'text-anchor':i===0?'start':i===5?'end':'middle'});
    }
    if(selected?.r.chrom===r.chrom&&selected.locus.left<r.end&&selected.locus.right>r.start){
      const x=map(selected.locus.left);
      svg(plot,'rect',{x,y:35,width:Math.max(2,map(selected.locus.right)-x),height:height-35,fill:'#f2ab4d',opacity:'.21'});
      caption(6,51,selected.symbol+' TSS');caption(Math.min(x,930),51,'TSS range',{fill:'#915703'});
    }
    const colors={atac:'#39846f',chip:'#93649f',wgbs:'#327cba',depth:'#6899bf'};
    $('reading').textContent='Select a measurement or use ← and → to inspect adjacent values. Home and End jump to the first and last. Drag to pan or double-click to zoom.';
    [...enabled].forEach((k,i)=>{
      const data=rows[k], y=64+i*87;
      caption(6,y+28,trackNames[k]);
      svg(plot,'line',{x1:left,x2:left+width,y1:y+70,y2:y+70,stroke:'#adbfce'});
      if(!data?.length){caption(left+12,y+34,data?'No records in view':'Track unavailable');return;}
      const max=k==='wgbs'?1:data.reduce((m,x)=>Math.max(m,+x[2]||0),1);
      caption(6,y+50,'0 – '+number(max),{fill:'#536a7f'});
      // One tab stop per series, including dense CpG tracks.
      const points=[];
      let current=0;
      for(const [index,[start,end,value,label]] of data.entries()) {
        const x=map(start),h=value==null?0:Math.max(0,60*value/max);
        const n=k==='wgbs'?svg(plot,'circle',{cx:x,cy:y+70-h,r:3,fill:colors[k]}):
          svg(plot,'rect',{x,y:y+70-Math.max(2,h),width:Math.max(1.8,map(end)-x),height:Math.max(2,h),fill:!h?'#bac6ce':colors[k]});
        const details=k==='chip'?[label,'Signal '+(value??'—'),'Caller score '+(peaks[index].caller_score??'—'),
          'Summit (0-based) '+(peaks[index].summit0??'—')]:[number(value),label];
        const desc=[trackNames[k],rangeText({chrom:r.chrom,start,end}),...details].join(' · ');
        points.push(n);
        const inspect=()=>{
          points[current].setAttribute('tabindex','-1');
          current=index;n.setAttribute('tabindex','0');
          $('reading').textContent=desc+' · '+number(index+1)+' of '+number(data.length);
        };
        pick(n,desc,inspect);
        if(index)n.setAttribute('tabindex','-1');
        n.onfocus=inspect;
        n.addEventListener('keydown',e=>{
          const target={ArrowLeft:index-1,ArrowRight:index+1,Home:0,End:data.length-1};
          if(e.altKey||e.ctrlKey||e.metaKey||!Object.hasOwn(target,e.key))return;
          e.preventDefault();
          points[target[e.key]]?.focus();
        });
      }
    });
    let startX;
    plot.onpointerdown=e=>{startX=e.clientX;};
    plot.onpointerup=e=>{if(startX!=null&&Math.abs(e.clientX-startX)>10)move(1,(startX-e.clientX)*1080/(width*plot.getBoundingClientRect().width));startX=null;};
    plot.ondblclick=e=>move(.5,0,Math.min(1,Math.max(0,((e.clientX-plot.getBoundingClientRect().left)*1080/plot.getBoundingClientRect().width-left)/width)));
  }

  // Interactions come from one explicit human study contrast and direction.
  let contrasts, allContrasts, loaded, activeNetwork, page=0, selectedTargets=new Set();
  const pageSize=12;
  const reporter='experimental_reporter',prediction='computational_prediction';
  const family=r=>r.evidence===reporter?'Reporter assay':'miRDB prediction';
  const papers=r=>[...new Set(String(r.pmids||'').split(/[,;|\s]+/).filter(s=>/^\d+$/.test(s)))];
  const geneName=r=>r.target_symbol||r.target_entrez;
  const priority=()=>view()==='priority';
  function invalidate() {
    activeNetwork?.abort();loaded=null;selectedTargets.clear();
    if(!$('regulation').hidden)$('copy').disabled=true;
    $('network-work').hidden=true;$('save').disabled=true;
    $('model').replaceChildren();$('feedback').textContent='Choose Load evidence to apply your selection.';
    $('cut-label').hidden=get('kind')==='reporter';
    $('cut').disabled=$('cut-label').hidden;
  }
  for(const k of ['study','direction','kind','cut'])$(k).oninput=invalidate;
  function listStudies(species,requested) {
    contrasts=allContrasts.filter(c=>c.species===species);
    $('study').replaceChildren(...contrasts.map(c=>new Option(c.study+' · '+c.case.replaceAll('_',' ')+' vs '+c.reference.replaceAll('_',' ')+' · '+c.level,c.version)));
    $('species').value=species;
    if(requested&&!contrasts.some(c=>c.version===requested)){
      $('study').add(new Option('Choose a comparison',''),0);
      $('study').value='';return;
    }
    const hit=contrasts.find(c=>c.version===requested)||contrasts.find(c=>c.version===(species==='human'?'GSE129373_lesional_vs_healthy':'GSE121996_24hr_vs_unwounded'));
    $('study').value=hit?.version||contrasts[0]?.version||'';
  }
  $('species').onchange=()=>{
    firstNetwork=false;
    invalidate();
    if(allContrasts) listStudies(get('species'));
  };
  function presentStudy(c) {
    const text=[c.species==='human'?'Human':'Mouse', c.study, c.case.replaceAll('_',' ')+' vs '+c.reference.replaceAll('_',' '), 'n = '+c.n_case+' vs '+c.n_ref, c.level].join(' · ');
    const study=node('p',text+' · '+number(c.BH05)+' of '+number(c.tested)+' miRNAs at the archived BH 0.05 threshold. '+(c.note||''));
    const query={tab:'differential',study:c.study,contrast:c.version};
    study.append(' ',link('Study results ↗','/assays/mirna/',query));
    $('model').replaceChildren(study);
  }
  async function loadNetwork(e) {
    e?.preventDefault();invalidate();
    const ctrl=activeNetwork=new AbortController(), signal=ctrl.signal;
    const done=window.MultiSAIDLoading?.start('Loading regulatory evidence…',{signal});
    $('feedback').textContent='Loading archived target evidence…';
    $('cut-label').hidden=get('kind')==='reporter';
    try {
      if(!allContrasts) {
        $('species').disabled=true;
        const d=await mr({view:'catalog'},signal);
        if(signal.aborted)return;
        allContrasts=d.contrasts.filter(c=>['human','mouse'].includes(c.species));
        const requested=initial.get('contrast');
        const matching=allContrasts.find(c=>c.version===requested);
        const species=initial.get('species')||matching?.species||'human';
        listStudies(species==='mouse'?'mouse':'human',requested);
        $('species').disabled=false;
        if(!['human','mouse'].includes(species)) {
          $('feedback').textContent='Unsupported species. Choose human or mouse and load evidence.';return;
        }
      }
      const comparison=contrasts.find(c=>c.version===get('study'));
      if(!comparison){
        $('feedback').textContent='This comparison is not indexed for the selected species. Choose another comparison.';return;
      }
      presentStudy(comparison);
      const kind=get('kind'), direction=get('direction'),contrast=comparison.version;
      const query={view:'network',contrast,direction,export:'all'};
      const cutoff=get('cut')||'0';
      const all=await Promise.all([
        mr({view:'differential',contrast},signal),
        kind==='prediction'?null:mr({...query,evidence:reporter},signal),
        kind==='reporter'?null:mr({...query,evidence:prediction,score:cutoff},signal)
      ]);
      if(signal.aborted)return;
      const [de,...nets]=all;
      const effects=new Map();
      const taxid=comparison.species==='human'?'9606':'10090';
      if(+comparison.tested!==de.rows.length)throw Error('Incomplete comparison.');
      for(const r of de.rows){
        for(const id of new Set(String(r.accession||'').split(/[;,|\s]+/).filter(Boolean))){
          if(effects.has(id))effects.set(id,null);else effects.set(id,r);
        }
      }
      const rows=nets.filter(Boolean).flatMap(n=>n.rows);
      for(const r of rows)if(effects.get(r.MIMAT)?.cluster!==r.cluster_id)effects.set(r.MIMAT,null);
      if(nets.some((n,i)=>n&&(n.total!==n.rows.length||n.rows.some(r=>String(r.taxid)!==taxid||r.direction!==direction||
          r.evidence!==(i===0?reporter:prediction)||!r.MIMAT||(i===1&&(!Number.isFinite(+r.score)||+r.score<+cutoff))))))throw Error('Incomplete target archive.');
      loaded={rows,effects,kind,direction,contrast,comparison,score:cutoff,credits:nets.find(Boolean)?.credits?.targets||''};
      const names=new Map(rows.map(r=>[r.MIMAT,r.mature_name]));
      for(const opt of $('sort').options)opt.disabled=(kind==='prediction'&&['reporter','pubs'].includes(opt.value))||(kind==='reporter'&&opt.value==='score');
      if($('sort').selectedOptions[0].disabled)$('sort').value=kind==='prediction'?'score':'reporter';
      $('mature').replaceChildren(new Option('All mature miRNAs',''),...[...names].sort((a,b)=>a[1].localeCompare(b[1])).map(([v,name])=>new Option(name+' · '+v,v)));
      $('target').value=firstNetwork?(initial.get('target')||'').slice(0,80):'';
      if(firstNetwork&&initial.get('mature')) {
        const selected=initial.get('mature');
        if(!names.has(selected)){
          const ids=selected.split(',');
          const multi=ids.length>1&&ids.length<=6&&ids.every(k=>/^MIMAT[0-9]+$/.test(k));
          const label=multi?'Selected IDs · '+ids.join(', '):selected.slice(0,32)+' · no edges';
          $('mature').add(new Option(label,selected),1);
        }
        $('mature').value=selected;
      }
      if(firstNetwork&&[...$('sort').options].some(o=>!o.disabled&&o.value===initial.get('sort'))) $('sort').value=initial.get('sort');
      $('min').value=firstNetwork&&/^([1-9]\d{0,2}|1000)$/.test(initial.get('min'))?initial.get('min'):'1';
      page=firstNetwork&&/^\d{1,5}$/.test(initial.get('page'))?Math.max(0,+initial.get('page')-1):0;
      if(firstNetwork&&comparison.species==='human'&&initial.get('picked')){
        const valid=new Set(rows.map(r=>r.target_symbol).filter(Boolean));
        selectedTargets=new Set(initial.get('picked').split(',').filter(x=>valid.has(x)).slice(0,12));
      }
      firstNetwork=false;
      $('send').hidden=comparison.species!=='human';
      $('network-work').hidden=!rows.length;$('credit').textContent=loaded.credits+' The prediction archive contains miRDB scores above 80. A lower cutoff cannot recover discarded predictions. The direction applies to the microRNA in the study. Database interactions do not establish repression of a target in that tissue.';
      paintNetwork();
    } catch(err) {
      if(signal.aborted)return;
      $('species').disabled=false;
      $('feedback').textContent='Could not verify the selected archive. Use Load evidence to retry.';
    } finally {
      done?.();
      if(ctrl===activeNetwork) {
        activeNetwork=null;
        $('species').disabled=false;
      }
    }
  }
  function detail(r) {
    const box=$('detail'),dl=node('dl'),d=loaded.effects.get(r.MIMAT),pubs=papers(r);
    box.replaceChildren(node('h3',r.mature_name+' → '+geneName(r)),dl);
    const info=[['Mature ID',r.MIMAT],['Study cluster',r.cluster_id],['Target Entrez',r.target_entrez],['Source',r.source],['Support',family(r)],
      ['miRNA effect',number(d?.effect)],['BH-adjusted P',d?.q===0?'0 (reported)':number(d?.q)],['Prediction score',number(r.score)]];
    for(const [title,value] of info)dl.append(node('dt',title),node('dd',value));
    if(!d)box.append(node('p','No unique mature-ID coefficient is available.'));
    else box.append(node('p','Effect unit · '+loaded.comparison.effect_unit.replaceAll('_',' ')));
    if(pubs.length){
      const p=node('p','PMID ');
      pubs.forEach(id=>{const a=node('a',id);a.href='https://pubmed.ncbi.nlm.nih.gov/'+id+'/';p.append(a,' ');});
      box.append(p);
    }
    box.append(link('Inspect study targets ↗','/assays/mirna/',{tab:'targets',study:loaded.comparison.study,contrast:loaded.contrast,direction:loaded.direction,evidence:r.evidence,mirnas:r.MIMAT,gene:geneName(r),...(r.evidence===prediction?{score:loaded.score}:{})}));
    if(r.target_symbol&&loaded.comparison.species==='human')box.append(node('p'),button('Inspect '+r.target_symbol+' across assays',()=>send([r.target_symbol])));
  }
  const pairKey = r=>r.MIMAT+'|'+(r.target_entrez||geneName(r));
  function graph(rows){
    $('network').replaceChildren();$('detail').replaceChildren();
    const m=[...new Set(rows.map(r=>r.MIMAT))],g=[...new Set(rows.map(geneName))];
    $('network-count').textContent=rows.length?'Current page · '+m.length+(m.length===1?' miRNA':' miRNAs')+' · '+g.length+(g.length===1?' target':' targets')+'. Blue shows reporter support. Dashed orange shows predictions.':'No interactions on this page.';
    if(!rows.length)return;
    const h=Math.max(260,Math.max(m.length,g.length)*33+16);
    const compact=matchMedia('(max-width:680px)').matches;
    const width=compact?384:630,start=compact?152:188,end=compact?234:435;
    const s=svg($('network'),'svg',{viewBox:'0 0 '+width+' '+h,'aria-label':'Mature miRNAs and their target genes',role:'group'});
    const y=(keys,id)=>10+(keys.indexOf(id)+.5)*(h-20)/keys.length;
    const edges=[];
    const paired=new Set(rows.filter(r=>r.evidence===reporter).map(pairKey));
    const dual=new Set(rows.filter(r=>r.evidence===prediction&&paired.has(pairKey(r))).map(pairKey));
    function select(r){
      for(const [edge,item] of edges) {
        edge.setAttribute('stroke-width',item===r?3.5:1.6);
        edge.setAttribute('opacity',item===r?1:.55);
      }
      detail(r);
    }
    for(const r of rows) {
      const a=y(m,r.MIMAT),b=y(g,geneName(r));
      const bend=dual.has(pairKey(r))?(r.evidence===reporter?-10:10):0;
      const edge=svg(s,'path',{d:'M'+start+' '+a+' C'+(start+end)/2+' '+(a+bend)+' '+(start+end)/2+' '+(b+bend)+' '+end+' '+b,fill:'none',stroke:r.evidence===reporter?'#2675ab':'#bc641f','stroke-dasharray':r.evidence===reporter?'none':'6 4'});
      edges.push([edge,r]);
      pick(edge,r.mature_name+' to '+geneName(r)+' · '+family(r),()=>select(r));
    }
    for(const [keys,x,match] of [[m,start,r=>r.MIMAT],[g,end,geneName]])for(const k of keys){
      const r=rows.find(v=>match(v)===k),left=x===start,name=left?r.mature_name:geneName(r);
      const group=svg(s,'g',{}),cy=y(keys,k);
      svg(group,'circle',{cx:x,cy,r:6,fill:left?'#246ba2':'#258474'});
      svg(group,'text',{x:x+(left?-11:11),y:cy+4,'text-anchor':left?'end':'start'},name);
      pick(group,'Filter '+name,()=>{if(left)$('mature').value=k;else $('target').value=name;filter();});
    }
    select(rows[0]);
  }
  let transferred=false;
  function send(names) {
    if(!names.length||loaded?.comparison.species!=='human')return;
    $('genes').value=names.join(', ');
    transferred=true;matrix=[];go('integration',{genes:names.join(','),gene:null,focus:null,chrom:null,start:null,end:null});
    window.scrollTo({top:0,behavior:'instant'});
  }
  function groupTargets(rows) {
    const groups=new Map();
    for(const r of rows) {
      const id=r.target_entrez||geneName(r);
      if(!groups.has(id))groups.set(id,{id,name:geneName(r),reporter:new Set(),prediction:new Set(),all:new Set(),pubs:new Set(),score:null});
      const t=groups.get(id);
      t.all.add(r.MIMAT);
      if(r.evidence===reporter){t.reporter.add(r.MIMAT);for(const p of papers(r))t.pubs.add(p);}
      else {t.prediction.add(r.MIMAT);if(r.score!==''&&Number.isFinite(+r.score))t.score=Math.max(t.score||0,+r.score);}
    }
    const sorted=[...groups.values()].filter(t=>t.all.size>=Math.max(1,+get('min')||1));
    sorted.sort((a,b)=>{
      const name=a.name.localeCompare(b.name)||String(a.id).localeCompare(String(b.id));
      const first=get('sort')==='score'?(b.score||0)-(a.score||0):get('sort')==='pubs'?b.pubs.size-a.pubs.size:get('sort')==='name'?name:0;
      return first||b.reporter.size-a.reporter.size||b.prediction.size-a.prediction.size||(b.score||0)-(a.score||0)||name;
    });
    return sorted;
  }
  function saveNetworkState() {
    if(!loaded||$('regulation').hidden)return;
    $('copy').disabled=false;
    putQuery({contrast:loaded.contrast,species:loaded.comparison.species,direction:loaded.direction,kind:loaded.kind,
      cut:loaded.kind==='reporter'?null:loaded.score,mature:get('mature'),target:get('target').trim(),sort:get('sort'),
      min:get('min'),page:page+1,picked:[...selectedTargets].join(',')});
  }
  function updateSelection(){
    saveNetworkState();
    $('send').disabled=!selectedTargets.size;
    $('send').textContent='Compare selected genes ('+selectedTargets.size+'/12)';
  }
  function paintNetwork(){
    const rank=priority();
    $('title').textContent=rank?'Target Prioritization':'Regulatory Explorer';

    $('edges').hidden=rank;$('rules').hidden=!rank;
    $('list-title').textContent=rank?'Candidate targets':'Regulatory interactions';
    if(!loaded)return;
    if(rank&&!$('min').checkValidity()){
      $('feedback').textContent='Enter an integer between 1 and 1,000 for minimum distinct miRNAs.';
      $('table').replaceChildren();$('pages').replaceChildren();$('save').disabled=true;
      $('send').disabled=true;
      if(!$('regulation').hidden)$('copy').disabled=true;
      return;
    }
    const q=get('target').trim().toUpperCase(),m=get('mature');
    const human=loaded.comparison.species==='human';
    const c=loaded.comparison;
    const ids=m&&/^MIMAT[0-9]+(?:,MIMAT[0-9]+){0,5}$/.test(m)?new Set(m.split(',')):new Set();
    const exact=q&&loaded.rows.some(r=>geneName(r).toUpperCase()===q||r.target_entrez===q);
    const rows=loaded.rows.filter(r=>(!m||ids.has(r.MIMAT))&&(!q||r.target_entrez===q||
      (exact?geneName(r).toUpperCase()===q:geneName(r).toUpperCase().includes(q))));
    const data=rank?groupTargets(rows):rows;
    if(selectedTargets.size){
      const visible=new Set(data.map(r=>rank?r.name:geneName(r)));
      for(const target of selectedTargets)if(!visible.has(target))selectedTargets.delete(target);
    }
    page=Math.max(0,Math.min(page,Math.ceil(data.length/pageSize)-1));
    const lo=page*pageSize, batch=data.slice(lo,lo+pageSize);
    const pairCount=new Set(rows.map(pairKey)).size;
    const targets=new Set(rows.map(r=>r.target_entrez||geneName(r))).size;
    const info=number(pairCount)+(pairCount===1?' interaction':' interactions')+' · '+
      number(rows.length)+(rows.length===1?' evidence record':' evidence records')+' · '+
      number(targets)+(targets===1?' target gene':' target genes');
    $('feedback').textContent=!loaded.rows.length?'No released edges meet this comparison, direction and evidence selection.':!data.length?'No matches for the current filters.':info+(rank?' · '+number(data.length)+' ranked candidates.':'. Select an edge to inspect its source or a node to filter.');
    if(!loaded.rows.length) {
      if(!+c.BH05) $('feedback').textContent='This comparison was tested. No miRNAs reached the archived BH threshold.';
      else if(!+c[loaded.direction]) $('feedback').textContent='No significant miRNAs in this direction. Check the other direction.';
      else if(loaded.kind!=='reporter') $('feedback').textContent='No released interactions pass the current evidence and score filters.';
    }
    if(!human)$('feedback').append(' Mouse targets are kept separate from the human GRCh38 matrix.');
    if(rank) {
      $('rules').firstElementChild.textContent = ({
        reporter:'Order by distinct reporter-supported mature IDs, then predicted IDs and maximum prediction score when available.',
        pubs:'Order by distinct linked publications, then reporter-supported mature IDs.',
        score:'Order by maximum miRDB score, then reporter-supported mature IDs.',
        name:'Order by target symbol.'
      })[get('sort')]+' A dash indicates an unqueried source or absent score. Counts describe reference support, not therapeutic efficacy.';
    }
    if(!rank&&batch.length)graph(batch);
    function checkbox(name){
      const box=node('input');box.type='checkbox';box.setAttribute('aria-label','Compare '+name);box.checked=selectedTargets.has(name);
      box.onchange=()=>{
        if(box.checked&&selectedTargets.size>=12){box.checked=false;$('feedback').textContent='Compare up to 12 genes at a time.';return;}
        if(box.checked)selectedTargets.add(name);else selectedTargets.delete(name);
        for(const other of $('table').querySelectorAll('input'))if(other.getAttribute('aria-label')===box.getAttribute('aria-label'))other.checked=box.checked;
        updateSelection();
      };
      return box;
    }
    const columns=rank?['Rank','Target','Entrez ID','Reporter IDs','Predicted IDs','PMIDs','Max score','Distinct miRNAs']:['Mature miRNA','Accession','Target','Support','Score','miRNA effect','BH-adjusted P'];
    const values=r=>rank?[r.name,r.id,loaded.kind==='prediction'?null:r.reporter.size,loaded.kind==='reporter'?null:r.prediction.size,loaded.kind==='prediction'?null:r.pubs.size,r.score,r.all.size]:
      [r.mature_name,r.MIMAT,geneName(r),family(r),r.score,loaded.effects.get(r.MIMAT)?.effect,loaded.effects.get(r.MIMAT)?.q];
    const maxSupport=rank?data.reduce((max,r)=>Math.max(max,r.all.size),1):1;
    table('table',human?['Select',...columns]:columns,batch.map((r,i)=>{
      const name=rank?r.name:geneName(r), fields=values(r).map(x=>x==null||x===''?'—':typeof x==='number'?number(x):x);
      if(rank) {
        fields[0]=button(name,()=>{selectedTargets.clear();$('target').value=name;go('regulatory',{target:name,page:1,picked:null});},true);
        const bar=node('span',number(r.all.size));
        bar.className='co-support';
        bar.style.setProperty('--share',100*r.all.size/maxSupport+'%');
        bar.title='Distinct mature miRNAs relative to the highest count in the filtered set';
        fields[fields.length-1]=bar;
        fields.unshift(lo+i+1);
      } else {
        fields[0]=button(r.mature_name,()=>{detail(r);$('detail').scrollIntoView({block:'center'});},true);
        if (loaded.effects.get(r.MIMAT)?.q===0) fields[6]='0 (reported)';
        if(human&&r.target_symbol)fields[2]=link(name,'/cross-omics/',{gene:name});
      }
      return human?[rank||r.target_symbol?checkbox(name):'—',...fields]:fields;
    }));
    $('pages').hidden=data.length<=pageSize;
    $('table').hidden=!batch.length;
    $('edges').hidden=rank||!batch.length;
    const pager=$('pages'),prev=button('Previous',()=>{page--;paintNetwork();}),next=button('Next',()=>{page++;paintNetwork();});
    prev.disabled=page===0;next.disabled=lo+pageSize>=data.length;
    pager.replaceChildren(prev,node('span',data.length?(lo+1)+'–'+(lo+batch.length)+' of '+number(data.length):'0 results'),next);
    const jump=node('input');jump.type='number';jump.min=1;jump.max=Math.max(1,Math.ceil(data.length/pageSize));jump.value=page+1;jump.setAttribute('aria-label','Page number');
    pager.append(jump,button('Go',()=>{if(jump.checkValidity()){page=Math.max(0,Math.floor(+jump.value)-1);paintNetwork();}}));
    $('save').disabled=!data.length;
    $('save').onclick=()=>save(rank?'target-prioritization':'regulatory-evidence',[
      [...columns,...(rank?['reporter_mature_ids','predicted_mature_ids','pmids']:['target_entrez','pmids','source','source_records']),'contrast','miRNA_direction','effect_unit','evidence_filter','prediction_cutoff','credits','species','study','case','reference','n_case','n_ref','evidence_level','design_note','target_filter','mature_filter','min_distinct','order_by','reproduce'],
      ...data.map((r,i)=>[...(rank?[i+1]:[]),...values(r),...(rank?[[...r.reporter].join(','),[...r.prediction].join(','),[...r.pubs].join(',')]:[r.target_entrez,r.pmids,r.source,r.source_records]),loaded.contrast,loaded.direction,loaded.comparison.effect_unit,loaded.kind,loaded.kind==='reporter'?'':loaded.score,loaded.credits,c.species,c.study,c.case,c.reference,c.n_case,c.n_ref,c.level,c.note,get('target'),get('mature'),rank?get('min'):'',rank?get('sort'):'',location.href])
    ]);
    updateSelection();
  }
  function filter(){page=0;selectedTargets.clear();paintNetwork();}
  $('min').required=true;
  $('filter').onsubmit=loadNetwork;
  for(const id of ['target','mature','sort','min'])$(id).oninput=filter;

  $('clear').onclick=()=>{$('mature').value='';$('target').value='';$('min').value=1;filter();};
  $('send').onclick=()=>send([...selectedTargets]);
  $('copy').onclick=async()=>{
    try {
      await navigator.clipboard.writeText(location.href);
      $('copied').textContent='Link copied';
    } catch {
      $('copied').textContent='Copy the address from your browser.';
    }
  };
  let priorGene;
  function route(){
    const tab=panel();
    syncLinks();
    document.title=document.querySelector('.co-tabs [data-tool="'+tab+'"]').textContent+' | MultiSAID';
    for(const a of document.querySelectorAll('[data-tool]')){
      if(a.dataset.tool===tab)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
    }
    $('copied').textContent='';
    $('share').hidden=tab==='evidence';
    $('copy').disabled=true;
    if(tab!=='evidence') {
      const download=tab==='integration'?$('export'):$('save');
      download.before($('share'));
    }
    $('evidence').hidden=tab!=='evidence';
    $('integration').hidden=tab!=='integration';
    $('regulation').hidden=!['priority','regulatory'].includes(tab);
    if(tab!=='integration'&&(activeMatrix||activeTracks)) {
      activeMatrix?.abort();
      activeTracks?.abort();
      matrix=[];
    }
    if($('regulation').hidden&&activeNetwork){
      invalidate();
      activeNetwork=null;
      $('species').disabled=false;
      allContrasts=null;
    }
    if(tab==='integration') {
      const q=new URLSearchParams(location.search).get('gene');
      if(firstMatrix&&!transferred&&initial.get('genes')) $('genes').value=initial.get('genes');
      if(firstMatrix&&[...$('flank').options].some(o=>o.value===initial.get('flank'))) $('flank').value=initial.get('flank');
      if(q&&q!==priorGene&&!transferred&&!(firstMatrix&&initial.get('genes'))&&
         !matrix.some(row=>row.id===q||row.symbol.toUpperCase()===q.toUpperCase())){
        const genes=get('genes').split(/[\s,;]+/).filter(Boolean);
        if(!genes.some(g=>g.toUpperCase()===q.toUpperCase())) {
          $('genes').value=[q,...genes].slice(0,12).join(', ');
          matrix=[];
        }
      }
      priorGene=q;
      if(!matrix.length)loadMatrix(null,transferred);
      else remember();
      transferred=false;
    }
    if(!$('regulation').hidden) {
      const savedPage=new URLSearchParams(location.search).get('page');
      page=loaded&&/^\d{1,5}$/.test(savedPage)?Math.max(0,+savedPage-1):0;
      paintNetwork();
      if(!loaded&&!activeNetwork&&!allContrasts)loadNetwork();
    }
  }
  // Restoring a history entry can change both the query and the active panel.
  // Browser Back after a reload may emit only popstate.
  function navigate() {
    if(location.href===renderedURL)return;
    const restore=new URL(renderedURL).search!==location.search;
    renderedURL=location.href;
    if(restore&&['integration','regulatory','priority'].includes(view())){
      initial=new URLSearchParams(location.search);
      if(view()==='integration'&&!transferred){
        activeMatrix?.abort();activeTracks?.abort();
        matrix=[];matrixConfig=null;firstMatrix=true;sourceReady=null;
        const tracks=initial.get('tracks')?.split(',') || ['atac','wgbs','chip'];
        if(!initial.has('genes'))$('genes').value=$('genes').defaultValue;
        if(!initial.has('flank'))$('flank').value='2000';
        if(tracks.every(k=>k==='none'||Object.hasOwn(trackNames,k))){
          enabled.clear();
          Object.keys(trackNames).forEach((key,i)=>{
            if(tracks.includes(key))enabled.add(key);
            $('track-tools').querySelectorAll('input')[i].checked=enabled.has(key);
          });
        }
      } else if(view()!=='integration'){
        invalidate();activeNetwork=null;allContrasts=null;firstNetwork=true;
        $('species').disabled=false;
        for(const key of ['direction','kind']){
          const select=$(key);
          select.value=[...select.options].some(opt=>opt.value===initial.get(key))?initial.get(key):select.options[0].value;
        }
        $('cut').value=/^(?:[0-9]{1,2}|100)$/.test(initial.get('cut'))?initial.get('cut'):'90';
      }
    }
    route();
  }
  window.addEventListener('popstate',navigate);
  window.addEventListener('hashchange',navigate);
  route();
})();
