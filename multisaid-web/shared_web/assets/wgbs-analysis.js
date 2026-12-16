'use strict';
window.renderWgbsAnalysis = async function ({r,panels,catalog,masks,signal,read,node,link,status,release,state}) {
    const format = n => Number.isFinite(n) ? n.toLocaleString('en-US',{maximumFractionDigits:3}) : '—';
    const beta = (m,u) => m+u>0 ? m/(m+u) : null;
    const api = '/api/inventory/wgbs/query?';
    const tool = r.tools.find(t=>t.id==='cpg_methylation' && t.kind==='region');
    const locText = loc=>loc.chrom+':'+loc.start+'-'+loc.end;
    const note=t=>node('p',t,'wg-note');
    function button(text,fn) {
        const el=node('button',text);el.type='button';el.addEventListener('click',fn);return el;
    }
    function select(items) {
        const el=node('select');for (const [value,text] of items) el.add(new Option(text,value));return el;
    }
    function field(text,input) {
        const el=node('label',text);input.setAttribute('aria-label',text);el.append(input);return el;
    }
    function card(parent,title) {
        const el=node('article',null,'wg-card');el.append(node('h3',title));parent.append(el);return el;
    }
    function table(title,headers,rows) {
        const wrap=node('div',null,'wg-scroll');wrap.tabIndex=0;
        const el=node('table');el.setAttribute('aria-label',title);
        const head=el.createTHead().insertRow();
        for (const name of headers) { const th=node('th',name);th.scope='col';head.append(th); }
        const body=el.createTBody();
        for (const values of rows) {
            const tr=body.insertRow();
            for (const value of values) tr.insertCell().append(value ?? '—');
        }
        wrap.append(el);return wrap;
    }
    function svg(tag,attrs,text) {
        const el=document.createElementNS('http://www.w3.org/2000/svg',tag);
        for(const [key,v] of Object.entries(attrs)) el.setAttribute(key,v);
        if(text!=null) el.textContent=text;
        return el;
    }
    function chart(title,width,height) {
        return svg('svg',{viewBox:'0 0 '+width+' '+height,role:'img','aria-label':title,class:'wg-chart'});
    }
    function tile(value, tooltip) {
        const el=node('span',format(value),'wg-block');
        if(Number.isFinite(value)) {
            el.style.backgroundColor='hsl(201 58% '+(96-57*value)+'%)';
            el.style.color=value>.66?'#fff':'#17354a';
        }
        el.title=tooltip;return el;
    }
    function legend() {
        const el=node('div',null,'wg-legend');el.append('β  0',node('i'),'1',' · — no qualifying calls');return el;
    }
    const genome=card(panels.genome,'Original genome tracks · '+r.reference);
    const regions=card(panels.regions,'Original 10 kb bins in the original track window');
    const saved=card(panels.saved,'Saved genomic intervals');
    const mask=masks?.study===r.study && masks.assembly===r.reference && masks.libraries.some(x=>x.sample===r.sample);
    const requested=state.params;
    function remember(select,key,change,section) {
        const name='wg.'+key;
        if([...select.options].some(o=>o.value===requested.get(name))) select.value=requested.get(name);
        select.onchange=()=>{state.update({[name]:select.value},section);change();};
    }
    let current=null;
    const storeKey='multisaid.wgbs.'+[release,r.reference,r.id].join('.');
    const bookmarks=node('div');saved.append(bookmarks);
    function readSaved() {
        try {
            const values=JSON.parse(localStorage.getItem(storeKey)||'[]');
            return Array.isArray(values)?values.filter(value=>typeof value==='string' && parseLocus(value)): [];
        } catch {return [];}
    }
    function save(values) {
        try {localStorage.setItem(storeKey,JSON.stringify(values));renderSaved();return true;}
        catch {bookmarks.append(status('Storage is unavailable in this browser. Use the link to this interval.'));return false;}
    }
    state.bookmark = value => {
        if (!parseLocus(value)) return false;
        return save([...new Set([...readSaved(),value])]);
    };
    function renderSaved() {
        const list=readSaved();
        bookmarks.replaceChildren();
        if(!list.length) bookmarks.append(note('No intervals saved for '+r.sample+' · '+r.reference+'.'));
        list.forEach(value=>{
            const row=node('div',null,'wg-saved');
            row.append(button(value,()=>jump(parseLocus(value))),button('Remove',()=>save(readSaved().filter(x=>x!==value))));
            bookmarks.append(row);
        });
    }
    function parseLocus(value) {
        const parts=/^([\w.-]{1,80}):([\d,]+)-([\d,]+)$/.exec(value?.trim());
        if(!parts || !tool) return null;
        const start=Number(parts[2].replaceAll(',','')),end=Number(parts[3].replaceAll(',',''));
        if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start||end>2147483647||end-start>tool.max_span) return null;
        return {chrom:parts[1],start,end};
    }
    const form=node('form',null,'wg-controls'), inp=node('input');
    inp.name='interval';inp.required=true;inp.placeholder='chr1:1000000-1100000';
    form.append(field('Genomic interval · '+r.reference,inp),node('button','View interval'));
    const step=node('div',null,'wg-controls'), charts=node('div'), rowsHost=node('div'), summary=status('');
    const bookmark=button('Save interval',()=>{if(current) state.bookmark(locText(current));});
    const copyLink=link('Link to this interval','#genome');
    const handoff=link('Compare trimming profiles','/review/wgbs/');
    genome.id='wg-original-genome';
    const unavailable=note('The mask comparison requires a supported chromosome and at most '+masks?.max_bins+' intersecting bins.');
    const extras=node('div',null,'wg-controls');
    extras.append(bookmark,copyLink);if(mask) extras.append(handoff,unavailable);
    function shift(delta,scale) {
        if(!current)return;
        const width=current.end-current.start, next=Math.min(tool.max_span,Math.max(1,Math.round(width*scale)));
        const start=Math.max(0,Math.min(2147483647-next,Math.round(current.start+width*(.5+delta)-next/2)));
        return draw({chrom:current.chrom,start,end:start+next});
    }
    step.append(button('Pan left',()=>shift(-.5,1)),button('Pan right',()=>shift(.5,1)),button('Zoom in',()=>shift(0,.5)),button('Zoom out',()=>shift(0,2)));
    genome.append(form,step,note('Historical QC view of native-strand calls. 10 kb bins · CpG depth ≥5× · 0-based, end-exclusive coordinates. Bins without qualifying calls have no value.'),summary,charts,extras);
    regions.append(rowsHost);
    let sequence=0;
    function updateLinks(loc) {
        const share=state.share('track',locText(loc),'wg-original-genome');
        copyLink.href=share.pathname+share.search+share.hash;
        if (mask) {
            const returnTo=new URL(share);returnTo.hash='';
            const params=new URLSearchParams({dataset:r.sample,assembly:r.reference,
                return:returnTo.pathname+returnTo.search,returnSection:'wg-original-genome'});
            const valid=masks.chromosomes[loc.chrom]>=loc.end && Math.ceil(loc.end/masks.bin_width)-Math.floor(loc.start/masks.bin_width)<=masks.max_bins;
            unavailable.hidden=!!valid;
            handoff.hidden=!valid;
            if(!valid) {handoff.removeAttribute('href');return;}
            for (const key of ['chrom','start','end']) params.set(key,loc[key]);
            params.set('support','common');
            handoff.href='/review/wgbs/?'+params;
        }
    }
    function track(loc,rows,picker) {
        const el=chart('CpG methylation and depth by genomic bin',720,188);
        const left=76,right=704, span=loc.end-loc.start;
        const x=value=>left+Math.min(1,Math.max(0,(value-loc.start)/span))*(right-left);
        const depthMax=Math.max(...rows.map(row=>row[7]),1);
        for(const [name,base,scale,max,ink] of [['β',70,52,1,'#306b96'],['Depth ×',147,52,depthMax,'#6d9eab']]) {
            el.append(svg('text',{x:4,y:base-22},name),svg('text',{x:left-5,y:base-scale+4,'text-anchor':'end'},format(max)),svg('line',{x1:left,y1:base,x2:right,y2:base,stroke:'#a7b8c3'}));
            rows.forEach((row,i)=>{
                const val=name==='β'?beta(row[4],row[5]):row[7];
                if(val===null) return;
                const height=Math.max(1,val/max*scale);
                const bar=svg('rect',{x:x(row[1]),y:base-height,width:Math.max(.5,x(row[2])-x(row[1])-.4),height,fill:ink});
                bar.append(svg('title',{},loc.chrom+':'+row[1]+'-'+row[2]+' · '+name+' '+format(val)));
                bar.style.cursor='pointer';bar.onclick=()=>{picker.value=String(i);picker.onchange();};el.append(bar);
            });
        }
        el.append(svg('text',{x:left,y:173},loc.chrom+':'+format(loc.start)),svg('text',{x:right,y:173,'text-anchor':'end'},format(loc.end)));
        let pointer;
        el.addEventListener('pointerdown',event=>{
            if(event.button===0) pointer={id:event.pointerId,x:event.clientX};
        });
        el.addEventListener('pointercancel',()=>{pointer=null;});
        el.addEventListener('pointerup',event=>{
            if(!pointer || pointer.id!==event.pointerId)return;
            const delta=event.clientX-pointer.x;
            pointer=null;
            if(Math.abs(delta)>8)shift(-delta/(el.getBoundingClientRect().width*(right-left)/720),1);
        });
        el.addEventListener('dblclick',event=>{
            const rect=el.getBoundingClientRect();
            const proportion=Math.max(0,Math.min(1,((event.clientX-rect.left)/rect.width*720-left)/(right-left)));
            const width=Math.max(1,Math.round(span/2));
            const start=Math.max(0,Math.round(loc.start+(span-width)*proportion));
            draw({chrom:loc.chrom,start,end:start+width});
        });
        return el;
    }
    async function draw(loc,initial=false,section='genome') {
        const entryHash=location.hash;
        const finishLoading = window.MultiSAIDLoading?.start("Loading methylation profiles…");
        try {
            const seq=++sequence;
            current=loc;charts.replaceChildren();rowsHost.replaceChildren();extras.hidden=true;
            if(!loc){summary.textContent='Enter chromosome:start-end within '+format(tool?.max_span)+' bp.';return;}
            inp.value=locText(loc);
            summary.textContent='Loading methylation bins…';
            try {
                const rows=[];let offset=0;
                do {
                    const response=await read(api+new URLSearchParams({dataset:r.id,tool:tool.id,...loc,offset}));
                    if(seq!==sequence)return;
                    if(!Array.isArray(response.rows)||response.offset!==offset||!response.rows.every(row=>row.length===8&&row[0]===loc.chrom&&row[2]>loc.start&&row[1]<loc.end&&row[3]>0&&row[4]+row[5]>0))throw Error('Inconsistent interval');
                    rows.push(...response.rows);offset=response.next_offset;
                    if(offset!==null && (!response.rows.length||offset!==rows.length))throw Error('Invalid page');
                } while(offset!==null);
                if (!initial) state.save('track',locText(loc),{'wg.bin':null},location.hash===entryHash?section:null);
                updateLinks(loc);extras.hidden=false;
                if(!rows.length) {summary.textContent='No indexed bins with qualifying CpGs in this interval.';rowsHost.append(note(summary.textContent));return;}
                const totals=rows.reduce((sum,row)=>[sum[0]+row[3],sum[1]+row[4],sum[2]+row[5]],[0,0,0]);
                summary.textContent=rows.length+' covered bins · '+format(totals[0])+' qualifying positions · weighted β '+format(beta(totals[1],totals[2]))+' across the returned bins.';
                const picker=select(rows.map((row,i)=>[String(i),row[0]+':'+format(row[1])+'–'+format(row[2])]));const selected=status('');
                const inspect=()=>{const row=rows[Number(picker.value)]; selected.textContent='β '+format(beta(row[4],row[5]))+' · '+format(row[3])+' positions · '+format(row[7])+'× mean depth';};
                remember(picker,'bin',inspect,'genome');inspect();
                charts.append(track(loc,rows,picker),field('Inspect a bin',picker),selected);
                rowsHost.append(note('Values summarize whole archived bins intersecting the requested interval.'),
                    table('Methylation bins',['Chromosome','Start','End','CpGs ≥5×','Methylated','Unmethylated','Weighted β','Mean depth ×'],
                        rows.map(v=>[v[0],...v.slice(1,6).map(format),format(beta(v[4],v[5])),format(v[7])])));
            } catch {if(seq===sequence && !signal.aborted) summary.textContent='The interval could not be loaded. Use View interval to retry.';}
        } finally {
            finishLoading?.();
        }
    }
    function jump(loc){
        const fold=genome.closest('details');
        if(fold) fold.open=true;
        const live=panels.genome.querySelector('#wg-private-sites form');
        if(live){
            const target=live.querySelector('input');
            target.value=locText(loc);
            target.setCustomValidity('');
            state.update({'wg.highlight':null});
            live.requestSubmit();
        }
        location.hash='genome';
        return draw(loc);
    }
    // A gene or DMR visit submits both panels. Only the initiating panel owns the anchor.
    form.onsubmit=e=>{e.preventDefault();draw(parseLocus(inp.value),false,e.submitter?'genome':null);};
    renderSaved();
    const first=tool ? parseLocus(state.init('track',state.geneInterval ? locText(state.geneInterval) : state.example.locus)) : null;
    state.listen(()=>{if(current) updateLinks(current);});
    const firstDraw=draw(first,true);
    const geneCard=card(panels.genes,'Find a reference gene');
    const geneForm=node('form',null,'wg-controls'), geneInput=node('input'),geneResult=status('');
    geneInput.required=true;geneInput.placeholder='Gene symbol or Ensembl ID';
    geneForm.append(field('Find a gene · '+r.reference,geneInput),node('button','Search genes'));geneCard.append(geneForm,geneResult);
    let reference,searchId=0;
    async function geneReference() {
        if(!['GRCh38','GRCm38'].includes(r.reference)) throw Error('Unknown assembly');
        const finish = window.MultiSAIDLoading?.start('Loading the gene reference…', {signal, announce: false});
        try {
            const response=await fetch('/assets/chip-evidence/'+r.reference+'-genes.tsv.gz',{signal});
            if(!response.ok) throw Error('Missing gene reference');
            const bytes=new Uint8Array(await response.arrayBuffer());
            const text=bytes[0]===31 && bytes[1]===139 ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text():new TextDecoder().decode(bytes);
            const lines=text.trimEnd().split('\n');
            if(lines.shift()!=='id\tsymbol\tchrom\tstart\tend\tstrand\ttss0')throw Error('Unexpected reference');
            return lines.map(line=>line.split('\t'));
        } finally {
            finish?.();
        }
    }
    async function searchGene(initial=false) {
        const seq=++searchId,q=geneInput.value.trim().toUpperCase();
        if(!q)return;geneResult.textContent='Searching reference…';
        try{
            const ref=await (reference??=geneReference().catch(error=>{reference=null;throw error;}));
            if(seq!==searchId)return;
            const found=ref.filter(v=>v[0].toUpperCase()===q||v[1].toUpperCase()===q);
            if (!initial) state.update({'wg.reference':q},'genes');
            geneResult.replaceChildren();
            for(const [id,symbol,chrom,,,strand,tss] of found) {
                const center=Number(tss);
                geneResult.append(button(symbol+' · '+id+' ('+strand+') · View TSS ±50 kb',()=>jump({chrom,start:Math.max(0,center-50000),end:center+50000})));
            }
            if(!found.length)geneResult.textContent='No matching gene in this assembly.';
        }catch{if(seq===searchId && !signal.aborted)geneResult.textContent='The reference could not be read.';}
    };
    geneForm.onsubmit=e=>{e.preventDefault();searchGene();};
    if (requested.has('wg.reference')) {
        geneInput.value=requested.get('wg.reference');
        searchGene(true);
    }
    const evidenceCache=new Map();
    function getEvidence(id) {
        if(evidenceCache.has(id))return evidenceCache.get(id);
        const entry=catalog?.samples?.[id];
        if(!entry || entry.file!==id+'.json' || !/^GSM\d+$/.test(id)) return Promise.reject(Error('Missing sample evidence'));
        const pending=read('/assets/wgbs-evidence/'+entry.file).then(data=>{
            if(data.release!==release || data.sample!==id || data.assembly!==entry.assembly || data.study!==entry.study)throw Error('Evidence sample mismatch');
            return data;
        }).catch(error=>{evidenceCache.delete(id);throw error;});
        evidenceCache.set(id,pending);return pending;
    }
    function histogram(parent,title,rows,unit) {
        const block=card(parent,title);
        const el=chart(title,480,175);
        const left=58,end=468,base=135,step=(end-left)/rows.length,max=Math.max(1,...rows.map(b=>b.n));
        const label=b=>b.hi===null?'≥'+format(b.lo):b.lo===b.hi?format(b.lo):unit==='β'?'['+format(b.lo)+', '+format(b.hi)+(b.hi===1?']':')'):format(b.lo)+'–'+format(b.hi);
        const chooser=select(rows.map((b,i)=>[String(i),label(b)])),out=status('');
        const inspect=()=>{const bin=rows[Number(chooser.value)];out.textContent=label(bin)+' '+unit+' · '+format(bin.n)+' CpG positions';};
        rows.forEach((b,i)=>{
            const h=b.n/max*102;
            if(h>0) {
                const rect=svg('rect',{x:left+step*i,y:base-h,width:step*.9,height:h,fill:'#5789a4'});
                rect.append(svg('title',{},label(b)+' · '+format(b.n)));
                rect.style.cursor='pointer';rect.onclick=()=>{chooser.value=i;inspect();};
                el.append(rect);
            }
        });
        el.append(svg('line',{x1:left,x2:end,y1:base,y2:base,stroke:'#99abb5'}),svg('text',{x:2,y:20},format(max)),
            svg('text',{x:left,y:158},format(rows[0].lo)),svg('text',{x:end,y:158,'text-anchor':'end'},label(rows[rows.length-1])));
        chooser.onchange=inspect;inspect();block.append(el,field('Inspect '+unit+' bin',chooser),out);
    }
    function aggregate(bins) {
        const totals={sites:0,methylated:0,unmethylated:0};
        for(const row of bins)for(const key of Object.keys(totals))totals[key]+=row[key];
        return totals;
    }
    function renderLandscape(data) {
        const receipt=node('details');
        receipt.append(node('summary','Native source checksums'),table('Native input SHA-256',['Input','SHA-256'],[
            ['Bismark coverage',data.sourceSha256],['Bismark cytosine report',data.cytosineReportSha256],['QC receipt',data.qcSha256]]));
        panels.landscape.append(note(r.sample+' · '+r.reference+' · Bismark coverage · native cytosine positions on opposite strands are counted separately.'),receipt);
        const companion=data.cytosineReportComparison;
        if(companion?.totals && data.totals) {
            receipt.append(table('CpG record scope by source',['Source','Covered positions','Positions ≥5×'],[
                ['Bismark coverage',format(data.totals.covered),format(data.totals.supported)],
                ['Companion cytosine report',format(companion.totals.covered),format(companion.totals.supported)]]));
        }
        const pair=node('div',null,'wg-pair');panels.landscape.append(pair);
        histogram(pair,'CpG methylation distribution · depth ≥5×',data.betaHistogram,'β');
        histogram(pair,'Depth distribution · covered CpGs',data.depthHistogram,'depth');
        const profile=card(panels.landscape,'Original marker panel · transcription start sites');
        profile.append(note('Weighted β in 500 bp bins aligned to transcription direction · '+data.genes.length+' selected skin genes · qualifying CpGs ≥5×.'));
        const first=data.genes[0], offsets=first.bins.map(b=>b.startOffset);
        const heat=table('TSS methylation heatmap',['Gene',...offsets.map(v=>(v>0?'+':'')+format(v))],data.genes.map(g=>[
            button(g.gene,()=>jump({chrom:g.chrom,start:Math.max(0,g.tss0-3000),end:g.tss0+3000})),
            ...g.bins.map(b=>tile(beta(b.methylated,b.unmethylated),g.gene+' · '+b.startOffset+' to '+b.endOffset+' bp · '+format(b.sites)+' positions'))]));
        const selected=select([['*','All selected genes'],...data.genes.map(g=>[g.id,g.gene])]);
        const plot=node('div');
        function line() {
            const genes=selected.value==='*'?data.genes:data.genes.filter(g=>g.id===selected.value);
            const el=chart('TSS methylation profile',720,163);
            const x=i=>50+(i+.5)*644/offsets.length, y=n=>128-n*100;
            el.append(svg('line',{x1:50,x2:694,y1:128,y2:128,stroke:'#a7b8c3'}),svg('text',{x:6,y:32},'β 1'),svg('text',{x:13,y:128},'0'));
            let previous=null;
            for(let i=0;i<offsets.length;i++){
                const b=aggregate(genes.map(g=>g.bins[i]));
                const value=beta(b.methylated,b.unmethylated);
                if(value===null){previous=null;continue;}
                const px=x(i),py=y(value);
                if(previous)el.append(svg('line',{x1:previous[0],y1:previous[1],x2:px,y2:py,stroke:'#33739d','stroke-width':2}));
                const marker=svg('circle',{cx:px,cy:py,r:4,fill:'#23567c'});
                marker.append(svg('title',{},offsets[i]+' bp · β '+format(value)+' · '+format(b.sites)+' positions'));el.append(marker);previous=[px,py];
            }
            el.append(svg('text',{x:50,y:151},'−3 kb'),svg('text',{x:372,y:151,'text-anchor':'middle'},'TSS'),svg('text',{x:694,y:151,'text-anchor':'end'},'+3 kb'));
            plot.replaceChildren(el);
        }
        remember(selected,'profile',line,'landscape');line();profile.append(field('Profile genes',selected),plot,heat,legend());
        const chrom=card(panels.regions,'Chromosome methylation');
        chrom.append(table('Methylation by chromosome',['Chromosome','Covered positions','Positions ≥5×','Weighted β · covered','Weighted β · ≥5×'],
            data.chromosomes.map(c=>[c.chrom,format(c.covered),format(c.supported),format(beta(c.methylated,c.unmethylated)),format(beta(c.supportedMethylated,c.supportedUnmethylated))])));
        const promoter=card(panels.genes,'Promoter methylation · selected genes');
        const ranked=data.genes.map(g=>{
            const sum=aggregate(g.bins.filter(b=>b.startOffset>=-2000 && b.endOffset<=500));
            return {g,sum,value:beta(sum.methylated,sum.unmethylated)};
        }).sort((a,b)=>(b.value??-1)-(a.value??-1));
        promoter.append(note('TSS −2 kb to +500 bp along the gene strand · CpG depth ≥5× · weighted by measured calls.'),
            table('Selected promoter methylation',['Gene','Ensembl ID','Strand','CpGs ≥5×','Methylated','Unmethylated','Weighted β'],ranked.map(({g,sum,value})=>[
                button(g.gene,()=>jump({chrom:g.chrom,start:Math.max(0,g.tss0-(g.strand==='-'?499:2000)),end:g.tss0+(g.strand==='-'?2001:500)})),g.id,g.strand,
                format(sum.sites),format(sum.methylated),format(sum.unmethylated),format(value)])));
    }
    async function renderMatrix(data) {
        const finishLoading = window.MultiSAIDLoading?.start("Loading the methylation matrix…");
        try {
            const pane=card(panels.matrix,'Original marker panel · native-strand CpGs');
            const gene=select(data.genes.map(g=>[g.id,g.gene]));
            const studyIds=Object.entries(catalog.samples).filter(([,v])=>v.study===r.study && v.assembly===r.reference).map(([id])=>id).sort();
            const scope=select(studyIds.length>1 ? [['selected',r.sample],['study','Libraries from '+r.study]] : [['selected',r.sample]]);
            const controls=node('div',null,'wg-controls');controls.append(field('Matrix gene',gene),field('Matrix columns',scope));
            const body=node('div');
            pane.append(note('Native CpG positions with depth ≥5× within 250 bp of the selected TSS. Each column is a library. β = methylated calls / total calls.'),controls,body,legend());
            let version=0;
            async function drawMatrix(){
                const finishLoading = window.MultiSAIDLoading?.start("Loading the methylation matrix…");
                try {
                    const seq=++version;
                    body.replaceChildren(status('Loading CpG matrix…'));
                    try {
                        const ids=scope.value==='selected'?[r.id]:studyIds;
                        const columns=await Promise.all(ids.map(getEvidence));
                        if(seq!==version)return;
                        const byLibrary=columns.map(v=>{
                            const record=v.genes.find(g=>g.id===gene.value);
                            if(!record)throw Error('Gene missing');
                            return new Map(record.sites.map(site=>[site.pos0,site]));
                        });
                        const positions=[...new Set(byLibrary.flatMap(sites=>[...sites.keys()]))].sort((a,b)=>a-b);
                        if(!positions.length){body.replaceChildren(note('No qualifying CpG positions in the selected window.'));return;}
                        const g=data.genes.find(g=>g.id===gene.value);
                        body.replaceChildren(note(positions.length+' observed positions · '+ids.length+' '+(ids.length===1?'library':'libraries')+' · '+r.reference+' · coordinates are 0-based.'),
                            table('Native CpG methylation matrix',['CpG position',...ids],positions.map(pos=>[
                                button(g.chrom+':'+pos,()=>jump({chrom:g.chrom,start:Math.max(0,pos-10000),end:pos+10001})),
                                ...byLibrary.map((sites,i)=>{
                                    const s=sites.get(pos);
                                    return s ? tile(beta(s.methylated,s.unmethylated),ids[i]+' · '+s.methylated+' methylated · '+s.unmethylated+' unmethylated') : tile(null,'No qualifying call at this position');
                                })])));
                    } catch{if(seq===version&&!signal.aborted)body.replaceChildren(status('The CpG matrix could not be loaded.'));}
                } finally {
                    finishLoading?.();
                }
            }
            remember(scope,'columns',drawMatrix,'matrix');
            remember(gene,'matrix',drawMatrix,'matrix');
            await drawMatrix();
        } finally {
            finishLoading?.();
        }
    }
    try {
        const data=await getEvidence(r.id);
        renderLandscape(data);await renderMatrix(data);
    } catch {
        if(!signal.aborted) {
            for(const p of [panels.landscape,panels.matrix])p.append(status('The verified per-site measurements could not be loaded.'));
        }
    }
    await firstDraw;
};
