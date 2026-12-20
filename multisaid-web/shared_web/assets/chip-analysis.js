(() => {
    'use strict';

    const fmt = new Intl.NumberFormat('en-US', {maximumFractionDigits: 5});
    const metric = value => Number.isFinite(value) ? fmt.format(value) : '—';
    const windowLimit = 500000;
    const svgns = 'http://www.w3.org/2000/svg';

    function el(tag, text, css) {
        const node = document.createElement(tag);
        if (text != null) node.textContent = text;
        if (css) node.className = css;
        return node;
    }

    function svg(tag, attrs, description) {
        const node = document.createElementNS(svgns, tag);
        for (const [name, v] of Object.entries(attrs)) node.setAttribute(name, v);
        if (description != null) node.textContent = description;
        return node;
    }

    function block(root, title) {
        const article = el('article', null, 'chip-card');
        article.append(el('h3', title));
        root.append(article);
        return article;
    }

    function note(text) { return el('p', text, 'chip-note'); }
    function state(text) {
        const p = note(text);
        p.setAttribute('role', 'status');
        return p;
    }

    function button(title, action) {
        const btn = el('button', title, 'chip-button');
        btn.type = 'button';
        btn.addEventListener('click', action);
        return btn;
    }

    function field(name, control) {
        const label = el('label', null, 'chip-field');
        control.setAttribute('aria-label',name);
        label.append(el('span', name), control);
        return label;
    }

    function select(choices) {
        const ctl = el('select');
        for (const [value, text] of choices) ctl.add(new Option(text, value));
        return ctl;
    }

    function link(label, href) {
        const a = el('a', label, 'chip-link');
        a.href = href;
        return a;
    }

    function reviewedPeak(fields) {
        // narrowPeak stores a separate caller score and a summit offset from start0.
        // An empty field or the unavailable sentinel must never turn into a zero.
        const value = raw => {
            if (raw == null || !raw.trim() || ['.', 'NA', '-1'].includes(raw)) return null;
            const n = Number(raw);
            if (!Number.isFinite(n) || n < 0) throw Error('Invalid reviewed peak measurement.');
            return n;
        };
        const start0 = value(fields[1]), end0 = value(fields[2]), offset = value(fields[9]);
        return {start0, end0, name:fields[3], caller_score:value(fields[4]), signal_value:value(fields[6]),
            minus_log10_p:value(fields[7]), minus_log10_q:value(fields[8]),
            summit0:offset == null ? null : start0 + offset};
    }

    function table(caption, headers, rows) {
        const wrap = el('div', null, 'chip-table-wrap');
        wrap.tabIndex = 0;
        wrap.setAttribute('role', 'region');
        wrap.setAttribute('aria-label', caption);
        const out = el('table');
        out.setAttribute('aria-label', caption);
        const head = out.createTHead().insertRow();
        for (const title of headers) {
            const th = el('th', title);
            th.scope = 'col';
            head.append(th);
        }
        const body = out.createTBody();
        for (const row of rows) {
            const tr = body.insertRow();
            for (const item of row) tr.insertCell().append(item instanceof Node ? item : String(item ?? '—'));
        }
        wrap.append(out);
        return wrap;
    }

    function locusName(locus) {
        return locus.chrom + ':' + fmt.format(locus.start) + '–' + fmt.format(locus.end);
    }

    function details(label, content) {
        const group = el('details', null, 'chip-details');
        group.append(el('summary', label), content);
        return group;
    }

    function subrequest(parent) {
        const request = new AbortController();
        if (!parent) return request;
        if (parent.aborted) request.abort();
        else parent.addEventListener('abort', () => request.abort(), {once: true, signal: request.signal});
        return request;
    }

    function chartFrame(chart) {
        const frame=el('div',null,'chip-chart-frame');
        frame.tabIndex=0;
        frame.setAttribute('role','region');
        frame.setAttribute('aria-label',chart.getAttribute('aria-label'));
        frame.append(chart);
        return frame;
    }

    // Missing bigWig coverage stays blank. A measured zero is drawn against the baseline.
    function bars(bins, bounds, label, unit) {
        const w = 800, h = 160, left = 58, right = w - 12, top = 19, base = 127;
        const image = svg('svg', {viewBox: '0 0 800 160', role: 'img', 'aria-label': label, class: 'chip-chart'});
        const max = Math.max(0, ...bins.filter(bin => Number.isFinite(bin.value)).map(bin => bin.value));
        const x = bp => left + (bp - bounds.start) / (bounds.end - bounds.start) * (right - left);
        image.append(svg('line', {x1:left, x2:right, y1:base, y2:base, stroke:'#8795a5'}));
        image.append(svg('text', {x:left-6, y:top+4, 'text-anchor':'end'}, metric(max)));
        image.append(svg('text', {x:left-6, y:base+4, 'text-anchor':'end'}, '0'));
        image.append(svg('text', {x:left, y:h-6}, fmt.format(bounds.start)));
        image.append(svg('text', {x:right, y:h-6, 'text-anchor':'end'}, fmt.format(bounds.end)));
        image.append(svg('text', {x:(left+right)/2, y:h-6, 'text-anchor':'middle'}, unit));
        for (const bin of bins) {
            if (!Number.isFinite(bin.value)) continue;
            const height = max ? bin.value / max * (base - top) : 0;
            const rect = svg('rect', {x:x(bin.start), y:base-Math.max(1,height), width:Math.max(.2,x(bin.end)-x(bin.start)-.6),
                height:Math.max(1,height), fill:'#397aaa'});
            rect.append(svg('title', {}, fmt.format(bin.start)+'–'+fmt.format(bin.end)+' · '+metric(bin.value)));
            image.append(rect);
        }
        return chartFrame(image);
    }

    async function readTrack(experiment, sample, locus, bins, signal) {
        const finishLoading = window.MultiSAIDLoading?.start("Loading the signal track…",{signal});
        try {
            if (typeof window.readChipSignal !== 'function') throw new Error('The signal-track reader is unavailable.');
            const result = await window.readChipSignal({experiment, sample, ...locus, bins: Math.min(bins, locus.end-locus.start), signal});
            if (result.chrom !== locus.chrom || result.start !== locus.start || result.end !== locus.end ||
                result.sample !== sample || result.assembly !== experiment.assembly || !Array.isArray(result.bins)) {
                throw new Error('The returned signal track does not match this library and interval.');
            }
            return result.bins;
        } finally {
            finishLoading?.();
        }
    }

    function nativeAnnotations(ctx) {
        const card=block(ctx.sections.regions,'Complete peak annotations');
        const disclosure=el('details',null,'chip-details');
        disclosure.append(el('summary','Browse all annotations in this interval'));
        card.append(disclosure);
        const fieldInput=el('input');
        fieldInput.type='search';
        fieldInput.maxLength=128;
        fieldInput.placeholder='Gene symbol, Ensembl ID or peak ID';
        const action=el('button','Search annotations','chip-button');
        action.type='submit';
        const form=el('form',null,'chip-controls');
        const locationNote=note('');
        form.append(field('Find annotated peak',fieldInput),action);
        const body=el('div');
        disclosure.append(locationNote,form,body);
        let locus=null,request,q='';
        function update(region) {
            locus=region;
            locationNote.textContent=ctx.experiment.assembly+' · '+locusName(locus)+' · change the interval in Genome Browser';
            if (disclosure.open) load(0);
        }
        async function load(offset) {
            const finishLoading = window.MultiSAIDLoading?.start("Loading chromatin data…");
            try {
                request?.abort();
                if (!locus) {
                    body.replaceChildren(state('Select a valid genomic interval before opening annotations.'));return;
                }
                const task=request=subrequest(ctx.signal);
                const params=new URLSearchParams({experiment:ctx.experiment.id,...locus,offset});
                if (q) params.set('q',q);
                body.replaceChildren(state('Reading archived peak annotations…'));
                try {
                    const res=await fetch('/api/chromatin/annotations?'+params,{signal:task.signal});
                    const data=await res.json();
                    if (!res.ok) throw new Error(data.error || 'The archived annotations are unavailable.');
                    if (task.signal.aborted) return;
                    if (data.experiment!==ctx.experiment.id || data.assembly!==ctx.experiment.assembly || data.chrom!==locus.chrom ||
                        data.start!==locus.start || data.end!==locus.end || data.offset!==offset || !Array.isArray(data.rows)) {
                        throw new Error('Returned annotations differ from the selected interval.');
                    }
                    if (!data.rows.length) {
                        body.replaceChildren(state('No matching annotated peak in this interval.'));return;
                    }
                    const prev=button('Previous annotations',()=>load(Math.max(0,offset-80)));
                    const next=button('Next annotations',()=>load(data.next_offset));
                    prev.disabled=offset===0;
                    next.disabled=data.next_offset===null;
                    const pager=el('div',null,'chip-actions');
                    pager.append(prev,next);
                    body.replaceChildren(note(fmt.format(offset+1)+'–'+fmt.format(offset+data.rows.length)+' of '+fmt.format(data.total)+' matching peak records'),
                        table('Complete peak annotations in interval',['Peak ID','Start','End','Summit','Annotation','Nearest gene','Ensembl ID','Strand','Signed distance to TSS (bp)'],
                            data.rows.map(r=>{
                                const id=el('span',r.name || r.peakId);
                                id.title=r.peakId;
                                return [id,metric(r.start),metric(r.end),metric(r.summit),r.category || '—',r.gene || '—',
                                    r.geneId || '—',r.strand || '—',metric(r.distance)];
                            })),pager);
                } catch (error) {
                    if (!task.signal.aborted) body.replaceChildren(state(error.message),button('Retry annotations',()=>load(offset)));
                }
            } finally {
                finishLoading?.();
            }
        }
        form.addEventListener('submit',event=>{event.preventDefault();q=fieldInput.value.trim();load(0);});
        disclosure.addEventListener('toggle',()=>{
            if (disclosure.open) load(0);
            else request?.abort();
        });
        return update;
    }

    function genomeBrowser(ctx) {
        const {sections, experiment: exp, signal, chromosomes} = ctx;
        const regionCard = block(sections.genome, 'Signal & annotation tracks');
        const locusControl = el('input');
        locusControl.type = 'text';
        locusControl.required = true;
        locusControl.spellcheck = false;
        const library = select(exp.replicates.map(id => [id,id]));
        ctx.signalLibrary = library;
        const form = el('form', null, 'chip-controls');
        const submit = el('button', 'View interval', 'chip-button chip-primary');
        submit.type = 'submit';
        form.append(field('Gene or locus · '+exp.assembly, locusControl), field('Signal library', library), submit);
        const aligned = window.chipAligned;
        const peer = select([]);
        const peerField = field('Compare signal with',peer);
        const peerNotice = state('');
        const pairKey = 'compareSignal';
        let candidates, selectedPrimary;
        function refreshPeers(wanted) {
            selectedPrimary = library.value;
            ctx.followSignalLibrary?.(selectedPrimary);
            candidates = aligned?.compatible(ctx, selectedPrimary) || new Map();
            peer.replaceChildren(new Option('Single track',''));
            for (const [id,item] of candidates) {
                if (id===selectedPrimary) continue;
                const desc=item.library.condition || item.library.title;
                peer.add(new Option(id+(desc ? ' · '+desc : ''),id));
            }
            peerField.hidden=peer.options.length===1;
            peer.value=wanted && wanted!==selectedPrimary && candidates.has(wanted) ? wanted : '';
        }
        const navigation = el('div', null, 'chip-actions');
        const msg = state('');
        const track = el('div');
        const gsm=exp.replicates[0];
        const corrected=exp.study==='GSE226425' && window.paperReview?.relevant(exp.study,exp.replicates);
        const peaks = block(sections.regions, corrected ? 'Reviewed peaks in the displayed interval' : 'Archive peaks in the displayed interval');
        const tracks=corrected ? select([['narrowPeak','Reviewed MACS2 peaks'],['author-and-recall-supported','Original intervals supported by author and recall'],
            ['other-project-intervals','Remaining original intervals']]) : null;
        const cached=new Map();
        if (corrected) {
            peaks.append(field('Peak set',tracks));
            tracks.onchange=()=>loadPeaks(0);
            regionCard.append(note('CPM signal and legacy annotations use the original archive. The interval table opens on the reviewed MACS2 calls.'));
        }
        const pagePane = el('div');
        peaks.append(pagePane);
        let locus = {chrom:exp.example.chrom, start:exp.example.start0, end:exp.example.end0};
        let updateStates;
        if (corrected) locus={chrom:'chr1',start:153389573,end:153392573};
        const updateAnnotations=document.querySelector('[data-chip-browser][data-chip-annotations]') ? nativeAnnotations(ctx) : null;
        let peakRequest, trackRequest, hasLoaded = false;
        function fits(region) {
            return Object.hasOwn(chromosomes || {},region.chrom) && Number.isSafeInteger(region.start) && Number.isSafeInteger(region.end) &&
                region.start >= 0 && region.end > region.start && region.end-region.start <= windowLimit &&
                (!chromosomes?.[region.chrom] || region.end <= chromosomes[region.chrom]);
        }
        function bounded(chrom, start, width) {
            width = Math.min(width, windowLimit, chromosomes?.[chrom] ?? windowLimit);
            start = Math.max(0, Math.min(Math.floor(start), (chromosomes?.[chrom] ?? Number.MAX_SAFE_INTEGER) - width));
            return {chrom, start, end:start+width};
        }
        let locusGene = '';
        // Keep one comparison link with the interval table. It must follow
        // signal library, paired track and mark changes even without a peak reload.
        const original = link('Inspect archived peaks and comparisons', '#');
        original.dataset.focusedAnalysis = '';
        original.hidden = true;
        peaks.append(original);
        function refreshComparison() {
            if (!validShare) return;
            const query = new URLSearchParams({dataset:exp.id, assembly:exp.assembly, ...locus,
                return:location.pathname + location.search});
            if (['#regions', '#genome'].includes(location.hash)) query.set('returnSection',location.hash.slice(1));
            if (locusGene) query.set('gene',locusGene);
            original.href = '/review/chromatin/?' + query;
            original.hidden = false;
        }
        original.addEventListener('click',refreshComparison);
        function displayPeaks(rows, offset, page) {
            const values = rows.map(row => {
                const {name,start0,end0,summit0,caller_score:score}=row;
                if (!name || !Number.isSafeInteger(start0) || !Number.isSafeInteger(end0) || start0<0 ||
                    end0<=start0 || end0<=locus.start || start0>=locus.end ||
                    (score!=null && (!Number.isSafeInteger(score) || score<0)) ||
                    (summit0!=null && (!Number.isSafeInteger(summit0) || summit0<start0 || summit0>=end0)))
                    throw Error('Invalid peak interval, caller score or summit.');
                return [name,start0,end0,summit0,row.signal_value,row.minus_log10_p,row.minus_log10_q,score];
            });
            const items = values.map(([name,...fields])=>[name,...fields.map(metric)]);
            const prev = button('Previous peaks', () => loadPeaks(Math.max(0, offset-page.page_size)));
            const next = button('Next peaks', () => loadPeaks(page.next_offset));
            prev.disabled = !offset;
            next.disabled = page.next_offset == null;
            const pager = el('div', null, 'chip-actions');
            pager.append(prev, next);
            const type=corrected?'narrowPeak':exp.peak_type;
            if (values.length) {
                const fields=['peak','start0','end0','summit0','signal_value','minus_log10_p','minus_log10_q','caller_score',
                    'chrom','assembly','experiment','source_libraries','study','species','assay','target','peak_type',
                    'peak_set','release','QC','window_start0','window_end0','page_offset'];
                // Peak calls belong to the experiment even when the signal library or peer changes.
                const source=[locus.chrom,exp.assembly,exp.id,corrected?gsm:exp.replicates.join(','),exp.study,
                    exp.species,exp.assay,ctx.conflict?.label || exp.target,type,corrected?'reviewed_MACS2':'archive',
                    corrected?'paper-review-20261202':ctx.catalog?.archive,ctx.catalog?.summary?.public_status,
                    locus.start,locus.end,offset];
                const cell=x=>String(x??'NA').replace(/[\t\n\r]/g,' ');
                const tsv=[fields,...values.map(row=>row.concat(source))].map(row=>row.map(cell).join('\t')).join('\n')+'\n';
                const download=link('Download this page (TSV)','data:text/tab-separated-values;charset=utf-8,'+encodeURIComponent(tsv));
                download.download=(corrected?gsm:exp.id)+'-'+locus.chrom+'-'+locus.start+'-'+locus.end+'-offset-'+offset+'.tsv';
                pager.append(download);
            }
            pagePane.replaceChildren(note(exp.assembly+' · '+locusName(locus)+' · '+type),
                items.length ? table(corrected?'Reviewed peak calls':'Native peak calls',['Peak','Start','End','Summit','Signal','−log₁₀ P','−log₁₀ q','Caller score'],items)
                    : note('No peaks in this set overlap the displayed interval.'), pager);
            if (values.length) pagePane.append(note('Peak intervals are 0-based and half-open. Summits are 0-based positions. Missing values appear as — here and NA in the TSV.'));
        }
        async function loadPeaks(offset) {
            const finishLoading = window.MultiSAIDLoading?.start("Loading chromatin peaks…");
            try {
                peakRequest?.abort();
                const req = peakRequest = subrequest(signal);
                pagePane.replaceChildren(state('Loading native peak calls…'));
                try {
                    if (corrected) {
                        const kind=tracks.value;
                        const file=kind==='narrowPeak'?gsm+'.narrowPeak.gz':gsm+'.'+kind+'.bed.gz';
                        if (!cached.has(file)) cached.set(file,window.paperReview.lines(file,signal).catch(error=>{cached.delete(file);throw error;}));
                        const lines=await cached.get(file);
                        if (req.signal.aborted) return;
                        const hits=lines.filter(p=>p[0]===locus.chrom && Number(p[1])<locus.end && Number(p[2])>locus.start);
                        const limit=50, slice=hits.slice(offset,offset+limit);
                        if (kind==='narrowPeak') {
                            const rows=slice.map(reviewedPeak);
                            displayPeaks(rows,offset,{page_size:limit,next_offset:offset+limit<hits.length ? offset+limit : null});
                        } else {
                            const prev=button('Previous intervals',()=>loadPeaks(offset-limit)),next=button('Next intervals',()=>loadPeaks(offset+limit));
                            prev.disabled=offset===0;next.disabled=offset+limit>=hits.length;
                            pagePane.replaceChildren(table('Original intervals by support',['Chromosome','Start','End'],slice),prev,next);
                        }
                        pagePane.prepend(note(gsm+' · '+metric(hits.length)+' overlapping intervals · '+tracks.selectedOptions[0].text));
                        return;
                    }
                    const args = new URLSearchParams({experiment:exp.id, ...locus, offset});
                    const res = await fetch('/api/review/chromatin/interval?'+args, {signal:req.signal});
                    if (!res.ok) throw new Error('The peak interval could not be retrieved.');
                    const page = await res.json();
                    if (req.signal.aborted) return;
                    if (page.experiment!==exp.id || page.assembly!==exp.assembly || page.chrom!==locus.chrom ||
                        page.peak_type!==exp.peak_type || (page.peak_set && page.peak_set!=='archive') ||
                        page.start0!==locus.start || page.end0!==locus.end || page.offset!==offset || !Array.isArray(page.rows)) {
                        throw new Error('The archived peaks did not match the selected interval.');
                    }
                    displayPeaks(page.rows, offset, page);
                } catch (error) {
                    if (!req.signal.aborted) pagePane.replaceChildren(state(error.message),button('Retry peaks',()=>loadPeaks(offset)));
                }
            } finally {
                finishLoading?.();
            }
        }
        async function loadTrack() {
            trackRequest?.abort();
            const req = trackRequest = subrequest(signal);
            const finishLoading = window.MultiSAIDLoading?.start("Loading chromatin signal…",{signal:req.signal});
            try {
                const sample = library.value;
                track.replaceChildren(state('Reading the sample’s CPM bigWig…'));
                try {
                    const other=peer.value;
                    if (other) {
                        const region=locus;
                        const sources=[candidates.get(sample),candidates.get(other)];
                        if (sample===other || sources.some(t=>!t)) throw Error('Select two compatible signal libraries.');
                        track.replaceChildren(state('Reading both CPM tracks…'));
                        const pair=await Promise.all(sources.map(async t=>{
                            const bins=await readTrack(t.experiment,t.library.gsm,region,96,req.signal);
                            aligned.validate(bins,region);
                            return {...t,bins};
                        }));
                        if (!req.signal.aborted) aligned.render(track,pair,region,
                            {el,svg,metric,note,field,link,details,table,locusName});
                        return;
                    }
                    const bins = await readTrack(exp, sample, locus, 96, req.signal);
                    if (req.signal.aborted) return;
                    const covered = bins.some(item=>Number.isFinite(item.value));
                    track.replaceChildren(note(sample+' · '+locusName(locus)+' · CPM averaged over covered bases'),
                        covered ? bars(bins, locus, sample+' normalized bigWig signal','Genomic position (bp)') :
                            state('No covered bases in this interval.'),
                        details('Inspect signal bins',table('CPM signal bins',['Start','End','Covered bases','Mean CPM'],
                            bins.map(bin=>[metric(bin.start),metric(bin.end),metric(bin.covered),metric(bin.value)]))));
                } catch (error) {
                    if (!req.signal.aborted) {
                        req.abort();
                        track.replaceChildren(state(error.message), button('Retry signal',loadTrack));
                    }
                }
            } finally {
                finishLoading?.();
            }
        }
        const bookmark=link('Link to this interval','#genome');
        const marks = window.chipMarks?.mount(ctx,
            {el,svg,metric,note,select,field,block,button,table,details,link,state,subrequest,locusName}, () => {
                if (!validShare) return marks.update(null);
                if (!hasLoaded) return draw(locus,true,locusGene);
                syncLocus(true);
                marks.update(locus);
            });
        if (marks?.available) navigation.append(link('Compare experiment peaks','#cross-mark-peaks'));
        function syncLocus(updateAddress) {
            const url=new URL(location.href);
            for (const [key,value] of Object.entries({...locus,sample:library.value,assembly:exp.assembly})) url.searchParams.set(key,value);
            if (peer.value) url.searchParams.set(pairKey,peer.value);
            else url.searchParams.delete(pairKey);
            if (locusGene) url.searchParams.set('gene',locusGene);
            else url.searchParams.delete('gene');
            marks?.sync(url);
            if (updateAddress) history.replaceState(history.state,'',url);
            url.hash='genome';
            bookmark.href=url.href;
            syncCrossStudy();
            refreshComparison();
        }
        function draw(region, share=true, gene='') {
            if (!exp.replicates.includes(library.value)) {
                msg.textContent='Select a source library from this experiment.';return;
            }
            if (!fits(region)) {
                msg.textContent = 'Enter a chromosome in this assembly and a valid interval of up to 500,000 bp.';
                return;
            }
            ++lookupSerial;
            locus = region;
            locusGene = gene;
            if (selectedPrimary!==library.value) refreshPeers(peer.value);
            if (share) peerNotice.textContent='';
            hasLoaded = true;
            locusControl.value = locus.chrom+':'+locus.start+'-'+locus.end;
            msg.textContent = '';
            bookmark.hidden=false;
            validShare=true;
            syncLocus(share);
            updateAnnotations?.(locus);
            updateStates?.();
            marks?.update(locus);
            loadPeaks(0);
            loadTrack();
        }
        function moved(shift,factor) {
            if (!validShare) return;
            const width = locus.end-locus.start;
            const nextWidth = Math.min(windowLimit, Math.max(1, Math.round(width*factor)));
            draw(bounded(locus.chrom, locus.start+width/2+width*shift-nextWidth/2, nextWidth));
        }
        navigation.append(button('Pan left',()=>moved(-.5,1)),button('Pan right',()=>moved(.5,1)),
            button('Zoom in',()=>moved(0,.5)),button('Zoom out',()=>moved(0,2)));
        let geneIndex, lookupSerial=0;
        async function genes() {
            const response=await fetch('/assets/chip-evidence/'+exp.assembly+'-genes.tsv.gz',{signal});
            if (!response.ok) throw new Error('The reference gene index is unavailable.');
            const bytes=new Uint8Array(await response.arrayBuffer());
            const text=bytes[0]===31 && bytes[1]===139 ?
                await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text() :
                new TextDecoder().decode(bytes);
            const lines=text.trimEnd().split('\n');
            if (lines.shift()!=='id\tsymbol\tchrom\tstart\tend\tstrand\ttss0') throw new Error('Unexpected reference gene index.');
            return lines.map(line=>line.split('\t'));
        }
        async function showGene(query,serial) {
            const finishLoading = window.MultiSAIDLoading?.start("Loading gene annotations…");
            try {
                msg.replaceChildren('Searching the '+exp.assembly+' gene index…');
                try {
                    const index=await (geneIndex ??= genes().catch(error=>{geneIndex=null;throw error;}));
                    if (serial!==lookupSerial || signal?.aborted) return;
                    const key=query.toUpperCase();
                    const found=index.filter(row=>row[0].toUpperCase()===key || row[1].toUpperCase()===key);
                    if (!found.length) { msg.textContent='Gene symbol or Ensembl ID not found in this reference.'; return; }
                    const pick=row=>{
                        const [id,symbol,chrom,left,right,strand,base]=row;
                        if (!Object.hasOwn(chromosomes,chrom)) {
                            msg.textContent=symbol+' is on '+chrom+', outside the archived assembly chromosome catalog.'; return;
                        }
                        const start=Number(left), end=Number(right), tss=Number(base);
                        const width=end-start+1000;
                        draw(width>windowLimit ? bounded(chrom,tss-25000,50000) :
                            bounded(chrom,start-500,Math.max(2000,width)), true, symbol || id);
                        if (validShare) msg.textContent=symbol+' · '+id+' · '+strand+' strand'+(width>windowLimit?' · 50 kb around TSS':'');
                    };
                    if (found.length===1) pick(found[0]);
                    else {
                        const control=select(found.map(row=>[row[0],row[0]+' · '+row[2]+':'+row[3]+'–'+row[4]]));
                        msg.replaceChildren('Multiple annotated loci match. ',field('Gene locus',control),
                            button('View selected gene',()=>pick(found.find(row=>row[0]===control.value))));
                    }
                } catch (error) { if (serial===lookupSerial && !signal?.aborted) msg.textContent=error.message; }
            } finally {
                finishLoading?.();
            }
        }
        form.addEventListener('submit', event=>{
            event.preventDefault();
            const serial=++lookupSerial;
            const match = /^([^\s:]+):([\d,]+)\s*[-–]\s*([\d,]+)$/.exec(locusControl.value.trim());
            if (match) draw({chrom:match[1], start:Number(match[2].replaceAll(',','')), end:Number(match[3].replaceAll(',',''))});
            else if (/^[^:\s]{1,100}$/.test(locusControl.value.trim())) showGene(locusControl.value.trim(),serial);
            else msg.textContent = 'Enter a gene symbol, Ensembl ID or chromosome:start-end in 0-based half-open coordinates.';
        });
        function changeTrack() {
            peerNotice.textContent='';
            if (selectedPrimary!==library.value) refreshPeers(peer.value);
            if (!validShare) {
                const updated = new URL(location.href);
                updated.searchParams.set('sample',library.value);
                history.replaceState(history.state,'',updated);
                if (recoverLibrary && library.value) {
                    recoverLibrary=false;
                    if (linkedGene && !interval) {
                        locusControl.value=linkedGene;
                        return showGene(linkedGene,++lookupSerial);
                    }
                    return draw(locus,true,locusGene);
                }
                return;
            }
            if (!hasLoaded) return draw(locus,true,locusGene);
            syncLocus(true);
            loadTrack();
        }
        library.addEventListener('change',changeTrack);
        peer.addEventListener('change',changeTrack);
        form.insertBefore(peerField,submit);
        const cross = window.EpiBrowser.entry();
        function syncCrossStudy() {
            window.EpiBrowser.link(cross, library.value, exp.assembly, locus, locusGene, peer.value);
            if (!cross.parentNode) navigation.append(cross);
        }
        navigation.append(bookmark);
        regionCard.append(form,navigation,msg,peerNotice,note('Coordinates use 0-based, half-open intervals.'),track);
        updateStates = window.mountChromatinStates?.(regionCard, {assembly:exp.assembly, signal, interval:() => validShare ? locus : null, table});
        const params=new URLSearchParams(location.search);
        const keys=['sample','assembly','chrom','start','end','gene'];
        const interval=['chrom','start','end'].some(key=>params.has(key));
        const linkedGene=params.get('gene')?.trim() || '';
        const requestedBuild=params.get('assembly');
        const matchesBuild=!requestedBuild || requestedBuild===exp.assembly ||
            ({hg38:'GRCh38',mm10:'GRCm38'})[requestedBuild]===exp.assembly;
        let validShare=true, recoverLibrary=false;
        if (keys.some(key=>params.has(key))) {
            const libraryId=params.get('sample');
            const candidate=interval ? {chrom:params.get('chrom'),start:Number(params.get('start')),end:Number(params.get('end'))} : locus;
            const validLibrary=libraryId===null ||
                (params.getAll('sample').length===1 && exp.replicates.includes(libraryId));
            const validLocus=matchesBuild && keys.every(key=>key==='sample' || params.getAll(key).length<=1) &&
                (!linkedGene || /^[^:\s]{1,100}$/.test(linkedGene)) &&
                (!interval || ['start','end'].every(key=>/^\d+$/.test(params.get(key) ?? ''))) && fits(candidate);
            if (validLocus) {
                locus=candidate;
                locusGene=linkedGene;
            }
            if (libraryId!==null) library.value=validLibrary ? libraryId : '';
            recoverLibrary=validLocus && !validLibrary;
            validShare=validLocus && validLibrary;
            if (!validShare) {
                msg.textContent=matchesBuild ?
                    'The linked library or interval is unavailable for this experiment. Choose a library and enter a valid interval.' :
                    'The linked assembly does not match '+exp.assembly+'. No coordinates were transferred. Enter a gene or interval for this assembly.';
                bookmark.hidden=true;
                locusControl.value=matchesBuild && interval ? (params.get('chrom') || '')+':'+(params.get('start') || '')+'-'+(params.get('end') || '') : '';
            }
        }
        const requestedPeers=params.getAll(pairKey);
        refreshPeers(validShare && requestedPeers.length===1 ? requestedPeers[0] : '');
        if (validShare && requestedPeers.length && !peer.value) {
            peerNotice.textContent='The linked comparison is unavailable or incompatible. Only the primary track is shown.';
        }
        // Never display the example interval while a linked gene is resolving.
        if (validShare && linkedGene && !interval) {
            validShare=false;
            bookmark.hidden=true;
            locusControl.value=linkedGene;
            showGene(linkedGene,++lookupSerial);
        } else if (validShare) {
            locusControl.value = locus.chrom+':'+locus.start+'-'+locus.end;
            syncLocus(false);
            updateAnnotations?.(locus);
        }
        const view = new IntersectionObserver(entries=>{
            if (entries.some(entry=>entry.isIntersecting)) {
                view.disconnect();
                if (validShare && !hasLoaded && !signal?.aborted) draw(locus,false,locusGene);
            }
        },{rootMargin:'80px'});
        view.observe(regionCard);
        view.observe(peaks);
        signal?.addEventListener('abort',()=>view.disconnect(),{once:true});
        return function jump(region,sample) {
            ++lookupSerial;
            if (!Object.hasOwn(chromosomes || {},region.chrom)) return;
            if (sample && exp.replicates.includes(sample)) library.value = sample;
            const width = Math.max(2000, region.end-region.start + 1000);
            draw(width>windowLimit && Number.isSafeInteger(region.tss0) ? bounded(region.chrom,region.tss0-25000,50000) :
                bounded(region.chrom,region.start-500,width));
            location.hash = 'genome';
            document.getElementById('genome')?.scrollIntoView();
        };
    }

    function locusButton(label, region, jump, sample) {
        const btn = button(label,()=>jump(region,sample));
        btn.className = 'chip-text-button';
        return btn;
    }

    function signalMatrix(ctx, data, jump) {
        const matrix = block(ctx.sections.matrix,'Normalized histone signal (CPM)');
        const libraries = data.libraries;
        const rows = new Map();
        for (const library of libraries) {
            for (const region of library.regions) {
                const id = region.chrom+':'+region.start+'-'+region.end;
                if (!rows.has(id)) rows.set(id,{region, cells:new Map()});
                rows.get(id).cells.set(library.gsm,region);
            }
        }
        const chosen = select([['cpm','CPM'],['count','Native count']]);
        const search = el('input');
        search.type = 'search';
        search.placeholder = 'Chromosome or interval';
        const form = el('div',null,'chip-controls');
        form.append(field('Measurement',chosen),field('Find region',search));
        const body = el('div');
        const units = libraries.map(lib=>lib.gsm+' · '+lib.countUnit).join(' / ');
        matrix.append(form,note('Highest-ranked consensus regions per library, drawn from ' + metric(data.regionCount) +
            ' regions in the archived group matrix. A dash means the region is outside that library’s released ranking.'),note(units),body);
        function refresh() {
            const metricKey=chosen.value;
            const visible=[...rows].filter(([id])=>id.toLowerCase().includes(search.value.trim().toLowerCase()));
            const max=Math.max(0,...libraries.flatMap(lib=>lib.regions.map(row=>row[metricKey])));
            const cells=visible.map(([,row])=>[locusButton(locusName(row.region),row.region,jump,row.cells.keys().next().value),
                ...libraries.map(lib=>{
                    const value=row.cells.get(lib.gsm)?.[metricKey];
                    if (!Number.isFinite(value)) return '—';
                    const level=max ? Math.ceil(5*value/max) : 0;
                    return el('span',metric(value),'chip-matrix-cell chip-level-'+level);
                })]);
            body.replaceChildren(cells.length ? table('Ranked consensus-region matrix',['Region',...libraries.map(lib=>lib.gsm)],cells) :
                state('No matching ranked regions.'));
        }
        search.addEventListener('input',refresh);
        chosen.addEventListener('change',refresh);
        refresh();
    }

    function genePanel(ctx, data, jump) {
        const card = block(ctx.sections.genes,'Promoter-associated gene signals');
        card.append(note('Ranked genes in '+ctx.experiment.assembly+' · '+metric(data.promoterGeneCount)+' genes with promoter peaks. '+
            'Promoters span 2,000 bp upstream and 500 bp downstream of transcription start, oriented by strand.'));
        if (!data.genes.length) {
            card.append(state('No ranked promoter-associated genes are available for this experiment.'));
            return;
        }
        const search=el('input');
        search.type='search';
        search.placeholder='Gene symbol or Ensembl ID';
        const holder=el('div');
        const options=el('div',null,'chip-controls');
        options.append(field('Find ranked gene',search));
        card.append(options,holder);
        function draw() {
            const q=search.value.trim().toLowerCase();
            const rows=data.genes.filter(g=>(g.symbol+' '+g.id).toLowerCase().includes(q)).map(g=>[
                metric(g.rank),locusButton(g.symbol,g,jump),g.id,g.type,g.strand,metric(g.promoterSignal),
                metric(g.promoterPeaks),metric(g.distanceScore)]);
            holder.replaceChildren(rows.length?table('Top promoter-associated genes',['Rank','Gene','Ensembl ID','Type','Strand',
                'Max. promoter peak signal','Promoter peaks','Distance-weighted score'],rows):state('No matching ranked genes.'));
        }
        search.addEventListener('input',draw);
        draw();
    }

    function annotationPanel(ctx, data, jump) {
        const annotation = data.annotation;
        const card = block(ctx.sections.regions,'Peak annotation coverage');
        card.append(table('Native peak annotation coverage',['Measure','Count'],[
            ['Peaks in archive',metric(annotation.peakCount)],['Peaks with no nearest gene',metric(annotation.missingNearestGene)],
            ['Peak–gene links within 50 kb',metric(annotation.peakGeneLinks)]]));
        card.append(note('A peak can have multiple nearby genes. Gene-level promoter scores are listed in Gene-associated Histone Signals.'));
        const rows=data.peakAnnotations;
        if (!rows?.length) return;
        const categories=row=>row.category ? row.category.split(/,\s*/) : [];
        const filter=select([['','All annotations'],...[...new Set(rows.flatMap(categories))].map(name=>[name,name])]);
        const search=el('input');
        search.type='search';
        search.placeholder='Gene symbol or Ensembl ID';
        const holder=el('div');
        const form=el('div',null,'chip-controls');
        form.append(field('Genomic annotation',filter),field('Find nearest gene',search));
        card.append(el('h4','Annotated peaks'),note('First '+rows.length+' native peak records in archive order. Distances use the archived annotation.'),
            form,holder);
        function draw() {
            const q=search.value.trim().toLowerCase();
            const shown=rows.filter(r=>(!filter.value || categories(r).includes(filter.value)) &&
                ((r.gene || '')+' '+(r.geneId || '')).toLowerCase().includes(q));
            holder.replaceChildren(shown.length?table('Annotated native peaks',['Interval','Annotation','Nearest gene','Gene ID','Signed distance to TSS (bp)'],
                shown.map(r=>[locusButton(locusName(r),r,jump),r.category || '—',r.gene || '—',r.geneId || '—',metric(r.distance)])):
                state('No matching annotated peaks in this released excerpt.'));
        }
        search.addEventListener('input',draw);
        filter.addEventListener('change',draw);
        draw();
    }

    function tssProfiles(ctx, data) {
        const card = block(ctx.sections.landscape,'TSS-centered signal profile');
        // Require a TSS with a verified coordinate convention in the packaged annotation.
        const halfWidth=2000, bins=40, width=halfWidth*2/bins;
        // BED windows grow rightward. On the minus strand the first TSS base ends at tss0 + 1.
        const anchor=g=>g.tss0+(g.strand==='-' ? 1 : 0);
        const genes=data.genes.filter(g=>Number.isSafeInteger(g.tss0) && ['+','-'].includes(g.strand) &&
            anchor(g)>=halfWidth && Number.isFinite(ctx.chromosomes?.[g.chrom]) &&
            anchor(g)+halfWidth<=ctx.chromosomes[g.chrom]).slice(0,6);
        if (!genes.length) {
            card.append(state('No ranked gene has a verified strand and full ±2 kb TSS window for this profile.'));
            return;
        }
        const lib=select(ctx.experiment.replicates.map(id=>[id,id]));
        const area=el('div');
        const form=el('div',null,'chip-controls');
        let pending;
        const go=button('Load TSS signals',load);
        form.append(field('Signal library',lib),go);
        card.append(note('Signal within ±2 kb of up to six highest-ranked annotated promoter genes. '+
            'Each row is oriented from upstream to downstream. The profile averages measured CPM across these genes in 100 bp bins.'),form,area);
        lib.addEventListener('change',()=>{
            pending?.abort();
            go.disabled=false;
            area.replaceChildren();
        });
        async function load() {
            const finishLoading = window.MultiSAIDLoading?.start("Loading chromatin data…");
            try {
                pending?.abort();
                const req=pending=subrequest(ctx.signal);
                go.disabled=true;
                const sample=lib.value;
                const matrix=[];
                try {
                    for (const g of genes) {
                        area.replaceChildren(state('Reading '+sample+' · '+g.symbol+'…'));
                        const interval={chrom:g.chrom,start:anchor(g)-halfWidth,end:anchor(g)+halfWidth};
                        const reads=await readTrack(ctx.experiment,sample,interval,bins,req.signal);
                        if (req.signal.aborted) return;
                        if (reads.length !== bins || reads.some((b,i)=>b.start!==interval.start+i*width || b.end!==interval.start+(i+1)*width)) {
                            throw new Error('The returned TSS signal bins do not align to the archived gene windows.');
                        }
                        const values=reads.map(b=>b.value);
                        matrix.push(g.strand==='-' ? values.reverse() : values);
                    }
                    const scaled=Array.from({length:bins},(_,i)=>{
                        const observed=matrix.map(row=>row[i]).filter(Number.isFinite);
                        return {start:-halfWidth+width*i,end:-halfWidth+width*(i+1),genes:observed.length,
                            value:observed.length?observed.reduce((sum,v)=>sum+v,0)/observed.length:null};
                    });
                    const heat = svg('svg',{viewBox:'0 0 800 '+(genes.length*28+45),class:'chip-chart',role:'img',
                        'aria-label':'Strand-aligned CPM by promoter gene, −2 kb to +2 kb'});
                    const max=Math.max(0,...matrix.flat().filter(Number.isFinite));
                    for (const [j,g] of genes.entries()) {
                        heat.append(svg('text',{x:134,y:20+j*28,'text-anchor':'end'},g.symbol));
                        for (const [i,value] of matrix[j].entries()) {
                            const intensity=Number.isFinite(value)?(max?value/max:0):null;
                            const x=140+i*16;
                            const rect=svg('rect',{x,y:6+j*28,width:15,height:22,
                                fill:intensity===null?'#e2e2e2':'rgb('+[229-188*intensity,240-133*intensity,249-92*intensity].map(Math.round).join(',')+')'});
                            rect.append(svg('title',{},g.symbol+' · '+scaled[i].start+' to '+scaled[i].end+' bp · '+metric(value)+' CPM'));
                            heat.append(rect);
                        }
                    }
                    for (const [x,label] of [[140,'−2 kb'],[460,'TSS'],[780,'+2 kb']]) {
                        heat.append(svg('text',{x,y:genes.length*28+24,'text-anchor':x===140?'start':x===780?'end':'middle'},label));
                    }
                    area.replaceChildren(note(sample+' · '+genes.length+' ranked genes · mean CPM over covered bases per gene/bin'),
                        bars(scaled,{start:-halfWidth,end:halfWidth},'Mean CPM at selected TSSs','Distance from TSS (bp)'),
                        el('h4','Strand-aligned histone signal'),chartFrame(heat),
                        note('Blue increases from 0 to '+metric(max)+' CPM; gray indicates no covered bases.'),
                        details('Inspect TSS values',table('TSS-centered CPM',['Relative start','Relative end','Measured genes','Mean CPM',...genes.map(g=>g.symbol)],
                            scaled.map((b,i)=>[b.start,b.end,b.genes,metric(b.value),...matrix.map(r=>metric(r[i]))]))));
                } catch (error) {
                    if (!req.signal.aborted) area.replaceChildren(state(error.message));
                } finally {
                    if (pending===req) go.disabled=false;
                }
            } finally {
                finishLoading?.();
            }
        }
    }

    function landscape(ctx,data,jump) {
        if (data.chromosomePeaks) {
            const counts=Object.entries(data.chromosomePeaks).sort((a,b)=>b[1]-a[1]);
            if (counts.length && counts.reduce((sum,row)=>sum+row[1],0)===data.annotation.peakCount) {
                const distribution=block(ctx.sections.landscape,'Genome-wide peak distribution');
                const plot=el('div',null,'chip-ranked-chart');
                const highest=Math.max(1,counts[0][1]);
                for (const [chrom,count] of counts.slice(0,10)) {
                    const row=el('div',null,'chip-ranked-row');
                    const bar=svg('svg',{viewBox:'0 0 100 10',preserveAspectRatio:'none',role:'img','aria-label':fmt.format(count)+' peaks'});
                    bar.append(svg('rect',{x:0,y:1,width:100*count/highest,height:8,fill:'#387aa8'}));
                    row.append(el('span',chrom),bar,el('span',fmt.format(count)));
                    plot.append(row);
                }
                distribution.append(note(metric(data.annotation.peakCount)+' final archive peaks · top '+Math.min(10,counts.length)+
                    ' contigs by peak count · '+ctx.experiment.assembly),plot,
                    details('All contigs',table('Final peak counts by contig',['Contig','Peaks'],counts.map(([k,v])=>[k,metric(v)]))));
            }
        }
        const card=block(ctx.sections.landscape,'Signal at highest-ranked consensus regions');
        const lib=select(data.libraries.map(s=>[s.gsm,s.gsm]));
        const form=el('div',null,'chip-controls');
        const holder=el('div');
        form.append(field('Library',lib));
        card.append(form,holder);
        function draw() {
            const library=data.libraries.find(s=>s.gsm===lib.value);
            const regions=library.regions.slice(0,10);
            if (!regions.length) {
                holder.replaceChildren(state('No ranked consensus regions were archived for this library.'));
                return;
            }
            const max=Math.max(1,...regions.map(row=>row.cpm));
            const fig=el('div',null,'chip-ranked-chart');
            for (const row of regions) {
                const item=el('div',null,'chip-ranked-row');
                const value=svg('svg',{viewBox:'0 0 100 10',preserveAspectRatio:'none',role:'img','aria-label':metric(row.cpm)+' CPM'});
                value.append(svg('rect',{x:0,y:1,width:100*row.cpm/max,height:8,fill:'#387aa8'}));
                item.append(locusButton(locusName(row),row,jump,library.gsm),value,el('span',metric(row.cpm)));
                fig.append(item);
            }
            holder.replaceChildren(note(library.gsm+' · top '+regions.length+' archived regions by normalized count (CPM)'),fig);
        }
        lib.addEventListener('change',draw);
        draw();
        tssProfiles(ctx,data);
    }

    function enrichment(ctx,data) {
        const motif=data?.motif;
        if (!motif) {
            ctx.sections.enrichment.append(state('No archived sequence motif test for this experiment.'));
            return;
        }
        const card=block(ctx.sections.enrichment,'Sequence motif enrichment');
        if (!motif.rows?.length) {
            card.append(state([motif.status,motif.reason].filter(Boolean).join(' · ') || 'No archived motif results for this experiment.'));
            return;
        }
        card.append(note('Target sequences: '+metric(motif.targets)+' · background sequences: '+metric(motif.background)+
            '. Adjusted P values are reported within this experiment.'),
            table('Archived sequence motif rankings',['Rank','Motif','TF annotation','P value','Adjusted P'],
                motif.rows.map(row=>[row.rank,row.id,row.tf || '—',row.p,row.q])));
    }

    function fullMatrix(ctx, kind, jump) {
        const regions = kind === 'regions';
        const root = regions ? ctx.sections.matrix : ctx.sections.genes;
        const panel = block(root, regions ? 'Complete consensus-region matrix' : 'Complete gene matrix');
        const exp = ctx.experiment;
        const disclosure = el('details',null,'chip-details');
        const caption = regions ? 'Browse all quantified regions' : 'Browse all quantified genes';
        disclosure.append(el('summary',caption));
        panel.append(disclosure);
        const controls = el('form',null,'chip-controls');
        const range = el('input');
        range.placeholder = 'Chromosome:start-end';
        controls.append(field('Filter '+kind+' by locus',range));
        const gene = el('input');
        if (!regions) {
            gene.placeholder = 'Symbol or Ensembl ID';
            controls.append(field('Exact gene',gene));
        }
        const submit = el('button','Apply filters','chip-button');
        submit.type='submit';
        controls.append(submit);
        const current = el('div');
        disclosure.append(controls,current);
        let activeRequest;
        let params={};
        function apply() {
            const text=range.value.trim();
            const criteria={};
            if (text) {
                const match=/^([^\s:]+):([\d,]+)\s*[-–]\s*([\d,]+)$/.exec(text);
                const start=match?Number(match[2].replaceAll(',','')):null;
                const end=match?Number(match[3].replaceAll(',','')):null;
                if (!match || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end<=start ||
                    !Object.hasOwn(ctx.chromosomes || {},match[1]) || end>ctx.chromosomes[match[1]]) {
                    activeRequest?.abort();
                    current.replaceChildren(state('Enter a valid 0-based, half-open interval on '+exp.assembly+'.'));
                    return;
                }
                Object.assign(criteria,{chrom:match[1],start,end});
            }
            if (!regions && gene.value.trim()) criteria.q=gene.value.trim();
            params=criteria;
            load(0);
        }
        async function load(offset) {
            const finishLoading = window.MultiSAIDLoading?.start("Loading chromatin data…");
            try {
                activeRequest?.abort();
                const request=activeRequest=subrequest(ctx.signal);
                current.replaceChildren(state('Loading archived '+kind+'…'));
                const query=new URLSearchParams({kind,experiment:exp.id,offset,...params});
                try {
                    const res=await fetch('/api/chromatin/matrix?'+query,{signal:request.signal});
                    const data=await res.json();
                    if (!res.ok) throw new Error(data.error || 'The archive query failed.');
                    if (request.signal.aborted) return;
                    const {rows,columns,samples,limit,total,next_offset:next}=data;
                    if (data.experiment!==exp.id || data.kind!==kind || data.offset!==offset || !Number.isSafeInteger(limit) || limit<=0 ||
                        !Number.isSafeInteger(total) || total<0 || !Array.isArray(rows) || rows.length!==Math.min(limit,Math.max(0,total-offset)) ||
                        next!==(total>offset+rows.length ? offset+rows.length : null) ||
                        !Array.isArray(samples) || samples.length!==exp.replicates.length || !exp.replicates.every(gsm=>samples.includes(gsm))) {
                        throw new Error('Matrix response did not match this experiment and page.');
                    }
                    const schema=regions ? ['Region','Chrom','Start','End',...samples.flatMap(gsm=>[gsm+' counts',gsm+' CPM'])] :
                        ['Ensembl ID','Symbol','Chrom','Start','End','Strand','Promoter peak signal','Distance-weighted peak score'];
                    if (JSON.stringify(columns)!==JSON.stringify(schema) || rows.some(row=>!Array.isArray(row) || row.length!==columns.length)) {
                        throw new Error('Unexpected matrix column layout.');
                    }
                    if (!rows.length) {
                        current.replaceChildren(state('No matching quantified '+kind+'.'));
                        return;
                    }
                    const cells=rows.map(row=>{
                        const shown=row.map(value=>typeof value==='number'?metric(value):value);
                        const i=regions ? 1 : 2;
                        shown[regions?0:1]=locusButton(row[regions?0:1] || row[0],{chrom:row[i],start:row[i+1],end:row[i+2]},jump);
                        return shown;
                    });
                    const prev=button('Previous '+kind,()=>load(Math.max(0,offset-limit)));
                    const forward=button('Next '+kind,()=>load(next));
                    prev.disabled=offset===0;
                    forward.disabled=next===null;
                    const pager=el('div',null,'chip-actions');
                    pager.append(prev,forward);
                    current.replaceChildren(note(fmt.format(offset+1)+'–'+fmt.format(offset+rows.length)+' of '+fmt.format(total)+' quantified '+kind),
                        note(data.units),
                        table(regions?'Complete consensus-region matrix':'Complete gene matrix',columns,cells),pager);
                } catch (error) {
                    if (!request.signal.aborted) current.replaceChildren(state(error.message),button('Retry matrix query',()=>load(offset)));
                }
            } finally {
                finishLoading?.();
            }
        }
        controls.addEventListener('submit',event=>{ event.preventDefault();apply(); });
        disclosure.addEventListener('toggle',()=>{
            if (disclosure.open) apply();
            else activeRequest?.abort();
        });
    }

    async function libraryConcordance(ctx) {
        const finishLoading = window.MultiSAIDLoading?.start("Loading library concordance…");
        try {
            const {experiment,concordance,signal}=ctx;
            const host=block(concordance,'Within-experiment library concordance');
            if (experiment.replicates.length===1) {
                host.append(note('One source library. Within-experiment concordance requires at least two.'));
                return;
            }
            const loading=state('Loading paired-library QC…');
            host.append(loading);
            try {
                const response=await fetch('/assets/chip-library-qc-20261202.json',{signal});
                if (!response.ok) throw Error();
                const released=await response.json();
                const data=released.experiments[experiment.id];
                if (released.status!=='HOLD' || data?.study!==experiment.study || data.assembly!==experiment.assembly
                    || data.libraries.length!==experiment.replicates.length || !experiment.replicates.every(gsm=>data.libraries.includes(gsm))
                    || data.pairs.length!==data.libraries.length*(data.libraries.length-1)/2) throw Error();
                const rows=data.pairs.map(p=>[p.a,p.b,metric(p.group.either_positive),metric(p.rhoPositive),
                    metric(p.peak.either_positive),metric(p.peakRhoPositive)]);
                loading.remove();
                host.append(note('Scientific use HOLD. Spearman correlations compare regions with signal in either library. The second estimate restricts those regions to ones overlapping this experiment’s archived peaks.'),
                    table('Library concordance by region set',['Library A','Library B','Positive group regions','Spearman ρ · group',
                        'Positive peak-overlap regions','Spearman ρ · peak overlap'],rows));
                const more=el('details');
                more.append(el('summary','Region counts and additional correlations'),
                    table('Group regions and signal agreement',['Library A','Library B','Count unit','Group regions','Positive A','Positive B','Positive in both','Positive Jaccard','Spearman ρ · all regions','Pearson r · log₂(1 + CPM), positive union'],
                        data.pairs.map(p=>[p.a,p.b,p.unit,...[p.group.regions,p.group.positive_a,p.group.positive_b,p.group.both_positive,p.jaccard,p.rhoAll,p.pearson].map(metric)])),
                    table('Peak-restricted region counts',['Library A','Library B','Archived peaks','Overlapping group regions','Positive in both','Spearman ρ · all overlapping regions'],
                        data.pairs.map(p=>[p.a,p.b,...[p.peak.native_peaks,p.peak.overlap_regions,p.peak.both_positive,p.peakRhoAll].map(metric)])));
                host.append(more);
            } catch { if (!signal.aborted) loading.textContent='Paired-library QC could not be loaded. Reload to retry.'; }
        } finally {
            finishLoading?.();
        }
    }

    window.renderChipAnalysis = function(ctx) {
        if (ctx.concordance) libraryConcordance(ctx);
        const {record,experiment,sections,studyEvidence} = ctx;
        for (const section of Object.values(sections)) section.classList.add('chip-analysis');
        const review=window.paperReview;
        if (review?.relevant(experiment.study,experiment.replicates)) {
            const host=block(sections.regions,'Paper comparison');
            host.id='paper-comparison';
            host.append(note('Reviewed 2 Dec 2026 · exploratory use (HOLD). Original release matrices, signal tracks and peak annotations retain their archive definitions.'));
            review.show({study:experiment.study,samples:experiment.replicates,host,element:el,table,signal:ctx.signal})
                .catch(error=>{if (!ctx.signal.aborted) host.append(state(error.message));});
        }
        const jump=genomeBrowser(ctx);
        if (document.querySelector('[data-chip-browser][data-chip-matrices]')) {
            fullMatrix(ctx,'regions',jump);
            fullMatrix(ctx,'genes',jump);
        }
        const data=studyEvidence?.experiments?.[experiment.id];
        const differential=block(sections.differential,'Differential regions');
        {
            const landscapePanel=block(sections.landscape,'Reference TSS profiles and heatmaps');
            const refs={landscape:landscapePanel,differential};
            if (window.renderHistoneArchive) {
                window.renderHistoneArchive(ctx,jump,refs,{el,svg,state,note,button,field,select,table,details,locusButton})
                    .catch(error=>{if (!ctx.signal?.aborted) differential.append(state(error.message));});
            } else {
                for (const box of Object.values(refs)) box.append(state('The archive viewer could not be loaded.'));
            }
        }
        if (!data || experiment.id!==record.id || data.assembly!==experiment.assembly || data.study!==experiment.study) {
            for (const id of ['landscape','matrix','regions','genes']) {
                sections[id].append(state('The checked analysis summary for this experiment is unavailable.'));
            }
            enrichment(ctx,null);
            return;
        }
        landscape(ctx,data,jump);
        signalMatrix(ctx,data,jump);
        annotationPanel(ctx,data,jump);
        genePanel(ctx,data,jump);
        enrichment(ctx,data);
    };
})();
