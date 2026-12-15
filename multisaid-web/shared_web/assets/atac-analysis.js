'use strict';
window.renderAtacAnalysis = async function ({record, panels, evidenceIndex, embeddingIndex, signal, read, node, link, status, factList, fullMatrix, downstream}) {
    const int = value => typeof value === 'number' ? value.toLocaleString('en-US',{maximumFractionDigits:4}) : value;
    const svgNS='http://www.w3.org/2000/svg';
    const nativeId=[record.species,record.study,record.sample].join(':');
    function svgNode(tag, attributes, text) {
        const item=document.createElementNS(svgNS,tag);
        for (const [key,value] of Object.entries(attributes)) item.setAttribute(key,value);
        if (text != null) item.textContent=text;
        return item;
    }
    function card(section,title) {
        const block=node('article',null,'atac-card');
        if (title) block.append(node('h3',title));
        panels[section].append(block);
        return block;
    }
    function button(title,fn) {
        const b=node('button',title);b.type='button';b.addEventListener('click',fn);
        return b;
    }
    function field(label,input) {
        const wrap=node('label',label);
        input.setAttribute('aria-label',label);
        wrap.append(input);return wrap;
    }
    function textBox(value, placeholder) {
        const input=node('input');input.type='search';input.maxLength=220;input.value=value || '';input.placeholder=placeholder || '';return input;
    }
    function select(values) {
        const s=node('select');
        for (const [key,txt] of values) s.add(new Option(txt,key));
        return s;
    }
    function table(title,columns,rows) {
        const wrap=node('div',null,'atac-grid');
        const grid=node('table');grid.setAttribute('aria-label',title);
        const header=grid.createTHead().insertRow();
        columns.forEach(name=>{const th=node('th',name);th.scope='col';header.append(th);});
        const body=grid.createTBody();
        for (const values of rows) {
            const row=body.insertRow();
            for (const value of values) {
                const td=row.insertCell();td.append(value ?? 'Not reported');
            }
        }
        wrap.tabIndex=0;wrap.append(grid);return wrap;
    }
    function note(txt) { return node('p',txt,'atac-note'); }
    const serialize = r => r.chrom+':'+r.start+'-'+r.end;
    const focused=record.review_url ? new URL(record.review_url,location.origin) : null;
    if (focused && (focused.origin!==location.origin || focused.pathname!=='/review/atac/' || focused.searchParams.getAll('dataset').length!==1 ||
            focused.searchParams.get('dataset')!==record.sample)) throw Error('Invalid linked cCRE library.');
    // The common cCRE registry uses primary GRCh38 chromosomes and a 500 kb limit.
    // Never truncate a wider native peak window to fit the comparison.
    const comparisonLinks=[];
    let shownInterval;
    function syncComparisonLinks() {
        if (!focused) return;
        const range=shownInterval;
        const compatible=range && record.reference==='GRCh38' && range.end-range.start<=500000 &&
            /^chr(?:[1-9]|1[0-9]|2[0-2]|X|Y)$/.test(range.chrom);
        const dest=new URL(focused.href), back=new URL(location.href);
        if (range) {
            back.searchParams.set('locus',serialize(range));
            if (back.searchParams.has('assembly')) back.searchParams.set('assembly',record.reference);
            if (['chrom','start','end'].some(key=>back.searchParams.has(key))) {
                for (const [key,value] of Object.entries(range)) back.searchParams.set(key,value);
            }
        }
        if (compatible) {
            for (const [name,value] of Object.entries(range)) dest.searchParams.set(name,value);
            const gene=window.atacSources.geneAt(range,record.reference);
            if (gene) dest.searchParams.set('gene',gene);
            dest.searchParams.set('assembly',record.reference);
        }
        dest.searchParams.set('return',back.pathname+back.search);
        for (const {a,here} of comparisonLinks) {
            a.href=dest.pathname+dest.search;
            a.hidden=here && !compatible;
            a.textContent=here?'Compare cCREs here':range && !compatible ?
                'Open cCRE viewer at default locus' : 'Open cCRE comparison viewer';
        }
    }
    function focusedLink(here=false) {
        const a=link('Open cCRE comparison viewer','#');
        a.dataset.focusedAnalysis='';
        comparisonLinks.push({a,here});
        syncComparisonLinks();
        a.addEventListener('click',syncComparisonLinks);
        return a;
    }
    const regionTool=record.tools.find(t=>t.id==='peaks' && t.kind==='region');
    let jumpLocus;
    if (regionTool) {
        const browser=card('genome','Native peak track · '+record.reference);
        const regionCard=card('regions','Native peaks in the displayed interval');
        regionCard.append(note('Intervals show genomic coordinates and sample measurements. Gene labels are available through the reference lookup in Gene Activity.'));
        if (focused) regionCard.append(focusedLink());
        const form=node('form',null,'atac-controls');
        const input=textBox('', 'chr1:100000-150000');
        const submit=node('button','View interval');
        form.append(field('Genomic interval · '+record.reference,input),submit);
        const noteText='Zero-based coordinates; end exclusive. Maximum window '+int(regionTool.max_span)+' bp.';
        const track=node('div'),peakResults=node('div'),msg=status('');
        const bookmark=link('Link to this interval','#genome');bookmark.hidden=true;
        browser.append(form,note(noteText),msg,track);
        regionCard.append(peakResults);
        let locus, position=0, serial=0;
        const fmt=serialize;
        const parse=s=>{
            const m=/^([\w.-]+):(\d+)-(\d+)$/.exec(s.trim().replaceAll(',',''));
            if (!m) return null;
            const left=Number(m[2]),right=Number(m[3]);
            return left>=0 && right<=2147483647 && right>left && right-left<=regionTool.max_span ? {chrom:m[1],start:left,end:right} : null;
        };
        async function draw(candidate,offset=0,persist=true,selectedGene) {
            const finishLoading = window.MultiSAIDLoading?.start("Loading chromatin accessibility…");
            try {
                const seq=++serial;
                track.replaceChildren();peakResults.replaceChildren();bookmark.hidden=true;
                shownInterval=null;
                syncComparisonLinks();
                if (!candidate) {locus=null;msg.textContent='Enter a valid interval within the maximum window.';return;}
                locus=candidate;position=offset;
                input.value=fmt(locus);
                msg.textContent='Loading native peaks…';
                const args=new URLSearchParams({dataset:record.id,tool:regionTool.id,...locus,offset});
                try {
                    const result=await read('/api/inventory/atac/query?'+args);
                    if (seq!==serial) return;
                    const rows=result.rows;
                    if (result.offset!==offset || !Array.isArray(rows) || !rows.every(r=>r.length===5 && r[0]===locus.chrom &&
                        r[1]<locus.end && r[2]>locus.start && r.slice(1).every(Number.isFinite))) throw Error('Unexpected native peaks');
                    shownInterval=locus;
                    const shared=new URL(location.href);
                    const gene=selectedGene || window.atacSources.geneAt(locus,record.reference);
                    if (gene) shared.searchParams.set('gene',gene);
                    else shared.searchParams.delete('gene');
                    shared.searchParams.set('locus',fmt(locus));
                    if (shared.searchParams.has('assembly')) shared.searchParams.set('assembly',record.reference);
                    if (['chrom','start','end'].some(key=>shared.searchParams.has(key))) {
                        for (const [key,value] of Object.entries(locus)) shared.searchParams.set(key,value);
                    }
                    if (persist) history.replaceState(history.state,'',shared);
                    syncComparisonLinks();
                    shared.hash='genome';bookmark.href=shared.pathname+shared.search+shared.hash;bookmark.hidden=false;
                    if (!rows.length) {msg.textContent='No indexed native peaks overlap this interval.';return;}
                    msg.textContent=int(offset+1)+'–'+int(offset+rows.length)+' native peak records · '+fmt(locus);
                    const body=node('div',null,'atac-plot');
                    const chart=svgNode('svg',{viewBox:'0 0 720 156',role:'img','aria-label':'Native peak signal in the displayed interval'});
                    const left=58,right=706,base=124,top=16;
                    const max=Math.max(1,...rows.map(r=>r[4]));
                    const x=pos=>left+((Math.max(locus.start,Math.min(locus.end,pos))-locus.start)/(locus.end-locus.start))*(right-left);
                    chart.append(svgNode('line',{x1:left,x2:right,y1:base,y2:base,stroke:'#b2bcc4'}));
                    for (const r of rows) {
                        const h=(base-top)*r[4]/max;
                        const bar=svgNode('rect',{x:x(r[1]),y:base-h,width:Math.max(1,x(r[2])-x(r[1])),height:Math.max(1,h),fill:'#337ab7'});
                        bar.append(svgNode('title',{},r[0]+':'+r[1]+'-'+r[2]+' · '+int(r[4])+' stored signal'));
                        chart.append(bar);
                    }
                    for (const [px,py,anchor,value] of [[left-6,base,'end','0'],[left-6,top+4,'end',int(max)],
                        [left,147,'start',int(locus.start)], [right,147,'end',int(locus.end)]]) {
                        chart.append(svgNode('text',{x:px,y:py,'text-anchor':anchor},value));
                    }
                    body.append(chart);track.append(note('Total stored signal per native peak · current page'),body);
                    const grid=table('Native peak records',result.columns,rows.map(r=>r.map(int)));
                    const pager=node('div',null,'atac-controls');
                    const prev=button('Previous peak page',()=>draw(locus,Math.max(0,position-50)));
                    const next=button('Next peak page',()=>draw(locus,result.next_offset));
                    prev.disabled=!offset;next.disabled=result.next_offset===null;
                    pager.append(prev,next);peakResults.append(grid,pager);
                } catch(error) {
                    if (!signal.aborted && seq===serial) msg.textContent='Peak query unavailable. Use View interval to retry.';
                }
            } finally {
                finishLoading?.();
            }
        }
        const controls=node('div',null,'atac-controls');
        function move(steps,factor) {
            if (!locus) return;
            const width=locus.end-locus.start,next=Math.max(1,Math.min(regionTool.max_span,Math.round(width*factor)));
            const start=Math.max(0,Math.min(2147483647-next,Math.round(locus.start+width*(.5+steps)-next/2)));
            draw({chrom:locus.chrom,start,end:start+next});
        }
        controls.append(button('Pan left',()=>move(-.5,1)),button('Pan right',()=>move(.5,1)),
            button('Zoom in',()=>move(0,.5)),button('Zoom out',()=>move(0,2)),bookmark);
        if (focused) {
            controls.append(focusedLink(true));
            regionCard.append(note('For the same locus in the cCRE viewer, choose a primary GRCh38 interval of at most 500 kb.'));
        }
        browser.append(controls);
        form.addEventListener('submit',e=>{e.preventDefault();draw(parse(input.value));});
        jumpLocus=(chrom,start,end,gene)=>{
            location.hash='genome';
            draw(parse(serialize({chrom,start,end})),0,true,gene);
        };
        const params=new URLSearchParams(location.search);
        const supplied=params.get('assembly');
        const assembly=({hg38:'GRCh38',mm10:'GRCm38',mm39:'GRCm39'})[supplied] || supplied;
        const fields=['chrom','start','end'];
        const split=fields.some(key=>params.has(key));
        const hasLocus=params.has('locus');
        const range=split && fields.every(key=>params.getAll(key).length===1) ?
            parse(fmt(Object.fromEntries(fields.map(key=>[key,params.get(key)])))) : null;
        const linked=hasLocus && params.getAll('locus').length===1 ? parse(params.get('locus')) : null;
        if (params.has('assembly') && (params.getAll('assembly').length!==1 || assembly!==record.reference)) {
            msg.textContent='This link does not match the dataset assembly. Enter an interval in '+record.reference+'.';
        } else if ((split && !range) || (hasLocus && !linked) || (split && hasLocus && fmt(linked)!==fmt(range))) {
            msg.textContent='The linked interval is invalid or conflicting. Enter a single interval in '+record.reference+'.';
        } else draw(linked || range || parse(fmt(regionTool.example)),0,false);
    } else {
        card('genome').append(note('This record has no indexed native peak track.'));
        card('regions').append(note('No native peak interval table is indexed for this sample.'));
    }
    const genes=card('genes','Promoter-associated accessibility');
    async function promoterEvidence() {
        const finishLoading = window.MultiSAIDLoading?.start("Loading promoter evidence…");
        try {
            try {
                const file=await read('/assets/atac-evidence/promoters.json');
                const hit=file.samples?.[nativeId] ?? file.samples?.[record.id];
                if (file.release!=='unified_release_20261123_v8' || !hit || hit.assembly!==record.reference || !Array.isArray(hit.rows)) {
                    genes.append(note('No matching native promoter-count projection is available for this sample.'));
                    return;
                }
                const method=note(file.references[record.reference]+' · '+record.reference+'. Ranked by native peak counts summed across retained nuclei. Promoter windows span 2 kb upstream to 500 bp downstream of the reference TSS. A peak can contribute to several genes.' +
                (downstream ? ' Each count measures promoter accessibility in this sample.' : ' These counts measure accessibility; gene expression and validated gene activity scores are unavailable.'));
                const title=node('h4','Promoter count ranking');
                const g=table('Native promoter count ranking',['Gene','Ensembl ID','Promoter window','Peaks','Total counts','CPM'],
                    hit.rows.map(r=>[r.symbol,r.id,jumpLocus ? button(serialize(r),()=>jumpLocus(r.chrom,r.start,r.end,r.symbol)) : serialize(r),
                        int(r.peakCount),int(r.count),int(r.cpm)]));
                genes.prepend(title,method,note(int(hit.rows.length)+' ranked promoters · '+int(hit.genesWithPeaks)+' of '+int(hit.testedGenes)+' reference genes with overlapping native peaks · '+int(hit.nativeTotal)+' total native peak counts in this sample.'),g);
            } catch {
                if(!signal.aborted) genes.append(status('The promoter count ranking could not be loaded.'));
            }
        } finally {
            finishLoading?.();
        }
    }
    const promoterReady=promoterEvidence();
    const referenceFiles={GRCh38:'/assets/chip-evidence/GRCh38-genes.tsv.gz',GRCm38:'/assets/chip-evidence/GRCm38-genes.tsv.gz',
        GRCm39:'/assets/atac-evidence/GRCm39-genes.tsv.gz'};
    if (jumpLocus && referenceFiles[record.reference]) {
        const form=node('form',null,'atac-controls'), input=textBox('','Gene symbol or Ensembl ID');
        const out=status('');
        form.append(field('Find a gene · '+record.reference,input),node('button','Search genes'));
        genes.append(form,out);
        let genePromise,serial=0;
        async function reference() {
            const r=await fetch(referenceFiles[record.reference],{signal});
            if (!r.ok) throw Error('Reference unavailable');
            const bytes=new Uint8Array(await r.arrayBuffer());
            const text=bytes[0]===31 && bytes[1]===139 ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text() : new TextDecoder().decode(bytes);
            const rows=text.trimEnd().split('\n');
            if (rows.shift()!=='id\tsymbol\tchrom\tstart\tend\tstrand\ttss0') throw Error('Unknown reference');
            return rows.map(row=>row.split('\t'));
        }
        form.onsubmit=async event=>{
            event.preventDefault();const seq=++serial;
            const q=input.value.trim().toUpperCase();if (!q) {out.textContent='Enter a gene symbol or Ensembl ID.';return;}
            out.textContent='Searching reference genes…';
            try {
                const rows=await (genePromise??=reference().catch(error=>{genePromise=null;throw error;}));
                if (seq!==serial) return;
                const matches=rows.filter(r=>r[0].toUpperCase()===q || r[1].toUpperCase()===q);
                out.replaceChildren();
                if (!matches.length) out.textContent='No matching gene in this reference.';
                for (const [id,symbol,chrom,,,strand,tss] of matches) {
                    const base=Number(tss);
                    out.append(button(symbol+' · '+id+' · '+chrom+' ('+strand+') · View TSS ±2 kb',()=>jumpLocus(chrom,Math.max(0,base-2000),base+2001,symbol)));
                }
            } catch { if (seq===serial && !signal.aborted) out.textContent='The gene reference could not be loaded.'; }
        };
    }
    const gate=record.metrics['Public visualization'];
    if (!downstream) {
        card('markers').append(note('A validated cell-type marker peak set is unavailable for this sample.'));
        card('differential').append(note('No validated group contrast or differential accessibility statistics are released for this sample.'));
        card('enrichment').append(note('No validated motif, GO or pathway enrichment results are released for this sample.'));
    }
    const genomic=card('landscape','Native peak distribution');
    async function chromosomeEvidence() {
        const finishLoading = window.MultiSAIDLoading?.start("Loading chromosome evidence…");
        try {
            try {
                const file=await read('/assets/atac-evidence/chromosomes.json');
                const scope=file.samples?.[nativeId] ?? file.samples?.[record.id];
                if (file.release!=='unified_release_20261123_v8' || scope?.peaks!==record.metrics['Native peaks'] ||
                    scope.cells!==record.metrics['Retained nuclei']) throw Error('Wrong feature axis');
                const entries=Object.entries(scope.counts).sort((a,b)=>b[1]-a[1] || a[0].localeCompare(b[0]));
                if (!entries.length || entries.reduce((sum,entry)=>sum+entry[1],0)!==scope.peaks) throw Error('Incomplete feature axis');
                const chart=svgNode('svg',{viewBox:'0 0 720 170',role:'img','aria-label':'Top ten chromosomes by native peak count'});
                const displayed=entries.slice(0,10),left=46,right=703,baseline=134,step=(right-left)/displayed.length;
                chart.append(svgNode('line',{x1:left,x2:right,y1:baseline,y2:baseline,stroke:'#b5c0c8'}));
                displayed.forEach(([chrom,n],i)=>{
                    const h=n/displayed[0][1]*103,x=left+step*i+.16*step;
                    const rect=svgNode('rect',{x,y:baseline-h,width:.68*step,height:h,fill:'#337ab7'});
                    rect.append(svgNode('title',{},chrom+' · '+int(n)+' peaks'));
                    chart.append(rect,svgNode('text',{x:x+.34*step,y:154,'text-anchor':'middle'},chrom));
                });
                chart.append(svgNode('text',{x:left,y:18},int(displayed[0][1])+' peaks'));
                const details=node('details');details.append(node('summary','Inspect all chromosomes'),
                    table('Native peaks by chromosome',['Chromosome','Native peaks'],entries.map(([chrom,n])=>[chrom,int(n)])));
                genomic.append(note(int(scope.peaks)+' native peak features · top '+displayed.length+' chromosomes · '+record.reference),chart,details);
            } catch {
                if(!signal.aborted) genomic.append(status('The native chromosome distribution could not be loaded.'));
            }
        } finally {
            finishLoading?.();
        }
    }
    const chromosomeReady=chromosomeEvidence();
    const landscape=card('landscape','Nuclear accessibility QC');
    const cells=card('cells','Retained nuclei');
    cells.append(factList([['Retained nuclei',int(record.metrics['Retained nuclei'])],['Native peaks',int(record.metrics['Native peaks'])],['Archived visualization QC',gate]],'mi-facts'));
    if (focused) cells.append(focusedLink());
    const matrix=card('matrix','Peak-by-cell counts');
    const embedding=card('clustering','UMAP embedding');
    function identity(entry) {
        return entry && entry.study===record.study && entry.sample===record.sample && (!entry.assembly || entry.assembly===record.reference);
    }
    async function loadProjection(index,folder) {
        const finishLoading = window.MultiSAIDLoading?.start("Loading the cell projection…");
        try {
            const entry=index?.samples?.[nativeId];
            if (!identity(entry) || !entry.file || !/^[A-Za-z0-9_.-]+\.json$/.test(entry.file)) throw Error('Projection unavailable');
            const data=await read('/assets/'+folder+'/'+entry.file);
            if (!identity(data) || (data.id && data.id!==nativeId)) throw Error('Projection identity mismatch');
            return data;
        } finally {
            finishLoading?.();
        }
    }
    function qcDistributions(data) {
        const metrics=data.qc.filter(q=>Array.isArray(q.bins) && q.bins.length && q.n>0);
        if (!metrics.length) {landscape.append(note('No per-cell QC distribution is available.'));return;}
        const picker=select(metrics.map((q,i)=>[String(i),q.label]));
        const holder=node('div'), form=node('div',null,'atac-controls');
        form.append(field('QC metric',picker));landscape.append(form,holder);
        function draw() {
            const q=metrics[Number(picker.value)],max=Math.max(1,...q.bins.map(b=>b.n));
            const chart=svgNode('svg',{viewBox:'0 0 720 163',role:'img','aria-label':q.label+' distribution in retained nuclei'});
            const left=51,width=655,span=width/q.bins.length;
            chart.append(svgNode('line',{x1:left,x2:left+width,y1:130,y2:130,stroke:'#bcc6ce'}));
            q.bins.forEach((b,i)=>{
                const h=b.n/max*110;
                const rect=svgNode('rect',{x:left+span*i,y:130-h,width:Math.max(.8,span-2),height:h,fill:'#337ab7'});
                rect.append(svgNode('title',{},int(b.lo)+'–'+int(b.hi)+': '+int(b.n)+' nuclei'));chart.append(rect);
            });
            for (const [x,y,a,t] of [[left-6,24,'end',int(max)],[left-6,130,'end','0'],[left,151,'start',int(q.bins[0].lo)],
                [left+width,151,'end',int(q.bins.at(-1).hi)]]) chart.append(svgNode('text',{x,y,'text-anchor':a},t));
            const d=node('details');d.append(node('summary','Inspect histogram bins'),table('QC histogram bins',['Lower edge','Upper edge','Nuclei'],q.bins.map(b=>[int(b.lo),int(b.hi),int(b.n)])));
            holder.replaceChildren(note(q.label+(q.unit?' · '+q.unit:'')+' · '+int(q.n)+' measured nuclei'),chart,d);
        }
        picker.onchange=draw;draw();
        const grid=table('Per-cell QC summaries',['Metric','Unit','Measured nuclei','Missing','Minimum','Q1','Median','Q3','Maximum'],
            metrics.map(q=>[q.label,q.unit,...[q.n,q.missing,q.min,q.q1,q.median,q.q3,q.max].map(int)]));
        cells.append(grid);
    }
    function matrixTable(title,ids,rows,units) {
        const max=Math.max(1,...rows.flatMap(r=>r.values));
        return table(title,['Peak',...ids],rows.map(r=>{
            const go=jumpLocus && Number.isInteger(r.start) && r.end>r.start && r.end-r.start<=regionTool.max_span
                ? button(r.peak,()=>jumpLocus(r.chrom,r.start,r.end)) : r.peak;
            return [go,...r.values.map((v,i)=>{
                const cell=node('span',int(v),'atac-count level-'+Math.min(5,Math.ceil(5*v/max)));
                cell.title=ids[i]+' · '+int(v)+' '+units;
                return cell;
            })];
        }));
    }
    function preview(data) {
        const m=data.matrix;
        if (!m || !Array.isArray(m.cells) || !Array.isArray(m.rows) || !m.cells.length || !m.rows.length) {
            matrix.append(note('No ranked matrix preview is available for this sample.'));return;
        }
        matrix.append(note('Preview · '+m.cells.length+' retained nuclei · '+m.rows.length+' peaks. '+m.selection+' · '+m.unit),
            matrixTable('Ranked peak count preview',m.cells,m.rows,m.unit));
    }
    function matrixBrowser() {
        const details=node('details');details.append(node('summary','Browse the full native matrix'));
        const form=node('form',null,'atac-controls');
        const cell=textBox('','Optional exact cell ID'),peak=textBox('','Optional exact peak ID');
        form.append(field('Cell ID',cell),field('Peak ID',peak),node('button','Find matrix window'));
        const result=node('div'),notice=status('');
        details.append(form,notice,result);matrix.append(details);
        let request=0,loaded=false;
        async function load(args={}) {
            const finishLoading = window.MultiSAIDLoading?.start("Loading library quality data…");
            try {
                const seq=++request;
                loaded=true; notice.textContent='Loading matrix window…';result.replaceChildren();
                try {
                    const page=await read('/api/atac/matrix?'+new URLSearchParams({dataset:nativeId,...args}));
                    if (seq!==request) return;
                    if (page.id!==nativeId || !page.rows.length || !page.cellIds.length ||
                        !page.rows.every(r=>r.values.length===page.cellIds.length)) throw Error('Mismatched matrix');
                    notice.textContent='Peaks '+int(page.peakOffset+1)+'–'+int(page.peakOffset+page.rows.length)+' of '+int(page.peaks)+
                        ' · cells '+int(page.cellOffset+1)+'–'+int(page.cellOffset+page.cellIds.length)+' of '+int(page.cells);
                    const cursor=(c,p)=>{cell.value='';peak.value=''; load({cell_offset:c,peak_offset:p});};
                    const controls=node('div',null,'atac-controls');
                    for (const [label,c,p,enabled] of [
                        ['Previous peaks',page.cellOffset,Math.max(0,page.peakOffset-(page.peakPageSize || 24)),page.peakOffset>0],
                        ['Next peaks',page.cellOffset,page.nextPeakOffset,page.nextPeakOffset!=null],
                        ['Previous cells',Math.max(0,page.cellOffset-(page.cellPageSize || 12)),page.peakOffset,page.cellOffset>0],
                        ['Next cells',page.nextCellOffset,page.peakOffset,page.nextCellOffset!=null]]) {
                        const b=button(label,()=>cursor(c,p));b.disabled=!enabled;controls.append(b);
                    }
                    result.append(controls,matrixTable('Full native peak matrix',page.cellIds,page.rows,page.unit || 'stored counts'));
                } catch(error) {
                    if (seq!==request || signal.aborted) return;
                    notice.textContent=error.message.includes('404')?'The requested cell or peak ID is absent from this sample.':'The native matrix is unavailable. Retry this query.';
                }
            } finally {
                finishLoading?.();
            }
        }
        form.onsubmit=e=>{e.preventDefault();const args={};if(cell.value.trim()) args.cell=cell.value.trim();if(peak.value.trim()) args.peak=peak.value.trim();load(args);};
        details.addEventListener('toggle',()=>{if(details.open && !loaded) load();});
    }
    const evidenceReady=loadProjection(evidenceIndex,'atac-evidence').then(data=>{
        if (data.sourceSha256!==record.metrics['Source SHA-256'] || data.cells!==record.metrics['Retained nuclei'] || data.peaks!==record.metrics['Native peaks']) throw Error('Sample axis mismatch.');
        qcDistributions(data);preview(data);
    }).catch(()=>{
        if (!signal.aborted) {
            landscape.append(status('The archived cell QC distributions could not be loaded.'));
            matrix.append(status('The archived peak-by-cell preview could not be loaded.'));
        }
    });
    const sample = record.sample.match(/^GSM\d+/)?.[0];
    const reviewed = window.paperReview;
    if (reviewed?.relevant(record.study,[sample])) {
        const panel = {GSE201213:'cells',GSE140203:'clustering',GSE312129:'markers',GSE178758:'markers'}[record.study];
        const host = card(panel,'Paper comparison');
        host.id='paper-comparison';
        host.append(note('Reviewed 2 Dec 2026 · exploratory use (HOLD).'));
        reviewed.show({study:record.study,samples:[sample],host,element:node,table,signal})
            .catch(error=>{if (!signal.aborted) host.append(status(error.message));});
    }
    const entry=embeddingIndex?.samples?.[nativeId];
    if (reviewed && record.study==='GSE140203' && sample==='GSM4156597') {
        try {
            const [header,...rows]=await reviewed.lines('GSE140203-author-labels.tsv.gz',signal);
            if (header.join(',')!=='cell_id,author_cell_type,UMAP1,UMAP2,same_label_neighbors_UMAP,same_label_neighbors_LSI'
                || rows.length!==record.metrics['Retained nuclei']) throw Error('The cell axis does not match the reviewed coordinates.');
            const points=rows.map(([id,label,x,y])=>[id,Number(x),Number(y),label]);
            if (!points.every(p=>p[0].startsWith(sample+'::') && Number.isFinite(p[1]) && Number.isFinite(p[2]) && p[3])) throw Error('Invalid author-label mapping.');
            drawEmbedding(embedding,{points,authorLabels:true,labelSource:'Project UMAP from native ATAC counts. Cell types are the original study labels, matched by cell ID. These labels apply only to this study.'});
        } catch(error) { if(!signal.aborted) embedding.append(status(error.message)); }
    } else if (!identity(entry)) {
        embedding.append(status('The coordinate reconciliation record could not be loaded.'));
    } else if (entry.kind==='native') {
        try {
            if (entry.matrixSha256!==record.metrics['Source SHA-256'] || entry.retained!==record.metrics['Retained nuclei']
                || !/^[0-9a-f]{24}\.tsv\.gz$/.test(entry.file)) throw Error('The coordinate source does not match this library.');
            const response=await fetch('/assets/atac-native-qc-20261202/'+entry.file,{signal});
            if (!response.ok) throw Error('The library UMAP file is unavailable.');
            const bytes=new Uint8Array(await response.arrayBuffer());
            const raw=bytes[0]===31 && bytes[1]===139
                ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
                : bytes.buffer;
            const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',raw));
            if (Array.from(digest,n=>n.toString(16).padStart(2,'0')).join('')!==entry.embeddingSha256)
                throw Error('The coordinate checksum does not match the frozen library.');
            const [header,...lines]=new TextDecoder().decode(raw).trimEnd().split(/\r?\n/);
            if (header!=='cell_id\tUMAP1\tUMAP2\tnative_peak_count' || lines.length!==entry.matched
                || entry.matched+entry.excluded.length!==entry.retained) throw Error('The coordinate axis does not match this library.');
            const points=lines.map(line=>{const [id,x,y,depth]=line.split('\t');return [id,Number(x),Number(y),Number(depth)];});
            if (!signal.aborted) {
                embedding.append(note(int(entry.matched)+' of '+int(entry.retained)+' retained nuclei · within-library UMAP · scientific use HOLD.'));
                drawEmbedding(embedding,{points,nativeDepth:true});
                const methods=node('details');
                methods.append(node('summary','Projection and QC'),note(int(entry.modeledPeaks)+' native peaks · '+entry.dimensions+' LSI dimensions · cosine UMAP, 15 neighbors. Each library has its own coordinate system.'),
                    note('Neighborhood trustworthiness: '+int(entry.trust15)+' (15 neighbors), '+int(entry.trust10)+' (independent 10-neighbor check).'));
                if (entry.excluded.length) {
                    embedding.append(note(int(entry.excluded.length)+' retained nuclei have no accessible retained peak and were excluded from the UMAP.'));
                    methods.append(table('Excluded nuclei',['Cell barcode','Reason'],entry.excluded.map(r=>[r.cell_id,'No accessible retained peak'])));
                }
                embedding.append(methods);
            }
        } catch(error) { if(!signal.aborted) embedding.append(status(error.message)); }
    } else if (!entry.file) {
        embedding.append(note(entry.reason || 'No verified UMAP coordinates are available for this sample.'));
    } else {
        embedding.append(note(int(entry.matched)+' of '+int(entry.retained)+' retained cells matched to historical '+entry.study+' coordinates. '+int(entry.shown)+' points in this view.'));
        try {
            const d=await loadProjection(embeddingIndex,'atac-embeddings');
            if (d.retained!==record.metrics['Retained nuclei'] || d.matched!==entry.matched || d.points?.length!==entry.shown ||
                d.source?.matrixSha256!==record.metrics['Source SHA-256'] || !d.points.length || !d.points.every(p=>Number.isFinite(p[1]) && Number.isFinite(p[2]))) throw Error('Coordinate mismatch');
            drawEmbedding(embedding,d);
            embedding.append(note('Historical study-specific UMAP from projected cCRE LSI. '+d.source.scope));
            if(record.study==='GSE287431') embedding.append(note('The historical projection lifted native GRCm39 peaks to the mm10 cCRE registry. The native peak browser uses GRCm39.'));
        } catch { if(!signal.aborted) embedding.append(status('Verified coordinates could not be loaded.')); }
    }
    await Promise.all([evidenceReady,promoterReady,chromosomeReady]);
    if(fullMatrix) matrixBrowser();

    function drawEmbedding(host,data) {
        const points=data.points;
        const canAnnotate=Boolean(data.labelSource);
        const modes=[['0','All mapped cells']];
        if(canAnnotate && points.some(p=>p[3])) modes.push(['3',data.authorLabels?'Author cell type':'scSAID gross cell type']);
        if(canAnnotate && points.some(p=>p[4])) modes.push(['4','scSAID fine cell type']);
        const form=node('div',null,'atac-controls'),color=select(modes),filter=select([['','All cell types']]);
        if (modes.length>1) {
            color.value=modes[1][0];form.append(field('Color by',color),field('Cell type',filter));
        }
        const canvas=node('canvas');canvas.width=900;canvas.height=440;canvas.setAttribute('role','img');
        canvas.setAttribute('aria-label','UMAP coordinates of mapped cells in '+record.sample);
        const plot=node('div',null,'atac-umap'),legend=node('div',null,'atac-legend'),out=status('');
        const find=node('form',null,'atac-controls'),input=textBox('','Barcode in displayed cells');
        find.append(field('Inspect a cell',input),node('button','Find barcode'));
        plot.append(canvas);
        host.append(form,plot,legend,find,out);
        if (data.labelSource && modes.length>1) host.append(note(String(data.labelSource)));
        else if (data.nativeDepth) host.append(note('Color shows the sum of native peak counts for each nucleus (log scale). Cell types have not been assigned in this projection.'));
        else host.append(note('Color shows mapped cells. A verified scSAID cell-type annotation is unavailable for the displayed cells.'));
        let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
        for (const [,x,y] of points) {
            minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);
        }
        let depthColor=null, minDepth=Infinity, maxDepth=-Infinity;
        const palette=['#440154','#414487','#2a788e','#22a884','#7ad151','#fde725'];
        if (data.nativeDepth) {
            for (const p of points) {minDepth=Math.min(minDepth,p[3]);maxDepth=Math.max(maxDepth,p[3]);}
            const low=Math.log1p(minDepth),span=Math.log1p(maxDepth)-low;
            depthColor=value=>palette[Math.min(palette.length-1,Math.floor((Math.log1p(value)-low)/(span || 1)*palette.length))];
        }
        let coords=[],width,height;
        const middleX=(minX+maxX)/2,middleY=(minY+maxY)/2;
        let chosen=-1;
        const label=p=>Number(color.value) ? String(p[Number(color.value)] || 'Unassigned') : 'Mapped cells';
        function describe(i) {
            const p=points[i];out.textContent=p[0]+' · UMAP 1 '+int(p[1])+' · UMAP 2 '+int(p[2])+(data.nativeDepth?' · native peak count '+int(p[3]):modes.length>1?' · '+[p[3],p[4]].filter(Boolean).join(' / '):'');
        }
        function draw() {
            width=Math.max(240,Math.min(960,Math.round(plot.clientWidth)));
            height=Math.max(260,Math.round(width*.49));
            const density=Math.min(2,window.devicePixelRatio || 1);
            canvas.width=Math.round(width*density);canvas.height=Math.round(height*density);
            const ctx=canvas.getContext('2d');
            ctx.scale(density,density);
            const left=46,right=width-12,top=12,bottom=height-49;
            const centerX=(left+right)/2,centerY=(top+bottom)/2;
            const extent=Math.min((right-left-12)/Math.max(.01,maxX-minX),(bottom-top-12)/Math.max(.01,maxY-minY));
            coords=points.map(p=>[centerX+(p[1]-middleX)*extent,centerY-(p[2]-middleY)*extent]);
            const names=[...new Set(points.map(label))].sort();
            const colors=new Map(names.map((n,i)=>[n,!Number(color.value)?'#337ab7':n==='Unassigned'?'#939aa1':'hsl('+Math.round((205+i*137.5)%360)+' 49% 43%)']));
            ctx.strokeStyle='#afbbc4';ctx.beginPath();ctx.moveTo(left,top);ctx.lineTo(left,bottom);ctx.lineTo(right,bottom);ctx.stroke();
            ctx.fillStyle='#394753';ctx.font=`300 13px ${getComputedStyle(canvas).fontFamily}`;ctx.textAlign='center';ctx.fillText('UMAP 1',centerX,height-6);
            ctx.save();ctx.translate(11,centerY);ctx.rotate(-Math.PI/2);ctx.fillText('UMAP 2',0,0);ctx.restore();
            ctx.font=`300 11px ${getComputedStyle(canvas).fontFamily}`;
            const tick=n=>String(Number(n.toFixed(1)));
            for (let j=0;j<=4;j++) {
                const px=left+5+j*(right-left-10)/4,py=top+5+j*(bottom-top-10)/4;
                ctx.textAlign='center';ctx.fillText(tick((px-centerX)/extent+middleX),px,bottom+16);
                ctx.textAlign='right';ctx.fillText(tick((centerY-py)/extent+middleY),left-4,py+4);
            }
            const shown=points.filter(p=>!filter.value || label(p)===filter.value);
            for (let i=0;i<points.length;i++) {
                const name=label(points[i]);if(filter.value && filter.value!==name)continue;
                ctx.fillStyle=depthColor ? depthColor(points[i][3]) : colors.get(name);ctx.globalAlpha=.75;ctx.beginPath();ctx.arc(...coords[i],width<480?1.8:2.8,0,Math.PI*2);ctx.fill();
            }
            ctx.globalAlpha=1;
            if(chosen>=0) {ctx.strokeStyle='#171717';ctx.lineWidth=2;ctx.beginPath();ctx.arc(...coords[chosen],7,0,Math.PI*2);ctx.stroke();ctx.lineWidth=1;}
            const items=names.filter(n=>!filter.value || n===filter.value).map(n=>{
                const span=node('span'),dot=node('i');dot.style.backgroundColor=colors.get(n);span.append(dot,n);return span;
            });
            if (depthColor) {
                const scale=node('span');
                scale.append(int(minDepth)+' ');
                for (const shade of palette) {const dot=node('i');dot.style.backgroundColor=shade;scale.append(dot);}
                scale.append(' '+int(maxDepth)+' native peak counts');
                legend.replaceChildren(scale,note(int(points.length)+' displayed cells'));
            } else legend.replaceChildren(...items,note(int(shown.length)+' displayed cells'));
        }
        function recolor() {
            filter.replaceChildren(new Option('All cell types',''));
            [...new Set(points.map(label))].sort().forEach(name=>filter.add(new Option(name,name)));
            filter.disabled=color.value==='0';chosen=-1;out.textContent='';draw();
        }
        color.onchange=recolor;filter.onchange=()=>{chosen=-1;out.textContent='';draw();};recolor();
        const resize=new ResizeObserver(()=>{
            if(Math.max(240,Math.min(960,Math.round(plot.clientWidth)))!==width) draw();
        });
        resize.observe(plot);signal.addEventListener('abort',()=>resize.disconnect(),{once:true});
        document.fonts?.load('300 13px "Inter Variable"').then(faces => {
            if (faces.length && canvas.isConnected && !signal.aborted) draw();
        }, () => {});
        canvas.onclick=e=>{
            const box=canvas.getBoundingClientRect(), x=(e.clientX-box.left)/box.width*width,y=(e.clientY-box.top)/box.height*height;
            let nearest=-1,best=12*12;
            coords.forEach(([px,py],i)=>{if(filter.value && label(points[i])!==filter.value)return;const dist=(x-px)**2+(y-py)**2;if(dist<best){best=dist;nearest=i;}});
            if(nearest>=0){chosen=nearest;describe(chosen);draw();}
        };
        find.onsubmit=e=>{
            e.preventDefault();chosen=points.findIndex(p=>p[0]===input.value.trim());
            if(chosen===-1) out.textContent='This barcode is absent from the displayed coordinate subset.';
            else {filter.value='';describe(chosen);}
            draw();
        };
    }
};
