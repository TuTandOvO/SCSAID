// One assembly, one 0-based half-open interval. No liftover, pooling or inference.
(() => {
    'use strict';
    const endpoint='/assays/methylation/?analysis=landscape';
    const {libraries,sizes,comparisons}=window.epigenomicsTracks;
    const builds={GRCh38:'hg38',GRCm38:'mm10'};
    const maxSpan=200000, minCpGDepth=5;
    const palette={higher:'#a34323',lower:'#245da0',methyl:'#17796e',histone:'#4178a7'};
    const labels={
        dorsal_Old_Young:'Dorsal skin · old vs young',
        dorsal_Dox_Old:'Dorsal skin · old + OSKM vs old',
        tail_Old_Young:'Tail epidermis · old vs young'
    };
    const fmt=x=>x.toLocaleString('en-US',{maximumSignificantDigits:5});
    const key=r=>r.chrom+':'+r.start+'-'+r.end;
    const valid=(test,message='The archive returned inconsistent data.')=>{if(!test)throw Error(message);};
    const node=(tag,text,cls)=>{
        const n=document.createElement(tag);
        if(text!=null)n.textContent=text;
        if(cls)n.className=cls;
        return n;
    };
    function button(label,fn){
        const b=node('button',label);b.type='button';b.onclick=fn;return b;
    }
    function anchor(title,url){
        const a=node('a',title);a.href=url;return a;
    }
    function field(label,input){
        const n=node('label',label);
        input.setAttribute('aria-label',label);n.append(input);return n;
    }
    function options(el,entries,prior=el.value){
        el.replaceChildren(...entries.map(([k,label])=>new Option(label,k)));
        if(entries.some(([k])=>k===prior))el.value=prior;
    }
    function entry(){
        const a=anchor('Epigenomics Landscape',endpoint);
        a.className='epi-entry';return a;
    }
    function link(a,sample,assembly,region,gene='',peer=''){
        const url=new URL(endpoint,location.origin);
        url.searchParams.set('assembly',assembly);
        const tracks=[],omitted=[];
        for(const id of new Set([sample,peer].filter(Boolean))){
            const info=Object.hasOwn(libraries,id) && libraries[id];
            if(!info || info.assembly!==assembly)omitted.push(id+' unavailable on '+assembly);
            else if(info.excluded)omitted.push(id+' excluded ('+info.excluded.replaceAll('_',' ')+')');
            else tracks.push(id);
        }
        // An explicit empty selection prevents the demo libraries replacing a held sample.
        if(sample||peer)url.searchParams.set('tracks',tracks.join(','));
        const label=[!tracks.length && omitted.length?'Choose other libraries':'Compare across studies'];
        if(region && region.end-region.start>maxSpan){
            const midpoint=Math.floor((region.start+region.end)/2);
            url.searchParams.set('locus',region.chrom+':'+(midpoint-maxSpan/2)+'-'+(midpoint+maxSpan/2));
            label.push('central 200 kb');
        }else if(region)url.searchParams.set('locus',key(region));
        if(gene)url.searchParams.set('gene',gene);
        a.textContent=label.concat(omitted).join(' · ');
        a.href=url.href;
        a.title='Open Epigenomics Landscape';
    }
    function geneRegion(assembly,gene,mode){
        const promoter=mode==='promoter',chrom=gene.chrom;
        let start=promoter?gene.promoterStart0:Math.max(0,gene.start0-2000);
        let end=Math.min(sizes[assembly][chrom],promoter?gene.promoterEnd0:gene.end0+2000);
        const partial=end-start>maxSpan;
        // Match the WGBS detail view. A long gene opens at its transcription start.
        if(partial){
            if(gene.strand==='-')start=end-maxSpan;
            else end=start+maxSpan;
        }
        return {chrom,start,end,partial};
    }
    function parse(assembly,text){
        const m=/^(chr(?:\d+|X|Y)):([0-9]+)[-–]([0-9]+)$/.exec(text.trim().replaceAll(',',''));
        valid(m && +m[2]<+m[3] && +m[3]<=sizes[assembly]?.[m[1]],'Use a valid primary chromosome on '+assembly+' and 0-based coordinates.');
        valid(+m[3]-m[2]<=maxSpan,'Narrow this interval to 200 kb or less.');
        return {chrom:m[1],start:+m[2],end:+m[3]};
    }
    function shift(region,assembly,delta,factor,at=.5){
        const size=region.end-region.start;
        const span=Math.max(1,Math.min(maxSpan,Math.round(size*factor)));
        const start=Math.min(sizes[assembly][region.chrom]-span,Math.max(0,Math.round(region.start+size*delta+(size-span)*at)));
        return {chrom:region.chrom,start,end:start+span};
    }
    async function read(params,signal){
        const response=await fetch('/api/review/wgbs/analysis?'+new URLSearchParams(params),{signal});
        valid(response.ok,'Methylation records could not be retrieved.');
        return response.json();
    }
    function emptyContrast(id){
        const counts=comparisons[id];
        return counts.calls?'No screened calls in this interval':
            'No DMR calls across '+counts.tested.toLocaleString('en-US')+' tested windows';
    }
    const eligible=sample=>libraries[sample]?.contrasts||[];
    function preferred(sample,requested){
        const list=eligible(sample);
        if(list.includes(requested))return requested;
        return libraries[sample]?.member?.find(c=>comparisons[c]?.calls>0) || libraries[sample]?.member?.[0] || list[0];
    }
    async function dmrs(sample,contrast,region,signal){
        region=parse('GRCm38',key(region));
        valid(eligible(sample).includes(contrast) && libraries[sample].assembly==='GRCm38','No matching contrast for this tissue.');
        const seen=new Set(),calls=[];
        let total;
        do {
            const p=await read({sample,assembly:'mm10',view:'diff',contrast,feature:'dmr',subset:'calls',
                direction:'both',locus:key(region),q:'',offset:calls.length},signal);
            signal?.throwIfAborted();
            total??=p.total;
            valid(Number.isSafeInteger(total) && total>=0 && total<=Math.ceil((region.end-region.start)/1000)+1 &&
                p.total===total && p.total<=comparisons[contrast].calls && p.scope==='public' &&
                (p.sample==null||p.sample===sample) && (p.assembly==null||p.assembly==='mm10') &&
                (p.contrast==null||p.contrast===contrast) && p.offset===calls.length && Number.isSafeInteger(p.limit) && p.limit>0 &&
                Array.isArray(p.rows) && p.rows.length===Math.min(p.limit,total-p.offset) &&
                (total?p.state==='available':['no_calls','empty_filter'].includes(p.state)));
            for(const x of p.rows){
                valid(x.chrom===region.chrom && Number.isSafeInteger(x.start0) && x.start0>=0 && x.start0%1000===0 && x.end0===x.start0+1000 &&
                    x.end0<=sizes.GRCm38[x.chrom] && (x.contrast==null||x.contrast===contrast) &&
                    x.start0<region.end && x.end0>region.start && !seen.has(x.start0) && [true,'TRUE'].includes(x.call) &&
                    Math.abs(+x.delta)>=.1 && Math.abs(+x.delta)<=1 && x.q!=null && x.q!=='' && +x.q>=0 && +x.q<=.05);
                seen.add(x.start0);
                calls.push({chrom:x.chrom,start:x.start0,end:x.end0,delta:+x.delta,q:+x.q,
                    strict:[true,'TRUE'].includes(x.stable),gene:x.annotation?.nearest_tss_symbol||''});
            }
        }while(calls.length<total);
        return calls.sort((a,b)=>a.start-b.start);
    }
    const direction=r=>r.delta>0?'Higher':'Lower';
    const color=r=>r.delta>0?palette.higher:palette.lower;
    const describe=r=>[direction(r),key(r),'Δβ '+(r.delta>0?'+':'')+fmt(r.delta),'BH q '+fmt(r.q),
        r.strict?'Strict':'Screened',r.gene?'nearest TSS '+r.gene:''].filter(Boolean).join(' · ');
    function comparisonNote(id,sample){
        const member=libraries[sample].member.includes(id);
        return labels[id]+' · '+(member?'Library included':'Other groups in this tissue')+
            (id==='dorsal_Dox_Old'?' · Treatment and processing effects may overlap.':'');
    }
    function requestLabel(sample){
        const x=libraries[sample];
        return [x.study,sample,x.mark||x.assay,x.tissue,x.condition,x.frip<.01?'FRiP <1%':''].filter(Boolean).join(' · ');
    }
    // Match the integer, end-exclusive boundaries in histogram, including
    // uneven bins when the interval length is not a multiple of the count.
    const binIndex=(offset,n,span)=>Math.ceil((offset+1)*n/span)-1;
    function histogram(column,region,n){
        const span=region.end-region.start;
        const bins=Array.from({length:n},(_,i)=>({start:region.start+Math.floor(span*i/n),
            end:region.start+Math.floor(span*(i+1)/n),m:0,depth:0,covered:0,value:null}));
        for(const [pos,row] of column){
            const bin=bins[binIndex(pos-region.start,n,span)];
            bin.covered++;bin.m+=row.m;bin.depth+=row.depth;bin.value=bin.m/bin.depth;
        }
        return bins;
    }
    async function measure(sample,region,assembly,signal){
        const info=libraries[sample];
        valid(info?.assembly===assembly && !info.excluded,'This track is unavailable on the active assembly.');
        const bins=Math.min(160,region.end-region.start);
        if(info.assay==='WGBS'){
            const {readCpGColumn}=await import('/assets/wgbs-internal.js?v=20261220-pairs');
            const col=await readCpGColumn({sample,assembly:builds[assembly],view:'sites',locus:key(region),depth:minCpGDepth},'public',read,signal);
            return histogram(col,region,bins);
        }
        const data=await window.readChipSignal({experiment:{replicates:[sample],assembly},sample,...region,bins,signal});
        valid(data.sample===sample && data.assembly===assembly && key(data)===key(region) && data.bins.length===bins);
        return data.bins;
    }
    function draw(parent,tag,attrs,text){
        const n=document.createElementNS('http://www.w3.org/2000/svg',tag);
        for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);
        if(text!=null)n.textContent=text;
        parent.append(n);return n;
    }
    function plot(parent,title){
        const svg=draw(parent,'svg',{viewBox:'0 0 1000 70',preserveAspectRatio:'none',role:'img','aria-label':title});
        return (x,w,y,h,fill,label)=>{
            const bar=draw(svg,'rect',{x,width:w,y,height:h,fill});
            if(label)draw(bar,'title',{},label);
            return bar;
        };
    }
    // One tab stop per methylation track. Keep its selected bin visible when
    // the pointer leaves, or when another track is inspected for comparison.
    function bindCpGBins(chart,id,bins,r){
        const group=node('div'),summary=node('p','','epi-bin-readout');
        chart.replaceWith(group);
        group.append(chart,summary);
        chart.tabIndex=0;
        chart.setAttribute('role','slider');
        chart.setAttribute('aria-label',id+' CpG bin');
        chart.setAttribute('aria-valuemin','1');
        chart.setAttribute('aria-valuemax',bins.length);
        const marker=draw(chart.querySelector('svg'),'rect',{y:1,height:68,fill:'none',
            stroke:'#173f60','stroke-width':1,'vector-effect':'non-scaling-stroke',
            'pointer-events':'none','aria-hidden':'true'});
        let index=-1;
        const span=r.end-r.start;
        function inspect(i){
            i=Math.max(0,Math.min(i,bins.length-1));
            if(i===index)return;
            index=i;
            const b=bins[i];
            const coverage=b.covered+(b.covered===1?' CpG':' CpGs')+' at ≥'+minCpGDepth+'×';
            const measurement=b.depth ? 'β '+fmt(b.value)+' · '+b.m.toLocaleString('en-US')+
                (b.m===1?' methylated call / ':' methylated calls / ')+b.depth.toLocaleString('en-US')+' total calls (summed depth)' : 'No methylation estimate';
            summary.textContent=r.chrom+':'+b.start+'–'+b.end+' · '+coverage+' · '+measurement;
            chart.setAttribute('aria-valuenow',i+1);
            chart.setAttribute('aria-valuetext','Bin '+(i+1)+' of '+bins.length+' · '+summary.textContent);
            marker.setAttribute('x',1000*(b.start-r.start)/span);
            marker.setAttribute('width',1000*(b.end-b.start)/span);
        }
        chart.onkeydown=e=>{
            const keys={ArrowLeft:index-1,ArrowDown:index-1,ArrowRight:index+1,ArrowUp:index+1,
                PageDown:index-10,PageUp:index+10,Home:0,End:bins.length-1};
            if(!Object.hasOwn(keys,e.key)||e.altKey||e.metaKey||e.ctrlKey)return;
            e.preventDefault();
            inspect(keys[e.key]);
        };
        function at(clientX){
            const rect=chart.getBoundingClientRect();
            if(!rect.width)return;
            const pos=Math.max(0,Math.min(span-1,Math.floor((clientX-rect.left)*span/rect.width)));
            inspect(binIndex(pos,bins.length,span));
        }
        chart.onpointermove=e=>{if(!e.buttons && e.pointerType==='mouse')at(e.clientX);};
        inspect(bins.findIndex(b=>b.covered));
        return at;
    }
    function mount(host,url){
        document.title='Epigenomics Landscape | MultiSAID';
        const params=url.searchParams;
        const shell=node('div',null,'epi-shell');
        host.replaceChildren(shell);
        const intro=node('div',null,'epi-intro');
        intro.append(node('div','CROSS-STUDY BROWSER','epi-kicker'),node('h1','Epigenomics Landscape'),
            node('p','Compare DNA methylation and histone signals on one genomic interval.'));
        const controls=node('section',null,'epi-card'),form=node('form',null,'epi-row');
        const assembly=node('select'),query=node('input'),focus=node('select');
        const initial=params.get('assembly')||'GRCh38';
        options(assembly,[['GRCh38','Human · GRCh38'],['GRCm38','Mouse · GRCm38']],initial);
        options(focus,[['promoter','Promoter'],['gene','Gene ±2 kb']],params.get('focus'));
        query.placeholder='KRT14 or chr17:41618000-41626000';
        query.required=true;query.maxLength=110;
        query.value=params.get('locus')??params.get('gene')??'KRT14';
        const submit=node('button','View region','epi-primary');submit.type='submit';
        form.append(field('Reference',assembly),field('Gene, Ensembl ID or interval',query),field('Gene window',focus),submit);
        const pick=node('div',null,'epi-row'),assay=node('select'),study=node('select'),sample=node('select');
        const add=button('Add track',()=>select(sample.value));
        const chips=node('div',null,'epi-chips');
        const notice=node('p','','epi-status');notice.setAttribute('role','status');
        const stop=button('Cancel load',()=>cancel(true));
        const nav=node('div',null,'epi-nav'),plotHost=node('div',null,'epi-tracks');
        const browser=node('section',null,'epi-card epi-browser');
        const readout=node('output','','epi-readout');
        const share=anchor('Link to this view','#');
        const download=button('Download TSV',exportRows);
        const info=node('div',null,'epi-policy');
        info.append(node('p','Exploratory · QC hold. Each library is shown independently. Histone tracks use separate CPM scales. Gaps indicate missing measurements.'),
            node('p','WGBS shows read-weighted β at CpGs with depth ≥'+minCpGDepth+'. Higher and lower refer to the first group in each 1 kb DMR contrast. Independent studies cannot establish paired effects.'));
        const scope=node('details');
        scope.append(node('summary','Coverage and quality checks'),node('p',
            '26 WGBS libraries from 5 studies and 341 histone libraries are selectable. One low-retention library, two low-mapping libraries and five conflicting histone identities are excluded here. Low FRiP is flagged. DMR calls are available only for tested mouse skin contrasts in GSE231658. The human libraries include two sites from one donor.'));
        info.append(scope,anchor('WGBS catalog','/assays/methylation/'),' · ',anchor('Histone ChIP/CUT catalog','/assays/chromatin/'));
        const demo=button('Mouse DMR example',()=>{
            cancel();assembly.value='GRCm38';query.value='chr18:30264000-30271000';
            selected=['GSM7295284','GSM1501997'];refresh();run();
        });
        const geneDemo=button('Human KRT14',()=>{
            cancel();assembly.value='GRCh38';focus.value='promoter';query.value='KRT14';
            selected=['GSM3633635','GSM3020119'];refresh();run();
        });
        const examples=node('div',null,'epi-nav');examples.append(geneDemo,demo);
        pick.append(field('Assay',assay),field('Study',study),field('Library and mark',sample),add);
        controls.append(form,examples,pick,chips);
        const current=node('h2','Select a region');
        const hint=node('p','0-based, end exclusive · Drag to pan the tracks. Use the zoom controls or pinch on a track.');
        const binHint=node('span',' Tap a WGBS track or focus it and use the arrow keys to inspect CpG bins.');
        hint.append(binHint);
        const inspectBin=new WeakMap();
        const status=node('div',null,'epi-nav');status.append(notice,stop);
        browser.append(current,nav,hint,status,plotHost,readout);
        shell.append(intro,controls,browser,info);
        const zoomIn=button('Zoom in',()=>move(0,.5)),zoomOut=button('Zoom out',()=>move(0,2));
        nav.append(button('← Pan left',()=>move(-.5,1)),button('Pan right →',()=>move(.5,1)),zoomIn,zoomOut,share,download);
        let selected=[],region=null,view=null,pending=null,exports=[],generation=0;
        const available=()=>Object.keys(libraries).filter(id=>libraries[id].assembly===assembly.value&&!libraries[id].excluded);
        function menu(){
            const ids=available();
            options(assay,[...new Set(ids.map(id=>libraries[id].assay))].sort().map(a=>[a,a]),assay.value||'WGBS');
            const matching=ids.filter(k=>libraries[k].assay===assay.value);
            options(study,[...new Set(matching.map(k=>libraries[k].study))].sort().map(k=>[k,k]));
            options(sample,matching.filter(k=>libraries[k].study===study.value).map(k=>[k,requestLabel(k)]));
            add.disabled=!sample.value || selected.includes(sample.value);
        }
        function refresh(){
            menu();
            binHint.hidden=!selected.some(id=>libraries[id].assay==='WGBS');
            chips.replaceChildren();
            for(const id of selected){
                const chip=node('div'),remove=button('×',()=>{
                    selected=selected.filter(k=>k!==id);refresh();
                    (chips.querySelector('button')||sample).focus({preventScroll:true});
                    updateTracks();
                });
                remove.setAttribute('aria-label','Remove '+id);chip.append(node('span',requestLabel(id)),remove);chips.append(chip);
            }
        }
        function updateTracks(){
            // Keep the applied selection separate from any edits still in the form.
            if(region)return run(region,view);
            if(query.value.trim())return run();
            notice.textContent='Enter a gene or interval to view the selected libraries.';
        }
        function select(id){
            if(!available().includes(id)||selected.includes(id))return;
            selected.push(id);refresh();updateTracks();
        }
        function cancel(user=false){
            ++generation;pending?.abort();pending=null;stop.hidden=true;
            if(user){share.removeAttribute('href');notice.textContent='Load cancelled. Select View region to retry.';plotHost.replaceChildren();download.disabled=true;}
        }
        function move(delta,factor,at=.5){
            if(!region)return;
            const next=shift(region,assembly.value,delta,factor,at);
            if(key(next)!==key(region))run(next,{model:view.model});
        }
        function exportRows(){
            const top=['assembly','locus','study','library','assay','mark_or_contrast','chrom','start0','end0','value','unit','covered_bases_or_CpGs','depth','BH_q','QC'];
            // Preserve legacy column positions and histone-only files. DMRs
            // and histone signals do not have per-bin methylation counts.
            if(exports.some(row=>row.length>top.length))top.push('methylated_calls','total_calls','minimum_CpG_depth');
            const content=[top,...exports].map(row=>top.map((_,i)=>String(row[i]??'NA').replace(/[\t\r\n]/g,' ')).join('\t')).join('\n')+'\n';
            const href=URL.createObjectURL(new Blob([content],{type:'text/tab-separated-values'}));
            const a=anchor('Download',href);a.download='epigenomics-'+assembly.value+'-'+region.chrom+'-'+region.start+'.tsv';a.click();
            setTimeout(()=>URL.revokeObjectURL(href),30000);
        }
        function row(title,meta){
            const container=node('article',null,'epi-lane');
            const label=node('div',null,'epi-label'),body=node('div',null,'epi-chart');
            label.append(title,node('span',meta));container.append(label,body);plotHost.append(container);
            return {label,body};
        }
        function displaySignals(id,bins,r,ref){
            const x=libraries[id],wg=x.assay==='WGBS',unit=wg?'β':'CPM';
            const max=wg?1:Math.max(0,...bins.map(b=>b.value??0));
            const dest=new URL(wg?'/assays/methylation/':'/assays/chromatin/',location.origin);
            dest.searchParams.set('dataset',wg?id:x.experiment);
            if(wg)dest.searchParams.set('locus',key(r));
            else for(const [k,v] of Object.entries({...r,sample:id,assembly:ref}))dest.searchParams.set(k,v);
            dest.hash='genome';
            const {label,body}=row(anchor(id+' · '+(x.mark||x.assay),dest),x.study+' · '+x.assay);
            label.append(node('span','0–'+fmt(max)+' '+unit+(x.frip<.01?' · FRiP <1%':'')));
            const show=plot(body,requestLabel(id)+' · '+unit);
            const span=r.end-r.start;
            for(const b of bins){
                const [u,w]=[(b.start-r.start)/span*1000,(b.end-b.start)/span*1000];
                if(b.value!==null){
                    const height=max?Math.max(1,b.value/max*65):1;
                    show(u,w,69-height,height,wg?palette.methyl:palette.histone);
                }
                exports.push([ref,key(r),x.study,id,x.assay,x.mark||'CpG',r.chrom,b.start,b.end,b.value,unit,b.covered,b.depth,null,x.frip<.01?'HOLD · low FRiP':'HOLD',
                    ...(wg?[b.m,b.depth,minCpGDepth]:[])]);
            }
            if(!bins.some(b=>b.covered))body.append(node('span',wg?'No CpGs at ≥'+minCpGDepth+'× in this interval':'No measured signal in this interval','epi-blank'));
            if(wg){
                inspectBin.set(body,bindCpGBins(body,id,bins,r));
                return;
            }
            body.onpointermove=e=>{
                const rect=body.getBoundingClientRect(),pos=r.start+Math.floor((e.clientX-rect.left)/rect.width*span);
                const b=bins.find(b=>b.start<=pos&&pos<b.end);
                if(b)readout.textContent=id+' · '+r.chrom+':'+b.start+'–'+b.end+' · '+(b.value==null?'No coverage':fmt(b.value)+' '+unit+' · '+b.covered+' covered bases');
            };
        }
        function displayDMRs(id,contrast,calls,r,ref){
            const {body}=row(node('span','1 kb DMRs'),labels[contrast]+' · GSE231658');
            const mark=plot(body,labels[contrast]+' DMRs');
            if(!calls.length)body.append(node('span',emptyContrast(contrast),'epi-blank'));
            for(const x of calls){
                const u=1000*Math.max(0,x.start-r.start)/(r.end-r.start);
                const w=1000*(Math.min(r.end,x.end)-Math.max(r.start,x.start))/(r.end-r.start);
                const item=mark(u,Math.max(w,1),x.delta>0?6:37,26,color(x),describe(x));
                item.dataset.direction=direction(x);
                item.onpointerenter=()=>readout.textContent=describe(x);
                exports.push([ref,key(r),'GSE231658','group contrast','WGBS',contrast,x.chrom,x.start,x.end,x.delta,'Δβ',null,null,x.q,'HOLD']);
            }
            const legend=node('div',null,'epi-dmr-info');
            legend.append(node('span','Higher','epi-high'),node('span','Lower','epi-low'),node('span',comparisonNote(contrast,id)));
            if(calls.length){
                const list=node('select');list.setAttribute('aria-label',labels[contrast]+' calls');
                options(list,calls.map((x,i)=>[String(i),describe(x)]));
                legend.append(list,button('Center on DMR',()=>{
                    const x=calls[+list.value];run({chrom:r.chrom,start:Math.max(0,x.start-1000),end:Math.min(sizes[ref][r.chrom],x.end+1000)});
                }));
            }
            plotHost.append(legend);
        }
        function drawGenes(genes,r){
            const {body}=row(node('span','Gene models'),r.chrom+' · '+fmt(r.end-r.start)+' bp');
            const scale=n=>1000*Math.min(1,Math.max(0,(n-r.start)/(r.end-r.start)));
            const mark=plot(body,'Gene spans, exons and promoters');
            const axis=node('div',null,'epi-axis');
            axis.append(node('span',r.start.toLocaleString('en-US')),node('span',r.end.toLocaleString('en-US')));
            body.append(axis);
            if(!genes.length)body.append(node('span','No overlapping gene models','epi-blank'));
            const names=node('div',null,'epi-dmr-info');
            if(genes.length){
                names.append(node('span','Gold · promoter. Blue · gene and exons. '+(genes.length>3?'Showing 3 of '+genes.length+'. ':'')+
                    (genes.length>1?'The selected gene is shown first.':'')));
                const list=node('select');list.setAttribute('aria-label','Genes in view');
                const matches=genes.filter(g=>g.id===view.model || g.symbol.toUpperCase()===view.model?.toUpperCase());
                const primary=view.gene?.id || genes[0].id;
                options(list,genes.map(g=>[g.id,g.symbol+' ('+g.strand+') · '+g.id]),matches.length===1?matches[0].id:primary);
                function renderModels(){
                    view.model=list.value;
                    // A model selector changes the order of the lanes, never the interval.
                    const url=new URL(share.href);
                    if(view.model===primary)url.searchParams.delete('model');
                    else url.searchParams.set('model',view.model);
                    if(url.href!==share.href){
                        history.replaceState(history.state,'',url);
                        share.href=url.href;
                    }
                    const first=genes.find(g=>g.id===list.value);
                    const visible=[first,...genes.filter(g=>g!==first).slice(0,2)];
                    const svg=body.querySelector('svg');
                    svg.replaceChildren();
                    svg.setAttribute('aria-label','Gene spans, exons and promoters · '+visible.map(g=>g.symbol).join(', '));
                    for(const [i,g] of visible.entries()){
                        const y=20+i*17;
                        const band=(a,b,dy,h,ink)=>{if(b>r.start&&a<r.end)mark(scale(a),Math.max(1,scale(b)-scale(a)),y+dy,h,ink,g.symbol+' '+g.strand);};
                        band(g.promoterStart0,g.promoterEnd0,0,12,'#edbd67');
                        band(g.start0,g.end0,5,2,'#385f80');
                        for(const [a,b] of g.exons||[])band(a,b,1,10,'#385f80');
                    }
                }
                list.onchange=renderModels;
                renderModels();
                names.append(list,button('View promoter',()=>{query.value=list.value;focus.value='promoter';run();}));
            }
            plotHost.append(names);
        }
        async function run(next=null,prior=null){
            cancel();
            const id=generation, ref=assembly.value, ids=[...selected];
            touches.clear();gesture=null;
            const request=pending=new AbortController();
            const signal=request.signal;
            const finish=window.MultiSAIDLoading?.start('Loading aligned tracks…',{signal});
            stop.hidden=false;download.disabled=true;share.removeAttribute('href');
            readout.textContent='';notice.textContent='Locating interval…';
            plotHost.replaceChildren();exports=[];
            try{
                const mode=prior?.mode || focus.value;
                let gene=prior?.gene;
                if(!next){
                    region=view=null;
                    const value=query.value.trim();
                    if(value.includes(':'))next=parse(ref,value);
                    else{
                        const matches=await window.WgbsReference.find(ref,value);
                        signal.throwIfAborted();
                        valid(matches.length===1,matches.length?'Multiple loci match. Use an Ensembl ID.':'Gene not found on this assembly. Check the symbol or enter coordinates.');
                        gene=matches[0];
                        next=geneRegion(ref,gene,mode);
                    }
                }
                region=parse(ref,key(next));
                const r=region;
                const reloading=prior?.region===next;
                view={region:r,gene,mode,partial:reloading?prior.partial:next.partial,model:prior?.model||gene?.id};
                if(!gene&&!reloading)query.value=key(r);
                current.textContent=(gene?gene.symbol+' · ':'')+key(r)+(view.partial?' · First 200 kb in transcriptional order':'');
                zoomIn.disabled=r.end-r.start===1;zoomOut.disabled=r.end-r.start>=maxSpan;
                const u=new URL(endpoint,location.origin);
                u.searchParams.set('assembly',ref);u.searchParams.set('tracks',ids.join(','));
                if(gene){u.searchParams.set('gene',gene.id);u.searchParams.set('focus',mode);}
                else u.searchParams.set('locus',key(r));
                history.replaceState(history.state,'',u);
                share.href=u.href;
                const warnings=[];
                const reference=window.WgbsReference.query(ref,r.chrom,r.start,r.end).catch(()=>null);
                const queue=ids.map(sample=>({sample}));
                const seen=new Set();
                for(const sample of ids)for(const contrast of eligible(sample)){
                    if(seen.has(contrast))continue;
                    seen.add(contrast);
                    queue.push({sample:ids.find(k=>libraries[k]?.member?.includes(contrast))||sample,contrast});
                }
                let pos=0,done=0;
                notice.textContent='Reading '+queue.length+' tracks…';
                async function worker(){
                    while(pos<queue.length){
                        signal.throwIfAborted();
                        const item=queue[pos++];
                        try{
                            item.data=await (item.contrast?dmrs(item.sample,item.contrast,r,signal):measure(item.sample,r,ref,signal));
                        }catch(e){
                            signal.throwIfAborted();
                            warnings.push((item.contrast||item.sample)+' unavailable · '+e.message);
                        }
                        signal.throwIfAborted();
                        notice.textContent='Read '+(++done)+' of '+queue.length+' tracks…';
                    }
                }
                const [genes]=await Promise.all([reference,worker(),worker()]);
                signal.throwIfAborted();
                if(genes)drawGenes(genes,r);
                else warnings.push('Gene annotation unavailable.');
                for(const item of queue){
                    if(!item.data)continue;
                    if(item.contrast)displayDMRs(item.sample,item.contrast,item.data,r,ref);
                    else displaySignals(item.sample,item.data,r,ref);
                }
                const nStudies=new Set(ids.map(s=>libraries[s].study)).size;
                const summary=ids.length?ids.length+(ids.length===1?' library':' libraries')+' · '+nStudies+(nStudies===1?' study':' studies')+' · '+ref:'Add a library for this reference.';
                notice.textContent=warnings.length?warnings.join(' '):summary;
                if(warnings.length)notice.append(' ',button('Retry',()=>run(r,view)));
                if(ids.some(k=>libraries[k].assay==='WGBS'&&!eligible(k).length))
                    plotHost.append(node('p','No eligible DMR comparison for '+ids.filter(k=>libraries[k].assay==='WGBS'&&!eligible(k).length).join(', ')+'.'));
                download.disabled=!exports.length||!!warnings.length;
            }catch(e){
                if(id===generation){
                    notice.textContent=e.message;current.textContent='No interval displayed';
                    region=view=null;plotHost.replaceChildren();
                }
            }finally{
                if(id===generation){stop.hidden=true;pending=null;}
                finish?.();
            }
        }
        const touches=new Map();
        let gesture;
        const distance=()=>Math.abs([...touches.values()][0]-[...touches.values()][1]);
        plotHost.onpointerdown=e=>{
            const chart=e.target.closest('.epi-chart');
            if(!region||!chart||pending||e.button!==0)return;
            plotHost.setPointerCapture(e.pointerId);
            touches.set(e.pointerId,e.clientX);
            const rect=chart.getBoundingClientRect();
            if(touches.size===1)gesture={x:e.clientX,y:e.clientY,rect,inspect:inspectBin.get(chart)};
            else if(touches.size===2)gesture={rect,span:distance(),center:([...touches.values()].reduce((a,b)=>a+b)/2-rect.left)/rect.width};
        };
        function preview(e){
            if(!gesture||!touches.has(e.pointerId))return;
            touches.set(e.pointerId,e.clientX);
            if(gesture.span){
                gesture.factor=gesture.span/Math.max(1,distance());
            }else gesture.pan=(gesture.x-e.clientX)/gesture.rect.width;
            const dest=shift(region,assembly.value,gesture.pan||0,gesture.factor||1,gesture.center);
            readout.textContent='Release to view '+key(dest);
            for(const svg of plotHost.querySelectorAll('.epi-chart svg')){
                svg.style.transformOrigin=(gesture.center||0)*100+'% center';
                svg.style.transform=gesture.span?'scaleX('+1/(gesture.factor||1)+')':'translateX('+(-100*gesture.pan)+'%)';
            }
        }
        function release(e){
            if(!touches.has(e.pointerId))return;
            const g=gesture;readout.textContent='';
            touches.clear();gesture=null;
            for(const svg of plotHost.querySelectorAll('.epi-chart svg'))svg.style.transform='';
            if(e.type==='pointerup'&&region){
                if(g.span&&g.factor)move(0,g.factor,g.center);
                else if(Math.abs(g.x-e.clientX)>4)move((g.x-e.clientX)/g.rect.width,1);
                else if(Math.abs(g.y-e.clientY)<=4)g.inspect?.(e.clientX);
            }
        }
        plotHost.onpointermove=preview;
        plotHost.onpointerup=plotHost.onpointercancel=release;
        form.onsubmit=e=>{e.preventDefault();run();};
        study.onchange=assay.onchange=sample.onchange=menu;
        assembly.onchange=()=>{
            cancel();selected=[];region=view=null;query.value='';refresh();plotHost.replaceChildren();
            current.textContent='Select a region';notice.textContent='Reference changed. Choose libraries and enter a gene or interval.';
            readout.textContent='';share.removeAttribute('href');download.disabled=true;
            history.replaceState(history.state,'',endpoint+'&assembly='+assembly.value+'&tracks=');
        };
        const source=params.get('tracks');
        const linked=source==null ? (assembly.value==='GRCh38'?['GSM3633635','GSM3020119']:['GSM7295284','GSM1501997']) :
            [...new Set(source.split(',').filter(Boolean))];
        selected=linked.filter(s=>available().includes(s));
        refresh();
        window.addEventListener('pagehide',()=>cancel(),{once:true});
        const ambiguous=['assembly','locus','gene','focus','tracks','model'].some(k=>params.getAll(k).length>1);
        if(ambiguous || !Object.hasOwn(builds,initial)||selected.length!==linked.length){
            notice.textContent='A linked assembly or library is unavailable, incompatible or excluded by quality checks. Choose compatible tracks.';
            if(ambiguous)notice.textContent='This link contains duplicate parameters. Check the reference, libraries and interval before continuing.';
            if(ambiguous || !Object.hasOwn(builds,initial))query.value='';
            stop.hidden=true;download.disabled=true;share.removeAttribute('href');
        }else if(params.has('locus')){
            try{run(parse(initial,params.get('locus')),{model:params.get('model') || params.get('gene')});}
            catch(e){
                notice.textContent=e.message;
                stop.hidden=true;download.disabled=true;share.removeAttribute('href');
            }
        }else run(null,{model:params.get('model')});
    }
    window.EpiBrowser=Object.freeze({mount,entry,link,dmrs,eligible,preferred,emptyContrast,comparisonNote,labels,describe,color,direction,shift,histogram,parse,geneRegion});
})();
