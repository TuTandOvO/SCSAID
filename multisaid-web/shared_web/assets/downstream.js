(function initializeDownstream(embedded) {
    'use strict';

    const host = embedded?.host || document.querySelector('[data-downstream-module]');
    if (!host) return;
    const module = embedded ? 'ATAC' : host.dataset.downstreamModule;
    const url = new URL(location.href);
    const label = module === 'ATAC' ? 'ATAC-seq' : 'ChIP-seq / CUT';
    const labels = {
        differential:'Differential analysis', annotation:'Peak annotation', motif:'Motif enrichment',
        pathway:'Functional enrichment', profile:'TSS profiles'
    };
    if(module==='ATAC') Object.assign(labels,{activity:'Gene activity',markers:'Cluster marker peaks',paired:'Paired RNA and ATAC'});
    function el(tag, text, cls) {
        const node = document.createElement(tag);
        if (text != null) node.textContent = text;
        if (cls) node.className = cls;
        return node;
    }
    function anchor(text, href) {
        const a = el('a', text);
        a.href = href;
        return a;
    }
    if (module==='ATAC' && !embedded) {
        let catalogRequest, reviewRequest;
        function sharedReview() {
            if (!reviewRequest) reviewRequest=fetch('/data/assay-supplement/20261215-v1/atac.json',
                {signal:typeof AbortSignal.timeout==='function'?AbortSignal.timeout(10000):undefined}).then(r=>r.ok?r.json():null)
                .then(r=>r?.version==='20261215-v1'?r:null).catch(()=>null);
            return reviewRequest;
        }
        function sharedCatalog() {
            if (!catalogRequest) catalogRequest=read('catalog').catch(error=>{catalogRequest=null;throw error;});
            return catalogRequest;
        }
        window.readAtacDownstreamCatalog=sharedCatalog;
        window.mountAtacDownstream=({record,specimen,panels,sections,signal})=>{
            if (signal.aborted) return;
            const pending=new Map(), selection=new EventTarget();
            const observer=typeof IntersectionObserver==='function' ? new IntersectionObserver(entries=>{
                for (const entry of entries) if (entry.isIntersecting) mount(entry.target);
            }) : null;
            function mount(card) {
                const context=pending.get(card);
                if (!context || signal.aborted) return;
                pending.delete(card);
                observer?.unobserve(card);
                initializeDownstream(context);
            }
            function mountTarget() {
                const target=document.getElementById(location.hash.slice(1));
                if (!target) return;
                for (const card of pending.keys()) if (target.contains(card)) mount(card);
            }
            for (const [tab,section] of Object.entries(sections)) {
                const parent=panels[section];
                if (!parent || parent.querySelector('[data-downstream-panel="'+tab+'"]')) continue;
                const card=el('article',null,'ds-inline ds-workspace');
                card.id='downstream-'+tab;
                card.dataset.downstreamPanel=tab;
                const heading=el('h3',labels[tab],'ds-inline-title');
                heading.id=card.id+'-title';card.setAttribute('aria-labelledby',heading.id);
                const content=el('div');
                card.append(el('small','Downstream analysis','ds-inline-label'),heading,content);
                parent.append(card);
                pending.set(card,{host:content,record,specimen,tab,signal,sharedCatalog,sharedReview,selection});
                if (observer) observer.observe(card); else mount(card);
            }
            window.addEventListener('hashchange',mountTarget,{signal});
            signal.addEventListener('abort',()=>{observer?.disconnect();pending.clear();},{once:true});
            mountTarget();
        };
        return;
    }
    if (!embedded) window.downstreamReviewLink = (study, tab) => {
        const href = new URL(location.href);
        href.hash = '';
        href.searchParams.set('analysis','downstream');
        href.searchParams.set('study',study);
        href.searchParams.set('tab',tab);
        return anchor('Open ' + labels[tab].toLowerCase() + ' for ' + study, href);
    };
    if (!embedded && url.searchParams.get('analysis') !== 'downstream') return;
    const tabs = el('nav',null,'ds-tabs');
    tabs.setAttribute('aria-label','Analysis type');
    const selection = el('div',null,'ds-controls');
    const body = el('section');
    const note = text => el('p',text,'ds-note');
    if (embedded) {
        host.replaceChildren(body);
    } else {
        document.title = label + ' downstream analysis | MultiSAID';
        const catalogBack = new URL(url);
        for (const param of ['analysis','tab','study','contrast']) catalogBack.searchParams.delete(param);
        catalogBack.hash = '';
        document.querySelector('#inventory-find-dataset')?.addEventListener('click',()=>location.assign(location.pathname+'#catalog-search'));
        host.className = 'ds-workspace';
        host.replaceChildren(anchor(url.searchParams.has('dataset') ? '← Sample details' : '← Sample browser', catalogBack),
            el('h1',label + ' downstream analysis'), note('Internal review · HOLD'), selection,tabs,body);
    }

    const ns = 'http://www.w3.org/2000/svg';
    const num = new Intl.NumberFormat('en-US',{maximumSignificantDigits:5});
    function fmt(x) {
        if(x == null || x === '') return '—';
        if(typeof x !== 'number') return String(x);
        if(Number.isInteger(x)) return x.toLocaleString('en-US');
        if(Math.abs(x)<1e-4) return x.toExponential(3);
        return num.format(x);
    }
    let catalog, study, activeTab, task, sampleLibrary;
    const publicAggregate=()=>module==='ATAC' && (catalog?.exposure==='aggregate' ||
        document.querySelector('[data-downstream-module="ATAC"]')?.dataset.exposure==='aggregate');
    const detailedAtac=()=>module==='ATAC' && (catalog?.exposure==='detailed' ||
        document.querySelector('[data-downstream-module="ATAC"]')?.dataset.exposure==='detailed');
    const panels = {};
    function api(route, params) {
        const args = new URLSearchParams({module});
        for (const [k,v] of Object.entries(params || {})) if (v != null && v !== '') args.set(k,v);
        return '/api/downstream/'+route+'?'+args;
    }
    async function read(route, params, signal) {
        const finishLoading = window.MultiSAIDLoading?.start('Loading analysis…', {signal});
        try {
            const res = await fetch(api(route,params), {headers:{Accept:'application/json'},signal});
            if (!res.ok) {
                const error = await res.json().catch(()=>({}));
                throw Error(typeof error.error === 'string' ? error.error : 'HTTP '+res.status+' while reading '+route+'.');
            }
            return await res.json();
        } finally {
            finishLoading?.();
        }
    }
    function feedback(text) {
        const p = note(text); p.setAttribute('role','status'); return p;
    }
    function action(name, fn) {
        const b=el('button',name); b.type='button'; b.addEventListener('click',fn); return b;
    }
    function choose(options, desired) {
        const s=el('select');
        for (const it of options) {
            const [v,txt] = Array.isArray(it) ? it : [it,it];
            s.add(new Option(txt,v));
        }
        if (options.some(it=>(Array.isArray(it) ? it[0] : it)===desired)) s.value=desired;
        return s;
    }
    function control(label, input) {
        input.setAttribute('aria-label',label);
        const wrap=el('label',label); wrap.append(input); return wrap;
    }
    function controls(...children) {
        const group=el('div',null,'ds-controls'); group.append(...children); return group;
    }
    function numberInput(value,min,max,step) {
        const n=el('input'); n.type='number'; n.required=true; n.value=value; n.min=min;
        if (max!=null) n.max=max;
        n.step=step; return n;
    }
    function searchBox(placeholder) {
        const input=el('input'); input.type='search'; input.placeholder=placeholder; input.maxLength=180;
        return input;
    }
    function facts(pairs) {
        const dl=el('dl',null,'ds-facts');
        for (const [k,v] of pairs) if (v!=null && v!=='') {
            const row=el('div'); row.append(el('dt',k),el('dd',v)); dl.append(row);
        }
        return dl;
    }
    function grid(columns, rows, render={}) {
        const wrap=el('div',null,'ds-scroll');
        const t=el('table'), header=t.createTHead().insertRow();
        for (const [,name] of columns) {const th=el('th',name);th.scope='col';header.append(th);}
        const tb=t.createTBody();
        for (const r of rows) {
            const tr=tb.insertRow();
            for (const [k] of columns) {
                const cell=tr.insertCell();
                if (typeof r[k]==='number') cell.className='ds-number';
                const value=render[k] ? render[k](r) : fmt(r[k]);
                if (value instanceof Node) cell.append(value); else cell.textContent=value;
            }
        }
        wrap.tabIndex=0; wrap.setAttribute('role','region');wrap.setAttribute('aria-label',columns.map(c=>c[1]).join(', '));
        wrap.append(t); return wrap;
    }
    function resultNav(route,params,offset,number,total,move) {
        const back=action('Previous',()=>move(Math.max(0,offset-params.limit)));
        const next=action('Next',()=>move(offset+number));
        back.disabled=offset===0; next.disabled=number===0 || offset+number>=total;
        const nav=controls(back,el('span',total ? (offset+1)+'–'+(offset+number)+' of '+fmt(total) : '0 results'),next);
        if (detailedAtac()) {
            nav.append(anchor('Full tables in R or Python','/releases/#atac-result-tables'));
        } else if (!publicAggregate()) {
            const tsv=anchor('Download filtered TSV',api(route,{...params,format:'tsv',offset:0}));
            tsv.download=''; nav.append(tsv);
        }
        return nav;
    }
    function sync(params) {
        const next=new URL(location.href);
        for (const [k,v] of Object.entries(params)) {
            if (v) next.searchParams.set(k,v); else next.searchParams.delete(k);
        }
        history.replaceState(null,'',next);
    }
    function unique(values) { return Array.from(new Set(values.filter(Boolean))).sort(); }
    function selected(entries) { return (entries||[]).filter(r=>r.study===study.value); }
    function currentLibrary(record,specimen) {
        if (record.archiveLibrary) {
            const confirmed=selected(catalog.enrichment).some(row=>row.kind==='annotation' && row.scope==='extra_candidate' &&
                row.available && row.key===record.archiveLibrary && row.key===record.sample);
            return confirmed ? record.sample : null;
        }
        const ids=[record.id,[record.species,record.study,record.sample].join(':')];
        const annotations=selected(catalog.enrichment).filter(row=>row.kind==='annotation' && row.dataset_id && ids.includes(row.dataset_id));
        const keys=unique(annotations.map(row=>row.key));
        if (keys.length) return keys.length===1 ? keys[0] : null;
        const gsm=record.sample?.match(/^(GSM\d+)(?:[._-]|$)/)?.[1];
        if (gsm && specimen?.gsm && gsm!==specimen.gsm) return null;
        return gsm || specimen?.gsm || record.sample;
    }
    function scope(text) {
        return note(text+' · '+catalog.status);
    }
    function recalledMotif(entry) {
        return Boolean(embedded && sampleLibrary && entry.study===study.value && entry.feature==='motif_native' &&
            entry.key===sampleLibrary+'_recall');
    }
    function recalledPeakSet(entry) {
        return embedded && (entry.version==='recalled_exploratory' || recalledMotif(entry));
    }
    function message(error) { return feedback('Unable to load this result. '+error.message); }

    // Each refresh owns its request. A response can update only its own panel.
    function renderer(out,fn,signal) {
        let current;
        const refresh=async () => {
            if (signal.aborted) return;
            current?.abort();
            const local=new AbortController();
            current=local;
            const cancel=()=>local.abort();
            signal.addEventListener('abort',cancel,{once:true});
            out.replaceChildren(feedback('Loading analysis…'));
            try {
                const result=await fn(local.signal);
                if (!local.signal.aborted) out.replaceChildren(...result);
            } catch (e) {
                if (!local.signal.aborted) out.replaceChildren(message(e),action('Retry',refresh));
            } finally {signal.removeEventListener('abort',cancel);}
        };
        return refresh;
    }
    function svg(tag, attrs={}, text) {
        const n=document.createElementNS(ns,tag);
        for (const [k,v] of Object.entries(attrs)) n.setAttribute(k,v);
        if (text!=null) n.textContent=text;
        return n;
    }
    function figure(width,height,title) {
        const s=svg('svg',{xmlns:ns,viewBox:'0 0 '+width+' '+height,width,height,role:'img','aria-label':title,
            'font-family':'Arial, sans-serif','font-size':12,fill:'#26394a'});
        s.append(svg('title',{},title),svg('rect',{width,height,fill:'white'}));
        return s;
    }
    function downloadFile(blob,file) {
        const href=URL.createObjectURL(blob),a=anchor('',href);
        a.download=file; a.click();setTimeout(()=>URL.revokeObjectURL(href),1000);
    }
    function exported(s,title) {
        const fig=el('figure'),cap=el('figcaption',title);
        const base=(module+'-'+study.value+'-'+title).replace(/[^a-zA-Z0-9_-]+/g,'-');
        const serialized=()=>new Blob([new XMLSerializer().serializeToString(s)],{type:'image/svg+xml;charset=utf-8'});
        const sv=action('SVG',()=>downloadFile(serialized(),base+'.svg'));
        const img=action('PNG',async()=>{
            const url=URL.createObjectURL(serialized());
            try {
                const picture=new Image();picture.src=url;await picture.decode();
                const canvas=el('canvas');canvas.width=picture.width*2;canvas.height=picture.height*2;
                canvas.getContext('2d').drawImage(picture,0,0,canvas.width,canvas.height);
                canvas.toBlob(blob=>{if(blob) downloadFile(blob,base+'.png');});
            } catch (e) {fig.append(message(e));} finally {URL.revokeObjectURL(url);}
        });
        const menu=controls(sv,img);menu.className='ds-export';cap.append(menu);
        fig.append(cap,s);return fig;
    }
    function extents(values) {
        let min=Infinity,max=-Infinity;
        for (const v of values) if (Number.isFinite(v)) {min=Math.min(min,v);max=Math.max(max,v);}
        if (!Number.isFinite(min)) return [0,1];
        if (min===max) {const pad=Math.abs(min)*.05 || .5;return [min-pad,max+pad];}
        return [min,max];
    }
    function axes(s,xrange,yrange,xname,yname,W=650,H=330,formatX=v=>num.format(v)) {
        const left=82,right=W-32,top=20,bottom=H-59;
        const x=v=>left+(v-xrange[0])/(xrange[1]-xrange[0])*(right-left);
        const y=v=>bottom-(v-yrange[0])/(yrange[1]-yrange[0])*(bottom-top);
        for (let i=0;i<=4;i++) {
            const xv=xrange[0]+i*(xrange[1]-xrange[0])/4, yv=yrange[0]+i*(yrange[1]-yrange[0])/4;
            s.append(svg('line',{x1:left,x2:right,y1:y(yv),y2:y(yv),stroke:'#e0e5e9'}),
                svg('text',{x:left-7,y:y(yv)+4,'text-anchor':'end'},num.format(yv)),
                svg('text',{x:x(xv),y:bottom+17,'text-anchor':'middle'},formatX(xv)));
        }
        s.append(svg('line',{x1:left,x2:left,y1:top,y2:bottom,stroke:'#71808c'}),
            svg('text',{x:(left+right)/2,y:H-12,'text-anchor':'middle'},xname),
            svg('text',{transform:'translate(17 '+((top+bottom)/2)+') rotate(-90)','text-anchor':'middle'},yname));
        return {x,y};
    }
    // Rerank both assays after each omission, then center ranks within condition.
    function pairedInfluence(pair, response) {
        const {metadata:m, rows, donor_values:samples} = response;
        const match=rows?.[0];
        const invalid=()=>{throw Error('The donor values and the selected paired analysis do not agree.');};
        if (!m || m.study!=='GSE312129' || m.assembly!=='GRCh38' || m.region_count!==357 ||
            m.donors!==14 || m.cells!==39493 || m.scientific_status!=='HOLD' || m.status!=='exploratory' ||
            !['COL1A1','COL1A2','KRT14'].includes(pair.gene) || !/^EH38E\d+$/.test(pair.region) ||
            response.total!==1 || rows?.length!==1 || !match || !Array.isArray(samples) ||
            ['gene','region','chr','start','end','rho','loo_min','loo_max','donors'].some(k=>match[k]!==pair[k]) ||
            ![pair.rho,pair.loo_min,pair.loo_max].every(Number.isFinite) || samples.length!==14 ||
            pair.donors!==14 || new Set(samples.map(d=>d.donor)).size!==14) invalid();
        for (const d of samples) {
            if (!Number.isSafeInteger(d.cells) || d.cells<=0 ||
                !(d.condition==='SSc' && /^SSc([1-9]|10)$/.test(d.donor) ||
                  d.condition==='HC' && /^HC[1-4]$/.test(d.donor))) invalid();
            for (const [value,depth,log] of [[d.rna_umi,d.rna_library,d.rna_log_cpm],
                                             [d.atac_insertions,d.atac_library,d.atac_log_cpm]]) {
                if (!Number.isSafeInteger(value) || !Number.isSafeInteger(depth) || depth<=0 ||
                    value<0 || value>depth || !Number.isFinite(log) || Math.abs(Math.log1p(1e6*value/depth)-log)>1e-12) invalid();
            }
        }
        if (samples.reduce((n,d)=>n+d.cells,0)!==m.cells) invalid();
        function rho(group) {
            function ranks(values) {
                const sorted=[...values].sort((a,b)=>a-b);
                const rank=values.map(v=>(sorted.indexOf(v)+sorted.lastIndexOf(v))/2);
                for (const condition of ['SSc','HC']) {
                    const ids=group.map((_,i)=>i).filter(i=>group[i].condition===condition);
                    const mean=ids.reduce((sum,i)=>sum+rank[i],0)/ids.length;
                    for (const i of ids) rank[i]-=mean;
                }
                return rank;
            }
            const x=ranks(group.map(d=>d.atac_insertions/d.atac_library));
            const y=ranks(group.map(d=>d.rna_umi/d.rna_library));
            const dot=(a,b)=>a.reduce((sum,v,i)=>sum+v*b[i],0);
            const norm=Math.sqrt(dot(x,x)*dot(y,y));
            if (!norm) invalid();
            return dot(x,y)/norm;
        }
        const full=rho(samples);
        const values=samples.map(d=>rho(samples.filter(other=>d!==other)));
        if (match.loo_count!==values.length || Math.abs(full-pair.rho)>1e-12 ||
            Math.abs(Math.min(...values)-pair.loo_min)>1e-12 ||
            Math.abs(Math.max(...values)-pair.loo_max)>1e-12) invalid();
        return samples.map((d,i)=>({...d,omitted:values[i],delta:values[i]-full}));
    }

    function donorPlot(pair,response) {
        const samples=pairedInfluence(pair,response);
        const title=pair.gene+' · '+pair.region+' donor association';
        const s=figure(650,330,title);
        s.setAttribute('font-family','"Inter Variable", Helvetica, Arial, system-ui, sans-serif');
        s.setAttribute('font-weight','300');
        let points=[],caption;
        function draw(width) {
            const w=Math.min(650,Math.max(240,Math.floor(width)));
            const compact=w<430, h=compact?280:330;
            s.setAttribute('viewBox','0 0 '+w+' '+h);
            s.setAttribute('width',w);
            s.setAttribute('height',h);
            s.setAttribute('font-size',compact?10:12);
            s.replaceChildren(svg('title',{},title),svg('rect',{width:w,height:h,fill:'white'}));
            const {x,y}=axes(s,extents(samples.map(d=>d.atac_log_cpm)),extents(samples.map(d=>d.rna_log_cpm)),
                compact?'ATAC · ln(1 + CPM)':'ATAC accessibility (ln[1 + CPM])',
                compact?'RNA · ln(1 + CPM)':'RNA expression (ln[1 + CPM])',w,h,
                v=>compact?Number(v.toPrecision(3)):num.format(v));
            points=samples.map(d=>{
                const dot=svg('circle',{cx:x(d.atac_log_cpm),cy:y(d.rna_log_cpm),r:5,
                    fill:d.condition==='HC'?'#8b582b':'#237399',opacity:.85});
                dot.append(svg('title',{},d.donor+' · '+d.condition+' · ATAC '+fmt(d.atac_log_cpm)+' · RNA '+fmt(d.rna_log_cpm)));
                s.append(dot);
                return dot;
            });
            caption=svg('text',{x:w/2,y:11,'text-anchor':'middle'});
            s.append(caption);
            update();
        }
        const ordered=[...samples].sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta));
        const omit=choose([['','All 14 donors'],...ordered.map(d=>[d.donor,'Omit '+d.donor])]);
        const status=feedback('');
        const show=value=>Math.abs(value)<1e-12?'0.0000':value.toFixed(4);
        const change=value=>(value>1e-12?'+':'')+show(value);
        const fig=exported(s,title);
        function update() {
            const chosen=samples.find(d=>d.donor===omit.value);
            points.forEach((dot,i)=>{
                const selected=samples[i]===chosen;
                dot.setAttribute('fill-opacity',selected?0:1);
                dot.setAttribute('stroke',selected?'#26394a':'none');
                dot.setAttribute('stroke-width',2);
                dot.setAttribute('r',selected?7:5);
            });
            const label=chosen ? 'Without '+chosen.donor+' · ρ '+show(chosen.omitted)+' · change '+change(chosen.delta) :
                'All 14 donors · ρ '+show(pair.rho);
            caption.textContent=label;
            s.setAttribute('aria-label',title+' · '+label);
            status.textContent=chosen ? label+' from '+show(pair.rho)+'. The open circle marks the omitted donor.' :
                label+'. The largest absolute change is '+show(Math.abs(ordered[0].delta))+' when omitting '+ordered[0].donor+'.';
        }
        omit.onchange=update;
        draw(650);
        if (typeof ResizeObserver==='function') {
            const resize=new ResizeObserver(([entry])=>{
                if (entry.contentRect.width>0) draw(entry.contentRect.width);
            });
            resize.observe(fig);
        }
        const save=action('Download all 14 omissions (TSV)',()=>{
            const fields=['study','assembly','status','scientific_status','gene','region','omitted_donor','condition',
                'remaining_donors','remaining_nuclei','full_rho','omission_rho','change_in_rho'];
            const lines=ordered.map(d=>['GSE312129','GRCh38','exploratory','HOLD',pair.gene,pair.region,
                d.donor,d.condition,13,response.metadata.cells-d.cells,pair.rho,d.omitted,d.delta]);
            const text=[fields,...lines].map(row=>row.join('\t')).join('\n')+'\n';
            downloadFile(new Blob([text],{type:'text/tab-separated-values;charset=utf-8'}),
                'GSE312129-'+pair.gene+'-'+pair.region+'-omissions.tsv');
        });
        const block=el('section',null,'ds-donor-omissions');
        block.append(el('h4',pair.gene+' · '+pair.region+' · Donor sensitivity'),
            controls(control('Donors in the fit',omit),save),status,fig,
            note('Blue points show systemic sclerosis and brown points show controls. Each fit reranks both assays and adjusts for condition. The original P value and FDR apply only to the full cohort. Exploratory analysis · Scientific review HOLD.'),
            grid([['donor','Donor'],['omitted','ρ without donor'],['delta','Change in ρ'],['condition','Condition'],
                ['cells','Nuclei'],['rna_umi','RNA UMI'],['atac_insertions','ATAC insertions'],['rna_log_cpm','RNA log CPM'],
                ['atac_log_cpm','ATAC log CPM']],ordered,{omitted:d=>show(d.omitted),delta:d=>change(d.delta)}));
        return block;
    }

    function scatter(data,mode) {
        const ma=mode==='MA';
        const source=(data.points||[]).filter(p=>Number.isFinite(p.logFC) &&
            (ma ? Number.isFinite(p.mean) : Number.isFinite(p.fdr) && p.fdr>=0 && p.fdr<=1));
        if (!source.length) return feedback(ma ? 'No source mean-abundance values for the selected regions.' : 'No tested regions match the current filters.');
        const ys=source.map(p=>ma ? p.logFC : -Math.log10(Math.max(p.fdr,1e-300)));
        const xs=source.map(p=>ma?p.mean:p.logFC);
        const s=figure(650,330,mode+' plot');
        const {x,y}=axes(s,extents(xs),extents(ys),ma ? data.mean_label || 'Mean abundance' : 'log₂ fold change',
            ma ? 'log₂ fold change' : '−log₁₀ FDR');
        source.forEach((p,i)=>{
            const c=svg('circle',{cx:x(xs[i]),cy:y(ys[i]),r:2.8,fill:p.logFC>0?'#277694':'#826c98',opacity:.7});
            c.append(svg('title',{},p.region+' · log₂FC '+fmt(p.logFC)+' · FDR '+fmt(p.fdr)));s.append(c);
        });
        const wrap=el('div');wrap.append(exported(s,mode+' plot'),note(fmt(source.length)+' displayed · '+fmt(data.total)+' matching. '+(data.sampling||'')+
            (!ma && source.some(p=>p.fdr===0) ? ' FDR reported as zero is plotted at 10⁻³⁰⁰.' : '')));
        return wrap;
    }
    function heatmap(rows,cols,values,title,unit,domain) {
        if (!rows.length || !cols.length) return feedback('No heatmap was archived for this selection.');
        const l=Math.min(285,Math.max(112,Math.max(...rows.map(r=>String(r).length))*6+12)),top=20;
        const cw=Math.min(70,Math.max(19,540/cols.length)),ch=13;
        const w=l+cw*cols.length+20,h=top+ch*rows.length+102,s=figure(w,h,title);
        const [min,max]=domain||extents(values.flat());
        const scale=v=>{
            if (!Number.isFinite(v)) return '#ededed';
            const ratio=(v-min)/(max-min);
            return 'rgb('+[Math.round(240-205*ratio),Math.round(246-139*ratio),Math.round(249-112*ratio)].join(',')+')';
        };
        rows.forEach((name,ri)=>{
            const y=top+ri*ch;s.append(svg('text',{x:l-5,y:y+10,'text-anchor':'end','font-size':10},name));
            cols.forEach((col,ci)=>{
                const v=values[ri]?.[ci],r=svg('rect',{x:l+ci*cw,y,width:cw-.5,height:ch-.5,fill:scale(v)});
                r.append(svg('title',{},name+' · '+col+' · '+fmt(v)));s.append(r);
            });
        });
        const tickInterval=Math.ceil(cols.length/24);
        cols.forEach((col,i)=>{
            if(i%tickInterval && i!==cols.length-1) return;
            const full=String(col),label=/^chr[^:]+:/.test(full)?full.split(':')[1].split('-')[0]:full;
            const tick=svg('text',{transform:'translate('+(l+i*cw+5)+' '+(top+rows.length*ch+5)+') rotate(47)','font-size':10},label);
            tick.append(svg('title',{},full));s.append(tick);
        });
        s.append(svg('text',{x:l,y:h-8},unit+' · '+fmt(min)+' to '+fmt(max)+' · grey = missing'));
        return exported(s,title);
    }
    const diffColumns=[['region','Peak ID'],['chrom','Chromosome'],['start','Start'],['end','End'],['genes','Associated genes'],
        ['logFC','log₂FC'],['p','P value'],['fdr','FDR'],['direction','Direction']];
    function datasetMetadata(r) {
        const summary=el('div');
        summary.append(facts([['Evidence',r.status],['Genome assembly',r.assembly||r.build],['Version',r.version||r.branch],
            ['Peak set',recalledPeakSet(r) ? 'Re-called peak set (exploratory)' : null],['Scope',r.scope],['Assay',r.assay],['Target',r.target]]));
        if(r.restriction) summary.append(note(r.restriction));
        if(r.method || r.source || r.source_sha256 || r.sha256 || r.archive_scope || r.archive_release_status) {
            const details=el('details');
            const hashes=r.source_sha256||r.sha256;
            const sourceHashes=hashes&&typeof hashes==='object'?Object.entries(hashes).map(([key,value])=>[key+' SHA-256',value]):[['Source SHA-256',hashes]];
            details.append(el('summary','Methods and provenance'),
                facts([['Method',r.method],['Source',r.source],['Scope at archive freeze',r.archive_scope],
                    ['Release status at archive freeze',r.archive_release_status],...sourceHashes]));
            summary.append(details);
        }
        return summary;
    }
    let review;
    function modelNotes(entry, full=false) {
        const result=el('div');
        const m=review?.models[entry.id];
        if(!m || m.tested!==entry.tested) return result;
        const member=m.members[sampleLibrary];
        const library=review.libraries[sampleLibrary];
        const label=library?.source || sampleLibrary;
        result.append(note(member ? label+' participates in this model · '+member+'.' :
            'Study-level comparison. The selected library does not contribute to this model.'));
        if(entry.status==='source_diagnostic') result.append(note('Collection-method diagnostic in healthy controls only. This comparison cannot estimate a disease effect.'));
        if(entry.study==='GSE308361' && entry.id.endsWith('_IS_vs_IC_BCC')) {
            result.append(note('Strong model sensitivity. Of 54,643 regions passing BH in the primary fit, 70 met the multi-method criteria. None of the GO or KEGG tests on those candidates passed BH across the two backgrounds and mapping rules. The main-model tables use the original foreground.'));
            if (!full) {
                const check=el('details');
                check.append(el('summary','Sensitivity analysis · 70 candidates, all positive'),
                    note('Both backgrounds use regions tested by the primary model. The depth-restricted background also requires eligibility in all three downsampling runs. The same libraries contribute to each analysis.'),
                    grid([['background','Background'],['map','Mapping'],['collection','Database'],['universe','Eligible genes'],['foreground','Foreground genes'],['tests','Terms tested'],['degree_BH05','Stratified BH hits']],review.consensus));
                result.append(check);
            }
        }
        if(entry.study==='GSE312129') result.append(note(entry.cell_type ?
            'Candidate fibroblasts. The primary model had 1,638 BH hits. The adjusted model had 23, with 11 shared and concordant. These fits reuse donors.' :
            'Whole skin. The primary model had 69,353 BH hits and the adjusted fit had none. Composition and quality can affect this comparison.'));
        if(full) {
            result.append(facts([['Tested regions',fmt(m.tested)],['Higher at BH < 0.05',fmt(m.higher)],['Lower at BH < 0.05',fmt(m.lower)],['Minimum nuclei',m.minCells]]));
            if(m.trend!=null) {
                const details=el('details');
                details.append(el('summary','Model sensitivity · '+fmt(m.stable)+' multi-method candidates'),
                    facts([['limma-trend BH hits',fmt(m.trend)],['edgeR quasi-likelihood BH hits',fmt(m.ql)]]),
                    note('Candidates passed BH in the same direction in the primary model, both alternative fits and three equal-depth runs. Direction was also retained after each single-library omission. These checks reuse the same samples and have no separate combined FDR.'));
                result.append(details);
            }
        }
        return result;
    }
    function designNote() {
        const reason=review?.reasons[study.value];
        return reason ? ' '+reason : ' Biological replicates and a study-specific design are required.';
    }
    panels.differential=(signal)=>{
        const entries=selected(catalog.contrasts);
        if (embedded) body.append(scope('Study comparison · '+study.value));
        if (!entries.length) return body.append(feedback('No supported group comparison was archived for '+study.value+'.'+designNote()));
        const requested=new URL(location.href).searchParams.get('contrast');
        const match=requested && entries.find(r=>r.id===requested);
        if (embedded && requested && !match) {
            body.append(feedback('The requested contrast is unavailable for '+study.value+'.'),action('Show available comparisons',()=>{
                sync({contrast:null}); body.replaceChildren(); panels.differential(signal);
            }));
            return;
        }
        const initial=match || entries[0];
        let changed=false;
        const reference=choose([]),comparison=choose([]),cell=choose([]),model=choose([]);
        const fields=controls(control('Reference group',reference),control('Comparison group',comparison));
        if(module==='ATAC') fields.append(control('Cell type / population',cell));
        fields.append(control('Fitted model',model));
        const result=el('div');body.append(fields,result);
        const ref=r=>r.reference||'See archived design',cmp=r=>r.comparison||'See archived design',pop=r=>r.cell_type||'Study-level / unspecified';
        let modelTask;
        function options(select,vals,chosen) {
            select.replaceChildren(...vals.map(v=>new Option(v,v)));
            if(vals.includes(chosen)) select.value=chosen;
            select.disabled=vals.length===1;
        }
        function models(wanted) {
            let rows=entries.filter(r=>ref(r)===reference.value);
            options(comparison,unique(rows.map(cmp)),wanted?cmp(wanted):comparison.value);
            rows=rows.filter(r=>cmp(r)===comparison.value);
            options(cell,unique(rows.map(pop)),wanted?pop(wanted):cell.value);
            rows=rows.filter(r=>pop(r)===cell.value);
            options(model,rows.map(r=>r.id),wanted?.id||model.value); load();
        }
        function load() {
            modelTask?.abort();modelTask=new AbortController();
            if(signal.aborted) return;
            const entry=entries.find(r=>r.id===model.value);
            if (!embedded || changed) sync({contrast:entry.id});
            if (embedded && changed) embedded.selection.dispatchEvent(new CustomEvent('model',{detail:entry.id}));
            const filters=el('form',null,'ds-controls');
            const fdr=numberInput(1,0,1,'any'), fc=numberInput(0,0,null,'any'),search=searchBox('Gene symbol or peak ID');
            const sort=choose([['fdr','FDR'],['logFC','log₂ fold change'],['p','P value'],['region','Peak ID'],['chrom','Chromosome'],['start','Start'],['end','End']]);
            const order=choose([['asc','Ascending'],['desc','Descending']]);
            const go=el('button','Apply');go.type='submit';
            const sortField=control('Sort by',sort),orderField=control('Order',order);
            filters.append(control('Maximum FDR',fdr),control('Minimum |log₂FC|',fc),control('Exact search',search),sortField,orderField,go);
            const views=[['table','Differential peaks'],['volcano','Volcano plot'],['MA','MA plot']];
            if (!publicAggregate()) views.push(['heatmap','Differential heatmap'],['design','Sample design']);
            else if (catalog?.capabilities?.group_summaries===true) views.push(['heatmap','Group mean heatmap'],['design','Group sample counts']);
            const view=choose(views);
            const out=el('div');let offset=0;
            result.replaceChildren(datasetMetadata(entry),modelNotes(entry,true),control('View',view),filters,out);
            const refresh=renderer(out,async requestSignal=>{
                const current=view.value;
                const params={contrast:entry.id,fdr:fdr.value,min_abs_logfc:fc.value,q:search.value.trim(),sort:sort.value,
                    order:order.value,limit:40,offset,view:current==='volcano'||current==='MA'?'plot':current};
                const data=await read('differential',params,requestSignal);
                if(publicAggregate() && current==='heatmap') {
                    const labels=data.samples||[], rows=data.regions||[], values=data.values||[];
                    if (!labels.length || !labels.every(label=>typeof label==='string' && / \(n=\d+\)$/.test(label)) ||
                        values.length!==rows.length || !values.every(row=>Array.isArray(row) && row.length===labels.length))
                        return [feedback('No group mean heatmap is available for this model.')];
                    return [note(data.selection||''),heatmap(rows,labels,values,'Group mean heatmap',data.unit||'Group mean signal')];
                }
                if(publicAggregate() && current==='design') {
                    if (!Array.isArray(data.groups) || !data.groups.length) return [feedback('No group counts are available for this model.')];
                    return [note(data.method||entry.method||''),grid([['group','Group'],['n','Samples']],data.groups)];
                }
                if(current==='heatmap') return [note(data.selection||'Archived region selection.'),heatmap(data.regions||[],data.samples||[],data.values||[],'Differential heatmap',data.unit||'Archived signal')];
                if(current==='design') {
                    const samples=data.samples||[];
                    const columns=[['sample','Library / sample'],['group','Group']];
                    if (!detailedAtac() || samples.some(sample=>sample.block)) columns.push(['block','Donor / block']);
                    if (detailedAtac() && samples.some(sample=>sample.nuclei!=null)) columns.push(['nuclei','Nuclei']);
                    return [note(data.method||entry.method||''),grid(columns,samples)];
                }
                if(current==='volcano'||current==='MA') return [scatter(data,current==='MA'?'MA':'Volcano')];
                return [resultNav('differential',params,offset,data.rows.length,data.total,v=>{offset=v;refresh();}),
                    data.rows.length ? grid(diffColumns,data.rows) : feedback('No tested peaks match these filters.')];
            },modelTask.signal);
            filters.onsubmit=e=>{e.preventDefault();offset=0;refresh();};
            view.onchange=()=>{
                filters.hidden=['heatmap','design'].includes(view.value);
                sortField.hidden=orderField.hidden=view.value!=='table';
                offset=0;if(filters.hidden||filters.reportValidity()) refresh();
            };
            refresh();
        }
        signal.addEventListener('abort',()=>modelTask?.abort(),{once:true});
        options(reference,unique(entries.map(ref)),ref(initial));models(initial);
        reference.onchange=comparison.onchange=cell.onchange=()=>{changed=true;models(null);};
        model.onchange=()=>{changed=true;load();};
    };


    function bars(rows, labelFor, scoreFor, title, axis, style='bar') {
        const items=rows.map(r=>({name:labelFor(r),score:scoreFor(r)})).filter(r=>Number.isFinite(r.score)&&r.score>=0).slice(0,15);
        if (!items.length) return feedback('No numeric values for this plot in the displayed rows.');
        const W=770,H=70+items.length*26, left=310,right=720,top=20;
        const max=Math.max(...items.map(r=>r.score))||1;
        const s=figure(W,H,title);
        items.forEach((r,i)=>{
            const y=top+26*i,x=left+r.score/max*(right-left);
            const label=svg('text',{x:left-8,y:y+11,'text-anchor':'end'},r.name.length>48?r.name.slice(0,46)+'…':r.name);
            label.append(svg('title',{},r.name));s.append(label);
            if(style==='dot') s.append(svg('line',{x1:left,x2:x,y1:y+6,y2:y+6,stroke:'#c3d9e1'}));
            const mark=style==='dot' ? svg('circle',{cx:x,cy:y+6,r:5,fill:'#277694'}) :
                svg('rect',{x:left,y,width:x-left,height:13,fill:'#487d93'});
            mark.append(svg('title',{},r.name+' · '+fmt(r.score)));s.append(mark);
        });
        s.append(svg('text',{x:left,y:H-16},axis+' (0–'+fmt(max)+')'));
        return exported(s,title);
    }
    function sequenceLogo(logo) {
        if (!logo || !Array.isArray(logo.probabilities) || logo.alphabet!=='ACGT') return feedback('No verified position weight matrix for this motif.');
        const colors=['#2d855b','#2079a1','#ae7927','#a84349'],letters='ACGT';
        const w=Math.max(285,logo.probabilities.length*23+66),h=180,s=figure(w,h,logo.motif+' sequence logo');
        s.append(svg('text',{x:5,y:17},'Bits'),svg('text',{x:14,y:32},'2'),svg('text',{x:14,y:137},'0'));
        logo.probabilities.forEach((probs,i)=>{
            if (!Array.isArray(probs)||probs.length!==4||probs.some(p=>!Number.isFinite(p)||p<0||p>1)) return;
            const info=Math.max(0,2+probs.reduce((a,p)=>p===0?a:a+p*Math.log2(p),0));
            let bottom=137;
            const col=probs.map((p,j)=>({p,j})).sort((a,b)=>a.p-b.p);
            for(const {p,j} of col){
                const height=p*info*53;
                if(height<=0) continue;
                const box=svg('svg',{x:34+i*23,y:bottom-height,width:22,height,viewBox:'0 0 100 76',preserveAspectRatio:'none'});
                box.append(svg('text',{x:0,y:74,'font-size':100,'font-weight':'bold',textLength:100,lengthAdjust:'spacingAndGlyphs',fill:colors[j]},letters[j]));
                box.append(svg('title',{},'Position '+(i+1)+' · '+letters[j]+' '+fmt(p)));s.append(box);
                bottom-=height;
            }
            s.append(svg('text',{x:45+i*23,y:154,'text-anchor':'middle','font-size':10},i+1));
        });
        return exported(s,logo.motif+' sequence logo');
    }
    const columnNames={motif:'Motif',tf:'Transcription factor',term:'Term ID',description:'Description',ontology:'Ontology',
        fdr:'FDR',adj_p:'Adjusted P',p:'P value',effect:'Enrichment effect',genes:'Associated genes',gene_ratio:'Gene ratio',
        target_hits:'Target hits',background_hits:'Background hits',foreground_hits:'Foreground hits',foreground_size:'Foreground genes',
        term_size:'Genes in term',universe_size:'Background genes',peak_id:'Peak ID',chr:'Chromosome',start:'Start',end:'End',feature:'Feature',gene:'Nearest gene',distance_tss:'Distance to TSS (bp)',neg_log10_adj_p:'−log₁₀ adjusted P'};
    function browserLink(entry,r) {
        if(!r.chr || !Number.isInteger(r.start) || !Number.isInteger(r.end)) return '—';
        const key=embedded ? embedded.record.id : entry.dataset || entry.dataset_id;
        if(!key) return '—';
        const href=new URL(location.pathname,location.origin);
        href.searchParams.set('dataset',key);
        if(module==='Histone'){href.searchParams.set('chrom',r.chr);href.searchParams.set('start',r.start);href.searchParams.set('end',r.end);}
        else href.searchParams.set('locus',r.chr+':'+r.start+'-'+r.end);
        href.hash='genome';
        return anchor(recalledPeakSet(entry) ? 'View locus on native track' : 'View interval',href);
    }
    function hasMsigdbSource(row) {
        return /^https:\/\/www\.gsea-msigdb\.org\/gsea\/msigdb\/(?:human|mouse)\/geneset\/[^/?#\s]+$/i.test(row.description);
    }
    function pathwayDescription(row) {
        if (!hasMsigdbSource(row)) return fmt(row.description);
        const source=anchor('MSigDB',row.description);
        source.setAttribute('aria-label','View '+row.term+' in MSigDB');
        return source;
    }
    function pathwayTerm(row) {
        const words=fmt(row.term).split('_');
        const term=document.createDocumentFragment();
        for (const [i,word] of words.entries()) {
            if (i>0) term.append('_',el('wbr'));
            term.append(word);
        }
        return term;
    }
    function associatedGenes(row) {
        if (!row.genes) return fmt(row.genes);
        const names=row.genes.split(',').map(name=>name.trim()).filter(Boolean);
        const list=names.join(', ');
        if (names.length<=12) return list;
        const details=el('details',null,'ds-gene-list');
        details.append(el('summary',names.length+' listed genes'),el('p',list));
        return details;
    }
    function resultTable(kind, entry, data, outLogo, signal) {
        const keys=(data.columns||entry.columns||Object.keys(data.rows[0]||{})).map(c=>typeof c==='string'?c:c.key);
        const sourceColumn=kind==='pathway' && data.rows.every(hasMsigdbSource);
        const cols=keys.map(k=>[k,k==='description' && sourceColumn ? 'Source' : columnNames[k]||k.replaceAll('_',' ')]);
        const render={};
        if (kind==='pathway') {
            render.term=pathwayTerm;
            render.description=pathwayDescription;
            render.genes=associatedGenes;
        }
        let activeMotif;
        const showLogo=renderer(outLogo,async sign=>{
            const d=await read('enrichment',{result:entry.id,logo:activeMotif,limit:1},sign);
            return [sequenceLogo(d.logo),note(d.logo?.source||'')];
        },signal);
        if (kind==='motif' && data.rows.some(r=>r.motif) && entry.has_logos) {
            cols.push(['logo','PWM']);
            render.logo=r=>action('View logo',()=>{
                activeMotif=r.motif;showLogo();outLogo.scrollIntoView({block:'nearest'});
            });
        }
        if (kind==='annotation' && !embedded?.record.archiveLibrary && (entry.dataset||entry.dataset_id)) {
            cols.push(['browser','Genome browser']);render.browser=r=>browserLink(entry,r);
        }
        return grid(cols,data.rows,render);
    }
    function annotatedSummary(data) {
        const result=[];
        for (const [field,title] of [['features','Genomic feature distribution'],['distance','Distance to TSS distribution']]) {
            const raw=data.summary?.[field];if(!raw) continue;
            const values=Array.isArray(raw) ? raw : Object.entries(raw).map(([label,count])=>({label,count}));
            const score=r=>typeof r==='object' ? (r.count??r.n) : undefined;
            result.push(bars(values,r=>String(r.label??r.feature??r.bin??r.name??''),score,title,'Peaks'));
        }
        return result;
    }
    function enrichment(kind,signal) {
        const contrasts=new Set(selected(catalog.contrasts).map(r=>r.id));
        const archiveLibrary=embedded?.record.archiveLibrary;
        const entries=selected(catalog.enrichment).filter(r=>{
            if (r.kind!==kind) return false;
            if (archiveLibrary) return r.scope==='extra_candidate' && r.key===sampleLibrary;
            return !embedded || r.key===sampleLibrary || recalledMotif(r) || (kind!=='annotation' && contrasts.has(r.key));
        });
        if(!entries.length && kind==='annotation' && module==='Histone') {
            const native=selected(catalog.overlap);
            if(native.length) {
                const list=el('ul');
                for(const r of native){
                    const link=new URL(location.pathname,location.origin);
                    link.searchParams.set('dataset',r.id);link.hash='regions';
                    const item=el('li');item.append(anchor(r.libraries.join('+')+' · '+r.target+' · '+r.conditions.join(', '),link));
                    if(r.reviewed) item.append(' · reviewed calls and archived native annotations have separate track provenance');
                    list.append(item);
                }
                body.append(note('Select an experiment to inspect native peak annotations and nearest genes by genomic interval.'),list);
                return;
            }
        }
        if(!entries.length) {
            const subject=embedded && kind!=='pathway' ? 'the selected library' : study.value;
            return body.append(feedback('No '+labels[kind].toLowerCase()+' result was indexed for '+subject+'.'+(kind==='pathway'?designNote():'' )));
        }
        const keys=unique(entries.map(r=>r.key));
        const recalled=entries.find(recalledMotif);
        const libraryKey=keys.includes(sampleLibrary) ? sampleLibrary : recalled?.key;
        const linked=embedded && kind==='pathway' ? new URL(location.href).searchParams.get('contrast') : null;
        const chosen=libraryKey || (keys.includes(linked) ? linked : selected(catalog.contrasts).find(e=>keys.includes(e.id))?.id);
        if (embedded && kind==='motif' && !libraryKey) {
            body.append(note('Only study contrasts have indexed motif results for this selection.'));
        }
        const key=choose(keys.map(id=>id===recalled?.key ? [id,sampleLibrary+' · Re-called peak set'] : id),chosen);
        if (embedded && key.options.length===1) key.disabled=true;
        const file=choose([]);
        const output=el('div');
        body.append(controls(control('Library or fitted contrast',key),control('Analysis result',file)),output);
        let subtask;
        function versions() {
            const subset=entries.filter(e=>e.key===key.value);
            file.replaceChildren(...subset.map(r=>new Option([r.feature,r.direction,r.version,r.status].filter(Boolean).join(' · '),r.id)));
            const available=subset.find(r=>r.available&&r.preferred)||subset.find(r=>r.available);
            if(available) file.value=available.id;
            show();
        }
        function show() {
            subtask?.abort();subtask=new AbortController();
            const entry=entries.find(e=>e.id===file.value);
            const meta=datasetMetadata(entry);
            output.replaceChildren(meta);
            if (embedded) {
                const context=archiveLibrary ? 'Additional archive library' : contrasts.has(entry.key) ? 'Study comparison' : 'Selected library';
                output.prepend(scope(context+' · '+entry.key));
                if (contrasts.has(entry.key)) output.append(modelNotes(catalog.contrasts.find(e=>e.id===entry.key)));
                if (archiveLibrary && kind==='annotation') {
                    const rec=review?.libraries[sampleLibrary];
                    if(rec) output.append(facts([['Retained nuclei',fmt(rec.cells)],['Clusters',rec.clusters],['Candidate labels',fmt(rec.concordant_candidate)],['Unresolved',fmt(rec.unresolved)],['Selected cluster–peak pairs',fmt(rec.selected_cluster_peak_pairs)]]),
                        note('Supplementary library outside V8. Cell statistics are archived summaries. '+review.reasons[study.value]));
                }
            }
            if (kind==='annotation' && recalledPeakSet(entry)) {
                output.append(note('These annotations use re-called peaks. Genome browser links open the same coordinates on the native V8 track, which uses a different peak set.'));
            }
            if(kind==='motif') output.append(facts([['Target sequences',entry.target_count],['Background sequences',entry.background_count],['Background design',entry.background],['Target GC',entry.target_gc],['Background GC',entry.background_gc]]));
            if(!entry.available) return output.append(feedback(entry.reason||entry.restriction||'The archived design does not support this test.'));
            const filter=el('form',null,'ds-controls');
            const search=searchBox(kind==='pathway'?'Term or gene':kind==='motif'?'Motif or TF':'Peak or gene');
            search.maxLength=160;
            const fdr=numberInput(1,0,1,'any');
            const sort=choose(entry.sorts||[],entry.default_sort),order=choose([['asc','Ascending'],['desc','Descending']],entry.default_sort==='neg_log10_adj_p'?'desc':'asc');
            const category=choose([['','All'],...(entry.categories||[])]);
            filter.append(control('Search',search));
            if(entry.supports_fdr) filter.append(control('Maximum FDR',fdr));
            if(category.options.length>1) filter.append(control(kind==='annotation'?'Genomic feature':'GO ontology',category));
            if(sort.options.length) filter.append(control('Sort by',sort),control('Order',order));
            const submit=el('button','Apply');submit.type='submit';filter.append(submit);
            const out=el('div'),logo=el('div'),view=choose(kind==='annotation' ? [['table','Peak annotation table'],['summary','Distributions']] :
                [['table','Ranked results'],['dot','Dot plot'],['bar','Bar plot']]);
            output.append(control('View',view),filter,out,logo);
            let offset=0;
            const refresh=renderer(out,async sign=>{
                logo.replaceChildren();
                const params={result:entry.id,offset,limit:35,q:search.value.trim(),sort:sort.value,
                    order:order.value,category:category.value,fdr:entry.supports_fdr?fdr.value:null};
                const data=await read('enrichment',params,sign);
                const nav=resultNav('enrichment',params,offset,data.rows.length,data.total,v=>{offset=v;refresh();});
                if(view.value==='summary') {
                    const figures=annotatedSummary(data);
                    return figures.length?[note('Distributions include all annotated peaks in this library.'),...figures]:[feedback('No distribution was archived for this result.')];
                }
                if(!data.rows.length) return [nav,feedback('No matching records for these filters.')];
                if(view.value==='table') {
                    const currentLogo=el('div');logo.replaceChildren(currentLogo);
                    return [nav,resultTable(kind,entry,data,currentLogo,subtask.signal)];
                }
                const rowLabel=r=>kind==='pathway' && hasMsigdbSource(r) ? r.term.replaceAll('_',' ') :
                    String(r.description||r.tf||r.term||r.motif);
                const score=r=>r.neg_log10_adj_p ?? (Number.isFinite(r.fdr)&&r.fdr>=0?-Math.log10(Math.max(1e-300,r.fdr)):null);
                return [nav,bars(data.rows,rowLabel,score,labels[kind]+' · current page','−log₁₀ adjusted P',view.value)];
            },subtask.signal);
            filter.onsubmit=e=>{e.preventDefault();offset=0;refresh();};
            view.onchange=()=>{if(filter.reportValidity()) refresh();};refresh();
        }
        signal.addEventListener('abort',()=>subtask?.abort(),{once:true});
        if (embedded && kind==='pathway') {
            embedded.selection.addEventListener('model',event=>{
                if (keys.includes(event.detail) && event.detail!==key.value) {
                    key.value=event.detail;
                    versions();
                }
            },{signal});
            if (linked && !keys.includes(linked)) {
                key.selectedIndex=-1;
                output.append(feedback('No pathway analysis matches the linked model. Select another study comparison.'));
                key.disabled=false;
                key.onchange=versions;file.onchange=show;
                return;
            }
        }
        key.onchange=versions;file.onchange=show;versions();
    }
    for (const k of ['annotation','motif','pathway']) panels[k]=signal=>enrichment(k,signal);

    function curves(data,title='TSS signal profile',axis='Distance from TSS (bp)',formatX=undefined) {
        const limits=extents(data.series.flatMap(s=>s.values));
        const s=figure(650,330,title);
        const {x,y}=axes(s,extents(data.positions),limits,axis,data.unit,650,330,formatX);
        const legend=el('ul',null,'ds-legend');
        const colors=['#227a91','#946334','#674a8f','#357653','#a0465c','#425d9d'];
        data.series.forEach((series,i)=>{
            const color=colors[i%colors.length];let commands='',fresh=true;
            series.values.forEach((v,j)=>{
                if(!Number.isFinite(v)){fresh=true;return;}
                commands+=(fresh?'M':'L')+x(data.positions[j])+' '+y(v)+' ';fresh=false;
            });
            const line=svg('path',{d:commands,stroke:color,'stroke-width':2,fill:'none'});
            line.append(svg('title',{},series.name));s.append(line);
            const li=el('li',series.name);li.style.borderLeft='4px solid '+color;legend.append(li);
        });
        const wrap=el('div');wrap.append(exported(s,title),legend);return wrap;
    }
    panels.profile=signal=>{
        const entries=selected(catalog.profiles);
        const sources=embedded ? entries.filter(r=>r.library===sampleLibrary) : entries;
        if(!sources.length) return body.append(feedback('No precomputed TSS profile for this '+(embedded?'library.':'study.')));
        if (embedded) body.append(scope('Selected library · '+sampleLibrary));
        const targets=unique(entries.map(r=>r.target));
        const mark=choose([['','All modifications'],...targets]),library=choose([]),compare=choose([]);
        compare.multiple=true;compare.size=3;
        const genes=searchBox('Gene symbols or stable IDs, comma-separated');genes.maxLength=500;
        const set=choose([['all','All genes'],['coding','Protein-coding genes']]);
        const windows=['3000','2000','1000','500','0'];
        const upstream=choose(windows),downstream=choose(windows);
        const view=choose([['curve','Signal profile'],['heat','Heatmap']]);
        const form=el('form',null,'ds-controls'),go=el('button','Show profile');go.type='submit';
        if(targets.length) form.append(control('Histone modification',mark));
        const comparisons=el('details');comparisons.className='ds-compare';
        comparisons.append(el('summary','Compare libraries'),control('Additional libraries (up to 5)',compare));
        form.append(control('Source library',library),control('Gene set',set),control('Custom genes',genes),
            control('Upstream (bp)',upstream),control('Downstream (bp)',downstream),control('View',view),comparisons,go);
        const out=el('div');body.append(form,out);
        function fillCompare() {
            const first=entries.find(r=>r.library===library.value);
            const options=entries.filter(r=>r.library!==first.library && r.build===first.build && r.unit===first.unit);
            compare.replaceChildren(...options.map(r=>new Option(r.library+(r.target?' · '+r.target:''),r.library)));
            comparisons.hidden=options.length===0;
        }
        function fillLibrary() {
            const options=sources.filter(r=>!mark.value||r.target===mark.value);
            library.replaceChildren(...options.map(r=>new Option(r.library+(r.target?' · '+r.target:''),r.library)));
            if (embedded) library.disabled=true;
            fillCompare();
        }
        fillLibrary();
        const refresh=renderer(out,async sign=>{
            const before=Number(upstream.value),after=Number(downstream.value);
            if(!before && !after) throw Error('Select a nonzero upstream or downstream window.');
            const libraries=[library.value,...Array.from(compare.selectedOptions,o=>o.value)];
            if(libraries.length>6) throw Error('Compare up to six libraries at once.');
            if(libraries.length>1 && genes.value.split(',').map(x=>x.trim()).filter(Boolean).length>1)
                throw Error('For a library comparison, use one gene or an aggregate gene set.');
            const reports=[];
            for(const id of libraries){
                const data=await read('profile',{library:id,genes:genes.value.trim(),grid:view.value,
                    window:Math.max(before,after),set:set.value},sign);
                const keep=data.positions.map((v,i)=>v>=-before && v<=after ? i : -1).filter(i=>i>=0);
                data.positions=keep.map(i=>data.positions[i]);
                data.series=data.series.map(r=>({...r,values:keep.map(i=>r.values[i])}));
                reports.push(data);
            }
            const first=reports[0],nodes=[datasetMetadata(first)];
            const groups=new Map();
            for(const report of reports) {
                if(report.unmatched?.length) nodes.push(note(report.library+' · unmatched genes: '+report.unmatched.join(', ')));
                if(!report.series?.length) continue;
                const k=report.target||module;
                if (!groups.has(k)) groups.set(k,[]);
                for (const series of report.series) {
                    groups.get(k).push({...series,name:libraries.length>1 ? report.library+' · '+series.name : series.name});
                }
            }
            if(!groups.size) return [...nodes,feedback('No matching signal values.')];
            if(groups.size>1) nodes.push(note('Each modification is shown on its own scale. Absolute signal depends on the antibody and assay.'));
            for(const [group,series] of groups) {
                const data={...first,series};
                if(groups.size>1) nodes.push(el('h3',group));
                nodes.push(view.value==='heat'?heatmap(series.map(s=>s.name),data.positions,series.map(s=>s.values),'TSS signal heatmap',data.unit):curves(data));
                const rows=data.positions.map((pos,i)=>Object.fromEntries([['position',pos],...series.map((s,j)=>['s'+j,s.values[i]])]));
                const details=el('details');details.append(el('summary','Inspect signal values'),grid([['position','Position (bp)'],...series.map((s,j)=>['s'+j,s.name])],rows));nodes.push(details);
            }
            return nodes;
        },signal);
        mark.onchange=()=>{fillLibrary();refresh();};
        library.onchange=()=>{fillCompare();refresh();};
        form.onsubmit=e=>{e.preventDefault();refresh();};refresh();
    };


    function cellScatter(report, label=report.symbol+' activity by cell') {
        const points=report.points.filter(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)&&Number.isFinite(p.value));
        if(!points.length) return feedback('No matching cell coordinates and activity scores for this gene.');
        const s=figure(650,330,label);
        const {x,y}=axes(s,extents(points.map(p=>p.x)),extents(points.map(p=>p.y)),'UMAP 1','UMAP 2');
        const max=Math.max(...points.map(p=>p.value),0);
        for(const p of points) {
            const strength=max>0 ? Math.max(0,Math.min(1,p.value/max)) : 0;
            const rgb=[195-173*strength,211-113*strength,220-91*strength].map(Math.round).join(',');
            const dot=svg('circle',{cx:x(p.x),cy:y(p.y),r:2.7,fill:'rgb('+rgb+')',opacity:.75});
            dot.append(svg('title',{},[p.cell_id,'Cluster '+p.cluster,p.label,p.evidence,fmt(p.value)+' '+report.unit].filter(Boolean).join(' · ')));
            s.append(dot);
        }
        const wrap=el('div');wrap.append(exported(s,label),
            note(fmt(points.length)+' displayed of '+fmt(report.total_cells)+' cells. Light to dark: 0–'+fmt(max)+' '+report.unit+'.'));
        return wrap;
    }
    function violins(report) {
        const groups=report.clusters.filter(c=>c.density?.length);
        if(!groups.length) return feedback('No cluster-level activity distribution was returned.');
        const width=Math.max(650,groups.length*44+100),height=330;
        const s=figure(width,height,report.symbol+' activity by cluster');
        const [min,max]=extents(groups.flatMap(g=>g.density.map(b=>b.value)));
        const y=v=>245-(v-min)/(max-min)*217;
        const step=(width-110)/groups.length;
        for(let i=0;i<=4;i++){
            const v=min+i*(max-min)/4;
            s.append(svg('line',{x1:66,x2:width-22,y1:y(v),y2:y(v),stroke:'#e0e5e9'}),
                svg('text',{x:60,y:y(v)+4,'text-anchor':'end'},fmt(v)));
        }
        groups.forEach((g,i)=>{
            const center=76+(i+.5)*step;
            const bins=g.density.filter(v=>Number.isFinite(v.value)&&Number.isFinite(v.count));
            const topCount=Math.max(1,...bins.map(b=>b.count));
            const side=(b,sign)=>(center+sign*b.count/topCount*step*.42)+','+y(b.value);
            const polygon=svg('polygon',{points:[...bins.map(b=>side(b,-1)),...bins.slice().reverse().map(b=>side(b,1))].join(' '),fill:'#7daaba',stroke:'#477889'});
            polygon.append(svg('title',{},'Cluster '+g.cluster+' · n='+fmt(g.n)+' · median '+fmt(g.median)));
            s.append(polygon,svg('text',{x:center,y:268,'text-anchor':'middle'},g.cluster));
            if(Number.isFinite(g.median)) s.append(svg('line',{x1:center-4,x2:center+4,y1:y(g.median),y2:y(g.median),stroke:'#152d3a','stroke-width':2}));
        });
        s.append(svg('text',{x:76,y:302},'Cluster · '+report.unit));
        return exported(s,report.symbol+' activity by cluster');
    }
    function cellAnalysis(kind,signal) {
        const entries=selected(catalog.cell_libraries).filter(r=>!embedded || r.library===sampleLibrary);
        if(!entries.length) return body.append(feedback('No verified single-nucleus result was staged for this '+(embedded?'library.':'study.')));
        if (embedded) body.append(scope('Selected library · '+sampleLibrary));
        const meta=review?.libraries[sampleLibrary];
        if(meta?.study===study.value && meta.version===entries[0].version) {
            if(meta.old_peaks) body.append(note('This analysis uses '+fmt(meta.peaks)+' re-called peaks from retained nuclei. The original track contains '+fmt(meta.old_peaks)+' peaks. Use coordinates to compare peak sets.'));
            if(kind==='activity') {
                const labels=el('details');
                labels.append(el('summary','Cluster and label evidence · '+fmt(meta.cells)+' nuclei'),
                    facts([['Clustered',fmt(meta.clustered)],['With coordinates',fmt(meta.coordinates)],['Author labels',fmt(meta.author)],['Paired RNA candidates',fmt(meta.paired_RNA)],['Concordant candidates',fmt(meta.concordant_candidate)],['Unresolved',fmt(meta.unresolved)],['Genes linked to peaks',fmt(meta.activity_genes_with_peaks)]]),
                    note('Clusters are library-specific. Candidate labels use paired RNA or agreement between a reference and a marker panel. Unresolved nuclei remain unclassified.'));
                body.append(labels);
            } else {
                if(meta.marker_status==='not_applicable' && entries[0].clusters.length===1)
                    return body.append(feedback('Only one eligible cluster. A cluster-versus-rest marker comparison is not applicable.'));
                body.append(note(fmt(meta.selected_cluster_peak_pairs)+' selected cluster–peak pairs across '+fmt(meta.marker_clusters)+' eligible clusters. These within-library rankings do not establish donor-level differential accessibility.'));
            }
            if(meta.ari!=null && meta.ari<.3) body.append(note('Clustering is resolution sensitive. Adjusted Rand index at resolutions 0.6 and 1.0: '+fmt(meta.ari)+'.'));
        }
        const library=choose(entries.map(e=>[e.library,e.library]));
        if (embedded) library.disabled=true;
        const output=el('div'); body.append(control('ATAC library',library),output);
        let active;
        function show() {
            active?.abort();active=new AbortController();
            const entry=entries.find(e=>e.library===library.value);
            const form=el('form',null,'ds-controls'),out=el('div');
            const submit=el('button',kind==='activity'?'Show activity':'Apply');submit.type='submit';
            output.replaceChildren(datasetMetadata(entry),form,out);
            if(kind==='activity') {
                const gene=searchBox('Gene symbol or stable ID');
                gene.required=true;
                gene.value=new URL(location.href).searchParams.get('gene')?.trim() || '';
                const view=choose([['umap','UMAP feature plot'],['violin','Cluster violin plot'],['heatmap','Cluster mean heatmap'],['table','Cluster summary']]);
                form.append(control('Genes (up to 6, comma-separated)',gene),control('View',view),submit);
                out.append(feedback('Enter genes to query the archived activity matrix.'));
                const refresh=renderer(out,async sign=>{
                    const names=Array.from(new Set(gene.value.split(',').map(v=>v.trim()).filter(Boolean)));
                    if(!names.length || names.length>6) throw Error('Enter between one and six gene symbols or stable IDs.');
                    if(view.value!=='heatmap' && names.length>1) throw Error('Use the cluster heatmap for multiple genes.');
                    const reports=[];
                    for (const name of names) reports.push(await read('activity',{library:entry.library,gene:name},sign));
                    const r=reports[0],nodes=[note(r.method||''),facts([['Linked peaks',r.linked_peaks],['Unit',r.unit],['Scope',r.status]])];
                    const unmeasured=reports.filter(item=>item.linked_peaks===0);
                    if(unmeasured.length) nodes.push(feedback('No overlapping peaks for '+unmeasured.map(item=>item.symbol||item.gene).join(', ')+'. A missing score does not imply zero accessibility.'));
                    if(unmeasured.length===reports.length) return nodes;
                    if(view.value==='umap') nodes.push(cellScatter(r));
                    if(view.value==='violin') nodes.push(violins(r));
                    if(view.value==='table') nodes.push(grid([['cluster','Cluster'],['n','Nuclei'],['mean','Mean score'],['median','Median'],['fraction','Fraction detected']],r.clusters));
                    if(view.value==='heatmap'){
                        const groups=r.clusters.map(c=>c.cluster);
                        nodes.push(heatmap(reports.map(v=>v.symbol||v.gene),groups,reports.map(item=>groups.map(c=>item.clusters.find(g=>g.cluster===c)?.mean??null)),'Cluster mean gene activity',r.unit));
                    }
                    return nodes;
                },active.signal);
                form.onsubmit=e=>{e.preventDefault();refresh();};
                if(gene.value) refresh();
            } else {
                const cluster=choose(entry.clusters.map(String)),fdr=numberInput(.05,0,1,'any'),effect=numberInput(0,0,1,'any');
                const scope=choose([['0','Archived marker selection'],['1','All tested peaks']]);
                const view=choose([['table','Ranked peaks'],['heatmap','Cluster detection heatmap']]);
                form.append(control('Library cluster',cluster),control('Peak set',scope),control('Maximum BH FDR',fdr),
                    control('Minimum difference in detection fraction',effect),control('View',view),submit);
                let offset=0;
                const refresh=renderer(out,async sign=>{
                    const params={library:entry.library,cluster:cluster.value,fdr:fdr.value,min_effect:effect.value,all:scope.value,offset,limit:40};
                    const report=await read('marker_view',params,sign);
                    if(report.reason) return [note(report.method||''),feedback('Marker comparison unavailable · '+report.reason.replaceAll('_',' '))];
                    const nav=resultNav('markers',params,offset,report.rows.length,report.total,v=>{offset=v;refresh();});
                    if(!report.rows.length) return [nav,feedback('No marker peak passes the selected thresholds.')];
                    const source=note(report.method+' Nearest-gene annotations describe genomic proximity. Cluster numbers refer to this library.');
                    if(view.value==='heatmap') {
                        return [source,nav,heatmap(report.rows.map(r=>r.chrom+':'+r.start+'-'+r.end),report.clusters.map(c=>'C'+c),
                            report.values,'Marker detection by library cluster',report.unit,[0,1])];
                    }
                    const cols=report.columns.map(c=>[c,columnNames[c]||c.replaceAll('_',' ')]);
                    cols.push(['feature','Genomic feature'],['gene','Nearest gene'],['distance_tss','Distance to TSS (bp)'],['browser','Genome browser'],['umap','Cell feature plot']);
                    const detail=el('div');let current;
                    const feature=renderer(detail,async active=>{
                        const r=await read('marker_view',{view:'feature',library:entry.library,peak_row:current},active);
                        return r.reason?[feedback(r.reason)]:[datasetMetadata(r),facts([['Nuclei with counts',r.detected_cells]]),cellScatter(r,r.symbol+' peak counts by cell')];
                    },sign);
                    const render={browser:r=>browserLink({dataset_id:report.dataset_id,version:entry.version},{...r,chr:r.chrom}),
                        umap:r=>action('View peak UMAP',()=>{current=r.peak_row;feature();detail.scrollIntoView({block:'nearest'});})};
                    return [source,nav,grid(cols,report.rows,render),detail];
                },active.signal);
                view.onchange=()=>{offset=0;refresh();};
                form.onsubmit=e=>{e.preventDefault();offset=0;refresh();};
                if(cluster.options.length) refresh(); else out.append(feedback('No cluster passed the comparison requirements in this library.'));
            }
        }
        signal.addEventListener('abort',()=>active?.abort(),{once:true});
        library.onchange=show;show();
    }
    if(module==='ATAC') {
        panels.activity=signal=>cellAnalysis('activity',signal);
        panels.markers=signal=>cellAnalysis('markers',signal);
    }


    function rerender() {
        task?.abort(); task=new AbortController();
        const tab=activeTab;
        for (const b of tabs.querySelectorAll('button')) b.setAttribute('aria-pressed',String(b.dataset.tab===tab));
        body.replaceChildren(el('h2', labels[tab]));
        panels[tab](task.signal);
    }
    function overlapFigure(data,kind) {
        const n=data.sets.length, values=data.intersections;
        if(kind==='venn'){
            if(n>3) return feedback('Venn diagrams support two or three peak sets. For four sets, choose UpSet.');
            const s=figure(540,300,'Peak coverage Venn diagram');
            const circles=n===2?[[220,128],[320,128]]:[[220,105],[315,105],[268,183]];
            for(const [i,[x,y]] of circles.entries()){
                s.append(svg('circle',{cx:x,cy:y,r:85,fill:['#80a5bd','#c28881','#a4b89d'][i],'fill-opacity':.22,stroke:'#647986'}),
                    svg('text',{x,y:i===2?y+73:y-62,'text-anchor':'middle'},'Set '+(i+1)));
            }
            const pts=n===2?[[178,130],[362,130],[270,130]]:[[171,92],[369,92],[268,65],[268,231],[210,169],[327,169],[267,132]];
            for(const row of values){
                const [x,y]=pts[row.mask-1];
                s.append(svg('text',{x,y,'text-anchor':'middle','font-weight':600},fmt(row.bp)));
            }
            s.append(svg('text',{x:270,y:290,'text-anchor':'middle'},'Exact covered bases · circle areas are schematic'));
            return exported(s,'Peak coverage Venn diagram');
        }
        const rows=values.slice().sort((a,b)=>b.bp-a.bp),left=78,dx=62,baseline=143;
        const w=Math.max(390,left+rows.length*dx+16),h=baseline+n*26+66;
        const s=figure(w,h,'Peak coverage UpSet plot'),max=Math.max(1,...rows.map(r=>r.bp));
        s.append(svg('text',{x:14,y:16},'Covered bases'));
        for (const [i,row] of rows.entries()) {
            const x=left+i*dx+dx/2,bar=99*row.bp/max;
            const rect=svg('rect',{x:x-12,y:baseline-bar,width:24,height:bar,fill:'#327faf'});
            rect.append(svg('title',{},row.sets.join(' & ')+' · '+fmt(row.bp)+' bp'));s.append(rect);
            s.append(svg('text',{x,y:baseline-bar-6,'font-size':9,'text-anchor':'middle'},fmt(row.bp)));
            const y=set=>baseline+30+(set-1)*26;
            s.append(svg('line',{x1:x,x2:x,y1:y(row.sets[0]),y2:y(row.sets[row.sets.length-1]),stroke:'#254d6a','stroke-width':2}));
            for(let j=1;j<=n;j++) s.append(svg('circle',{cx:x,cy:y(j),r:5.5,fill:row.sets.includes(j)?'#254d6a':'#e2e8ec'}));
        }
        for(let j=1;j<=n;j++) s.append(svg('text',{x:left-8,y:baseline+34+(j-1)*26,'text-anchor':'end'},'Set '+j));
        return exported(s,'Peak coverage UpSet plot');
    }
    if(module==='Histone') {
        labels.overlap='Peak-set overlap';
        panels.overlap=signal=>{
            const entries=catalog.overlap||[],inside=selected(entries);
            if(!inside.length) return body.append(feedback('No verified peak calls for this study.'));
            const title=r=>r.libraries.join('+')+' · '+r.target+' · '+r.conditions.join(', ');
            const primary=choose(inside.map(r=>[r.id,title(r)])),scope=choose([['study','Same study'],['all','All studies with this assembly']]),other=choose([]);
            other.multiple=true;other.size=4;
            const view=choose([['upset','UpSet plot'],['venn','Venn diagram (2–3 sets)'],['jaccard','Jaccard matrix'],['table','Genomic intervals']]);
            const mask=choose([['0','All intersections']]);
            const go=el('button','Compare');go.type='submit';
            const form=el('form',null,'ds-controls');
            form.append(control('Primary peak set',primary),control('Comparison scope',scope),control('Comparison peak sets (select 1–3)',other),
                control('View',view),control('Exact membership',mask),go);
            const out=el('div');
            body.append(form,out);
            let offset=0;
            const ids=()=>[primary.value,...Array.from(other.selectedOptions,o=>o.value)];
            function masks(){
                const list=ids();
                mask.replaceChildren(new Option('All intersections','0'));
                if(list.length>4) return;
                for(let i=1;i<2**list.length;i++) {
                    const parts=list.map((_,j)=>i&(1<<j)?String(j+1):'').filter(Boolean);
                    mask.add(new Option('Set '+parts.join(' & '),i));
                }
            }
            const refresh=renderer(out,async sign=>{
                const chosen=ids();
                if(chosen.length<2 || chosen.length>4) return [feedback('Select one to three comparison peak sets.')];
                const p={sets:chosen.join(','),limit:40,offset,mask:mask.value},report=await read('overlap',p,sign);
                const sets=report.sets.map(s=>({...entries.find(e=>e.id===s.id),...s}));
                const methods=el('details');methods.append(el('summary','Methods and peak-set provenance'),note(report.method));
                for(const s of sets) methods.append(el('h4','Set '+s.index+' · '+title(s)),datasetMetadata(s));
                const nodes=[note(report.assembly+' · genome-wide called peaks'),methods,grid([['index','Set'],['libraries','Libraries'],['study','Study'],['target','Target'],
                    ['peaks','Native peak records'],['shared_peaks','Shared peak records'],['unique_peaks','Unique peak records'],['covered_bp','Covered bp']],sets,{libraries:r=>r.libraries.join(', ')})];
                if(view.value==='upset'||view.value==='venn') nodes.push(overlapFigure(report,view.value));
                if(view.value==='jaccard'){
                    const names=sets.map(s=>'Set '+s.index);
                    nodes.push(heatmap(names,names,report.jaccard,'Base-pair Jaccard similarity','shared bp / union bp',[0,1]));
                }
                if(view.value==='table') {
                    const link=r=>{
                        const key=r.experiment_ids.split(',')[0];
                        const to=new URL(location.pathname,location.origin);
                        to.search=new URLSearchParams({dataset:key,chrom:r.chrom,start:r.start,end:r.end});
                        to.hash='genome';return anchor('View interval',to);
                    };
                    nodes.push(resultNav('overlap',p,offset,report.rows.length,report.total,v=>{offset=v;refresh();}),
                        report.rows.length?grid([['chrom','Chromosome'],['start','Start'],['end','End'],['bp','bp'],['membership','Exclusive membership'],
                            ['browser','Genome browser']],report.rows,{browser:link}):feedback('No covered span has this exact membership.'));
                }
                return nodes;
            },signal);
            function fill(){
                const ref=entries.find(r=>r.id===primary.value);
                const options=(scope.value==='study'?inside:entries).filter(r=>r.id!==ref.id&&r.assembly===ref.assembly);
                other.replaceChildren(...options.map(r=>new Option((scope.value==='all'?r.study+' · ':'')+title(r),r.id)));
                if(options.length) other.options[0].selected=true;
                masks();offset=0;refresh();
            }
            primary.onchange=scope.onchange=fill;
            other.onchange=()=>{masks();offset=0;};
            view.onchange=()=>{mask.disabled=view.value!=='table';offset=0;refresh();};
            mask.onchange=()=>{offset=0;refresh();};
            form.onsubmit=e=>{e.preventDefault();offset=0;refresh();};
            mask.disabled=true;fill();
        };
    }
    if(module==='Histone') {
        labels.regions='TES, gene body & regions';
        panels.regions=signal=>{
            const entries=selected(catalog.histone_regions||[]);
            if(!entries.length) return body.append(feedback('No verified regional signal profiles are available for this study.'));
            const marks=choose([['','All modifications'],...unique(entries.map(r=>r.target))]),lib=choose([]),comparison=choose([]);
            const mode=choose([['tes','Transcription end site (TES)'],['body','Scaled gene body'],['region','Genomic interval']]);
            const gene=searchBox('Gene symbols or IDs, comma-separated'),locus=searchBox('chr:start-end'),window=choose(['3000','2000','1000']);
            const view=choose([['curve','Aggregate signal profile'],['heatmap','Heatmap']]);
            const form=el('form',null,'ds-controls'),submit=el('button','Show signal');submit.type='submit';
            const regionField=control('Interval (1-based inclusive)',locus),genesField=control('Genes',gene),windowField=control('TES window (bp)',window);
            form.append(control('Histone modification',marks),control('Sample',lib),control('Compare with',comparison),control('Alignment',mode),
                genesField,regionField,windowField,control('View',view),submit);
            const out=el('div'),examples=el('details');
            body.append(form,examples,out);
            function fillSources(){
                const row=entries.find(r=>r.library===lib.value);
                comparison.replaceChildren(new Option('None',''),...entries.filter(r=>r.library!==row.library && r.build===row.build && r.assay===row.assay)
                    .map(r=>new Option(r.library+' · '+r.target,r.library)));
                const known=row.genes||[],first=known[0];
                gene.value='';
                if(first) locus.value=first.chrom+':'+first.window_start+'-'+Math.min(first.window_end,first.window_start+1999);else locus.value='';
                examples.replaceChildren(el('summary','Available gene models and profiled windows'),
                    grid([['symbol','Gene'],['id','Stable ID'],['chrom','Chromosome'],['start','Gene start'],['end','Gene end'],['strand','Strand'],
                        ['window_start','Profiled start'],['window_end','Profiled end']],known));
            }
            function fillLibraries(){
                lib.replaceChildren(...entries.filter(r=>!marks.value || r.target===marks.value)
                    .map(r=>new Option(r.library+' · '+r.target,r.library)));
                fillSources();
            }
            fillLibraries();
            function fields(){
                regionField.hidden=mode.value!=='region';genesField.hidden=mode.value==='region';windowField.hidden=mode.value!=='tes';
            }
            fields();
            const refresh=renderer(out,async sign=>{
                const params={library:lib.value,compare:comparison.value||null,mode:mode.value,genes:mode.value==='region'?null:gene.value.trim(),
                    locus:mode.value==='region'?locus.value.trim():null,window:mode.value==='tes'?window.value:null};
                const data=await read('histone-regions',params,sign);
                const titles={tes:'TES signal',body:'Gene-body signal',region:'Regional signal'},title=titles[mode.value];
                const nodes=(data.limitations||[]).map(note);
                nodes.push(anchor('Download selected signal TSV',api('histone-regions',{...params,format:'tsv'})));
                const groups=new Map();
                for(const series of data.series) {
                    if(!groups.has(series.target)) groups.set(series.target,[]);
                    groups.get(series.target).push(series);
                }
                for(const [mark,series] of groups) {
                    nodes.push(el('h3',mark));
                    for(const item of series) nodes.push(datasetMetadata({...item,scope:item.library,status:'HOLD'}));
                    if(view.value==='heatmap'){
                        const rows=series.flatMap(s=>(s.genes||[]).map(g=>({name:s.library+' · '+(g.symbol||g.id),values:g.values})));
                        const displayed=rows.length?rows:series.map(s=>({name:s.library,values:s.mean}));
                        nodes.push(heatmap(displayed.map(r=>r.name),data.labels,displayed.map(r=>r.values),title+' heatmap',data.unit));
                    } else {
                        const ticks=data.labels;
                        const chart={unit:data.unit,positions:ticks.map((_,i)=>i),series:series.map(s=>({name:s.library,values:s.mean}))};
                        nodes.push(curves(chart,title+' profile',mode.value==='body'?'Relative gene-body position':
                            mode.value==='tes'?'Strand-aligned distance from TES':'Start of genomic bin (1-based, bp)',i=>{
                                const tick=ticks[Math.max(0,Math.min(ticks.length-1,Math.round(i)))];
                                return mode.value==='region'?String(tick).split(':').pop().split('-')[0]:tick;
                            }));
                    }
                }
                return nodes;
            },signal);
            marks.onchange=()=>{fillLibraries();refresh();};lib.onchange=()=>{fillSources();refresh();};
            mode.onchange=()=>{fields();refresh();};view.onchange=refresh;form.onsubmit=e=>{e.preventDefault();refresh();};
            refresh();
        };
    }
    if(module==='ATAC') {
        labels.paired='Paired RNA and ATAC';
        panels.paired=signal=>{
            const pilot=catalog.paired_links;
            if(!pilot || pilot.study!==study.value) {
                body.append(feedback('No paired donor-level association test is available for this study.'));
                if(pilot?.study && !embedded) {
                    const href=new URL(location.href);href.searchParams.set('study',pilot.study);href.searchParams.set('tab','paired');
                    body.append(anchor('Open '+pilot.study+' paired RNA and ATAC analysis',href));
                }
                return;
            }
            if (embedded) body.append(scope('Study comparison · '+study.value));
            const choices=(pilot.genes||[]).map(g=>typeof g==='string'?g:g.symbol);
            const gene=choose([['','All tested genes'],...choices]),fdr=numberInput(1,0,1,'any');
            const sort=choose([['fdr','FDR'],['p','P value'],['rho','Rank correlation'],['distance_tss','Distance to TSS']]);
            const order=choose([['asc','Ascending'],['desc','Descending']]);
            const form=el('form',null,'ds-controls'),submit=el('button','Apply');submit.type='submit';
            form.append(control('Gene',gene),control('Maximum FDR',fdr),control('Sort by',sort),control('Order',order),submit);
            const out=el('div');
            body.append(note('Whole-skin donor pseudobulk RNA and ATAC measurements. The association estimates describe covariation across donors.'),
                datasetMetadata(pilot),facts([['Donors',pilot.donors],['Cis window (bp)',pilot.window_bp],['Permutations',pilot.permutations],
                    ['Tested pairs',pilot.region_count],['Design',pilot.design],['Pairs with FDR < 0.05',pilot.significant]]),form,out);
            let offset=0;
            const refresh=renderer(out,async sign=>{
                const params={gene:gene.value||null,sort:sort.value,order:order.value,fdr:fdr.value,offset,limit:35};
                const result=await read('paired-links',params,sign);
                const nav=resultNav('paired-links',params,offset,result.rows.length,result.total,v=>{offset=v;refresh();});
                if(!result.rows.length) return [nav,feedback('No measured gene–region pair passes the selected filters.')];
                const detail=el('div',null,'ds-paired-detail');
                let current;
                const selectedPair=renderer(detail,async active=>{
                    const pair=current;
                    const v=await read('paired-links',{gene:pair.gene,region:pair.region,limit:1},active);
                    if (!v.donor_values?.length) return [feedback('Paired per-donor measurements are unavailable for this result.')];
                    return [donorPlot(pair,v)];
                },sign);
                const columns=[['gene','Gene'],['region','cCRE ID'],['chr','Chromosome'],['start','Start'],['end','End'],['distance_tss','Distance to TSS (bp)'],
                    ['donors','Donors'],['rho','Condition-adjusted ρ'],['p','P value'],['fdr','FDR'],['loo_min','Leave-one-donor-out min ρ'],['loo_max','Max ρ'],['direction','Direction']];
                if (publicAggregate()) return [nav,grid(columns,result.rows)];
                columns.splice(2,0,['plot','Donor data']);
                return [nav,detail,grid(columns,result.rows,{plot:r=>action('View donor plot',()=>{
                    current=r;
                    selectedPair();
                    detail.scrollIntoView({block:'start'});
                })})];
            },signal);
            form.onsubmit=e=>{e.preventDefault();offset=0;refresh();};refresh();
        };
    }
    if (!embedded) window.addEventListener('pagehide',e=>{if(!e.persisted) task?.abort();});
    async function start() {
        body.replaceChildren(feedback('Reading the archive catalog…'));
        try {
            if(embedded) [catalog,review]=await Promise.all([embedded.sharedCatalog(),embedded.sharedReview()]);
            else catalog=await read('catalog');
            if (embedded?.signal.aborted) return;
            if (catalog.module!==module || !Array.isArray(catalog.contrasts)) throw Error('Catalog does not match the requested assay.');
            if (embedded) {
                study={value:embedded.record.study};
                sampleLibrary=currentLibrary(embedded.record,embedded.specimen);
                body.replaceChildren();
                panels[embedded.tab](embedded.signal);
                return;
            }
            const declared=(catalog.studies||[]).map(r=>typeof r==='string'?r:r.study);
            const choices=unique([...declared,...catalog.contrasts.map(r=>r.study),
                ...(catalog.overlap||[]).map(r=>r.study),...(catalog.enrichment||[]).map(r=>r.study),...(catalog.profiles||[]).map(r=>r.study),...(catalog.cell_libraries||[]).map(r=>r.study)]);
            if(!choices.length) return body.replaceChildren(feedback('No accessible downstream results in this release.'));
            const asked=url.searchParams.get('study');
            if(asked && !choices.includes(asked)) choices.unshift(asked);
            study=choose(choices,asked||catalog.contrasts.find(r=>r.status==='exploratory')?.study);
            selection.replaceChildren(control('Study',study));
            activeTab=url.searchParams.get('tab');
            if(!Object.hasOwn(panels,activeTab)) activeTab='differential';
            for(const [tab,text] of Object.entries(labels)){
                const b=action(text,()=>{activeTab=tab;sync({study:study.value,tab});rerender();});
                b.dataset.tab=tab;tabs.append(b);
            }
            study.onchange=()=>{sync({study:study.value,contrast:null,tab:activeTab});rerender();};
            rerender();
        } catch(e) {if (!embedded?.signal.aborted) body.replaceChildren(message(e),action('Retry',start));}
    }
    start();
})();
