(() => {
    'use strict';

    const root = document.querySelector('[data-atac-browser]');
    if (!root) return;
    const url = new URL(location.href);
    const downstream = Boolean(document.querySelector('[data-downstream-module="ATAC"]'));
    const legacy = downstream && url.searchParams.get('analysis') === 'downstream';
    const downstreamSections = {
        profile:'landscape', annotation:'regions', markers:'markers', differential:'differential',
        activity:'genes', pathway:'enrichment', motif:'enrichment'
    };
    const downstreamSectionIds = new Set(Object.values(downstreamSections));
    const controller = new AbortController();
    const {signal} = controller;
    window.addEventListener('pagehide', event => { if (!event.persisted) controller.abort(); });
    const nativeSections = [
        ['overview', 'Overview', 'specimen-card'], ['genome', 'Genome Browser', 'peak-track'],
        ['landscape', 'Accessibility Landscape', 'accessibility-track'], ['matrix', 'Peak Count Matrix', 'cell-signals'],
        ['regions', 'Peaks & Annotation', 'regulatory-element'], ['cells', 'Cell-level Analysis', 'cell-transcript'],
        ['clustering', 'Cell Clustering & UMAP', 'cell-signals'], ['markers', 'Cell-type Marker Peaks', 'peak-track'],
        ['differential', 'Differential Regions', 'differential-bars'], ['genes', 'Gene Activity', 'regulatory-element'],
        ['enrichment', 'Functional Enrichment', 'pathway-enrichment']
    ];
    const sectionGroups = downstream ? [
        ['Data exploration', nativeSections.filter(([id])=>!downstreamSectionIds.has(id))],
        ['Downstream analysis', nativeSections.filter(([id])=>downstreamSectionIds.has(id))],
        ['Local analysis', [['coaccessibility','Cicero Comparison','regulatory-element']]]
    ] : [['Analyses', nativeSections]];
    const sections = sectionGroups.flatMap(([,items])=>items);
    const api = '/api/inventory/atac/';
    const sources = window.atacSources;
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
    const studyInfo = () => released('/assets/atac-studies.json');
    const coordinateIndex = () => released('/assets/atac-native-qc-20261202/index.json');
    const supplementalSections={annotation:'regions',motif:'enrichment'};
    async function archiveLibraries() {
        const catalog=await window.readAtacDownstreamCatalog();
        if (catalog.module!=='ATAC' || !Array.isArray(catalog.enrichment)) throw Error('Invalid ATAC archive catalog.');
        const libraries=new Map();
        for (const r of catalog.enrichment) {
            if (r.module!=='ATAC' || r.scope!=='extra_candidate' || !r.available || r.dataset_id ||
                !Object.hasOwn(supplementalSections,r.kind) || !r.study || !r.key) continue;
            const id=r.study+':'+r.key;
            if (!libraries.has(id)) libraries.set(id,{study:r.study,sample:r.key,archiveLibrary:r.key,
                reference:r.assembly,sections:{}});
            libraries.get(id).sections[r.kind]=supplementalSections[r.kind];
            if (r.kind==='annotation' && r.version==='extra_exploratory' && r.public_access==='public' &&
                window.atacCandidates?.supports(r)) libraries.get(id).candidate=true;
        }
        return [...libraries.values()].sort((a,b)=>a.study.localeCompare(b.study)||a.sample.localeCompare(b.sample));
    }
    async function showArchiveList(study) {
        try {
            const records=(await archiveLibraries()).filter(r=>!study || r.study===study);
            if (!records.length) {
                if (study) root.append(status('No ATAC sample is indexed for '+study+'.'));
                return;
            }
            const box=node('details',null,'atac-archive-list');
            box.dataset.atacArchiveLibraries='';
            box.open=Boolean(study);
            box.append(node('summary','Supplementary ATAC libraries · '+records.length+' · exploratory'),
                status('Independent candidates outside the V8 catalog. Open a library for archived single-nucleus, gene and peak results.'));
            const list=node('ul');
            for (const r of records) {
                const dest=new URL(url.pathname,url);
                dest.searchParams.set('study',r.study);dest.searchParams.set('archiveLibrary',r.sample);
                const tab=legacy && url.searchParams.get('tab');
                if (tab && !Object.hasOwn(r.sections,tab) && !(r.candidate && Object.hasOwn(window.atacCandidates.sections,tab))) {
                    dest.searchParams.set('analysis','downstream');dest.searchParams.set('tab',tab);
                } else {
                    dest.hash=tab ? 'downstream-'+tab : (r.candidate ? 'overview' : 'downstream-annotation');
                }
                const a=link(r.study+' · '+r.sample,dest.href);a.dataset.archiveLibrary=r.sample;
                const li=node('li');li.append(a);list.append(li);
            }
            box.append(list);
            root.append(box);
        } catch {
            root.append(status('The archive-only library catalog could not be loaded. Reload this page to retry.'));
        }
    }
    async function catalogRecords() {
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
        return records;
    }
    async function browse() {
        const finishLoading=window.MultiSAIDLoading?.start("Loading accessibility datasets…");
        try {
            const records = await catalogRecords();
            const requestedStudy = downstream && url.searchParams.get('study');
            if (requestedStudy && !records.some(r=>r.study===requestedStudy)) {
                const title=node('h1','ATAC-seq libraries · '+requestedStudy);
                const heading=node('div',null,'atac-archive-heading');
                heading.append(title,link('Browse all ATAC samples',url.pathname));
                root.replaceChildren(heading);
                await showArchiveList(requestedStudy);
                return;
            }
            const [meta,coordinates] = await Promise.all([studyInfo(),coordinateIndex()]);
            const rows = records.map(r => {
                const m = meta?.samples?.[r.id];
                const entry = coordinates?.samples?.[[r.species,r.study,r.sample].join(':')];
                const umap = entry?.study === r.study && entry.sample === r.sample ? (entry.matched>0?'Coordinates available':'No matched coordinates') : 'Not verified';
                const source = sources.info(r);
                return {...r, umap, assembly:r.reference, sample:sources.label(r),
                    label:[source.title, m?.title, r.label].filter(Boolean).join(' '),
                    tissue:m?.tissue || '', condition:source.condition || m?.condition || ''};
            });
            const facets = {species:'Species', study:'Studies', assembly:'Assemblies'};
            if (coordinates) facets.umap='UMAP records';
            if (rows.some(r => r.condition)) facets.condition = 'Conditions';
            if (rows.some(r => r.tissue)) facets.tissue = 'Tissues';
            root.replaceChildren();
            const listing = node('div');
            root.append(listing);
            renderAssayCatalog({host:listing, records:rows, title:'Browse ATAC-seq Datasets',
                description:legacy ? 'Choose a sample to open the downstream analysis in its detail page.' :
                    'Browse '+records.length+' chromatin accessibility datasets from '+new Set(rows.map(r=>r.study)).size+' skin studies. Search by ATAC accession or paired matrix accession.',
                columns:{sample:'ATAC dataset',study:'Study',species:'Species',assembly:'Assembly',platform:'Assay',umap:'UMAP',condition:'Condition',tissue:'Tissue'},
                facets, secondaryFacets:[], defaultSort:'sample', unit:'samples',
                searchText:r=>[r.id,r.label,r.sample,r.study,r.assembly,r.condition,r.tissue].join(' ')});
            if (!meta) root.append(status('Submitted specimen metadata could not be loaded.'));
            if (location.hash === '#catalog-search') {
                document.querySelector('#inventory-find-dataset')?.click();
                history.replaceState(null,'',location.pathname+location.search);
            }
            if (downstream && !requestedStudy) await showArchiveList();
        } finally {
            finishLoading?.();
        }
    }
    function sectionNav(visibleSections=sections) {
        const nav = node('aside',null,'mi-index');
        nav.setAttribute('aria-label','Sample navigation');
        const links = node('nav');
        links.setAttribute('aria-label','Sample analyses');
        nav.append(link('←  Sample Browser',backUrl(),'mi-back'));
        if (!downstream) nav.append(node('p','Analyses'));
        for (const [name,items] of sectionGroups) {
            const entries=items.filter(item=>visibleSections.includes(item));
            if (!entries.length) continue;
            let targets=links;
            if (downstream) {
                const group=node('div',null,'atac-nav-group');
                const heading=node('h3',name);
                heading.id='atac-nav-'+entries[0][0]+'-group';
                group.setAttribute('role','group');
                group.setAttribute('aria-labelledby',heading.id);
                targets=node('div',null,'atac-group-links');
                group.append(heading,targets);
                links.append(group);
            }
            for (const [id,title,icon] of entries) {
                const a=link(title,'#'+id);
                const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
                const use=document.createElementNS(svg.namespaceURI,'use');
                use.setAttribute('href','/assets/vellum-icons.svg#'+icon);
                svg.setAttribute('class','concept-icon'); svg.setAttribute('width','16'); svg.setAttribute('height','16');
                svg.setAttribute('aria-hidden','true'); svg.append(use); a.prepend(svg); targets.append(a);
            }
        }
        nav.append(links);
        return nav;
    }
    function trackNavigation(nav) {
        const strip = nav.querySelector('nav');
        const links = [...strip.querySelectorAll('a')];
        const targets = links.map(a=>document.getElementById(a.hash.slice(1)));
        let tick, previous = links[0]?.hasAttribute('aria-current') ? 0 : undefined, anchorTop, resized=true;
        let pinned;
        function followHash() {
            const target=document.getElementById(location.hash.slice(1));
            pinned=target && root.contains(target) ? target : null;
            if (pinned?.id==='atac-input-checks') pinned.open=true;
            pinned?.scrollIntoView({behavior:'instant',block:'start'});
        }
        function update() {
            tick = null;
            const compact = innerWidth < 1200;
            const visibleTop = compact ? nav.getBoundingClientRect().bottom : nav.getBoundingClientRect().top;
            if (resized) {
                const padding=parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
                const margin=parseFloat(getComputedStyle(targets[1]).scrollMarginTop) || 0;
                anchorTop=padding+margin;
            }
            const line = Math.max(visibleTop+36,anchorTop+2);
            let current = 0;
            targets.forEach((elem,i)=>{ if (elem.getBoundingClientRect().top <= line) current=i; });
            if (current===previous && !resized) return;
            resized=false;
            if (previous!==undefined) links[previous].removeAttribute('aria-current');
            previous=current;
            const active=links[current];
            active.setAttribute('aria-current','location');
            if (compact) {
                const view=strip.getBoundingClientRect(), item=active.getBoundingClientRect();
                if (item.left<view.left) strip.scrollLeft+=item.left-view.left;
                else if (item.right>view.right) strip.scrollLeft+=item.right-view.right;
            }
        }
        const queue=()=>{ if (!tick) tick=requestAnimationFrame(update); };
        window.addEventListener('scroll',queue,{passive:true,signal});
        window.addEventListener('resize',()=>{resized=true;queue();},{signal});
        // Results above the selected section can arrive after the browser's initial anchor jump.
        // Keep the target in view until the reader starts interacting with the page.
        for (const event of ['wheel','touchstart','pointerdown','keydown']) {
            window.addEventListener(event,()=>{pinned=null;},{capture:true,passive:true,signal});
        }
        window.addEventListener('hashchange',followHash,{signal});
        const observer=new ResizeObserver(()=>{
            if (pinned?.id==='atac-input-checks') pinned.open=true;
            pinned?.scrollIntoView({behavior:'instant',block:'start'});
            queue();
        });
        targets.forEach(target=>observer.observe(target));
        signal.addEventListener('abort',()=>observer.disconnect(),{once:true});
        followHash();
        update();
    }
    const geo = (id) => link(id,'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc='+encodeURIComponent(id));
    // Generated by downstream.atac_source_checks from the frozen ATAC v8 matrices.
    const sourceChecks = [
        {"matrix":"GSM9338143","fragments":"GSM9338144","label":"SSc1","retained":5299,"nativePeaks":62956,"rnaEligible":3839,"producer":"cellranger-arc-2.0.0","sourceSha256":"fc26936fb64787895b27cc25005d239278c907fee7576b9b254d9858b20b3b8f","fragmentPrefixSha256":"1939b761cf88dd38f29e9088ea44b5496005374854f84c4f268b54c710e86c6c","peaksChecked":23,"matrixInsertions":6541,"fragmentInsertions":6541,"higherEntries":0,"lowerEntries":0,"changedCells":0},
        {"matrix":"GSM9338145","fragments":"GSM9338146","label":"SSc2","retained":3608,"nativePeaks":67804,"rnaEligible":2469,"producer":"cellranger-arc-2.0.1","sourceSha256":"1b3f9db3ca77c3b21cf49741c159cdc2cc702f5d74beb913f6fa3d7ac99d7f3c","fragmentPrefixSha256":"ba870fba3aeb9d7b504f3c4569ef941da6460749c78c5035d88bfa64888a207a","peaksChecked":19,"matrixInsertions":6725,"fragmentInsertions":6725,"higherEntries":0,"lowerEntries":0,"changedCells":0},
        {"matrix":"GSM9338147","fragments":"GSM9338148","label":"SSc3","retained":2054,"nativePeaks":37162,"rnaEligible":1540,"producer":"cellranger-arc-2.0.1","sourceSha256":"09ac58d1c8e3ab4b1771ffeb3259acd73d588d8d05087172b9c72ba7b697e783","fragmentPrefixSha256":"77a159a8d4ed7b41bc2ea0d0cfce1046225f42ccac5994698d94c01e94eb1f5f","peaksChecked":21,"matrixInsertions":2014,"fragmentInsertions":2014,"higherEntries":0,"lowerEntries":0,"changedCells":0},
        {"matrix":"GSM9338149","fragments":"GSM9338150","label":"SSc4","retained":3720,"nativePeaks":39883,"rnaEligible":1116,"producer":"cellranger-arc-2.0.1","sourceSha256":"3ef6efb4cb5b8608c75fdd567616f8744ea3bc8b0089143b8ef80c61fc97bd9b","fragmentPrefixSha256":"4939a3c4ebaf283f078afd5fe1c0af088f5d5a3dda00cfb20589cf9ecd817d67","peaksChecked":18,"matrixInsertions":2733,"fragmentInsertions":2733,"higherEntries":0,"lowerEntries":0,"changedCells":0},
        {"matrix":"GSM9338151","fragments":"GSM9338152","label":"SSc5","retained":5147,"nativePeaks":43196,"rnaEligible":3225,"producer":"cellranger-arc-2.0.2","sourceSha256":"1fb192d086181f6f4f634ec3617e69526501005036b4370ecfc13c989e5421bc","fragmentPrefixSha256":"c3585dfb78a68f0d66c27c64612cf885fb047ec048366cba2082e4dc8b980149","peaksChecked":19,"matrixInsertions":7702,"fragmentInsertions":7702,"higherEntries":0,"lowerEntries":0,"changedCells":0},
        {"matrix":"GSM9338153","fragments":"GSM9338154","label":"SSc6","retained":1697,"nativePeaks":87525,"rnaEligible":1319,"producer":"cellranger-arc-2.0.2","sourceSha256":"8014399cb0ef1f292b3ea5991adf6564c9ca34dbdbeb753a1ed03cb7277e99fe","fragmentPrefixSha256":"a1c71e3773f158bf8154da3829d42ce02c44d56b611c1e4df56127b48515f2d8","peaksChecked":27,"matrixInsertions":8406,"fragmentInsertions":8406,"higherEntries":0,"lowerEntries":0,"changedCells":0},
        {"matrix":"GSM9338155","fragments":"GSM9338156","label":"SSc7","retained":283,"nativePeaks":53915,"rnaEligible":192,"producer":"cellranger-arc-2.0.2","sourceSha256":"ef6cb1103480bbe33cde15fcf82689ef7460bef9b3c5c890339090578d3e10ce","fragmentPrefixSha256":"98a3434b5a7a50b8d4c16edfd811646627f182c3650694ae1e6901752e2b1030","peaksChecked":15,"matrixInsertions":345,"fragmentInsertions":345,"higherEntries":0,"lowerEntries":0,"changedCells":0},
        {"matrix":"GSM9338157","fragments":"GSM9338158","label":"SSc8","retained":3048,"nativePeaks":57176,"rnaEligible":1880,"producer":"cellranger-arc-2.0.2","sourceSha256":"8e0459cf573dd8d6e71f7c6546e312f8b1ef98701ba65f9f17c96bfe9bf0f4bf","fragmentPrefixSha256":"6ec1447fa2d9cb9d64b44a20dec980a84d19537825a171bec0a15f43f867bd45","peaksChecked":23,"matrixInsertions":9513,"fragmentInsertions":9513,"higherEntries":0,"lowerEntries":0,"changedCells":0},
        {"matrix":"GSM9338159","fragments":"GSM9338160","label":"SSc9","retained":5810,"nativePeaks":54796,"rnaEligible":5229,"producer":"cellranger-arc-2.0.2","sourceSha256":"7b88bf5923df1046ab83fb8b2342fb1de0893cbab460f32d26160114b2722a14","fragmentPrefixSha256":"3c91fa8a92130b8ea813f5b532315f38825aeb592c370328cedb561f55fe5e1b","peaksChecked":19,"matrixInsertions":5498,"fragmentInsertions":5498,"higherEntries":0,"lowerEntries":0,"changedCells":0},
        {"matrix":"GSM9338161","fragments":"GSM9338162","label":"SSc10","retained":5365,"nativePeaks":78210,"rnaEligible":3723,"producer":"cellranger-arc-2.0.2","sourceSha256":"8c0c3d831f9f07b78556339addc99e74a81c666e30e69c0db3bdc29126d5433d","fragmentPrefixSha256":"d713052f616ace5c3951cd69e7459d97b1fd0ec813ab6646bfd9cc17becef923","peaksChecked":31,"matrixInsertions":16601,"fragmentInsertions":16601,"higherEntries":0,"lowerEntries":0,"changedCells":0},
        {"matrix":"GSM9338163","fragments":"GSM9338164","label":"HC1","retained":5440,"nativePeaks":64858,"rnaEligible":4523,"producer":"cellranger-arc-2.0.1","sourceSha256":"a18477538baef7ae50905a50c2e836f6e9c55ac31c85d58b92caeb0b881d11fd","fragmentPrefixSha256":"0c49408fa03c67fe2904cab60aa9217ad4dee6e44746788d7fe43d203b973401","peaksChecked":14,"matrixInsertions":4690,"fragmentInsertions":4690,"higherEntries":0,"lowerEntries":0,"changedCells":0},
        {"matrix":"GSM9338165","fragments":"GSM9338166","label":"HC2","retained":3944,"nativePeaks":92404,"rnaEligible":3331,"producer":"cellranger-arc-2.0.1","sourceSha256":"e20acc872d5c9e5c524573522fe053a0d1b8337f9349a8e081443ce318db6e82","fragmentPrefixSha256":"caffba13a3030db7bd88c2e3ae85ce4c9a2c9dfe9aec9a5b0cfb1db366e1ce8b","peaksChecked":18,"matrixInsertions":3820,"fragmentInsertions":3820,"higherEntries":0,"lowerEntries":0,"changedCells":0},
        {"matrix":"GSM9338167","fragments":"GSM9338168","label":"HC3","retained":5397,"nativePeaks":50493,"rnaEligible":3740,"producer":"cellranger-arc-2.0.1","sourceSha256":"b6b9aa8c954815b8ebca8f642079659f180ec4078dbec98c3c7a2ffa81e8fde9","fragmentPrefixSha256":"4f0fa8a9f74a85c73ca210b15ebc745a4a6a88698cba74517bc25c9236920700","peaksChecked":18,"matrixInsertions":3180,"fragmentInsertions":5243,"higherEntries":1034,"lowerEntries":0,"changedCells":881},
        {"matrix":"GSM9338169","fragments":"GSM9338170","label":"HC4","retained":6041,"nativePeaks":63890,"rnaEligible":3367,"producer":"cellranger-arc-2.0.1","sourceSha256":"d7cf1a296cda1300b72f5c600079e810d5666e7e37ffacce3c5ef78ea06366dd","fragmentPrefixSha256":"b9cecd09934fd663c5d9f62d278cf899a6a3a2510c53e740c55067de1802670e","peaksChecked":21,"matrixInsertions":6574,"fragmentInsertions":6574,"higherEntries":0,"lowerEntries":0,"changedCells":0}
    ];
    function sourceReport(record,source) {
        const m=record.metrics;
        const row=sourceChecks.find(r=>r.matrix===source.matrix);
        if (!row || record.id!=='human:GSE312129:'+row.matrix || record.sample!==row.matrix ||
            record.reference!=='GRCh38' || source.atac!==row.fragments || source.name!==row.label ||
            m['Frozen release']!=='ATAC v8' || m['Source SHA-256']!==row.sourceSha256 ||
            m['Retained nuclei']!==row.retained || m['Native peaks']!==row.nativePeaks) return null;

        const report=node('details',null,'atac-source-report');
        report.id='atac-input-checks';
        report.open=Boolean(row.changedCells) || location.hash==='#'+report.id;
        const fmt=value=>value.toLocaleString('en-US');
        const title=row.changedCells ? 'Fragment counts differ' : 'Fragment counts agree';
        report.append(node('summary',title+' in the tested region · '+row.label));
        if (row.changedCells) {
            report.append(node('p','The discrepancy is unresolved. Do not substitute fragment counts for matrix counts in this sample.','atac-source-caution'));
        }
        report.append(node('p','All '+fmt(row.nativePeaks)+' peaks across '+fmt(row.retained)+
            ' retained nuclei match the filtered GEO matrix ('+row.matrix+'). Of those nuclei, '+
            fmt(row.rnaEligible)+' also passed RNA quality checks.'));
        report.append(node('p','We checked the separate fragment file ('+row.fragments+
            ') only at the '+row.peaksChecked+' peaks fully inside the first million bases of chromosome 1. Each fragment contributes one count per reported end inside a peak.'));
        report.append(factList([
            ['Matrix insertions',fmt(row.matrixInsertions)],['Fragment insertions',fmt(row.fragmentInsertions)],
            ['Nuclei with differences',fmt(row.changedCells)]
        ],'mi-facts'));
        const download=node('button','Download all 14 source checks (TSV)');
        download.type='button';
        download.addEventListener('click',()=>{
            const fields=Object.keys(sourceChecks[0]);
            const header=['release','assembly','chrom','start0','endExclusive','fullPeakMatrixMatchesGEO','fragmentPrefixBytes',...fields];
            const lines=sourceChecks.map(r=>['ATAC v8','GRCh38','chr1',0,1000000,true,1048576,...fields.map(k=>r[k])]);
            const tsv=[header,...lines].map(values=>values.join('\t')).join('\n')+'\n';
            const href=URL.createObjectURL(new Blob([tsv],{type:'text/tab-separated-values;charset=utf-8'}));
            const a=link('',href);
            a.download='GSE312129-ATAC-v8-source-checks.tsv';
            a.click();
            setTimeout(()=>URL.revokeObjectURL(href),1000);
        });
        report.append(download);
        return report;
    }
    function summary(record, specimen, study) {
        const nav=sectionNav();
        const m=record.metrics;
        const content=node('div',null,'mi-content');
        const source=sources.info(record);
        const accession=source.atac;
        const condition=source.condition || specimen?.condition;
        window.appendEpigenomicsStudy(content,{study,accession:record.study,sample:accession});
        const supplement=content.querySelector('.study-supplement');
        const qc=node('section',null,'mi-qc');
        const meta=[];
        if (source.matrix) {
            const matrixSource=node('p');
            matrixSource.append('ATAC fragments ',geo(source.atac),' · Paired GEX record ',geo(source.matrix),
                ' hosts the filtered multiome matrix. Analysis tables and exports use the matrix accession for this same library.');
            supplement.append(matrixSource);
            meta.push(['ATAC fragments',geo(source.atac)],['ATAC title',source.title],
                ['Matrix accession',geo(source.matrix)],['GEX title',specimen?.title],['Library label',source.name]);
            if (source.name==='SSc6') supplement.append(node('p','The GEX title reads “SS62”. Both the filtered matrix and the ATAC fragment file carry the SSC6 label.'));
        } else if (source.pooled) {
            supplement.append(node('p','This series-level multiome archive combines samples. Individual nuclei cannot be assigned to independent donors or irradiation groups from the available mapping.'));
            meta.push(['Series archive',source.title],['Source',geo(record.study)],['Scope','Pooled multiome object']);
        } else {
            meta.push(['ATAC accession',accession ? geo(accession) : null],['Submitted title',specimen?.title]);
        }
        meta.push(['Matrix key',record.sample],['Source material',specimen?.source],['Condition',condition],['Tissue',specimen?.tissue]);
        if (record.study==='GSE308361' && ['GSM9244046','GSM9244049','GSM9244050','GSM9244051'].includes(accession) &&
            m['Frozen release']==='ATAC v8' && m['Native peaks']<150) {
            supplement.append(node('p','Low peak count in the archived native matrix. Peak discovery used only a subset of fragments. Recalled peaks are a separate exploratory result. Sparse native counts cannot establish absence of accessibility.'));
        }
        for (const [name,value] of Object.entries(m)) {
            if (name === 'Source SHA-256') continue;
            meta.push([name,typeof value==='number' ? (Number.isInteger(value) ? value.toLocaleString('en-US') : number.format(value)) : value]);
        }
        qc.append(node('h2','Metadata & QC'),factList(meta,'mi-facts'));
        const report=sourceReport(record,source);
        if (report) qc.append(report);
        if (m['Source SHA-256']) {
            const provenance=node('details');
            provenance.append(node('summary','Source SHA-256'),node('code',m['Source SHA-256']));
            qc.append(provenance);
        }
        if (window.paperReview?.relevant(record.study,[accession])) {
            qc.append(link('View paper comparison','#paper-comparison'));
        }
        content.append(qc);
        const panels=analysisPanels(content,sections);
        root.classList.add('atac-detail');
        const hero=window.makeEpigenomicsOverview({
            nav, id:sources.label(record), species:record.species, accession:record.study, study,
            condition, tissue:specimen?.tissue, technology:record.platform,
            sampleTitle:specimen?.title || record.label,
            facts:[['Retained nuclei',m['Retained nuclei']?.toLocaleString('en-US')],
                ['Native peaks',m['Native peaks']?.toLocaleString('en-US')],['Assembly',record.reference]],
        });
        if (!location.hash) nav.querySelector('a[href="#overview"]').setAttribute('aria-current','location');
        root.replaceChildren(hero,nav,content);
        document.title=sources.label(record)+' · '+record.study+' | MultiSAID';
        document.querySelector('#inventory-find-dataset')?.addEventListener('click',()=>location.assign(backUrl()+'#catalog-search'));
        return {panels,nav};
    }
    // Compare user-provided scores in memory. No sample data or requests are involved.
    async function ciceroTable(file, mode, build, task) {
        if (file.size > 16*1024*1024) throw Error('Use a TSV up to 16 MiB.');
        const text = await file.text();
        task.throwIfAborted();
        let lines=0;
        for (let i=0;i<text.length;i++) {
            if (text.charCodeAt(i)===10 && ++lines>200001) throw Error('Use up to 200,000 rows per file.');
        }
        const rows = text.replace(/^\uFEFF/,'').split(/\r?\n/);
        const fields = line => line.split('\t').map(s=>s.trim().replace(/^"([^"]*)"$/, '$1'));
        const header = fields(rows.shift()).map(v=>v.toLowerCase());
        const columns = ['peak1','peak2','coaccess'].map(k=>header.indexOf(k));
        if (columns.some(i=>i<0) || new Set(header).size!==header.length)
            throw Error('Use a tab-separated header with Peak1, Peak2 and coaccess.');
        const result = new Map();
        function peak(text, line) {
            const match = mode==='closed' ? /^(chr(?:[1-9]\d?|X|Y|M))_(\d{1,10})_(\d{1,10})$/.exec(text)
                : /^(chr(?:[1-9]\d?|X|Y|M)):(\d{1,10})-(\d{1,10})$/.exec(text);
            const start = match && Number(match[2]) - (mode==='closed' ? 1 : 0);
            if (!match || Number(match[1].slice(3))>(build.startsWith('GRCh')?22:19) ||
                    start<0 || start>=Number(match[3]) || Number(match[3])>2147483647)
                throw Error('Check peak coordinates and format on line '+line+'.');
            return {chrom:match[1], start, end:Number(match[3])};
        }
        for (let i=0; i<rows.length; i++) {
            if (i%4000===0) {
                await new Promise(resolve=>setTimeout(resolve,0));
                task.throwIfAborted();
            }
            if (!rows[i].trim()) continue;
            const line=i+2;
            if (i>=200000) throw Error('Use up to 200,000 rows per file.');
            const values=fields(rows[i]);
            if (values.length!==header.length) throw Error('Check the number of columns on line '+line+'.');
            const [first,second,text]=columns.map(j=>values[j]);
            let a=peak(first,line), b=peak(second,line);
            if (a.chrom!==b.chrom || (a.start===b.start && a.end===b.end))
                throw Error('Use two distinct peaks on one chromosome on line '+line+'.');
            if (a.start>b.start || (a.start===b.start && a.end>b.end)) [a,b]=[b,a];
            const key=a.chrom+':'+a.start+'-'+a.end+'\t'+b.chrom+':'+b.start+'-'+b.end;
            let value=null;
            if (text!=='' && text!=='NA') {
                value=Number(text);
                if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text) || !Number.isFinite(value) || Math.abs(value)>1)
                    throw Error('Use a score from −1 to 1 or NA on line '+line+'.');
            }
            if (result.has(key) && result.get(key)!==value)
                throw Error('Conflicting scores for the same pair on line '+line+'.');
            result.set(key,value);
        }
        if (!result.size) throw Error('The file contains no peak pairs.');
        return result;
    }

    function ciceroComparison(host) {
        const card=node('article',null,'atac-card atac-cicero');
        const note=text=>node('p',text,'atac-note');
        const button=text=>{const b=node('button',text); b.type='button'; return b;};
        const field=(label,input)=>{const l=node('label',label); l.append(input);return l;};
        const controls=()=>node('div',null,'atac-controls');
        const select=options=>{
            const s=node('select');
            for (const [value,label] of options) s.add(new Option(label,value));
            return s;
        };
        const files=Array.from({length:2},()=>{
            const input=node('input'); input.type='file';input.accept='.tsv,.txt';return input;
        });
        const format=select([['closed','chr1_101_200 · 1-based'],['bed','chr1:100-200 · 0-based']]);
        const assembly=select([['','Select a shared assembly'],...['GRCh38','GRCh37','GRCm38','GRCm39'].map(k=>[k,k])]);
        const compare=button('Compare files'), demo=button('Try synthetic example'), clear=button('Clear');
        const form=controls(), actions=controls(), message=status('');
        form.classList.add('cicero-inputs');
        form.append(field('First run',files[0]),field('Second run',files[1]),field('Assembly',assembly),field('Peak format',format));
        actions.append(compare,demo,clear);
        const help=node('details');
        help.append(node('summary','File format and interpretation'),
            note('Use two tab-separated Cicero results with Peak1, Peak2 and coaccess columns. Each file can contain up to 200,000 rows and 16 MiB. Use primary chromosome names such as chr1 and chrX. Enter NA or leave a score empty for an unscored pair.'),
            note('Use inclusive ends for 1-based coordinates and exclusive ends for 0-based coordinates. Confirm both runs use the same genome assembly and coordinate convention. The tool matches exact boundaries in either order and combines identical duplicates. It cannot verify the assembly from the coordinates alone.'),
            note('A missing pair has no row in one file. A reported zero has a measured score. A shared direction describes these runs only and does not establish a physical interaction.'));
        const output=node('div'), filters=controls(), grid=node('div',null,'atac-grid');
        const cutoff=node('input'); cutoff.type='number'; cutoff.min='0';cutoff.max='1';cutoff.step='any';cutoff.value='0.1';
        const query=node('input');query.type='search';query.placeholder='chr1:100-200';query.maxLength=60;
        const labels=['Same sign','Opposite signs','Below cutoff','Measured zero','Unscored','First run only','Second run only'];
        const category=select([['','All pairs'],...labels.map(k=>[k,k])]);
        const download=button('Export filtered TSV'), prev=button('Previous'), next=button('Next');
        const counts=node('div',null,'cicero-counts'), paging=controls(), tally=status('');
        grid.tabIndex=0;grid.setAttribute('role','region');grid.setAttribute('aria-label','Peak comparison table');
        filters.append(field('Minimum |score| in both runs',cutoff),field('Comparison',category),field('Find peak',query),download);
        paging.append(prev,next,tally);
        output.hidden=true;
        output.append(filters,counts,grid,paging);
        card.append(node('h3','Compare two co-accessibility runs'),
            note('Open your own Cicero results on this device. Files stay in this tab. This comparison is independent of the displayed sample.'),
            form,actions,help,message,output);
        host.append(card);
        let job, data, matching=[], offset=0;
        function reset() {
            job?.abort(); job=null;data=null;matching=[];offset=0;
            output.hidden=true;grid.replaceChildren();counts.replaceChildren();message.textContent='';tally.textContent='';
            cutoff.value='0.1';cutoff.removeAttribute('aria-invalid');category.value='';query.value='';
        }
        function classify(a,b,t) {
            if (a===undefined) return 'Second run only';
            if (b===undefined) return 'First run only';
            if (a===null || b===null) return 'Unscored';
            if (a===0 || b===0) return 'Measured zero';
            if (Math.min(Math.abs(a),Math.abs(b))<t) return 'Below cutoff';
            return Math.sign(a)===Math.sign(b)?'Same sign':'Opposite signs';
        }
        const value=x=>x===undefined?'Absent':x===null?'NA':String(x);
        const headings=['Peak 1','Peak 2','First run','Second run','Comparison'];
        const cells=row=>[...row.key.split('\t'),value(row.a),value(row.b),row.label];
        function showPage() {
            const table=node('table'),head=table.createTHead().insertRow(),body=table.createTBody();
            for (const text of headings) {
                const th=node('th',text);th.scope='col';head.append(th);
            }
            for (const row of matching.slice(offset,offset+20)) {
                const tr=body.insertRow();
                for (const text of cells(row)) tr.insertCell().textContent=text;
            }
            grid.replaceChildren(table);grid.scrollTop=0;
            tally.textContent=matching.length ? (offset+1)+'–'+Math.min(offset+20,matching.length)+' of '+matching.length+' pairs' : 'No matching pairs.';
            prev.disabled=!offset;next.disabled=offset+20>=matching.length;
            download.disabled=!matching.length;
        }
        function filter() {
            if (!data) return;
            const min=cutoff.valueAsNumber;
            const valid=Number.isFinite(min) && min>=0 && min<=1;
            cutoff.setAttribute('aria-invalid',String(!valid));
            const total=new Map(labels.map(k=>[k,0]));
            const term=query.value.trim().toLowerCase();
            matching=[];offset=0;
            if (valid) for (const row of data.rows) {
                if (term && !row.key.toLowerCase().includes(term)) continue;
                row.label=classify(row.a,row.b,min);
                total.set(row.label,total.get(row.label)+1);
                if (!category.value || category.value===row.label) matching.push(row);
            }
            counts.replaceChildren();
            for (const [label,count] of total) {
                const item=node('div',label);
                item.prepend(node('span',count.toLocaleString('en-US')));
                counts.append(item);
            }
            showPage();
            if (!valid) tally.textContent='Enter a minimum score between 0 and 1.';
        }
        for (const control of [cutoff,category,query]) control.oninput=filter;
        prev.onclick=()=>{offset-=20;showPage();};
        next.onclick=()=>{offset+=20;showPage();};
        download.onclick=async()=>{
            if (!data || !matching.length) return;
            const active=data;
            const rows=matching, min=cutoff.valueAsNumber;
            const finish=window.MultiSAIDLoading?.start('Preparing the comparison…',{signal:job.signal});
            try {
                const parts=['source\tassembly\tcoordinates\tminimum_abs_score\tpeak1\tpeak2\tfirst\tsecond\tcomparison\n'];
                const prefix=[active.source,active.assembly,'BED0',min].join('\t')+'\t';
                for (let i=0;i<rows.length;i+=5000) {
                    await new Promise(resolve=>setTimeout(resolve,0));
                    if (active!==data) return;
                    parts.push(rows.slice(i,i+5000).map(r=>prefix+[...cells(r).slice(0,4),classify(r.a,r.b,min)].join('\t')+'\n').join(''));
                }
                const href=URL.createObjectURL(new Blob(parts,{type:'text/tab-separated-values'}));
                const anchor=link('Download',href);
                anchor.download='cicero-'+active.source+'-'+active.assembly+'.tsv';
                anchor.click();
                setTimeout(()=>URL.revokeObjectURL(href),30000);
            } finally {finish?.();}
        };
        function example(scores,reverse) {
            const rows=['Peak1\tPeak2\tcoaccess'];
            scores.forEach((score,i)=>{
                if (score===undefined) return;
                const a='chr1_101_200',b='chr1_'+(301+i*200)+'_'+(400+i*200);
                rows.push([reverse?b:a,reverse?a:b,score].join('\t'));
            });
            return new Blob([rows.join('\n')]);
        }
        async function run(synthetic) {
            reset();
            const inputs=synthetic ? [example([0.6,0.4,0.01,0.3,'NA',-0.3]),example([0.4,-0.5,0.7,0,0.3,undefined,0.9],true)] : files.map(f=>f.files[0]);
            if (inputs.some(f=>!f) || (!synthetic && !assembly.value)) {
                message.textContent='Choose two TSV files and their shared assembly.';return;
            }
            const source=synthetic?'synthetic':'local';
            const build=synthetic?'GRCh38':assembly.value, mode=synthetic?'closed':format.value;
            job=new AbortController();
            const task=job.signal;
            const finish=window.MultiSAIDLoading?.start('Comparing peak pairs…',{signal:task});
            let where='First run';
            try {
                const first=await ciceroTable(inputs[0],mode,build,task);
                where='Second run';
                const second=await ciceroTable(inputs[1],mode,build,task);
                task.throwIfAborted();
                const rows=[];
                for (const [key,a] of first) rows.push({key,a,b:second.get(key)});
                for (const [key,b] of second) if (!first.has(key)) rows.push({key,b});
                data={source,assembly:build,rows};
                message.textContent=(synthetic?'Synthetic example':'Local comparison')+' · '+build+' · '+rows.length+
                    ' unique pairs. Coordinates use 0-based, half-open intervals. Counts cover all categories matching your peak search.';
                filter();
                output.hidden=false;
            } catch (error) {
                if (!task.aborted) message.textContent=where+' — '+error.message;
            } finally {finish?.();}
        }
        for (const control of [...files,format,assembly]) control.onchange=reset;
        compare.onclick=()=>run(false);
        demo.onclick=()=>run(true);
        clear.onclick=()=>{
            reset();
            for (const input of files) input.value='';
            assembly.value='';format.value='closed';
            message.textContent='Files and comparison cleared.';
        };
        signal.addEventListener('abort',reset,{once:true});
    }

    function analysisPanels(content,visibleSections) {
        const panels={};
        for (const [key,title] of visibleSections.slice(1)) {
            const section=node('section',null,'atac-panel');section.id=key;
            const heading=node('h2',title);heading.id=key+'-heading';
            section.setAttribute('aria-labelledby',heading.id);
            panels[key]=node('div');
            if (key==='coaccessibility') ciceroComparison(panels[key]);
            section.append(heading,panels[key]);content.append(section);
        }
        return panels;
    }
    function restoreAnalysisLink(available,messageHost,defaultTab) {
        if (!legacy) return;
        const tab=url.searchParams.get('tab') || defaultTab;
        url.searchParams.delete('analysis');
        url.searchParams.delete('tab');
        if (Object.hasOwn(available,tab)) {
            url.hash='downstream-'+tab;
        } else {
            url.hash='overview';
            messageHost.prepend(status(tab==='paired' ?
                'Paired RNA and ATAC analysis is indexed for GSE312129 only.' :
                'The requested analysis is unavailable for this library.'));
        }
        history.replaceState(null,'',url);
    }
    async function archiveDetail(id) {
        const study=url.searchParams.get('study');
        const matches=(await archiveLibraries()).filter(r=>r.sample===id && (!study || study===r.study));
        if (matches.length!==1) throw Error('Unknown archive library.');
        const record=matches[0];
        const additional=record.candidate ? window.atacCandidates.sections : {};
        const available={...record.sections,...additional};
        const visibleSections=sections.filter(([key])=>key==='overview'||Object.values(available).includes(key));
        const nav=sectionNav(visibleSections);
        nav.append(node('small','Supplementary · outside V8','atac-use'));
        const {studies} = await studyInfo() || {};
        const meta=record.candidate ? window.atacCandidates.metadata(record) : {};
        const studyInfoRow=studies?.[record.study] || meta.study;
        const hero=window.makeEpigenomicsOverview({
            nav, id:record.sample, accession:record.study, study:studyInfoRow, species:meta.species,
            title:'Supplementary library · exploratory', technology:'ATAC-seq',
            facts:[['Assembly',record.reference],['GEO sample',meta.sample ?? record.sample]],
        });
        const content=node('div',null,'mi-content');
        window.appendEpigenomicsStudy(content, {study:studyInfoRow, accession:record.study,sample:record.sample});
        const panels=analysisPanels(content,visibleSections);
        root.classList.add('atac-detail');
        if (!location.hash) nav.querySelector('a[href="#overview"]').setAttribute('aria-current','location');
        root.replaceChildren(hero,nav,content);
        document.title=record.sample+' · '+record.study+' | MultiSAID';
        document.querySelector('#inventory-find-dataset')?.addEventListener('click',()=>location.assign(url.pathname+'#catalog-search'));
        restoreAnalysisLink(available,content,Object.keys(record.sections).sort()[0]);
        if (record.candidate) window.atacCandidates.mount({record,panels,signal,node,link,status,geo});
        await window.mountAtacDownstream({record,panels,sections:record.sections,signal});
        trackNavigation(nav);
    }
    async function detail(id) {
        const finishLoading=window.MultiSAIDLoading?.start("Loading the accessibility dataset…");
        try {
            const [record,meta,evidenceIndex,embeddingIndex]=await Promise.all([
                read(api+'detail?'+new URLSearchParams({dataset:id})),studyInfo(),
                released('/assets/atac-evidence/catalog.json'),coordinateIndex()]);
            if (record.id!==id || !Array.isArray(record.tools) || !record.metrics) throw Error('Unknown sample.');
            if (legacy && url.searchParams.has('study') && url.searchParams.get('study')!==record.study) {
                url.searchParams.delete('dataset');
                history.replaceState(null,'',url);
                return browse();
            }
            const specimen=meta?.samples?.[id];
            const {panels,nav}=summary(record,specimen,meta?.studies?.[record.study]);
            const analysisSections=record.study==='GSE312129' ? {...downstreamSections,paired:'genes'} : downstreamSections;
            restoreAnalysisLink(analysisSections,root.querySelector('.study-supplement'),'differential');
            const gate=node('small','Archived visualization QC · '+(record.metrics['Public visualization'] || 'Not reported'),'atac-use');
            nav.append(gate);
            const nativeReady=window.renderAtacAnalysis({record,panels,evidenceIndex,embeddingIndex,signal,read,node,link,status,factList,
                fullMatrix:root.hasAttribute('data-atac-matrices'),downstream});
            if (downstream) {
                try {
                    await window.mountAtacDownstream({record,specimen,panels,sections:analysisSections,signal});
                } catch (error) {
                    if (signal.aborted) return;
                    console.error('ATAC downstream analysis',error.message);
                    for (const key of downstreamSectionIds) {
                        panels[key].append(status('The downstream analysis could not be loaded. Reload this page to retry.'));
                    }
                }
            }
            await nativeReady;
            trackNavigation(nav);
        } finally {
            finishLoading?.();
        }
    }
    const ids=url.searchParams.getAll('dataset'), archived=url.searchParams.getAll('archiveLibrary');
    const sampleRequest=ids.length+archived.length;
    async function start() {
        if (!sampleRequest) return browse();
        if (sampleRequest===1) {
            if (ids[0] && ids[0].length<=360) {
                const requested=ids[0];
                if (!requested.includes(':') || /^human:GSE312129:GSM\d+$/.test(requested)) {
                    const record=sources.resolve(await catalogRecords(),requested);
                    if (!record) throw Error('Unknown or ambiguous accession.');
                    return detail(record.id);
                }
                return detail(requested);
            }
            if (downstream && archived[0] && archived[0].length<=360) return archiveDetail(archived[0]);
        }
        throw Error('Invalid sample.');
    }
    function loadSelection() {
        root.setAttribute('aria-busy','true');
        root.replaceChildren(status(sampleRequest?'Loading sample…':'Loading datasets…'));
        start().catch(error=>{
            if (signal.aborted) return;
            console.error('ATAC browser',error.message);
            const msg=status(sampleRequest?'This dataset could not be opened.':'The ATAC catalog could not be loaded.');
            const retry=node('button','Retry');retry.type='button';retry.onclick=loadSelection;
            msg.append(' ',retry,' ',link('Return to Sample Browser',backUrl()));root.replaceChildren(msg);
        }).finally(()=>{root.removeAttribute('aria-busy');});
    }
    loadSelection();
})();
