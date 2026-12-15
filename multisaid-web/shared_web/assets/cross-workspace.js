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
  const initial = new URLSearchParams(location.search);
  for (const key of ['direction','kind']) {
    if ([...$(key).options].some(o=>o.value===initial.get(key))) $(key).value=initial.get(key);
  }
  if (/^(?:[0-9]{1,2}|100)$/.test(initial.get('cut'))) $('cut').value=initial.get('cut');
  let firstNetwork=true;
  const assay = () => ({library:get('atac'),dataset:get('wgbs'),experiment:get('chip')});
  let matrix = [], selected, region, activeMatrix, activeTracks, latestTracks, sourceReady;
  const trackNames = {atac:'ATAC insertions',wgbs:'CpG methylation β',depth:'CpG depth',chip:'Histone peaks'};
  const shortLabel = id => $(id).selectedOptions[0]?.textContent;
  async function fetchSources() {
    const [a,w,c] = await Promise.all([api(path+'atac/catalog'),api('/api/inventory/wgbs/datasets'),api(path+'chromatin/catalog')]);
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
      else if (list.some(([v])=>v===def)) $(id).value=def;
      $(id).onchange=loadMatrix;
    }
  }
  async function intervals(kind,r,choice,signal,sites=false) {
    let url, params;
    if (kind==='wgbs') {
      url=sites ? path+'wgbs/analysis':'/api/inventory/wgbs/query';
      params=sites ? {view:'sites',sample:choice.dataset,assembly:'hg38',locus:rangeText(r),depth:5} : {...r,dataset:choice.dataset,tool:'cpg_methylation'};
    } else {
      url=path+(kind==='chip'?'chromatin':'atac')+'/interval';
      params=kind==='chip'?{...r,experiment:choice.experiment,peak_set:'archive'}:{...r,library:choice.library};
    }
    const rows=[];
    let offset=0;
    for (let i=0;i<12;i++) {
      const part=await api(url,{...params,offset},signal);
      if ((part.assembly && part.assembly!=='GRCh38') || !Array.isArray(part.rows)) throw Error('Incompatible assay record.');
      rows.push(...part.rows);
      const next=sites ? (rows.length<part.total?rows.length:null) : part.next_offset;
      if (next==null) return {rows};
      if (next<=offset) throw Error('Incomplete interval.');
      offset=next;
    }
    return {rows,partial:true};
  }
  const settle = promise=>promise.catch(e=>{if(e.name==='AbortError')throw e;return null;});
  const countAtac = d=>d&&!d.partial ? d.rows.filter(x=>x.insertions[0]>0).length:null;
  const countChip = d=>d&&!d.partial ? d.rows.length:null;
  const keys = ['Gene','RNA · nuclei %','ST · spots %','ATAC · active cCREs','WGBS · bin %','Histone · peaks'];
  const values = row => [row.symbol,...(row.v||[null,null,null,null,null])];
  function paintMatrix() {
    const body=table('matrix',keys,matrix.map(row=>row.v ? [button(row.symbol,()=>openRow(row),true),...row.v.map(number)]:[row.symbol,row.message,'','','','']));
    const scale=[100,100,Math.max(1,...matrix.map(row=>row.v?.[2]||0)),100,Math.max(1,...matrix.map(row=>row.v?.[4]||0))];
    matrix.forEach((r,i)=>{
      const tr=body.rows[i]; tr.classList.toggle('co-active',selected===r);
      r.v?.forEach((v,j)=>{
        if(v==null)return;
        tr.cells[j+1].className='co-cell';
        tr.cells[j+1].style.setProperty('--v',Math.min(100,100*v/scale[j])+'%');
      });
    });
  }
  async function resolveRow(row,choice,signal,flank) {
    const {genes,index}=await source.lookup(row.symbol,signal);
    if (genes.length!==1) {row.message=genes.length?'Use Ensembl ID':'Not indexed';return;}
    const gene=genes[0], locus=source.locusFor(gene.tss);
    if (!locus) {row.message='No compatible TSS';return;}
    const {chrom}=locus.region;
    const r={chrom,start:Math.max(0,locus.left-flank),end:Math.min(size(chrom),locus.right+flank)};
    if(r.end-r.start>500000){row.message='TSS range too wide';return;}
    const [st,a,w,c]=await Promise.all([
      api(path+'spatial/expression',{gene:gene.id,slide:source.slide},signal),
      ...['atac','wgbs','chip'].map(k=>intervals(k,r,choice,signal))
    ].map(settle));
    const bin=w?.rows.find(x=>x[1]<=locus.anchor&&x[2]>locus.anchor);
    Object.assign(row,{symbol:gene.symbol,id:gene.id,r,locus,a,w,c,choice,
      v:[100*gene.detected/index.nuclei,st?.targeted?100*st.detected_spots/st.total_spots:null,countAtac(a),bin?.[6]??null,countChip(c)]});
  }
  function size(chrom) {
    return chrom==='chrX'?156040895:chrom==='chrY'?57227415:source.chromosomes[Number(chrom.slice(3))-1];
  }
  function clearTracks() {
    activeTracks?.abort();latestTracks=null;
    for(const id of ['tracks','summary','links','reading','status'])$(id).replaceChildren();
    $('download').disabled=true;
  }
  function openRow(row) {
    selected=row;paintMatrix();openInterval(row.r);
  }
  async function loadMatrix(event) {
    event?.preventDefault();
    const ids=[...new Set(get('genes').trim().toUpperCase().split(/[\s,;]+/).filter(Boolean))];
    activeMatrix?.abort();const ctrl=activeMatrix=new AbortController(), signal=ctrl.signal;
    selected=null;region=null;matrix=[];clearTracks();$('range').value='';
    $('export').disabled=true;$('matrix').replaceChildren();
    if (!ids.length||ids.length>12||ids.some(x=>!/^[A-Z0-9][A-Z0-9_.-]{0,63}$/.test(x))) {
      $('load').textContent='Enter 1–12 different gene symbols or Ensembl IDs.';return;
    }
    $('load').textContent='Opening the assay indexes…';
    try {
      await (sourceReady ||= fetchSources());
    } catch {
      sourceReady=null;
      $('load').textContent='Assay indexes unavailable. Use Compare genes to retry.';return;
    }
    if(signal.aborted)return;
    const choice=assay(), flank=+get('flank');
    $('design').textContent='GRCh38 · GSE312129 SSc1 RNA and SSC1 Visium from separate biopsies. '+(choice.library===source.library?'ATAC and RNA share the Multiome specimen. ':'ATAC is an independent selection. ')+'WGBS and histone signals are contextual tracks. No donor pairing is assumed.';
    matrix=ids.map(symbol=>({symbol,message:'Loading…'}));paintMatrix();
    let loaded=0;
    for (const row of matrix) {
      if(signal.aborted)return;
      try {await resolveRow(row,choice,signal,flank);} catch {row.message='Read failed';}
      if(signal.aborted)return;
      $('load').textContent=(++loaded)+' of '+ids.length+' loci checked. RNA and ST show detection. WGBS shows the 10 kb bin at the TSS midpoint. Counts use the selected flanks.';
      if(!selected&&row.v)openRow(row);else paintMatrix();
    }
    $('export').disabled=!matrix.some(r=>r.v);
    if(!selected)$('status').textContent='Select a gene with an indexed TSS or enter a GRCh38 interval.';
  }
  $('export').onclick=()=>save('GRCh38-evidence',[[...keys,'Ensembl ID','GRCh38 window','RNA','Visium','ATAC catalog key','WGBS','Histone experiment','Status'],...matrix.map(row=>[...values(row),row.id,row.r&&rangeText(row.r),source.library,source.slide,row.choice?.library,row.choice?.dataset,row.choice?.experiment,row.v?'measured where available':row.message])]);
  $('query').onsubmit=loadMatrix;
  $('flank').onchange=loadMatrix;
  const enabled=new Set(['atac','wgbs','chip']);
  for (const [id,title] of Object.entries(trackNames)) {
    const label=node('label'),check=node('input');check.type='checkbox';check.checked=enabled.has(id);
    check.onchange=()=>{if(check.checked)enabled.add(id);else enabled.delete(id);if(latestTracks)drawTracks();};
    label.append(check,title);$('track-tools').append(label);
  }
  function validate(r) {
    return r&&size(r.chrom)&&r.start>=0&&r.end<=size(r.chrom)&&r.end>r.start&&r.end-r.start<=500000;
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
  async function openInterval(r) {
    if(!validate(r)||!get('atac'))return;
    clearTracks();
    const ctrl=activeTracks=new AbortController(), choice=assay();
    region=r;$('range').value=rangeText(r);$('status').textContent='Reading tracks for '+rangeText(r)+'…';
    const same=r===selected?.r;
    const [a,w,c]=await Promise.all([
      same?selected.a:intervals('atac',r,choice,ctrl.signal),
      intervals('wgbs',r,choice,ctrl.signal,true),
      same?selected.c:intervals('chip',r,choice,ctrl.signal)
    ].map(x=>Promise.resolve(x).catch(()=>null)));
    if(ctrl.signal.aborted)return;
    const rows = {
      atac:a?.rows.map(x=>[x.start0,x.end0,x.insertions[0],x.element+' · '+x.classes]),
      chip:c?.rows.map(x=>[x.start0,x.end0,x.signal_value,x.name]),
      wgbs:w?.rows.map(x=>[x.start0,x.end0,x.beta,'Depth '+x.depth]),
      depth:w?.rows.map(x=>[x.start0,x.end0,x.depth,'CpG β '+number(x.beta)])
    };
    latestTracks={r,rows};
    const inGene=selected&&r.chrom===selected.r.chrom&&selected.locus.left<r.end&&selected.locus.right>r.start;
    const q={assembly:'GRCh38',...r,library:choice.library,methylome:choice.dataset,
      experiment:choice.experiment,slide:source.slide,...(inGene?{gene:selected.symbol}:{})};
    const partial=[a,w,c].some(x=>x?.partial);
    $('status').textContent=rangeText(r)+' · '+(inGene?'TSS range for '+selected.symbol:'Custom interval')+' · '+(partial?'First 12 pages shown. Narrow the interval for full coverage.':'CpGs require ≥5× depth.')+([a,w,c].some(x=>!x)?' Some assays could not be read. Try a shorter interval.':'');
    $('links').replaceChildren(
      link('ATAC reviewer ↗','/review/atac/',{...q,dataset:choice.library}),
      link('WGBS browser ↗','/assays/methylation/',{...q,dataset:choice.dataset,locus:rangeText(r)},'#genome'),
      link('Histone reviewer ↗','/review/chromatin/',{...q,dataset:choice.experiment,peak_set:'archive'}),
      ...(inGene?[link('Reference gene evidence ↗','/cross-omics/',{gene:selected.symbol,assembly:'GRCh38',...r})]:[])
    );
    const summary=(d,label)=>!d?'Unavailable':number(d.rows.length)+(d.partial?' or more':'')+' '+label;
    table('summary',['Assay','Source','Results in view','Measurement'],[
      ['ATAC',shortLabel('atac'),summary(a,'cCREs'),'Fragment endpoints'],
      ['WGBS',shortLabel('wgbs'),summary(w,'CpGs'),'Single-site β and depth'],
      ['Histone',shortLabel('chip'),summary(c,'peaks'),'Native peak signal']
    ]);
    $('download').disabled=!Object.values(rows).some(x=>x?.length);
    $('download').onclick=()=>save('GRCh38-tracks',[['track','source','window','chrom','start0','end0','value','annotation','partial'],...Object.entries(rows).flatMap(([k,v])=>(v||[]).map(x=>[k,choice[{atac:'library',chip:'experiment'}[k]||'dataset'],rangeText(r),r.chrom,...x,partial]))]);
    drawTracks();
  }
  function drawTracks() {
    const {r,rows}=latestTracks, left=165,width=890;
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
    $('reading').textContent='Select a measurement to pin its value. Drag to pan or double-click to zoom.';
    [...enabled].forEach((k,i)=>{
      const data=rows[k], y=64+i*87;
      caption(6,y+28,trackNames[k]);
      svg(plot,'line',{x1:left,x2:left+width,y1:y+70,y2:y+70,stroke:'#adbfce'});
      if(!data?.length){caption(left+12,y+34,data?'No records in view':'Track unavailable');return;}
      const max=k==='wgbs'?1:Math.max(1,...data.map(x=>+x[2]||0));
      caption(6,y+50,'0 – '+number(max),{fill:'#536a7f'});
      for(const [start,end,value,label] of data) {
        const x=map(start),h=value==null?0:Math.max(0,60*value/max);
        const n=k==='wgbs'?svg(plot,'circle',{cx:x,cy:y+70-h,r:3,fill:colors[k]}):
          svg(plot,'rect',{x,y:y+70-Math.max(2,h),width:Math.max(1.8,map(end)-x),height:Math.max(2,h),fill:!h?'#bac6ce':colors[k]});
        const desc=[trackNames[k],rangeText({chrom:r.chrom,start,end}),number(value),label].join(' · ');
        pick(n,desc,()=>{$('reading').textContent=desc;});
      }
    });
    let startX;
    plot.onpointerdown=e=>{startX=e.clientX;};
    plot.onpointerup=e=>{if(startX!=null&&Math.abs(e.clientX-startX)>10)move(1,(startX-e.clientX)*1080/(width*plot.getBoundingClientRect().width));startX=null;};
    plot.ondblclick=e=>move(.5,0,Math.min(1,Math.max(0,((e.clientX-plot.getBoundingClientRect().left)*1080/plot.getBoundingClientRect().width-left)/width)));
  }

  // Interactions come from one explicit human study contrast and direction.
  let contrasts, loaded, activeNetwork, page=0, selectedTargets=new Set();
  const pageSize=12;
  const reporter='experimental_reporter',prediction='computational_prediction';
  const family=r=>r.evidence===reporter?'Reporter assay':'miRDB prediction';
  const papers=r=>String(r.pmids||'').split(/[,;|]/).filter(s=>/^\d+$/.test(s));
  const geneName=r=>r.target_symbol||r.target_entrez;
  const priority=()=>view()==='priority';
  function invalidate() {
    activeNetwork?.abort();loaded=null;selectedTargets.clear();
    $('network-work').hidden=true;$('save').disabled=true;
    $('model').replaceChildren();$('feedback').textContent='Choose Load evidence to apply your selection.';
    $('cut-label').hidden=get('kind')==='reporter';
  }
  for(const k of ['study','direction','kind','cut'])$(k).oninput=invalidate;
  function presentStudy(c) {
    const text=[c.study, c.case.replaceAll('_',' ')+' vs '+c.reference.replaceAll('_',' '), 'n = '+c.n_case+' vs '+c.n_ref, c.level].join(' · ');
    const study=node('p',text+' · '+number(c.BH05)+' miRNAs at BH ≤ 0.05. '+(c.note||''));
    const query={tab:'differential',study:c.study,contrast:c.version};
    study.append(' ',link('Study results ↗','/assays/mirna/',query));
    $('model').replaceChildren(study);
  }
  async function loadNetwork(e) {
    e?.preventDefault();invalidate();
    const ctrl=activeNetwork=new AbortController(), signal=ctrl.signal;
    $('feedback').textContent='Loading archived target evidence…';
    try {
      if(!contrasts) {
        const d=await mr({view:'catalog'},signal);
        if(signal.aborted)return;
        contrasts=d.contrasts.filter(c=>c.species==='human');
        $('study').replaceChildren(...contrasts.map(c=>new Option(c.study+' · '+c.case.replaceAll('_',' ')+' vs '+c.reference.replaceAll('_',' ')+' · '+c.level,c.version)));
        const requested=initial.get('contrast');
        $('study').value=contrasts.find(c=>c.version===requested)?.version||'GSE129373_lesional_vs_healthy';
      }
      const comparison=contrasts.find(c=>c.version===get('study'));
      presentStudy(comparison);
      const kind=get('kind'), direction=get('direction'),contrast=comparison.version;
      const query={view:'network',contrast,direction,export:'all'};
      const all=await Promise.all([
        mr({view:'differential',contrast},signal),
        kind==='prediction'?null:mr({...query,evidence:reporter},signal),
        kind==='reporter'?null:mr({...query,evidence:prediction,score:get('cut')||'0'},signal)
      ]);
      if(signal.aborted)return;
      const [de,...nets]=all;
      const effects=new Map();
      for(const r of de.rows){
        for(const id of String(r.accession||'').split(/[;,|]/).filter(Boolean)){
          if(effects.has(id))effects.set(id,null);else effects.set(id,r);
        }
      }
      const rows=nets.filter(Boolean).flatMap(n=>n.rows);
      if(nets.some(n=>n&&n.total!==n.rows.length))throw Error('Incomplete target archive.');
      loaded={rows,effects,kind,direction,contrast,comparison,score:get('cut')||'0',credits:nets.find(Boolean)?.credits?.targets||''};
      const names=new Map(rows.map(r=>[r.MIMAT,r.mature_name]));
      for(const opt of $('sort').options)opt.disabled=(kind==='prediction'&&['reporter','pubs'].includes(opt.value))||(kind==='reporter'&&opt.value==='score');
      if($('sort').selectedOptions[0].disabled)$('sort').value=kind==='prediction'?'score':'reporter';
      $('mature').replaceChildren(new Option('All mature miRNAs',''),...[...names].sort((a,b)=>a[1].localeCompare(b[1])).map(([v,name])=>new Option(name+' · '+v,v)));
      $('target').value=firstNetwork?(initial.get('target')||'').slice(0,80):'';
      if(firstNetwork&&names.has(initial.get('mature'))) $('mature').value=initial.get('mature');
      firstNetwork=false;
      $('min').value='1';page=0;
      $('network-work').hidden=false;$('credit').textContent=loaded.credits+' Predictions use the released score-filtered reference. The direction applies to the microRNA in the study. Database interactions do not establish repression of a target in that tissue.';
      paintNetwork();
    } catch(err) {
      if(signal.aborted)return;
      $('feedback').textContent='Could not read the selected archive. Use Load evidence to retry.';
    }
  }
  function detail(r) {
    const box=$('detail'),dl=node('dl'),d=loaded.effects.get(r.MIMAT),pubs=papers(r);
    box.replaceChildren(node('h3',r.mature_name+' → '+geneName(r)),dl);
    const info=[['Mature ID',r.MIMAT],['Target Entrez',r.target_entrez],['Source',r.source],['Support',family(r)],
      ['miRNA effect',number(d?.effect)],['BH-adjusted P',d?.q===0?'0 (reported)':number(d?.q)],['Prediction score',number(r.score)]];
    for(const [title,value] of info)dl.append(node('dt',title),node('dd',value));
    if(!d)box.append(node('p','No unique mature-ID coefficient is available.'));
    else box.append(node('p','Effect unit · '+loaded.comparison.effect_unit.replaceAll('_',' ')));
    if(pubs.length){
      const p=node('p','PMID ');
      pubs.forEach(id=>{const a=node('a',id);a.href='https://pubmed.ncbi.nlm.nih.gov/'+id+'/';p.append(a,' ');});
      box.append(p);
    }
    box.append(link('Inspect study targets ↗','/assays/mirna/',{tab:'targets',study:loaded.comparison.study,contrast:loaded.contrast,direction:loaded.direction,evidence:r.evidence,mirnas:r.MIMAT,gene:geneName(r)}));
    if(r.target_symbol)box.append(node('p'),button('Inspect '+r.target_symbol+' across assays',()=>send([r.target_symbol])));
  }
  function graph(rows){
    $('network').replaceChildren();$('detail').replaceChildren();
    const m=[...new Set(rows.map(r=>r.MIMAT))],g=[...new Set(rows.map(geneName))];
    $('network-count').textContent=rows.length?'Current page · '+m.length+' miRNAs · '+g.length+' targets. Blue shows reporter support. Dashed orange shows predictions.':'No interactions on this page.';
    if(!rows.length)return;
    const h=Math.max(260,Math.max(m.length,g.length)*33+16);
    const compact=matchMedia('(max-width:680px)').matches;
    const width=compact?384:630,start=compact?152:188,end=compact?234:435;
    const s=svg($('network'),'svg',{viewBox:'0 0 '+width+' '+h,'aria-label':'Mature miRNAs and their target genes',role:'group'});
    const y=(keys,id)=>10+(keys.indexOf(id)+.5)*(h-20)/keys.length;
    const edges=[];
    function select(r){
      for(const [edge,item] of edges) {
        edge.setAttribute('stroke-width',item===r?3.5:1.6);
        edge.setAttribute('opacity',item===r?1:.55);
      }
      detail(r);
    }
    for(const r of rows) {
      const a=y(m,r.MIMAT),b=y(g,geneName(r));
      const edge=svg(s,'path',{d:'M'+start+' '+a+' C'+(start+end)/2+' '+a+' '+(start+end)/2+' '+b+' '+end+' '+b,fill:'none',stroke:r.evidence===reporter?'#2675ab':'#bc641f','stroke-dasharray':r.evidence===reporter?'none':'6 4'});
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
    if(!names.length)return;
    $('genes').value=names.join(', ');
    transferred=true;matrix=[];location.hash='integration';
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
      const name=a.name.localeCompare(b.name);
      const first=get('sort')==='score'?(b.score||0)-(a.score||0):get('sort')==='pubs'?b.pubs.size-a.pubs.size:get('sort')==='name'?name:0;
      return first||b.reporter.size-a.reporter.size||b.prediction.size-a.prediction.size||(b.score||0)-(a.score||0)||name;
    });
    return sorted;
  }
  function updateSelection(){
    $('send').disabled=!selectedTargets.size;
    $('send').textContent='Compare selected genes ('+selectedTargets.size+'/12)';
  }
  function paintNetwork(){
    const rank=priority();
    $('title').textContent=rank?'Target Prioritization':'Regulatory Explorer';
    $('switch').textContent=rank?'View network':'Prioritize targets';
    $('edges').hidden=rank;$('rules').hidden=!rank;
    $('list-title').textContent=rank?'Candidate targets':'Regulatory interactions';
    if(!loaded)return;
    const q=get('target').trim().toUpperCase(),m=get('mature');
    if (!$('regulation').hidden) {
      const current=new URL(location.href);
      const params={contrast:loaded.contrast,direction:loaded.direction,kind:loaded.kind,
        cut:loaded.kind==='reporter'?'':loaded.score,mature:m,target:q};
      for(const [key,val] of Object.entries(params)) {
        if(val)current.searchParams.set(key,val);else current.searchParams.delete(key);
      }
      history.replaceState(history.state,'',current);
    }
    const exact=q&&loaded.rows.some(r=>geneName(r).toUpperCase()===q||r.target_entrez===q);
    const rows=loaded.rows.filter(r=>(!m||r.MIMAT===m)&&(!q||r.target_entrez===q||
      (exact?geneName(r).toUpperCase()===q:geneName(r).toUpperCase().includes(q))));
    const data=rank?groupTargets(rows):rows;
    page=Math.max(0,Math.min(page,Math.ceil(data.length/pageSize)-1));
    const lo=page*pageSize, batch=data.slice(lo,lo+pageSize);
    const info=number(rows.length)+' interactions · '+number(new Set(rows.map(r=>r.target_entrez)).size)+' target genes';
    $('feedback').textContent=!loaded.rows.length?'No released edges meet this comparison, direction and evidence selection.':!data.length?'No matches for the current filters.':info+(rank?' · '+number(data.length)+' ranked candidates.':'. Select an edge to inspect its source or a node to filter.');
    if(rank) {
      $('rules').firstElementChild.textContent = ({
        reporter:'Order by distinct reporter-supported mature IDs, then predicted IDs and maximum prediction score when available.',
        pubs:'Order by distinct linked publications, then reporter-supported mature IDs.',
        score:'Order by maximum miRDB score, then reporter-supported mature IDs.',
        name:'Order by target symbol.'
      })[get('sort')]+' A dash indicates an unqueried source or absent score. Counts describe reference support, not therapeutic efficacy.';
    }
    if(!rank)graph(batch);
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
    table('table',['Select',...columns],batch.map((r,i)=>{
      const name=rank?r.name:geneName(r), fields=values(r).map(x=>x==null||x===''?'—':typeof x==='number'?number(x):x);
      if(rank) {
        fields[0]=button(name,()=>{$('target').value=name;location.hash='regulatory';},true);
        const bar=node('span',number(r.all.size));
        bar.className='co-support';
        bar.style.setProperty('--share',100*r.all.size/maxSupport+'%');
        bar.title='Distinct mature miRNAs relative to the highest count in the filtered set';
        fields[fields.length-1]=bar;
        fields.unshift(lo+i+1);
      } else {
        fields[0]=button(r.mature_name,()=>{detail(r);$('detail').scrollIntoView({block:'center'});},true);
        if (loaded.effects.get(r.MIMAT)?.q===0) fields[6]='0 (reported)';
        if(r.target_symbol)fields[2]=link(name,'/cross-omics/',{gene:name});
      }
      return [checkbox(name),...fields];
    }));
    const pager=$('pages'),prev=button('Previous',()=>{page--;paintNetwork();}),next=button('Next',()=>{page++;paintNetwork();});
    prev.disabled=page===0;next.disabled=lo+pageSize>=data.length;
    pager.replaceChildren(prev,node('span',data.length?(lo+1)+'–'+(lo+batch.length)+' of '+number(data.length):'0 results'),next);
    const jump=node('input');jump.type='number';jump.min=1;jump.max=Math.max(1,Math.ceil(data.length/pageSize));jump.value=page+1;jump.setAttribute('aria-label','Page number');
    pager.append(jump,button('Go',()=>{if(jump.checkValidity()){page=Math.max(0,Math.floor(+jump.value)-1);paintNetwork();}}));
    $('save').disabled=!data.length;
    $('save').onclick=()=>save(rank?'target-prioritization':'regulatory-evidence',[
      [...columns,...(rank?['reporter_mature_ids','predicted_mature_ids','pmids']:['target_entrez','pmids','source','source_records']),'contrast','miRNA_direction','effect_unit','evidence_filter','prediction_cutoff','credits'],
      ...data.map((r,i)=>[...(rank?[i+1]:[]),...values(r),...(rank?[[...r.reporter].join(','),[...r.prediction].join(','),[...r.pubs].join(',')]:[r.target_entrez,r.pmids,r.source,r.source_records]),loaded.contrast,loaded.direction,loaded.comparison.effect_unit,loaded.kind,loaded.kind==='reporter'?'':loaded.score,loaded.credits])
    ]);
    updateSelection();
  }
  function filter(){page=0;selectedTargets.clear();paintNetwork();}
  $('filter').onsubmit=loadNetwork;
  for(const id of ['target','mature','sort','min'])$(id).oninput=filter;
  $('switch').onclick=()=>{location.hash=priority()?'regulatory':'priority';};
  $('clear').onclick=()=>{$('mature').value='';$('target').value='';$('min').value=1;filter();};
  $('send').onclick=()=>send([...selectedTargets]);
  let priorGene;
  function route(){
    const tab=['integration','regulatory','priority'].includes(view())?view():'evidence';
    for(const a of document.querySelectorAll('[data-tool]')){
      if(a.dataset.tool===tab)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
    }
    $('evidence').hidden=tab!=='evidence';
    $('integration').hidden=tab!=='integration';
    $('regulation').hidden=!['priority','regulatory'].includes(tab);
    if(tab==='integration') {
      const q=new URLSearchParams(location.search).get('gene');
      if(q&&q!==priorGene&&!transferred){
        const genes=get('genes').split(/[\s,;]+/).filter(Boolean);
        if(!genes.some(g=>g.toUpperCase()===q.toUpperCase())) {
          $('genes').value=[q,...genes].slice(0,12).join(', ');
          matrix=[];
        }
      }
      priorGene=q;transferred=false;
      if(!matrix.length)loadMatrix();
    }
    if(!$('regulation').hidden) {
      page=0;paintNetwork();
      if(!loaded&&!activeNetwork)loadNetwork();
    }
  }
  window.addEventListener('hashchange',route);
  route();
})();
