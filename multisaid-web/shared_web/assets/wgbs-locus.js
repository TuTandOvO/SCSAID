// Draw the reference, CpG calls and read counts on one 0-based, half-open scale.
(() => {
  'use strict';
  const ns = 'http://www.w3.org/2000/svg';
  const dims={beta:137,depth:100};
  const fmt = value => value.toLocaleString('en-US');
  const clamp = (x,lo,hi) => Math.max(lo,Math.min(hi,x));
  const el = (tag,cls,label) => {
    const item = document.createElement(tag);
    if (cls) item.className = cls;
    if (label) item.textContent = label;
    return item;
  };
  function action(title, fn) {
    const b = el('button','wl-action',title);
    b.type = 'button';
    b.onclick = fn;
    return b;
  }
  function draw(parent, tag, attrs, label) {
    const item = document.createElementNS(ns,tag);
    for (const [key,val] of Object.entries(attrs)) item.setAttribute(key,val);
    if (label != null) item.textContent = label;
    parent.append(item);
    return item;
  }
  function strand(g) {
    return g.strand === '-' ? 'reverse' : 'forward';
  }
  function nice(n) {
    const base = 10 ** Math.floor(Math.log10(n));
    return [5,2,1].find(k=>base*k<=n)*base;
  }
  function overlaps(a,b,c,d) {
    return a<d && b>c;
  }
  const titleOf = g => g.symbol || g.id;
  const valid = (v,min) => Number.isSafeInteger(v) && v>=min;
  const same = (g,key) => [g.symbol,g.id].some(v=>v && v.toUpperCase()===key);
  const contains = (a,b,x) => a<=x && x<b;
  const geneColor = '#285e94', promoter = '#f2bf67', teal = '#138373', blue = '#427dac';
  function render(options) {
    const {assembly,locus,depth,signal,inspect,onGene,onRegion,fullRows} = options;
    const [chrom,part] = locus.split(':');
    const [a,b] = part.split('-').map(Number);
    const span = b-a;
    const key = (options.gene || '').toUpperCase();
    const hl = options.highlight;
    const region = hl && hl.chrom===chrom && overlaps(+hl.start0,+hl.end0,a,b) && +hl.end0>+hl.start0 ? hl : null;
    const element = el('div','wg-locus');
    const controls = el('div','wg-layers wl-controls');
    const summary = el('div','wl-summary');
    const chart = el('div','wg-site-chart');
    const out = el('div','wg-inline-info wl-readout');
    const notes = el('details','wl-notes');
    const evidence = el('p');
    const hint = el('div','wl-hint');
    const layers = {annotation:true,beta:true,depth:true};
    const total = options.total ?? options.rows.length;
    const offset = options.offset;
    let rows = options.rows;
    let genes = [], refStatus = 'loading', openGenes = false, activeGene = null;
    let loading = false, width = 0, pinned = null, cursor = null;
    let drawCursor = () => {};
    const visible = (start,end) => overlaps(start,end,a,b);
    const intersects = g => visible(g.start0,g.end0);
    const aborted = () => signal?.aborted;
    for (const [k,name,ink] of [
      ['annotation','Gene annotation',geneColor],['beta','CpG methylation (β)',teal],['depth','Read depth',blue],
    ]) {
      const label = el('label');
      label.style.color=ink;
      const input = el('input');
      input.type='checkbox';
      input.checked=true;
      input.onchange = () => {
        layers[k]=input.checked;
        redraw();
      };
      label.append(input,name);
      controls.append(label);
    }
    const api=window.EpiBrowser;
    const tissue=api.eligible(options.sample);
    const contrast=el('select');
    const notice=el('div','epi-dmr-info');
    const results=el('div','epi-dmr-info');
    let calls=[],task;
    const area={chrom,start:a,end:b};
    const tool=el('div','epi-dmr-info');
    if(tissue.length){
      const label=el('label',null,'DMR contrast ');
      for(const item of tissue)contrast.add(new Option(api.labels[item],item));
      contrast.value=api.preferred(options.sample,options.comparison);
      label.append(contrast);
      tool.append(label,el('span','epi-high','Higher'),el('span','epi-low','Lower'));
      contrast.onchange=()=>{options.onContrast?.(contrast.value);loadDMRs();};
      signal?.addEventListener('abort',()=>task?.abort(),{once:true});
    }else notice.textContent='No eligible DMR contrast in this study. Showing measured CpGs.';
    async function loadDMRs(){
      task?.abort();
      const req=task=new AbortController();
      const finish=window.MultiSAIDLoading?.start('Loading differential methylation…',{signal:req.signal});
      const name=contrast.value;
      try{
        calls=[];redraw();results.replaceChildren();notice.textContent='Loading DMRs…';
        calls=await api.dmrs(options.sample,name,area,req.signal).then(rows=>{
          req.signal.throwIfAborted();return rows;
        });
        if (aborted())return;
        const n=calls.filter(x=>x.delta>0).length;
        notice.textContent=api.comparisonNote(name,options.sample)+' · '+(calls.length?
          n+' higher and '+(calls.length-n)+' lower in the first group.':api.emptyContrast(name)+'.');
        if(calls.length){
          const select=el('select');
          select.setAttribute('aria-label','Inspect 1 kb DMR');
          calls.forEach((x,i)=>select.add(new Option(api.describe(x),String(i))));
          results.append(select,action('View selected DMR',()=>{
            const x=calls[+select.value];
            onRegion({chrom,start0:x.start,end0:x.end,label:api.direction(x)+' methylation'});
          }));
        }
        redraw();
      }catch(error){
        if(!req.signal.aborted&&!aborted())notice.replaceChildren('DMR track unavailable. ',action('Retry DMRs',loadDMRs));
      }finally{finish?.();}
    }
    const summaryText = el('span');
    const all = action('Plot full interval',fill);
    summary.append(summaryText,all);
    if (region) summary.append(el('span','wl-region',region.label || 'Selected region'));
    chart.setAttribute('aria-label','Genome browser for '+locus);
    chart.setAttribute('role','group');
    out.setAttribute('role','status');
    notes.append(el('summary',null,'Track definitions and reference'),evidence,
      el('p',null,'Coordinates use a 0-based start and an exclusive end. Each dot is the fraction of methylated reads at a strand-collapsed reference C anchor. The aligned bar shows methylated plus unmethylated reads. A dot at zero is a measured value. Blank positions have no displayed measurement at the chosen minimum depth.'));
    element.append(controls,summary,tool,notice,chart,results,hint,out,notes);
    if(onRegion){
      const pan=el('div','epi-pan','Drag to pan');
      pan.title='Drag left or right to move the displayed interval';
      let first;
      pan.onpointerdown=e=>{
        if(e.button!==0)return;
        first=e.clientX;pan.setPointerCapture(e.pointerId);
      };
      function preview(e){
        const ref=assembly==='mm10'?'GRCm38':'GRCh38';
        return api.shift(area,ref,(first-e.clientX)/Math.max(1,pan.clientWidth),1);
      }
      pan.onpointermove=e=>{
        if(first==null)return;
        const r=preview(e);pan.textContent=chrom+':'+r.start+'–'+r.end;
      };
      pan.onpointerup=e=>{
        if(first==null)return;
        const r=preview(e);first=null;pan.textContent='Drag to pan';
        if(r.start!==a)onRegion({chrom,start0:r.start,end0:r.end});
      };
      pan.onpointercancel=()=>{first=null;pan.textContent='Drag to pan';};
      chart.after(pan);
    }
    function updateSummary(error=false) {
      const complete = rows.length === total;
      const scope = complete ? fmt(total)+' CpG'+(total===1 ? '' : 's') :
        fmt(rows.length)+' of '+fmt(total)+' CpGs plotted · table page only';
      summaryText.textContent = scope+' at ≥'+fmt(depth)+'×'+(error?' · Full query interrupted.':'');
      summary.classList.toggle('wl-partial',!complete);
      all.hidden = loading || complete || !fullRows;
      all.textContent = error ? 'Retry full interval' : 'Plot full interval';
    }
    async function fill() {
      if (!fullRows || loading || aborted()) return;
      loading=true;
      updateSummary();
      const progress=n => {
        if (!aborted()) summaryText.textContent='Loading '+fmt(n)+' of '+fmt(total)+' CpGs · plotting this page until complete';
      };
      progress(0);
      try {
        const data=await fullRows(progress);
        if (aborted()) return;
        if (!Array.isArray(data) || data.length!==total) throw Error('Incomplete query');
        rows=data;
        loading=false;
        updateSummary();
        redraw();
      } catch {
        if (aborted()) return;
        loading=false;
        updateSummary(true);
      }
    }
    function annotateSite(row) {
      const pos = row.start0;
      const info = [];
      for (const g of genes) {
        const promoterHit = contains(g.promoterStart0,g.promoterEnd0,pos);
        const bodyHit = contains(g.start0,g.end0,pos);
        if (!promoterHit && !bodyHit) continue;
        const labels = [];
        if (promoterHit) labels.push('promoter');
        if (bodyHit) labels.push(g.exons?.some(([s,e])=>contains(s,e,pos))?'exon':'gene body');
        info.push(titleOf(g)+' '+labels.join(' / '));
      }
      return info.slice(0,3).join(' · ')+(info.length>3?' +'+(info.length-3)+' more':'');
    }
    function readout(row) {
      if (!row) {
        if (!layers.depth && !layers.beta) {
          out.textContent=layers.annotation?'Enable a signal track to inspect CpGs.':'Select a track to display.';
          return;
        }
        out.textContent = rows.length ? 'Select a '+(layers.beta?'dot':'depth bar')+' to inspect the CpG.' :
          'No CpGs meet this depth threshold. Methylation cannot be estimated here.';
        return;
      }
      const feature = annotateSite(row);
      out.replaceChildren(el('strong',null,row.chrom+':'+fmt(row.start0)),el('span',null,
        'β '+Number(row.beta.toPrecision(4))+' · '+fmt(row.depth)+'× depth · '+fmt(row.m)+' methylated · '+fmt(row.u)+' unmethylated'));
      if (feature) out.append(el('span','wl-hit',feature));
    }
    function focus(row,open=true) {
      if (!row || aborted()) return;
      if (open) pinned = row;
      cursor = row;
      drawCursor(row);
      readout(row);
      if (open) inspect(row);
    }
    async function loadReference() {
      try {
        genes = await window.WgbsReference.query(assembly,chrom,a,b);
        if (aborted()) return;
        if (!Array.isArray(genes)) throw Error('Reference unavailable');
        genes = genes.filter(g=>g.chrom===chrom && valid(g.start0,0) && valid(g.end0,g.start0+1) &&
          ['+','-'].includes(g.strand) && (intersects(g) || visible(g.promoterStart0,g.promoterEnd0)));
        genes.sort((g,h)=>Number(same(h,key))-Number(same(g,key)) || Number(intersects(h))-Number(intersects(g)) || g.start0-h.start0);
        activeGene=genes.find(g=>same(g,key)) || genes.find(g=>contains(g.start0,g.end0,(a+b)/2)) || genes[0];
        refStatus='loaded';
      } catch {
        genes=[];
        refStatus='error';
      }
      if (!aborted()) redraw();
    }
    // Horizontal label extents take part in packing, including clipped genes.
    function lanes(left,right,scale) {
      const used=[],blocks=[];
      for (const g of genes) {
        const body = [scale(g.start0),scale(g.end0)];
        const prom = [scale(g.promoterStart0),scale(g.promoterEnd0)];
        const middle = ((intersects(g)?body:prom).reduce((x,y)=>x+y,0))/2;
        const label = titleOf(g);
        const width = Math.min(right-left,Math.ceil(label.length*8.3+24));
        const cx = clamp(middle,left+width/2,right-width/2);
        const min = Math.min(body[0],prom[0],cx-width/2);
        const max = Math.max(body[1],prom[1],cx+width/2);
        let index=used.findIndex(lane => !lane.some(([s,e])=>overlaps(s,e,min-10,max+10)));
        if (index<0) {
          index=used.length;
          used.push([]);
        }
        used[index].push([min,max]);
        blocks.push({g,index,body,prom,cx,label});
      }
      return {blocks,count:used.length};
    }
    function model(svg,block,y,scale) {
      const {g,body:[start,end],prom:[ps,pe],cx,label}=block;
      const d = g.strand==='-'?-1:1, ink=g===activeGene?geneColor:'#516e8b';
      const title = label+(g.id===label?'':' · '+g.id)+' · '+strand(g)+' strand'+(intersects(g)?'':' · promoter only');
      const group=draw(svg,'g',{class:'wl-gene','data-gene':g.id,'data-strand':g.strand,
        role:onGene?'button':'group','aria-label':title+(onGene?' · View methylation by region':''),tabindex:0});
      draw(group,'title',{},title);
      const symbol=label.length*8+24>width-66 ? label.slice(0,Math.max(4,Math.floor((width-98)/8)))+'…' : label;
      draw(group,'text',{x:cx,y:y-10,'text-anchor':'middle',class:'wl-symbol',fill:ink},
        (d<0?'← ':'')+symbol+(d>0?' →':''));
      if (pe>ps) {
        const box=draw(group,'rect',{class:'wl-promoter',x:ps,y:y-7,width:pe-ps,height:14,fill:promoter});
        draw(box,'title',{},label+' promoter');
      }
      if (end>start) {
        draw(group,'line',{x1:start,x2:end,y1:y,y2:y,stroke:ink,'stroke-width':1.6});
        for (let x=start+10;x<end-5;x+=27) {
          draw(group,'path',{d:'M'+(x-3*d)+' '+(y-3)+'l'+(4*d)+' 3 '+(-4*d)+' 3',
            fill:'none',stroke:ink,'stroke-width':1.4,'stroke-linejoin':'round'});
        }
      }
      if (contains(a,b,g.tss0)) {
        const x=scale(g.tss0);
        draw(group,'path',{d:'M'+x+' '+(y-8)+'v16',stroke:'#a26103','stroke-width':1.7});
      }
      for (const [s,e] of g.exons || []) {
        if (!visible(s,e)) continue;
        const x=scale(s);
        const rect=draw(group,'rect',{class:'wl-exon',x,y:y-5,width:Math.max(.75,scale(e)-x),height:10,fill:ink});
        draw(rect,'title',{},label+' · exon union · '+chrom+':'+fmt(s)+'–'+fmt(e));
      }
      const info=()=>{out.textContent=title+(g.exons?' · '+g.exons.length+' exon block'+(g.exons.length===1?'':'s')+' across transcripts':' · Exon annotation unavailable');};
      group.onpointerenter=group.onfocus=info;
      group.onpointerleave=group.onblur=()=>readout(pinned);
      if (onGene) {
        group.onclick=()=>onGene(g);
        group.onkeydown=e=>{
          if (e.key==='Enter' || e.key===' ') {e.preventDefault(); onGene(g);}
        };
      }
    }
    // One pointer target avoids thousands of tab stops. Arrow keys step through
    // actual measured anchors, including sites separated by less than one pixel.
    function interactive(svg,box) {
      const {left,right,top,bottom,scale,betaY,maxDepth}=box;
      const line=draw(svg,'line',{class:'wl-guide',y1:33,y2:bottom,stroke:'#284963','stroke-dasharray':'4 2'});
      const ring=layers.beta && draw(svg,'circle',{r:5,fill:'none',stroke:'#18494a','stroke-width':1.7});
      const drag=draw(svg,'rect',{y:top,height:bottom-top,fill:'#1e679e',opacity:.18,width:0});
      const hit=draw(svg,'rect',{class:'wl-overlay',x:left,y:top,width:right-left,height:bottom-top,
        fill:'transparent',role:'slider',tabindex:0,'aria-label':'CpG site. Arrow keys move between sites. Enter opens the record.',
        'aria-valuemin':1,'aria-valuemax':rows.length});
      let selected=0, start=null;
      const value=i=>{
        hit.setAttribute('aria-valuenow',i+1);
        hit.setAttribute('aria-valuetext',chrom+':'+rows[i].start0+' · beta '+Number(rows[i].beta.toPrecision(4))+' · depth '+rows[i].depth);
      };
      value(0);
      drawCursor=row=>{
        line.setAttribute('visibility',row?'visible':'hidden');
        if (ring) ring.setAttribute('visibility',row?'visible':'hidden');
        if (!row) return;
        const px=scale(row.start0);
        line.setAttribute('x1',px);
        line.setAttribute('x2',px);
        if (ring) {
          ring.setAttribute('cx',px);
          ring.setAttribute('cy',betaY(row));
        }
        const i=rows.findIndex(r=>r.start0===row.start0);
        if (i>=0) {selected=i; value(i);}
      };
      drawCursor(cursor);
      const at=e=>{
        const rect=svg.getBoundingClientRect();
        return clamp((e.clientX-rect.left)*width/rect.width,left,right);
      };
      const reset=()=>{
        cursor=pinned;
        drawCursor(pinned);
        readout(pinned);
      };
      const point=e=>{
        const x=at(e), y=e.clientY-svg.getBoundingClientRect().top;
        const beta=layers.beta && y<top+dims.beta;
        let best=null,score=Infinity;
        for (const row of rows) {
          const dx=Math.abs(scale(row.start0)-x);
          if (dx>10) continue;
          const dy=beta?Math.abs(betaY(row)-y):Math.max(0,bottom-65*row.depth/maxDepth-y);
          const d=dx+dy*.36;
          if (d<score) {best=row; score=d;}
        }
        return best;
      };
      hit.onpointerdown=e=>{
        if (e.button!==0 || !e.isPrimary) return;
        start=at(e);
        hit.setPointerCapture(e.pointerId);
      };
      hit.onpointermove=e=>{
        if (start!=null && onRegion) {
          drag.setAttribute('x',Math.min(start,at(e)));
          drag.setAttribute('width',Math.abs(start-at(e)));
          return;
        }
        const row=point(e);
        if (row && row!==cursor) focus(row,false);
        else if (!row && cursor!==pinned) reset();
      };
      hit.onpointerup=e=>{
        if (start==null) return;
        const x=at(e), from=start;
        start=null;
        drag.setAttribute('width',0);
        if (onRegion && Math.abs(x-from)>=6) {
          const pos=p=>a+span*((p-left)/(right-left));
          const start0=Math.floor(pos(Math.min(x,from))), end0=Math.ceil(pos(Math.max(x,from)));
          if (start0<end0 && end0-start0<span) onRegion({chrom,start0,end0});
          return;
        }
        const row=point(e);
        if (row) focus(row);
        else reset();
      };
      hit.onpointercancel=()=>{start=null; drag.setAttribute('width',0); reset();};
      hit.onpointerleave=hit.onblur=reset;
      hit.onfocus=()=>focus(rows[selected],false);
      hit.onkeydown=e=>{
        if (e.key==='ArrowLeft' || e.key==='ArrowDown') selected=Math.max(selected-1,0);
        else if (e.key==='ArrowRight' || e.key==='ArrowUp') selected=Math.min(selected+1,rows.length-1);
        else if (e.key==='Home') selected=0;
        else if (e.key==='End') selected=rows.length-1;
        else if (e.key!=='Enter' && e.key!==' ') return;
        e.preventDefault();
        focus(rows[selected],e.key==='Enter' || e.key===' ');
      };
    }
    function redraw() {
      if (aborted() || !width) return;
      const left=width<420?38:52, right=width-14, length=right-left;
      const scale=x=>left+length*clamp((x-a)/span,0,1);
      const {blocks,count}=lanes(left,right,scale);
      const maxLanes=4;
      const visibleLanes=openGenes?count:Math.min(count,maxLanes);
      const omitted=blocks.filter(z=>z.index>=visibleLanes).length;
      const missing=genes.some(g=>!g.exons);
      const annotationH=layers.annotation ? (count?visibleLanes*39:27) : 0;
      const dmrTop=36+annotationH;
      const start=dmrTop+(tissue.length?64:0);
      const hasData=!!rows.length && (layers.beta || layers.depth);
      const depthY=start+(hasData && layers.beta?dims.beta:0);
      const bottom=depthY+(hasData && layers.depth?dims.depth:0);
      const betaY=r=>start+122-86*r.beta;
      const svg=draw(document.createDocumentFragment(),'svg',{viewBox:'0 0 '+width+' '+(bottom+34),
        width:'100%',height:bottom+34,'aria-label':'Aligned WGBS tracks in '+assembly+' · '+locus});
      const text=(x,y,t,props={})=>draw(svg,'text',{x,y,fill:'#485f6f',...props},t);
      const rule=(y,ink='#d7e2e9')=>draw(svg,'line',{x1:left,x2:right,y1:y,y2:y,stroke:ink});
      drawCursor=()=>{};
      hint.replaceChildren();
      const trackTitle=layers.annotation?'Gene annotation':chrom;
      text(8,20,trackTitle,{class:'wl-title'});
      if (layers.annotation && width>=432 && count && !missing) {
        draw(svg,'rect',{x:144,y:11,width:15,height:9,fill:geneColor});
        text(164,20,'Exon');
        draw(svg,'rect',{x:208,y:11,width:15,height:9,fill:promoter});
        text(228,20,'Promoter');
        if (width>=550) {
          draw(svg,'path',{d:'M307 9v12',stroke:'#a26103','stroke-width':1.7});
          text(314,20,'TSS');
        }
      }
      if (width>240 && span>4) {
        const size=nice(Math.max(1,span*.14)), x=right-size*length/span;
        const label=size>=1000?fmt(size/1000)+' kb':fmt(size)+' bp';
        draw(svg,'path',{d:'M'+x+' 12v9m0 -4.5H'+right+'m0 -4.5v9',stroke:'#557389',fill:'none'});
        text(x-7,20,label,{'text-anchor':'end'});
      }
      const band=(s,e,ink,opacity,cls)=>{
        const x=scale(s),w=scale(e)-x;
        if (w>0) draw(svg,'rect',{x,y:31,width:w,height:bottom-31,fill:ink,opacity,class:cls});
      };
      if (layers.annotation && activeGene) band(activeGene.promoterStart0,activeGene.promoterEnd0,promoter,.16,'wl-promoter-band');
      if (region) band(region.start0,region.end0,'#9961b9',.13,'wl-region-band');
      // A partial archive page must never look like low coverage outside it.
      if (rows.length && rows.length<total) {
        if (offset!==0) band(a,rows[0].start0,'#a0afbc',.2,'wl-unloaded');
        if (offset==null || offset+rows.length<total) band(rows[rows.length-1].end0,b,'#a0afbc',.2,'wl-unloaded');
        hint.append(el('span','wl-alert','Gray indicates unplotted positions.'));
      }
      const divisions=Math.min(span,Math.max(1,Math.floor(length/114)),7);
      for (let i=0;i<=divisions;i++) {
        const pos=Math.round(a+span*i/divisions), x=scale(pos);
        draw(svg,'line',{x1:x,x2:x,y1:31,y2:bottom+6,stroke:'#d3dee6','stroke-dasharray':'2 3'});
        text(x,bottom+22,fmt(pos),{'text-anchor':!i?'start':i===divisions?'end':'middle'});
      }
      if (chrom.length<6) text(left-6,bottom+22,chrom,{'text-anchor':'end'});
      if (layers.annotation) {
        if (!count) {
          const message=refStatus==='loading'?'Loading reference…':refStatus==='error'?'Reference unavailable':'No gene or promoter in range';
          text(left,50,message);
        }
        for (const block of blocks) {
          if (block.index<visibleLanes) model(svg,block,58+39*block.index,scale);
        }
        if (missing) hint.append(el('span','wl-alert','Exon annotation unavailable. Showing gene spans and promoters.'));
        if (count>maxLanes) {
          const toggle=action(openGenes?'Show fewer genes':'Show '+omitted+' more gene'+(omitted===1?'':'s'),()=>{
            openGenes=!openGenes;
            redraw();
          });
          toggle.setAttribute('aria-expanded',String(openGenes));
          hint.append(toggle);
        }
        if (width<432 && count && !missing) hint.append(el('span',null,'Blue blocks mark exons. Gold marks promoters.'));
        if (activeGene && visible(activeGene.promoterStart0,activeGene.promoterEnd0))
          hint.append(el('span','wl-band-key','Gold band · '+titleOf(activeGene)+' promoter'));
      }
      if(tissue.length){
        text(8,dmrTop+16,'1 kb DMRs · first group vs second',{class:'wl-title'});
        rule(dmrTop+41);
        for(const x of calls){
          const label=api.describe(x);
          const box=draw(svg,'rect',{x:scale(x.start),y:dmrTop+(x.delta>0?22:43),
            width:Math.max(1,scale(x.end)-scale(x.start)),height:16,fill:api.color(x),
            'data-direction':api.direction(x),tabindex:0,role:'button','aria-label':label});
          draw(box,'title',{},label);
          box.onpointerenter=box.onfocus=()=>{out.textContent=label;};
          box.onclick=()=>onRegion({chrom,start0:x.start,end0:x.end,label:api.direction(x)+' methylation'});
          box.onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();box.onclick();}};
        }
      }
      if (layers.beta && rows.length) {
        text(8,start+19,'CpG methylation (β)',{class:'wl-title',fill:teal});
        for (const v of [1,.5,0]) {
          const y=start+122-86*v;
          rule(y);
          text(left-7,y+4,v,{'text-anchor':'end'});
        }
      }
      const maxDepth=Math.max(1,rows.reduce((acc,r)=>Math.max(acc,r.depth),0));
      const barWidth=clamp(length/Math.max(rows.length,1)*.66,1,5);
      if (layers.depth && rows.length) {
        text(8,depthY+18,'Read depth',{class:'wl-title',fill:blue});
        for (const n of [maxDepth,0]) {
          const y=depthY+100-n*65/maxDepth;
          rule(y);
          text(left-7,y+4,fmt(n),{'text-anchor':'end'});
        }
      }
      if (hasData) {
        const dense=rows.length>length*.7;
        const dots=layers.beta && draw(svg,'g',{fill:teal,'fill-opacity':dense ? .68 : .84,class:'wl-dots'});
        const bars=layers.depth && draw(svg,'g',{fill:blue,'fill-opacity':.8,class:'wl-bars'});
        for (const row of rows) {
          const x=scale(row.start0);
          if (dots) draw(dots,'circle',{class:'wl-beta',cx:x,cy:betaY(row),r:dense?1.7:2.8,'data-start0':row.start0});
          if (bars) {
            const h=65*row.depth/maxDepth;
            draw(bars,'rect',{class:'wl-depth',x:x-barWidth/2,y:bottom-h,height:h,width:barWidth,'data-start0':row.start0});
          }
        }
        interactive(svg,{left,right,top:start,bottom,scale,betaY,maxDepth});
      } else rule(bottom);
      chart.replaceChildren(svg);
      if (layers.annotation && activeGene && onGene) hint.append(el('span',null,'Select a gene for its profile.'));
      if (hasData && onRegion) hint.append(el('span',null,'Drag across the signal tracks to zoom.'));
      const source=(genes[0]?.source || (refStatus==='error'?'Reference unavailable':'Gene models'))+' · '+assembly;
      evidence.textContent=source+'. Arrows show transcription direction. Exon blocks combine all annotated transcripts. Promoters span 2,000 bp upstream to 500 bp downstream of the annotated transcription start site, including both endpoints.'+
        (layers.annotation && activeGene && visible(activeGene.promoterStart0,activeGene.promoterEnd0)?
          ' The gold band follows the '+titleOf(activeGene)+' promoter.':'')+(region?' Purple marks the selected interval.':'');
      readout(cursor);
    }
    const observer=new ResizeObserver(entries=>{
      const w=Math.floor(entries[0].contentRect.width);
      if (w>0 && width!==w) {
        width=w;
        redraw();
      }
    });
    observer.observe(chart);
    signal?.addEventListener('abort',()=>observer.disconnect(),{once:true});
    updateSummary();
    loadReference();
    if(tissue.length)loadDMRs();
    if (rows.length<total && Math.ceil(total/options.limit)<=6) fill();
    return {element,controls,focus};
  }
  window.WgbsLocus=Object.freeze({render});
})();
