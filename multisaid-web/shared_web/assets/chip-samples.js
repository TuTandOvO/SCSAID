(() => {
    'use strict';

    const root = document.querySelector('[data-chip-browser]');
    if (!root) return;

    const url = new URL(location.href);
    // The production build injects this link only when the overlap service is enabled.
    const overlap = root.previousElementSibling?.querySelector('a[href="/assays/chromatin/overlap/"]');
    function placeOverlap(parent) {
        if (!overlap || !parent) return;
        const previous = overlap.parentElement;
        overlap.classList.add('chip-overlap-link');
        parent.append(overlap);
        if (previous?.matches('p.wrap') && !previous.textContent.trim()) previous.remove();
    }
    const controller = new AbortController();
    const {signal} = controller;
    window.addEventListener('pagehide', event => { if (!event.persisted) controller.abort(); });
    const assayNames = {CHIP: 'ChIP-seq', CUTTAG: 'CUT&Tag', CUTRUN: 'CUT&RUN'};
    const sectionsInfo = [
        ['overview', 'Overview', 'specimen-card'],
        ['genome', 'Genome Browser', 'peak-track'],
        ['landscape', 'Histone Signal Landscape', 'accessibility-track'],
        ['matrix', 'Signal Matrix', 'cell-signals'],
        ['regions', 'Histone Peaks & Annotation', 'tagged-nucleosome'],
        ['differential', 'Differential Regions', 'differential-bars'],
        ['genes', 'Gene-associated Histone Signals', 'regulatory-element'],
        ['enrichment', 'Functional Enrichment', 'pathway-enrichment'],
        ['chromhmm', 'ChromHMM Segmentation', 'peak-track'],
        ['state-agreement', 'ChromHMM Comparison', 'cell-signals'],
    ];
    const number = new Intl.NumberFormat('en-US');
    const percent = new Intl.NumberFormat('en-US', {maximumFractionDigits: 2});

    function el(tag, value, className) {
        const item = document.createElement(tag);
        if (value !== null && value !== undefined) item.textContent = value;
        if (className) item.className = className;
        return item;
    }

    function link(label, href) {
        const a = el('a', label);
        a.href = href;
        return a;
    }

    function geo(id) {
        return link(id, 'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=' + encodeURIComponent(id));
    }

    function factList(items, className) {
        const dl = el('dl', null, className);
        for (const [name, value] of items) {
            const row = el('div');
            const data = el('dd');
            data.append(value ?? 'Not reported');
            row.append(el('dt', name), data);
            dl.append(row);
        }
        return dl;
    }

    function speciesName(raw) {
        return raw === 'human' ? 'Human' : raw === 'mouse' ? 'Mouse' : raw;
    }

    // Retry an interrupted read once. Never retry a rejected accession, a
    // rate limit, malformed JSON or a scientific consistency check.
    async function json(path) {
        const get = () => fetch(path, {headers: {Accept: 'application/json'}, signal});
        let response;
        try {
            response = await get();
        } catch (error) {
            if (signal.aborted || !(error instanceof TypeError)) throw error;
        }
        if (!response || ([408, 502, 503, 504].includes(response.status) && !response.headers.has('Retry-After'))) {
            await new Promise(resolve => setTimeout(resolve, 950));
            signal.throwIfAborted();
            response = await get();
        }
        if (!response.ok) throw new Error('The archive could not serve this request.');
        return response.json();
    }

    function backUrl(from = url) {
        const next = new URL(url.pathname, url.origin);
        for (const key of ['species', 'study', 'platform', 'assay', 'target', 'condition', 'tissue', 'q', 'page', 'offset', 'sort', 'order']) {
            if (from.searchParams.has(key)) next.searchParams.set(key, from.searchParams.get(key));
        }
        return next.pathname + next.search;
    }

    function matchesLibraries(ids, libraries) {
        return Array.isArray(ids) && ids.length === libraries.length &&
            new Set(ids).size === ids.length && libraries.every(gsm => ids.includes(gsm));
    }

    const curationIndex = () => json('/assets/epigenomics-metadata-json.txt').catch(() => null);
    function metadataDownload() {
        const a = link('Download ATAC and Histone metadata (TSV)', '/assets/epigenomics-metadata-tsv.txt');
        a.download = 'epigenomics-metadata.tsv';
        return a;
    }

    function curatedExperiment(index, experiment) {
        const row = index?.chromatin?.[experiment.id];
        if (!row || row.study !== experiment.study || row.species !== experiment.species ||
            row.assay !== assayNames[experiment.assay] || row.target !== experiment.target ||
            !matchesLibraries(row.members, experiment.replicates) ||
            !matchesLibraries(Object.keys(row.libraries || {}), experiment.replicates) ||
            row.members.some(gsm => !row.libraries[gsm]) ||
            ![row.condition, row.tissue].every(values =>
                Array.isArray(values) && values.every(value => typeof value === 'string'))) return null;
        return row;
    }

    function targetLabel(experiment, curated) {
        return curated?.mark === null ? experiment.target + ' (conflicting records)' : experiment.target;
    }

    function loadCatalog() {
        return json('/api/review/chromatin/catalog').then(data => {
            const entries = data.experiments;
            if (!Array.isArray(entries) || entries.length === 0 || data.summary?.experiments !== entries.length ||
                new Set(entries.map(item => item.id)).size !== entries.length) throw new Error('Incomplete archive catalog.');
            return data;
        });
    }

    function showError(message, back, retryAction) {
        const panel = el('div', null, 'chip-status');
        const text = el('p', message);
        text.setAttribute('role', 'status');
        const retry = el('button', 'Retry');
        retry.type = 'button';
        if (retryAction) retry.addEventListener('click', retryAction);
        panel.append(text);
        if (retryAction) panel.append(retry);
        if (back) panel.append(link('Return to Sample Browser', backUrl()));
        root.replaceChildren(panel);
    }

    async function browse() {
        const finishLoading = window.MultiSAIDLoading?.start("Loading chromatin datasets…");
        try {
            const [catalog, metadata, index] = await Promise.all([
                loadCatalog(), json('/assets/chip-evidence/catalog.json').catch(() => null), curationIndex(),
            ]);
            const records = catalog.experiments.map(exp => {
                const candidate = metadata?.experiments?.[exp.id];
                const meta = candidate && candidate.study === exp.study && candidate.assembly === exp.assembly &&
                    candidate.target === exp.target && candidate.assay === exp.assay && candidate.species === exp.species &&
                    matchesLibraries(candidate.samples, exp.replicates) ? candidate : null;
                const curated = curatedExperiment(index, exp);
                return {
                    id: exp.id, sample: exp.replicates, study: exp.study, species: exp.species,
                    platform: assayNames[exp.assay] || exp.assay, target: exp.target,
                    curated, condition: curated?.condition || meta?.conditions || [], tissue: curated?.tissue || meta?.tissues || [],
                    titles: meta?.titles || [], annotations: Object.values(curated?.libraries || {}).flatMap(lib =>
                        [lib.identity, lib.disease, lib.treatment, lib.genotype, lib.stage, lib.site, lib.composition, lib.replicate]),
                };
            });
            const listing = el('div');
            root.replaceChildren(listing);
            const complete = records.every(row => row.curated);
            if (!complete) {
                const note = el('p', 'Curated metadata is unavailable for some experiments. Showing submitted values where available.', 'chip-status');
                note.setAttribute('role', 'status');
                root.prepend(note);
            }
            const facets = {species: 'Species', platform: 'Assays', target: 'Targets'};
            if (metadata || records.some(row => row.curated)) Object.assign(facets, {condition: 'Conditions', tissue: 'Tissues'});
            facets.study = 'Studies';
            const studies = new Set(records.map(item => item.study)).size;
            renderAssayCatalog({
                host: listing, records,
                title: 'Browse Histone ChIP/CUT Datasets',
                description: 'Browse ' + records.length + ' ChIP-seq, CUT&Tag and CUT&RUN experiments from ' + studies + ' studies by species, assay and target.',
                columns: {sample: 'Source libraries', study: 'Study', species: 'Species', platform: 'Assay',
                    target: 'Target', condition: 'Condition', tissue: 'Tissue'},
                facets,
                secondaryFacets: ['study'],
                defaultSort: 'sample',
                unit: 'experiments',
                formatCell: (r, key) => key === 'target' ? targetLabel(r, r.curated) : null,
                searchText: r => [r.id, r.sample, r.study, r.species, r.platform, targetLabel(r, r.curated),
                    r.condition, r.tissue, r.titles, r.annotations].flat().join(' '),
            });
            if (complete) listing.querySelector('.page-hero__description').append(' ', metadataDownload());
            const focused = document.activeElement === shortcut;
            listing.querySelector('.page-hero__inner').append(shortcut);
            if (focused) shortcut.focus({preventScroll: true});
            const selection = listing.querySelector('#view-selected');
            if (overlap && selection) {
                const actions = el('div', null, 'chip-catalog-actions');
                selection.before(actions);
                placeOverlap(actions);
                actions.append(selection);
            }
            if (location.hash === '#catalog-search') {
                document.querySelector('#inventory-find-dataset')?.click();
                history.replaceState(null, '', location.pathname + location.search);
                return;
            }
            // Opening the browser from a detail page should return focus to the corresponding row.
            const referrer = document.referrer ? new URL(document.referrer) : null;
            if (referrer?.origin === url.origin && referrer.pathname === url.pathname) {
                const previous = referrer.searchParams.get('dataset');
                const trigger = [...listing.querySelectorAll('a.cell-link')].find(a =>
                    new URL(a.href).searchParams.get('dataset') === previous);
                if (!focused) trigger?.focus();
            }
        } finally {
            finishLoading?.();
        }
    }

    function makeNavigation() {
        const aside = el('aside', null, 'mi-index');
        aside.setAttribute('aria-label', 'Experiment navigation');
        const back = link('←  Sample Browser', backUrl());
        back.className = 'mi-back';
        const nav = el('nav');
        nav.setAttribute('aria-label', 'Experiment analyses');
        const ns = 'http://www.w3.org/2000/svg';
        let group;
        for (const [id, label, symbol] of sectionsInfo) {
            if (id === 'overview' || id === 'regions' || id === 'chromhmm') {
                const name = id === 'overview' ? 'Data exploration' : id === 'chromhmm' ? 'Local analysis' : 'Downstream analysis';
                group = el('div', null, 'chip-nav-group');
                group.setAttribute('role','group');
                group.setAttribute('aria-label',name);
                group.append(el('h3',name));
                nav.append(group);
            }
            const a = link(label, '#' + id);
            const svg = document.createElementNS(ns, 'svg');
            svg.classList.add('concept-icon');
            svg.setAttribute('width', 16);
            svg.setAttribute('height', 16);
            svg.setAttribute('aria-hidden', 'true');
            const use = document.createElementNS(ns, 'use');
            use.setAttribute('href', '/assets/vellum-icons.svg#' + symbol);
            svg.append(use);
            a.prepend(svg);
            group.append(a);
        }
        aside.append(back, nav);
        placeOverlap(aside);
        return aside;
    }

    function trackNavigation(nav, observed) {
        const links = [...nav.querySelectorAll('nav a')];
        let anchored = observed.find(section => '#' + section.id === location.hash);
        let scheduled = false;
        function update() {
            scheduled = false;
            // Native anchor scrolling applies the document padding and the target margin.
            const header = innerWidth < 1200 ? nav.getBoundingClientRect().bottom : 50;
            const margin = parseFloat(getComputedStyle(observed[1]).scrollMarginTop) || 0;
            const padding = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
            const line = Math.max(header + 36, margin + padding + 2);
            let active = 0;
            observed.forEach((sec, i) => { if (sec.getBoundingClientRect().top <= line) active = i; });
            links.forEach((a, i) => {
                if (i === active) a.setAttribute('aria-current', 'location');
                else a.removeAttribute('aria-current');
            });
        }
        function schedule() {
            if (!scheduled) { scheduled = true; requestAnimationFrame(update); }
        }
        function dropAnchor() { anchored = null; }
        for (const type of ['touchstart', 'wheel', 'keydown', 'pointerdown']) {
            window.addEventListener(type, dropAnchor, {passive: true});
        }
        window.addEventListener('hashchange', () => {
            anchored = observed.find(section => '#' + section.id === location.hash);
            schedule();
        });
        window.addEventListener('scroll', schedule, {passive: true});
        window.addEventListener('resize', schedule);
        const observer = new ResizeObserver(() => {
            if (anchored) anchored.scrollIntoView({block: 'start'});
            schedule();
        });
        observed.forEach(section => observer.observe(section));
        if (anchored) anchored.scrollIntoView({block: 'start'});
        update();
    }

    // Decode locally supplied ChromHMM models. Each input starts at bin zero of one chromosome.
    function readStateModel(text) {
        const lines=text.replace(/^\uFEFF/,'').trimEnd().split(/\r?\n/);
        const [s,m,prefix]=lines.shift().split('\t');
        const n=Number(s), marks=Number(m);
        if (!/^[1-9]\d?$/.test(s) || !/^[1-9]\d?$/.test(m) || n>40 || marks>64 ||
            !/^[A-Za-z]$/.test(prefix||'')) throw Error('Use a ChromHMM model with up to 40 states and 64 marks.');
        const initial=new Float64Array(n).fill(NaN);
        const transitions=new Float64Array(n*n).fill(NaN);
        const emissions=new Float64Array(n*marks*2).fill(NaN);
        const names=Array(marks).fill(null);
        function index(value,size,base) {
            const i=Number(value)-base;
            if (!/^\d+$/.test(value) || i<0 || i>=size) throw Error('Invalid state, mark or symbol in model.');
            return i;
        }
        for (const line of lines) {
            const [key,id,...fields]=line.split('\t');
            const row=index(id,n,1);
            const value=fields.pop();
            let matrix, pos;
            if (key==='probinit' && fields.length===0) {
                matrix=initial;pos=row;
            } else if (key==='transitionprobs' && fields.length===1) {
                matrix=transitions;pos=row*n+index(fields[0],n,1);
            } else if (key==='emissionprobs' && fields.length===3) {
                const col=index(fields[0],marks,0);
                const name=fields[1];
                if (!name.trim() || (names[col]!==null && names[col]!==name)) throw Error('Inconsistent mark names in model.');
                names[col]=name;
                matrix=emissions;pos=(row*marks+col)*2+index(fields[2],2,0);
            } else throw Error('Unrecognized model parameter.');
            if (!Number.isNaN(matrix[pos]) || !/^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value) ||
                !Number.isFinite(+value) || +value>1) throw Error('Repeated or invalid model probability.');
            matrix[pos]=+value;
        }
        for (const [matrix,width] of [[initial,n],[transitions,n],[emissions,2]]) {
            for (let i=0;i<matrix.length;i+=width) {
                let sum=0;
                for (let k=0;k<width;k++) sum+=matrix[i+k];
                if (!Number.isFinite(sum) || Math.abs(sum-1)>1e-8) throw Error('Missing or non-normalized model probabilities.');
            }
        }
        if (new Set(names).size!==marks) throw Error('Repeated mark name in model.');
        return {n,marks,prefix,names,initial,transitions,emissions};
    }

    const stateIdentifier=/^[A-Za-z0-9][A-Za-z0-9._:+-]{0,149}$/;
    const stateLimit=model=>Math.min(2500000,Math.floor(800000000/model.n/model.n));

    // BinarizeBed -peaks -e 1. Use a difference array so nested calls and
    // repeated intervals do not require revisiting every overlapping base.
    async function markCoverage(file,chrom,size,width,changes,task) {
        const limit=128*1024*1024;
        if (!file || !file.size || file.size>limit) throw Error('Supply a nonempty BED or narrowPeak file up to 128 MiB.');
        const signature=new Uint8Array(await file.slice(0,2).arrayBuffer());
        task.throwIfAborted();
        let stream=file.stream();
        if (signature[0]===31 && signature[1]===139) {
            if (typeof DecompressionStream==='undefined') throw Error('Unzip the peaks before opening them in this browser.');
            stream=stream.pipeThrough(new DecompressionStream('gzip'));
        } else if (/\.gz$/i.test(file.name)) throw Error('Invalid gzip header.');
        const reader=stream.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
        const cancel=()=>reader.cancel().catch(()=>{});
        task.addEventListener('abort',cancel,{once:true});
        let partial='',line=0,bytes=0,rows=0,hits=0;
        function parse(raw) {
            line++;
            if (raw.length>65536) throw Error('Peak line too long at line '+line+'.');
            if (!raw.trim() || /^(?:#|(?:track|browser) )/.test(raw)) return;
            const [ref,a,b]=raw.split('\t',3);
            if (!ref || /\s/.test(ref) || !/^\d+$/.test(a) || !/^\d+$/.test(b) || +a>=+b || +b>2147483647)
                throw Error('Expected tab-separated BED coordinates on line '+line+'.');
            rows++;
            if (ref!==chrom) return;
            if (+b>size) throw Error('Peak on line '+line+' exceeds the supplied chromosome length.');
            hits++;
            changes[Math.floor(+a/width)]++;
            changes[Math.min(Math.ceil(+b/width),changes.length-1)]--;
        }
        try {
            while (true) {
                task.throwIfAborted();
                const {done,value}=await reader.read();
                task.throwIfAborted();
                if (done) break;
                bytes+=value.length;
                if (bytes>limit) throw Error('Uncompressed peaks exceed 128 MiB.');
                const lines=(partial+decoder.decode(value,{stream:true})).split(/\r?\n/);
                partial=lines.pop();
                if (partial.length>65536) throw Error('Peak line too long.');
                for (const row of lines) parse(row);
                await new Promise(resolve=>setTimeout(resolve,0));
            }
            parse(partial+decoder.decode());
            if (!rows) throw Error('No peak records in this file.');
            return hits;
        } finally {
            task.removeEventListener('abort',cancel);
            cancel();
        }
    }

    async function buildPeakBins(model,{sample,chrom,size,width,files,allowAbsent},task) {
        task.throwIfAborted();
        if (!stateIdentifier.test(sample) || !stateIdentifier.test(chrom)) throw Error('Enter a sample and chromosome without spaces.');
        if (!Number.isInteger(width) || width<1 || width>1000000 || !Number.isInteger(size) || size<width || size>2147483647)
            throw Error('Enter a whole chromosome length covering at least one bin.');
        const count=Math.floor(size/width),stride=model.marks*2;
        const header=new Blob([sample+'\t'+chrom+'\n'+model.names.join('\t')+'\n']);
        if (count>stateLimit(model) || header.size+stride*count>128*1024*1024)
            throw Error('Too many bins for this model or binary table. Check the bin size.');
        if (files.length!==model.marks || files.some(f=>!f)) throw Error('Choose one peak file for each model mark.');
        const rows=new Uint8Array(stride*count),changes=new Int32Array(count+1);
        const summary=[];
        for (let i=0;i<model.marks;i++) {
            task.throwIfAborted();
            const name=model.names[i];
            changes.fill(0);
            let hits;
            try { hits=await markCoverage(files[i],chrom,size,width,changes,task); }
            catch (error) {
                task.throwIfAborted();
                throw Error(name+' · '+error.message);
            }
            if (!hits && !allowAbsent)
                throw Error(name+' has no peaks on '+chrom+'. Check the chromosome name or confirm absence for missing marks.');
            let depth=0,present=0;
            for (let j=0;j<count;j++) {
                depth+=changes[j];
                const offset=j*stride+i*2;
                rows[offset]=depth>0?49:48;
                rows[offset+1]=i===model.marks-1?10:9;
                if (depth>0) present++;
            }
            summary.push({name,present,hits});
        }
        if (!summary.some(s=>s.hits)) throw Error('No file contains '+chrom+'. Check the exact chromosome name.');
        return {table:new Blob([header,rows]),summary,remainder:size%width};
    }

    async function readStateBins(file,model,task) {
        const {marks,n,names,emissions}=model;
        if (!file.size || file.size>128*1024*1024) throw Error('Use an uncompressed binary text table up to 128 MiB.');
        const maxBins=stateLimit(model);
        const codes=new Uint32Array(Math.min(maxBins,Math.ceil(file.size/(marks*2))));
        const patterns=new Map(), weights=[];
        const decoder=new TextDecoder('utf-8',{fatal:true});
        let sample,chrom,partial='',line=0,length=0,missing=0;
        function add(row) {
            line++;
            if (line===1) {
                const pair=row.split('\t');
                if (pair.length!==2 || !pair.every(x=>stateIdentifier.test(x)))
                    throw Error('Expected a sample and chromosome separated by a tab.');
                [sample,chrom]=pair;
            } else if (line===2) {
                if (row!==names.join('\t')) throw Error('Mark names and order must match the fitted model.');
            } else {
                if (length>=codes.length) throw Error('This chromosome exceeds '+maxBins.toLocaleString('en-US')+' bins for this model.');
                if (row.length!==marks*2-1) throw Error('Incorrect mark count on line '+line+'.');
                let code=patterns.get(row);
                if (code===undefined) {
                    if (patterns.size>=100000) throw Error('More than 100,000 distinct observation patterns.');
                    const factors=new Float64Array(n).fill(1);
                    for (let j=0;j<marks;j++) {
                        const bit=row.charCodeAt(2*j)-48;
                        if (bit<0 || bit>2 || (j>0 && row[2*j-1]!=='\t')) throw Error('Use tab-separated 0, 1 or 2 on line '+line+'.');
                        if (bit!==2) for (let k=0;k<n;k++) factors[k]*=emissions[(k*marks+j)*2+bit];
                    }
                    code=weights.length;
                    weights.push(factors);
                    patterns.set(row,code);
                }
                if (row.includes('2')) missing++;
                codes[length++]=code;
            }
        }
        const chunk=512*1024;
        for (let i=0;i<file.size;i+=chunk) {
            task.throwIfAborted();
            const block=await file.slice(i,i+chunk).arrayBuffer();
            task.throwIfAborted();
            const lines=(partial+decoder.decode(block,{stream:true})).split(/\r?\n/);
            partial=lines.pop();
            if (partial.length>65536) throw Error('Line too long for a ChromHMM binary table.');
            for (const row of lines) add(row);
        }
        partial+=decoder.decode();
        if (partial) add(partial);
        if (!length) throw Error('No genomic bins in this file.');
        return {sample,chrom,codes:codes.subarray(0,length),weights,missing,
            patterns:model.training?Array.from(patterns.keys()):null};
    }

    // Checkpoints bound memory to one block of forward probabilities plus the output.
    async function decodeStateBins(model,bins,task,pause,stats=null) {
        const {n,initial,transitions}=model;
        const {codes,weights}=bins;
        const size=codes.length, span=4096;
        const labels=stats?null:new Uint8Array(size), confidence=stats?null:new Float64Array(size);
        const occupancy=stats?new Float64Array(n*weights.length):null;
        const checkpoints=[],forward=new Float64Array(n*span),previous=new Float64Array(n);
        let beta=new Float64Array(n).fill(1),temp=new Float64Array(n);
        let checkpointTime=performance.now();
        function advance(begin,end,collect=false) {
            for (let i=begin;i<end;i++) {
                const at=(i-begin)*n, likelihood=weights[codes[i]];
                let sum=0;
                for (let j=0;j<n;j++) {
                    let value=0;
                    if (!i) value=initial[j];
                    else for (let k=0;k<n;k++) value+=previous[k]*transitions[k*n+j];
                    forward[at+j]=value*likelihood[j];
                    sum+=forward[at+j];
                }
                if (!(sum>0)) throw Error('Zero likelihood at bin '+(i+1)+'. Check model and observations.');
                if (collect) stats.logLikelihood+=Math.log(sum);
                for (let j=0;j<n;j++) previous[j]=forward[at+j]/=sum;
            }
        }
        for (let start=0;start<size;start+=span) {
            task.throwIfAborted();
            checkpoints.push(previous.slice());
            advance(start,Math.min(start+span,size),Boolean(stats));
            if (performance.now()-checkpointTime>30) {await pause();checkpointTime=performance.now();}
        }
        for (let b=checkpoints.length-1;b>=0;b--) {
            task.throwIfAborted();
            const start=b*span, end=Math.min(start+span,size);
            previous.set(checkpoints[b]);
            advance(start,end);
            for (let i=end-1;i>=start;i--) {
                const at=(i-start)*n, likelihood=weights[codes[i]];
                let mode=0, best=-1, total=0;
                for (let j=0;j<n;j++) {
                    const v=forward[at+j]*beta[j];
                    total+=v;
                    if (v>best) {best=v;mode=j;}
                }
                if (!(total>0)) throw Error('Cannot normalize the posterior for bin '+(i+1)+'.');
                if (stats) {
                    for (let j=0;j<n;j++) {
                        const gamma=forward[at+j]*beta[j]/total;
                        occupancy[codes[i]*n+j]+=gamma;
                        if (!i) stats.initial[j]+=gamma;
                    }
                } else {
                    labels[i]=mode+1;
                    confidence[i]=best/total;
                }
                if (!i) break;
                let sum=0;
                for (let j=0;j<n;j++) {
                    let v=0;
                    for (let k=0;k<n;k++) v+=transitions[j*n+k]*likelihood[k]*beta[k];
                    sum+=v;
                    temp[j]=v;
                }
                if (!(sum>0)) throw Error('Cannot normalize the backward pass.');
                if (stats) {
                    // The previous alpha comes from the checkpoint at a block boundary.
                    const prior=at?forward:checkpoints[b],offset=at?at-n:0;
                    let denom=0;
                    for (let j=0;j<n;j++) denom+=prior[offset+j]*temp[j];
                    if (!(denom>0)) throw Error('Could not normalize the expected transitions.');
                    for (let j=0;j<n;j++) {
                        const factor=prior[offset+j]/denom;
                        for (let k=0;k<n;k++)
                            stats.transitions[j*n+k]+=factor*transitions[j*n+k]*likelihood[k]*beta[k];
                    }
                }
                for (let j=0;j<n;j++) temp[j]/=sum;
                const swap=beta;beta=temp;temp=swap;
            }
            if (performance.now()-checkpointTime>30) {await pause();checkpointTime=performance.now();}
        }
        task.throwIfAborted();
        if (stats) {
            for (let p=0;p<bins.patterns.length;p++) {
                for (let m=0;m<model.marks;m++) {
                    const bit=Number(bins.patterns[p][2*m]);
                    if (bit===2) continue;
                    for (let j=0;j<n;j++) stats.emissions[(j*model.marks+m)*2+bit]+=occupancy[p*n+j];
                }
            }
            return;
        }
        const boundaries=new Uint32Array(size+1);
        let segments=1;
        for (let i=1;i<size;i++) if (labels[i]!==labels[i-1]) boundaries[segments++]=i;
        boundaries[segments]=size;
        return {labels,confidence,boundaries:boundaries.subarray(0,segments+1)};
    }

    // Independent Bernoulli emissions and batch Baum-Welch across complete chromosomes.
    function stateWeights(model,sequence) {
        const {n,marks,emissions}=model;
        for (const [p,row] of sequence.patterns.entries()) {
            const w=sequence.weights[p].fill(1);
            for (let m=0;m<marks;m++) {
                const bit=Number(row[2*m]);
                if (bit!==2) for (let j=0;j<n;j++) w[j]*=emissions[(j*marks+m)*2+bit];
            }
        }
    }

    function stateModelText(model,trace) {
        const {n,marks,prefix,names,initial,transitions,emissions}=model;
        const lines=[[n,marks,prefix,trace.at(-1),trace.length-1]];
        for (let i=0;i<n;i++) lines.push(['probinit',i+1,initial[i]]);
        for (let i=0;i<n;i++) for (let j=0;j<n;j++) lines.push(['transitionprobs',i+1,j+1,transitions[i*n+j]]);
        for (let i=0;i<n;i++) for (let m=0;m<marks;m++) for (let b=0;b<=1;b++)
            lines.push(['emissionprobs',i+1,m,names[m],b,emissions[(i*marks+m)*2+b]]);
        return lines.map(row=>row.join('\t')).join('\n')+'\n';
    }

    function initializeStates(model,sequences) {
        const {n,marks}=model;
        const counts=new Map(),observed=new Set();
        for (const seq of sequences) {
            const frequencies=new Uint32Array(seq.patterns.length);
            for (const p of seq.codes) frequencies[p]++;
            for (const [i,row] of seq.patterns.entries()) {
                for (let m=0;m<marks;m++) if (row[2*m]!=='2') observed.add(m);
                if (/[01]/.test(row)) counts.set(row,(counts.get(row)||0)+frequencies[i]);
            }
        }
        if (observed.size!==marks) throw Error('Each mark needs observed bins. Remove completely unmeasured marks.');
        const seeds=[...counts.keys()].sort((a,b)=>counts.get(b)-counts.get(a)||(a<b?-1:1));
        if (seeds.length<n) throw Error('Choose fewer states. Only '+seeds.length+' distinct patterns contain measurements.');
        for (let j=0;j<n;j++) {
            model.initial[j]=1/n;
            for (let k=0;k<n;k++) model.transitions[j*n+k]=j===k?0.9:0.1/(n-1);
            for (let m=0;m<marks;m++) {
                const prob=[0.1,0.9,0.5][Number(seeds[j][2*m])];
                model.emissions[(j*marks+m)*2]=1-prob;
                model.emissions[(j*marks+m)*2+1]=prob;
            }
        }
    }

    function updateStateModel(model,stats) {
        for (const [key,width] of [['initial',model.n],['transitions',model.n],['emissions',2]]) {
            const values=model[key],counts=stats[key];
            for (let i=0;i<values.length;i+=width) {
                let total=0;
                for (let j=0;j<width;j++) total+=counts[i+j];
                if (!total) continue;
                for (let j=0;j<width;j++) values[i+j]=(counts[i+j]+1e-12)/(total+width*1e-12);
            }
        }
    }

    // Read each mark once. Keep chromosome boundaries separate throughout binning and fitting.
    async function peakTrainingTables({sample,sizes,names,files,allowAbsent},width,n,iterations,task,report,sampleCount=1) {
        task.throwIfAborted();
        if (!stateIdentifier.test(sample)) throw Error('Enter a sample name without spaces.');
        if (!sizes?.size||sizes.size>65536) throw Error('Choose a chromosome sizes file up to 64 KiB.');
        if (!names.length||names.length>24||new Set(names).size!==names.length||!names.every(x=>stateIdentifier.test(x)))
            throw Error('Enter 1–24 unique mark names starting with a letter or number.');
        if (files.length!==names.length||files.some(f=>!f)) throw Error('Choose one peak file for each mark.');
        if (!Number.isInteger(width)||width<1||width>1000000||!Number.isInteger(n)||n<2||n>12||
            !Number.isInteger(iterations)||iterations<1||iterations>100) throw Error('Check bin size, states and iterations.');
        const chromosomes=new Map(),stride=names.length*2;
        let total=0;
        const lines=(await sizes.text()).split(/\r?\n/);
        task.throwIfAborted();
        for (const line of lines) {
            if (!line.trim()||line.startsWith('#')) continue;
            const fields=line.split('\t'),[chrom,length]=fields,size=+length;
            if (fields.length!==2||!stateIdentifier.test(chrom)||!/^\d+$/.test(length)||size<width||size>2147483647)
                throw Error('Use two tab-separated columns, chromosome and length in bp, with at least one complete bin.');
            if (chromosomes.has(chrom)) throw Error('Duplicate chromosome in sizes file. Check '+chrom+'.');
            const count=Math.floor(size/width);
            total+=count;
            const bins=total*sampleCount;
            if ((chromosomes.size+1)*sampleCount>64||count>stateLimit({n})||bins>16000000||bins*stride>128*1024**2||
                bins*n*n*(iterations+1)>6000000000)
                throw Error('Training limit exceeded. Use at most 64 sample and chromosome combinations. Try larger bins, fewer states or fewer iterations.');
            chromosomes.set(chrom,{size,count,remainder:size%width,summary:[]});
        }
        if (!total) throw Error('No chromosomes in the sizes file.');
        const changes=new Int32Array(total+chromosomes.size);
        let offset=0;
        for (const entry of chromosomes.values()) {
            entry.rows=new Uint8Array(entry.count*stride);
            entry.offset=offset;offset+=entry.count+1;
        }
        for (const [i,file] of files.entries()) {
            task.throwIfAborted();
            const name=names[i];
            report(name);
            changes.fill(0);
            try {
                if (/\.gz$/i.test(file.name)) {
                    const magic=new Uint8Array(await file.slice(0,2).arrayBuffer());
                    if (magic[0]!==31||magic[1]!==139) throw Error('Invalid gzip header.');
                }
                await stateBedLines(file,task,(chrom,a,b,label,line)=>{
                    const entry=chromosomes.get(chrom);
                    if (!entry) throw Error('Missing length for '+chrom+' at line '+line+'.');
                    if (b>entry.size) throw Error('Peak exceeds '+chrom+' length at line '+line+'.');
                    changes[entry.offset+Math.floor(a/width)]++;
                    changes[entry.offset+Math.min(entry.count,Math.ceil(b/width))]--;
                });
            } catch (error) {task.throwIfAborted();throw Error(name+' · '+error.message);}
            let covered=0;
            for (const [chrom,entry] of chromosomes) {
                const {rows,count,offset}=entry;
                let depth=0,present=0;
                for (let j=0;j<count;j++) {
                    if (j%262144===0) {
                        await new Promise(resolve=>setTimeout(resolve,0));task.throwIfAborted();
                    }
                    depth+=changes[offset+j];
                    rows[j*stride+2*i]=depth>0?49:48;
                    rows[j*stride+2*i+1]=i===names.length-1?10:9;
                    if (depth>0) present++;
                }
                if (!present&&!allowAbsent) throw Error(name+' has no complete bins with peaks on '+chrom+'. Check names or confirm absence.');
                entry.summary.push({name,present});
                covered+=present;
            }
            if (!covered) throw Error(name+' has no peaks in complete bins across the supplied chromosomes.');
        }
        for (const [chrom,entry] of chromosomes) {
            entry.table=new Blob([sample+'\t'+chrom+'\n'+names.join('\t')+'\n',entry.rows]);
            delete entry.rows;
        }
        return chromosomes;
    }

    // All samples share one chromosome axis and mark order. Keep each BED in its assigned slot.
    async function preparePeakSamples({samples,names,sizes,allowAbsent},width,n,iterations,task,report) {
        task.throwIfAborted();
        if (!samples.length||samples.length>64) throw Error('Use 1–64 samples.');
        const ids=new Set();
        for (const [i,{sample,files}] of samples.entries()) {
            if (!stateIdentifier.test(sample)||ids.has(sample))
                throw Error('Enter a unique sample name without spaces for sample '+(i+1)+'.');
            ids.add(sample);
            if (files.length!==names.length||files.some(f=>!f))
                throw Error(sample+' needs one peak file for each mark.');
        }
        // A chromosome name alone is ambiguous in a joint model. Group by sample first.
        const generated=new Map();
        for (const {sample,files} of samples) {
            task.throwIfAborted();
            try {
                const entries=await peakTrainingTables({sample,sizes,names,files,allowAbsent},width,n,iterations,
                    task,name=>report(sample+' · '+name),samples.length);
                generated.set(sample,entries);
            } catch (error) {
                task.throwIfAborted();
                throw Error(sample+' · '+error.message);
            }
        }
        return generated;
    }

    function jointPeakExample() {
        const samples=['SampleA','SampleB','SampleC'].map((sample,i)=>{
            const files=[0,1].map(k=>{
                const rows=[];
                for (const [j,chrom] of ['chrExample','chrSecond'].entries()) {
                    const offset=200*(i*12+j*23+k*8);
                    rows.push([chrom,offset+1,offset+3975],[chrom,25750+offset,28200+offset]);
                }
                return new Blob([rows.map(row=>row.join('\t')).join('\n')+'\n']);
            });
            return {sample,files};
        });
        return {samples,names:['MarkA','MarkB'],sizes:new Blob(['chrExample\t48015\nchrSecond\t48000\n'])};
    }

    // Each sample/chromosome is an independent sequence with shared model parameters.
    function matchedStateSamples(sequences,marks) {
        const samples=new Map(),lengths=new Map();
        for (const seq of sequences) {
            const {sample,chrom,codes}=seq;
            if (!samples.has(sample)) samples.set(sample,new Map());
            const byChrom=samples.get(sample);
            if (byChrom.has(chrom)) throw Error('Duplicate chromosome for '+sample+'.');
            if (lengths.has(chrom)&&lengths.get(chrom)!==codes.length)
                throw Error('Bin counts differ for '+chrom+'. Check the assembly, bin width and chromosome extent.');
            byChrom.set(chrom,seq);
            lengths.set(chrom,codes.length);
        }
        if (samples.size<2) throw Error('Joint fitting requires at least two sample names on line 1.');
        for (const [sample,byChrom] of samples) {
            if (byChrom.size!==lengths.size) throw Error('Include the same chromosomes for every sample. Check '+sample+'.');
            const seen=new Set();
            for (const seq of byChrom.values()) {
                for (const row of seq.patterns) {
                    for (let m=0;m<marks;m++) if (row[2*m]!=='2') seen.add(m);
                }
            }
            if (seen.size!==marks) throw Error('Each mark needs measured bins in '+sample+'.');
        }
        return samples;
    }

    async function compareJointStates(fit,left,right,active,pause) {
        const {model,samples}=fit,n=model.n;
        if (left===right||!samples.has(left)||!samples.has(right)) throw Error('Choose two different samples from this fit.');
        const totals={counts:new Uint32Array(n*n),measured:0,same:0,omitted:0};
        const rows=[];
        for (const [chrom,a] of samples.get(left)) {
            const b=samples.get(right).get(chrom);
            const counts=new Uint32Array(n*n);
            let measured=0,same=0;
            for (const seq of [a,b]) {
                active.throwIfAborted();
                // Keep one byte per bin for repeated comparisons. Zero marks incomplete observations.
                if (!seq.measuredLabels) {
                    const {labels}=await decodeStateBins(model,seq,active,pause);
                    const missing=seq.patterns.map(row=>row.includes('2'));
                    for (let i=0;i<labels.length;i++) if (missing[seq.codes[i]]) labels[i]=0;
                    seq.measuredLabels=labels;
                }
            }
            for (let i=0;i<a.codes.length;i++) {
                if (i%262144===0) {await pause();active.throwIfAborted();}
                const x=a.measuredLabels[i],y=b.measuredLabels[i];
                if (!x||!y) continue;
                counts[(x-1)*n+y-1]++;
                measured++;
                if (x===y) same++;
            }
            const omitted=a.codes.length-measured;
            for (let i=0;i<counts.length;i++) totals.counts[i]+=counts[i];
            totals.measured+=measured;totals.same+=same;totals.omitted+=omitted;
            rows.push({chrom,counts,measured,same,omitted});
        }
        return {left,right,rows,totals};
    }

    function jointStateText(fit,pair) {
        const {source,build,bin,model:{n,prefix}}=fit;
        const lines=[['source','assembly','bin_bp','sample_a','sample_b','chrom','state_a','state_b','bins','bp',
            'comparable_bins_on_chrom','excluded_bins_on_chrom']];
        for (const row of pair.rows) {
            for (let i=0;i<n;i++) for (let j=0;j<n;j++) {
                const count=row.counts[i*n+j];
                lines.push([source,build,bin,pair.left,pair.right,row.chrom,prefix+(i+1),prefix+(j+1),
                    count,count*bin,row.measured,row.omitted]);
            }
        }
        return lines.map(r=>r.join('\t')).join('\n')+'\n';
    }

    function jointExample() {
        const first=stateExample().observations.trimEnd().split('\n');
        const observations=first.slice(2);
        return ['SampleA','SampleB','SampleC'].flatMap((sample,i)=>['chrExample','chrSecond'].map((chrom,j)=>{
            const rows=observations.map((_,k)=>{
                const shifted=(k+i*8+j*23)%observations.length;
                return observations[j?observations.length-1-shifted:shifted];
            });
            return [sample+'\t'+chrom,first[1],...rows].join('\n')+'\n';
        }));
    }


    async function fitStateModel(files,n,limit,bin,task,pause,report,joint=false) {
        if (!Number.isInteger(n)||n<2||n>12||!Number.isInteger(limit)||limit<1||limit>100)
            throw Error('Use 2–12 states and 1–100 training iterations.');
        if (!files.length||files.length>64||files.reduce((s,f)=>s+f.size,0)>128*1024*1024)
            throw Error('Select 1–64 chromosome tables up to 128 MiB combined.');
        const first=await files[0].slice(0,65536).text();
        task.throwIfAborted();
        const names=first.split(/\r?\n/,3)[1]?.split('\t')||[],marks=names.length;
        if (!marks||marks>24||new Set(names).size!==marks||!names.every(s=>stateIdentifier.test(s)))
            throw Error('Use 1–24 unique mark names on line 2. Begin each with a letter or number.');
        const model={n,marks,names,prefix:'E',training:true,initial:new Float64Array(n),
            transitions:new Float64Array(n*n),emissions:new Float64Array(n*marks*2).fill(0.5)};
        const sequences=[];
        let size=0,patterns=0;
        for (const file of files) {
            const seq=await readStateBins(file,model,task);
            if (!joint&&sequences.length&&seq.sample!==sequences[0].sample) throw Error('Use one sample per fit or choose Fit samples jointly.');
            if (!joint&&sequences.some(s=>s.chrom===seq.chrom)) throw Error('Duplicate chromosome. Use one complete table per chromosome.');
            if (seq.codes.length*bin>2147483647) throw Error('Check chromosome length and bin size.');
            size+=seq.codes.length;patterns+=seq.patterns.length;
            if (size>16000000||patterns>150000||size*n*n*(limit+1)>6000000000)
                throw Error('Training limit exceeded. Use fewer iterations, states or complete chromosomes.');
            if (joint) seq.table=file;
            sequences.push(seq);
        }
        if (size===sequences.length) throw Error('Include adjacent bins to learn transitions.');
        sequences.sort((a,b)=>a.sample!==b.sample?(a.sample<b.sample?-1:1):a.chrom<b.chrom?-1:a.chrom===b.chrom?0:1);
        const samples=joint?matchedStateSamples(sequences,marks):null;
        initializeStates(model,sequences);
        const trace=[];
        for (let step=0;step<=limit;step++) {
            task.throwIfAborted();
            report(step,limit);
            await pause();
            const stats={logLikelihood:0,initial:new Float64Array(n),transitions:new Float64Array(n*n),
                emissions:new Float64Array(n*marks*2)};
            for (const seq of sequences) {
                stateWeights(model,seq);
                await decodeStateBins(model,seq,task,pause,stats);
            }
            task.throwIfAborted();
            const gain=step?(stats.logLikelihood-trace.at(-1))/size:Infinity;
            if (!Number.isFinite(stats.logLikelihood)||gain < -1e-8) throw Error('The fit became unstable. Try fewer states.');
            trace.push(stats.logLikelihood);
            if (step===limit||gain<1e-7) return {model,sequences,samples,trace,size,converged:gain<1e-7};
            updateStateModel(model,stats);
        }
    }

    function stateExample() {
        const model=['3\t2\tE\t-120.0\t10'];
        const markNames=['MarkA','MarkB'];
        const emission=[[0.04,0.03],[0.91,0.08],[0.72,0.93]];
        for (let j=1;j<=3;j++) model.push(['probinit',j,[0.8,0.12,0.08][j-1]].join('\t'));
        for (let j=1;j<=3;j++) for (let k=1;k<=3;k++)
            model.push(['transitionprobs',j,k,j===k?'0.9':'0.05'].join('\t'));
        for (let j=1;j<=3;j++) for (let m=0;m<2;m++) for (let v=0;v<=1;v++)
            model.push(['emissionprobs',j,m,markNames[m],v,v?emission[j-1][m]:1-emission[j-1][m]].join('\t'));
        const bins=['Demo\tchrExample',markNames.join('\t')];
        const patterns=['0\t0','1\t0','1\t1','0\t1','2\t1','2\t2'];
        for (let i=0;i<240;i++) {
            const k=[0,1,2,3,0,2,1,0,1,2,0,3,2,0,1,0,2,1,0,1,2,0,2,0][Math.floor(i/10)];
            bins.push(patterns[i%47===0?5:i%23===0?4:k]);
        }
        return {model:model.join('\n')+'\n',observations:bins.join('\n')+'\n'};
    }

    // Compare partitions by their bin memberships. State names are local to each model.
    function stateAgreement(counts,m,n) {
        const rows=Array(m).fill(0),cols=Array(n).fill(0);
        let total=0;
        counts.forEach((v,i)=>{rows[Math.floor(i/n)]+=v;cols[i%n]+=v;total+=v;});
        // The cross-products of pair counts exceed the safe integer range for whole genomes.
        const pairs=list=>list.reduce((sum,c)=>sum+BigInt(c)*BigInt(c-1)/2n,0n);
        const size=pairs([total]),a=pairs(rows),b=pairs(cols),den=(a+b)*size-2n*a*b;
        const ari=den===0n?null:Number(2n*(pairs(counts)*size-a*b))/Number(den);
        return {counts,rows,cols,total,ari};
    }

    async function stateBedLines(file,task,visit) {
        if (!file.size||file.size>128*1024**2) throw Error('Use nonempty BED files up to 128 MiB each.');
        const signature=new Uint8Array(await file.slice(0,2).arrayBuffer());
        task.throwIfAborted();
        let stream=file.stream();
        if (signature[0]===31&&signature[1]===139) {
            if (typeof DecompressionStream==='undefined') throw Error('Unzip the BED files first.');
            stream=stream.pipeThrough(new DecompressionStream('gzip'));
        }
        const reader=stream.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
        const cancel=()=>reader.cancel().catch(()=>{});
        task.addEventListener('abort',cancel,{once:true});
        let tail='',bytes=0,i=0,rows=0,next=0;
        function consume(s) {
            i++;
            if (s.length>65536) throw Error('BED line too long.');
            if (!s.trim()||/^(?:#|(?:track|browser) )/.test(s)) return;
            const [chrom,a,b,label]=s.split('\t',4);
            if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/.test(chrom)||!/^\d+$/.test(a)||!/^\d+$/.test(b)||
                +a>=+b||+b>2147483647) throw Error('Check BED coordinates at line '+i+'.');
            visit(chrom,+a,+b,label,i);rows++;
        }
        try {
            while (true) {
                task.throwIfAborted();
                const {done,value}=await reader.read();
                task.throwIfAborted();
                if (done) break;
                bytes+=value.length;
                if (bytes>128*1024**2) throw Error('Uncompressed BED exceeds 128 MiB.');
                const lines=(tail+decoder.decode(value,{stream:true})).split(/\r?\n/);
                tail=lines.pop();
                if (tail.length>65536) throw Error('BED line too long.');
                for (const s of lines) consume(s);
                if (bytes>=next) {
                    await new Promise(resolve=>setTimeout(resolve,0));
                    next=bytes+256*1024;
                }
            }
            consume(tail+decoder.decode());
            if (!rows) throw Error('No BED records in a selected file.');
        } finally {task.removeEventListener('abort',cancel);cancel();}
    }

    async function stateAxis(files,width,name,task) {
        const tracks=new Map(),states=new Set();
        let segments=0;
        for (const file of files) {
            await stateBedLines(file,task,(chrom,start,end,state,line)=>{
                if (!/^[A-Za-z0-9][A-Za-z0-9_.:+-]{0,79}$/.test(state||''))
                    throw Error('Check the fourth BED column in '+name+' at line '+line+'.');
                if (start%width||end%width)
                    throw Error(name+' has a segment off the '+width+' bp grid at line '+line+'.');
                if (!tracks.has(chrom)) tracks.set(chrom,{ends:[],labels:[],end:0});
                const t=tracks.get(chrom);
                if (start!==t.end) throw Error(name+' needs continuous, ordered segments from zero on '+chrom+' at line '+line+'.');
                states.add(state);
                if (++segments>1000000||tracks.size>64||states.size>40)
                    throw Error('Each model supports up to 1 million segments, 64 chromosomes and 40 states.');
                t.end=end;t.ends.push(end);t.labels.push(state);
            });
        }
        const labels=[...states].sort((a,b)=>a.localeCompare(b,'en',{numeric:true})||(a<b?-1:1));
        return {tracks,labels,index:new Map(labels.map((s,i)=>[s,i]))};
    }

    async function compareStateMaps({first,second,peaks,a,b,build,example=false},task,update) {
        if (!build||!first.length||!second.length) throw Error('Choose both segmentations and their shared assembly.');
        if (![a,b].every(x=>Number.isInteger(x)&&x>=1&&x<=1000000)||Math.max(a,b)%Math.min(a,b))
            throw Error('Use bin widths from 1 to 1,000,000 bp. The larger must be a multiple of the smaller.');
        if ([first,second,peaks].some(f=>f.length>64)||[...first,...second,...peaks].reduce((t,f)=>t+f.size,0)>256*1024**2)
            throw Error('Choose up to 64 files per input and 256 MiB combined.');
        const step=Math.min(a,b),wide=Math.max(a,b);
        update('Reading model A…');
        const left=await stateAxis(first,a,'Model A',task);
        update('Reading model B…');
        const right=await stateAxis(second,b,'Model B',task);
        const m=left.labels.length,n=right.labels.length;
        const tracks=new Map();
        let total=0,skipped=0,outside=0;
        if (left.tracks.size!==right.tracks.size) throw Error('Both models need the same chromosomes.');
        for (const [chrom,t] of left.tracks) {
            const u=right.tracks.get(chrom);
            if (!u) throw Error('Model B is missing '+chrom+'.');
            const full=Math.max(t.end,u.end),end=Math.min(t.end,u.end);
            if (Math.floor(full/wide)*wide!==end)
                throw Error('Model spans disagree on '+chrom+'. Use full chromosomes from the same assembly.');
            const size=end/step;
            total+=size;skipped+=(full-end)/step;
            if (total>32000000) throw Error('Choose up to 32 million shared bins.');
            tracks.set(chrom,{end,size,gap:(full-end)/step,mask:peaks.length?new Int32Array(size+1):null});
        }
        if (peaks.length) {
            update('Checking peak coverage…');
            let seen=0;
            for (const file of peaks) {
                let hits=0;
                await stateBedLines(file,task,(chrom,start,end)=>{
                    if (++seen>5000000) throw Error('Choose up to 5 million peak intervals.');
                    const t=tracks.get(chrom);
                    if (!t||start>=t.end) {outside++;return;}
                    t.mask[Math.floor(start/step)]++;
                    t.mask[Math.min(t.size,Math.ceil(end/step))]--;
                    hits++;
                });
                if (!hits) throw Error('One peak file has no overlap with the compared chromosomes. Check the assembly and names.');
            }
        }
        const scopes=[],sum=Array(m*n).fill(0),marked=Array(m*n).fill(0);
        function finish(chrom,gap,counts,hit) {
            const group={chrom,gap,all:stateAgreement(counts,m,n)};
            if (peaks.length) {
                group.peak=stateAgreement(hit,m,n);
                group.other=stateAgreement(counts.map((x,k)=>x-hit[k]),m,n);
            }
            return group;
        }
        for (const [chrom,t] of tracks) {
            update('Comparing '+chrom+'…');
            const x=left.tracks.get(chrom),y=right.tracks.get(chrom);
            const counts=Array(m*n).fill(0),hit=Array(m*n).fill(0);
            let i=0,j=0,k=0,depth=0,next=0;
            while (k<t.size) {
                if (k>=next) {
                    await new Promise(resolve=>setTimeout(resolve,0));
                    task.throwIfAborted();next=k+100000;
                }
                const stop=Math.min(x.ends[i],y.ends[j])/step;
                const id=left.index.get(x.labels[i])*n+right.index.get(y.labels[j]);
                counts[id]+=stop-k;
                if (t.mask) {
                    for (;k<stop;k++) {
                        depth+=t.mask[k];
                        if (depth>0) hit[id]++;
                    }
                } else k=stop;
                if (x.ends[i]===stop*step) i++;
                if (y.ends[j]===stop*step) j++;
            }
            t.mask=null;
            for (let p=0;p<m*n;p++) {sum[p]+=counts[p];marked[p]+=hit[p];}
            scopes.push(finish(chrom,t.gap,counts,hit));
        }
        scopes.unshift(finish(null,skipped,sum,marked));
        return {a,b,step,build,source:example?'synthetic':'local',outside,scopes,left:left.labels,right:right.labels};
    }

    function stateMapExample() {
        const bed=s=>new Blob([s.trim().replaceAll(' ','\t')+'\n']);
        return {a:200,b:400,build:'Synthetic',example:true,first:[bed(
            'chr1 0 2400 E1\nchr1 2400 3000 E2\nchr1 3000 3600 E3\nchr1 3600 4200 E1\n'+
            'chr2 0 2000 E1\nchr2 2000 2400 E3\nchr2 2400 2800 E2\nchr2 2800 4000 E1')],
            second:[bed('chr1 0 2400 E3\nchr1 2400 3200 E1\nchr1 3200 3600 E2\nchr1 3600 4000 E3\n'+
                'chr2 0 2000 E3\nchr2 2000 2800 E1\nchr2 2800 4000 E3')],
            peaks:[bed('chr1 2401 3510\nchr1 2600 2800\nchr2 2000 2800')]};
    }

    async function exportStateAgreement(data,cells,task) {
        const header=['source','assembly','model_a_bp','model_b_bp','unit_bp','scope','chromosome','excluded_end_bins',
            'subset','bins','adjusted_rand'];
        if (cells) header.push('state_a','state_b','shared_bins','row_bins','fraction_of_a','column_bins','fraction_of_b');
        const parts=[header.join('\t')+'\n'];
        for (const s of data.scopes) {
            await new Promise(resolve=>setTimeout(resolve,0));
            task.throwIfAborted();
            const lines=[];
            for (const subset of ['all','peak','other']) {
                const t=s[subset];
                if (!t) continue;
                const prefix=[data.source,data.build,data.a,data.b,data.step,s.chrom?'chromosome':'combined',s.chrom??'NA',
                    s.gap,subset,t.total,t.ari??'NA'];
                if (!cells) lines.push(prefix.join('\t'));
                else t.counts.forEach((count,k)=>{
                    const i=Math.floor(k/data.right.length),j=k%data.right.length;
                    const a=t.rows[i],b=t.cols[j];
                    lines.push([...prefix,data.left[i],data.right[j],count,a,a?count/a:'NA',b,b?count/b:'NA'].join('\t'));
                });
            }
            parts.push(lines.join('\n')+'\n');
        }
        return new Blob(parts,{type:'text/tab-separated-values;charset=utf-8'});
    }

    function renderStateAgreement(host) {
        const card=el('article',null,'chip-card chip-local-states chip-agreement');
        const text=s=>el('p',s,'chip-note'),controls=()=>el('div',null,'chip-controls');
        const button=(s,primary)=>{const b=el('button',s,'chip-button'+(primary?' chip-primary':''));b.type='button';return b;};
        const field=(s,input)=>{const l=el('label',s,'chip-field');l.append(input);return l;};
        const files=()=>{
            const input=el('input');input.type='file';input.multiple=true;input.accept='.bed,.gz,.txt,.tsv,.narrowPeak';return input;
        };
        const width=()=>{
            const input=el('input');input.type='number';input.min=1;input.max=1000000;input.placeholder='e.g. 200';return input;
        };
        const inputs=controls(),first=files(),second=files(),peaks=files(),a=width(),b=width(),assembly=el('select');
        assembly.add(new Option('Select assembly',''));
        for (const s of ['GRCh38','GRCh37','GRCm38','GRCm39','Synthetic']) assembly.add(new Option(s,s));
        inputs.classList.add('chip-state-inputs');
        inputs.append(field('Model A segments (BED)',first),field('Model B segments (BED)',second),
            field('Model A bin size (bp)',a),field('Model B bin size (bp)',b),
            field('Peak files (optional)',peaks),field('Shared assembly',assembly));
        const run=button('Compare segmentations',true),demo=button('Try comparison example'),clear=button('Clear comparison');
        const actions=controls(),help=el('details',null,'chip-details'),status=el('p','','chip-note');
        status.setAttribute('role','status');
        actions.append(run,demo,clear);
        help.append(el('summary','File requirements and interpretation'),
            text('Use Export chromosome BED in ChromHMM Segmentation or supply ChromHMM segments.bed files. Select all files for each model together. Use tab-separated chromosome, start, end and state. Starts are zero-based and ends are exclusive. Gzip is supported.'),
            text('Verify the same sample, assembly and chromosome names. Segments must cover each chromosome from zero in order, without gaps or overlaps. The wider bin must be a multiple of the narrower bin. Incomplete terminal bins are excluded from both models.'),
            text('Optional BED or narrowPeak files define one combined set. Any overlap of at least one base marks a bin. Overlapping peaks count once. Each file must intersect the shared span. Regions outside it are ignored.'),
            text('The adjusted Rand index compares how bins group together, regardless of state names. A value of 1 means identical groupings, 0 indicates chance-level agreement and negative values indicate lower agreement. NA means the index is undefined. Agreement alone cannot identify biological states.'),
            text('Use up to 64 files per input, 128 MiB per file and 256 MiB total. Each model may have 40 states, 64 chromosomes and 1 million segments. The comparison supports 32 million shared bins and 5 million peak intervals.'),
            link('Open ChromHMM Segmentation','#chromhmm'));
        const output=el('div'),settings=controls(),chrom=el('select'),subset=el('select'),counts=el('div',null,'agreement-totals');
        const key=text(''),note=text(''),matrix=el('div',null,'chip-table-wrap'),downloads=controls();
        const summary=button('Export agreement TSV'),pairs=button('Export state counts TSV');
        matrix.setAttribute('role','region');matrix.setAttribute('aria-label','Shared bins by state');matrix.tabIndex=0;
        settings.append(field('Chromosome scope',chrom),field('Bin subset',subset));
        downloads.append(summary,pairs);
        output.append(settings,counts,key,matrix,note,downloads,text('Both exports contain all chromosomes and available subsets. Filenames stay in this tab.'));
        output.hidden=true;
        card.append(el('h3','Compare two chromatin state maps'),
            text('Check whether changing the number of states or the bin size changes the result. Add peaks to compare marked regions separately. Files stay on this device.'),
            inputs,actions,help,status,output);
        host.append(card);
        let job,data;
        const labels={all:'All shared bins',peak:'With a peak',other:'Without a peak'};
        const fmt=x=>number.format(x);
        function draw() {
            const scope=data.scopes[chrom.selectedIndex],t=scope[subset.value];
            counts.replaceChildren();
            for (const [k,name] of Object.entries(labels)) {
                const s=scope[k];
                if (!s) continue;
                const item=el('div',name),score=el('span',s.ari===null?'NA':s.ari.toFixed(4));
                item.append(score,el('small',fmt(s.total)+' bins'));counts.append(item);
            }
            key.textContent='Adjusted Rand index by subset. The table shows '+fmt(t.total)+' bins of '+fmt(data.step)+
                ' bp. Rows are model A and columns are model B. Darker cells indicate a larger share of the row.';
            const table=el('table'),head=table.createTHead().insertRow(),body=table.createTBody();
            for (const s of ['A / B',...data.right,'Total']) {
                const th=el('th',s);th.scope='col';head.append(th);
            }
            data.left.forEach((name,i)=>{
                const row=body.insertRow(),th=el('th',name);th.scope='row';row.append(th);
                data.right.forEach((_,j)=>{
                    const cell=row.insertCell(),n=t.counts[i*data.right.length+j];
                    cell.textContent=fmt(n);
                    if (n) cell.style.backgroundColor='rgba(51,122,183,'+(0.05+0.29*n/t.rows[i])+')';
                    cell.append(el('small',t.rows[i]?percent.format(100*n/t.rows[i])+'%':'NA'));
                });
                row.insertCell().textContent=fmt(t.rows[i]);
            });
            const foot=body.insertRow(),total=el('th','Total');total.scope='row';foot.append(total);
            for (const n of [...t.cols,t.total]) foot.insertCell().textContent=fmt(n);
            matrix.replaceChildren(table);matrix.scrollTop=matrix.scrollLeft=0;
            note.textContent=fmt(scope.gap)+(scope.gap===1?' terminal bin':' terminal bins')+' excluded from this scope. '+
                (scope.peak?fmt(data.outside)+(data.outside===1?' peak record':' peak records')+' outside all shared spans. ':'')+
                (t.ari===null?'Agreement is undefined for this subset. ':'')+
                'State numbers can refer to different patterns in each model.';
        }
        function reset() {
            job?.abort();job=null;data=null;run.textContent='Compare segmentations';status.textContent='';
            output.hidden=true;
            for (const e of [chrom,subset,counts,matrix,key,note]) e.replaceChildren();
        }
        async function work(label,action) {
            const task=(job=new AbortController()).signal;
            const finish=window.MultiSAIDLoading?.start(label,{signal:task});
            run.textContent='Cancel comparison';
            try {
                await new Promise(resolve=>setTimeout(resolve,0));task.throwIfAborted();
                await action(task);
            } catch (e) {
                if (!task.aborted) status.textContent=e.message;
            } finally {
                if (job?.signal===task) {job=null;run.textContent='Compare segmentations';}
                finish?.();
            }
        }
        function compare(example) {
            reset();
            const config=example?stateMapExample():{a:a.valueAsNumber,b:b.valueAsNumber,build:assembly.value,
                first:[...first.files],second:[...second.files],peaks:[...peaks.files]};
            work('Comparing chromatin states…',async task=>{
                const result=await compareStateMaps(config,task,s=>{status.textContent=s;});
                task.throwIfAborted();data=result;
                data.scopes.forEach((s,i)=>chrom.add(new Option(s.chrom||'All chromosomes',String(i))));
                for (const [k,v] of Object.entries(labels)) if (data.scopes[0][k]) subset.add(new Option(v,k));
                status.textContent=(example?'Synthetic example':'Local comparison')+' · '+data.build+
                    ' · Model A '+fmt(data.a)+' bp · Model B '+fmt(data.b)+' bp · '+(data.scopes.length-1)+(data.scopes.length===2?' chromosome':' chromosomes');
                draw();output.hidden=false;
            });
        }
        function save(cells) {
            if (!data||job) return;
            work('Preparing agreement export…',async task=>{
                const blob=await exportStateAgreement(data,cells,task);
                task.throwIfAborted();
                const href=URL.createObjectURL(blob),anchor=link('Download',href);
                anchor.download='chromhmm-'+data.source+'-'+(cells?'counts':'agreement')+'.tsv';anchor.click();
                setTimeout(()=>URL.revokeObjectURL(href),30000);
            });
        }
        summary.onclick=()=>save(false);pairs.onclick=()=>save(true);
        run.onclick=()=>{if (job) {reset();status.textContent='Comparison cancelled.';} else compare(false);};
        demo.onclick=()=>compare(true);chrom.onchange=subset.onchange=draw;
        for (const input of [first,second,peaks,assembly]) input.onchange=reset;
        a.oninput=b.oninput=reset;
        clear.onclick=()=>{reset();for (const input of [first,second,peaks,a,b,assembly]) input.value='';status.textContent='Comparison cleared.';};
        signal.addEventListener('abort',reset,{once:true});
    }

    function renderSegmentation(host) {
        const card=el('article',null,'chip-card chip-local-states');
        const text=value=>el('p',value,'chip-note');
        const controls=()=>el('div',null,'chip-controls');
        function button(label,primary=false) {
            const b=el('button',label,'chip-button'+(primary?' chip-primary':''));
            b.type='button';
            return b;
        }
        function field(name,input) {
            const l=el('label',name,'chip-field');
            l.append(input);
            return l;
        }
        function box(type) {
            const input=el('input');
            input.type=type;
            return input;
        }
        function save(name,parts) {
            const href=URL.createObjectURL(new Blob(parts,{type:'text/tab-separated-values;charset=utf-8'}));
            const a=link('Download',href);a.download=name;a.click();
            setTimeout(()=>URL.revokeObjectURL(href),30000);
        }
        const panel=controls(),actions=controls(),modelFile=box('file'),observationFile=box('file');
        panel.classList.add('chip-state-inputs');
        for (const input of [modelFile,observationFile]) input.accept='.txt,.tsv';
        const assembly=el('select'),width=box('number');
        assembly.add(new Option('Select assembly',''));
        for (const name of ['GRCh38','GRCh37','GRCm38','GRCm39','Synthetic']) assembly.add(new Option(name,name));
        width.min='1';width.max='1000000';width.placeholder='e.g. 200';
        const modes=el('fieldset',null,'chip-state-modes');
        const binary=box('radio'),peaks=box('radio'),binaryField=field('Binary file',observationFile);
        binary.checked=true;
        function choice(input,label) {
            const item=el('label');
            item.append(input,label);
            return item;
        }
        binary.name=peaks.name='chip-source';
        modes.append(el('legend','Input format'),choice(binary,'Binary table'),choice(peaks,'Peak files'));
        const peakPanel=el('div'),settings=controls(),markPanel=controls(),allowAbsent=box('checkbox');
        peakPanel.hidden=true;
        const specimen=box('text'),chromosome=box('text'),length=box('number');
        specimen.placeholder='e.g. Sample1';chromosome.placeholder='e.g. chr1';
        length.min='1';length.max='2147483647';
        settings.classList.add('chip-state-inputs');
        markPanel.classList.add('chip-state-inputs');
        const sampleField=field('Sample',specimen);
        sampleField.hidden=true;
        panel.append(sampleField);
        settings.append(field('Chromosome',chromosome),field('Chromosome length (bp)',length));
        const markHint=text('Choose a model to see its marks.');
        const confirmation=choice(allowAbsent,'Treat marks with no peaks on this chromosome as absent in all bins');
        confirmation.className='chip-state-confirm';
        peakPanel.append(text('Use one BED or narrowPeak file per mark from the same sample and assembly. Enter the exact chromosome name and full reference length.'),
            settings,markHint,markPanel,confirmation);
        const fitMode=box('radio'),modelField=field('Model file',modelFile);
        fitMode.name='chip-source';
        modes.append(choice(fitMode,'Fit from binary tables'));
        const joint=box('radio'),multi=()=>fitMode.checked||joint.checked;
        joint.name='chip-source';
        modes.append(choice(joint,'Fit samples jointly'));
        const peakFit=box('radio'),isFit=()=>multi()||peakFit.checked;
        peakFit.name='chip-source';
        modes.append(choice(peakFit,'Fit from peak files'));
        const fitPeaks=el('div',null,'chip-fit-peaks'),sizes=box('file'),absence=box('checkbox');
        const markRows=el('div'),markActions=controls(),addMark=button('Add mark'),removeMark=button('Remove last mark');
        sizes.accept='.tsv,.txt,.sizes';
        const sizeField=field('Chromosome sizes',sizes);
        const absenceField=choice(absence,'I confirm that marks with no peaks in complete bins on a chromosome can be treated as absent there');
        absenceField.className='chip-state-confirm';
        fitPeaks.hidden=sizeField.hidden=true;
        const additional=el('div'),sampleActions=controls(),addSample=button('Add sample'),removeSample=button('Remove last sample');
        const sampleHint=text('Add samples to fit one model across the same marks. Use comparable peak calls and the same assembly for every sample.');
        const groups=[];
        sampleActions.append(addSample,removeSample);
        function syncSamples() {
            sampleField.firstChild.textContent=groups.length?'Sample 1':'Sample';
            removeSample.hidden=!groups.length;
            addSample.disabled=groups.length>=63;
            const marks=Array.from(markRows.querySelectorAll('input[type=text]'),e=>e.value.trim());
            for (const {index,grid} of groups) {
                while (grid.childElementCount>marks.length) grid.lastElementChild.remove();
                marks.forEach((mark,i)=>{
                    let item=grid.children[i];
                    if (!item) {
                        const file=box('file');
                        file.accept=markRows.querySelector('input[type=file]').accept;
                        file.onchange=resetPeaks;
                        item=field('Peak file',file);
                        grid.append(item);
                    }
                    item.firstChild.textContent='Sample '+index+' · '+(mark||'Mark '+(i+1));
                });
            }
        }
        function appendSample() {
            const index=groups.length+2,input=box('text'),block=el('div',null,'chip-joint');
            const grid=controls();
            grid.classList.add('chip-state-inputs');
            input.placeholder='e.g. Sample'+index;
            input.oninput=resetPeaks;
            block.append(field('Sample '+index,input),grid);
            groups.push({index,input,block,grid});
            additional.append(block);
            syncSamples();
        }
        addSample.onclick=()=>{resetPeaks();appendSample();};
        removeSample.onclick=()=>{
            resetPeaks();groups.pop().block.remove();syncSamples();
            if (!groups.length) addSample.focus({preventScroll:true});
        };
        markActions.append(addMark,removeMark);
        fitPeaks.append(text('Choose a tab-separated sizes file with one chromosome and its length in bp per line, without a header. Include every chromosome in the peak files.'),
            text('Name each mark and choose its BED or narrowPeak file for the first sample. Gzip is supported. Only complete bins are used.'),
            markRows,markActions,sampleHint,additional,sampleActions,absenceField);
        function updateMarks() {
            addMark.disabled=markRows.childElementCount>=24;
            removeMark.disabled=markRows.childElementCount<=1;
            syncSamples();
        }
        function appendMark() {
            const row=controls(),name=box('text'),file=box('file'),i=markRows.childElementCount+1;
            row.classList.add('chip-state-inputs');
            name.placeholder=i===1?'e.g. H3K4me2':i===2?'e.g. H3K4me3':'Mark name';
            file.accept='.bed,.narrowPeak,.broadPeak,.gz,.tsv,.txt';
            file.onchange=resetPeaks;
            name.oninput=()=>{resetPeaks();syncSamples();};
            row.append(field('Mark '+i,name),field('Peak file '+i,file));
            markRows.append(row);updateMarks();
        }
        appendMark();appendMark();
        addMark.onclick=()=>{resetPeaks();appendMark();};
        removeMark.onclick=()=>{resetPeaks();markRows.lastElementChild.remove();updateMarks();};
        sizes.onchange=resetPeaks;absence.onchange=reset;
        function trainingPeaks(example) {
            if (example&&groups.length) return jointPeakExample();
            if (example) return {
                names:['MarkA','MarkB'],sizes:new Blob(['chrExample\t48015\nchrSecond\t48000\n']),
                samples:[{sample:'Demo',files:[new Blob(['chrExample\t2000\t6000\nchrExample\t20000\t24000\nchrSecond\t0\t1801\n']),
                    new Blob(['chrExample\t4000\t8000\nchrExample\t20000\t22000\nchrSecond\t1600\t8000\n'])]}]
            };
            const files=block=>Array.from(block.querySelectorAll('input[type=file]'),e=>e.files[0]);
            return {sizes:sizes.files[0],allowAbsent:absence.checked,
                names:Array.from(markRows.querySelectorAll('input[type=text]'),e=>e.value.trim()),
                samples:[{sample:specimen.value.trim(),files:files(markRows)},
                    ...groups.map(({input,grid})=>({sample:input.value.trim(),files:files(grid)}))]};

        }
        const stateCount=box('number'),iterations=box('number');
        stateCount.min='2';stateCount.max='12';stateCount.value='3';
        iterations.min='1';iterations.max='100';iterations.value='20';
        const fitSettings=controls(),fitHint=text('');
        const singleHint='Choose complete chromosomes from one sample with identical mark columns. A local Baum–Welch fit starts a separate sequence per chromosome. Its initialization and state numbering can differ from ChromHMM LearnModel.';
        const jointHint='Select binary tables for two or more samples with the same assembly, bin width, chromosomes and mark order. Each sample and chromosome starts a separate sequence in one shared model. The example has three samples and two chromosomes.';
        fitHint.hidden=fitSettings.hidden=true;
        fitSettings.append(field('Number of states',stateCount),field('Maximum iterations',iterations));
        const training=el('div',null,'chip-training'),fitSummary=text(''),fitControls=controls();
        const selectedChrom=el('select'),modelExport=button('Download fitted model'),traceExport=button('Export training log');
        const heatmap=el('div',null,'chip-table-wrap');
        heatmap.setAttribute('role','region');heatmap.setAttribute('aria-label','Fitted mark probabilities');heatmap.tabIndex=0;
        fitControls.append(field('Display chromosome',selectedChrom),modelExport,traceExport);
        training.hidden=true;
        training.append(fitSummary,fitControls,text('Estimated probability of observing each mark by state. Darker cells indicate higher probabilities. State numbers identify this fit only.'),heatmap);
        const pairPanel=el('div',null,'chip-joint'),other=el('select');
        const pairDetails=text(''),pairNote=text(''),pairView=el('div',null,'chip-table-wrap');
        const pairControls=controls(),pairExport=button('Export state counts (TSV)');
        pairPanel.hidden=true;
        pairView.tabIndex=0;
        pairView.setAttribute('role','region');
        pairView.setAttribute('aria-label','State counts for the displayed chromosome');
        pairDetails.setAttribute('aria-live','polite');
        pairControls.append(field('Compare with sample',other),pairExport);
        pairPanel.append(el('h4','Shared state comparison'),pairControls,pairDetails,pairNote,pairView,
            text('A bin counts only when every mark was measured in both samples. The TSV includes each chromosome and all state pairs, including zeros. Counts describe the fitted samples and do not test a group effect.'));
        training.append(pairPanel);
        let pair;
        function clearPair() {
            pair=null;pairExport.disabled=true;
            pairView.replaceChildren();pairDetails.textContent=pairNote.textContent='';
        }
        function renderPair(chrom) {
            const {model:{n,prefix}}=fitted;
            const row=pair.rows.find(r=>r.chrom===chrom);
            const describe=r=>r.measured?number.format(r.same)+' of '+number.format(r.measured)+' bins agree ('+
                (100*r.same/r.measured).toFixed(1)+'%)':'No fully measured bins';
            pairDetails.textContent=chrom+' · '+describe(row)+' · '+number.format(row.omitted)+' excluded. All chromosomes · '+
                describe(pair.totals)+' · '+number.format(pair.totals.omitted)+' excluded.';
            pairNote.textContent='Rows show '+pair.left+' and columns show '+pair.right+' on '+chrom+'. Diagonal cells count matching states.';
            const table=el('table'),head=table.createTHead().insertRow(),body=table.createTBody();
            const max=Math.max(1,...row.counts);
            for (let i=0;i<=n;i++) {
                const th=el('th',i?prefix+i:'Bins');th.scope='col';head.append(th);
            }
            for (let i=0;i<n;i++) {
                const tr=body.insertRow(),th=el('th',prefix+(i+1));th.scope='row';tr.append(th);
                for (let j=0;j<n;j++) {
                    const count=row.counts[i*n+j],cell=tr.insertCell();
                    cell.textContent=number.format(count);
                    cell.style.backgroundColor='rgba(51,122,183,'+(0.38*count/max)+')';
                }
            }
            pairView.replaceChildren(table);
            pairExport.disabled=false;
        }
        pairExport.onclick=async()=>{
            if (!pair) return;
            const active=request.signal;
            const finish=window.MultiSAIDLoading?.start('Preparing comparison…',{signal:active});
            try {
                await wait();
                if (!active.aborted&&pair) save('joint-'+pair.left+'-vs-'+pair.right+'.tsv',[jointStateText(fitted,pair)]);
            } finally {finish?.();}
        };

        panel.append(modelField,binaryField,
            field('Assembly',assembly),field('Bin size (bp)',width),sizeField);
        const segment=button('Segment chromosome',true),demo=button('Try synthetic example'),clear=button('Clear');
        actions.append(segment,demo,clear);
        const help=el('details',null,'chip-details'),samples=controls();
        const modelExample=button('Download example model'),binaryExample=button('Download example bins');
        samples.append(modelExample,binaryExample);
        modelExample.onclick=()=>save('model_3.txt',[stateExample().model]);
        binaryExample.onclick=()=>save('Demo_chrExample_binary.txt',[stateExample().observations]);
        for (const [mark,rows] of [['MarkA',[[2000,6000],[20000,24000]]],['MarkB',[[4000,8000],[20000,22000]]]]) {
            const example=button('Download '+mark+' BED');
            example.onclick=()=>save(mark+'.bed',rows.map(([a,b])=>'chrExample\t'+a+'\t'+b+'\n'));
            samples.append(example);
        }
        const extra=button('Download second example bins');
        extra.onclick=()=>save('Demo_chrSecond_binary.txt',[secondExample()]);
        samples.append(extra);
        help.append(el('summary','Input format and assumptions'),
            text('Choose Fit from peak files to build chromosome tables from BED intervals. Each complete bin with at least one overlapping base is marked present. Switch chromosomes to export each table. For existing tables, choose Fit from binary tables. For single-sample fits use a single assembly and bin size. Each chromosome starts at zero.'),
            text('Choose Fit samples jointly for a shared state definition. Supply one binary table per sample and chromosome, up to 64 tables in total. Use distinct sample names in the first column of line 1. Switch the displayed chromosome to export each example table. For BED input choose Fit from peak files, then Add sample. Name the marks once and supply one file per mark for each sample. Check specimen identities before fitting. The joint peak example uses three samples regardless of the number of rows. Verify the assembly and bin width yourself.'),
            text('The fit uses the available marks in each bin. Missing values do not count as absence. State comparisons exclude bins with any missing mark. Joint examples use three simulated samples with two chromosomes of 240 bins each.'),
            text('Fitting supports 2–12 states, 1–24 marks and up to 64 chromosomes or 128 MiB combined. Start with fewer states for sparse data. The model starts from frequent patterns and stops when the log likelihood gain per bin falls below 0.0000001 or the iteration limit is reached. A fit may be locally optimal. Check results across model sizes before interpreting states.'),
            text('Choose an uncompressed model_N.txt from ChromHMM LearnModel. For binary input, add one uncompressed chromosome_binary.txt. The first data header gives the sample and chromosome. The second lists marks in model order. Each tab-separated row is one bin starting at the first base of the chromosome.'),
            text('Use 0 for absent, 1 for present and 2 for unobserved. Supply the assembly and width used for binarization. The tool cannot infer either value or check specimen matching. It reports complete bins without trimming the last interval.'),
            text('For peak input, supply tab-separated, zero-based, half-open intervals. Plain text or gzip files up to 128 MiB uncompressed are supported. Any overlap marks a complete bin as present. The final partial bin is omitted. Use binary tables for missing measurements.'),
            text('To test peak input, use the example model and both BEDs with Synthetic, 200 bp, Demo, chrExample and 48000 bp. The separate binary example includes missing values.'),
            text('The example uses synthetic 200 bp bins. The calculator supports up to 40 states, 64 marks and 128 MiB per binary file. Long tracks are limited by model size.'),samples);
        const message=text('');message.setAttribute('role','status');
        const output=el('div');output.hidden=true;
        const summary=text(''),region=controls(),from=box('number'),to=box('number'),focusState=el('select');
        const whole=button('Whole chromosome');
        from.min='0';to.min='1';
        region.append(field('Start (0-based)',from),field('End (exclusive)',to),field('State',focusState),whole);
        const chart=el('figure',null,'chip-state-track'),caption=el('figcaption'),canvas=el('canvas');
        canvas.setAttribute('role','img');
        const legend=el('div',null,'chip-state-key');
        chart.append(caption,canvas,legend);
        const downloads=controls(),bed=button('Export chromosome BED'),tsv=button('Export filtered TSV');
        const exportBins=button('Export binary table');
        exportBins.onclick=()=>{
            if (data?.table) save(data.sample+'_'+data.chrom+'_binary.txt',[data.table]);
        };
        downloads.append(tsv,bed,exportBins);
        const grid=el('div',null,'chip-table-wrap');
        grid.tabIndex=0;grid.setAttribute('role','region');grid.setAttribute('aria-label','Chromatin segments');
        const pager=controls(),prev=button('Previous'),next=button('Next'),tally=text('');
        tally.setAttribute('role','status');
        pager.append(prev,next,tally);
        output.append(summary,region,chart,
            text('The table and TSV include complete segments that overlap the window. Each bin takes the state with the highest posterior probability. Mean posterior averages that probability over the segment.'),
            downloads,grid,pager,link('Compare state maps from BED files','#state-agreement'));
        card.append(el('h3','Segment a chromosome'),
            text('Fit a local model from peak files or binary tables or apply an existing ChromHMM model to matched marks. Files stay on this device.' + (standalone ? '' : ' The displayed experiment and reference tracks are independent of this calculation.')),
            modes,panel,fitHint,fitSettings,peakPanel,fitPeaks,actions,help,message,training,output);
        host.append(card);
        let request, data, filtered=[], offset=0;
        const wait=()=>new Promise(resolve=>setTimeout(resolve,0));
        const colors=['#859aad','#ad662d','#246d95','#51785f','#765990','#9d4761','#398884','#59483e'];
        const color=k=>colors[k-1]||'hsl('+((k*137.5)%360)+' 45% 43%)';
        function reset() {
            request?.abort();request=null;
            fitted=null;clearPair();pairPanel.hidden=true;other.replaceChildren();training.hidden=true;selectedChrom.replaceChildren();heatmap.replaceChildren();
            segment.textContent=isFit()?'Fit and segment':'Segment chromosome';
            data=null;filtered=[];offset=0;output.hidden=true;
            for (const e of [focusState,summary,message,grid,tally,caption,legend]) e.replaceChildren();
            from.value=to.value='';canvas.width=1;
        }
        function draw(start,end) {
            const {labels,bin,chrom,model}=data;
            caption.textContent=chrom+' · '+number.format(start)+'–'+number.format(end)+' bp';
            const counts=new Uint32Array(model.n+1);
            const first=Math.floor(start/bin),last=Math.ceil(end/bin);
            const pixels=canvas.width=1800;
            canvas.height=76;
            const ctx=canvas.getContext('2d');
            const parts=[];
            for (let i=first;i<last;i++) counts[labels[i]]+=Math.min(end,(i+1)*bin)-Math.max(start,i*bin);
            // Paint the state covering each pixel center. The table retains subpixel segments.
            for (let x=0;x<pixels;x++) {
                const k=labels[Math.floor((start+(x+0.5)*(end-start)/pixels)/bin)];
                ctx.globalAlpha=!focusState.value||k===+focusState.value?1:0.18;
                ctx.fillStyle=color(k);ctx.fillRect(x,0,1,canvas.height);
            }
            legend.replaceChildren();
            for (let k=1;k<=model.n;k++) {
                if (!counts[k]) continue;
                const name=model.prefix+k+' · '+percent.format(100*counts[k]/(end-start))+'%';
                const item=el('span',name),swatch=el('i');
                swatch.style.background=color(k);
                item.prepend(swatch);legend.append(item);parts.push(name);
            }
            canvas.setAttribute('aria-label','State coverage in the selected window. '+parts.join(', '));
        }
        function values(i) {
            const {boundaries,bin,confidence,labels,model}=data;
            const a=boundaries[i],b=boundaries[i+1];
            let sum=0;
            for (let j=a;j<b;j++) sum+=confidence[j];
            return [a*bin,b*bin,model.prefix+labels[a],b-a,sum/(b-a)];
        }
        function page() {
            const table=el('table'),head=table.createTHead().insertRow(),body=table.createTBody();
            for (const name of ['Start','End','State','Bins','Mean posterior','View']) {
                const th=el('th',name);th.scope='col';head.append(th);
            }
            for (const i of filtered.slice(offset,offset+15)) {
                const row=body.insertRow();
                const [a,b,state,n,probability]=values(i);
                for (const v of [number.format(a),number.format(b),state,number.format(n),probability.toFixed(5)]) row.insertCell().textContent=v;
                const zoom=button('Zoom');
                zoom.setAttribute('aria-label','Zoom to '+state+' '+a+' to '+b);
                zoom.onclick=()=>{from.value=a;to.value=b;filter();whole.focus({preventScroll:true});};
                row.insertCell().append(zoom);
            }
            grid.replaceChildren(table);grid.scrollTop=0;
            prev.disabled=!offset;next.disabled=offset+15>=filtered.length;tsv.disabled=!filtered.length;
            tally.textContent=filtered.length?(offset+1)+'–'+Math.min(filtered.length,offset+15)+' of '+number.format(filtered.length)+' segments':'No matching segments.';
        }
        function filter() {
            if (!data) return;
            const a=from.valueAsNumber,b=to.valueAsNumber;
            const {bin,labels,boundaries}=data;
            const valid=Number.isInteger(a)&&Number.isInteger(b)&&a>=0&&b>a&&b<=labels.length*bin;
            chart.hidden=!valid;
            offset=0;filtered=[];
            if (valid) {
                draw(a,b);
                for (let i=0;i<boundaries.length-1&&boundaries[i]*bin<b;i++) {
                    if (boundaries[i+1]*bin>a && (!focusState.value||labels[boundaries[i]]===+focusState.value)) filtered.push(i);
                }
            }
            page();
            if (!valid) tally.textContent='Use whole-base coordinates between 0 and '+number.format(labels.length*bin)+' with end greater than start.';
        }
        for (const control of [from,to,focusState]) control.oninput=filter;
        prev.onclick=()=>{offset-=15;page();};
        next.onclick=()=>{offset+=15;page();};
        whole.onclick=()=>{from.value='0';to.value=data.bin*data.labels.length;focusState.value='';filter();};
        async function download(asBed) {
            if (!data || (!asBed && !filtered.length)) return;
            const active=request.signal;
            const finish=window.MultiSAIDLoading?.start('Preparing segments…',{signal:active});
            const {sample,chrom,assembly,source,bin,labels,boundaries,model}=data;
            const rows=filtered;
            const count=asBed?boundaries.length-1:rows.length;
            const parts=asBed?[]:['source\tassembly\tsample\tchrom\tstart0\tend0\tstate\tbins\tmean_posterior\tbin_bp\n'];
            try {
                for (let i=0;i<count;i+=4000) {
                    await wait();active.throwIfAborted();
                    const lines=[];
                    for (let j=i;j<Math.min(count,i+4000);j++) {
                        lines.push((asBed?[chrom,boundaries[j]*bin,boundaries[j+1]*bin,model.prefix+labels[boundaries[j]]]:
                            [source,assembly,sample,chrom,...values(rows[j]),bin]).join('\t'));
                    }
                    parts.push(lines.join('\n')+'\n');
                }
                save('chromhmm-'+source+'-'+assembly+'-'+(fitted?.samples?sample+'-':'')+chrom+(asBed?'.bed':'.tsv'),parts);
            } catch (error) {
                if (!active.aborted) message.textContent='Export failed. '+error.message;
            } finally {finish?.();}
        }
        bed.onclick=()=>download(true);
        tsv.onclick=()=>download(false);
        let fitted;
        function secondExample() {
            const rows=stateExample().observations.trimEnd().split('\n');
            return ['Demo\tchrSecond',rows[1],...rows.slice(2).reverse().map(row=>row.split('\t').reverse().join('\t'))].join('\n')+'\n';
        }
        function describeFit() {
            const {model,sequences,trace,size,converged}=fitted;
            const shared=fitted.samples;
            pairPanel.hidden=!shared;
            selectedChrom.replaceChildren(...sequences.map((seq,i)=>new Option((shared?seq.sample+' · ':'')+seq.chrom,String(i))));
            const scope=shared?shared.size+' samples · '+shared.get(sequences[0].sample).size+' chromosomes per sample':
                sequences.length+' chromosome'+(sequences.length===1?'':'s');
            fitSummary.textContent=scope+' · '+number.format(size)+
                ' bins · '+(trace.length-1)+' iterations · '+(converged?'Converged':'Iteration limit reached')+
                ' · Log likelihood '+trace[0].toFixed(3)+' → '+trace.at(-1).toFixed(3);
            const table=el('table'),head=table.createTHead().insertRow(),body=table.createTBody();
            for (const mark of ['State',...model.names]) {
                const th=el('th',mark);th.scope='col';head.append(th);
            }
            for (let k=0;k<model.n;k++) {
                const row=body.insertRow(),th=el('th',model.prefix+(k+1));
                th.scope='row';row.append(th);
                for (let m=0;m<model.marks;m++) {
                    const p=model.emissions[(k*model.marks+m)*2+1],cell=row.insertCell();
                    cell.textContent=(100*p).toFixed(1)+'%';
                    cell.style.backgroundColor='rgba(51,122,183,'+(0.04+0.38*p)+')';
                }
            }
            heatmap.replaceChildren(table);
            training.hidden=false;
        }
        function showResult(result,bins,model,bin,build,source,generated) {
            const {sample,chrom}=bins;
            data={...result,bin,sample,chrom,model,assembly:build,source,table:generated?.table||bins.table};
            exportBins.hidden=!data.table;
            message.textContent=(source==='synthetic'?'Synthetic example':'Local segmentation')+' · '+build+' · '+sample+' · '+
                chrom+' · '+number.format(result.labels.length)+' bins of '+bin+' bp · '+number.format(result.boundaries.length-1)+' segments';
            summary.textContent=model.n+' states · '+model.names.join(', ')+' · '+number.format(bins.missing)+' bins with missing observations';
            if (generated) {
                summary.textContent=model.n+' states · '+generated.summary.map(({name,present})=>
                    name+' in '+number.format(present)+' bins').join(' · ')+
                    (generated.remainder?' · Last '+number.format(generated.remainder)+' bp omitted':'');
            }
            focusState.replaceChildren(new Option('All states',''));
            for (let k=1;k<=model.n;k++) focusState.add(new Option(model.prefix+k,String(k)));
            output.hidden=false;
            whole.onclick();
        }
        async function displayFit(active) {
            const {model,sequences,bin,build,source}=fitted;
            const bins=sequences[selectedChrom.selectedIndex];
            data=null;output.hidden=true;grid.replaceChildren();
            if (fitted.samples) {
                const prior=other.value;
                const choices=[...fitted.samples.keys()].filter(name=>name!==bins.sample);
                other.replaceChildren(...choices.map(name=>new Option(name,name)));
                if (choices.includes(prior)) other.value=prior;
                clearPair();
            }
            message.textContent='Segmenting '+bins.chrom+'…';
            await wait();active.throwIfAborted();
            const result=await decodeStateBins(model,bins,active,wait);
            active.throwIfAborted();
            if (fitted.samples) {
                message.textContent='Comparing '+bins.sample+' and '+other.value+'…';
                const compared=await compareJointStates(fitted,bins.sample,other.value,active,wait);
                active.throwIfAborted();
                pair=compared;
                renderPair(bins.chrom);
            }
            showResult(result,bins,model,bin,build,source,fitted.generated?.get(bins.sample).get(bins.chrom));
        }
        other.onchange=selectedChrom.onchange=async()=>{
            request?.abort();
            const active=(request=new AbortController()).signal;
            const finish=window.MultiSAIDLoading?.start('Segmenting chromosome…',{signal:active});
            try {await displayFit(active);}
            catch(error) {if (!active.aborted) message.textContent=error.message;}
            finally {finish?.();}
        };
        async function saveFit(log) {
            const active=request.signal;
            const finish=window.MultiSAIDLoading?.start('Preparing fitted model…',{signal:active});
            try {
                await wait();
                if (active.aborted) return;
                const {model,trace,bin,build,source,sequences,size}=fitted;
                if (!log) {save('model_'+model.n+'.txt',[stateModelText(model,trace)]);return;}
                if (fitted.samples) {
                    const logRows=[['source','assembly','bin_bp','samples','chromosomes_per_sample','bins','states','iteration','log_likelihood','gain_per_bin']];
                    trace.forEach((v,i)=>logRows.push([source,build,bin,[...fitted.samples.keys()].join(','),sequences.length/fitted.samples.size,size,model.n,i,v,
                        i?(v-trace[i-1])/size:'NA']));
                    save('joint-training-'+source+'.tsv',[logRows.map(r=>r.join('\t')).join('\n')+'\n']);
                    return;
                }
                const header='source\tassembly\tbin_bp\tchromosomes\tbins\tstates\titeration\tlog_likelihood\tgain_per_bin\n';
                save('training-'+source+'.tsv',[header,...trace.map((v,i)=>[source,build,bin,sequences.length,size,model.n,i,v,
                    i?(v-trace[i-1])/size:'NA'].join('\t')+'\n')]);
            } finally {finish?.();}
        }
        modelExport.onclick=()=>saveFit(false);
        traceExport.onclick=()=>saveFit(true);
        async function train(example) {
            const bin=example?200:width.valueAsNumber,build=example?'Synthetic':assembly.value;
            if (!build||!Number.isInteger(bin)||bin<1||bin>1000000) {
                message.textContent='Choose the assembly and a bin size from 1 to 1,000,000 bp.';return;
            }
            let files,generated,shared=joint.checked;
            const active=(request=new AbortController()).signal;
            const finish=window.MultiSAIDLoading?.start('Fitting chromatin states…',{signal:active});
            try {
                segment.textContent='Cancel training';
                if (peakFit.checked) {
                    message.textContent='Checking peak files…';
                    const input=trainingPeaks(example);
                    shared=input.samples.length>1;
                    generated=await preparePeakSamples(input,bin,stateCount.valueAsNumber,iterations.valueAsNumber,active,
                        name=>{message.textContent='Binning peaks for '+name+'…';});
                    files=Array.from(generated.values()).flatMap(entries=>Array.from(entries.values(),entry=>entry.table));
                } else if (example) {
                    files=(joint.checked?jointExample():[stateExample().observations,secondExample()]).map(text=>new Blob([text]));
                } else files=Array.from(observationFile.files);
                message.textContent='Checking chromosome tables…';
                const fit=await fitStateModel(files,stateCount.valueAsNumber,iterations.valueAsNumber,bin,active,wait,
                    (step,max)=>{message.textContent='Fitting model · '+step+' of '+max+' updates';},shared);
                active.throwIfAborted();
                fitted={...fit,generated,bin,build,source:example?'synthetic':'local'};
                segment.textContent='Fit and segment';
                describeFit();
                await displayFit(active);
            } catch(error) {
                if (!active.aborted) message.textContent='Training failed. '+error.message;
            } finally {
                if (!active.aborted) segment.textContent='Fit and segment';
                finish?.();
            }
        }
        let mapping;
        async function showMarks() {
            reset();
            mapping?.abort();
            markPanel.replaceChildren();
            allowAbsent.checked=false;
            sampleField.hidden=!peaks.checked&&!peakFit.checked;
            peakPanel.hidden=!peaks.checked;
            binaryField.hidden=peaks.checked||peakFit.checked;
            fitPeaks.hidden=sizeField.hidden=!peakFit.checked;
            modelField.hidden=isFit();
            fitHint.hidden=fitSettings.hidden=!isFit();
            absence.checked=false;
            fitHint.textContent=joint.checked?jointHint:peakFit.checked?
                'Each sample and chromosome starts a separate sequence. A joint fit shares state definitions across samples. Verify the assembly and bin width before comparing results.':singleHint;
            if (observationFile.multiple!==multi()) {
                observationFile.value='';observationFile.multiple=multi();
            }
            binaryField.firstChild.textContent=multi()?'Chromosome tables':'Binary file';
            markHint.textContent='Choose a model to see its marks.';
            const file=modelFile.files[0];
            if (!peaks.checked || !file) return;
            mapping=new AbortController();
            const active=mapping.signal;
            const finish=window.MultiSAIDLoading?.start('Reading mark names…',{signal:active});
            try {
                if (file.size>2*1024*1024) throw Error('Use a model file up to 2 MiB.');
                const model=readStateModel(await file.text());
                active.throwIfAborted();
                markHint.textContent='Match the peak files to the marks in your model.';
                for (const name of model.names) {
                    const input=box('file');
                    input.accept='.bed,.narrowPeak,.broadPeak,.gz,.tsv,.txt';
                    input.dataset.mark=name;
                    input.onchange=resetPeaks;
                    markPanel.append(field(name,input));
                }
            } catch (error) {
                if (!active.aborted) markHint.textContent=error.message;
            } finally {finish?.();}
        }
        function resetPeaks() {
            reset();
            absence.checked=allowAbsent.checked=false;
        }
        async function run(example) {
            reset();
            if (isFit()) return train(example);
            const bin=example?200:width.valueAsNumber;
            const build=example?'Synthetic':assembly.value;
            const usePeaks=!example && peaks.checked;
            if (!example && (!modelFile.files[0] || (!usePeaks && !observationFile.files[0]) || !build || !width.checkValidity() || !Number.isInteger(bin))) {
                message.textContent=usePeaks?'Choose a model, an assembly and a whole bin size from 1 to 1,000,000 bp.':
                    'Choose two files, an assembly and a whole bin size from 1 to 1,000,000 bp.';return;
            }
            request=new AbortController();
            const active=request.signal;
            const finish=window.MultiSAIDLoading?.start('Segmenting chromosome…',{signal:active});
            try {
                const source=example?'synthetic':'local';
                const fixture=example?stateExample():null;
                const parameters=example?new Blob([fixture.model]):modelFile.files[0];
                const observations=example?new Blob([fixture.observations]):observationFile.files[0];
                if (parameters.size>2*1024*1024) throw Error('Use a model file up to 2 MiB.');
                message.textContent='Checking the model and mark order…';
                const model=readStateModel(await parameters.text());
                active.throwIfAborted();
                let generated;
                if (usePeaks) {
                    const inputs=Array.from(markPanel.querySelectorAll('input'));
                    if (inputs.length!==model.marks || inputs.some((e,i)=>e.dataset.mark!==model.names[i]))
                        throw Error('Reopen the model to refresh the list of marks.');
                    message.textContent='Binning peaks by mark…';
                    generated=await buildPeakBins(model,{
                        sample:specimen.value.trim(),chrom:chromosome.value.trim(),size:length.valueAsNumber,width:bin,
                        files:inputs.map(e=>e.files[0]),allowAbsent:allowAbsent.checked
                    },active);
                }
                const bins=await readStateBins(generated?.table||observations,model,active);
                active.throwIfAborted();
                if (bins.codes.length*bin>2147483647) throw Error('Track exceeds the supported chromosome length. Check bin size.');
                message.textContent='Calculating posterior state probabilities…';
                await wait();
                const result=await decodeStateBins(model,bins,active,wait);
                active.throwIfAborted();
                showResult(result,bins,model,bin,build,source,generated);
            } catch (error) {
                if (!active.aborted) message.textContent='Segmentation failed. '+error.message;
            } finally {finish?.();}
        }
        binary.onchange=peaks.onchange=fitMode.onchange=joint.onchange=peakFit.onchange=modelFile.onchange=showMarks;
        stateCount.oninput=iterations.oninput=reset;
        chromosome.oninput=specimen.oninput=length.oninput=assembly.onchange=width.oninput=resetPeaks;
        observationFile.onchange=allowAbsent.onchange=reset;
        segment.onclick=()=>{
            if (segment.textContent==='Cancel training') {reset();message.textContent='Training cancelled.';return;}
            run(false);
        };
        demo.onclick=()=>run(true);
        clear.onclick=()=>{
            reset();
            for (const e of [modelFile,observationFile,width,assembly,specimen,chromosome,length,sizes]) e.value='';
            groups.length=0;additional.replaceChildren();
            markRows.replaceChildren();appendMark();appendMark();
            stateCount.value='3';iterations.value='20';
            showMarks();
            message.textContent='Files and results cleared.';
        };
        if (standalone&&url.searchParams.get('fit')==='joint-peaks') {
            binary.checked=false;peakFit.checked=true;appendSample();showMarks();
        } else if (standalone&&url.searchParams.get('fit')==='joint') {
            binary.checked=false;joint.checked=true;showMarks();
        }
        signal.addEventListener('abort',()=>{mapping?.abort();reset();},{once:true});
    }

    function libraryTable(libraries, curated, withQC = true) {
        const table = el('table');
        const header = table.createTHead().insertRow();
        const formatNumber = x => number.format(x);
        const formatPercent = x => percent.format(x) + '%';
        const columns = [
            ['Library', 'gsm', geo], ['Submitted sample', 'title'],
            ['Source', 'source'], ['Tissue', 'tissue'], ['Condition', 'condition'],
            ...(curated ? [['Disease status', 'disease'], ['Treatment', 'treatment'], ['Genotype', 'genotype'],
                ['Developmental stage', 'stage'], ['Anatomical site', 'site'], ['Histone mark', 'mark'], ['Sample composition', 'composition']] : []),
            ['Layout', 'layout'],
            ['Post-trim reads', 'rawReads', formatNumber], ['Mapped after trimming', 'rawMappingPercent', formatPercent],
            ['Filtered reads', 'finalReads', formatNumber], ['Reads retained', 'retainedPercent', formatPercent],
            ['FRiP', 'FRiP', x => formatPercent(x * 100)],
            ['Processing warnings', 'warnings'],
        ];
        if (!withQC) columns.splice(columns.findIndex(([, key]) => key === 'layout'));
        columns.forEach(([name]) => {
            const th = el('th', name);
            th.scope = 'col';
            header.append(th);
        });
        const body = table.createTBody();
        for (const source of libraries) {
            const {rawReads, finalReads} = source;
            const retainedPercent = Number.isSafeInteger(rawReads) && rawReads > 0 &&
                Number.isSafeInteger(finalReads) && finalReads >= 0 && finalReads <= rawReads
                ? 100 * finalReads / rawReads : null;
            const lib = {...source, retainedPercent};
            // Overlay display fields by accession only. The archived evidence
            // object sent to the analysis panels retains its original QC.
            if (curated) {
                const matched = curated.libraries[source.gsm];
                for (const field of ['tissue', 'condition', 'disease', 'treatment', 'genotype', 'stage', 'site', 'mark', 'composition']) {
                    lib[field] = matched[field];
                }
            }
            const row = body.insertRow();
            for (const [, key, format] of columns) {
                const v = lib[key];
                const missing = v == null || v === '' || (Array.isArray(v) && v.length === 0);
                const cell = row.insertCell();
                if (typeof v === 'number') cell.className = 'chip-qc-number';
                if (missing) cell.textContent = key === 'warnings' ? 'None recorded' : 'Not reported';
                else cell.append(format ? format(v) : Array.isArray(v) ? v.join(' · ') : String(v));
            }
        }
        const wrap = el('div', null, 'mi-qc-scroll');
        wrap.tabIndex = 0;
        wrap.setAttribute('role', 'region');
        wrap.setAttribute('aria-label', 'Source library metadata and QC');
        wrap.append(table);
        return wrap;
    }

    function appendPanels(content, items, sections = {}, observed = []) {
        for (const [key, label] of items) {
            const section = el('section', null, 'chip-panel');
            section.id = key;
            const heading = el('h2', label);
            heading.id = key + '-heading';
            section.setAttribute('aria-labelledby', heading.id);
            const body = el('div');
            sections[key] = body;
            if (key === 'chromhmm') renderSegmentation(body);
            if (key === 'state-agreement') renderStateAgreement(body);
            section.append(heading, body);
            observed.push(section);
            content.append(section);
        }
    }

    async function detail(id) {
        const finishLoading = window.MultiSAIDLoading?.start("Loading the chromatin dataset…");
        try {
            const [catalog, record, publications, index] = await Promise.all([
                loadCatalog(), json('/api/inventory/chromatin/detail?' + new URLSearchParams({dataset: id})),
                json('/assets/chip-study-publications.json').catch(() => null), curationIndex(),
            ]);
            const experiment = catalog.experiments.find(entry => entry.id === id);
            if (!experiment || record.id !== id || record.study !== experiment.study ||
                record.reference !== experiment.assembly || record.species !== experiment.species) {
                throw new Error('This experiment is unavailable in the archive.');
            }
            let studyEvidence = null;
            let studyError = null;
            try {
                const file = await json('/assets/chip-evidence/' + encodeURIComponent(experiment.study) + '.json');
                const entry = file?.experiments?.[id];
                if (!entry || entry.study !== experiment.study || entry.assembly !== experiment.assembly ||
                    !matchesLibraries(entry.libraries?.map(lib => lib.gsm), experiment.replicates)) {
                    throw new Error('The study file does not match this experiment.');
                }
                studyEvidence = file;
            } catch (err) {
                studyError = err.message;
            }
            const libraries = studyEvidence?.experiments[id].libraries || [];
            const curated = curatedExperiment(index, experiment);
            const nav = makeNavigation();
            const title = assayNames[experiment.assay] || record.platform;
            const content = el('div', null, 'mi-content');
            const study = publications?.archive === catalog.archive ? publications.studies[record.study] : null;
            window.appendEpigenomicsStudy(content, {
                study, accession: record.study,
                summary: study && window.chipStudySummaries?.[record.study],
            });
            const overview = el('section', null, 'mi-qc chip-overview');
            overview.append(el('h2', 'Metadata & QC'));
            const samples = el('span');
            experiment.replicates.forEach((gsm, i) => { if (i) samples.append(', '); samples.append(geo(gsm)); });
            overview.append(factList([
                ['GEO study', geo(record.study)], ['Source libraries', samples],
                ...(curated ? [['Condition', curated.condition.join(' · ') || null], ['Tissue', curated.tissue.join(' · ') || null],
                    ['Disease status', curated.disease], ['Treatment', curated.treatment], ['Genotype', curated.genotype],
                    ['Developmental stage', curated.stage], ['Anatomical site', curated.site], ['Histone mark', curated.mark],
                    ['Sample composition', curated.composition]] : []),
                ['Peak format', experiment.peak_type], ['Archive', record.metrics?.Archive || catalog.archive], ['Archive method', experiment.method],
                ['Control policy', experiment.control_policy], ['Archived public-use review', catalog.summary?.public_status],
            ], 'mi-facts'));
            const identifier = el('details', null, 'chip-identifier');
            identifier.append(el('summary', 'Experiment ID'), el('code', record.id));
            overview.append(identifier);
            if (curated?.mark === null) {
                overview.append(el('p', 'The submitted histone mark and antibody records disagree. The archived target is shown for reference.', 'mi-field-source'));
            }
            if (curated) overview.append(metadataDownload());
            else overview.append(el('p', 'Curated metadata is unavailable. Showing submitted values where available.', 'mi-field-source'));
            if (libraries.length) {
                overview.append(el('p', 'Post-trim reads include mapped and unmapped reads in the initial alignment. ' +
                    'The retention percentage shows how many of those reads passed filtering. Each mate counts separately in paired libraries.',
                    'mi-field-source'), libraryTable(libraries, curated));
            } else {
                overview.append(el('p', 'The per-library QC measurements could not be loaded.', 'mi-field-source'));
                if (curated) {
                    const specimens = curated.members.map(gsm => ({
                        gsm, title: curated.libraries[gsm].identity, source: curated.libraries[gsm].source,
                    }));
                    overview.append(libraryTable(specimens, curated, false));
                }
            }
            if (window.paperReview?.relevant(record.study,experiment.replicates)) {
                overview.append(link('View paper comparison','#paper-comparison'),el('br'));
            }
            const concordance=el('div',null,'chip-analysis');
            concordance.id='library-concordance';
            overview.append(concordance);
            content.append(overview);

            const sections = {};
            const hero = window.makeEpigenomicsOverview({
                nav, id: experiment.replicates.join(' · '), species: speciesName(record.species),
                accession: record.study, study, title: targetLabel(experiment, curated) + ' — ' + title,
                technology: title, sampleTitle: libraries[0]?.title || record.label,
                facts: [['Archived peaks', number.format(experiment.peaks)],
                    ['Source libraries', experiment.replicates.length], ['Assembly', record.reference]],
            });
            const observed = [hero];
            appendPanels(content, sectionsInfo.slice(1), sections, observed);
            root.classList.add('chip-detail');
            root.replaceChildren(hero, nav, content);
            document.title = record.label + ' · ' + record.study + ' | MultiSAID';
            document.querySelector('#inventory-find-dataset')?.addEventListener('click', () => {
                location.assign(backUrl() + '#catalog-search');
            });
            try {
                window.renderChipAnalysis({record, experiment, catalog, sections, concordance, studyEvidence, studyError, signal,
                    chromosomes: catalog.chromosomes?.[experiment.assembly]});
            } catch (error) {
                console.error('Unable to load the experiment analyses.', error);
                for (const body of Object.values(sections)) {
                    if (!body.childElementCount) body.append(el('p', 'This analysis could not be loaded. Reload to retry.'));
                }
            }
            trackNavigation(nav, observed);
        } finally {
            finishLoading?.();
        }
    }

    const ids = url.searchParams.getAll('dataset');

    async function loadSelection() {
        root.setAttribute('aria-busy', 'true');
        root.replaceChildren(el('p', ids.length ? 'Loading experiment…' : 'Loading experiment catalog…', 'chip-status'));
        try {
            if (ids.length === 0) {
                await browse();
            } else if (ids.length === 1 && ids[0].startsWith('EXP__') && ids[0].length <= 360) {
                await detail(ids[0]);
            } else {
                showError('Select a valid experiment from the catalog.', true);
            }
        } catch {
            if (!signal.aborted) showError(
                ids.length ? 'This experiment could not be opened. Check the accession or retry.' :
                    'The experiment catalog could not be loaded.', Boolean(ids.length), loadSelection);
        } finally {
            root.removeAttribute('aria-busy');
        }
    }

    const standalone = !ids.length && (url.searchParams.get('analysis') === 'local' ||
        (!url.search && ['#chromhmm','#state-agreement'].includes(url.hash)));
    let shortcut;
    if (standalone) {
        document.title = 'Local ChromHMM segmentation | MultiSAID';
        root.classList.add('chip-detail', 'chip-standalone');
        const hero = el('header', null, 'mi-hero');
        const inner = el('div', null, 'mi-inner'), intro = el('div');
        intro.append(el('div', 'Histone ChIP/CUT', 'mi-eyebrow'), el('h1', 'Local analysis'),
            el('p', 'Train a model for one sample or across matched samples, segment chromosomes or compare two state maps. All calculations stay in this tab.', 'mi-subtitle'));
        inner.append(intro);
        hero.append(inner);
        const content = el('div', null, 'mi-content');
        const nav = el('nav', null, 'chip-local-links');
        nav.setAttribute('aria-label', 'Histone tools');
        nav.append(link('← Sample Browser', backUrl()));
        nav.append(link('Segment chromosomes','#chromhmm'),link('Compare state maps','#state-agreement'));
        placeOverlap(nav);
        content.append(nav);
        appendPanels(content, sectionsInfo.filter(([key]) => key === 'chromhmm' || key === 'state-agreement'));
        root.replaceChildren(hero, content);
        document.querySelector('#inventory-find-dataset')?.addEventListener('click', () => {
            location.assign(backUrl() + '#catalog-search');
        });
    } else {
        if (!ids.length) {
            shortcut = link('Open local ChromHMM', url.pathname);
            shortcut.className = 'chip-local-link';
            const refresh = () => {
                const dest = new URL(backUrl(new URL(location.href)), url);
                dest.searchParams.set('analysis', 'local');
                shortcut.href = dest.href;
            };
            refresh();
            for (const event of ['focus','pointerdown','click','contextmenu']) shortcut.addEventListener(event, refresh);
            root.before(shortcut);
        }
        document.addEventListener('DOMContentLoaded', loadSelection, {once: true});
    }
})();
