(() => {
    'use strict';

    const root = document.querySelector('[data-atac-browser]');
    if (!root) return;
    const url = new URL(location.href);
    const controller = new AbortController();
    const {signal} = controller;
    window.addEventListener('pagehide', event => { if (!event.persisted) controller.abort(); });
    const sections = [
        ['overview', 'Overview', 'specimen-card'], ['genome', 'Genome Browser', 'peak-track'],
        ['landscape', 'Accessibility Landscape', 'accessibility-track'], ['matrix', 'Peak Count Matrix', 'cell-signals'],
        ['regions', 'Peaks & Annotation', 'regulatory-element'], ['cells', 'Cell-level Analysis', 'cell-transcript'],
        ['clustering', 'Cell Clustering & UMAP', 'cell-signals'], ['markers', 'Cell-type Marker Peaks', 'peak-track'],
        ['differential', 'Differential Regions', 'differential-bars'], ['genes', 'Gene Activity', 'regulatory-element'],
        ['enrichment', 'Functional Enrichment', 'pathway-enrichment']
    ];
    const api = '/api/inventory/atac/';
    const number = new Intl.NumberFormat('en-US', {maximumSignificantDigits: 5});
    function node(tag, text, cls) {
        const result = document.createElement(tag);
        if (text != null) result.textContent = text;
        if (cls) result.className = cls;
        return result;
    }
    function link(text, href, cls) {
        const a = node('a', text, cls);
        a.href = href;
        return a;
    }
    async function read(path, requestSignal = signal) {
        const res = await fetch(path, {signal: requestSignal, headers: {Accept:'application/json'}});
        if (!res.ok) throw Error('Request failed (' + res.status + ').');
        return res.json();
    }
    function status(message) {
        const p = node('p', message, 'atac-status');
        p.setAttribute('role','status');
        return p;
    }
    function backUrl() {
        const dest = new URL(url.pathname, url);
        for (const key of ['species','study','platform','assembly','tissue','condition','umap','q','page','offset','sort','order']) {
            if (url.searchParams.has(key)) dest.searchParams.set(key, url.searchParams.get(key));
        }
        return dest.pathname + dest.search;
    }
    function factList(entries, cls) {
        const dl = node('dl', null, cls);
        for (const [key,value] of entries) {
            const div = node('div');
            const dd = node('dd');
            dd.append(value ?? 'Not reported');
            div.append(node('dt',key),dd);
            dl.append(div);
        }
        return dl;
    }
    const optional = path => read(path).catch(() => null);
    const release = 'unified_release_20261123_v8';
    const released = path => optional(path).then(data=>data?.release===release ? data : null);
    const studyInfo = released('/assets/atac-studies.json');
    const coordinateIndex = released('/assets/atac-native-qc-20261202/index.json');
    async function browse() {
        const finishLoading = window.MultiSAIDLoading?.start("Loading accessibility datasets…");
        try {
            const records = [];
            const ids = new Set();
            let offset = 0;
            let total;
            do {
                const data = await read(api+'datasets?offset='+offset);
                total ??= data.total;
                if (!Number.isInteger(total) || data.total !== total || data.offset !== offset || !Array.isArray(data.rows)) throw Error('Incomplete catalog');
                for (const row of data.rows) {
                    if (ids.has(row.id)) throw Error('Repeated sample.');
                    ids.add(row.id);
                    records.push(row);
                }
                if (data.next_offset != null && (!data.rows.length || data.next_offset !== records.length)) throw Error('Invalid page');
                offset = data.next_offset;
            } while (offset != null);
            if (records.length !== total) throw Error('Incomplete catalog');
            const [meta,coordinates] = await Promise.all([studyInfo,coordinateIndex]);
            const rows = records.map(r => {
                const m = meta?.samples?.[r.id];
                const entry = coordinates?.samples?.[[r.species,r.study,r.sample].join(':')];
                const umap = entry?.study === r.study && entry.sample === r.sample ? (entry.matched>0?'Coordinates available':'No matched coordinates') : 'Not verified';
                return {...r, umap, assembly:r.reference, label:m?.title || r.label, tissue:m?.tissue || '', condition:m?.condition || ''};
            });
            const facets = {species:'Species', study:'Studies', assembly:'Assemblies'};
            if (coordinates) facets.umap='UMAP records';
            if (rows.some(r => r.condition)) facets.condition = 'Conditions';
            if (rows.some(r => r.tissue)) facets.tissue = 'Tissues';
            root.replaceChildren();
            const listing = node('div');
            root.append(listing);
            renderAssayCatalog({host:listing, records:rows, title:'Browse ATAC-seq Datasets',
                description:'Browse '+total+' single-cell chromatin accessibility datasets from '+new Set(rows.map(r=>r.study)).size+' skin studies.',
                columns:{sample:'Sample',study:'Study',species:'Species',assembly:'Assembly',platform:'Assay',umap:'UMAP',condition:'Condition',tissue:'Tissue'},
                facets, secondaryFacets:[], defaultSort:'sample', unit:'samples',
                searchText:r=>[r.id,r.label,r.sample,r.study,r.assembly,r.condition,r.tissue].join(' ')});
            if (!meta) root.append(status('Submitted specimen metadata could not be loaded.'));
            if (location.hash === '#catalog-search') {
                document.querySelector('#inventory-find-dataset')?.click();
                history.replaceState(null,'',location.pathname+location.search);
            }
        } finally {
            finishLoading?.();
        }
    }
    function sectionNav() {
        const nav = node('aside',null,'mi-index');
        nav.setAttribute('aria-label','Sample navigation');
        const links = node('nav');
        links.setAttribute('aria-label','Sample analyses');
        for (const [id,title,icon] of sections) {
            const a=link(title,'#'+id);
            const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
            const use=document.createElementNS(svg.namespaceURI,'use');
            use.setAttribute('href','/assets/vellum-icons.svg#'+icon);
            svg.setAttribute('class','concept-icon'); svg.setAttribute('width','16'); svg.setAttribute('height','16');
            svg.setAttribute('aria-hidden','true'); svg.append(use); a.prepend(svg); links.append(a);
        }
        nav.append(link('←  Sample Browser',backUrl(),'mi-back'),node('p','Analyses'),links);
        return nav;
    }
    function highlight(nav) {
        const links = [...nav.querySelectorAll('nav a')];
        const targets = links.map(a=>document.getElementById(a.hash.slice(1)));
        let tick;
        function update() {
            tick = null;
            const line = (innerWidth >= 1200 ? 50 : nav.getBoundingClientRect().bottom) + 36;
            let current = 0;
            targets.forEach((elem,i)=>{ if (elem.getBoundingClientRect().top <= line) current=i; });
            links.forEach((a,i)=>{ if (i===current) a.setAttribute('aria-current','location'); else a.removeAttribute('aria-current'); });
        }
        const queue=()=>{ if (!tick) tick=requestAnimationFrame(update); };
        window.addEventListener('scroll',queue,{passive:true,signal});
        window.addEventListener('resize',queue,{signal});
        update();
    }
    const geo = (id) => link(id,'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc='+encodeURIComponent(id));
    function summary(record, specimen, study) {
        const nav=sectionNav();
        const hero=node('section',null,'mi-hero');
        hero.id='overview';
        const inner=node('div',null,'mi-inner'), title=node('div');
        const eyebrow=node('p','Dataset ','mi-eyebrow');
        eyebrow.append(node('code',record.study));
        title.append(eyebrow,node('h1',specimen?.title || record.label),node('p',record.sample,'mi-subtitle'));
        const m=record.metrics;
        inner.append(title,factList([['Retained nuclei',m['Retained nuclei']?.toLocaleString('en-US')],['Species',record.species],
            ['Assembly',record.reference],['Native peaks',m['Native peaks']?.toLocaleString('en-US')],['Assay',record.platform]],'mi-hero-facts'));
        hero.append(inner);
        const content=node('div',null,'mi-content');
        const studyCard=node('section',null,'mi-study');
        studyCard.setAttribute('aria-label','Study and publication');
        const items=[['Study', study?.title || geo(record.study)]];
        if (study?.design) items.push(['Overall design',study.design]);
        if (study?.pmids?.length) {
            const pub=node('span');
            study.pmids.forEach((id,i)=>{if (i) pub.append(', ');pub.append(link(id,'https://pubmed.ncbi.nlm.nih.gov/'+encodeURIComponent(id)+'/'));});
            items.push(['PubMed',pub]);
        }
        items.push(['GEO accession',geo(record.study)]);
        for (const [key,val] of items) {
            const row=node('div'), value=node('div',null,'mi-study-value');value.append(val);
            row.append(node('span',key,'mi-study-label'),value);studyCard.append(row);
        }
        const qc=node('section',null,'mi-qc');
        const accession = specimen?.gsm || record.sample.match(/GSM\d+/)?.[0];
        const meta=[['Sample',record.sample],['Source library',accession ? geo(accession) : null],
            ['Source',specimen?.source],['Condition',specimen?.condition],['Tissue',specimen?.tissue]];
        for (const [name,value] of Object.entries(m)) {
            if (name === 'Source SHA-256') continue;
            meta.push([name,typeof value==='number' ? (Number.isInteger(value) ? value.toLocaleString('en-US') : number.format(value)) : value]);
        }
        qc.append(node('h2','Metadata & QC'),factList(meta,'mi-facts'));
        if (m['Source SHA-256']) {
            const provenance=node('details');
            provenance.append(node('summary','Source SHA-256'),node('code',m['Source SHA-256']));
            qc.append(provenance);
        }
        if (window.paperReview?.relevant(record.study,[accession])) {
            qc.append(link('View paper comparison','#paper-comparison'));
        }
        content.append(studyCard,qc);
        const panels={};
        for (const [key,title] of sections.slice(1)) {
            const section=node('section',null,'atac-panel');section.id=key;
            const heading=node('h2',title);heading.id=key+'-heading';
            section.setAttribute('aria-labelledby',heading.id);
            panels[key]=node('div');
            section.append(heading,panels[key]);content.append(section);
        }
        root.classList.add('atac-detail');
        root.replaceChildren(nav,hero,content);
        document.title=record.label+' · '+record.study+' | MultiSAID';
        document.querySelector('#inventory-find-dataset')?.addEventListener('click',()=>location.assign(backUrl()+'#catalog-search'));
        return {panels,nav};
    }
    async function detail(id) {
        const finishLoading = window.MultiSAIDLoading?.start("Loading the accessibility dataset…");
        try {
            const [record,meta,evidenceIndex,embeddingIndex]=await Promise.all([
                read(api+'detail?'+new URLSearchParams({dataset:id})),studyInfo,
                released('/assets/atac-evidence/catalog.json'),coordinateIndex]);
            if (record.id!==id || !Array.isArray(record.tools) || !record.metrics) throw Error('Unknown sample.');
            const {panels,nav}=summary(record,meta?.samples?.[id],meta?.studies?.[record.study]);
            const gate=node('small','Public visualization · '+(record.metrics['Public visualization'] || 'Not reported'),'atac-use');
            nav.prepend(gate);
            await window.renderAtacAnalysis({record,panels,evidenceIndex,embeddingIndex,signal,read,node,link,status,factList,fullMatrix:root.hasAttribute('data-atac-matrices')});
            const target=panels[location.hash.slice(1)]?.parentElement;
            if (target) target.scrollIntoView();
            highlight(nav);
        } finally {
            finishLoading?.();
        }
    }
    const ids=url.searchParams.getAll('dataset');
    function loadSelection() {
        root.setAttribute('aria-busy', 'true');
        root.replaceChildren(status(ids.length ? 'Loading sample…' : 'Loading datasets…'));
        (ids.length===0 ? browse() : ids.length===1 && ids[0].length<=360 && ids[0] ? detail(ids[0]) : Promise.reject(Error('Invalid sample'))).catch(error=>{
            if (signal.aborted) return;
            console.error('ATAC browser',error.message);
            const msg=status(ids.length?'This dataset could not be opened.':'The ATAC catalog could not be loaded.');
            const retry=node('button','Retry');retry.type = 'button';
            retry.onclick = loadSelection;
            msg.append(' ',retry,' ',link('Return to Sample Browser',backUrl()));root.replaceChildren(msg);
        }).finally(() => {
            root.removeAttribute('aria-busy');
        });
    }
    loadSelection();
})();
