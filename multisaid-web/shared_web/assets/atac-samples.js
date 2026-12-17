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
    const localSections = [['cicero-fit','Cicero Fitting','regulatory-element'],
            ['coaccessibility','Cicero Comparison','regulatory-element'],
            ['motif-deviations','chromVAR Deviations','differential-bars'],
            ['motif-donors','chromVAR Donors','cell-signals'],
            ['reference-check','Reference Check','peak-track'],
            ['footprints','Footprint Scores','accessibility-track'],
            ['motif-footprints','Motif Footprints','accessibility-track'],
            ['differential-footprints','Differential Footprints','differential-bars'],
            ['paired-counts','RNA–ATAC Associations','differential-bars'],
            ['label-transfer','Cell Label Comparison','cell-signals']];
    const sectionGroups = downstream ? [
        ['Data exploration', nativeSections.filter(([id])=>!downstreamSectionIds.has(id))],
        ['Downstream analysis', nativeSections.filter(([id])=>downstreamSectionIds.has(id))],
        ['Local analysis', localSections]
    ] : [['Analyses', nativeSections]];
    const sections = sectionGroups.flatMap(([,items])=>items);
    const api = '/api/inventory/atac/';
    let sources;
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
    function backUrl(from=url) {
        const dest = new URL(url.pathname, url);
        for (const key of ['species','study','platform','assembly','tissue','condition','umap','q','page','offset','sort','order']) {
            if (from.searchParams.has(key)) dest.searchParams.set(key, from.searchParams.get(key));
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
    const curationIndex = () => optional('/assets/epigenomics-metadata-json.txt');
    function metadataDownload() {
        const a = link('Download ATAC and Histone metadata (TSV)', '/assets/epigenomics-metadata-tsv.txt');
        a.download = 'epigenomics-metadata.tsv';
        return a;
    }
    function curatedSample(index, record, source) {
        const row = index?.atac?.[record.id];
        if (!row || row.study !== record.study || row.species !== record.species ||
            !Array.isArray(row.members) || !row.members.every(gsm => /^GSM\d+$/.test(gsm)) ||
            new Set(row.members).size !== row.members.length) return null;
        // A paired GEX accession is the frozen matrix key. A series archive
        // has no single sample key and must stay pooled.
        if (source.pooled) return row.members.length > 1 ? row : null;
        const expected = [source.atac, source.matrix].filter(Boolean);
        return expected.length && expected.length === row.members.length &&
            expected.every(gsm => row.members.includes(gsm)) ? row : null;
    }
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
            const [meta,coordinates,index] = await Promise.all([studyInfo(),coordinateIndex(),curationIndex()]);
            const rows = records.map(r => {
                const m = meta?.samples?.[r.id];
                const entry = coordinates?.samples?.[[r.species,r.study,r.sample].join(':')];
                const umap = entry?.study === r.study && entry.sample === r.sample ? (entry.matched>0?'Coordinates available':'No matched coordinates') : 'Not verified';
                const source = sources.info(r);
                const curated = curatedSample(index, r, source);
                return {...r, umap, assembly:r.reference, sample:sources.label(r),
                    curated, platform:curated?.assay || r.platform,
                    label:[source.title, m?.title, r.label, curated?.identity, curated?.members,
                        curated?.disease, curated?.treatment, curated?.genotype, curated?.stage,
                        curated?.site, curated?.composition].flat().filter(Boolean).join(' '),
                    tissue:curated ? curated.tissue : m?.tissue,
                    condition:curated ? curated.condition : source.condition || m?.condition};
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
                searchText:r=>[r.id,r.label,r.sample,r.study,r.species,r.assembly,r.platform,r.condition,r.tissue].join(' ')});
            if (rows.every(r => r.curated)) {
                listing.querySelector('.page-hero__description').append(' ', metadataDownload());
            } else root.append(status('Curated metadata is unavailable for some datasets. Showing submitted values where available.'));
            if (shortcut) {
                const focused=document.activeElement===shortcut;
                listing.querySelector('.page-hero__inner').append(shortcut);
                if (focused) shortcut.focus({preventScroll:true});
            }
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
        {"matrix":"GSM9338143","fragments":"GSM9338144","label":"SSc1","retained":5299,"nativePeaks":62956,"rnaEligible":3839,"producer":"cellranger-arc-2.0.0","sourceSha256":"fc26936fb64787895b27cc25005d239278c907fee7576b9b254d9858b20b3b8f","fragmentPrefixSha256":"1939b761cf88dd38f29e9088ea44b5496005374854f84c4f268b54c710e86c6c","peaksChecked":23,"matrixInsertions":6541,"fragmentInsertions":6541,"higherEntries":0,"lowerEntries":0,"changedCells":0,"geoNuclei":6836,"geoSha256":"d0f412a317d9c71394f5a28571e25039350f6a334449db84cd5ac991c381dd58","geoMatrixInsertions":7984,"geoFragmentInsertions":7984,"geoHigherEntries":0,"geoLowerEntries":0,"geoChangedCells":0,"allPeakEntries":333603844,"allPeakInsertions":20155869,"fullFragmentSha256":"02287eaccbf0404b88883f9d700578c7e04f49bd5df92ae9aec687c7e9deb95a"},
        {"matrix":"GSM9338145","fragments":"GSM9338146","label":"SSc2","retained":3608,"nativePeaks":67804,"rnaEligible":2469,"producer":"cellranger-arc-2.0.1","sourceSha256":"1b3f9db3ca77c3b21cf49741c159cdc2cc702f5d74beb913f6fa3d7ac99d7f3c","fragmentPrefixSha256":"ba870fba3aeb9d7b504f3c4569ef941da6460749c78c5035d88bfa64888a207a","peaksChecked":19,"matrixInsertions":6725,"fragmentInsertions":6725,"higherEntries":0,"lowerEntries":0,"changedCells":0,"geoNuclei":4635,"geoSha256":"6ee88ab73e586467166cb7c399f1b8b4295dea81388ccca760f6882beec30f95","geoMatrixInsertions":7935,"geoFragmentInsertions":7935,"geoHigherEntries":0,"geoLowerEntries":0,"geoChangedCells":0,"allPeakEntries":244636832,"allPeakInsertions":15722683,"fullFragmentSha256":"af01f64db336484138973ffd31520eb8e1e8e0ba8991510b1d818bd7dd008d11"},
        {"matrix":"GSM9338147","fragments":"GSM9338148","label":"SSc3","retained":2054,"nativePeaks":37162,"rnaEligible":1540,"producer":"cellranger-arc-2.0.1","sourceSha256":"09ac58d1c8e3ab4b1771ffeb3259acd73d588d8d05087172b9c72ba7b697e783","fragmentPrefixSha256":"77a159a8d4ed7b41bc2ea0d0cfce1046225f42ccac5994698d94c01e94eb1f5f","peaksChecked":21,"matrixInsertions":2014,"fragmentInsertions":2014,"higherEntries":0,"lowerEntries":0,"changedCells":0,"geoNuclei":2876,"geoSha256":"d81b012d640417f27fae7f3fc2f4b5c85491049d5122b387aa21208ef9c460c3","geoMatrixInsertions":2390,"geoFragmentInsertions":2390,"geoHigherEntries":0,"geoLowerEntries":0,"geoChangedCells":0,"allPeakEntries":76330748,"allPeakInsertions":6360492,"fullFragmentSha256":"e8fb31c23a9bf6e53bf385dd89a013022c7c0787db06d11cb6681e6e810350e1"},
        {"matrix":"GSM9338149","fragments":"GSM9338150","label":"SSc4","retained":3720,"nativePeaks":39883,"rnaEligible":1116,"producer":"cellranger-arc-2.0.1","sourceSha256":"3ef6efb4cb5b8608c75fdd567616f8744ea3bc8b0089143b8ef80c61fc97bd9b","fragmentPrefixSha256":"4939a3c4ebaf283f078afd5fe1c0af088f5d5a3dda00cfb20589cf9ecd817d67","peaksChecked":18,"matrixInsertions":2733,"fragmentInsertions":2733,"higherEntries":0,"lowerEntries":0,"changedCells":0,"geoNuclei":5069,"geoSha256":"17bec51a8f54e2e9077f1cec2c1a17e6f9687a43f6ec78767c88236a77c85b09","geoMatrixInsertions":3508,"geoFragmentInsertions":3508,"geoHigherEntries":0,"geoLowerEntries":0,"geoChangedCells":0,"allPeakEntries":null,"allPeakInsertions":null,"fullFragmentSha256":null},
        {"matrix":"GSM9338151","fragments":"GSM9338152","label":"SSc5","retained":5147,"nativePeaks":43196,"rnaEligible":3225,"producer":"cellranger-arc-2.0.2","sourceSha256":"1fb192d086181f6f4f634ec3617e69526501005036b4370ecfc13c989e5421bc","fragmentPrefixSha256":"c3585dfb78a68f0d66c27c64612cf885fb047ec048366cba2082e4dc8b980149","peaksChecked":19,"matrixInsertions":7702,"fragmentInsertions":7702,"higherEntries":0,"lowerEntries":0,"changedCells":0,"geoNuclei":6238,"geoSha256":"a8834c320e1e7e550a074cdc432e7c1aba715baed680f9881cbc1ba5720c2191","geoMatrixInsertions":9346,"geoFragmentInsertions":9346,"geoHigherEntries":0,"geoLowerEntries":0,"geoChangedCells":0,"allPeakEntries":null,"allPeakInsertions":null,"fullFragmentSha256":null},
        {"matrix":"GSM9338153","fragments":"GSM9338154","label":"SSc6","retained":1697,"nativePeaks":87525,"rnaEligible":1319,"producer":"cellranger-arc-2.0.2","sourceSha256":"8014399cb0ef1f292b3ea5991adf6564c9ca34dbdbeb753a1ed03cb7277e99fe","fragmentPrefixSha256":"a1c71e3773f158bf8154da3829d42ce02c44d56b611c1e4df56127b48515f2d8","peaksChecked":27,"matrixInsertions":8406,"fragmentInsertions":8406,"higherEntries":0,"lowerEntries":0,"changedCells":0,"geoNuclei":2077,"geoSha256":"761b9c99e9e52486a5fe6272c41fcaa4b75dbbc00fc09f52acf19ddee7f4b630","geoMatrixInsertions":9600,"geoFragmentInsertions":9600,"geoHigherEntries":0,"geoLowerEntries":0,"geoChangedCells":0,"allPeakEntries":null,"allPeakInsertions":null,"fullFragmentSha256":null},
        {"matrix":"GSM9338155","fragments":"GSM9338156","label":"SSc7","retained":283,"nativePeaks":53915,"rnaEligible":192,"producer":"cellranger-arc-2.0.2","sourceSha256":"ef6cb1103480bbe33cde15fcf82689ef7460bef9b3c5c890339090578d3e10ce","fragmentPrefixSha256":"98a3434b5a7a50b8d4c16edfd811646627f182c3650694ae1e6901752e2b1030","peaksChecked":15,"matrixInsertions":345,"fragmentInsertions":345,"higherEntries":0,"lowerEntries":0,"changedCells":0,"geoNuclei":331,"geoSha256":"acfed00d3ff422ea79a3e2afef8e7c3d7d48bf2a950f74627ded49b439bab253","geoMatrixInsertions":373,"geoFragmentInsertions":373,"geoHigherEntries":0,"geoLowerEntries":0,"geoChangedCells":0,"allPeakEntries":null,"allPeakInsertions":null,"fullFragmentSha256":null},
        {"matrix":"GSM9338157","fragments":"GSM9338158","label":"SSc8","retained":3048,"nativePeaks":57176,"rnaEligible":1880,"producer":"cellranger-arc-2.0.2","sourceSha256":"8e0459cf573dd8d6e71f7c6546e312f8b1ef98701ba65f9f17c96bfe9bf0f4bf","fragmentPrefixSha256":"6ec1447fa2d9cb9d64b44a20dec980a84d19537825a171bec0a15f43f867bd45","peaksChecked":23,"matrixInsertions":9513,"fragmentInsertions":9513,"higherEntries":0,"lowerEntries":0,"changedCells":0,"geoNuclei":3545,"geoSha256":"ac17a026347f7fdeb0062526e30121ec8c7b5e135a666e138ec5ca23d9b2a58d","geoMatrixInsertions":11353,"geoFragmentInsertions":11353,"geoHigherEntries":0,"geoLowerEntries":0,"geoChangedCells":0,"allPeakEntries":174272448,"allPeakInsertions":23711816,"fullFragmentSha256":"fcfb8a07249a5fdd187fcbdce3558b8c3e9213fb27c1604084b70fa46b9a4d64"},
        {"matrix":"GSM9338159","fragments":"GSM9338160","label":"SSc9","retained":5810,"nativePeaks":54796,"rnaEligible":5229,"producer":"cellranger-arc-2.0.2","sourceSha256":"7b88bf5923df1046ab83fb8b2342fb1de0893cbab460f32d26160114b2722a14","fragmentPrefixSha256":"3c91fa8a92130b8ea813f5b532315f38825aeb592c370328cedb561f55fe5e1b","peaksChecked":19,"matrixInsertions":5498,"fragmentInsertions":5498,"higherEntries":0,"lowerEntries":0,"changedCells":0,"geoNuclei":7490,"geoSha256":"1caa42bb6c12f76f566297dc8fecf58df40c69dc54c8db119ce69319185ea883","geoMatrixInsertions":7119,"geoFragmentInsertions":7119,"geoHigherEntries":0,"geoLowerEntries":0,"geoChangedCells":0,"allPeakEntries":null,"allPeakInsertions":null,"fullFragmentSha256":null},
        {"matrix":"GSM9338161","fragments":"GSM9338162","label":"SSc10","retained":5365,"nativePeaks":78210,"rnaEligible":3723,"producer":"cellranger-arc-2.0.2","sourceSha256":"8c0c3d831f9f07b78556339addc99e74a81c666e30e69c0db3bdc29126d5433d","fragmentPrefixSha256":"d713052f616ace5c3951cd69e7459d97b1fd0ec813ab6646bfd9cc17becef923","peaksChecked":31,"matrixInsertions":16601,"fragmentInsertions":16601,"higherEntries":0,"lowerEntries":0,"changedCells":0,"geoNuclei":6344,"geoSha256":"e9d018e580820209094172229ca0ad08a1eae30873481644bfce2dd995369783","geoMatrixInsertions":20981,"geoFragmentInsertions":20981,"geoHigherEntries":0,"geoLowerEntries":0,"geoChangedCells":0,"allPeakEntries":419596650,"allPeakInsertions":49034314,"fullFragmentSha256":"da1e0f1b21cc42219bdec8f594b12af01e6b37e37970e541f96b75336eeaf060"},
        {"matrix":"GSM9338163","fragments":"GSM9338164","label":"HC1","retained":5440,"nativePeaks":64858,"rnaEligible":4523,"producer":"cellranger-arc-2.0.1","sourceSha256":"a18477538baef7ae50905a50c2e836f6e9c55ac31c85d58b92caeb0b881d11fd","fragmentPrefixSha256":"0c49408fa03c67fe2904cab60aa9217ad4dee6e44746788d7fe43d203b973401","peaksChecked":14,"matrixInsertions":4690,"fragmentInsertions":4690,"higherEntries":0,"lowerEntries":0,"changedCells":0,"geoNuclei":6029,"geoSha256":"491f9ce3cf2992a11910a4a19e6c42d92079e124fd5bcfe1649d2387f872ad38","geoMatrixInsertions":5404,"geoFragmentInsertions":5404,"geoHigherEntries":0,"geoLowerEntries":0,"geoChangedCells":0,"allPeakEntries":null,"allPeakInsertions":null,"fullFragmentSha256":null},
        {"matrix":"GSM9338165","fragments":"GSM9338166","label":"HC2","retained":3944,"nativePeaks":92404,"rnaEligible":3331,"producer":"cellranger-arc-2.0.1","sourceSha256":"e20acc872d5c9e5c524573522fe053a0d1b8337f9349a8e081443ce318db6e82","fragmentPrefixSha256":"caffba13a3030db7bd88c2e3ae85ce4c9a2c9dfe9aec9a5b0cfb1db366e1ce8b","peaksChecked":18,"matrixInsertions":3820,"fragmentInsertions":3820,"higherEntries":0,"lowerEntries":0,"changedCells":0,"geoNuclei":4729,"geoSha256":"92d835a666abbd0108e51b316e40085cf30c7b32bb81b4dd467259f954d8e0b5","geoMatrixInsertions":4535,"geoFragmentInsertions":4535,"geoHigherEntries":0,"geoLowerEntries":0,"geoChangedCells":0,"allPeakEntries":null,"allPeakInsertions":null,"fullFragmentSha256":null},
        {"matrix":"GSM9338167","fragments":"GSM9338168","label":"HC3","retained":5397,"nativePeaks":50493,"rnaEligible":3740,"producer":"cellranger-arc-2.0.1","sourceSha256":"b6b9aa8c954815b8ebca8f642079659f180ec4078dbec98c3c7a2ffa81e8fde9","fragmentPrefixSha256":"4f0fa8a9f74a85c73ca210b15ebc745a4a6a88698cba74517bc25c9236920700","peaksChecked":18,"matrixInsertions":3180,"fragmentInsertions":5243,"higherEntries":1034,"lowerEntries":0,"changedCells":881,"geoNuclei":6847,"geoSha256":"7b4ac1be39664b6b27e5e339c027a015dd5a61868b8ffa799a716a0143a4767f","geoMatrixInsertions":4057,"geoFragmentInsertions":6675,"geoHigherEntries":1312,"geoLowerEntries":0,"geoChangedCells":1114,"allPeakEntries":null,"allPeakInsertions":null,"fullFragmentSha256":null},
        {"matrix":"GSM9338169","fragments":"GSM9338170","label":"HC4","retained":6041,"nativePeaks":63890,"rnaEligible":3367,"producer":"cellranger-arc-2.0.1","sourceSha256":"d7cf1a296cda1300b72f5c600079e810d5666e7e37ffacce3c5ef78ea06366dd","fragmentPrefixSha256":"b9cecd09934fd663c5d9f62d278cf899a6a3a2510c53e740c55067de1802670e","peaksChecked":21,"matrixInsertions":6574,"fragmentInsertions":6574,"higherEntries":0,"lowerEntries":0,"changedCells":0,"geoNuclei":7474,"geoSha256":"94747ada55a5923e7c6229ce38b0e2c7447112156e32517281b39659e345c679","geoMatrixInsertions":9348,"geoFragmentInsertions":9348,"geoHigherEntries":0,"geoLowerEntries":0,"geoChangedCells":0,"allPeakEntries":null,"allPeakInsertions":null,"fullFragmentSha256":null}
    ];

    const nativeChecks = {
        "GSM9338143":{"sha256":"02287eaccbf0404b88883f9d700578c7e04f49bd5df92ae9aec687c7e9deb95a","retained":{"entries":333603844,"deposited":20155869,"recount":20155869,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0},"all":{"entries":430367216,"deposited":24363379,"recount":24363379,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0},"excluded":{"entries":96763372,"deposited":4207510,"recount":4207510,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0}},
        "GSM9338145":{"sha256":"af01f64db336484138973ffd31520eb8e1e8e0ba8991510b1d818bd7dd008d11","retained":{"entries":244636832,"deposited":15722683,"recount":15722683,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0},"all":{"entries":314271540,"deposited":18293556,"recount":18293556,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0},"excluded":{"entries":69634708,"deposited":2570873,"recount":2570873,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0}},
        "GSM9338147":{"sha256":"e8fb31c23a9bf6e53bf385dd89a013022c7c0787db06d11cb6681e6e810350e1","retained":{"entries":76330748,"deposited":6360492,"recount":6360492,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0},"all":{"entries":106877912,"deposited":7597954,"recount":7597954,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0},"excluded":{"entries":30547164,"deposited":1237462,"recount":1237462,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0}},
        "GSM9338149":{"sha256":"11df9484db8594b2a145415b36580ce0a9d6270bd239e345d5cfb72ed25ed9c6","retained":{"entries":148364760,"deposited":7643163,"recount":7643163,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0},"all":{"entries":202166927,"deposited":9240830,"recount":9240830,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0},"excluded":{"entries":53802167,"deposited":1597667,"recount":1597667,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0}},
        "GSM9338151":{"sha256":"2694603562c07352332bae3b59ed531077eaeb1b48670b8de9373aaccdc10238","retained":{"entries":222329812,"deposited":19067960,"recount":19067960,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0},"all":{"entries":269456648,"deposited":23090833,"recount":23090833,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0},"excluded":{"entries":47126836,"deposited":4022873,"recount":4022873,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0}},
        "GSM9338153":{"sha256":"448c8f7b414a11beef571f7128c84825a32f5fb057ad3e2700dcb830ec808239","retained":{"entries":148529925,"deposited":16280801,"recount":16280801,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0},"all":{"entries":181789425,"deposited":18355854,"recount":18355854,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0},"excluded":{"entries":33259500,"deposited":2075053,"recount":2075053,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0}},
        "GSM9338155":{"sha256":"bfc1c4de32b667918c11da3ae6024328ed4672e3ea8893a4f3f2947c6fb7bc32","retained":{"entries":15257945,"deposited":1338932,"recount":1338932,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0},"all":{"entries":17845865,"deposited":1420341,"recount":1420341,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0},"excluded":{"entries":2587920,"deposited":81409,"recount":81409,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0}},
        "GSM9338157":{"sha256":"fcfb8a07249a5fdd187fcbdce3558b8c3e9213fb27c1604084b70fa46b9a4d64","retained":{"entries":174272448,"deposited":23711816,"recount":23711816,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0},"all":{"entries":202688920,"deposited":27591064,"recount":27591064,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0},"excluded":{"entries":28416472,"deposited":3879248,"recount":3879248,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0}},
        "GSM9338159":{"sha256":"902bb806e38fa9d682ed00f278f195cbcfcecf18cfe5bf2cb5e62fb425023e22","retained":{"entries":318364760,"deposited":17256942,"recount":17256942,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0},"all":{"entries":410422040,"deposited":21965603,"recount":21965603,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0},"excluded":{"entries":92057280,"deposited":4708661,"recount":4708661,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0}},
        "GSM9338161":{"sha256":"da1e0f1b21cc42219bdec8f594b12af01e6b37e37970e541f96b75336eeaf060","retained":{"entries":419596650,"deposited":49034314,"recount":49034314,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0},"all":{"entries":496164240,"deposited":60953034,"recount":60953034,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0},"excluded":{"entries":76567590,"deposited":11918720,"recount":11918720,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0}},
        "GSM9338163":{"sha256":"351bce1f26fe560c68bfcd3d8cebbfbe74887205a4ce3a29f6b1b73f2072e1ce","retained":{"entries":352827520,"deposited":23595133,"recount":23595133,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0},"all":{"entries":391028882,"deposited":27137639,"recount":27137639,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0},"excluded":{"entries":38201362,"deposited":3542506,"recount":3542506,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0}},
        "GSM9338165":{"sha256":"4675fffe8503aae8a1ce5f33ec395f891ca4d762ff6c81e4a4264514bfe39d50","retained":{"entries":364441376,"deposited":19785473,"recount":19785473,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0},"all":{"entries":436978516,"deposited":22974502,"recount":22974502,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0},"excluded":{"entries":72537140,"deposited":3189029,"recount":3189029,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0}},
        "GSM9338167":{"sha256":"48aa4aacec35f22f5e6ba5d95ffebf5149dfb7c83cd91d93107fb44ae8c92cd9","retained":{"entries":272510721,"deposited":9385672,"recount":14995602,"higher":2912035,"lower":26,"changed_cells":5397,"changed_peaks":50488},"all":{"entries":345725571,"deposited":11984042,"recount":19144453,"higher":3710393,"lower":36,"changed_cells":6846,"changed_peaks":50493},"excluded":{"entries":73214850,"deposited":2598370,"recount":4148851,"higher":798358,"lower":10,"changed_cells":1449,"changed_peaks":49799}},
        "GSM9338169":{"sha256":"904c6efd9949305af2007ca1990c7d439606ab54d09d1d76829d58377a8fdef7","retained":{"entries":385959490,"deposited":19139272,"recount":19139272,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0},"all":{"entries":477513860,"deposited":25409388,"recount":25409388,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0},"excluded":{"entries":91554370,"deposited":6270116,"recount":6270116,"higher":0,"lower":0,"changed_cells":0,"changed_peaks":0}}
    };

    function fragmentCoverage(row) {
        return row.full.changed_cells?'Full check mismatch':'All peaks match';
    }

    function scopedCounts(row,scope) {
        const count=(all,kept)=>scope==='retained'?kept:scope==='excluded'?all-kept:all;
        return {...row,full:nativeChecks[row.matrix][scope],nuclei:count(row.geoNuclei,row.retained),
            matrixInsertions:count(row.geoMatrixInsertions,row.matrixInsertions),
            fragmentInsertions:count(row.geoFragmentInsertions,row.fragmentInsertions),
            changedCells:count(row.geoChangedCells,row.changedCells)};
    }

    function sourceComparison(selected,scope) {
        const box=node('details',null,'atac-source-cohort');
        const filter=node('select'),field=node('label','Fragment check');
        const table=node('table'),viewport=node('div',null,'mi-qc-scroll');
        const fmt=n=>n.toLocaleString('en-US');
        const header=table.createTHead().insertRow(),body=table.createTBody();
        const tally=status('');
        for (const key of ['Library','Fragment check','Nuclei','Native peaks','Full · matrix','Full · fragments',
            'Full · nuclei differing','Region · matrix','Region · fragments','Region · nuclei differing']) {
            const th=node('th',key);th.scope='col';header.append(th);
        }
        for (const name of ['All libraries','All peaks match','Full check mismatch']) filter.add(new Option(name,name));
        field.append(filter);
        const controls=node('div',null,'atac-controls');
        controls.append(field,tally);
        viewport.tabIndex=0;viewport.setAttribute('role','region');
        viewport.setAttribute('aria-label','Source checks across GSE312129 libraries');
        viewport.append(table);
        box.append(node('summary','Compare source checks across '+sourceChecks.length+' libraries'),controls,
            node('p','Full counts cover all native peaks. Regional counts cover the first million bases of chromosome 1. Both use the selected nuclei.'),
            viewport);
        function render() {
            const rows=sourceChecks.map(r=>scopedCounts(r,scope.value));
            const visible=rows.filter(r=>filter.value==='All libraries'||fragmentCoverage(r)===filter.value);
            body.replaceChildren();
            for (const r of visible) {
                const tr=body.insertRow(),name=node('th');
                name.scope='row';
                const dest=new URL(backUrl(),url);
                dest.searchParams.set('dataset','human:GSE312129:'+r.matrix);
                if (scope.value!=='retained') dest.searchParams.set('sourceNuclei',scope.value);
                const a=link(r.label,dest.pathname+dest.search+'#atac-input-checks');
                if (r.matrix===selected.matrix) a.setAttribute('aria-current','page');
                name.append(a);tr.append(name);
                const badge=tr.insertCell();badge.textContent=fragmentCoverage(r);
                if (r.changedCells||r.full.changed_cells) badge.className='atac-source-caution';
                for (const v of [r.nuclei,r.nativePeaks,r.full.deposited,r.full.recount,r.full.changed_cells,
                    r.matrixInsertions,r.fragmentInsertions,r.changedCells])
                    tr.insertCell().textContent=fmt(v);
            }
            tally.textContent=visible.length+' of '+sourceChecks.length+' libraries';
            viewport.scrollTop=viewport.scrollLeft=0;
        }
        scope.addEventListener('change',render);
        filter.onchange=render;render();
        return box;
    }

    function sourceReport(record,source) {
        const m=record.metrics;
        const row=sourceChecks.find(r=>r.matrix===source.matrix);
        if (!row || record.id!=='human:GSE312129:'+row.matrix || record.sample!==row.matrix ||
            record.reference!=='GRCh38' || source.atac!==row.fragments || source.name!==row.label ||
            m['Frozen release']!=='ATAC v8' || m['Source SHA-256']!==row.sourceSha256 ||
            m['Retained nuclei']!==row.retained || m['Native peaks']!==row.nativePeaks) return null;

        const report=node('details',null,'atac-source-report');
        report.id='atac-input-checks';
        const mismatch=Boolean(row.geoChangedCells||nativeChecks[row.matrix].all.changed_cells);
        report.open=mismatch || location.hash==='#'+report.id;
        const fmt=value=>value.toLocaleString('en-US');
        const summary=node('summary');
        report.append(summary);
        if (mismatch) {
            report.append(node('p','The fragment recount differs from the deposited matrix. The cause is unresolved. Do not substitute fragment counts for matrix counts in this sample.','atac-source-caution'));
        }
        report.append(node('p','MultiSAID matches the filtered GEO matrix ('+row.matrix+') at all '+fmt(row.nativePeaks)+
            ' peaks across '+fmt(row.retained)+' retained nuclei. Of those nuclei, '+fmt(row.rnaEligible)+
            ' also passed RNA quality checks. The separate check below compares GEO with fragment archive '+row.fragments+'.'));
        const controls=node('div',null,'atac-controls');
        const scope=node('select'),label=node('label','Nuclei to compare');
        for (const [key,text] of [['retained','Retained by MultiSAID'],['all','All in filtered GEO matrix'],['excluded','Excluded from MultiSAID']])
            scope.add(new Option(text,key));
        const initial=url.searchParams.get('sourceNuclei');
        if (initial==='all'||initial==='excluded') scope.value=initial;
        scope.addEventListener('change',()=>{
            const dest=new URL(location.href);
            if (scope.value==='retained') dest.searchParams.delete('sourceNuclei');
            else dest.searchParams.set('sourceNuclei',scope.value);
            dest.hash=report.id;
            history.replaceState(history.state,'',dest);
        });
        label.append(scope);
        controls.append(label);
        const facts=node('div');
        facts.setAttribute('aria-live','polite');
        facts.setAttribute('aria-atomic','true');
        function updateScope() {
            const r=scopedCounts(row,scope.value),f=r.full;
            summary.textContent=row.label+' · '+fragmentCoverage(r)+' · '+scope.selectedOptions[0].text;
            facts.replaceChildren(node('h3','All native peaks · '+fmt(r.nuclei)+' of '+fmt(row.geoNuclei)+' nuclei'));
            facts.append(factList([['Matrix insertions',fmt(f.deposited)],['Fragment insertions',fmt(f.recount)],
                ['Nuclei with differences',fmt(f.changed_cells)],['Peaks with differences',fmt(f.changed_peaks)],
                ['Nucleus–peak entries',fmt(f.entries)],['Differing entries',fmt(f.higher+f.lower)]],'mi-facts'));
            if (f.changed_cells) facts.append(node('p','The recount was higher in '+fmt(f.higher)+
                ' entries and lower in '+fmt(f.lower)+'. An independent check reproduced the discrepancy. Scientific review is pending.'));
            facts.append(node('h3','Chromosome 1 · first 1,000,000 bases · '+(r.changedCells?'Regional mismatch':'Regional match')),
                factList([['Matrix insertions',fmt(r.matrixInsertions)],['Fragment insertions',fmt(r.fragmentInsertions)],
                    ['Nuclei with differences',fmt(r.changedCells)]],'mi-facts'));
        }
        scope.addEventListener('change',updateScope);
        updateScope();
        report.append(controls,facts,node('p','Each reported fragment end inside a peak counts once. The regional check uses '+
            row.peaksChecked+' fully contained peaks. These checks apply to the original peaks for this library.'),
            sourceComparison(row,scope),
            node('p','The download includes all libraries and all three groups of nuclei. Use the native columns for the full recount. Earlier regional and retained-only checks are included for comparison.'));
        const download=node('button','Download all 14 source checks (TSV)');
        download.type='button';
        download.addEventListener('click',async()=>{
            const finish=window.MultiSAIDLoading?.start('Preparing source checks…',{signal});
            try {
                await new Promise(resolve=>setTimeout(resolve,0));
                if (signal.aborted) return;
                const fields=Object.keys(sourceChecks[0]);
                const header=['release','assembly','chrom','start0','endExclusive','fullPeakMatrixMatchesGEO','fragmentPrefixBytes',...fields,'fragmentCheck'];
                const scopes=['retained','all','excluded'];
                const columns=['entries','deposited','recount','higher','lower','changed_cells','changed_peaks'];
                header.push('nativeFragmentSha256',...scopes.flatMap(s=>columns.map(k=>'native_'+s+'_'+k)),'nativeStatus');
                const lines=sourceChecks.map(r=>['ATAC v8','GRCh38','chr1',0,1000000,true,1048576,...fields.map(k=>r[k]??'NA'),
                    r.changedCells?'Regional mismatch':r.allPeakEntries?'All peaks match':'Regional match',
                    nativeChecks[r.matrix].sha256,
                    ...scopes.flatMap(s=>columns.map(k=>nativeChecks[r.matrix][s][k])),fragmentCoverage(scopedCounts(r,'retained'))]);
                const tsv=[header,...lines].map(values=>values.join('\t')).join('\n')+'\n';
                const href=URL.createObjectURL(new Blob([tsv],{type:'text/tab-separated-values;charset=utf-8'}));
                const a=link('',href);
                a.download='GSE312129-ATAC-v8-source-checks.tsv';
                a.click();
                setTimeout(()=>URL.revokeObjectURL(href),30000);
            } finally {finish?.();}
        });
        report.append(download);
        return report;
    }
    function summary(record, specimen, study, index) {
        const nav=sectionNav();
        const m=record.metrics;
        const content=node('div',null,'mi-content');
        const source=sources.info(record);
        const accession=source.atac;
        const curated=curatedSample(index, record, source);
        const condition=curated ? curated.condition : source.condition || specimen?.condition;
        const tissue=curated ? curated.tissue : specimen?.tissue;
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
            supplement.append(node('p',curated?.composition ||
                'This series-level multiome archive combines samples. Individual nuclei cannot be assigned to irradiation groups from the available mapping.'));
            meta.push(['Series archive',source.title],['Source',geo(record.study)],['Scope','Pooled multiome object']);
            if (curated?.members.length) {
                const members=node('span');
                curated.members.forEach((gsm,i) => { if (i) members.append(', '); members.append(geo(gsm)); });
                meta.push(['Series samples',members]);
            }
        } else {
            meta.push(['ATAC accession',accession ? geo(accession) : null],['Submitted title',specimen?.title]);
        }
        meta.push(['Matrix key',record.sample],['Source material',specimen?.source],['Condition',condition],['Tissue',tissue]);
        if (curated) {
            meta.push(['Disease status',curated.disease],['Treatment',curated.treatment],['Genotype',curated.genotype],
                ['Developmental stage',curated.stage],['Anatomical site',curated.site]);
            if (curated.composition && !source.pooled) meta.push(['Sample composition',curated.composition]);
            supplement.append(metadataDownload());
        } else supplement.append(status('Curated metadata is unavailable. Showing submitted values where available.'));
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
            condition, tissue, technology:curated?.assay || record.platform,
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
    // One half-overlapping Cicero window. Estimate the penalized covariance,
    // then standardize it, as in assemble_connections. Peak order matters.
    async function fitCiceroWindow(peaks, count, penalty, pause) {
        const n=peaks.length;
        const matrix=size=>Array.from({length:size},()=>new Float64Array(size));
        const s=matrix(n),rho=matrix(n),w=matrix(n);
        const centered=peaks.map(p=>{
            const row=new Float64Array(count);
            let sum=0;
            for (let j=0;j<p.data.length;j+=2) {
                row[p.data[j]]=p.data[j+1];
                sum+=p.data[j+1];
            }
            const mean=sum/count;
            for (let k=0;k<count;k++) row[k]-=mean;
            return row;
        });
        for (let i=0;i<n;i++) {
            if (pause && i%8===0) await pause();
            for (let j=0;j<=i;j++) {
                let v=0;
                for (let k=0;k<count;k++) v+=centered[i][k]*centered[j][k];
                s[i][j]=s[j][i]=v/(count-1)+(i===j?0.0001:0);
                const dist=Math.abs(peaks[i].mid-peaks[j].mid);
                rho[i][j]=rho[j][i]=dist<=1000?0:penalty*(1-Math.pow(1000/dist,0.75));
            }
            w[i][i]=s[i][i];
        }
        // Disconnected covariance blocks have exact zero cross-block scores.
        const unseen=new Set(peaks.keys());
        while (unseen.size) {
            const ids=[unseen.values().next().value];
            unseen.delete(ids[0]);
            for (const i of ids) for (const j of unseen) {
                if (Math.abs(s[i][j])>rho[i][j]) {ids.push(j);unseen.delete(j);}
            }
            const size=ids.length;
            if (size<2) continue;
            let scale=0;
            for (const i of ids) for (const j of ids) {
                w[i][j]=s[i][j];
                if (i!==j) scale+=Math.abs(s[i][j]);
            }
            const tol=scale*1e-4/(size-1),beta=matrix(n);
            let converged=false;
            for (let pass=0;pass<10000;pass++) {
                let maxChange=0;
                for (const col of ids) {
                    const rest=ids.filter(j=>j!==col),b=beta[col],residual=s[col].slice();
                    let norm=0;
                    for (const i of rest) for (const j of rest) {
                        residual[i]-=w[i][j]*b[j];
                        norm+=Math.abs(w[i][j]);
                    }
                    // Solve a weighted lasso for this column by coordinate descent.
                    let step=0;
                    do {
                        if (pause && step%32===0) await pause();
                        let largest=0;
                        for (const i of rest) {
                            const z=residual[i]+w[i][i]*b[i];
                            const next=Math.sign(z)*Math.max(0,Math.abs(z)-rho[col][i])/w[i][i];
                            const delta=next-b[i];
                            if (delta===0) continue;
                            b[i]=next;
                            largest=Math.max(largest,Math.abs(delta));
                            for (const j of rest) residual[j]-=w[j][i]*delta;
                        }
                        if (largest<tol/norm) break;
                        if (++step>=100000) throw Error('A window failed to converge. Check aggregate scaling and penalty.');
                    } while (true);
                    let change=0;
                    for (const j of rest) {
                        const v=s[col][j]-residual[j];
                        change+=Math.abs(w[col][j]-v);
                        w[col][j]=w[j][col]=v;
                    }
                    maxChange=Math.max(maxChange,change);
                }
                if (maxChange<tol) {converged=true;break;}
            }
            if (!converged) throw Error('A covariance model failed to converge.');
        }
        for (let i=0;i<n;i++) for (let j=i+1;j<n;j++) {
            const r=w[i][j]/Math.sqrt(w[i][i]*w[j][j]);
            if (!Number.isFinite(r)||Math.abs(r)>1+1e-10) throw Error('Unstable covariance. Check aggregate values.');
            w[i][j]=Math.max(-1,Math.min(1,r));
        }
        return w;
    }

    async function fitCiceroFile(file, progress, active) {
        let last=performance.now();
        async function pause() {
            if (performance.now()-last>20) {
                await new Promise(resolve=>setTimeout(resolve,0));
                last=performance.now();
            }
            active?.throwIfAborted();
        }
        if (file.size>160*1024*1024) throw Error('Use a TSV up to 160 MiB.');
        const peaks=[],seen=new Set(),groups=new Map();
        const decimal=/^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
        let count,width,cap,assembly,penalty,nonzero=0,depth,line=0;
        function parse(row) {
            line++;
            const f=row.split('\t');
            if (line===1) {
                if (f.length!==6 || f[0]!=='cicero-v1' || !['GRCh38','GRCh37','GRCm38','GRCm39'].includes(f[1]) ||
                    !f.slice(2,5).every(v=>/^[1-9]\d*$/.test(v)) || !decimal.test(f[5]))
                    throw Error('Check the cicero-v1 header, assembly and model parameters.');
                assembly=f[1];
                [count,width,cap,penalty]=f.slice(2).map(Number);
                if (count<2||count>20000||width<2000||width>5000000||width%2||cap<2||cap>200||penalty>1e12)
                    throw Error('Check the aggregate count, even window size, peak limit and penalty.');
                depth=new Uint8Array(count);
                return;
            }
            if (line===2) {
                if (row!=='peak\taggregates') throw Error('Expected peak and aggregates columns.');
                return;
            }
            const id=f[0],m=/^(chr(?:[1-9]\d?|X|Y|M))_([1-9]\d{0,9})_([1-9]\d{0,9})$/.exec(id);
            if (f.length!==2||!m||+m[1].slice(3)>(assembly.startsWith('GRCh')?22:19)||
                +m[2]>+m[3]||+m[3]>2147483647||seen.has(id)||seen.size>=100000)
                throw Error('Check peak coordinates, uniqueness and columns on line '+line+'.');
            seen.add(id);
            if (f[1].length>2000000) throw Error('Peak row too long.');
            const entries=f[1].split(',');
            nonzero+=entries.length;
            if (nonzero>10000000||entries.length>count) throw Error('Too many entries. Use at most 10 million nonzero values.');
            const data=new Float64Array(2*entries.length);
            let last=0;
            for (let j=0;j<entries.length;j++) {
                const pair=entries[j].split(':'),pos=Number(pair[0]),v=Number(pair[1]);
                if (pair.length!==2||!/^[1-9]\d*$/.test(pair[0])||pos<=last||pos>count||
                    !decimal.test(pair[1])||!(v>0&&v<=1e12))
                    throw Error('Use increasing aggregate indices and positive values on line '+line+'.');
                data[2*j]=pos-1;data[2*j+1]=v;last=pos;depth[pos-1]=1;
            }
            const start=+m[2],end=+m[3],index=peaks.length;
            peaks.push({id,data,mid:(start+end)/2});
            // Each 1-based endpoint can fall strictly inside two half-stepped windows.
            const membership=new Set();
            for (const bp of [start,end]) {
                const left=1+Math.floor((bp-1)/(width/2))*(width/2);
                for (const at of [left-width/2,left])
                    if (at>=1&&at<bp&&bp<at+width-1) membership.add(m[1]+'_'+at);
            }
            for (const key of membership) {
                if (!groups.has(key)) groups.set(key,[]);
                groups.get(key).push(index);
            }
        }
        let remainder='';
        const decoder=new TextDecoder('utf-8',{fatal:true}),step=524288;
        for (let pos=0;pos<file.size;pos+=step) {
            await pause();
            const chunk=await file.slice(pos,pos+step).arrayBuffer();
            const rows=(remainder+decoder.decode(chunk,{stream:true})).split(/\r?\n/);
            remainder=rows.pop();
            if (remainder.length>2000000) throw Error('Peak row too long.');
            for (let i=0;i<rows.length;i++) {
                if (i%32===0) await pause();
                parse(rows[i]);
            }
            progress(.45*Math.min(file.size,pos+step)/file.size);
        }
        remainder+=decoder.decode();
        if (remainder) parse(remainder);
        if (peaks.length<2||depth.includes(0)) throw Error('Supply at least two peaks and remove empty aggregates.');
        const pairs=new Map();
        let windows=0,skipped=0,done=0,excluded=0,work=0;
        for (const ids of groups.values()) {
            if (++done%50===0) progress(.45+.55*done/groups.size);
            if (ids.length<2) continue;
            if (ids.length>cap) {skipped++;continue;}
            work+=ids.length*ids.length*count;
            if (work>3000000000) throw Error('Library exceeds the browser compute limit. Fit smaller chromosome sets separately.');
            const model=await fitCiceroWindow(ids.map(i=>peaks[i]),count,penalty,pause);
            windows++;
            for (let a=0;a<ids.length;a++) for (let b=a+1;b<ids.length;b++) {
                const i=ids[a],j=ids[b],key=i*100000+j,r=model[a][b];
                if (!pairs.has(key)) {
                    if (pairs.size>=100000) throw Error('Use a smaller library with at most 100,000 modeled pairs.');
                    pairs.set(key,{i,j,sum:0,n:0,min:r,max:r});
                }
                const p=pairs.get(key);
                p.sum+=r;p.n++;p.min=Math.min(p.min,r);p.max=Math.max(p.max,r);
            }
        }
        const rows=[];
        for (const p of pairs.values()) {
            if (rows.length%1000===0) await pause();
            const a=peaks[p.i],b=peaks[p.j],distance=Math.abs(a.mid-b.mid);
            if (distance>width) {excluded++;continue;}
            const score=p.min<0&&p.max>0?null:p.sum/p.n;
            rows.push({a:a.id,b:b.id,distance,score,windows:p.n});
        }
        if (!rows.length) throw Error('No eligible pairs. Check peak spacing and the peak limit per window.');
        rows.sort((a,b)=>(b.score===null?-1:Math.abs(b.score))-(a.score===null?-1:Math.abs(a.score)));
        return {assembly,count,width,cap,penalty,windows,skipped,excluded,peaks:peaks.length,rows};
    }

    function ciceroExample(seed=1567) {
        const rows=['cicero-v1\tGRCh38\t32\t500000\t200\t0.42','peak\taggregates'];
        const draw=n=>{
            seed=(Math.imul(1664525,seed)+1013904223)>>>0;
            return Math.floor(seed*n/4294967296);
        };
        for (let i=0;i<22;i++) {
            const start=90001+i*58000;
            const entries=[];
            for (let j=1;j<=32;j++) {
                const value=draw(5)+(i%4===0?0:((i%4===1)===(j<16)?4:0));
                if (value>0) entries.push(j+':'+value);
            }
            rows.push('chr1_'+start+'_'+(start+299)+'\t'+entries.join(','));
        }
        return rows.join('\n')+'\n';
    }

    function ciceroWriter() {
        return String.raw`# Use one size-factor-normalized make_cicero_cds result per file.
# The penalty is the mean of estimate_distance_parameter on that same object.
write_cicero_aggregates <- function(cds, penalty, assembly, path, window=500000L, max_elements=200L) {
  stopifnot(!file.exists(path),length(penalty)==1L,is.finite(penalty),penalty>=0,
            length(assembly)==1L,assembly %in% c("GRCh38","GRCh37","GRCm38","GRCm39"),
            window>=2000,window<=5000000,window%%2==0,max_elements>=2,max_elements<=200,
            max_elements==floor(max_elements))
  x <- SummarizedExperiment::assay(cds,"counts")
  info <- as.data.frame(SummarizedExperiment::rowData(cds))
  stopifnot(all(c("chr","bp1","bp2") %in% names(info)))
  ids <- paste0("chr",sub("^chr","",info$chr),"_",info$bp1,"_",info$bp2)
  stopifnot(!anyDuplicated(ids),identical(ids,rownames(x)),ncol(x)>=2,ncol(x)<=20000)
  a <- methods::as(Matrix::drop0(Matrix::t(x)*1.0),"dgCMatrix")
  keep <- which(diff(a@p)>0L)
  stopifnot(length(keep)>=2,length(keep)<=100000,all(is.finite(a@x)),all(a@x>0),
            all(Matrix::rowSums(a)>0))
  f <- file(path,"wt")
  on.exit(close(f))
  emit <- function(...) writeLines(paste(...,sep="\t"),f)
  emit("cicero-v1",assembly,ncol(x),as.integer(window),as.integer(max_elements),sprintf("%.17g",penalty))
  emit("peak","aggregates")
  for(i in keep){
    ix <- (a@p[i]+1L):a@p[i+1L]
    emit(ids[i],paste(a@i[ix]+1L,sprintf("%.17g",a@x[ix]),sep=":",collapse=","))
  }
  invisible(path)
}
`;
    }

    function ciceroFitting(host, assignRun) {
        const card=node('article',null,'atac-card atac-cicero atac-motif-local');
        const note=s=>node('p',s,'atac-note'),controls=()=>node('div',null,'atac-controls');
        const field=(title,input)=>{const l=node('label',title);l.append(input);return l;};
        const button=t=>{const b=node('button',t);b.type='button';return b;};
        function save(name,text) {
            const url=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));
            const a=link('Save',url);a.download=name;a.click();
            setTimeout(()=>URL.revokeObjectURL(url),30000);
        }
        const file=node('input');file.type='file';file.accept='.tsv,.txt';
        const run=button('Fit library'),demo=button('Try synthetic example'),clear=button('Clear');
        const actions=controls(),tools=controls(),help=node('details');
        const secondExample=button('Try second example');
        secondExample.hidden=true;
        actions.append(field('Cicero aggregates',file),run,demo,secondExample,clear);
        const sample=button('Download example TSV'),helper=button('Download R helper');
        tools.append(sample,helper);
        sample.onclick=()=>save('cicero-aggregates-example.tsv',ciceroExample());
        helper.onclick=()=>save('write_cicero_aggregates.R',ciceroWriter());
        help.append(node('summary','Prepare aggregates in R'),
            note('Use one normalized make_cicero_cds object and the mean distance penalty calibrated on that same library with estimate_distance_parameter. Use exponent 0.75. The browser fits overlapping windows and reconciles scores. It does not group cells or estimate the penalty.'),
            note('Source the helper, then run write_cicero_aggregates(cds, mean(penalties), "GRCh38", "library.tsv"). Defaults are 500,000 bp windows and 200 peaks per window. Use the same window and peak limit as in calibration.'),
            note('Use 1-based inclusive peak IDs. Limits are 160 MiB, 100,000 peaks, 20,000 aggregates, 10 million nonzero values and 100,000 pairs. Large libraries can be split by chromosome. Keep all peaks on each chromosome.'),
            tools);
        const progress=node('progress'),message=status(''),output=node('div'),counts=node('div',null,'cicero-counts');
        progress.max=1;progress.hidden=output.hidden=true;
        progress.setAttribute('aria-label','Reading and fitting library');
        const query=node('input');query.type='search';query.placeholder='chr1 or peak ID';query.maxLength=60;
        const sign=node('select');
        for (const [key,title] of [['all','All scores'],['positive','Positive'],['negative','Negative'],['zero','Measured zero'],['na','Unscored']])
            sign.add(new Option(title,key));
        const cutoff=node('input');cutoff.type='number';cutoff.min='0';cutoff.max='1';cutoff.value='0';cutoff.step='any';
        const filters=controls(),download=button('Export filtered TSV'),pager=controls(),prev=button('Previous'),next=button('Next'),tally=status('');
        filters.append(field('Find peak',query),field('Scores',sign),field('Minimum |score|',cutoff),download);
        pager.append(prev,next,tally);
        const grid=node('div',null,'atac-grid');
        grid.tabIndex=0;grid.setAttribute('role','region');grid.setAttribute('aria-label','Fitted co-accessibility scores');
        const handoff=controls(), feedback=status('');
        for (const [i,name] of ['first','second'].entries()) {
            const use=button('Use as '+name+' run');
            use.onclick=()=>{feedback.textContent=assignRun(i,result);};
            handoff.append(use);
        }
        const appendFit=button('Add as next run');
        appendFit.onclick=()=>{feedback.textContent=assignRun(null,result);};
        handoff.append(appendFit,link('Open Cicero Comparison','#coaccessibility'));
        output.append(counts,
            note('Send all peak pairs to Cicero Comparison, including filtered rows. Use the first two buttons to replace a run or add the next available run. Saved runs stay in this tab.'),
            handoff,feedback,
            note('Pairs are ordered by absolute score. Opposite signs across windows leave the pair unscored. A zero is a measured value. Positive and negative scores describe co-accessibility within this library.'),
            filters,grid,pager);
        card.append(node('h3','Fit peak co-accessibility'),
            note('Estimate how accessibility at pairs of nearby peaks varies across groups of cells. The model uses a distance penalty. A score alone cannot establish physical contact or gene regulation.'),
            note('Your file stays on this device.'+(standalone?'':' The displayed sample supplies no data to this analysis.')),
            actions,help,progress,message,output);
        host.append(card);
        let task,result,visible=[],offset=0,source='';
        function reset() {
            task?.abort();task=null;result=null;visible=[];offset=0;
            output.hidden=progress.hidden=true;
            grid.replaceChildren();counts.replaceChildren();
            message.textContent=feedback.textContent=query.value=tally.textContent='';
            cutoff.value='0';sign.value='all';run.textContent='Fit library';
        }
        function render() {
            const table=node('table'),head=table.createTHead().insertRow(),body=table.createTBody();
            for (const label of ['Co-accessibility','Peak 1','Peak 2','Distance (bp)','Windows']) {
                const th=node('th',label);th.scope='col';head.append(th);
            }
            for (const row of visible.slice(offset,offset+20)) {
                const tr=body.insertRow(),cell=tr.insertCell();
                cell.textContent=row.score===null?'NA':number.format(row.score);
                if (row.score!==null) {
                    const track=node('span',null,'cicero-score'),bar=node('span');
                    bar.style.width=50*Math.abs(row.score)+'%';
                    bar.style.left=50+50*Math.min(0,row.score)+'%';
                    if (row.score<0) bar.className='negative';
                    track.append(bar);cell.append(track);
                }
                for (const value of [row.a,row.b,row.distance,row.windows]) tr.insertCell().textContent=String(value);
            }
            grid.replaceChildren(table);grid.scrollTop=0;
            prev.disabled=!offset;next.disabled=offset+20>=visible.length;download.disabled=!visible.length;
            tally.textContent=visible.length?(offset+1)+'–'+Math.min(visible.length,offset+20)+' of '+visible.length.toLocaleString('en-US')+' pairs':'No matching pairs.';
        }
        function filter() {
            if (!result) return;
            const q=query.value.trim().toLowerCase(),min=cutoff.valueAsNumber;
            offset=0;
            const valid=Number.isFinite(min)&&min>=0&&min<=1;
            visible=valid?result.rows.filter(({a,b,score})=>{
                const kind=score===null?'na':score===0?'zero':score>0?'positive':'negative';
                return (!q||a.toLowerCase().includes(q)||b.toLowerCase().includes(q)) &&
                    (sign.value==='all'||sign.value===kind) && (!min||(score!==null&&Math.abs(score)>=min));
            }):[];
            render();
            if (!valid) tally.textContent='Use a cutoff between 0 and 1.';
        }
        for (const el of [query,sign,cutoff]) el.oninput=filter;
        prev.onclick=()=>{offset-=20;render();};next.onclick=()=>{offset+=20;render();};
        download.onclick=async()=>{
            if (!visible.length) return;
            const active=task.signal,selected=visible;
            const finish=window.MultiSAIDLoading?.start('Preparing co-accessibility results…',{signal:active});
            try {
                const lines=['Peak1\tPeak2\tcoaccess\twindows\tassembly\twindow_bp\tpeak_limit\tdistance_parameter\tsource'];
                for (let i=0;i<selected.length;i++) {
                    if (i%4000===0) {
                        await new Promise(resolve=>setTimeout(resolve,0));
                        if (active.aborted) return;
                    }
                    const r=selected[i];
                    lines.push([r.a,r.b,r.score??'NA',r.windows,result.assembly,result.width,result.cap,result.penalty,source].join('\t'));
                }
                save('cicero-'+result.assembly+'-'+source+'.tsv',lines.join('\n')+'\n');
            } finally {finish?.();}
        };
        async function calculate(input,example) {
            reset();
            if (!input) {message.textContent='Choose an aggregate TSV first.';return;}
            task=new AbortController();
            const active=task.signal;
            const finish=window.MultiSAIDLoading?.start('Fitting peak co-accessibility…',{signal:active});
            message.textContent='Reading aggregates and fitting windows…';run.textContent='Cancel fit';
            progress.value=0;progress.hidden=false;
            try {
                await new Promise(resolve=>setTimeout(resolve,0));
                active.throwIfAborted();
                const fit=await fitCiceroFile(input,f=>{if (!active.aborted) progress.value=f;},active);
                active.throwIfAborted();
                source=example?'synthetic':'local';
                const label=example?'Synthetic example '+example:input.name;
                result={...fit,source,label};
                secondExample.hidden=!example;
                message.textContent=(example?label:'Local library')+' · '+fit.assembly+' · '+fit.peaks.toLocaleString('en-US')+
                    ' peaks · '+fit.count.toLocaleString('en-US')+' aggregates · '+fit.width.toLocaleString('en-US')+' bp windows · penalty '+number.format(fit.penalty)+
                    ' · '+fit.skipped+' windows above the peak limit · '+fit.excluded+' pairs beyond the distance limit';
                for (const [n,t] of [[fit.windows,'Fitted windows'],[fit.rows.length,'Peak pairs'],
                    [fit.rows.filter(r=>r.score===0).length,'Measured zeros'],[fit.rows.filter(r=>r.score===null).length,'Unscored']]) {
                    const box=node('div');box.append(node('span',n.toLocaleString('en-US')),t);counts.append(box);
                }
                filter();output.hidden=false;
            } catch (e) {
                if (!active.aborted) message.textContent='Fit failed. '+e.message;
            } finally {
                if (!active.aborted) {progress.hidden=true;run.textContent='Fit library';}
                finish?.();
            }
        }
        run.onclick=()=>{
            if (!progress.hidden) {reset();message.textContent='Fit cancelled.';return;}
            calculate(file.files[0],false);
        };
        demo.onclick=()=>calculate(new Blob([ciceroExample()]),'A');
        secondExample.onclick=()=>calculate(new Blob([ciceroExample(2473)]),'B');
        file.onchange=()=>{reset();secondExample.hidden=true;};
        clear.onclick=()=>{
            reset();file.value='';secondExample.hidden=true;
            message.textContent='Fit cleared. Clear saved runs in Cicero Comparison.';
        };
        signal.addEventListener('abort',reset,{once:true});
    }

    // Compare user-provided scores in memory. No sample data or requests are involved.
    async function ciceroTable(file, mode, build, task, large=false, remaining=1000000) {
        const max=large?1000000:400000,mb=large?96:32;
        if (file.size>mb*1024**2) throw Error('Use a TSV up to '+mb+' MiB.');
        const fields=line=>line.split('\t').map(s=>s.trim().replace(/^"([^"]*)"$/, '$1'));
        const result=new Map();
        let line=0,header,columns,buildIndex,sourceIndex,synthetic;
        function consume(row) {
            line++;
            if (!header) {
                header=fields(row).map(v=>v.toLowerCase());
                columns=['peak1','peak2','coaccess'].map(k=>header.indexOf(k));
                if (columns.some(i=>i<0)||new Set(header).size!==header.length)
                    throw Error('Use a tab-separated header with Peak1, Peak2 and coaccess.');
                buildIndex=header.indexOf('assembly');sourceIndex=header.indexOf('source');
                return;
            }
            if (line>max+1) throw Error('Use up to '+max.toLocaleString('en-US')+' rows per file.');
            if (!row.trim()) return;
            const values=fields(row);
            if (values.length!==header.length) throw Error('Check the number of columns on line '+line+'.');
            if (buildIndex>=0 && values[buildIndex]!==build)
                throw Error('The assembly on line '+line+' does not match '+build+'.');
            const isDemo=values[sourceIndex]?.toLowerCase()==='synthetic';
            if (synthetic!==undefined && synthetic!==isDemo) throw Error('Mixed synthetic and local rows on line '+line+'.');
            synthetic=isDemo;
            const [first,second,text]=columns.map(j=>values[j]);
            const key=ciceroPairKey(first,second,mode,build,line);
            let value=null;
            if (text!=='' && text!=='NA') {
                value=Number(text);
                if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text) || !Number.isFinite(value) || Math.abs(value)>1)
                    throw Error('Use a score from −1 to 1 or NA on line '+line+'.');
            }
            if (result.has(key) && result.get(key)!==value)
                throw Error('Conflicting scores for the same pair on line '+line+'.');
            result.set(key,value);
            if (!large && result.size>remaining) throw Error('Compare up to 1,000,000 pair entries across all runs.');
        }
        // Decode bounded chunks. Keep the last partial record for the next chunk.
        const decoder=new TextDecoder('utf-8',{fatal:true}),chunk=512*1024;
        let tail='';
        for (let i=0;i<file.size;i+=chunk) {
            task.throwIfAborted();
            const bytes=await file.slice(i,i+chunk).arrayBuffer();
            task.throwIfAborted();
            const rows=(tail+decoder.decode(bytes,{stream:i+chunk<file.size})).split('\n');
            tail=rows.pop();
            if (tail.length>2**20) throw Error('A row exceeds 1 MiB.');
            for (const row of rows) {
                if (line%4000===0) {
                    await new Promise(resolve=>setTimeout(resolve,0));
                    task.throwIfAborted();
                }
                consume(row);
            }
        }
        if (tail) consume(tail);
        if (!result.size) throw Error('The file contains no peak pairs.');
        return {scores:result,synthetic};
    }

    function ciceroPairKey(first,second,mode,build,line) {
        function peak(text, line) {
            const match = mode==='closed' ? /^(chr(?:[1-9]\d?|X|Y|M))_(\d{1,10})_(\d{1,10})$/.exec(text)
                : /^(chr(?:[1-9]\d?|X|Y|M)):(\d{1,10})-(\d{1,10})$/.exec(text);
            const start = match && Number(match[2]) - (mode==='closed' ? 1 : 0);
            if (!match || Number(match[1].slice(3))>(build.startsWith('GRCh')?22:19) ||
                    start<0 || start>=Number(match[3]) || Number(match[3])>2147483647)
                throw Error('Check peak coordinates and format on line '+line+'.');
            return {chrom:match[1], start, end:Number(match[3])};
        }
        let a=peak(first,line), b=peak(second,line);
        if (a.chrom!==b.chrom || (a.start===b.start && a.end===b.end))
            throw Error('Use two distinct peaks on one chromosome on line '+line+'.');
        if (a.start>b.start || (a.start===b.start && a.end>b.end)) [a,b]=[b,a];
        return a.chrom+':'+a.start+'-'+a.end+'\t'+b.chrom+':'+b.start+'-'+b.end;
    }

    async function readCiceroRun(input,mode,build,task,large=false,remaining=1000000) {
        if (!input.rows) return ciceroTable(input,mode,build,task,large,remaining);
        if (input.assembly!==build || mode!=='closed') throw Error('Check the assembly and 1-based coordinates.');
        const scores=new Map();
        for (const [i,{a,b,score}] of input.rows.entries()) {
            if (i%4000===0) {
                await new Promise(resolve=>setTimeout(resolve,0));
                task.throwIfAborted();
            }
            scores.set(ciceroPairKey(a,b,mode,build,i+2),score);
        }
        return {scores,synthetic:input.source==='synthetic'};
    }

    // Match only the peak axes actually present in the supplied score tables.
    // Count candidates on both sides before accepting any match, even an exact one.
    async function ciceroOverlap(rows,percent,task) {
        if (![80,90].includes(percent)) throw Error('Choose 80% or 90% reciprocal overlap.');
        const axes=[new Map(),new Map()],chromosomes=new Map(),other=new Map();
        const pause=async()=>{await new Promise(resolve=>setTimeout(resolve,0));task.throwIfAborted();};
        function addPeak(id,side) {
            if (axes[side].has(id)) return;
            const [chrom,a,b]=id.split(/[:-]/);
            const peak={id,side,start:+a,end:+b,count:0,match:null};
            axes[side].set(id,peak);
            if (!chromosomes.has(chrom)) chromosomes.set(chrom,[]);
            chromosomes.get(chrom).push(peak);
        }
        for (let i=0;i<rows.length;i++) {
            if (i%4000===0) await pause();
            const {key,scores}=rows[i],ids=key.split('\t');
            if (scores[1]!==undefined) other.set(key,scores[1]);
            for (let side=0;side<2;side++) if (scores[side]!==undefined)
                for (const id of ids) addPeak(id,side);
        }
        let scanned=0;
        for (const peaks of chromosomes.values()) {
            const active=[new Set(),new Set()];
            peaks.sort((a,b)=>a.start-b.start);
            for (let i=0;i<peaks.length;i++) {
                if (i%10000===0) await pause();
                const p=peaks[i],opposite=active[1-p.side];
                for (const q of opposite) {
                    if (++scanned%25000===0) await pause();
                    if (scanned>5000000) throw Error('Too many overlapping intervals. Split both inputs by chromosome or use exact boundaries.');
                    if (q.end<=p.start) {opposite.delete(q);continue;}
                    const bp=Math.min(q.end,p.end)-p.start;
                    if (100*bp<percent*Math.max(q.end-q.start,p.end-p.start)) continue;
                    p.count++;q.count++;p.match=q;q.match=p;
                }
                active[p.side].add(p);
            }
        }
        function translate(key,side) {
            const ends=key.split('\t').map(id=>axes[side].get(id));
            if (ends.some(p=>p.count>1||p.match?.count>1)) return {kind:'Ambiguous'};
            if (ends.some(p=>!p.count)) return {kind:'No peak match'};
            const mapped=ends.map(p=>p.match).sort((a,b)=>a.start-b.start||a.end-b.end);
            return {mate:mapped[0].id+'\t'+mapped[1].id,kind:'Pair absent'};
        }
        const result=[];
        let exact=0,shifted=0;
        for (let i=0;i<rows.length;i++) {
            if (i%4000===0) await pause();
            const {key,scores:[a]}=rows[i];
            if (a===undefined) continue;
            const {kind,mate}=translate(key,0);
            if (!other.has(mate)) {
                result.push({key,kind,scores:[a],present:1});continue;
            }
            const b=other.get(mate);
            other.delete(mate);
            if (key===mate) exact++;else shifted++;
            result.push({key,mate,kind:key===mate?'Exact':'Shifted',scores:[a,b],present:2,
                unscored:a===null||b===null,min:Math.min(Math.abs(a),Math.abs(b)),mixed:Math.sign(a)!==Math.sign(b)});
        }
        let n=0;
        for (const [mate,b] of other) {
            if (++n%4000===0) await pause();
            result.push({key:'',mate,kind:translate(mate,1).kind,scores:[undefined,b],present:1});
        }
        return {rows:result,exact,shifted};
    }

    const retentionKeys=['retained','opposite','below','zero','unscored','absent'];
    function retentionStatus(reference,x,min) {
        return x===undefined?'absent':x===null?'unscored':x===0?'zero':Math.abs(x)<min?'below':
            Math.sign(reference)===Math.sign(x)?'retained':'opposite';
    }

    async function ciceroRetention(inputs,mode,build,ref,min,example,active,update) {
        if (!Number.isInteger(ref)||ref<0||ref>=inputs.length||inputs.length<2||inputs.length>32||
            inputs.some(x=>!x)||!build) throw Error('Choose 2–32 runs, a reference and a shared assembly.');
        if (!Number.isFinite(min)||min<0||min>1) throw Error('Enter a cutoff from 0 to 1.');
        if (inputs.reduce((sum,f)=>sum+(f.size||0),0)>256*1024**2) throw Error('Choose up to 256 MiB combined.');
        const pause=async()=>{await new Promise(resolve=>setTimeout(resolve,0));active.throwIfAborted();};
        const rows=[],totals=[],targets=inputs.map((_,i)=>i).filter(i=>i!==ref);
        let source,referenceSize;
        // One complete run at a time. Each reference pair stays in the denominator even when absent later.
        for (const i of [ref,...targets]) {
            update(i);
            await pause();
            let run;
            try {run=await readCiceroRun(inputs[i],mode,build,active,true);}
            catch(e) {active.throwIfAborted();throw Error('Run '+(i+1)+' · '+e.message);}
            active.throwIfAborted();
            if (i===ref) {
                source=example||run.synthetic?'synthetic':'local';
                referenceSize=run.scores.size;
                let k=0;
                for (const [key,score] of run.scores) {
                    if (++k%10000===0) await pause();
                    if (!score||Math.abs(score)<min) continue;
                    if (rows.length>=200000) throw Error('Over 200,000 qualifying reference pairs. Split every run by chromosome.');
                    rows.push({key,score,values:[],kept:0});
                }
            } else {
                if ((example||run.synthetic?'synthetic':'local')!==source) throw Error('Keep synthetic and local runs separate.');
                const counts=Object.fromEntries(retentionKeys.map(k=>[k,0]));
                let identical=rows.length>0;
                for (const [j,r] of rows.entries()) {
                    if (j%10000===0) await pause();
                    const score=run.scores.get(r.key);
                    const kind=retentionStatus(r.score,score,min);
                    counts[kind]++;
                    if (kind==='retained') r.kept++;
                    if (score!==r.score) identical=false;
                    r.values.push(score);
                }
                totals.push({index:i,size:run.scores.size,counts,identical});
            }
        }
        const all=rows.reduce((n,r)=>n+(r.kept===targets.length),0);
        return {source,build,ref,min,rows,referenceSize,targets,totals,all};
    }

    async function retentionExport(result,pairs,active) {
        const {source,build,ref,min,rows,referenceSize,targets,totals,all}=result;
        const columns=pairs?['peak1','peak2','reference_score','runs_retained','retained_in_all',
            ...targets.flatMap(i=>['run_'+(i+1)+'_score','run_'+(i+1)+'_status'])]:
            ['target_run','target_pairs',...retentionKeys,'retained_in_all','identical_on_reference'];
        const parts=[['source','assembly','coordinates','reference_run','minimum_abs_score','reference_pairs',
            'qualifying_pairs',...columns].join('\t')+'\n'];
        const prefix=[source,build,'BED0',ref+1,min,referenceSize,rows.length].join('\t')+'\t';
        const records=pairs?rows:totals;
        let buffer='';
        for (const [i,r] of records.entries()) {
            if (i%2000===0) {
                await new Promise(resolve=>setTimeout(resolve,0));
                active.throwIfAborted();
                if (buffer) {parts.push(buffer);buffer='';}
            }
            const fields=pairs?[r.key,r.score,r.kept,Number(r.kept===targets.length),
                ...r.values.flatMap(x=>[x??'NA',retentionStatus(r.score,x,min)])]:
                [r.index+1,r.size,...retentionKeys.map(k=>r.counts[k]),all,Number(r.identical)];
            buffer+=prefix+fields.join('\t')+'\n';
        }
        parts.push(buffer);
        return new Blob(parts,{type:'text/tab-separated-values;charset=utf-8'});
    }

    // Store one value per observed run and pair, including explicit NA.
    // A zero index ends a chain. Absent runs consume no score slots.
    function ciceroCohort() {
        const chunks=[];
        let length=0;
        function append(row,run,value,candidates) {
            const id=++length;
            if(id>1000000) throw Error('Compare up to 1,000,000 pair entries across all runs.');
            for(const index of candidates) {
                let j=row.head;
                while(j && chunks[j>>>14].run[j&16383]>index) j=chunks[j>>>14].next[j&16383];
                if(!j || chunks[j>>>14].run[j&16383]!==index) candidates.delete(index);
                else {
                    const v=chunks[j>>>14].value[j&16383];
                    if((Number.isNaN(v)?null:v)!==value) candidates.delete(index);
                }
            }
            const part=id>>>14,at=id&16383;
            const block=chunks[part]??={run:new Uint8Array(16384),next:new Uint32Array(16384),value:new Float64Array(16384)};
            block.run[at]=run;
            block.value[at]=value===null?NaN:value;
            block.next[at]=row.head;
            row.head=id;
        }
        function scores(row,n) {
            const values=new Array(n);
            for(let j=row.head;j;) {
                const block=chunks[j>>>14],at=j&16383,v=block.value[at];
                values[block.run[at]]=Number.isNaN(v)?null:v;
                j=block.next[at];
            }
            return values;
        }
        function support(row,min) {
            let positive=0,negative=0;
            for(let j=row.head;j;) {
                const block=chunks[j>>>14],at=j&16383,v=block.value[at];
                if(v>0 && v>=min) positive++;
                if(v<0 && -v>=min) negative++;
                j=block.next[at];
            }
            return [positive,negative];
        }
        return {append,scores,support};
    }

    function ciceroSupported(positive,negative,k,direction) {
        if(direction==='positive') return positive>=k;
        if(direction==='negative') return negative>=k;
        if(direction==='unopposed' && positive && negative) return false;
        if(direction==='opposed' && !(positive && negative)) return false;
        return Math.max(positive,negative)>=k;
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
        const saved=[null,null], extras=node('div',null,'cicero-extras');
        const add=button('Add TSV runs'), trio=button('Try three runs');
        const inputAt=i=>saved[i]||files[i]?.files[0];
        const nameOf=item=>item.label||item.name;
        const nextIndex=()=>!inputAt(0)?0:!inputAt(1)?1:saved.length;
        add.onclick=()=>{
            const picker=node('input');picker.type='file';picker.multiple=true;picker.accept='.tsv,.txt';
            picker.onchange=()=>{
                if (!picker.files.length || signal.aborted) return;
                reset();
                const n=saved.length-[0,1].filter(i=>!inputAt(i)).length;
                if (picker.files.length+n>32) {message.textContent='Choose up to 32 runs in total.';return;}
                for (const file of picker.files) saved[nextIndex()]=file;
                syncRuns();
                message.textContent=(n+picker.files.length)+' runs selected. Confirm the shared assembly and peak format.';
            };
            picker.click();
        };
        const slots=files.map((input,i)=>{
            const title=i?'Second run':'First run';
            const slot=node('div',null,'cicero-slot'), picker=field(title,input), summary=node('div',null,'cicero-saved');
            const name=node('span'), details=node('span'), remove=button('Remove '+title.toLowerCase());
            summary.append(node('span',title),name,details,remove);
            summary.hidden=true;
            remove.onclick=()=>{
                reset();saved[i]=null;syncRuns();
                input.focus();
            };
            slot.append(picker,summary);
            form.append(slot);
            return {picker,summary,name,details};
        });
        form.append(field('Assembly',assembly),field('Peak format',format));
        actions.append(compare,add,demo,trio,clear);
        const help=node('details');
        help.append(node('summary','File format and interpretation'),
            note('Choose 2–32 tab-separated Cicero results with Peak1, Peak2 and coaccess columns. Add TSV runs fills empty slots first. Compare up to 1,000,000 distinct pair entries summed across runs. Each file can contain up to 400,000 rows and 32 MiB. Use a desktop for large tables. Use primary chromosome names such as chr1 and chrX. Enter NA or leave a score empty for an unscored pair.'),
            note('Use inclusive ends for 1-based coordinates and exclusive ends for 0-based coordinates. Confirm all runs use the same genome assembly and coordinate convention. By default, the tool matches exact boundaries in either order and combines identical duplicates. It checks assembly and synthetic labels in MultiSAID score exports. Verify the origin of files without these labels yourself.'),
            note('A missing pair has no row in at least one run. Among pairs present everywhere, check for unscored values first, then measured zeros, then scores below the cutoff. Only the remaining pairs receive a sign comparison. Agreement describes these runs only and does not establish physical contact.'),
            note('For two runs, choose 80% or 90% reciprocal overlap to check sensitivity to peak boundaries. The overlap must cover that share of each interval. Ambiguous means multiple candidates on either side, even for an exact match. No peak match means an endpoint lacks a partner. Pair absent means both endpoints map but the corresponding pair is missing. Only peaks in the supplied rows are considered. Filtering files before import can change matches.'),
            note('Use one distinct library per run with comparable processing. In comparisons of three or more runs, the export uses run numbers in the displayed order and omits filenames.'));
        const keep=node('details',null,'cicero-retention');
        const keepControls=controls(),reference=select([]),minimum=node('input'),keepButtons=controls();
        minimum.type='text';minimum.inputMode='decimal';minimum.value='0.1';minimum.maxLength=20;
        const check=button('Check retention'),trial=button('Try depth example');
        const saveSummary=button('Export retention summary'),savePairs=button('Export reference pairs');
        const report=node('div'),bars=node('div'),overview=node('p',null,'atac-note'),keepMessage=status('');
        const order=node('ol',null,'cicero-run-order');
        keepControls.append(field('Reference run',reference),field('Minimum absolute score',minimum),check,trial);
        keepButtons.append(saveSummary,savePairs);
        report.append(overview,order,bars,keepButtons);
        report.hidden=true;
        keep.append(node('summary','Pair retention across runs'),
            note('Select files above or use saved fits. For a depth check, use the full run as reference and reduced-depth runs from the same cells as the other inputs. Use complete files with identical peak boundaries.'),
            keepControls,keepMessage,report,
            note('A pair is retained if both nonzero scores reach the cutoff and have the same sign. Missing pairs stay in the denominator. Counts describe these runs only. They cannot establish a physical interaction.'),
            note('Exact matches only. Use up to 1 million rows and 96 MiB per file, 256 MiB total and 200,000 qualifying reference pairs. Large comparisons work best on desktop. Both exports use run numbers and omit filenames.'));
        let retention,keepJob;
        function options(n) {
            const index=reference.selectedIndex;
            reference.replaceChildren(...Array.from({length:n},(_,i)=>new Option('Run '+(i+1),String(i))));
            reference.selectedIndex=index>=0&&index<n?index:0;
        }
        options(2);
        function clearRetention() {
            keepJob?.abort();keepJob=null;retention=null;
            check.textContent='Check retention';keepMessage.textContent='';
            report.hidden=true;bars.replaceChildren();order.replaceChildren();overview.textContent='';
        }
        function showRetention(result,inputs,demo) {
            const {source,build,ref,min,rows,referenceSize,totals,all}=result;
            const fmt=x=>x.toLocaleString('en-US');
            const share=n=>rows.length?number.format(100*n/rows.length)+'%':'NA';
            overview.textContent=(source==='synthetic'?'Synthetic example':'Local runs')+' · '+build+' · Run '+(ref+1)+
                ' · '+fmt(rows.length)+' of '+fmt(referenceSize)+' reference pairs qualify at '+min+'. '+
                (rows.length?fmt(all)+' retained in every other run ('+share(all)+').':'No nonzero reference score reaches the cutoff.');
            inputs.forEach((item,i)=>order.append(node('li',(demo?'Example '+(i+1):nameOf(item))+(i===ref?' (reference)':''))));
            for (const {index,counts:c,identical} of totals) {
                const line=node('div',null,'retention-row');
                const meter=node('div',null,'retention-meter'),fill=node('span');
                meter.setAttribute('aria-hidden','true');
                fill.style.width=(rows.length?100*c.retained/rows.length:0)+'%';meter.append(fill);
                line.append(node('div','Run '+(index+1)+' · '+fmt(c.retained)+' retained ('+share(c.retained)+')'),meter,
                    note(fmt(c.opposite)+' opposite sign · '+fmt(c.below)+' below cutoff · '+fmt(c.zero)+' zero · '+
                        fmt(c.unscored)+' unscored · '+fmt(c.absent)+' absent'));
                if (identical) line.append(note('All qualifying scores are identical to the reference. Check for repeated inputs.'));
                bars.append(line);
            }
            savePairs.disabled=!rows.length;report.hidden=false;
        }
        async function withRetention(label,action) {
            const task=(keepJob=new AbortController()).signal;
            const finish=window.MultiSAIDLoading?.start(label,{signal:task});
            check.textContent='Cancel retention';
            try {
                await new Promise(resolve=>setTimeout(resolve,0));task.throwIfAborted();
                await action(task);
            } catch (e) {
                if (!task.aborted) keepMessage.textContent=e.message;
            } finally {
                if (keepJob?.signal===task) {keepJob=null;check.textContent='Check retention';}
                finish?.();
            }
        }
        function runRetention(demo) {
            options(demo?3:saved.length);
            const ref=reference.selectedIndex;
            const min=/^(?:\d+\.?\d*|\.\d+)$/.test(minimum.value.trim())?Number(minimum.value):NaN;
            const inputs=demo?[example([0.6,-0.7,0.1,0.5,-0.3,0.8,0.4,0,'NA',0.01]),
                example([0.3,0.8,0.01,0,'NA',undefined,0.1],true),
                example([0.2,-0.1,0.1,'NA',0,0.01,-0.4])]:saved.map((_,i)=>inputAt(i));
            const build=demo?'GRCh38':assembly.value,mode=demo?'closed':format.value;
            reset(true);
            withRetention('Checking pair retention…',async task=>{
                const result=await ciceroRetention(inputs,mode,build,ref,min,demo,task,i=>{
                    keepMessage.textContent='Reading run '+(i+1)+' of '+inputs.length+'…';
                });
                task.throwIfAborted();
                keepMessage.textContent='';retention=result;
                showRetention(result,inputs,demo);
            });
        }
        function saveRetention(pairs) {
            if (!retention||keepJob) return;
            const result=retention;
            withRetention('Preparing retention export…',async task=>{
                const blob=await retentionExport(result,pairs,task);
                task.throwIfAborted();
                const url=URL.createObjectURL(blob),a=link('Download',url);
                a.download='cicero-retention-'+result.source+'-'+(pairs?'pairs':'summary')+'.tsv';
                a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
            });
        }
        reference.onchange=minimum.oninput=clearRetention;
        check.onclick=()=>{
            if (keepJob) {clearRetention();keepMessage.textContent='Cancelled.';}
            else runRetention(false);
        };
        trial.onclick=()=>runRetention(true);
        saveSummary.onclick=()=>saveRetention(false);
        savePairs.onclick=()=>saveRetention(true);
        const output=node('div'), filters=controls(), grid=node('div',null,'atac-grid');
        const cutoff=node('input'); cutoff.type='number'; cutoff.min='0';cutoff.max='1';cutoff.step='any';cutoff.value='0.1';
        const query=node('input');query.type='search';query.placeholder='chr1:100-200';query.maxLength=60;
        const pairLabels=['Same sign','Opposite signs','Below cutoff','Measured zero','Unscored','First run only','Second run only'];
        const overlapLabels=[...pairLabels.slice(0,5),'Unmatched in first','Unmatched in second'];
        const groupLabels=['Same sign','Mixed signs','Below cutoff','Measured zero','Unscored','Missing in some runs'];
        const category=select([]),coverage=select([]),support=field('Minimum runs present',coverage);
        const threshold=field('Minimum |score| in both runs',cutoff);
        const same=select([]),direction=select([['either','Either sign'],['positive','Positive'],['negative','Negative'],
            ['unopposed','No opposing score'],['opposed','Opposing score present']]);
        const directionField=field('Direction',direction),sharing=controls(),sharingPanel=node('div');
        sharing.append(field('Minimum same-sign runs',same),directionField);
        sharingPanel.append(sharing,note('Count nonzero scores that reach the cutoff in one direction. Missing, unscored and zero values add no support. An opposing score must also reach the cutoff. Comparison labels always describe all runs.'));
        const legend=node('ol',null,'cicero-run-order');
        const download=button('Export filtered TSV'), prev=button('Previous'), next=button('Next');
        const counts=node('div',null,'cicero-counts'), paging=controls(), tally=status('');
        grid.tabIndex=0;grid.setAttribute('role','region');grid.setAttribute('aria-label','Peak comparison table');
        filters.append(threshold,field('Comparison',category),support,field('Find peak',query),download);
        paging.append(prev,next,tally);
        output.hidden=true;
        const overlap=select([['','Exact boundaries'],['80','≥80% reciprocal overlap'],['90','≥90% reciprocal overlap']]);
        const peakMatch=select([['','All mappings'],...['Exact','Shifted','Ambiguous','No peak match','Pair absent'].map(s=>[s,s])]);
        const overlapControls=controls(),matchField=field('Mapping status',peakMatch);
        const overlapNote=note('For two runs, compare shifted boundaries using reciprocal overlap. Each peak must have one unique partner in both directions among the peaks in these files. Both endpoints must match. Scores stay unchanged.');
        overlapControls.append(field('Peak matching',overlap),matchField);
        const shiftedDemo=button('Try shifted peaks');
        actions.insertBefore(shiftedDemo,trio);
        let original,overlapJob;
        function switchRows(view) {
            const previous=category.value;
            data=view;
            category.replaceChildren(new Option('All pairs',''),...data.labels.map(k=>new Option(k,k)));
            if (data.labels.includes(previous)) category.value=previous;
            message.textContent=view.summary;
            matchField.hidden=!view.percent;
            peakMatch.value='';
            filter();
        }
        async function changeOverlap() {
            overlapJob?.abort();
            if (!original) return;
            const percent=Number(overlap.value);
            if (!percent) {switchRows(original);return;}
            const task=(overlapJob=new AbortController()).signal;
            const finish=window.MultiSAIDLoading?.start('Matching peak boundaries…',{signal:task});
            message.textContent='Matching peak boundaries… Previous results remain visible.';
            try {
                const {rows,exact,shifted}=await ciceroOverlap(original.rows,percent,task);
                task.throwIfAborted();
                const summary=(original.source==='synthetic'?'Synthetic example':'Local comparison')+' · '+original.assembly+
                    ' · '+percent+'% reciprocal overlap · '+exact+' exact and '+shifted+' shifted pairs. '+
                    'Unmatched pairs stay on separate rows. Coordinates are 0-based with exclusive ends.';
                switchRows({...original,rows,percent,summary,labels:overlapLabels});
            } catch (error) {
                if (!task.aborted) {
                    overlap.value='';
                    switchRows(original);
                    message.textContent=error.message+' Showing exact boundaries.';
                }
            } finally {finish?.();}
        }
        overlap.onchange=changeOverlap;
        peakMatch.onchange=filter;
        const overlapPanel=node('div');
        overlapPanel.append(overlapControls,overlapNote);
        output.append(legend,filters,sharingPanel,overlapPanel,counts,grid,paging);
        card.append(node('h3','Compare co-accessibility runs'),
            note('Compare 2–32 saved fits or TSV files. Select several files with Add TSV runs. Files stay in this tab. Keep synthetic runs separate from study data.'+(standalone?'':' This comparison is independent of the displayed sample.')),
            form,extras,actions,help,message,keep,output);
        host.append(card);
        let job, data, matching=[], offset=0,filterJob,criteria;
        function supportFields(view,rule) {
            return view.cohort&&rule.k?['Positive runs','Negative runs']:[];
        }
        function reset(retain=false) {
            clearRetention();
            if (retain!==true) options(saved.length);
            overlapJob?.abort();overlapJob=null;original=null;overlap.value=peakMatch.value='';
            filterJob?.abort();filterJob=null;criteria=null;
            job?.abort(); job=null;data=null;matching=[];offset=0;
            output.hidden=true;grid.replaceChildren();counts.replaceChildren();legend.replaceChildren();message.textContent='';tally.textContent='';
            cutoff.value='0.1';cutoff.removeAttribute('aria-invalid');category.value='';query.value='';
        }
        function syncRuns() {
            options(saved.length);
            const fit=saved.find(item=>item?.rows);
            assembly.disabled=format.disabled=Boolean(fit);
            compare.textContent=fit?'Compare runs':'Compare files';
            if (fit) {
                assembly.value=fit.assembly;
                format.value='closed';
            }
            slots.forEach(({picker,summary,name,details},i)=>{
                const item=saved[i];
                picker.hidden=Boolean(item);summary.hidden=!item;
                name.textContent=item?nameOf(item):'';
                details.textContent=item?.rows ? item.assembly+' · '+item.rows.length.toLocaleString('en-US')+
                    ' pairs · penalty '+number.format(item.penalty) : '';
            });
            extras.replaceChildren();
            for(let i=2;i<saved.length;i++) {
                const item=saved[i],row=node('div',null,'cicero-saved'),remove=button('Remove run '+(i+1));
                row.append(node('span','Run '+(i+1)),node('span',nameOf(item)),remove);
                remove.onclick=()=>{
                    reset();saved.splice(i,1);syncRuns();
                    (extras.children[i-2]?.querySelector('button')||add).focus();
                };
                extras.append(row);
            }
        }
        function assignRun(i,fit) {
            if (i===null) i=nextIndex();
            if (i>=32) return 'Use up to 32 runs. Remove a run before adding another.';
            const others=saved.filter((item,j)=>j!==i && item?.rows);
            if (others.some(other=>other===fit || (fit.source==='synthetic' && other.label===fit.label && other.source==='synthetic')))
                return 'This fit is already in the other run. Fit another library or try the other example.';
            const other=others.find(item=>item.assembly!==fit.assembly);
            if (other) return 'The other run uses '+other.assembly+'. Choose a matching assembly or remove the other run.';
            if (others.some(item=>item.source!==fit.source)) return 'Keep synthetic and local runs separate. Remove the other run to switch.';
            if (saved.some((_,j)=>i!==j && inputAt(j) && !inputAt(j).rows) &&
                    (format.value!=='closed' || (assembly.value && assembly.value!==fit.assembly)))
                return 'Check the other file first. Saved fits require '+fit.assembly+' and 1-based peaks.';
            reset();
            if (files[i]) files[i].value='';
            saved[i]=fit;
            syncRuns();
            const label=i===0?'First run':i===1?'Second run':'Run '+(i+1);
            const confirmation=label+' saved · '+fit.label+' · '+fit.rows.length.toLocaleString('en-US')+' pairs.';
            message.textContent=confirmation;
            return confirmation+(inputAt(0)&&inputAt(1)?' Open Cicero Comparison to compare runs.':' Fit another library or choose a TSV for the other run.');
        }
        function classify(row,n,t) {
            if (row.kind && row.present===1) return row.key?'Unmatched in first':'Unmatched in second';
            if (row.present<n) return n>2?'Missing in some runs':row.scores[0]===undefined?'Second run only':'First run only';
            if (row.unscored) return 'Unscored';
            if (row.min===0) return 'Measured zero';
            if (row.min<t) return 'Below cutoff';
            return row.mixed?(n>2?'Mixed signs':'Opposite signs'):'Same sign';
        }
        const value=x=>x===undefined?'Absent':x===null?'NA':String(x);
        const coordinates=key=>key?key.split('\t'):['Absent','Absent'];
        function cells(row,active,rule) {
            const scores=active.cohort?active.cohort.scores(row,active.n):row.scores;
            return [...coordinates(row.key),...(active.percent?[...coordinates(row.mate),row.kind]:[]),
                ...(active.n>2?[row.present]:[]),...(rule.k?active.cohort.support(row,rule.min):[]),
                ...active.columns.map((_,i)=>value(scores[i])),classify(row,active.n,rule.min)];
        }
        function showPage() {
            const table=node('table'),head=table.createTHead().insertRow(),body=table.createTBody();
            const peaks=data.percent?['Run 1 peak A','Run 1 peak B','Run 2 peak A','Run 2 peak B','Mapping']:['Peak 1','Peak 2'];
            const headings=[...peaks,...(data.n>2?['Runs present']:[]),...supportFields(data,criteria),...data.columns,'Comparison'];
            for (const text of headings) {
                const th=node('th',text);th.scope='col';head.append(th);
            }
            for (const row of matching.slice(offset,offset+20)) {
                const tr=body.insertRow();
                for (const text of cells(row,data,criteria)) tr.insertCell().textContent=text;
            }
            grid.replaceChildren(table);grid.scrollTop=0;
            tally.textContent=matching.length ? (offset+1)+'–'+Math.min(offset+20,matching.length)+' of '+matching.length+' pairs' : 'No matching pairs.';
            prev.disabled=!offset;next.disabled=offset+20>=matching.length;
            download.disabled=!matching.length;
        }
        async function filter() {
            if (!data) return;
            filterJob?.abort();
            const view=data, min=cutoff.valueAsNumber, k=view.cohort?Number(same.value):0;
            directionField.hidden=!k;
            const rule={min,k,direction:direction.value}, coverageMin=Number(coverage.value);
            const valid=Number.isFinite(min) && min>=0 && min<=1;
            cutoff.setAttribute('aria-invalid',String(!valid));
            const total=new Map(view.labels.map(k=>[k,0]));
            const term=query.value.trim().toLowerCase(),selected=category.value,mapping=peakMatch.value;
            const found=[],large=view.rows.length>=50000;
            const controller=filterJob=new AbortController();
            const finish=large?window.MultiSAIDLoading?.start('Filtering peak pairs…',{signal:controller.signal}):null;
            if(large) download.disabled=prev.disabled=next.disabled=true;
            try {
                if(valid) for (let i=0;i<view.rows.length;i++) {
                    if(large&&i%25000===0) {
                        await new Promise(resolve=>setTimeout(resolve,0));
                        if(controller.signal.aborted||data!==view) return;
                    }
                    const row=view.rows[i];
                    if (view.percent && mapping && row.kind!==mapping) continue;
                    if (term && !row.key.toLowerCase().includes(term) && !row.mate?.toLowerCase().includes(term)) continue;
                    if (row.present<coverageMin || row.present<k) continue;
                    if(k) {
                        const [pos,neg]=view.cohort.support(row,min);
                        if(!ciceroSupported(pos,neg,k,rule.direction)) continue;
                    }
                    const label=classify(row,view.n,min);
                    total.set(label,total.get(label)+1);
                    if (!selected || selected===label) found.push(row);
                }
                criteria=rule;matching=found;offset=0;
                counts.replaceChildren();
                for (const [label,count] of total) {
                    const item=node('div',label);
                    item.prepend(node('span',count.toLocaleString('en-US')));
                    counts.append(item);
                }
                showPage();
                if (!valid) tally.textContent='Enter a minimum score between 0 and 1.';
            } finally {finish?.();}
        }
        for (const control of [cutoff,category,coverage,query,same,direction]) control.oninput=filter;
        prev.onclick=()=>{offset-=20;showPage();};
        next.onclick=()=>{offset+=20;showPage();};
        download.onclick=async()=>{
            if (!data || !matching.length) return;
            const active=data;
            const rows=matching,rule=criteria,min=rule.min;
            const finish=window.MultiSAIDLoading?.start('Preparing the comparison…',{signal:job.signal});
            try {
                const fields=active.n>2 ? ['runs_present',...(rule.k?['positive_runs','negative_runs']:[]),...active.columns.map((_,i)=>'run_'+(i+1))] : ['first','second'];
                const peaks=active.percent?['minimum_reciprocal_percent','first_peak1','first_peak2','second_peak1','second_peak2','mapping']:['peak1','peak2'];
                const parts=[['source','assembly','coordinates','minimum_abs_score',...(rule.k?['minimum_same_sign_runs','direction']:[]),...peaks,...fields,'comparison'].join('\t')+'\n'];
                const prefix=[active.source,active.assembly,'BED0',min,...(rule.k?[rule.k,rule.direction]:[]),...(active.percent?[active.percent]:[])].join('\t')+'\t';
                for (let i=0;i<rows.length;i+=5000) {
                    await new Promise(resolve=>setTimeout(resolve,0));
                    if (active!==data) return;
                    parts.push(rows.slice(i,i+5000).map(r=>prefix+cells(r,active,rule).join('\t')+'\n').join(''));
                }
                const href=URL.createObjectURL(new Blob(parts,{type:'text/tab-separated-values'}));
                const anchor=link('Download',href);
                anchor.download='cicero-'+(active.percent?'overlap-'+active.percent+'-':'')+active.source+'-'+active.assembly+'.tsv';
                anchor.click();
                setTimeout(()=>URL.revokeObjectURL(href),30000);
            } finally {finish?.();}
        };
        function example(scores,reverse,shift=false) {
            const rows=['Peak1\tPeak2\tcoaccess'];
            scores.forEach((score,i)=>{
                if (score===undefined) return;
                const delta=shift?[0,15,10,8,12,0,0][i]:0;
                const a='chr1_101_200',b='chr1_'+(301+i*200+delta)+'_'+(400+i*200+delta);
                rows.push([reverse?b:a,reverse?a:b,score].join('\t'));
            });
            return new Blob([rows.join('\n')]);
        }
        async function run(synthetic,triple=false,shift=false) {
            reset();
            const inputs=synthetic ? [example([0.6,0.4,0.01,0.3,'NA',-0.3]),example([0.4,-0.5,0.7,0,0.3,undefined,0.9],true,shift)] : saved.map((_,i)=>inputAt(i));
            if (triple) inputs.push(example([0.1,0.2,-0.5,0.6,0,0.4,undefined,-0.2]));
            if (inputs.some(f=>!f) || (!synthetic && !assembly.value)) {
                message.textContent='Choose at least two runs and their shared assembly.';return;
            }
            const build=synthetic?'GRCh38':assembly.value, mode=synthetic?'closed':format.value,n=inputs.length;
            job=new AbortController();
            const task=job.signal;
            const finish=window.MultiSAIDLoading?.start('Comparing peak pairs…',{signal:task});
            let where='First run';
            try {
                const pairs=new Map(),sizes=[],duplicates=[],cohort=n>2?ciceroCohort():null;
                let entries=0,origin;
                for (const [i,input] of inputs.entries()) {
                    where='Run '+(i+1);
                    message.textContent='Reading run '+(i+1)+' of '+n+'…';
                    const {scores,synthetic:isExample}=await readCiceroRun(input,mode,build,task,false,1000000-entries);
                    task.throwIfAborted();
                    if (i && origin!==isExample) throw Error('Keep synthetic and local runs separate.');
                    origin=isExample;
                    entries+=scores.size;
                    if (entries>1000000) throw Error('Compare up to 1,000,000 pair entries across all runs.');
                    // Compare complete sets, independent of row order or file names.
                    const candidates=new Set(sizes.flatMap((size,index)=>size===scores.size?[index]:[]));
                    sizes.push(scores.size);
                    let j=0;
                    for (const [key,score] of scores) {
                        if (++j%5000===0) {
                            await new Promise(resolve=>setTimeout(resolve,0));
                            task.throwIfAborted();
                        }
                        let row=pairs.get(key);
                        if (!row) {
                            row={key,scores:cohort?null:[],head:0,present:0,min:Infinity,sign:0,unscored:false,mixed:false};
                            pairs.set(key,row);
                        }
                        if(cohort) cohort.append(row,i,score,candidates);
                        else {
                            for (const index of candidates) if (row.scores[index]!==score) candidates.delete(index);
                            row.scores[i]=score;
                        }
                        row.present++;
                        if (score===null) row.unscored=true;
                        else {
                            row.min=Math.min(row.min,Math.abs(score));
                            if (row.sign && Math.sign(score)!==row.sign) row.mixed=true;
                            if (score) row.sign=Math.sign(score);
                        }
                    }
                    if (candidates.size) duplicates.push((i+1)+' and '+(candidates.values().next().value+1));
                }
                const source=synthetic||origin?'synthetic':'local';
                const labels=n>2?groupLabels:pairLabels;
                const columns=n>2?inputs.map((_,i)=>'Run '+(i+1)):['First run','Second run'];
                const rows=Array.from(pairs.values());
                pairs.clear();
                data={source,assembly:build,rows,n,labels,columns,cohort};
                sharingPanel.hidden=!cohort;
                same.replaceChildren(new Option('Off','0'),...columns.slice(1).map((_,i)=>new Option(String(i+2),String(i+2))));
                direction.value='either';
                legend.replaceChildren();
                legend.hidden=support.hidden=n===2;
                if (n>2) inputs.forEach((item,i)=>legend.append(node('li',synthetic?'Example '+(i+1):nameOf(item))));
                threshold.firstChild.textContent=n>2?'Minimum |score|':'Minimum |score| in both runs';
                coverage.replaceChildren(...columns.map((_,i)=>new Option(i+1===n?'All '+n+' runs':String(i+1),String(i+1))));
                category.replaceChildren(new Option('All pairs',''),...labels.map(k=>new Option(k,k)));
                const common=rows.reduce((sum,row)=>sum+(row.present===n),0);
                message.textContent=(source==='synthetic'?'Synthetic example':'Local comparison')+' · '+build+' · '+n+' runs · '+rows.length+
                    ' unique pairs · '+common+' present in all runs. Coordinates are 0-based with exclusive ends. Counts reflect the peak and coverage filters.';
                if (duplicates.length) message.textContent+=' Runs with identical pairs and scores include '+duplicates.join(', ')+'. Check for repeated inputs before interpreting agreement.';
                original=data;
                original.summary=message.textContent;
                overlapPanel.hidden=n!==2;
                matchField.hidden=true;
                await filter();
                task.throwIfAborted();
                output.hidden=false;
                if (shift) {overlap.value='80';await changeOverlap();}
            } catch (error) {
                if (!task.aborted) message.textContent=where+' — '+error.message;
            } finally {finish?.();}
        }
        shiftedDemo.onclick=()=>run(true,false,true);
        trio.onclick=()=>run(true,true);
        for (const control of [...files,format,assembly]) control.onchange=reset;
        compare.onclick=()=>run(false);
        demo.onclick=()=>run(true);
        clear.onclick=()=>{
            reset();
            for (const input of files) input.value='';
            saved.length=2;saved.fill(null);syncRuns();
            minimum.value='0.1';reference.selectedIndex=0;
            assembly.value='';format.value='closed';
            message.textContent='Files, saved runs and comparison cleared.';
        };
        signal.addEventListener('abort',()=>{saved.fill(null);reset();},{once:true});
        return assignRun;
    }

    // Local chromVAR scoring. Input contains counts and indices, never fitted scores.
    async function readMotifLibrary(file, task, progress) {
        if (file.size>256*1024*1024) throw Error('Use a TSV up to 256 MiB.');
        const seen=new Set(), peaks=[];
        let cells, motifs, hits, depths, total=0, draws=0, maxBackground=0, line=0, largest=0;
        function names(fields, label, minimum, maximum) {
            if (fields.shift()!==label || fields.length<minimum || fields.length>maximum ||
                new Set(fields).size!==fields.length || fields.some(id=>!/^[a-zA-Z0-9][a-zA-Z0-9._:+-]{0,149}$/.test(id)))
                throw Error('Check the '+label+' header and use unique identifiers.');
            return fields;
        }
        function index(s, limit) {
            const n=Number(s);
            if (!/^[1-9][0-9]{0,9}$/.test(s) || n>limit) throw Error('Invalid index or count on line '+line+'.');
            return n;
        }
        function add(row) {
            const fields=row.split('\t');
            line++;
            if (line===1) {
                cells=names(fields,'cells',2,20000);
                depths=new Float64Array(cells.length);
            } else if (line===2) {
                motifs=names(fields,'motifs',1,5000);
                hits=motifs.map(()=>[]);
            } else if (line===3) {
                if (row!=='index\tpeak\tmotifs\tbackground\tfragments') throw Error('Incorrect peak header.');
            } else {
                const [position,name,matched,indices,counts]=fields;
                if (fields.length!==5 || peaks.length>=300000 || position!==String(peaks.length+1) ||
                    !/^[a-zA-Z0-9][a-zA-Z0-9._:+-]{0,149}$/.test(name) || seen.has(name))
                    throw Error('Check peak ID, row order and columns on line '+line+'.');
                seen.add(name);
                const order=indices.split(',');
                if (!draws) draws=order.length;
                if (draws<2 || draws>100 || draws!==order.length) throw Error('Use 2–100 background draws per peak and the same number throughout.');
                const background=new Uint32Array(draws);
                for (let i=0;i<draws;i++) {
                    const n=index(order[i],300000);
                    maxBackground=Math.max(maxBackground,n);
                    background[i]=n-1;
                }
                if (matched!=='-') {
                    for (const v of matched.split(',')) {
                        const list=hits[index(v,motifs.length)-1];
                        if (list[list.length-1]===peaks.length) throw Error('Duplicate motif on line '+line+'.');
                        list.push(peaks.length);
                    }
                }
                const entries=counts.split(',');
                const sparse=new Uint32Array(entries.length*2);
                let sum=0, last=0;
                for (let j=0;j<entries.length;j++) {
                    const pair=entries[j].split(':');
                    if (pair.length!==2) throw Error('Invalid fragment entry on line '+line+'.');
                    const id=index(pair[0],cells.length), count=index(pair[1],2147483647);
                    if (id<=last) throw Error('Use increasing cell indices without duplicates on line '+line+'.');
                    last=id;
                    sparse[j*2]=id-1;
                    sparse[j*2+1]=count;
                    depths[id-1]+=count;
                    sum+=count;
                }
                peaks.push({background,sparse,sum});
                largest=Math.max(largest,sum);
                total+=sum;
            }
        }
        // Read bounded chunks so a full library can be parsed without a second copy of the table.
        const chunk=512*1024;
        const decoder=new TextDecoder('utf-8',{fatal:true});
        let partial='';
        for (let start=0;start<file.size;start+=chunk) {
            task.throwIfAborted();
            const block=await file.slice(start,start+chunk).arrayBuffer();
            task.throwIfAborted();
            const rows=(partial+decoder.decode(block,{stream:true})).split(/\r?\n/);
            partial=rows.pop();
            if (partial.length>4*1024*1024) throw Error('Line too long. Use the R helper to format the library.');
            for (const row of rows) add(row);
            progress(Math.min(file.size,start+chunk)/file.size);
        }
        partial+=decoder.decode();
        if (partial) add(partial);
        if (peaks.length<2 || maxBackground>peaks.length) throw Error('Missing peaks or a background index outside the peak table.');
        if (depths.some(v=>v===0)) throw Error('Remove cells with no fragment assignments.');
        if (hits.some(list=>list.length<2)) throw Error('Each motif needs at least two matching peaks.');
        if (!Number.isSafeInteger(largest*peaks.length)) throw Error('Counts exceed the supported numerical range.');
        return {cells,motifs,hits,peaks,depths,total,draws};
    }

    async function motifScores(library, motif, task, pause) {
        const {peaks,hits,cells,draws,depths,total}=library;
        const target=hits[motif], n=cells.length;
        const observed=new Float64Array(n), mean=new Float64Array(n), m2=new Float64Array(n);
        let expected, foreground, signal;
        let tick=performance.now();
        for (let d=0;d<=draws;d++) {
            task.throwIfAborted();
            observed.fill(0);
            let pool=0;
            for (let j=0;j<target.length;j++) {
                // Repeated indices in a background draw must contribute with their multiplicity.
                const hit=peaks[target[j]];
                const p=d===0 ? hit : peaks[hit.background[d-1]];
                pool+=p.sum;
                const x=p.sparse;
                for (let k=0;k<x.length;k+=2) observed[x[k]]+=x[k+1];
                if (j%512===0 && performance.now()-tick>25) {
                    await pause(d,draws);
                    task.throwIfAborted();
                    tick=performance.now();
                }
            }
            if (d===0) {
                expected=depths.map(depth=>depth*pool/total);
                foreground=observed.slice();
                signal=observed.map((v,i)=>v/expected[i]-1);
            } else {
                for (let i=0;i<n;i++) {
                    const raw=observed[i]/(depths[i]*pool/total)-1;
                    const delta=raw-mean[i];
                    mean[i]+=delta/d;
                    m2[i]+=delta*(raw-mean[i]);
                }
            }
        }
        return cells.map((cell,i)=>{
            const deviation=expected[i]<1 ? null : signal[i]-mean[i];
            const sd=Math.sqrt(m2[i]/(draws-1));
            const z=deviation===null || !(sd>0) ? null : deviation/sd;
            return {cell,depth:depths[i],observed:foreground[i],expected:expected[i],deviation,z,
                reason:deviation===null?'Expected below 1':z===null?'No background variation':'Scored'};
        });
    }


    async function rankMotifs(library, signal, update, score=motifScores) {
        const ranked=[];
        await eachMotif(library,signal,update,score,(rows,i)=>{
            let n=0,mean=0,m2=0;
            for (const {z} of rows) {
                if (z===null) continue;
                const delta=z-mean;
                mean+=delta/++n;
                m2+=delta*(z-mean);
            }
            ranked.push({index:i,name:library.motifs[i],hits:library.hits[i].length,
                n,missing:rows.length-n,mean:n?mean:null,sd:n>1?Math.sqrt(m2/(n-1)):null});
        });
        ranked.sort((a,b)=>(b.sd??-1)-(a.sd??-1)||a.index-b.index);
        let rank=null;
        for (let j=0;j<ranked.length;j++) {
            const item=ranked[j];
            if (item.sd!==null && item.sd!==ranked[j-1]?.sd) rank=j+1;
            item.rank=item.sd===null?null:rank;
        }
        return ranked;
    }

    // Keep only one motif's cell scores in memory for either summary.
    async function eachMotif(library,signal,update,score,collect) {
        let last=performance.now();
        for (let i=0;i<library.motifs.length;i++) {
            signal.throwIfAborted();
            const yieldControl=async()=>{
                await update(i);
                signal.throwIfAborted();
                last=performance.now();
            };
            const rows=await score(library,i,signal,yieldControl);
            signal.throwIfAborted();
            collect(rows,i);
            if (performance.now()-last>25) await yieldControl();
        }
        signal.throwIfAborted();
    }

    function parseMotifGroups(text,cells) {
        const lines=text.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n').replace(/\n+$/,'').split('\n');
        if (lines.shift()!=='cell\tgroup') throw Error('Use a TSV with the header cell and group.');
        const positions=new Map(cells.map((id,i)=>[id,i])),seen=new Set(),sizes=new Map();
        const labels=Array(cells.length).fill('');
        for (const [i,line] of lines.entries()) {
            const parts=line.split('\t'),[id,name]=parts;
            if (parts.length!==2||!positions.has(id)||seen.has(id))
                throw Error('Check the cell ID and two columns on line '+(i+2)+'. Each library cell can appear once.');
            seen.add(id);
            if (name==='') continue;
            if (!/^[\p{L}\p{N}][\p{L}\p{N}\p{M} ._:+()/-]{0,99}$/u.test(name)||name!==name.trim())
                throw Error('Check the group on line '+(i+2)+'. Start with a letter or digit and use up to 100 characters.');
            labels[positions.get(id)]=name;
            sizes.set(name,(sizes.get(name)||0)+1);
        }
        if (sizes.size<2) throw Error('Assign cells to at least two groups. Leave unassigned cells blank.');
        return {labels,sizes,unassigned:labels.filter(s=>!s).length};
    }

    function groupMoments(rows,labels,a,b) {
        const left={total:0,n:0,mean:0,m2:0},right={...left},depthBands=new Map();
        for (let i=0;i<rows.length;i++) {
            const group=labels[i]===a?left:labels[i]===b?right:null;
            if (!group) continue;
            group.total++;
            const z=rows[i].z;
            if (z===null) continue;
            const delta=z-group.mean;
            group.mean+=delta/++group.n;
            group.m2+=delta*(z-group.mean);
            if (rows[i].depth>0) {
                const half=Math.floor(2*Math.log2(rows[i].depth));
                if (!depthBands.has(half)) depthBands.set(half,[0,0,0,0]);
                const band=depthBands.get(half),offset=group===left?0:2;
                band[offset]++;band[offset+1]+=z;
            }
        }
        const stat=g=>({total:g.total,n:g.n,mean:g.n?g.mean:null,sd:g.n>1?Math.sqrt(g.m2/(g.n-1)):null});
        return {depthBands,first:stat(left),second:stat(right),delta:left.n&&right.n?right.mean-left.mean:null};
    }

    // Retain sums and counts only. Adjacent half-octaves can be pooled without rescoring cells.
    function motifDepthCheck(row,resolution,minimum) {
        const bands=new Map();
        for (const [half,counts] of row.depthBands) {
            const id=resolution===2?half:Math.floor(half/2);
            if (!bands.has(id)) bands.set(id,[0,0,0,0]);
            const band=bands.get(id);
            for (let i=0;i<4;i++) band[i]+=counts[i];
        }
        let count=0,a=0,b=0,weight=0,total=0;
        for (const [na,sa,nb,sb] of bands.values()) {
            const w=Math.min(na,nb);
            if (w<minimum) continue;
            a+=na;b+=nb;count++;weight+=w;
            total+=w*(sb/nb-sa/na);
        }
        const delta=weight?total/weight:null;
        const state=delta===null?'Insufficient support':delta===0||row.delta===0?'Zero difference':
            Math.sign(delta)===Math.sign(row.delta)?'Same direction':'Direction changed';
        return {delta,state,count,a,b,weight};
    }

    const motifDepthHeader=['source','motif','group_a','group_b','bands_per_doubling','minimum_per_group',
            'raw_b_minus_a','weighted_b_minus_a','direction','shared_bands','included_a','included_b','total_weight'];
    function motifDepthTSV(data,source,checks,resolution,minimum) {
        const header=motifDepthHeader;
        const rows=data.results.map(r=>{
            const d=checks.get(r);
            return [source,r.name,data.a,data.b,resolution,minimum,r.delta,d.delta,d.state,d.count,d.a,d.b,d.weight]
                .map(x=>x===null?'NA':x).join('\t');
        });
        return [header.join('\t'),...rows].join('\n')+'\n';
    }

    async function compareMotifGroups(library,groups,a,b,signal,update,score=motifScores) {
        if (!a||!b||a===b||!groups.sizes.has(a)||!groups.sizes.has(b)||groups.labels.length!==library.cells.length)
            throw Error('Choose two different cell groups in this library.');
        const results=[];
        await eachMotif(library,signal,update,score,(rows,index)=>{
            results.push({name:library.motifs[index],index,hits:library.hits[index].length,
                ...groupMoments(rows,groups.labels,a,b)});
        });
        const magnitude=r=>r.delta===null?-1:Math.abs(r.delta);
        results.sort((x,y)=>magnitude(y)-magnitude(x)||x.index-y.index);
        return {a,b,unassigned:groups.unassigned,draws:library.draws,cells:library.cells.length,results};
    }

    function motifGroupsTSV(data,source) {
        const header=['source','motif','matching_peaks','background_draws','library_cells','unassigned_cells',
            'group_a','cells_a','scored_a','mean_z_a','sd_z_a','group_b','cells_b','scored_b','mean_z_b','sd_z_b','mean_z_b_minus_a'];
        const fields=g=>[g.total,g.n,g.mean,g.sd];
        const rows=data.results.map(r=>[source,r.name,r.hits,data.draws,data.cells,data.unassigned,
            data.a,...fields(r.first),data.b,...fields(r.second),r.delta].map(x=>x===null?'NA':x).join('\t'));
        return [header.join('\t'),...rows].join('\n')+'\n';
    }

    function compareMotifRanks(reference,current) {
        if (reference.origin!==current.origin)
            throw Error('Use two local libraries or two synthetic examples.');
        if (reference.draws!==current.draws)
            throw Error('Use the same number of background draws in both libraries.');
        const a=new Map(reference.rows.map(row=>[row.name,row]));
        const b=new Map(current.rows.map(row=>[row.name,row]));
        const rows=[];
        for (const name of new Set([...a.keys(),...b.keys()])) {
            const first=a.get(name),second=b.get(name);
            const state=!first?'Current only':!second?'Reference only':
                first.sd===null||second.sd===null?'Insufficient scores':'Comparable';
            const delta=state==='Comparable'?second.sd-first.sd:null;
            rows.push({name,first,second,state,delta});
        }
        return rows.sort((x,y)=>Number(x.delta===null)-Number(y.delta===null)||
            Math.abs(y.delta)-Math.abs(x.delta)||(x.name<y.name?-1:x.name>y.name?1:0));
    }

    function motifComparisonTSV(rows,origin,draws) {
        const fields=r=>r?[r.sd,r.rank,r.mean,r.n,r.missing,r.hits].map(x=>x===null?'NA':x):Array(6).fill('Absent');
        const names=['sd_z','rank','mean_z','scored_cells','unscored_cells','matching_peaks'];
        const header=['source','motif','status','current_minus_reference_sd_z','background_draws',
            ...['reference','current'].flatMap(prefix=>names.map(name=>prefix+'_'+name))];
        const lines=[header.join('\t')];
        for (const r of rows) lines.push([origin,r.name,r.state,r.delta??'NA',draws,
            ...fields(r.first),...fields(r.second)].join('\t'));
        return lines.join('\n')+'\n';
    }

    function motifExample(second=false) {
        // Fixed artificial counts, incidence and draws for learning the file format.
        const cells=Array.from({length:36},(_,j)=>'Cell'+String(j+1).padStart(2,'0'));
        const rows=['cells\t'+cells.join('\t'),'motifs\tDemo-A\tDemo-B\tDemo-C','index\tpeak\tmotifs\tbackground\tfragments'];
        let seed=second?2349:1771;
        function draw(n) {
            seed=(Math.imul(seed,1664525)+1013904223)>>>0;
            return Math.floor(n*seed/4294967296);
        }
        for (let p=1;p<=64;p++) {
            const fragments=[];
            const hits=[p<=16?1:0,p>16&&p<=32?2:0,p%5===0?3:0].filter(Boolean);
            for (let c=1;c<=36;c++) {
                const n=c===36 ? Number(p===1) : draw(5)+(c<9&&p<=16?2:0)+(c>=18&&p>16&&p<=32?2:0);
                if (n>0) fragments.push(c+':'+n);
            }
            const bg=Array.from({length:50},()=>draw(64)+1);
            rows.push([p,'Peak'+p,hits.join(',')||'-',bg.join(','),fragments.join(',')].join('\t'));
        }
        return rows.join('\n')+'\n';
    }

    function motifWriter() {
        return String.raw`# Run in R with Matrix installed. Use one QC-filtered library.
# counts = peaks x cells, nonnegative fragment assignments
# matches = peaks x motifs, logical or 0/1 incidence
# background = peaks x draws from chromVAR::getBackgroundPeaks(counts)
# All rows and background indices refer to the same ordered peak set.
# Example: write_motif_input(counts, matches, background, "library.tsv")
write_motif_input <- function(counts, matches, background, path) {
  ids <- function(x) !is.null(x) && !anyNA(x) && !anyDuplicated(x) &&
    all(grepl("^[a-zA-Z0-9][a-zA-Z0-9._:+-]{0,149}$", x))
  n <- nrow(counts)
  stopifnot(!file.exists(path), n >= 2, n <= 300000, ncol(counts) >= 2,
            ncol(counts) <= 20000, ncol(matches) >= 1, ncol(matches) <= 5000,
            ids(rownames(counts)), ids(colnames(counts)), ids(colnames(matches)),
            identical(rownames(counts), rownames(matches)),
            nrow(background) == n, ncol(background) >= 2, ncol(background) <= 100,
            is.null(rownames(background)) || identical(rownames(counts), rownames(background)),
            all(is.finite(background)), all(background == floor(background)),
            all(background >= 1 & background <= n))
  rows <- function(x) {
    mat <- Matrix::Matrix(x, sparse = TRUE)
    methods::as(Matrix::drop0(Matrix::t(mat) * 1.0), "dgCMatrix")
  }
  a <- rows(counts)
  b <- rows(matches)
  stopifnot(all(is.finite(a@x)), all(a@x == floor(a@x)), all(a@x > 0 & a@x <= 2147483647),
            all(diff(a@p) > 0), all(Matrix::rowSums(a) > 0), all(b@x == 1),
            all(Matrix::rowSums(b) >= 2), sum(a@x) <= 2^53 - 1)
  f <- file(path, "wt")
  on.exit(close(f))
  emit <- function(...) writeLines(paste(..., sep = "\t"), f)
  emit("cells", paste(colnames(counts), collapse = "\t"))
  emit("motifs", paste(colnames(matches), collapse = "\t"))
  emit("index", "peak", "motifs", "background", "fragments")
  for (i in seq_len(n)) {
    ix <- (a@p[i] + 1L):a@p[i+1L]
    hits <- if (b@p[i] == b@p[i+1L]) "-" else
      paste(b@i[(b@p[i]+1L):b@p[i+1L]] + 1L, collapse = ",")
    emit(i, rownames(counts)[i], hits, paste(as.integer(background[i,]), collapse = ","),
         paste(a@i[ix]+1L, as.integer(a@x[ix]), sep = ":", collapse = ","))
  }
  invisible(path)
}
`;
    }

    function motifCalculator(host) {
        const card=node('article',null,'atac-card atac-cicero atac-motif-local');
        const note=s=>node('p',s,'atac-note');
        const controls=()=>node('div',null,'atac-controls');
        const button=text=>{const b=node('button',text);b.type='button';return b;};
        const field=(name,el)=>{const label=node('label',name);label.append(el);return label;};
        const save=(name,content)=>{
            const href=URL.createObjectURL(new Blob([content],{type:'text/plain;charset=utf-8'}));
            const a=link('Download',href);a.download=name;a.click();
            setTimeout(()=>URL.revokeObjectURL(href),30000);
        };
        const input=node('input');input.type='file';input.accept='.tsv,.txt';
        const load=button('Calculate'),demo=button('Try synthetic example'),clear=button('Clear');
        const template=button('Download example TSV'),writer=button('Download R helper');
        const source=controls(),tools=controls(),help=node('details');
        source.append(field('Fragment library',input),load,demo,clear);
        tools.append(template,writer);
        help.append(node('summary','Prepare a library in R'),
            note('Use one quality-filtered library. Supply peak-by-cell fragment counts, a peak-by-motif match matrix and matched background peak indices from getBackgroundPeaks. Keep all three in the same peak order.'),
            note('Run write_motif_input(counts, matches, background, "library.tsv") after sourcing the R helper. Use unique identifiers beginning with a letter or digit. Keep motifs with at least two matching peaks.'),
            note('Use up to 20,000 cells, 300,000 peaks, 5,000 motifs and 2–100 draws. The TSV limit is 256 MiB. The calculator cannot check whether the supplied backgrounds match GC content and accessibility.'),tools);
        template.onclick=()=>save('chromvar-example.tsv',motifExample());
        writer.onclick=()=>save('write_motif_input.R',motifWriter());
        const message=status(''), progress=node('progress');
        progress.setAttribute('aria-label','Reading library');progress.max=1;progress.hidden=true;
        const selection=controls(),motifs=node('select'),results=node('div');
        selection.append(field('Motif',motifs));
        selection.hidden=results.hidden=true;
        const rankButton=button('Rank all motifs'),rankProgress=node('progress'),rankStatus=status('');
        const ranking=node('section',null,'motif-ranking'),rankList=node('div');
        const rankTools=controls(),find=node('input'),exportRanks=button('Export all motifs');
        const back=button('Previous motifs'),more=button('Next motifs'),rankPage=status(''),pages=controls();
        rankProgress.setAttribute('aria-label','Motifs processed');
        rankProgress.hidden=ranking.hidden=true;
        selection.append(rankButton);
        find.type='search';find.maxLength=150;find.placeholder='Motif ID';
        rankTools.append(field('Find motif',find),exportRanks);
        pages.append(back,more,rankPage);
        ranking.setAttribute('aria-label','Motif variability');
        ranking.append(node('h4','Motif variability'),
            note('Ranked by the sample standard deviation of Z-scores across scored cells. Larger values indicate more variation within this library. At least two scored cells are needed. Choose a motif to see its cells below. Save this ranking as a reference to compare a second library.'),
            rankTools,rankList,pages);
        let batch,ranked=[],start=0;
        const keep=button('Save as reference'),drop=button('Remove reference'),second=button('Try second example');
        const pair=node('section',null,'motif-pair'),pairTools=controls(),pairMessage=status('');
        const difference=node('section',null,'motif-difference'),comparisonList=node('div');
        const needle=node('input'),exportPair=button('Export comparison TSV'),pairSearch=controls();
        const previousPair=button('Previous comparisons'),nextPair=button('Next comparisons');
        const pairPage=status(''),pairPages=controls(),referenceLabel=note('');
        let reference,comparison=[],pairOffset=0,libraryName='',sourceKind='';
        pair.hidden=difference.hidden=true;
        pair.setAttribute('aria-label','Library comparison');
        pairTools.append(second,drop);
        pair.append(node('h4','Compare motif variability'),referenceLabel,pairTools,pairMessage,difference);
        needle.type='search';needle.maxLength=150;needle.placeholder='Motif ID';
        pairSearch.append(field('Find comparison',needle),exportPair);
        pairPages.append(previousPair,nextPair,pairPage);
        difference.append(note('Change is current SD minus reference SD. Rows with both scores are ordered by absolute change. Only exact motif IDs are matched. Confirm the same motif definitions, assembly and preparation in both libraries. These descriptive differences do not test a group effect.'),
            pairSearch,comparisonList,pairPages);
        rankTools.append(keep);
        function drawPairs() {
            const term=needle.value.trim().toLowerCase();
            const filtered=comparison.filter(r=>r.name.toLowerCase().includes(term));
            comparisonList.replaceChildren();
            const max=comparison.reduce((n,r)=>Math.max(n,r.first?.sd||0,r.second?.sd||0),0)||1;
            for (const r of filtered.slice(pairOffset,pairOffset+8)) {
                const item=node('div',null,'motif-comparison-row');
                const value=r.delta===null?r.state:(r.delta>0?'+':'')+r.delta.toPrecision(4)+' SD';
                item.append(node('span',r.name),node('span',value));
                for (const [label,stat] of [['Reference',r.first],['Current',r.second]]) {
                    const line=node('div'),track=node('span',null,'motif-track'),bar=node('span');
                    const text=!stat?'Absent':stat.sd===null?'Unscored':stat.sd.toPrecision(4);
                    bar.style.width=100*(stat?.sd||0)/max+'%';
                    track.append(bar);
                    line.append(node('span',label),track,node('span',text));
                    item.append(line);
                }
                comparisonList.append(item);
            }
            previousPair.disabled=!pairOffset;nextPair.disabled=pairOffset+8>=filtered.length;
            pairPage.textContent=filtered.length?(pairOffset+1)+'–'+Math.min(pairOffset+8,filtered.length)+' of '+filtered.length+' motifs':'No matching motifs.';
        }
        needle.oninput=()=>{pairOffset=0;drawPairs();};
        previousPair.onclick=()=>{pairOffset-=8;drawPairs();};
        nextPair.onclick=()=>{pairOffset+=8;drawPairs();};
        function updatePair() {
            comparison=[];pairOffset=0;needle.value='';
            comparisonList.replaceChildren();difference.hidden=true;
            pair.hidden=!reference;second.hidden=reference?.origin!=='synthetic';
            keep.textContent=reference?'Replace reference':'Save as reference';
            referenceLabel.textContent=pairMessage.textContent='';
            if (!reference) return;
            referenceLabel.textContent='Reference · '+reference.name+' · '+reference.rows.length+' motifs · '+reference.cells+' cells';
            if (!ranked.length || ranked===reference.rows) {
                pairMessage.textContent=(libraryName && !ranked.length?'Choose Rank all motifs to compare this library.':'Load a second library and choose Rank all motifs.')+
                    ' The reference summary stays in this tab until you clear it.';
                return;
            }
            try {
                comparison=compareMotifRanks(reference,{origin:sourceKind,draws:library.draws,rows:ranked});
            } catch (e) {
                pairMessage.textContent=e.message;
                return;
            }
            const matched=comparison.filter(r=>r.delta!==null).length;
            pairMessage.textContent='Current · '+libraryName+' · '+library.cells.length+' cells · '+matched+' of '+comparison.length+' motifs comparable.';
            if (comparison.every(r=>r.first&&r.second&&r.first.sd===r.second.sd&&r.first.mean===r.second.mean&&r.first.n===r.second.n))
                pairMessage.textContent+=' These summaries are identical. Check that you selected two distinct libraries.';
            difference.hidden=false;
            drawPairs();
        }
        keep.onclick=()=>{
            reference={rows:ranked,name:libraryName,origin:sourceKind,draws:library.draws,cells:library.cells.length};
            updatePair();
        };
        drop.onclick=()=>{reference=null;updatePair();};
        second.onclick=()=>{input.value='';calculate(new Blob([motifExample(true)]),'B');};
        exportPair.onclick=async()=>{
            const snapshot=comparison;
            const finish=window.MultiSAIDLoading?.start('Preparing motif comparison…');
            try {
                await new Promise(resolve=>setTimeout(resolve,0));
                if (comparison!==snapshot||!snapshot.length) return;
                save('chromvar-comparison-'+sourceKind+'.tsv',motifComparisonTSV(snapshot,sourceKind,library.draws));
            } finally {finish?.();}
        };
        function resetRanks() {
            batch?.abort();batch=null;ranked=[];start=0;
            rankStatus.textContent=find.value='';
            rankProgress.hidden=ranking.hidden=true;
            rankList.replaceChildren();rankButton.textContent='Rank all motifs';
            updatePair();
        }
        function renderRanks() {
            const term=find.value.trim().toLowerCase();
            const filtered=ranked.filter(r=>r.name.toLowerCase().includes(term));
            const max=ranked[0]?.sd||1;
            rankList.replaceChildren();
            for (const row of filtered.slice(start,start+8)) {
                const item=button('');
                item.className='motif-rank';
                item.setAttribute('aria-pressed',String(motifs.selectedIndex===row.index));
                const title=node('span',row.name),value=node('span',row.sd===null?'SD unavailable':'SD '+row.sd.toPrecision(4));
                const track=node('span',null,'motif-track'),bar=node('span');
                bar.style.width=100*(row.sd??0)/max+'%';
                track.append(bar);
                item.append(node('span',row.rank===null?'—':'#'+row.rank),title,value,track,
                    node('span',row.n+' of '+library.cells.length+' cells'));
                item.onclick=()=>{
                    motifs.selectedIndex=row.index;
                    motifs.dispatchEvent(new Event('change'));
                };
                rankList.append(item);
            }
            back.disabled=!start;more.disabled=start+8>=filtered.length;
            rankPage.textContent=filtered.length?(start+1)+'–'+Math.min(start+8,filtered.length)+' of '+filtered.length+' motifs':'No matching motifs.';
        }
        find.oninput=()=>{start=0;renderRanks();};
        back.onclick=()=>{start-=8;renderRanks();};
        more.onclick=()=>{start+=8;renderRanks();};
        rankButton.onclick=async()=>{
            if (ranked.length) {
                ranking.hidden=!ranking.hidden;
                rankButton.textContent=ranking.hidden?'Show ranking':'Hide ranking';
                return;
            }
            if (batch) {
                batch.abort();
                rankStatus.textContent='Ranking cancelled. Your cell results are still available.';
                return;
            }
            const current=batch=new AbortController(),active=current.signal;
            const finish=window.MultiSAIDLoading?.start('Ranking motif variability…',{signal:active});
            rankButton.textContent='Cancel ranking';
            rankProgress.max=library.motifs.length;rankProgress.value=0;rankProgress.hidden=false;
            rankStatus.textContent='Calculating variability across all cells…';
            const update=i=>new Promise(resolve=>{
                rankProgress.value=i;
                setTimeout(resolve,0);
            });
            try {
                await update(0);
                active.throwIfAborted();
                const complete=await rankMotifs(library,active,update);
                active.throwIfAborted();
                ranked=complete;
                updatePair();
                renderRanks();
                ranking.hidden=false;
                rankStatus.textContent=ranked.filter(r=>r.sd!==null).length+' of '+ranked.length+' motifs ranked.';
            } catch (e) {
                if (!active.aborted) rankStatus.textContent='Ranking failed. '+e.message;
            } finally {
                if (batch===current) {
                    batch=null;rankProgress.hidden=true;
                    rankButton.textContent=ranked.length?'Hide ranking':'Rank all motifs';
                }
                finish?.();
            }
        };
        exportRanks.onclick=async()=>{
            if (!ranked.length) return;
            const snapshot=ranked;
            const finish=window.MultiSAIDLoading?.start('Preparing motif ranking…');
            try {
                await new Promise(resolve=>setTimeout(resolve,0));
                if (ranked!==snapshot) return;
                const text=['source\tmotif\trank\tvariability_sd_z\tmean_z\tscored_cells\tunscored_cells\tmatching_peaks\tbackground_draws'];
                for (const r of ranked) text.push([origin,r.name,r.rank,r.sd,r.mean,r.n,r.missing,r.hits,library.draws]
                    .map(v=>v===null?'NA':v).join('\t'));
                save('chromvar-variability-'+origin+'.tsv',text.join('\n')+'\n');
            } finally {finish?.();}
        };
        const groupsButton=button('Compare cell groups'),groupsPanel=node('section',null,'motif-groups');
        groupsButton.setAttribute('aria-expanded','false');
        groupsPanel.setAttribute('aria-label','Cell group comparison');
        groupsPanel.hidden=true;
        selection.append(groupsButton);
        const groupFile=node('input'),groupInput=controls(),groupExample=button('Try example groups');
        const groupTemplate=button('Download cell list'),groupInfo=status(''),groupChoice=controls();
        const first=node('select'),secondGroup=node('select'),runGroups=button('Compare all motifs');
        const groupStatus=status(''),groupProgress=node('progress'),groupOutput=node('div');
        const groupSearch=node('input'),groupExport=button('Export group TSV'),groupRows=node('div');
        const groupFind=controls(),groupPages=controls(),groupPage=status('');
        const prevGroup=button('Previous differences'),nextGroup=button('Next differences');
        let groupTask,assignments,contrast,groupOffset=0;
        groupProgress.setAttribute('aria-label','Group comparison progress');
        groupFile.type='file';groupFile.accept='.txt,.tsv';
        groupInput.append(field('Cell groups TSV',groupFile),groupTemplate,groupExample);
        groupChoice.append(field('Group A',first),field('Group B',secondGroup),runGroups);
        groupSearch.type='search';groupSearch.placeholder='Motif ID';
        const depthButton=button('Check depth sensitivity'),depthPanel=node('div'),depthControls=controls();
        const resolution=node('select'),minimum=node('select'),direction=node('select');
        const depthExport=button('Export depth TSV'),depthStatus=status('');
        let checks=null;
        resolution.add(new Option('2× depth','1'));resolution.add(new Option('√2× depth','2'));
        for (const n of [5,10,20]) minimum.add(new Option(String(n),String(n)));
        minimum.value='10';
        direction.add(new Option('All motifs',''));
        for (const t of ['Direction changed','Same direction','Zero difference','Insufficient support'])
            direction.add(new Option(t,t));
        depthControls.append(field('Band width',resolution),field('Minimum per group per band',minimum),
            field('Depth result',direction),depthExport);
        depthPanel.append(note('Compare cells with similar fragment counts. Each shared depth band contributes its mean Z difference, weighted by the smaller scored group count in that band. Bands below the minimum in either group are excluded.'),
            depthControls,depthStatus,note('Bars share a scale. Small differences near zero can change sign. This is a sensitivity check, not a significance test. The depth TSV includes all motifs.'),
            link('Compare depth exports across donors','#motif-donors'));
        function resetDepth() {
            checks=null;depthPanel.hidden=true;
            depthButton.setAttribute('aria-expanded','false');
            depthButton.textContent='Check depth sensitivity';
            direction.value='';depthStatus.textContent='';
        }
        function updateDepth() {
            checks=new Map();
            let changed=0,supported=0;
            for (const row of contrast.results) {
                const d=motifDepthCheck(row,+resolution.value,+minimum.value);
                checks.set(row,d);
                if (d.delta!==null) supported++;
                if (d.state==='Direction changed') changed++;
            }
            depthStatus.textContent=supported+' of '+checks.size+' motifs have shared depth support. '+
                (supported?changed+' changed direction.':'No band meets the minimum in both groups.');
            groupOffset=0;drawGroups();
        }
        depthButton.onclick=()=>{
            if (checks) {resetDepth();groupOffset=0;drawGroups();return;}
            depthPanel.hidden=false;
            depthButton.setAttribute('aria-expanded','true');
            depthButton.textContent='Hide depth check';
            updateDepth();
        };
        resolution.onchange=minimum.onchange=updateDepth;
        direction.onchange=()=>{groupOffset=0;drawGroups();};
        depthExport.onclick=()=>{
            const current=checks;
            groupDownload('chromvar-depth-'+sourceKind+'.tsv',
                ()=>motifDepthTSV(contrast,sourceKind,current,resolution.value,minimum.value),()=>checks===current);
        };
        groupFind.append(field('Find group result',groupSearch),groupExport,depthButton);
        groupPages.append(prevGroup,nextGroup,groupPage);
        groupOutput.append(note('Mean Z difference (B − A). Bars extend toward the group with higher mean Z. Counts show scored cells out of all assigned cells. Select a motif to inspect its cell scores below.'),
            groupFind,depthPanel,groupRows,groupPages);
        groupsPanel.append(node('h4','Cell group comparison'),
            note('Use a tab-separated file with columns cell and group. Match cell IDs exactly. Omit unassigned cells or leave the group blank. All cells keep their original library background. These descriptive differences do not establish a group effect.'),
            groupInput,groupInfo,groupChoice,groupProgress,groupStatus,groupOutput);
        function clearContrast() {
            resetDepth();
            groupTask?.abort();groupTask=null;contrast=null;groupOffset=0;
            groupSearch.value=groupStatus.textContent='';
            groupRows.replaceChildren();
            groupProgress.hidden=groupOutput.hidden=true;
            runGroups.textContent='Compare all motifs';
        }
        function resetGroups() {
            clearContrast();
            assignments=null;
            first.replaceChildren();secondGroup.replaceChildren();
            groupChoice.hidden=true;
            groupInfo.textContent='';
        }
        groupsButton.onclick=()=>{
            groupsPanel.hidden=!groupsPanel.hidden;
            groupsButton.setAttribute('aria-expanded',String(!groupsPanel.hidden));
            if (groupsPanel.hidden) {
                if (groupTask) {resetGroups();groupFile.value='';}
            } else {
                groupExample.hidden=sourceKind!=='synthetic';
                selection.after(groupsPanel);
            }
        };
        const waitGroup=()=>new Promise(resolve=>setTimeout(resolve,0));
        async function groupDownload(name,content,valid=()=>true) {
            const snapshot=library,output=contrast;
            const finish=window.MultiSAIDLoading?.start('Preparing group file…');
            try {
                await waitGroup();
                if (snapshot===library&&output===contrast&&valid()) save(name,content());
            } finally {finish?.();}
        }
        groupTemplate.onclick=()=>groupDownload('chromvar-cells.tsv',
            ()=>'cell\tgroup\n'+library.cells.map(id=>id+'\t').join('\n')+'\n');
        groupExport.onclick=()=>groupDownload('chromvar-groups-'+sourceKind+'.tsv',()=>motifGroupsTSV(contrast,sourceKind));
        async function loadGroups(file) {
            resetGroups();
            if (!file) return;
            const job=groupTask=new AbortController(),active=job.signal;
            const finish=window.MultiSAIDLoading?.start('Checking cell labels…',{signal:active});
            try {
                if (file.size>8*1024*1024) throw Error('Use a cell group TSV up to 8 MiB.');
                const text=await file.text();
                active.throwIfAborted();
                assignments=parseMotifGroups(text,library.cells);
                for (const select of [first,secondGroup]) {
                    const options=document.createDocumentFragment();
                    for (const [name,n] of assignments.sizes) options.append(new Option(name+' ('+n+')',name));
                    select.append(options);
                }
                secondGroup.selectedIndex=1;
                groupInfo.textContent=assignments.sizes.size+' groups · '+assignments.unassigned+' unassigned cells excluded';
                groupChoice.hidden=false;
            } catch (e) {
                if (!active.aborted) groupInfo.textContent=e.message;
            } finally {
                if (groupTask===job) groupTask=null;
                finish?.();
            }
        }
        groupFile.onchange=()=>loadGroups(groupFile.files[0]);
        groupExample.onclick=()=>{
            groupFile.value='';
            const text='cell\tgroup\n'+library.cells.map((id,i)=>id+'\t'+(i<18?'Early':'Late')).join('\n');
            loadGroups(new Blob([text]));
        };
        first.onchange=secondGroup.onchange=clearContrast;
        function drawGroups() {
            const q=groupSearch.value.trim().toLowerCase();
            const list=contrast.results.filter(r=>r.name.toLowerCase().includes(q)&&
                (!checks||!direction.value||checks.get(r).state===direction.value));
            let max=Math.abs(contrast.results[0].delta);
            if (checks) for (const d of checks.values()) max=Math.max(max,Math.abs(d.delta));
            const fmt=v=>v===null?'NA':v.toPrecision(4);
            const signed=v=>v===null?'Unavailable':(v>0?'+':'')+fmt(v);
            function scale(value) {
                const track=node('span',null,'group-scale'),bar=node('span');
                const width=50*Math.abs(value||0)/(max||1);
                bar.style.width=width+'%';
                bar.style.left=(value<0?50-width:50)+'%';
                track.append(bar);
                return track;
            }
            groupRows.replaceChildren();
            for (const r of list.slice(groupOffset,groupOffset+8)) {
                const row=button('');
                row.className='motif-group-row';
                const detail=(label,s)=>label+' '+fmt(s.mean)+' ('+s.n+'/'+s.total+')';
                row.append(node('span',r.name),node('span',(checks?'Raw ':'')+signed(r.delta)),
                    scale(r.delta),node('span',detail('A',r.first)+' · '+detail('B',r.second)));
                if (checks) {
                    const d=checks.get(r);
                    row.append(node('span',d.state,'depth-state'),node('span','Weighted '+signed(d.delta)),
                        scale(d.delta),node('span',d.count+' shared band'+(d.count===1?'':'s')+' · A '+d.a+' · B '+d.b));
                }
                row.onclick=()=>{motifs.selectedIndex=r.index;motifs.dispatchEvent(new Event('change'));};
                groupRows.append(row);
            }
            prevGroup.disabled=!groupOffset;nextGroup.disabled=groupOffset+8>=list.length;
            groupPage.textContent=list.length?(groupOffset+1)+'–'+Math.min(groupOffset+8,list.length)+' of '+list.length+' motifs':'No matching motifs.';
        }
        groupSearch.oninput=()=>{groupOffset=0;drawGroups();};
        prevGroup.onclick=()=>{groupOffset-=8;drawGroups();};
        nextGroup.onclick=()=>{groupOffset+=8;drawGroups();};
        runGroups.onclick=async()=>{
            if (groupTask) {clearContrast();groupStatus.textContent='Comparison cancelled.';return;}
            clearContrast();
            const job=groupTask=new AbortController(),active=job.signal;
            const finish=window.MultiSAIDLoading?.start('Comparing cell groups…',{signal:active});
            runGroups.textContent='Cancel comparison';
            groupProgress.max=library.motifs.length;groupProgress.value=0;groupProgress.hidden=false;
            try {
                await waitGroup();
                active.throwIfAborted();
                const data=await compareMotifGroups(library,assignments,first.value,secondGroup.value,active,
                    i=>{groupProgress.value=i;return waitGroup();});
                active.throwIfAborted();
                contrast=data;
                groupStatus.textContent=data.results.filter(r=>r.delta!==null).length+' of '+data.results.length+
                    ' motifs scored in both groups. '+(data.cells-data.results[0].first.total-data.results[0].second.total)+' cells outside this comparison.';
                drawGroups();groupOutput.hidden=false;
            } catch (e) {
                if (!active.aborted) groupStatus.textContent=e.message;
            } finally {
                if (groupTask===job) {
                    groupTask=null;groupProgress.hidden=true;
                    runGroups.textContent='Compare all motifs';
                }
                finish?.();
            }
        };
        const summary=note(''),plot=node('figure',null,'motif-distribution'),filters=controls();
        const query=node('input');query.type='search';query.placeholder='Cell ID';query.maxLength=150;
        const view=node('select');
        for (const [v,t] of [['all','All cells'],['positive','Positive Z'],['negative','Negative Z'],['zero','Zero Z'],['na','Unscored']])
            view.add(new Option(t,v));
        const order=node('select');
        for (const [v,t] of [['input','File order'],['high','Highest Z first'],['low','Lowest Z first']]) order.add(new Option(t,v));
        const download=button('Export filtered TSV');
        filters.append(field('Find cell',query),field('Scores',view),field('Sort by',order),download);
        const grid=node('div',null,'atac-grid'),pager=controls(),prev=button('Previous'),next=button('Next'),tally=status('');
        grid.tabIndex=0;grid.setAttribute('role','region');grid.setAttribute('aria-label','Cell deviations');
        pager.append(prev,next,tally);
        results.append(summary,plot,filters,grid,pager,
            note('Deviation subtracts the average background deviation from the observed relative deviation. Z divides this difference by the background sample standard deviation. Expected counts below 1 or constant backgrounds leave Z unscored.'));
        card.append(node('h3','Calculate motif deviations'),
            note('Measure how accessible motif-bearing peaks are in each cell, relative to matched backgrounds. This measures accessibility and cannot establish transcription factor binding.'),
            note('Your library stays on this device.'+(standalone?'':' No data from the displayed sample enter the calculation.')),
            source,help,progress,message,selection,rankProgress,rankStatus,pair,ranking,results);
        host.append(card);

        let task, library, rows=[], visible=[], offset=0, origin='', resultName='';
        function reset() {
            libraryName=sourceKind='';
            resetGroups();groupFile.value='';
            groupsPanel.remove();groupsPanel.hidden=true;
            groupsButton.setAttribute('aria-expanded','false');
            resetRanks();
            task?.abort();task=null;library=null;rows=[];visible=[];offset=0;origin='';resultName='';
            progress.hidden=selection.hidden=results.hidden=true;
            query.value='';view.value='all';order.value='input';
            for (const el of [motifs,grid,plot,summary,message,tally]) el.replaceChildren();
        }
        function drawDistribution(values) {
            plot.replaceChildren();
            if (!values.length) return;
            const bound=Math.max(1,Math.ceil(Math.max(...values.map(Math.abs))));
            const counts=Array(24).fill(0);
            for (const z of values) counts[Math.min(23,Math.floor((z+bound)/bound*12))]++;
            const maximum=Math.max(...counts);
            const title='Z-score distribution across all scored cells';
            plot.append(node('figcaption',title+' · tallest bar '+maximum+(maximum===1?' cell':' cells')));
            const chart=node('div',null,'motif-bars');
            chart.setAttribute('role','img');
            chart.setAttribute('aria-label',title+'. '+values.filter(x=>x<0).length+' negative, '+
                values.filter(x=>x>0).length+' positive, '+values.filter(x=>x===0).length+' at zero.');
            for (let i=0;i<counts.length;i++) {
                const bar=node('span');
                bar.style.height=100*counts[i]/maximum+'%';
                const edge=j=>((j-12)*bound/12).toFixed(2);
                bar.title=edge(i)+' to '+edge(i+1)+' · '+counts[i]+' cells';
                chart.append(bar);
            }
            const axis=node('div',null,'motif-axis');
            for (const text of ['−'+bound,'0','+'+bound]) axis.append(node('span',text));
            plot.append(chart,axis);
        }
        const columns=['Cell','Z-score','Deviation','Observed','Expected','Depth','Status'];
        const fields=row=>[row.cell,row.z,row.deviation,row.observed,row.expected,row.depth,row.reason];
        function showPage() {
            const table=node('table'),header=table.createTHead().insertRow(),body=table.createTBody();
            for (const label of columns) {
                const th=node('th',label);th.scope='col';header.append(th);
            }
            for (const row of visible.slice(offset,offset+20)) {
                const tr=body.insertRow();
                for (const val of fields(row)) tr.insertCell().textContent=val===null?'NA':
                    typeof val==='number' && !Number.isInteger(val)?number.format(val):String(val);
            }
            grid.replaceChildren(table);grid.scrollTop=0;
            prev.disabled=!offset;next.disabled=offset+20>=visible.length;download.disabled=!visible.length;
            tally.textContent=visible.length?(offset+1)+'–'+Math.min(visible.length,offset+20)+' of '+visible.length+' cells':'No matching cells.';
        }
        function filter() {
            offset=0;
            const term=query.value.trim().toLowerCase();
            visible=rows.filter(r=>r.cell.toLowerCase().includes(term) &&
                (view.value==='all'||view.value===(r.z===null?'na':r.z>0?'positive':r.z<0?'negative':'zero')));
            if (order.value!=='input') visible.sort((a,b)=>{
                if (a.z===null || b.z===null) return Number(a.z===null)-Number(b.z===null);
                return order.value==='high'?b.z-a.z:a.z-b.z;
            });
            showPage();
        }
        for (const control of [view,query,order]) control.oninput=filter;
        prev.onclick=()=>{offset-=20;showPage();};
        next.onclick=()=>{offset+=20;showPage();};
        download.onclick=()=>{
            if (!visible.length) return;
            const finish=window.MultiSAIDLoading?.start('Preparing motif results…',{signal:task.signal});
            const active=task.signal;
            const selected=visible;
            setTimeout(()=>{
                try {
                    if (active.aborted) return;
                    const lines=['source\tmotif\tbackground_draws\tmatching_peaks\tcell\tz_score\tdeviation\tobserved\texpected\tdepth\tstatus'];
                    for (const row of selected)
                        lines.push([origin,resultName,library.draws,library.hits[motifs.selectedIndex].length,...fields(row)]
                            .map(v=>v===null?'NA':v).join('\t'));
                    save('chromvar-'+origin+'.tsv',lines.join('\n')+'\n');
                } finally {finish?.();}
            },0);
        };
        async function calculate(file, example=false) {
            if (file) reset();
            else if (!library) return;
            task?.abort();
            task=new AbortController();
            const active=task.signal;
            const finish=window.MultiSAIDLoading?.start('Calculating motif deviations…',{signal:active});
            results.hidden=true;
            const pause=()=>new Promise(resolve=>setTimeout(resolve,0));
            try {
                if (file) {
                    origin=example?'synthetic':'local';
                    sourceKind=origin;
                    libraryName=example?'Synthetic example '+example:file.name;
                    if (!example && file.size<=65536) {
                        const text=(await file.text()).replaceAll('\r\n','\n').trim();
                        active.throwIfAborted();
                        if (text===motifExample().trim()||text===motifExample(true).trim()) sourceKind='synthetic';
                    }
                    progress.value=0;progress.hidden=false;
                    message.textContent='Reading fragment counts and matched backgrounds…';
                    const parsed=await readMotifLibrary(file,active,f=>{progress.value=f;});
                    active.throwIfAborted();
                    library=parsed;
                    updatePair();
                    progress.hidden=true;
                    motifs.replaceChildren(...library.motifs.map((name,i)=>new Option(name,String(i))));
                    selection.hidden=false;
                }
                const index=motifs.selectedIndex;
                const label=(origin==='synthetic'?libraryName:'Local library')+' · '+
                    library.peaks.length.toLocaleString('en-US')+' peaks · '+library.cells.length.toLocaleString('en-US')+
                    ' cells · '+library.motifs.length.toLocaleString('en-US')+' motifs · '+library.draws+' background draws';
                message.textContent=label;
                await pause();
                active.throwIfAborted();
                const calculated=await motifScores(library,index,active,pause);
                active.throwIfAborted();
                rows=calculated;
                resultName=library.motifs[index];
                const scored=rows.filter(r=>r.z!==null).map(r=>r.z);
                summary.textContent=resultName+' · '+library.hits[index].length+' matching peaks · '+
                    scored.length+' scored cells · '+(rows.length-scored.length)+' unscored';
                drawDistribution(scored);
                filter();
                results.hidden=false;
            } catch (error) {
                if (!active.aborted) {
                    progress.hidden=true;
                    message.textContent='Calculation failed. '+error.message;
                }
            } finally {finish?.();}
        }
        input.onchange=reset;
        load.onclick=()=>{
            if (!input.files[0]) {reset();message.textContent='Choose a fragment library TSV first.';return;}
            calculate(input.files[0]);
        };
        motifs.onchange=()=>{
            for (const item of rankList.children)
                item.setAttribute('aria-pressed',String(item.children[1].textContent===library.motifs[motifs.selectedIndex]));
            calculate();
        };
        demo.onclick=()=>{input.value='';calculate(new Blob([motifExample()]),'A');};
        clear.onclick=()=>{reference=null;reset();input.value='';message.textContent='Library, reference and results cleared.';};
        signal.addEventListener('abort',()=>{reference=null;reset();},{once:true});
    }

    // Compare reference metadata and optional FASTA bases. Neither a contig name nor a length proves base identity.
    const referenceLimit=8*1024*1024;
    const referenceName=/^[A-Za-z0-9_][A-Za-z0-9_.:+-]{0,249}$/;
    const refText=bytes=>new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    function referenceEntry(map,name,length,md5='') {
        if (!referenceName.test(name)||!/^\d+$/.test(length)||+length<1||+length>2147483647||
            (md5&&!/^[0-9a-f]{32}$/i.test(md5))) throw Error('Invalid contig name, length or M5 checksum.');
        if (map.has(name)) throw Error('Duplicate contig '+name+'.');
        if (map.size>=50000) throw Error('Use a dictionary with at most 50,000 contigs.');
        map.set(name,{length:+length,md5:md5.toLowerCase()});
    }
    function referenceDictionary(text,allowIndex) {
        const lines=text.split(/\r?\n/).filter(Boolean),sam=lines[0]?.startsWith('@');
        if (!sam&&!allowIndex) throw Error('Choose a BAM or a SAM header with @SQ records.');
        const result=new Map();
        for (const line of lines) {
            if (sam) {
                if (/^@(HD|RG|PG|CO)(\t|$)/.test(line)) continue;
                if (!line.startsWith('@SQ\t')) throw Error('Provide header lines only, without SAM alignment records.');
                const tags=new Map();
                for (const field of line.split('\t').slice(1)) {
                    const key=field.slice(0,2);
                    if (field[2]!==':'||!field.slice(3)||tags.has(key)) throw Error('Invalid or duplicate @SQ field.');
                    tags.set(key,field.slice(3));
                }
                if (!tags.has('SN')||!tags.has('LN')) throw Error('Each @SQ needs SN and LN.');
                referenceEntry(result,tags.get('SN'),tags.get('LN'),tags.get('M5'));
            } else {
                const fields=line.split('\t');
                const [name,size,offset,bases,width]=fields;
                if (fields.length!==5||fields.slice(1).some(s=>!/^\d+$/.test(s)||!Number.isSafeInteger(+s))||
                    +offset<1||+bases<1||+bases>+size||+width<+bases||+width>+bases+2)
                    throw Error('Choose a five-column FASTA index (.fai) or a sequence dictionary (.dict).');
                referenceEntry(result,name,size);
            }
        }
        if (!result.size) throw Error('No contigs found in the sequence dictionary.');
        return result;
    }
    async function referenceInflate(blob,limit,active) {
        if (typeof DecompressionStream==='undefined') throw Error('Open plain text dictionaries in this browser.');
        const reader=blob.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
        const chunks=[];
        let total=0;
        try {
            while (true) {
                active.throwIfAborted();
                const {done,value}=await reader.read();
                if (done) break;
                total+=value.length;
                if (total>limit) throw Error('Decompressed file exceeds the allowed size.');
                chunks.push(value);
            }
            return new Uint8Array(await new Blob(chunks).arrayBuffer());
        } finally {reader.cancel().catch(()=>{});}
    }
    // Read only BGZF blocks needed for the BAM header, even for multi-gigabyte files.
    async function bamDictionary(file,active) {
        const buf=new Uint8Array(referenceLimit),view=new DataView(buf.buffer);
        let offset=0,available=0;
        async function need(end) {
            active.throwIfAborted();
            if (end>referenceLimit) throw Error('BAM header exceeds 8 MiB.');
            while (available<end) {
                if (offset>=file.size||offset>referenceLimit*2) throw Error('Truncated or oversized BAM header.');
                const block=file.slice(offset,offset+65536);
                const prefix=new Uint8Array(await block.arrayBuffer());
                const u16=i=>prefix[i]+256*prefix[i+1];
                if (prefix.length<26||prefix[0]!==31||prefix[1]!==139||prefix[2]!==8||prefix[3]!==4)
                    throw Error('Expected a BGZF-compressed BAM header.');
                const stop=12+u16(10);
                if (stop>prefix.length-8) throw Error('Truncated BGZF fields.');
                let size=0;
                for (let i=12;i<stop;) {
                    if (i+4>stop||i+4+u16(i+2)>stop) throw Error('Invalid BGZF field.');
                    if (prefix[i]===66&&prefix[i+1]===67) {
                        if (size||u16(i+2)!==2) throw Error('Invalid BGZF block length.');
                        size=1+u16(i+4);
                    }
                    i+=4+u16(i+2);
                }
                if (size<stop+8||size>prefix.length) throw Error('Truncated or invalid BGZF block.');
                const raw=await referenceInflate(new Blob([prefix.subarray(0,size)]),65536,active);
                active.throwIfAborted();
                if (!raw.length) throw Error('BAM ended before the sequence dictionary was complete.');
                buf.set(raw.subarray(0,referenceLimit-available),available);
                available=Math.min(referenceLimit,available+raw.length);
                offset+=size;
            }
        }
        await need(8);
        if (view.getUint32(0,true)!==0x014d4142) throw Error('Invalid BAM signature.');
        let pos=8+view.getUint32(4,true);
        await need(pos+4);
        const text=refText(buf.subarray(8,pos));
        const header=/^@SQ\t/m.test(text)?referenceDictionary(text,false):null;
        const count=view.getUint32(pos,true);
        pos+=4;
        if (!count||count>50000) throw Error('BAM requires 1–50,000 contigs.');
        const rows=new Map(),expected=header?.keys();
        for (let i=0;i<count;i++) {
            await need(pos+4);
            const len=view.getUint32(pos,true);
            pos+=4;
            if (len<2||len>251) throw Error('Invalid BAM contig name length.');
            await need(pos+len+4);
            if (buf[pos+len-1]!==0) throw Error('Unterminated BAM contig name.');
            const name=refText(buf.subarray(pos,pos+len-1)),length=view.getInt32(pos+len,true);
            pos+=len+4;
            if (header&&(expected.next().value!==name||header.get(name)?.length!==length))
                throw Error('BAM binary dictionary disagrees with its @SQ header.');
            referenceEntry(rows,name,String(length),header?.get(name)?.md5);
        }
        if (header&&header.size!==count) throw Error('BAM dictionary counts disagree.');
        return rows;
    }
    // SAM v1 section 1.3.2 uses MD5 for M5 interoperability, never for authentication.
    const m5Round=Int32Array.from({length:64},(_,i)=>Math.floor(Math.abs(Math.sin(i+1))*4294967296));
    const m5Rotate=[7,12,17,22,5,9,14,20,4,11,16,23,6,10,15,21];
    class SequenceM5 {
        constructor() {
            this.state=new Int32Array([0x67452301,0xefcdab89,0x98badcfe,0x10325476]);
            this.block=new Uint8Array(64);
            this.words=new Int32Array(16);
            this.size=0;
        }
        compress() {
            const s=this.state,x=this.words,p=this.block;
            for(let j=0;j<64;j+=4) x[j>>2]=p[j]|p[j+1]<<8|p[j+2]<<16|p[j+3]<<24;
            let a=s[0],b=s[1],c=s[2],d=s[3];
            for(let i=0;i<64;i++){
                let f,g;
                if(i<16){f=(b&c)|(~b&d);g=i;}
                else if(i<32){f=(d&b)|(~d&c);g=(5*i+1)&15;}
                else if(i<48){f=b^c^d;g=(3*i+5)&15;}
                else {f=c^(b|~d);g=(7*i)&15;}
                const v=(a+f+x[g]+m5Round[i])|0,k=m5Rotate[((i>>4)<<2)+(i&3)];
                a=d;d=c;c=b;b=(b+((v<<k)|(v>>>(32-k))))|0;
            }
            s[0]+=a;s[1]+=b;s[2]+=c;s[3]+=d;
        }
        push(byte) {
            this.block[this.size++&63]=byte;
            if(!(this.size&63)) this.compress();
        }
        finish() {
            const length=this.size;
            this.push(128);
            while((this.size&63)!==56) this.push(0);
            const tail=new DataView(this.block.buffer);
            tail.setUint32(56,length*8,true);
            tail.setUint32(60,Math.floor(length/536870912),true);
            this.compress();
            let hex='';
            for(const word of this.state) for(let i=0;i<32;i+=8)
                hex+=((word>>>i)&255).toString(16).padStart(2,'0');
            return hex;
        }
    }
    // Keep only the current header and a single hash block per sequence.
    async function fastaDictionary(file,gzip,active,progress) {
        const max=8*1024**3;
        if (file.size>max) throw Error('Use a FASTA file up to 8 GiB.');
        let stream=file.stream();
        if(gzip) {
            if(typeof DecompressionStream==='undefined') throw Error('Use plain FASTA in this browser.');
            stream=stream.pipeThrough(new DecompressionStream('gzip'));
        }
        const reader=stream.getReader(),map=new Map();
        const allowed=new Uint8Array(128);
        for(const c of 'ACGTURYSWKMBDHVN') allowed[c.charCodeAt(0)]=1;
        let header=null,name='',hash=null,bol=true,total=0,last=0;
        function finish(){
            if(!hash) return;
            if(!hash.size) throw Error('Empty FASTA sequence for '+name+'.');
            referenceEntry(map,name,hash.size,hash.finish());
        }
        const cancel=()=>reader.cancel().catch(()=>{});
        active.addEventListener('abort',cancel,{once:true});
        try {
            while(true){
                active.throwIfAborted();
                const {value,done}=await reader.read();
                active.throwIfAborted();
                if(done)break;
                total+=value.length;
                if(total>max) throw Error('FASTA exceeds 8 GiB after decompression.');
                for(let i=0;i<value.length;i++) {
                    const c=value[i];
                    if(c===10||c===13) {
                        if(header!==null) {
                            name=refText(new Uint8Array(header)).split(/[ \t]/,1)[0];
                            if(!referenceName.test(name))throw Error('Invalid or missing FASTA sequence name.');
                            header=null;
                            hash=new SequenceM5();
                        }
                        bol=true;continue;
                    }
                    if(bol&&c===62) {
                        finish();hash=null;header=[];bol=false;continue;
                    }
                    bol=false;
                    if(header!==null){
                        if(header.length>=8192)throw Error('FASTA header exceeds 8 KiB.');
                        header.push(c);continue;
                    }
                    if(c===32||c===9)continue;
                    if(!hash)throw Error('Expected a FASTA header starting with >.');
                    const base=c>=97&&c<=122?c-32:c;
                    if(!allowed[base])throw Error('Invalid FASTA base in '+name+'. Use ungapped IUPAC sequences.');
                    if(hash.size>=2147483647)throw Error('FASTA contig exceeds the SAM length limit.');
                    hash.push(base);
                }
                if(total-last>=1024*1024){
                    last=total;
                    progress?.(total,map.size);
                    await new Promise(resolve=>setTimeout(resolve,0));
                }
            }
            if(header!==null||!hash)throw Error('Missing or incomplete FASTA sequence.');
            finish();
            progress?.(total,map.size);
            return map;
        } finally {
            active.removeEventListener('abort',cancel);
            cancel();
        }
    }
    async function referenceInput(file,kind,active,progress) {
        active.throwIfAborted();
        if (!file?.size) throw Error('Choose both an alignment header and a reference file.');
        const start=new Uint8Array(await file.slice(0,2).arrayBuffer());
        const gzip=start[0]===31&&start[1]===139;
        if (kind==='bam'&&gzip) return bamDictionary(file,active);
        if (kind==='ref'&&(start[0]===62||/\.(fa|fna|fasta)(\.gz)?$/i.test(file.name||'')))
            return fastaDictionary(file,gzip,active,progress);
        if (file.size>referenceLimit) throw Error('Text files must be at most 8 MiB.');
        const bytes=gzip?await referenceInflate(file,referenceLimit,active):new Uint8Array(await file.arrayBuffer());
        active.throwIfAborted();
        const text=refText(bytes);
        return kind==='aliases'?text:referenceDictionary(text,kind==='ref');
    }
    function referenceComparison(bam,ref,aliasText='') {
        const aliases=new Map(),used=new Set(),rows=[];
        for (const line of aliasText.split(/\r?\n/)) {
            if (!line||line.startsWith('#')) continue;
            const fields=line.split('\t'),[name,target]=fields;
            if (![2,3].includes(fields.length)||!name||!target) throw Error('Use tab-separated alias and reference names.');
            if (!bam.has(name)) continue;
            if (!referenceName.test(target)||aliases.has(name)&&aliases.get(name)!==target)
                throw Error('Conflicting or invalid aliases for '+name+'.');
            if (ref.has(name)&&name!==target) throw Error('An alias cannot override an exact match for '+name+'.');
            aliases.set(name,target);
        }
        for (const [name,x] of bam) {
            const target=aliases.get(name)||name;
            const y=ref.get(target);
            if (y&&used.has(target)) throw Error('Multiple alignment contigs map to '+target+'.');
            if (y) used.add(target);
            const md5=!x.md5||!y?.md5?'Unavailable':x.md5===y.md5?'Equal':'Different';
            const state=!y?'Alignment only':x.length!==y.length?'Length differs':md5==='Different'?'M5 differs':
                name!==target?'Alias':'Exact';
            rows.push([name,x.length,y?target:'',y?.length??'',state,md5,x.md5,y?.md5||'']);
        }
        for (const [name,y] of ref) if (!used.has(name))
            rows.push(['','',name,y.length,'Reference only','Unavailable','',y.md5]);
        return rows;
    }

    function referenceCalculator(host) {
        const card=node('article',null,'atac-card atac-cicero atac-footprints');
        const note=s=>node('p',s,'atac-note'),controls=()=>node('div',null,'atac-controls');
        const button=s=>{const e=node('button',s);e.type='button';return e;};
        const inputs=controls(),actions=controls(),help=node('details'),message=status('');
        function field(container,title,input) {
            const label=node('label',title);
            label.append(input);container.append(label);
            return input;
        }
        function file(title,accept) {
            const input=field(inputs,title,node('input'));
            input.type='file';input.accept=accept;input.onchange=reset;
            return input;
        }
        const alignment=file('Alignment BAM or SAM header','.bam,.sam,.dict,.txt');
        const reference=file('Reference FASTA, FAI or dictionary','.fa,.fna,.fasta,.fai,.dict,.sam,.txt,.gz');
        const aliases=file('Contig aliases (optional)','.tsv,.txt,.gz');
        const run=button('Check reference'),demo=button('Try synthetic example'),clear=button('Clear');
        actions.append(run,demo,clear);
        help.append(node('summary','File formats and limits'),
            note('Use a BGZF BAM or plain SAM header with @SQ lines. Only blocks containing the header are needed. An FAI checks lengths only. A SAM dictionary can also compare recorded M5 checksums.'),
            note('For sequence checks, choose a plain or single-member gzip FASTA (.fa, .fna or .fasta) up to 8 GiB uncompressed. Use ungapped IUPAC bases. The first word after > identifies each contig. Spaces, tabs and line breaks are ignored. M5 is calculated from uppercase bases and compared with the alignment header when available.'),
            note('For aliases, supply a headerless TSV with the alignment name first and reference name second. A third source column is optional. Use a verified mapping for the same assembly. Names must match exactly, including case. One-to-many and many-to-one matches are rejected.'),
            note('Up to 50,000 contigs per dictionary. Use up to 8 MiB per alignment header, index, dictionary or alias file. Gzip is supported for the index, dictionary and alias table. Use letters, digits, underscores, dots, colons, plus signs or hyphens in names. Begin with a letter, digit or underscore.'),
            note('This check does not inspect alignment quality, paired reads, duplicates or Tn5 offsets. Confirm the original mapping reference and perform bias correction before scoring footprints.'));
        const result=node('div'),totals=node('div',null,'cicero-counts'),filters=controls();
        const type=field(filters,'Show contigs',node('select'));
        for (const [label,value] of [['All','all'],['Conflicts and missing','issues'],['Aliases','aliases'],['Missing M5','unknown'],['Exact names and lengths','exact']])
            type.add(new Option(label,value));
        const search=field(filters,'Find a contig',node('input'));search.type='search';
        const save=button('Export comparison TSV');
        filters.append(save);
        const grid=node('div',null,'atac-grid'),table=node('table'),pager=controls();
        grid.tabIndex=0;grid.setAttribute('role','region');grid.setAttribute('aria-label','Contig comparison');
        const headings=['Alignment','Length (bp)','Reference','Length (bp)','Result','M5'];
        const header=table.createTHead().insertRow(),body=table.createTBody();
        for (const label of headings) {const cell=node('th',label);cell.scope='col';header.append(cell);}
        const prev=button('Previous'),next=button('Next'),count=status('');
        grid.append(table);pager.append(prev,next,count);
        result.append(totals,filters,grid,pager);
        card.append(node('h3','Compare alignment and reference contigs'),
            note('Check chromosome names and lengths before footprinting. Choose a FASTA to compare its bases with the alignment’s M5 checksums. Files stay on this device.'),
            inputs,actions,help,message,result);
        host.append(card);
        let task,rows=[],selected=[],offset=0,source='';
        const issue=r=>!['Exact','Alias'].includes(r[4]);
        function reset() {
            task?.abort();task=null;
            rows=[];selected=[];body.replaceChildren();result.hidden=true;
            message.textContent=count.textContent='';run.textContent='Check reference';
            type.value='all';search.value='';
        }
        function page() {
            body.replaceChildren();
            for (const row of selected.slice(offset,offset+25)) {
                const tr=body.insertRow();
                for (const field of row.slice(0,6)) tr.insertCell().textContent=field===''?'—':field;
            }
            count.textContent=selected.length?(offset+1)+'–'+Math.min(offset+25,selected.length)+' of '+selected.length:'No matching contigs';
            prev.disabled=offset===0;next.disabled=offset+25>=selected.length;save.disabled=!selected.length;
            grid.scrollTop=0;
        }
        function filter() {
            const match={all:()=>true,issues:issue,aliases:r=>r[4]==='Alias',unknown:r=>r[5]==='Unavailable',
                exact:r=>r[4]==='Exact'}[type.value];
            const q=search.value.trim().toLowerCase();
            selected=rows.filter(r=>match(r)&&(!q||[r[0],r[2]].some(s=>s.toLowerCase().includes(q))));
            offset=0;page();
        }
        function render() {
            const exact=rows.filter(r=>r[4]==='Exact').length,alias=rows.filter(r=>r[4]==='Alias').length;
            const issues=rows.length-exact-alias,equal=rows.filter(r=>r[5]==='Equal').length;
            const summary=issues?'Resolve conflicting or missing contigs before use.':
                alias?'Review the supplied aliases before use.':'All contig names and lengths match.';
            const computed=source==='local-fasta';
            const origin=computed?'M5 calculated from FASTA. ':source==='synthetic'?'Synthetic example. ':'Local files. ';
            const agreement=computed?'All calculated checksums match the alignment header.':'All recorded M5 values agree.';
            message.textContent=origin+summary+' '+(!issues&&equal===rows.length?agreement:
                'Sequence identity is unconfirmed. Review the M5 column.');
            totals.replaceChildren();
            for (const [label,n] of [['Exact matches',exact],['Alias matches',alias],['Conflicts or missing',issues],['Equal M5 values',equal]]) {
                const cell=node('div',label);cell.append(node('span',String(n)));totals.append(cell);
            }
            result.hidden=false;filter();
        }
        async function check(example) {
            reset();
            const current=task=new AbortController(),active=current.signal;
            const finish=window.MultiSAIDLoading?.start('Comparing sequence dictionaries…',{signal:active});
            run.textContent='Cancel check';
            try {
                await new Promise(resolve=>setTimeout(resolve,0));
                active.throwIfAborted();
                const a='a'.repeat(32),b='b'.repeat(32);
                const files=example?[
                    new Blob(['@SQ\tSN:chr1\tLN:840\tM5:'+a+'\n@SQ\tSN:2\tLN:910\n@SQ\tSN:chr3\tLN:600\n@SQ\tSN:chr4\tLN:800\tM5:'+a+'\n@SQ\tSN:chr5\tLN:350\n']),
                    new Blob(['@SQ\tSN:chr1\tLN:840\tM5:'+a+'\n@SQ\tSN:chr2\tLN:910\n@SQ\tSN:chr3\tLN:601\n@SQ\tSN:chr4\tLN:800\tM5:'+b+'\n@SQ\tSN:chr6\tLN:400\n']),
                    new Blob(['2\tchr2\n'])
                ]:[alignment.files[0],reference.files[0],aliases.files[0]];
                const bam=await referenceInput(files[0],'bam',active);
                let computed=false,reported=0;
                const ref=await referenceInput(files[1],'ref',active,(bytes,complete)=>{
                    computed=true;
                    const mib=Math.floor(bytes/1048576);
                    if(!active.aborted&&(!reported||mib-reported>=32)){
                        message.textContent='Checking FASTA… '+mib+' MiB read, '+complete+' contigs complete.';
                        reported=mib;
                    }
                });
                const names=files[2]?await referenceInput(files[2],'aliases',active):'';
                active.throwIfAborted();
                rows=referenceComparison(bam,ref,names);
                source=example?'synthetic':computed?'local-fasta':'local';
                render();
            } catch(error) {
                if (!active.aborted) message.textContent='Reference check failed. '+error.message;
            } finally {
                if (task===current) {task=null;run.textContent='Check reference';}
                finish?.();
            }
        }
        run.onclick=()=>{if (task) {reset();message.textContent='Check cancelled.';} else check(false);};
        demo.onclick=()=>check(true);
        clear.onclick=()=>{reset();for(const e of [alignment,reference,aliases])e.value='';};
        type.onchange=search.oninput=filter;
        prev.onclick=()=>{offset-=25;page();};next.onclick=()=>{offset+=25;page();};
        save.onclick=()=>{
            const text=['source\talignment_contig\talignment_bp\treference_contig\treference_bp\tstatus\tM5_comparison\talignment_M5\treference_M5'];
            for(const row of selected) text.push([source,...row.map(v=>v===''?'NA':v)].join('\t'));
            const href=URL.createObjectURL(new Blob([text.join('\n')+'\n'],{type:'text/tab-separated-values;charset=utf-8'}));
            const a=link('Export',href);a.download='contigs-'+source+'.tsv';a.click();
            setTimeout(()=>URL.revokeObjectURL(href),30000);
        };
        reset();
        signal.addEventListener('abort',reset,{once:true});
    }

    function footprintExample() {
        const lines=['assembly\tchrom\tposition0\tcorrected'];
        for (let i=0;i<600;i++) {
            const d=Math.min(Math.abs(i-150),Math.abs(i-390));
            const value=(d<14?-1.4:d<35?2.4:0.1)+0.35*Math.sin(i*1.43)+0.2*Math.cos(i*0.27);
            lines.push('Synthetic\tchrExample\t'+(1000+i)+'\t'+value.toFixed(4));
        }
        return lines.join('\n')+'\n';
    }

    function parseFootprint(text) {
        const lines=text.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n').replace(/\n$/,'').split('\n');
        if (lines.shift()!=='assembly\tchrom\tposition0\tcorrected') throw Error('Check the TSV header against the example.');
        if (lines.length<111 || lines.length>20060) throw Error('Supply 111 to 20,060 consecutive bases, including context.');
        const values=new Float32Array(lines.length);
        let assembly,chrom,first;
        for (const [i,line] of lines.entries()) {
            const [build,label,pos,raw,...extra]=line.split('\t');
            if (i===0) {assembly=build;chrom=label;first=Number(pos);}
            if (extra.length || !['GRCh38','GRCm38','GRCm39','Synthetic'].includes(build) || build!==assembly ||
                !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(label) || label!==chrom ||
                !/^(0|[1-9]\d{0,9})$/.test(pos) || Number(pos)!==first+i ||
                !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw) ||
                !Number.isFinite(Number(raw)) || Math.abs(Number(raw))>1e20) {
                throw Error('Check assembly, chromosome, consecutive positions and signal on row '+(i+2)+'.');
            }
            values[i]=Number(raw);
        }
        return {assembly,chrom,start:first+30,values};
    }

    // Match ScoreBigwig 0.17.5 with --score footprint --extend 0, including
    // its strict upper bound on window starts and single-precision sums.
    async function scoreFootprint(values,active,yieldFrame) {
        const n=values.length, scores=new Float32Array(n-60), f=Math.fround;
        const arrays=nWidths=>Array.from({length:nWidths},()=>new Float32Array(n));
        const positive=arrays(21), negative=arrays(31);
        active.throwIfAborted();
        for (let i=0;i<n;i++) {
            let hi=0,lo=0;
            for (let w=1;w<=50 && i+w<=n;w++) {
                const v=values[i+w-1];
                if (v>0) hi=f(hi+v);
                if (v<0) lo=f(lo+v);
                if (w>=10 && w<=30) positive[w-10][i]=hi;
                if (w>=20) negative[w-20][i]=f(lo/w);
            }
        }
        // Group candidate windows by their central interval. Only the best
        // flank score for a given center and width can affect the result.
        for (let start=10;start<n-80;start++) {
            if ((start-10)%1024===0) {await yieldFrame();active.throwIfAborted();}
            const lo=Math.max(10,start-n+111),hi=Math.min(30,start);
            let best=0;
            for (let w=50;w>=20;w--) {
                const mid=negative[w-20][start];
                for (let flank=lo;flank<=hi;flank++) {
                    const side=positive[flank-10];
                    const mean=f(f(side[start-flank]+side[start+w])/(2*flank));
                    best=Math.max(best,f(mean-mid));
                }
                const j=start+w-1-30;
                if (j>=0 && j<scores.length && best>scores[j]) scores[j]=best;
            }
            for (let j=Math.max(0,start-30);j<Math.min(scores.length,start-11);j++) {
                if (best>scores[j]) scores[j]=best;
            }
        }
        return scores;
    }

    function bigWigRegion(limit,reset) {
        const box=node('div',null,'fp-track');
        const fields=node('div',null,'atac-controls fp-region');
        const assembly=node('select'),chrom=node('input'),start=node('input'),end=node('input');
        assembly.add(new Option('Choose assembly',''));
        for (const name of ['GRCh38','GRCm38','GRCm39','Synthetic']) assembly.add(new Option(name,name));
        chrom.placeholder='chr1';chrom.maxLength=80;
        for (const input of [start,end]) {input.inputMode='numeric';input.maxLength=10;}
        for (const [title,input] of [['Assembly',assembly],['Chromosome',chrom],['Start (0-based)',start],['End (exclusive)',end]]) {
            const label=node('label',title);
            input.oninput=reset;
            label.append(input);fields.append(label);
        }
        box.append(fields,node('p','Select 51 to '+limit.toLocaleString('en-US')+' bases. We read 30 extra bases on each side. Use bias-corrected BigWigs with complete coverage. Confirm the assembly from your source.','atac-note'));
        box.hidden=true;
        const region=()=>{
            const a=Number(start.value),b=Number(end.value);
            if (!assembly.value) throw Error('Choose the assembly used to create the track.');
            if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(chrom.value.trim()))
                throw Error('Enter a chromosome name as recorded in the BigWig.');
            if (![start,end].every(el=>/^\d{1,10}$/.test(el.value))||a<30||b-a<51||b-a>limit||b>2147483617)
                throw Error('Use whole coordinates with start ≥ 30 and a length of 51 to '+limit.toLocaleString('en-US')+' bases.');
            return {assembly:assembly.value,chrom:chrom.value.trim(),start:a,end:b};
        };
        return {box,region,assembly,sites:on=>{
            for (const el of [chrom,start,end]) el.parentNode.hidden=on;
            box.lastElementChild.hidden=on;
        },clear:()=>{assembly.value=chrom.value=start.value=end.value='';}};
    }

    async function readCorrectedTrack(file,region,active) {
        if (!window.readATACSignal) throw Error('The BigWig reader did not load. Reload the page and try again.');
        try {
            const result=await window.readATACSignal(file,region,active);
            active.throwIfAborted();
            return {...region,...result};
        } catch (error) {
            active.throwIfAborted();
            throw Error('Cannot read corrected track. '+error.message);
        }
    }

    function cohortTracks(reset) {
        const box=node('div',null,'fp-track'),arms=node('div',null,'atac-controls fp-arms');
        const region=bigWigRegion(2000,reset);
        const selected=node('p',null,'atac-note');
        const inputs=['A','B'].map(letter=>{
            const name=node('input'),files=node('input');
            name.value='Group-'+letter;name.maxLength=64;name.oninput=reset;
            files.type='file';files.multiple=true;files.accept='.bw,.bigwig';
            files.onchange=()=>{
                reset();
                selected.textContent=inputs.filter(arm=>arm.files.files.length).map(arm=>
                    'Group '+arm.letter+' · '+Array.from(arm.files.files,f=>f.name.replace(/\.(bw|bigwig)$/i,'')).join(', ')).join(' / ');
            };
            for (const [label,control] of [['Group '+letter+' name',name],['Group '+letter+' BigWigs',files]]) {
                const field=node('label',label);field.append(control);arms.append(field);
            }
            return {name,files,letter};
        });
        const guide=node('p',null,'atac-note');
        function design(paired) {
            guide.textContent=paired?
                'For each donor, name the two tracks with __A and __B suffixes, such as D1__A.bw and D1__B.bw. Put each file in its matching group. The text before the suffix is the donor ID.':
                'Choose one corrected BigWig per independent donor, at least two per group. Each filename without its extension becomes the donor ID in exports. Use unique pseudonyms and comparable processing.';
        }
        design(false);
        box.append(guide,arms,selected,region.box);
        box.hidden=true;region.box.hidden=false;
        function collect(paired) {
            const groups=inputs.map(i=>i.name.value.trim()),donors=[],ids=new Set();
            const valid=/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/;
            if (!groups.every(g=>valid.test(g))||groups[0].toLowerCase()===groups[1].toLowerCase())
                throw Error('Use two distinct group names of 1–64 letters, numbers, dots, hyphens or underscores. Start with a letter or number.');
            for(const [idx,arm] of inputs.entries()) {
                if (arm.files.files.length<2) throw Error(paired?'Select tracks for at least two matched donors per group.':'Select at least two independent donor tracks for each group.');
                for(const file of arm.files.files) {
                    const stem=file.name.replace(/\.(bw|bigwig)$/i,'');
                    if (paired && !stem.endsWith('__'+arm.letter)) throw Error('Group '+arm.letter+' filenames must end in __'+arm.letter+'.bw or __'+arm.letter+'.bigWig.');
                    const id=paired?stem.slice(0,-3):stem;
                    if (!valid.test(id)||stem===file.name) throw Error('Use .bw or .bigWig files named with 1–64 letters, numbers, dots, hyphens or underscores. Start with a letter or number.');
                    if (ids.has(stem.toLowerCase())) throw Error(paired?'Each donor must have only one file in each group.':'Each donor ID must be unique across both groups.');
                    ids.add(stem.toLowerCase());
                    donors.push({id,group:groups[idx],file});
                    if (donors.length>64) throw Error('Use up to 64 profiles in total.');
                }
            }
            // Match TSV ordering so that the same seed yields the same assignments.
            if (paired) orderPairs(donors,[...groups].sort());
            else {
                if (donors.some(({id})=>/__A$/i.test(id)&&ids.has(id.slice(0,-3).toLowerCase()+'__b')))
                    throw Error('These filenames look paired. Choose Matched pairs or use distinct independent donor IDs.');
                donors.sort((a,b)=>a.id<b.id?-1:1);
            }
            return {groups:groups.sort(),donors,paired};
        }
        async function read(signal,progress,paired=false) {
            const {groups,donors}=collect(paired);
            const span=region.region();
            const prepared=[];
            for (const {id,group,file} of donors) {
                signal.throwIfAborted();
                progress(prepared.length,donors.length);
                let item;
                try {item=await readCorrectedTrack(file,span,signal);}
                catch(error) {signal.throwIfAborted();throw Error(id+' · '+error.message);}
                if (prepared.length&&prepared[0].length!==item.length)
                    throw Error('Chromosome lengths differ across the selected donor tracks. Check the assembly.');
                prepared.push({id,group,...item});
            }
            return {groups:groups.sort(),donors:prepared,paired};
        }
        function clear() {
            for (const {name,files,letter} of inputs) {name.value='Group-'+letter;files.value='';}
            selected.textContent='';region.clear();
        }
        return {box,read,clear,design,collect,sites:region.sites,assembly:region.assembly};
    }

    function footprintCalculator(host) {
        const card=node('article',null,'atac-card atac-cicero atac-motif-local atac-footprints');
        const note=s=>node('p',s,'atac-note');
        const controls=()=>node('div',null,'atac-controls');
        const button=text=>{const b=node('button',text);b.type='button';return b;};
        const source=controls(), help=node('details'), message=status('');
        const file=node('input');file.type='file';file.accept='.tsv,.txt,.bw,.bigwig';
        const bw=bigWigRegion(20000,reset);
        const bigwig=()=>/\.(bw|bigwig)$/i.test(file.files[0]?.name||'');
        const label=node('label','Corrected signal TSV or BigWig');label.append(file);
        const run=button('Score region'),demo=button('Try synthetic example'),clear=button('Clear');
        const example=button('Download example TSV'), templates=controls();
        source.append(label,bw.box,run,demo,clear);
        templates.append(example);
        help.append(node('summary','Input format and scoring'),
            note('For a .bw or .bigWig file, enter only the interval you want to score. Both flanks must also be present. Use the corrected signal from ATACorrect, before footprint scoring. The file format cannot establish whether bias correction was applied.'),
            note('For TSV input, use one row per base with tab-separated columns assembly, chrom, position0 and corrected. Supply a single contiguous interval with 30 extra bases on each side. Include measured zeros. Leave out regions with unknown coverage.'),
            note('Use GRCh38, GRCm38, GRCm39 or Synthetic. Positions start at zero. Include 111 to 20,060 rows in a plain text file up to 4 MiB.'),
            note('Scores follow TOBIAS 0.17.5 ScoreBigwig with default footprint widths of 20–50 bp, flanks of 10–30 bp and no region extension. Fewer windows cover the ends. A score of zero can reflect a boundary.'),
            link('TOBIAS scoring documentation','https://github.com/loosolab/TOBIAS/wiki/ScoreBigwig'),templates);
        const results=node('div'),plot=node('figure'),chart=node('canvas'),title=node('figcaption');
        chart.width=1600;chart.height=350;
        chart.setAttribute('role','img');
        const limits=node('div',null,'fp-axis'),inspect=node('label','Inspect position (0-based)');
        const slider=node('input');slider.type='range';slider.min='0';slider.step='1';
        inspect.append(slider);
        const details=node('div',null,'cicero-counts');
        const actions=controls(),highest=button('Highest score'),save=button('Export scores TSV');
        actions.append(highest,save);
        plot.append(title,chart,limits,inspect);
        results.append(plot,details,actions);results.hidden=true;
        card.append(node('h3','Score a region'),note('Explore a Tn5 bias-corrected signal from your own ATAC library. A high score alone cannot identify a bound transcription factor.'),
            note('Files stay on this device.'+(standalone?'':' The displayed sample is separate from this calculation.')),
            source,help,message,results);
        host.append(card);
        let task,data;
        function reset() {
            task?.abort();task=data=null;results.hidden=true;
            message.textContent='';details.replaceChildren();limits.replaceChildren();
            chart.getContext('2d').clearRect(0,0,chart.width,chart.height);
            chart.removeAttribute('aria-label');title.textContent='';
            slider.max='0';slider.value='0';slider.removeAttribute('aria-valuetext');
        }
        function download(name,text) {
            const href=URL.createObjectURL(new Blob([text],{type:'text/tab-separated-values;charset=utf-8'}));
            const a=link('Download',href);a.download=name;a.click();
            setTimeout(()=>URL.revokeObjectURL(href),30000);
        }
        function draw() {
            if (!data) return;
            const {values,scores,start,peak,span}=data;
            const i=Number(slider.value), n=scores.length, position=start+i;
            const score=number.format(scores[i]),value=number.format(values[i+30]);
            slider.setAttribute('aria-valuetext',position+', corrected signal '+value+', footprint score '+score);
            details.replaceChildren();
            for (const [name,v] of [['Position',position],['Corrected signal',value],['Footprint score',score]]) {
                const cell=node('div',name);cell.append(node('span',v));details.append(cell);
            }
            const c=chart.getContext('2d'),w=chart.width;
            const x=j=>j*(w-1)/(n-1);
            c.clearRect(0,0,w,chart.height);
            c.fillStyle='#a3b6c2';c.fillRect(0,90,w,2);c.fillRect(0,334,w,2);
            for (const [track,top,scale,color] of [
                [values.subarray(30,n+30),90,80/(span||1),'#457fa8'],
                [scores,334,132/(scores[peak]||1),'#267363']]) {
                c.beginPath();c.lineWidth=3;c.strokeStyle=color;
                for(let j=0;j<n;j++) c.lineTo(x(j),top-track[j]*scale);
                c.stroke();
            }
            c.fillStyle='#243c4c';c.fillRect(Math.min(w-3,x(i)),0,3,chart.height);
        }
        function jump(i) {slider.value=String(i);draw();}
        slider.oninput=draw;
        highest.onclick=()=>jump(data.peak);
        chart.onclick=event=>{
            const box=chart.getBoundingClientRect();
            jump(Math.round((data.scores.length-1)*(event.clientX-box.left)/box.width));
        };
        const yieldFrame=()=>new Promise(resolve=>setTimeout(resolve,0));
        async function calculate(synthetic) {
            reset();
            if (!synthetic && !file.files[0]) {message.textContent='Choose a corrected signal TSV or BigWig first.';return;}
            task=new AbortController();
            const active=task.signal;
            const finish=window.MultiSAIDLoading?.start('Scoring the ATAC region…',{signal:active});
            try {
                message.textContent='Scoring the region…';
                const input=file.files[0];
                const track=!synthetic&&bigwig();
                if (!synthetic && !track && input.size>4194304) throw Error('Use a TSV up to 4 MiB.');
                const item=track?await readCorrectedTrack(input,bw.region(),active):
                    parseFootprint(synthetic?footprintExample():await input.text());
                active.throwIfAborted();
                const scores=await scoreFootprint(item.values,active,yieldFrame);
                active.throwIfAborted();
                const peak=scores.indexOf(Math.max(...scores));
                const origin=synthetic?'Example':track?'Local BigWig':'Local file';
                const span=Math.max(...item.values.subarray(30,-30).map(Math.abs));
                data={...item,scores,peak,span,origin};
                const last=item.start+scores.length-1;
                message.textContent=origin+' · '+item.assembly+' · '+item.chrom+' · '+scores.length+' bases scored.';
                title.textContent='Corrected signal above · Footprint score below';
                chart.setAttribute('aria-label','Corrected signal and footprint scores. Maximum score '+
                    number.format(scores[peak])+' at position '+(item.start+peak)+'. Use the slider to inspect each base.');
                limits.append(node('span',item.start),node('span',last));
                slider.max=String(scores.length-1);
                results.hidden=false;
                jump(peak);
            } catch (error) {if (!active.aborted) message.textContent=error.message;}
            finally {finish?.();}
        }
        save.onclick=async()=>{
            const active=task.signal;
            const finish=window.MultiSAIDLoading?.start('Preparing scores…',{signal:active});
            try {
                await yieldFrame();
                if (active.aborted) return;
                const {origin,assembly,chrom,start,values,scores}=data;
                const lines=['source\tassembly\tchrom\tposition0\tcorrected\tfootprint_score'];
                scores.forEach((v,i)=>lines.push([origin,assembly,chrom,start+i,values[i+30],v].join('\t')));
                download('footprint-'+assembly+'.tsv',lines.join('\n')+'\n');
            } finally {finish?.();}
        };
        example.onclick=()=>download('synthetic-corrected.tsv',footprintExample());
        demo.onclick=()=>{file.value='';bw.box.hidden=true;calculate(true);};
        run.onclick=()=>calculate(false);
        file.onchange=()=>{reset();bw.box.hidden=!bigwig();};
        clear.onclick=()=>{reset();file.value='';bw.clear();bw.box.hidden=true;message.textContent='Signal and results cleared.';};
        signal.addEventListener('abort',reset,{once:true});
    }


    // Compare the same interval across donors. A donor's complete profile moves
    // together on every permutation, retaining the spatial dependence of scores.
    function cohortExample(paired=false) {
        const lines=['donor\tgroup\tassembly\tchrom\tposition0\tcorrected'];
        const perGroup=paired?8:5;
        for (let d=0;d<perGroup*2;d++) {
            for (let i=0;i<460;i++) {
                const x=Math.abs(i-122), y=Math.abs(i-325);
                const shape=r=>r<14?-1.1:r<38?2.2:0;
                const value=shape(x)*(d<perGroup?0.4:1.1)+shape(y)*(d<perGroup?1:0.55)
                    +0.22*Math.sin(1.43*i+d)+0.19*Math.cos(i*0.27+d/3);
                lines.push(['D'+((paired?d%perGroup:d)+1),d<perGroup?'A':'B','Synthetic','chrExample',1000+i,value.toFixed(4)].join('\t'));
            }
        }
        return lines.join('\n')+'\n';
    }

    // Adjacent profiles form a pair in lexical group order. Never match by upload order.
    function orderPairs(donors,groups) {
        const cmp=(a,b)=>a<b?-1:a>b?1:0;
        donors.sort((a,b)=>cmp(a.id,b.id)||cmp(a.group,b.group));
        const seen=new Set();
        if (groups.length!==2 || donors.length<4 || donors.length>64)
            throw Error('Supply 2–32 donors measured in both groups.');
        for (let i=0;i<donors.length;i+=2) {
            const a=donors[i],b=donors[i+1];
            if (!b || a.id!==b.id || a.group!==groups[0] || b.group!==groups[1] || seen.has(a.id.toLowerCase()))
                throw Error('Each donor ID must occur once in both groups, with identical spelling. Check '+a.id+'.');
            seen.add(a.id.toLowerCase());
        }
    }

    function parseCohort(text,paired=false) {
        const lines=text.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n').replace(/\n$/,'').split('\n');
        if (lines.shift()!=='donor\tgroup\tassembly\tchrom\tposition0\tcorrected') throw Error('Check the header against the cohort template.');
        if (lines.length>64*2060) throw Error('The cohort exceeds 64 profiles or 2,060 rows per profile.');
        const records=new Map(), names=new Set();
        for (const [i,line] of lines.entries()) {
            const [id,group,...base]=line.split('\t');
            if (base.length!==4 || ![id,group].every(s=>/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(s))) {
                throw Error('Check donor, group and tab-separated fields on row '+(i+2)+'.');
            }
            names.add(group);
            const key=paired?id+'\t'+group:id;
            if (!records.has(key)) records.set(key,{id,group,lines:[]});
            const item=records.get(key);
            if (item.group!==group) throw Error('Each donor must belong to only one group.');
            item.lines.push(base.join('\t'));
            if (records.size>64 || item.lines.length>2060) throw Error('Use up to 64 profiles and 2,060 bases per profile.');
        }
        const groups=[...names].sort(), donors=[];
        for (const key of [...records.keys()].sort()) {
            const {id,group,lines}=records.get(key);
            let region;
            try {region=parseFootprint('assembly\tchrom\tposition0\tcorrected\n'+lines.join('\n'));}
            catch {throw Error('Check the assembly, positions and corrected signal for '+id+'. Use 111–2,060 consecutive bases in order.');}
            const first=donors[0];
            if (first && (first.assembly!==region.assembly || first.chrom!==region.chrom ||
                    first.start!==region.start || first.values.length!==region.values.length)) {
                throw Error('All donors need the same assembly, chromosome, start and end.');
            }
            donors.push({id,group,...region});
        }
        if (paired) orderPairs(donors,groups);
        else if (groups.length!==2 || groups.some(g=>donors.filter(d=>d.group===g).length<2)) {
            throw Error('Supply two groups with at least two independent donors each.');
        }
        return {groups,donors,paired};
    }

    function* donorAssignments(n,k,exact,paired=false) {
        if (paired && exact) {
            for (let mask=0;mask<2**k;mask++) {
                yield Array.from({length:k},(_,i)=>2*i+((mask>>>i)&1));
            }
            return;
        }
        if (exact) {
            const ids=Array.from({length:k},(_,i)=>i);
            while (true) {
                yield ids;
                let i=k-1;
                while (i>=0 && ids[i]===n-k+i) i--;
                if (i<0) return;
                ids[i]++;
                for (let j=i+1;j<k;j++) ids[j]=ids[j-1]+1;
            }
        }
        // Reproducible independent draws of a fixed-size subset by partial Fisher–Yates.
        let seed=20261216;
        const draw=()=>{
            let t=seed=(seed+0x6D2B79F5)>>>0;
            t=Math.imul(t^(t>>>15),t|1);
            t^=t+Math.imul(t^(t>>>7),t|61);
            return ((t^(t>>>14))>>>0)/4294967296;
        };
        const ids=Array.from({length:n},(_,i)=>i);
        for (let b=0;b<9999;b++) {
            if (paired) {
                yield Array.from({length:k},(_,i)=>2*i+Math.floor(2*draw()));
                continue;
            }
            for (let i=0;i<n;i++) ids[i]=i;
            for (let i=0;i<k;i++) {
                const j=i+Math.floor(draw()*(n-i));
                [ids[j],ids[i]]=[ids[i],ids[j]];
            }
            yield ids.slice(0,k);
        }
    }

    async function compareProfiles(cohort,active,pause,progress) {
        const {groups,donors}=cohort;
        const n=donors.length, width=donors[0].scores.length;
        const sizes=groups.map(g=>donors.filter(d=>d.group===g).length);
        const k=Math.min(...sizes), other=n-k;
        let combinations=cohort.paired?2**k:1;
        if (!cohort.paired) for (let i=1;i<=k;i++) combinations=combinations*(n-i+1)/i;
        const exact=combinations<=20000, draws=exact?Math.round(combinations):9999;
        const init=()=>new Float64Array(width);
        const means=[init(),init()], difference=init(), total=init(), observed=init(), subset=init();
        const p=init(), adjusted=init(), maxima=new Float64Array(draws);
        for (const d of donors) {
            const sum=means[groups.indexOf(d.group)];
            for (let j=0;j<width;j++) sum[j]+=d.scores[j];
        }
        let peak=0;
        for (let j=0;j<width;j++) {
            total[j]=means[0][j]+means[1][j];
            // All permutations have the same denominators. Compare unscaled
            // absolute contrasts and include numerical ties conservatively.
            observed[j]=Math.max(0,Math.abs(means[1][j]*sizes[0]-means[0][j]*sizes[1])
                -64*Number.EPSILON*n*total[j]);
            means[0][j]/=sizes[0];means[1][j]/=sizes[1];
            difference[j]=means[1][j]-means[0][j];
            if (Math.abs(difference[j])>Math.abs(difference[peak])) peak=j;
        }
        let b=0;
        const chunk=Math.max(8,Math.min(256,Math.floor(1200000/(width*k))));
        for (const ids of donorAssignments(n,k,exact,cohort.paired)) {
            if (b%chunk===0) {
                progress(b,draws);
                await pause();
                active.throwIfAborted();
            }
            subset.fill(0);
            for (const i of ids) {
                const scores=donors[i].scores;
                for (let j=0;j<width;j++) subset[j]+=scores[j];
            }
            let maximum=0;
            for (let j=0;j<width;j++) {
                const statistic=Math.abs(other*subset[j]-k*(total[j]-subset[j]));
                if (statistic>=observed[j]) p[j]++;
                maximum=Math.max(maximum,statistic);
            }
            maxima[b++]=maximum;
        }
        maxima.sort();
        const add=exact?0:1;
        for (let j=0;j<width;j++) {
            let lo=0,hi=b;
            while (lo<hi) {
                const mid=(lo+hi)>>>1;
                if (maxima[mid]<observed[j]) lo=mid+1;
                else hi=mid;
            }
            adjusted[j]=(b-lo+add)/(b+add);
            p[j]=(p[j]+add)/(b+add);
        }
        return {...cohort,sizes,means,difference,p,adjusted,peak,exact,draws};
    }

    async function differentialScores(input,active,pause,progress,paired=false) {
        const cohort=typeof input==='string'?parseCohort(input,paired):input;
        for (const [i,d] of cohort.donors.entries()) {
            active.throwIfAborted();
            progress('Scoring donors',i,cohort.donors.length);
            d.scores=await scoreFootprint(d.values,active,pause);
        }
        return compareProfiles(cohort,active,pause,(i,n)=>progress('Testing assignments',i,n));
    }


    // Average oriented sites within each donor before permuting group labels.
    // Flatten all motifs so a single assignment gives one maximum over the entire BED panel.
    async function compareMotifFootprints(input,sites,radius,assembly,active,pause,progress,example=false) {
        if (!assembly) throw Error('Choose the assembly for all tracks and sites.');
        if (!Number.isInteger(radius)||radius<10||radius>200) throw Error('Use a flank of 10–200 whole bases.');
        const {groups,donors,paired}=input,width=radius*2+1;
        const counts=new Map(),lengths=new Map(),profiles=[];
        for (const s of sites) counts.set(s.motif,(counts.get(s.motif)||0)+1);
        const motifs=Array.from(counts,([name,count])=>({name,count}));
        const size=motifs.length*width;
        if (size>4096||sites.length*donors.length>16000)
            throw Error('Use at most 4,096 motif offsets and 16,000 site and track combinations. Reduce the flank or site list.');
        for (const [i,{id,group,file}] of donors.entries()) {
            active.throwIfAborted();
            const cache=example?null:motifFileCache(file);
            const read=async(site,region,span)=>{
                if (example) {
                    const values=syntheticSiteValues(site,span);
                    const effect=group===groups[1]&&site.motif==='Motif-A'?1.6:1;
                    return values.map((v,j)=>v*effect*(1+.12*Math.sin(i+2))+.15*Math.sin(j+i*31));
                }
                const item=await readCorrectedTrack(cache,region,active);
                if (lengths.has(site.chrom)&&lengths.get(site.chrom)!==item.length)
                    throw Error('Chromosome lengths differ across tracks for '+site.chrom+'. Check the assembly.');
                lengths.set(site.chrom,item.length);
                return item.values;
            };
            try {
                const result=await motifProfiles(sites,radius,read,active,pause,
                    j=>progress('Profiling sites',i*sites.length+j-1,sites.length*donors.length),false);
                const scores=new Float64Array(size),signal=new Float64Array(size);
                result.groups.forEach((g,k)=>{
                    if (g.motif!==motifs[k].name||g.sites.length!==motifs[k].count) throw Error('Inconsistent motif sites.');
                    scores.set(g.scores,k*width);signal.set(g.signal,k*width);
                });
                profiles.push({id,group,assembly,start:-radius,scores,signal});
            } catch(error) {
                active.throwIfAborted();
                throw Error(id+' · '+group+' · '+error.message);
            }
        }
        return compareProfiles({groups,donors:profiles,paired,motifs,radius,width,sites},active,pause,
            (i,n)=>progress('Testing assignments',i,n));
    }

    function exampleMotifCohort(paired) {
        const groups=['A','B'];
        const donors=Array.from({length:12},(_,i)=>({
            id:'D'+(paired?Math.floor(i/2)+1:i+1),group:groups[i%2]
        }));
        return {groups,donors,paired};
    }

    function viewMotifContrast(data,k) {
        const start=k*data.width;
        const cut=v=>v.subarray(start,start+data.width);
        const difference=cut(data.difference);
        let peak=0;
        for (let i=1;i<difference.length;i++) if (Math.abs(difference[i])>Math.abs(difference[peak])) peak=i;
        return {...data,motif:data.motifs[k],peak,difference,p:cut(data.p),adjusted:cut(data.adjusted),
            means:data.means.map(cut),donors:data.donors.map(d=>({...d,scores:cut(d.scores)}))};
    }

    function differentialFootprints(host) {
        const card=node('article',null,'atac-card atac-cicero atac-motif-local atac-footprints fp-groups');
        const note=s=>node('p',s,'atac-note');
        const controls=()=>node('div',null,'atac-controls');
        const button=label=>{const b=node('button',label);b.type='button';return b;};
        const source=controls(),help=node('details'),template=controls(),message=status('');
        const file=node('input');file.type='file';file.accept='.tsv,.txt';
        const label=node('label','Donor signals TSV');label.append(file);
        const run=button('Compare groups'),demo=button('Try synthetic cohort'),clear=button('Clear cohort');
        const example=button('Download cohort template');
        const format=node('select'),choice=node('label','Input format'),tracks=cohortTracks(reset);
        format.add(new Option('One TSV for all donors','tsv'));
        format.add(new Option('BigWig per donor','bw'));
        format.add(new Option('BigWigs at motif sites','motifs'));
        const motifMode=()=>format.value==='motifs';
        const bed=node('input'),flank=node('input'),motifBox=node('div',null,'fp-track'),motifFields=controls();
        motifFields.classList.add('fp-region');
        bed.type='file';bed.accept='.bed,.tsv,.txt';
        flank.type='number';flank.min='10';flank.max='200';flank.value='60';
        bed.onchange=flank.oninput=reset;
        const bedLabel=node('label','Shared motif sites (BED6)'),flankLabel=node('label','Flank (bp)');
        bedLabel.append(bed);flankLabel.append(flank);
        motifFields.append(bedLabel,flankLabel);
        motifBox.append(motifFields,note('Supply one BED6 for both groups. Each donor must have signal across the flank plus 110 bp on each side of every site. We average sites of the same motif within each donor before comparing groups.'),
            note('An adjusted P value accounts for all offsets and motifs in this run. Choose the sites before testing. The exports include every motif.'));
        motifBox.hidden=true;
        const motifSelect=node('select'),motifField=node('label','Inspect motif');
        motifField.append(motifSelect);motifField.hidden=true;
        choice.append(format);
        const design=node('select'),designField=node('label','Study design'),hint=note('');
        design.add(new Option('Independent donors','independent'));
        design.add(new Option('Matched pairs','paired'));
        designField.append(design);
        const isPaired=()=>design.value==='paired';
        function describeDesign() {
            const paired=isPaired();
            tracks.design(paired);
            hint.textContent=paired?
                'Use 2–32 independent donors with one measurement per condition. In a TSV, repeat each donor ID in both groups. Labels are swapped only within each donor.':
                'Use different donors in each group, at least two per group. Use matched pairs if each donor has two measurements.';
        }
        describeDesign();
        design.onchange=()=>{reset();describeDesign();};
        source.append(designField,choice,label,tracks.box,motifBox,run,demo,clear);
        format.onchange=()=>{
            reset();
            tracks.box.hidden=format.value==='tsv';
            label.hidden=!tracks.box.hidden;
            tracks.sites(motifMode());motifBox.hidden=!motifMode();
            hint.hidden=format.value!=='tsv';
            example.textContent=motifMode()?'Download example BED6':'Download cohort template';
        };
        template.append(example);
        help.append(node('summary','Cohort format and test'),
            note('For motifs use a tab-separated BED6 with chromosome, start (0-based), exclusive end, motif name, score and strand. Use up to 2,000 sites, 100 motif names and 2 MiB. Use a 10–200 bp flank. Total limits are 4,096 offsets across all motifs and 16,000 site and track combinations.'),
            note('For each site we score in genomic order, then reverse minus strands. Offset zero is the central base, choosing the 5′ one for even lengths. All donors contribute the same sites. Permutations keep all motifs and offsets together within each profile.'),
            note('For a single interval start with the corrected signal used in Footprint Scores. Add donor and group as the first two columns. Use letters or digits for the first character of each ID. Dots, underscores and hyphens are also allowed after that. Use up to 64 characters.'),
            note('Use up to 64 profiles in total. Each profile needs the same 111–2,060 consecutive positions in ascending order, including 30 context bases at both ends. Use a TSV up to 16 MiB. Include measured zeros and omit intervals with missing coverage.'),
            note('Use one assembly across all rows. Supported values are GRCh38, GRCm38, GRCm39 and Synthetic. Positions start at zero. Use comparable depth, normalization and bias correction. Do not treat technical replicates as separate donors. Neither design adjusts for batch or other covariates.'),
            note('Each profile contributes one TOBIAS-style score per interior base. Independent groups require exchangeable donor profiles under the null. Labels are permuted at fixed group sizes.'),
            note('Matched pairs require two observations per donor with identical donor IDs and distinct group labels. The absolute mean of the paired changes is tested by swapping the two complete profiles within each donor. This assumes both label orders are equally likely under the null, independently across pairs.'),
            note('Up to 20,000 assignments, all are tested. Larger sets use 9,999 draws with seed 20261216 and a plus-one correction. The interval-adjusted P uses the largest absolute difference anywhere in each permutation. This controls the chance of any false positive under the global null for this interval.'),
            note('Choose the interval before testing. Small groups give coarse P values. A difference in scores cannot establish binding or identify a transcription factor.'),template);
        const progress=node('progress');progress.hidden=true;
        progress.setAttribute('aria-label','Cohort analysis progress');
        const output=node('div'),direction=controls(),contrast=node('select'),field=node('label','Difference');
        const largest=button('Largest absolute difference'),save=button('Export comparison TSV'),individual=button('Export donor scores TSV');
        field.append(contrast);direction.append(motifField,field,largest);
        const chart=node('canvas'),plot=node('figure'),title=node('figcaption'),axis=node('div',null,'fp-axis');
        chart.width=1600;chart.height=310;chart.setAttribute('role','img');
        const inspect=node('label','Inspect base (0-based)'),slider=node('input');
        slider.type='range';slider.step='1';slider.min='0';inspect.append(slider);
        plot.append(title,chart,axis,inspect);
        const readout=node('div',null,'cicero-counts'),donorView=node('details');
        const donorRows=node('div',null,'fp-donors'),actions=controls();
        donorView.append(node('summary','Individual donor scores at this base'),donorRows);
        const changes=button('Export paired changes TSV');
        actions.append(save,individual,changes);
        output.append(direction,plot,readout,donorView,actions);output.hidden=true;
        card.append(node('h3','Compare two donor groups'),
            note('Compare the same interval or align shared motif sites across donors. Use comparable ATAC processing. Files stay on this device.'+(standalone?'':' The displayed sample is separate from this analysis.')),
            hint,source,help,progress,message,output);
        host.append(card);
        let task,result,panel;
        const pause=()=>new Promise(resolve=>setTimeout(resolve,0));
        function reset() {
            task?.abort();task=result=panel=null;
            motifSelect.replaceChildren();motifField.hidden=true;run.textContent='Compare groups';
            progress.hidden=output.hidden=true;
            message.textContent=title.textContent='';
            donorView.open=false;
            for (const el of [donorRows,contrast,readout,axis]) el.replaceChildren();
            chart.getContext('2d').clearRect(0,0,chart.width,chart.height);
            slider.max=slider.value='0';slider.removeAttribute('aria-valuetext');chart.removeAttribute('aria-label');
        }
        const fmt=x=>Number(x.toPrecision(5)).toString();
        function draw() {
            if (!result) return;
            const {donors,groups,means,difference,p,adjusted,peak}=result;
            const idx=Number(slider.value),pos=donors[0].start+idx;
            const ref=Number(contrast.value),test=1-ref,sign=ref?-1:1;
            const delta=sign*difference[idx];
            const label=groups[test]+' − '+groups[ref];
            const values=[[result.motif?'Offset (bp)':'Position',pos],[groups[ref]+' mean',fmt(means[ref][idx])],
                [groups[test]+' mean',fmt(means[test][idx])],[label,fmt(delta)],['Raw P',fmt(p[idx])],[result.motif?'Panel-adjusted P':'Interval-adjusted P',fmt(adjusted[idx])]];
            slider.setAttribute('aria-valuetext',values.map(v=>v.join(' ')).join(', '));
            readout.replaceChildren(...values.map(([key,value])=>{
                const cell=node('div',key);cell.append(node('span',value));return cell;
            }));
            if (result.paired) {
                donorRows.replaceChildren(...Array.from({length:donors.length/2},(_,i)=>{
                    const a=donors[2*i+ref],b=donors[2*i+test];
                    return node('div',a.id+' · '+a.group+' '+fmt(a.scores[idx])+' → '+b.group+' '+fmt(b.scores[idx])+
                        ' · Change '+fmt(b.scores[idx]-a.scores[idx]));
                }));
            } else donorRows.replaceChildren(...donors.map(d=>node('div',d.group+' · '+d.id+' · '+fmt(d.scores[idx]))));
            const ctx=chart.getContext('2d'),w=chart.width,h=chart.height,n=difference.length;
            const max=Math.abs(difference[peak])||1;
            ctx.clearRect(0,0,w,h);
            ctx.fillStyle='#a3b6c2';ctx.fillRect(0,h/2-1,w,2);
            for(let j=0;j<n;j++){
                const change=sign*difference[j];
                ctx.fillStyle=change>=0?'#3577a4':'#a35d29';
                ctx.fillRect(j*w/n,h/2,Math.max(1,w/n),-change*(h/2-14)/max);
                if(adjusted[j]<=0.05) {ctx.fillStyle='#283c4c';ctx.fillRect(j*w/n,0,Math.max(1,w/n),5);}
            }
            ctx.fillStyle='#243c4c';ctx.fillRect(Math.min(w-3,(idx+0.5)*w/n),0,3,h);
            title.textContent=(result.motif?result.motif.name+' · '+result.motif.count+' sites · ':'')+
                label+' · Blue above zero, orange below. Top marks indicate '+(result.motif?'panel':'interval')+'-adjusted P ≤ 0.05.';
            chart.setAttribute('aria-label',(result.motif?result.motif.name+' · ':'')+label+' by position. Largest absolute difference '+fmt(Math.abs(difference[peak]))+
                ' at '+(donors[0].start+peak)+'. Use the slider for individual values.');
        }
        function jump(i) {slider.value=String(i);draw();}
        motifSelect.onchange=()=>{
            result=viewMotifContrast(panel,+motifSelect.value);
            jump(result.peak);
        };
        slider.oninput=contrast.onchange=draw;
        largest.onclick=()=>jump(result.peak);
        chart.onclick=event=>{
            const rect=chart.getBoundingClientRect();
            jump(Math.floor((event.clientX-rect.left)*result.difference.length/rect.width));
        };
        async function calculate(synthetic) {
            reset();
            const input=file.files[0];
            const motifs=motifMode(),bw=!synthetic&&format.value!=='tsv',paired=isPaired();
            if (!synthetic && !bw && !input) {message.textContent='Choose a donor signals TSV first.';return;}
            task=new AbortController();
            const active=task.signal;
            const finish=window.MultiSAIDLoading?.start('Comparing footprint scores…',{signal:active});
            try {
                if (!synthetic && !bw && input.size>16*1024**2) throw Error('Use a file up to 16 MiB.');
                if (motifs) run.textContent='Cancel comparison';
                message.textContent='Reading donor profiles…';
                await pause();active.throwIfAborted();
                const update=(stage,i,n)=>{
                    progress.hidden=false;progress.max=n;progress.value=i;
                    if (!i) message.textContent=stage+'…';
                };
                let data;
                if (motifs) {
                    const locations=bed.files[0],radius=flank.valueAsNumber;
                    if (!synthetic&&(!locations||locations.size>2*1024**2)) throw Error('Choose a shared BED6 file up to 2 MiB.');
                    const sites=parseMotifSites(synthetic?exampleSites():await locations.text());
                    active.throwIfAborted();
                    const cohort=synthetic?exampleMotifCohort(paired):tracks.collect(paired);
                    data=await compareMotifFootprints(cohort,sites,radius,synthetic?'Synthetic':tracks.assembly.value,active,pause,update,synthetic);
                } else {
                    const cohort=synthetic?cohortExample(paired):bw?await tracks.read(active,(i,n)=>{
                        progress.hidden=false;progress.max=n;progress.value=i;
                        message.textContent='Reading donor track '+(i+1)+' of '+n+'…';
                    },paired):await input.text();
                    active.throwIfAborted();
                    data=await differentialScores(cohort,active,pause,update,paired);
                }
                active.throwIfAborted();
                const {donors,groups,sizes,draws,exact,adjusted,difference,peak}=data;
                const {assembly,chrom,start}=donors[0];
                const origin=synthetic?'Synthetic example':bw?'Local BigWigs':'Local file';
                result={...data,origin};
                if (motifs) {
                    panel=result;
                    const selected=Math.floor(peak/data.width);
                    data.motifs.forEach((m,k)=>motifSelect.add(new Option(m.name,String(k))));
                    motifSelect.value=String(selected);motifField.hidden=false;
                    result=viewMotifContrast(panel,selected);
                }
                inspect.firstChild.textContent=motifs?'Inspect offset (bp)':'Inspect base (0-based)';
                donorView.firstChild.textContent=motifs?'Individual donor means at this offset':'Individual donor scores at this base';
                changes.hidden=!paired;
                message.textContent=origin+' · '+assembly+' · '+(motifs?data.sites.length+' sites · '+data.motifs.length+' motifs':chrom)+' · '+groups.map((g,i)=>g+' (n = '+sizes[i]+')').join(' vs ')+
                    (paired?' · '+sizes[0]+' matched pairs':'')+' · '+number.format(draws)+(exact?' exact assignments':' random assignments')+' · '+
                    adjusted.filter(v=>v<=0.05).length+' of '+difference.length+(motifs?' offsets with panel-adjusted P ≤ 0.05.':' bases with interval-adjusted P ≤ 0.05.');
                contrast.replaceChildren(new Option(groups[1]+' − '+groups[0],'0'),new Option(groups[0]+' − '+groups[1],'1'));
                axis.append(node('span',start),node('span',start+result.difference.length-1));
                slider.max=String(result.difference.length-1);
                output.hidden=false;
                jump(result.peak);
            } catch(error) {
                if (!active.aborted) {output.hidden=true;message.textContent=error.message;}
            } finally {
                if (!active.aborted) {progress.hidden=true;run.textContent='Compare groups';}
                finish?.();
            }
        }
        function download(name,text) {
            const href=URL.createObjectURL(new Blob([text],{type:'text/tab-separated-values;charset=utf-8'}));
            const anchor=link('Download',href);anchor.download=name;anchor.click();
            setTimeout(()=>URL.revokeObjectURL(href),30000);
        }
        async function exportMotifs(data,ref,perDonor,pairedChanges,active) {
            const {origin,donors,groups,sizes,draws,exact,means,difference,p,adjusted,paired,motifs,width,radius}=data;
            const test=1-ref,assembly=donors[0].assembly;
            const parts=[],fields=pairedChanges?['donor','reference','comparison','score_reference','score_comparison','paired_change']:
                perDonor?['donor','group','mean_corrected','mean_score']:
                ['reference','comparison','n_reference','n_comparison','mean_reference','mean_comparison','difference','p','maxT_p','method','assignments','seed'];
            const line=row=>row.join('\t')+'\n';
            parts.push(line(['source','assembly','design','motif','sites','offset_bp',...fields]));
            let chunk=[];
            for (let j=0;j<difference.length;j++) {
                if (j%64===0) {await pause();active.throwIfAborted();}
                const m=motifs[Math.floor(j/width)];
                const common=[origin,assembly,paired?'paired':'independent',m.name,m.count,j%width-radius];
                if (pairedChanges) {
                    for (let i=0;i<donors.length;i+=2) {
                        const a=donors[i+ref],b=donors[i+test];
                        chunk.push(line([...common,a.id,a.group,b.group,a.scores[j],b.scores[j],b.scores[j]-a.scores[j]]));
                    }
                } else if (perDonor) {
                    for (const d of donors) chunk.push(line([...common,d.id,d.group,d.signal[j],d.scores[j]]));
                } else chunk.push(line([...common,groups[ref],groups[test],sizes[ref],sizes[test],means[ref][j],means[test][j],
                    ref?-difference[j]:difference[j],p[j],adjusted[j],exact?'exact':'Monte Carlo',draws,exact?'NA':20261216]));
                if (chunk.length>=4000) {parts.push(chunk.join(''));chunk=[];}
            }
            parts.push(chunk.join(''));
            download('motif-footprints-'+(pairedChanges?'changes':perDonor?'donors':'comparison')+'.tsv',new Blob(parts));
        }
        async function exportTable(perDonor,pairedChanges=false) {
            const active=task.signal,ref=Number(contrast.value),test=1-ref;
            const finish=window.MultiSAIDLoading?.start('Preparing footprint export…',{signal:active});
            try {
                await pause();active.throwIfAborted();
                if (panel) return await exportMotifs(panel,ref,perDonor,pairedChanges,active);
                const {origin,donors,groups,sizes,draws,exact,means,difference,p,adjusted,paired}=result;
                const {assembly,chrom,start}=donors[0];
                if (pairedChanges) {
                    if (!paired) return;
                    const rows=['source\tdonor\tassembly\tchrom\tposition0\treference\tcomparison\tscore_reference\tscore_comparison\tpaired_change'];
                    for (let j=0;j<donors.length;j+=2) {
                        await pause();active.throwIfAborted();
                        const a=donors[j+ref],b=donors[j+test];
                        a.scores.forEach((v,i)=>rows.push([origin,a.id,assembly,chrom,start+i,a.group,b.group,
                            v,b.scores[i],b.scores[i]-v].join('\t')));
                    }
                    download('footprint-paired-changes.tsv',rows.join('\n')+'\n');
                    return;
                }
                const lines=[perDonor?'source\tdonor\tgroup\tassembly\tchrom\tposition0\tcorrected\tfootprint_score':
                    'source\tassembly\tchrom\tposition0\treference\tcomparison\tn_reference\tn_comparison\tmean_reference\tmean_comparison\tdifference\tp\tmaxT_p\tmethod\tassignments\tseed'];
                if (perDonor) {
                    for (const [index,d] of donors.entries()) {
                        if (!(index%4)) {await pause();active.throwIfAborted();}
                        d.scores.forEach((v,i)=>lines.push([origin,d.id,d.group,assembly,chrom,start+i,d.values[i+30],v].join('\t')));
                    }
                } else {
                    difference.forEach((v,i)=>lines.push([origin,assembly,chrom,start+i,groups[ref],groups[test],sizes[ref],sizes[test],
                        means[ref][i],means[test][i],ref?-v:v,p[i],adjusted[i],exact?'exact':'Monte Carlo',draws,exact?'NA':20261216].join('\t')));
                }
                if (paired) {
                    lines[0]+='\tdesign\tpairs';
                    for (let j=1;j<lines.length;j++) lines[j]+='\tpaired\t'+sizes[0];
                }
                download((paired?'paired-':'')+(perDonor?'footprint-donors.tsv':'differential-footprints.tsv'),lines.join('\n')+'\n');
            } catch (error) {if (!active.aborted) message.textContent='Export failed. Try a smaller cohort.';}
            finally {finish?.();}
        }
        example.onclick=()=>motifMode()?download('example-sites.bed',exampleSites()):download(isPaired()?'synthetic-pairs.tsv':'synthetic-donors.tsv',cohortExample(isPaired()));
        changes.onclick=()=>exportTable(false,true);
        save.onclick=()=>exportTable(false);
        individual.onclick=()=>exportTable(true);
        demo.onclick=()=>calculate(true);
        run.onclick=()=>{
            if (run.textContent==='Cancel comparison') {reset();message.textContent='Comparison cancelled.';return;}
            calculate(false);
        };
        file.onchange=reset;
        clear.onclick=()=>{reset();tracks.clear();file.value=bed.value='';flank.value='60';message.textContent='Cohort and results cleared.';};
        if (url.searchParams.get('footprint')==='motifs') {
            format.value='motifs';format.onchange();
        }
        signal.addEventListener('abort',reset,{once:true});
    }


    // Cross-library discrimination of supplied cell labels on reciprocal native peaks.
    function labelExample(second) {
        const peaks=Array.from({length:48},(_,i)=>{
            const a=100+i*200+(second?[0,5,12,20][i%4]:0);
            return 'chr1:'+a+'-'+(a+100);
        });
        const lines=['assembly\tGRCh38\tsynthetic','peaks\t'+peaks.join('\t'),'cell\tgroup\tsubtype\tdepth\topen_peaks'];
        let seed=second?1875:3278;
        const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
        for (let i=0;i<160;i++) {
            const group=i<96?'Alpha':'Beta',sub=i<44?'A1':i<88?'A2':i<96?'Rare':'';
            const open=[];
            for (let k=0;k<48;k++) {
                const marker=k<10?i<96:k<20?i>=96:k<30?sub==='A1':k<40?sub==='A2':false;
                if (random()<(marker?(second?0.41:0.5):0.22)) open.push(k+1);
            }
            lines.push(['C'+(i+1),group,sub,50+Math.floor(random()*60)+(i<96?8:0),open.join(',')].join('\t'));
        }
        return lines.join('\n')+'\n';
    }

    async function readLabelLibrary(file,task) {
        if (!file||!file.size||file.size>80*1024*1024) throw Error('Choose a nonempty TSV up to 80 MiB for each library.');
        const peaks=[],cells=[],ids=new Set(),paths=new Set();
        const clean=s=>s&&s.length<=120&&s.trim()===s&&!/^[=+@-]|[\x00-\x1f]/.test(s);
        let assembly,synthetic,line=0,entries=0;
        function consume(text) {
            line++;
            const fields=text.replace(/\r$/,'').split('\t');
            if (line===1) {
                assembly=fields[1];synthetic=fields[2]==='synthetic';
                if (fields[0]!=='assembly'||!['GRCh38','GRCh37','GRCm38','GRCm39'].includes(assembly)||
                    fields.length!==(synthetic?3:2)) throw Error('Check the assembly header.');
            } else if (line===2) {
                if (fields.shift()!=='peaks'||!fields.length||fields.length>200000)
                    throw Error('List 1–200,000 non-overlapping peaks on line 2.');
                for (const id of fields) {
                    const m=/^chr([1-9]\d?|X|Y):(\d{1,10})-(\d{1,10})$/.exec(id);
                    if (!m||+m[1]>(assembly.startsWith('GRCh')?22:19)||+m[2]>=+m[3]||+m[3]>2147483647)
                        throw Error('Check the 0-based primary chromosome intervals on line 2.');
                    peaks.push({chr:m[1]==='X'?23:m[1]==='Y'?24:+m[1],a:+m[2],b:+m[3],id:peaks.length+1});
                }
                peaks.sort((x,y)=>x.chr-y.chr||x.a-y.a);
                if (peaks.some((p,i)=>i&&p.chr===peaks[i-1].chr&&p.a<peaks[i-1].b))
                    throw Error('Remove duplicate or overlapping peaks within each library.');
            } else if (line===3) {
                if (fields.join('\t')!=='cell\tgroup\tsubtype\tdepth\topen_peaks') throw Error('Check the column names on line 3.');
            } else {
                const [id,group,sub,depth,indices]=fields;
                if (fields.length!==5||!clean(id)||ids.has(id)||!clean(group)||(sub&&!clean(sub))||
                    !/^[1-9]\d{0,9}$/.test(depth)||+depth>2147483647)
                    throw Error('Check cell ID, labels and depth on line '+line+'.');
                ids.add(id);paths.add(group+'\t');
                if (sub) paths.add(group+'\t'+sub);
                if (ids.size>20000||paths.size>64) throw Error('Use up to 20,000 cells and 64 label paths per library.');
                const tokens=indices?indices.split(','):[];
                entries+=tokens.length;
                if (entries>12000000) throw Error('Use at most 12 million open peak entries per library.');
                if (tokens.length>+depth) throw Error('Depth is smaller than the open peak count on line '+line+'.');
                const open=new Uint32Array(tokens.length);
                for (let k=0;k<tokens.length;k++) {
                    const val=Number(tokens[k]);
                    if (!Number.isInteger(val)||val<1||val>peaks.length||String(val)!==tokens[k]||(k&&val<=open[k-1]))
                        throw Error('Use increasing, unique peak indices starting at 1 on line '+line+'.');
                    open[k]=val;
                }
                cells.push({group,sub,depth:+depth,open});
            }
        }
        const decoder=new TextDecoder('utf-8',{fatal:true});
        let part='';
        for (let i=0;i<file.size;i+=524288) {
            const buf=await file.slice(i,i+524288).arrayBuffer();
            task.throwIfAborted();
            const lines=(part+decoder.decode(buf,{stream:true})).split('\n');
            part=lines.pop();
            if (part.length>8000000) throw Error('A line exceeds 8 million characters.');
            for (const text of lines) consume(text);
        }
        part+=decoder.decode();
        if (part) consume(part);
        if (!cells.length) throw Error('Include labeled cells after the three header lines.');
        return {assembly,synthetic,paths,cells,peaks};
    }

    function labelAxes(left,right,percent) {
        const maps=[new Uint32Array(left.length+1),new Uint32Array(right.length+1)];
        let i=0,j=0,n=0;
        while (i<left.length&&j<right.length) {
            const x=left[i],y=right[j];
            if (x.chr!==y.chr) {if (x.chr<y.chr) i++;else j++;continue;}
            const bp=Math.min(x.b,y.b)-Math.max(x.a,y.a);
            // Each axis is disjoint. A reciprocal majority guarantees uniqueness.
            if (100*bp>=percent*Math.max(x.b-x.a,y.b-y.a)) maps[0][x.id]=maps[1][y.id]=++n;
            if (x.b<=y.b) i++;
            if (x.b>=y.b) j++;
        }
        return {maps,n};
    }

    function labelAuc(cells,key,sign=1) {
        const ordered=cells.slice().sort((a,b)=>a[key]-b[key]);
        let area=0,neg=0;
        for (let i=0;i<ordered.length;) {
            let j=i,pos=0;
            while (j<ordered.length&&ordered[j][key]===ordered[i][key]) pos+=Number(ordered[j++].target);
            const other=j-i-pos;
            area+=pos*(neg+other/2);
            neg+=other;i=j;
        }
        const auc=area/(neg*(cells.length-neg));
        return sign===1?auc:1-auc;
    }

    function labelMetrics(cells,sign) {
        const bands=new Map();
        for (const cell of cells) {
            const k=Math.floor(Math.log2(cell.depth));
            if (!bands.has(k)) bands.set(k,[]);
            bands.get(k).push(cell);
        }
        let weight=0,count=0,used=0,total=0,control=0;
        for (const group of bands.values()) {
            const a=group.filter(x=>x.target).length,w=Math.min(a,group.length-a);
            if (w<5) continue;
            count++;weight+=w;used+=group.length;
            total+=w*labelAuc(group,'score');
            control+=w*labelAuc(group,'depth',sign);
        }
        return {auc:labelAuc(cells,'score'),depth_auc:labelAuc(cells,'depth',sign),depth_direction:sign,
            bands:count,band_cells:used,weight,within_band_auc:weight?total/weight:null,
            within_band_depth_auc:weight?control/weight:null};
    }

    async function labelComparison(libs,percent,task,report) {
        if (libs[0].synthetic!==libs[1].synthetic) throw Error('Keep synthetic and local libraries separate.');
        if (libs[0].assembly!==libs[1].assembly) throw Error('Choose libraries on the same assembly.');
        if (![80,90].includes(percent)) throw Error('Choose 80% or 90% reciprocal overlap.');
        const {maps,n}=labelAxes(libs[0].peaks,libs[1].peaks,percent);
        if (!n) throw Error('No peaks meet this overlap threshold.');
        const pause=async()=>{await new Promise(resolve=>setTimeout(resolve,0));task.throwIfAborted();};
        const data=[[],[]],rows=[];
        for (const [side,lib] of libs.entries()) {
            const map=maps[side];
            for (const [i,c] of lib.cells.entries()) {
                if (i%500===0) await pause();
                const indices=new Uint32Array(c.open.length);
                let size=0;
                for (const id of c.open) if (map[id]) indices[size++]=map[id];
                if (size) data[side].push({...c,open:indices.subarray(0,size),scale:1/Math.sqrt(size)});
            }
        }
        const paths=Array.from(new Set(libs.flatMap(lib=>[...lib.paths]))).sort();
        for (const [i,path] of paths.entries()) {
            const [group,sub]=path.split('\t');
            const groups=data.map(cells=>{
                const yes=[],no=[];
                for (const c of cells) {
                    if (sub&&(c.group!==group||!c.sub)) continue;
                    ((sub?c.sub===sub:c.group===group)?yes:no).push(c);
                }
                return [yes,no];
            });
            report(i+1,paths.length);
            for (const train of [0,1]) {
                await pause();
                const [a,b]=groups[train],[u,v]=groups[1-train];
                const row={group,sub,train:train?'B':'A',test:train?'A':'B',train_target:a.length,train_other:b.length,
                    test_target:u.length,test_other:v.length};
                rows.push(row);
                if (Math.min(a.length,b.length,u.length,v.length)<30) continue;
                function centroid(cells) {
                    const vector=new Float64Array(n+1);
                    let total=0,squared=0;
                    for (const c of cells) {
                        total+=c.depth;
                        for (const k of c.open) vector[k]+=c.scale;
                    }
                    for (const x of vector) squared+=x*x;
                    return {vector,norm:Math.sqrt(squared),depth:total/cells.length};
                }
                const pos=centroid(a),neg=centroid(b),scores=[];
                for (let k=1;k<=n;k++) pos.vector[k]=pos.vector[k]/pos.norm-neg.vector[k]/neg.norm;
                for (const side of [u,v]) for (const c of side) {
                    let score=0;
                    for (const k of c.open) score+=pos.vector[k];
                    scores.push({target:side===u,score:score*c.scale,depth:c.depth});
                }
                Object.assign(row,labelMetrics(scores,pos.depth>=neg.depth?1:-1));
            }
        }
        return {rows,n,percent,assembly:libs[0].assembly,source:libs[0].synthetic?'synthetic':'local',
            omitted:libs.map((lib,i)=>lib.cells.length-data[i].length)};
    }

    function labelTransfer(host) {
        const card=node('article',null,'atac-card atac-cicero atac-motif-local');
        const controls=()=>node('div',null,'atac-controls'),note=s=>node('p',s,'atac-note');
        const button=s=>{const b=node('button',s);b.type='button';return b;};
        const field=(s,el)=>{const l=node('label',s);l.append(el);return l;};
        const choose=options=>{
            const s=node('select');
            for (const [v,t] of options) s.add(new Option(t,v));
            return s;
        };
        const files=controls(),actions=controls(),help=node('details'),templates=controls();
        files.classList.add('cicero-inputs');
        const inputs=['A','B'].map((k,i)=>{
            const input=node('input'),example=button('Example '+k+' TSV');
            input.type='file';input.accept='.tsv,.txt';
            files.append(field('Library '+k+' TSV',input));
            example.onclick=()=>download('example-'+k,()=>labelExample(i));
            templates.append(example);
            input.onchange=reset;
            return input;
        });
        const cutoff=choose([['80','80%'],['90','90%']]);
        const run=button('Compare labels'),demo=button('Try synthetic example'),clear=button('Clear');
        actions.append(field('Reciprocal peak overlap',cutoff),run,demo,clear);
        help.append(node('summary','File format, examples and methods'),templates,
            note('Use two distinct libraries from the same assembly. In each tab-separated file, start with assembly and GRCh38, GRCh37, GRCm38 or GRCm39. On line 2, write peaks followed by one interval per field. Use non-overlapping, 0-based intervals with exclusive ends, such as chr1:100-200. Include autosomes and X or Y.'),
            note('Line 3 must contain cell, group, subtype, depth and open_peaks in that order. Give each labeled cell a unique ID, a group and an optional subtype. Omit unassigned cells. Depth is the original total peak insertion count. List accessible peak numbers in increasing order, comma-separated, starting at 1 in the order on line 2. Use matching label names in both files.'),
            note('Per file, use up to 80 MiB, 20,000 cells, 200,000 peaks, 12 million open peak entries and 64 group or subtype labels. Keep synthetic markers in example files.'),
            note('An interval must cover the selected fraction of its partner in both directions. Cells with no open peak on this shared axis are excluded. For each group, compare it with other groups. For each subtype, compare it with labeled siblings only. Each library needs 30 cells on each side.'),
            note('The training library supplies two average profiles of normalized binary accessibility. Test cells are ranked by the difference in cosine similarity to those profiles. The depth baseline uses training group means to choose the direction. Within depth bands, scores are calculated separately for each doubling of test depth with at least five cells per side and weighted by the smaller group size.'));
        const message=status(''),output=node('div'),summary=node('div',null,'cicero-counts');
        const filters=controls(),list=node('div',null,'transfer-list'),tally=status('');
        const direction=choose([['','Both directions'],['A','Train A → test B'],['B','Train B → test A']]);
        const view=choose([['','All depths'],['bands','Within depth bands']]);
        const query=node('input'),save=button('Export all TSV');
        query.type='search';query.placeholder='Group or subtype';
        filters.append(field('Direction',direction),field('Comparison',view),field('Find label',query),save);
        output.append(summary,filters,note('AUROC measures how well the test cells separate. A score of 0.5 is chance and 1 is perfect separation. Compare the accessibility score with depth alone. Separation cannot confirm biological identity. The TSV includes all labels and both directions.'),tally,list);
        card.append(node('h3','Do cell labels separate across libraries?'),
            note('Train on one ATAC library and test on the other, then reverse direction. Files and calculations stay in this tab.'),
            files,actions,help,message,output);
        host.append(card);
        let job,data;
        function reset() {
            job?.abort();job=null;data=null;output.hidden=true;
            message.textContent='';summary.replaceChildren();list.replaceChildren();
            query.value=view.value=direction.value='';
            run.textContent='Compare labels';
        }
        function bar(text,value) {
            const wrap=node('div',null,'transfer-score'),track=node('span'),fill=node('span');
            fill.style.width=(value*100)+'%';track.setAttribute('aria-hidden','true');track.append(fill);
            wrap.append(node('span',text),track,node('span',value.toFixed(3)));
            return wrap;
        }
        function render() {
            if (!data) return;
            const q=query.value.trim().toLowerCase(),bands=view.value==='bands';
            let visible=0;
            list.replaceChildren();
            for (const row of data.rows) {
                const label=row.group+(row.sub?' / '+row.sub:'');
                if ((direction.value&&row.train!==direction.value)||!label.toLowerCase().includes(q)) continue;
                visible++;
                const line=node('div',null,'transfer-row'),title=node('div'),scores=node('div');
                title.append(node('span',label),note('Train '+row.train+' → test '+row.test+' · '+row.test_target+' target, '+row.test_other+' other'));
                const value=bands?row.within_band_auc:row.auc;
                if (row.auc==null) scores.append(note('Insufficient support. Training cells · '+row.train_target+' target, '+row.train_other+' other. Each side needs 30 cells in both libraries.'));
                else if (value==null) scores.append(note('No depth band has five test cells on each side.'));
                else {
                    scores.append(bar('Accessibility',value),bar('Depth only',bands?row.within_band_depth_auc:row.depth_auc));
                    if (bands) scores.append(note(row.band_cells+' test cells in '+row.bands+' qualifying depth bands'));
                }
                line.append(title,scores);list.append(line);
            }
            tally.textContent=visible?'Showing '+visible+' of '+data.rows.length+' comparisons.':'No matching labels.';
        }
        async function calculate(example) {
            reset();
            const active=job=new AbortController(),task=active.signal;
            const finish=window.MultiSAIDLoading?.start('Comparing cell labels…',{signal:task});
            run.textContent='Cancel comparison';
            try {
                const libs=[];
                for (let i=0;i<2;i++) {
                    message.textContent='Reading library '+(i?'B':'A')+'…';
                    const file=example?new Blob([labelExample(i)]):inputs[i].files[0];
                    libs.push(await readLabelLibrary(file,task));
                }
                task.throwIfAborted();
                if (!example&&inputs[0].files[0].size===inputs[1].files[0].size) {
                    const hash=async f=>new Uint8Array(await crypto.subtle.digest('SHA-256',await f.arrayBuffer()));
                    const a=await hash(inputs[0].files[0]),b=await hash(inputs[1].files[0]);
                    task.throwIfAborted();
                    if (a.every((v,i)=>v===b[i])) throw Error('Choose two distinct libraries.');
                }
                const result=await labelComparison(libs,+cutoff.value,task,(i,n)=>{message.textContent='Comparing label '+i+' of '+n+'…';});
                task.throwIfAborted();
                data=result;data.example=example;
                const scored=data.rows.filter(r=>r.auc!=null).length;
                for (const [text,value] of [['Matched peaks',data.n.toLocaleString('en-US')],['Scored comparisons',scored+' / '+data.rows.length],
                    ['Excluded cells · A',data.omitted[0]],['Excluded cells · B',data.omitted[1]]]) {
                    const block=node('div',text);block.prepend(node('span',value));summary.append(block);
                }
                message.textContent=(data.source==='synthetic'?'Synthetic example':'Local files')+' · '+data.assembly+' · '+data.percent+'% overlap';
                render();output.hidden=false;
            } catch(e) {
                if (!task.aborted) message.textContent=e.message;
            } finally {
                if (job===active) {job=null;run.textContent='Compare labels';}
                finish?.();
            }
        }
        async function download(name,content) {
            const finish=window.MultiSAIDLoading?.start('Preparing TSV…');
            const snapshot=data;
            try {
                await new Promise(resolve=>setTimeout(resolve,0));
                if (snapshot!==data||signal.aborted) return;
                const href=URL.createObjectURL(new Blob([content()],{type:'text/tab-separated-values'}));
                const a=link('Download',href);a.download='atac-labels-'+name+'.tsv';a.click();
                setTimeout(()=>URL.revokeObjectURL(href),30000);
            } finally {finish?.();}
        }
        save.onclick=()=>download(data.source,()=>{
            const keys=['group','sub','train','test','train_target','train_other','test_target','test_other',
                'auc','depth_auc','depth_direction','bands','band_cells','weight','within_band_auc','within_band_depth_auc'];
            const lines=[['source','assembly','overlap_percent','matched_peaks','excluded_a','excluded_b',...keys]];
            for (const r of data.rows) lines.push([data.source,data.assembly,data.percent,data.n,...data.omitted,...keys.map(k=>r[k]??'NA')]);
            return lines.map(line=>line.join('\t')).join('\n')+'\n';
        });
        query.oninput=direction.onchange=view.onchange=render;
        demo.onclick=()=>calculate(true);
        run.onclick=()=>{if (job) {reset();message.textContent='Comparison cancelled.';} else calculate(false);};
        clear.onclick=()=>{reset();for (const input of inputs) input.value='';cutoff.value='80';message.textContent='Files and results cleared.';};
        cutoff.onchange=()=>{if (data) calculate(data.example);else reset();};
        signal.addEventListener('abort',reset,{once:true});
        reset();
    }

    function parseMotifSites(text) {
        const rows=[],names=new Set(),seen=new Set();
        const id=/^[a-zA-Z0-9][a-zA-Z0-9_.:+-]{0,79}$/;
        for (const [i,line] of text.split(/\r?\n/).entries()) {
            if (!line.trim()||line.startsWith('#')) continue;
            const fields=line.split('\t'),[chrom,a,b,motif,score,strand]=fields;
            const start=Number(a),end=Number(b);
            if (fields.length!==6||!id.test(chrom)||!id.test(motif)||![a,b].every(v=>/^\d{1,10}$/.test(v))||
                start>=end||end>2147483647||!['+','-'].includes(strand)||
                !(score==='.'||(/^\d{1,4}$/.test(score)&&Number(score)<=1000)))
                throw Error('Invalid BED6 at line '+(i+1)+'. Check coordinates, motif, score and strand.');
            const direction=strand==='+'?1:-1;
            // Pick the 5′ central base for an even width, including on the minus strand.
            const half=Math.floor((end-start-1)/2),anchor=direction===1?start+half:end-1-half;
            const key=[chrom,anchor,motif].join('\t');
            if (seen.has(key)) throw Error('Repeated center for '+motif+' at line '+(i+1)+'. Keep one strand per site.');
            seen.add(key);names.add(motif);
            rows.push({chrom,start,end,motif,strand,direction,anchor,line:i+1});
            if (rows.length>2000||names.size>100) throw Error('Use up to 2,000 sites and 100 motif names.');
        }
        if (!rows.length) throw Error('The BED6 file contains no sites.');
        return rows;
    }

    function exampleSites() {
        return Array.from({length:48},(_,i)=>{
            const start=1000+1000*i;
            return ['chrExample',start,start+(i%3?11:12),i<24?'Motif-A':'Motif-B',0,i%2?'-':'+'].join('\t')+'\n';
        }).join('');
    }

    function syntheticSiteValues(site,span) {
        return Float32Array.from({length:2*span+1},(_,i)=>{
            const d=(i-span)*site.direction,scale=site.motif==='Motif-A'?1:0.48;
            const peak=(x,s)=>Math.exp(-(((d-x)/s)**2));
            return (1.8*peak(-23,9)+1.25*peak(25,8)-1.4*peak(0,8))*scale*(1+0.24*Math.sin(site.line))+
                0.25*Math.sin(i*9+site.line*1.2)+0.12*Math.cos(d/3+site.line);
        });
    }

    // The local BigWig reader rereads index blocks on every query. Reuse at most 32 MiB per fit.
    function motifFileCache(file) {
        const blocks=new Map();
        let used=0;
        return {size:file.size,slice(start,end) {
            const key=start+':'+end;
            if (blocks.has(key)) return blocks.get(key);
            const part=file.slice(start,end);
            if (part.size>2**20) return part;
            let buffer;
            const cached={arrayBuffer:async()=>buffer??(buffer=await part.arrayBuffer())};
            while (used+part.size>32*2**20) {
                const oldest=blocks.keys().next().value;
                used-=blocks.get(oldest).size;
                blocks.delete(oldest);
            }
            used+=part.size;cached.size=part.size;blocks.set(key,cached);
            return cached;
        }};
    }

    async function motifProfiles(sites,radius,readSite,active,pause,progress,skipGaps) {
        if (!Number.isInteger(radius)||radius<10||radius>200) throw Error('Use a flank of 10–200 whole bases.');
        const groups=new Map(),excluded=[],width=radius*2+1;
        // Score in genomic orientation, extending by 80 bp in addition to the reader's 30 bp.
        // Every displayed base then has the full set of possible scoring windows.
        const margin=110,span=radius+margin;
        let last=performance.now();
        const cooperate=async()=>{
            if (performance.now()-last>24) {await pause();last=performance.now();}
            active.throwIfAborted();
        };
        for (const [i,site] of sites.entries()) {
            active.throwIfAborted();
            if (i%10===0) progress(i+1,sites.length);
            const {anchor,chrom,motif,direction}=site;
            let values;
            try {
                if (anchor<span||anchor+span>=2147483647) throw Error('Insufficient chromosome context.');
                values=await readSite(site,{chrom,start:anchor-radius-80,end:anchor+radius+81},span);
            } catch(error) {
                active.throwIfAborted();
                if (skipGaps&&/^(?:Insufficient chromosome context\.|Cannot read corrected track\. (?:Missing BigWig signal at |The interval and 30 bases on each side must fit))/.test(error.message)) {
                    excluded.push({...site,reason:error.message});
                    await cooperate();continue;
                }
                throw Error('BED line '+site.line+' · '+error.message);
            }
            if (values.length!==2*span+1||!values.every(Number.isFinite)) throw Error('Incomplete signal on line '+site.line+'.');
            const scored=await scoreFootprint(values,active,cooperate);
            const signal=values.slice(margin,-margin),scores=scored.slice(80,-80);
            if (direction===-1) {signal.reverse();scores.reverse();}
            if (!groups.has(motif)) groups.set(motif,{motif,sites:[],signal:new Float64Array(width),scores:new Float64Array(width)});
            const group=groups.get(motif);
            group.sites.push({...site,signal,scores});
            for (let j=0;j<width;j++) {group.signal[j]+=signal[j];group.scores[j]+=scores[j];}
            await cooperate();
        }
        if (!groups.size) throw Error('No complete sites remain. Check coverage and the assembly.');
        for (const group of groups.values()) {
            for (const series of [group.signal,group.scores]) for (let j=0;j<width;j++) series[j]/=group.sites.length;
        }
        return {groups:[...groups.values()],excluded,radius};
    }

    function motifFootprints(host) {
        const card=node('article',null,'atac-card atac-cicero atac-motif-local atac-footprints fp-sites');
        const note=s=>node('p',s,'atac-note'),controls=()=>node('div',null,'atac-controls');
        const label=(title,input)=>{const l=node('label',title);l.append(input);return l;};
        const button=text=>{const b=node('button',text);b.type='button';return b;};
        const file=accept=>{const f=node('input');f.type='file';f.accept=accept;return f;};
        const track=file('.bw,.bigwig'),bed=file('.bed,.tsv,.txt'),assembly=node('select'),flank=node('input');
        assembly.add(new Option('Choose assembly',''));
        for (const name of ['GRCh38','GRCm38','GRCm39','Synthetic']) assembly.add(new Option(name,name));
        flank.type='number';flank.min='10';flank.max='200';flank.value='60';
        const fields=controls(),actions=controls(),help=node('details'),msg=status('');
        const skip=node('input');skip.type='checkbox';
        fields.append(label('Corrected BigWig',track),label('Motif sites (BED6)',bed),label('Assembly',assembly),label('Flank (bp)',flank));
        const run=button('Profile sites'),demo=button('Try synthetic example'),clear=button('Clear');
        actions.append(run,demo,clear);
        const template=button('Download example BED6'),exampleActions=controls();
        exampleActions.append(template);
        help.append(node('summary','Input format and scoring'),
            note('Use a Tn5 bias-corrected BigWig and a tab-separated BED6 from the same assembly. The selected assembly is your declaration. The file cannot confirm correction or assembly.'),
            note('Each BED row needs chromosome, start, end, motif name, score (0–1000 or .) and strand (+ or -). Use zero-based starts and exclusive ends. Names start with a letter or digit. Use up to 2,000 sites, 100 names and 2 MiB.'),
            note('Offset zero is the middle base, choosing the 5′ one for even lengths. Each site needs the chosen flank plus 110 bp of measured context on each side. We score in genomic order with TOBIAS 0.17.5 defaults and reverse minus-strand profiles.'),
            note('Each complete site contributes equally. BED scores are ignored. Overlapping windows can share signal. Skipping incomplete sites can bias averages. Excluded sites are listed separately.'),exampleActions);
        card.append(node('h3','Compare motif sites'),note('Align corrected signal and footprint scores from one ATAC library, oriented 5′ to 3′. A profile alone cannot establish factor binding.'),
            note('Files stay on this device.'+(standalone?'':' This tool uses files you choose separately from the displayed sample.')),
            fields,label('Skip sites with incomplete coverage',skip),actions,help,msg);
        const output=node('div'),options=controls(),primary=node('select'),peer=node('select'),metric=node('select');
        metric.add(new Option('Footprint score','scores'));metric.add(new Option('Corrected signal','signal'));
        options.append(label('Motif',primary),label('Compare with',peer),label('Measure',metric));
        const fig=node('figure'),legend=node('figcaption'),chart=node('canvas'),axis=node('div',null,'fp-axis');
        const slider=node('input'),stats=node('div',null,'cicero-counts'),summary=note(''),heatKey=note('');
        slider.type='range';slider.step='1';
        chart.width=1440;chart.height=340;chart.setAttribute('role','img');
        fig.append(legend,chart,axis,label('Offset from center (bp)',slider));
        const siteFields=controls(),site=node('select'),siteInfo=note(''),heat=node('canvas');
        heat.setAttribute('role','img');heat.className='fp-heat';
        siteFields.append(label('Inspect site',site));
        const exports=controls(),save=button('Export profiles TSV'),rows=button('Export site values TSV'),omitted=button('Export exclusions TSV');
        exports.append(save,rows,omitted);
        output.append(options,summary,fig,stats,siteFields,heatKey,heat,siteInfo,exports);
        output.hidden=true;card.append(output);host.append(card);
        let job,data;
        const pause=()=>new Promise(resolve=>setTimeout(resolve,0));
        const group=()=>data.groups[+primary.value];
        const other=()=>peer.value===''?null:data.groups[+peer.value];
        const signed=n=>n>0?'+'+n:String(n);
        function reset() {
            job?.abort();job=data=null;msg.textContent='';run.textContent='Profile sites';output.hidden=true;
            for (const el of [site,primary,peer,legend,stats,summary,heatKey,siteInfo]) el.replaceChildren();
            heat.width=1;chart.getContext('2d').clearRect(0,0,chart.width,chart.height);
        }
        function inspect() {
            const a=group(),b=other(),row=a.sites[+site.value],key=metric.value;
            const d=+slider.value,j=d+data.radius;
            slider.setAttribute('aria-valuetext',signed(d)+' bp');
            stats.replaceChildren();
            for (const [title,value] of [['Offset',signed(d)+' bp'],[a.motif,number.format(a[key][j])],
                ...(b?[[b.motif,number.format(b[key][j])],['Difference',number.format(a[key][j]-b[key][j])]]:[])]) {
                const cell=node('div',title);cell.append(node('span',value));stats.append(cell);
            }
            siteInfo.textContent='BED line '+row.line+' · '+row.chrom+' · position '+(row.anchor+row.direction*d)+
                ' (0-based) · '+number.format(row[key][j])+' at '+signed(d)+' bp';
            const ctx=chart.getContext('2d'),w=chart.width,h=chart.height;
            const lines=[a,b].filter(Boolean).map(g=>g[key]);
            const lo=Math.min(0,...lines.flatMap(x=>[...x])),hi=Math.max(0,...lines.flatMap(x=>[...x]));
            const x=i=>i*(w-2)/(2*data.radius)+1,y=v=>h-12-(v-lo)*(h-24)/(hi-lo||1);
            ctx.clearRect(0,0,w,h);
            ctx.fillStyle='#afbac4';ctx.fillRect(0,y(0),w,2);ctx.fillRect(x(data.radius),0,2,h);
            lines.forEach((line,k)=>{
                ctx.beginPath();ctx.lineWidth=4;ctx.strokeStyle=k?'#b85824':'#337ab7';
                line.forEach((v,i)=>ctx.lineTo(x(i),y(v)));ctx.stroke();
            });
            ctx.fillStyle='#243c4c';ctx.fillRect(Math.min(w-3,x(j)-1),0,3,h);
            chart.setAttribute('aria-label',legend.textContent+' · '+signed(d)+' bp · '+stats.innerText);
            const begin=Math.floor(+site.value/40)*40,subset=a.sites.slice(begin,begin+40);
            heat.width=2*data.radius+1;heat.height=subset.length*8;
            const c=heat.getContext('2d'),scale=a.max[key]||1;
            subset.forEach((s,k)=>{
                s[key].forEach((v,i)=>{
                    c.fillStyle=v<0?'rgba(184,88,36,'+(-v/scale)+')':'rgba(51,122,183,'+(v/scale)+')';
                    c.fillRect(i,8*k,1,7);
                });
            });
            c.strokeStyle='#223c50';c.strokeRect(.5,(+site.value-begin)*8+.5,heat.width-1,6);
            heat.setAttribute('aria-label',a.motif+' sites '+(begin+1)+'–'+(begin+subset.length)+'. '+siteInfo.textContent);
            summary.textContent='Mean '+metric.selectedOptions[0].text.toLowerCase()+' · '+number.format(lo)+' to '+number.format(hi)+' · 5′ to 3′';
            heatKey.textContent=a.motif+' sites '+(begin+1)+'–'+(begin+subset.length)+' of '+a.sites.length+
                '. Darker blue indicates higher values.'+(key==='signal'?' Orange indicates negative signal.':'');
        }
        function redraw() {
            const a=group(),b=other();
            legend.replaceChildren();
            for (const g of [a,b].filter(Boolean)) legend.append(node('span',g.motif+' · '+g.sites.length+(g.sites.length===1?' site':' sites')));
            inspect();
        }
        function selectGroup() {
            const prev=peer.value,a=group();
            peer.replaceChildren(new Option('None',''));
            data.groups.forEach((g,i)=>{if (g!==a) peer.add(new Option(g.motif,String(i)));});
            if (prev!==''&&prev!==primary.value) peer.value=prev;
            else if (prev!==''&&peer.options.length>1) peer.selectedIndex=1;
            site.replaceChildren(...a.sites.map((s,i)=>new Option((i+1)+' · '+s.chrom+':'+s.start+'–'+s.end+' ('+s.strand+')',String(i))));
            redraw();
        }
        primary.onchange=selectGroup;
        peer.onchange=metric.onchange=redraw;
        site.onchange=slider.oninput=inspect;
        function fraction(e,axis) {
            const rect=e.currentTarget.getBoundingClientRect();
            return Math.max(0,Math.min(1,axis==='x'?(e.clientX-rect.left)/rect.width:(e.clientY-rect.top)/rect.height));
        }
        chart.onclick=heat.onclick=e=>{
            if (!data) return;
            if (e.currentTarget===heat) {
                const begin=Math.floor(+site.value/40)*40,n=heat.height/8;
                site.selectedIndex=begin+Math.min(n-1,Math.floor(fraction(e,'y')*n));
            }
            slider.value=String(Math.round(fraction(e,'x')*data.radius*2)-data.radius);inspect();
        };
        function download(file,parts) {
            const href=URL.createObjectURL(new Blob(parts,{type:'text/tab-separated-values;charset=utf-8'}));
            const a=link('Download',href);a.download=file;a.click();
            setTimeout(()=>URL.revokeObjectURL(href),30000);
        }
        async function execute(label,work) {
            if (job) return;
            const active=(job=new AbortController()).signal;
            const finish=window.MultiSAIDLoading?.start(label,{signal:active});
            run.textContent='Cancel';
            try {await pause();active.throwIfAborted();await work(active);}
            catch (error) {if (!active.aborted) msg.textContent=error.message;}
            finally {
                if (job?.signal===active) {job=null;run.textContent='Profile sites';}
                finish?.();
            }
        }
        function calculate(example) {
            reset();
            const file=track.files[0],locations=bed.files[0],radius=flank.valueAsNumber,build=example?'Synthetic':assembly.value;
            const skipGaps=skip.checked;
            if (!example&&(!file||!locations||!build)) {msg.textContent='Choose a corrected BigWig, a BED6 file and an assembly.';return;}
            if (!example&&locations.size>2*1024*1024) {msg.textContent='Use a BED6 file up to 2 MiB.';return;}
            execute('Profiling motif sites…',async active=>{
                const sites=parseMotifSites(example?exampleSites():await locations.text());
                active.throwIfAborted();
                const cache=example?null:motifFileCache(file);
                const readSite=async(site,region,span)=>example?syntheticSiteValues(site,span):
                    (await readCorrectedTrack(cache,region,active)).values;
                const result=await motifProfiles(sites,radius,readSite,active,pause,(i,n)=>{
                    msg.textContent='Reading site '+i+' of '+n+'…';
                },skipGaps);
                active.throwIfAborted();
                data={...result,source:example?'synthetic':'local',assembly:build};
                data.groups.forEach((g,i)=>{
                    g.max={};
                    for (const key of ['signal','scores']) {
                        let max=0;
                        for (const row of g.sites) for (const v of row[key]) max=Math.max(max,Math.abs(v));
                        g.max[key]=max;
                    }
                    primary.add(new Option(g.motif,String(i)));
                });
                slider.min=String(-radius);slider.max=String(radius);slider.value='0';
                axis.replaceChildren(...[-radius,0,radius].map(d=>node('span',signed(d)+' bp')));
                metric.value='scores';
                omitted.hidden=!data.excluded.length;
                msg.textContent=(example?'Synthetic example':'Local files')+' · '+build+' · '+
                    (sites.length-data.excluded.length)+' of '+sites.length+' sites · '+data.groups.length+' motif groups · '+
                    data.excluded.length+' excluded';
                output.hidden=false;selectGroup();
                if (data.groups.length>1) {peer.selectedIndex=1;redraw();}
            });
        }
        function exportData(kind) {
            if (!data) return;
            execute('Preparing motif export…',async active=>{
                const {source,assembly,groups,radius,excluded}=data;
                const header=['source','assembly','flank_bp','motif'];
                const details=['bed_line','chrom','start0','end_exclusive','strand','anchor0'];
                const fields=r=>[r.line,r.chrom,r.start,r.end,r.strand,r.anchor];
                const parts=[];
                const line=row=>row.join('\t')+'\n';
                if (kind==='exclusions') {
                    parts.push(line([...header,...details,'reason']));
                    for (const r of excluded) parts.push(line([source,assembly,radius,r.motif,...fields(r),r.reason]));
                } else {
                    const all=kind==='sites';
                    parts.push(line([...header,...(all?[...details,'position0']:['sites']),'offset_bp',
                        ...(all?['corrected','footprint_score']:['mean_corrected','mean_footprint_score'])]));
                    let count=0;
                    for (const g of groups) for (const r of all?g.sites:[g]) {
                        const prefix=[source,assembly,radius,g.motif,...(all?fields(r):[g.sites.length])];
                        const block=[];
                        for (let j=0;j<r.signal.length;j++) {
                            const d=j-radius;
                            block.push(line([...prefix,...(all?[r.anchor+r.direction*d]:[]),d,r.signal[j],r.scores[j]]));
                        }
                        parts.push(new Blob(block));
                        if (++count%12===0) {await pause();active.throwIfAborted();}
                    }
                }
                active.throwIfAborted();
                download('motif-'+kind+'.tsv',parts);
            });
        }
        template.onclick=()=>execute('Preparing example sites…',()=>download('example-sites.bed',[exampleSites()]));
        save.onclick=()=>exportData('profiles');rows.onclick=()=>exportData('sites');omitted.onclick=()=>exportData('exclusions');
        track.onchange=bed.onchange=assembly.onchange=skip.onchange=flank.oninput=reset;
        run.onclick=()=>{if (job) {reset();msg.textContent='Cancelled.';} else calculate(false);};
        demo.onclick=()=>calculate(true);
        clear.onclick=()=>{reset();track.value=bed.value=assembly.value='';flank.value='60';skip.checked=false;msg.textContent='Files and results cleared.';};
        signal.addEventListener('abort',reset,{once:true});
    }

    function parseDonorDepth(text) {
        const lines=text.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n').replace(/\n+$/,'').split('\n');
        if (lines.shift()!==motifDepthHeader.join('\t')||!lines.length||lines.length>5000)
            throw Error('Choose an Export depth TSV file with 1–5,000 motif rows.');
        const motifs=new Map();
        let design;
        const numeric=s=>s==='NA'?null:/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(s)&&Math.abs(Number(s))<=1e100?Number(s):NaN;
        const group=s=>/^[\p{L}\p{N}][\p{L}\p{N}\p{M} ._:+()/-]{0,99}$/u.test(s)&&s===s.trim();
        for (const [i,line] of lines.entries()) {
            const f=line.split('\t'),[source,id,a,b,width,minimum]=f;
            const bad=()=>{throw Error('Check motif, groups, settings and support on row '+(i+2)+'.');};
            if (f.length!==13||!['synthetic','local'].includes(source)||!group(a)||!group(b)||a===b||
                !/^[a-zA-Z0-9][a-zA-Z0-9._:+-]{0,149}$/.test(id)||motifs.has(id)||
                !['1','2'].includes(width)||!['5','10','20'].includes(minimum)) bad();
            const settings=[source,a,b,width,minimum];
            if (!design) design=settings;
            if (settings.some((s,k)=>s!==design[k])) bad();
            const raw=numeric(f[6]),delta=numeric(f[7]);
            if (Number.isNaN(raw)||Number.isNaN(delta)||!f.slice(9).every(s=>/^(0|[1-9]\d{0,4})$/.test(s))) bad();
            const [bands,left,right,weight]=f.slice(9).map(Number);
            if (delta===null) {
                if (f[8]!=='Insufficient support'||bands||left||right||weight) bad();
            } else {
                const state=!delta||!raw?'Zero difference':Math.sign(delta)===Math.sign(raw)?'Same direction':'Direction changed';
                if (f[8]!==state||raw===null||!bands||left+right>20000||weight<bands*Number(minimum)||
                    weight>Math.min(left,right)||(bands===1&&weight!==Math.min(left,right))) bad();
            }
            motifs.set(id,{raw,delta,weight,bands,left,right});
        }
        return {design,motifs};
    }

    function donorSignTest(positive,negative) {
        const n=positive+negative;
        if (n<2) return null;
        let term=1,tail=1;
        for (let k=1;k<=Math.min(positive,negative);k++) {
            term=term*(n-k+1)/k;
            tail+=term;
        }
        return Math.min(1,2*tail/2**n);
    }

    function summarizeDonors(name,donors) {
        const values=donors.map(d=>d.motifs.get(name));
        const included=values.filter(v=>v?.delta!=null),n=included.length;
        const absent=values.filter(v=>!v).length;
        const positive=included.filter(v=>v.delta>0).length,negative=included.filter(v=>v.delta<0).length;
        const mean=(items,key)=>items.reduce((s,v)=>s+v[key],0)/items.length;
        const raw=n>=2?mean(included,'raw'):null,delta=n>=2?mean(included,'delta'):null;
        const ordered=included.map(v=>v.delta).sort((a,b)=>a-b);
        const median=n<2?null:(ordered[Math.floor(n/2)]+ordered[Math.floor((n-1)/2)])/2;
        // Recompute without subtraction to avoid cancellation when a donor dominates.
        const omissions=values.map(v=>n>=3&&v?.delta!=null?mean(included.filter(w=>w!==v),'delta'):null);
        const valid=omissions.filter(x=>x!==null);
        return {name,values,n,absent,unsupported:values.length-absent-n,raw,delta,median,positive,negative,
            zero:n-positive-negative,p:donorSignTest(positive,negative),q:null,omissions,
            low:valid.length?Math.min(...valid):null,high:valid.length?Math.max(...valid):null,
            changed:valid.length?valid.filter(v=>Math.sign(v)!==Math.sign(delta)).length:null};
    }

    async function compareDonorDepth(files,active,pause) {
        if (files.length<2||files.length>32||files.some(f=>f.size>8*1024**2)||
            files.reduce((s,f)=>s+f.size,0)>64*1024**2)
            throw Error('Choose 2–32 depth exports up to 8 MiB each and 64 MiB combined.');
        const donors=[],names=new Set(),identities=new Set();
        for (const [index,file] of files.entries()) {
            active.throwIfAborted();
            const contents=await file.text();
            active.throwIfAborted();
            let d;
            try {d=parseDonorDepth(contents);}
            catch(e) {throw Error('Donor '+(index+1)+' · '+e.message);}
            if (donors.length&&d.design.some((s,k)=>s!==donors[0].design[k]))
                throw Error('Use the same group order, depth settings and source type for every donor.');
            const ids=[...d.motifs.keys()].sort();
            const identity=JSON.stringify(ids.map(id=>[id,d.motifs.get(id)]));
            if (identities.has(identity)) throw Error('Duplicate results for donor '+(index+1)+'. Use one export per independent donor.');
            identities.add(identity);
            for (const id of ids) names.add(id);
            if (names.size>5000) throw Error('Use at most 5,000 distinct motif IDs across donors.');
            donors.push(d);await pause();
        }
        const rows=[];
        for (const name of names) {
            if (rows.length%128===0) await pause();
            active.throwIfAborted();
            rows.push(summarizeDonors(name,donors));
        }
        // Benjamini–Hochberg uses the full union, including untestable motifs in the family size.
        const tested=rows.filter(r=>r.p!==null).sort((a,b)=>a.p-b.p);
        let q=1;
        for(let i=tested.length-1;i>=0;i--) {
            q=Math.min(q,tested[i].p*rows.length/(i+1));
            tested[i].q=q;
        }
        rows.sort((a,b)=>(b.n>=2?Math.abs(b.delta):-1)-(a.n>=2?Math.abs(a.delta):-1)||
            (a.name<b.name?-1:1));
        return {design:donors[0].design,count:donors.length,rows};
    }

    function donorExample(i) {
        const effects=[1+i/20,-0.9,-0.2+(i===0?2:0),i%2===0?-0.4:0.55,0,0.24,i<2?null:0.16,i===0?0.08:null];
        const data={a:'Early',b:'Late',results:[]},checks=new Map();
        for (const [j,effect] of effects.entries()) {
            if (j===5&&i>=6) continue;
            const raw=j===1?0.42:effect===null?0.3:effect+0.05*(i-3);
            const r={name:'Demo-'+String(j+1).padStart(2,'0'),delta:raw};
            data.results.push(r);
            const count=effect===null?0:1;
            checks.set(r,{delta:effect,count,a:count*(20+i),b:count*20,weight:count*20,
                state:!count?'Insufficient support':!effect||!raw?'Zero difference':
                    Math.sign(effect)===Math.sign(raw)?'Same direction':'Direction changed'});
        }
        return motifDepthTSV(data,'synthetic',checks,1,10);
    }

    async function donorExport(data,individual,active,pause) {
        const head=['source','group_a','group_b','bands_per_doubling','minimum_per_group','donors','motif'];
        const fields=individual?['donor','status','raw_b_minus_a','weighted_b_minus_a','shared_bands',
            'included_a','included_b','total_weight','mean_without_donor']:
            ['supported','absent','unsupported','mean_raw','mean_weighted','median_weighted','positive','negative',
                'zero','sign_p','sign_bh','omission_min','omission_max','omission_sign_changes'];
        const parts=[[...head,...fields].join('\t')+'\n'];
        let buffer=[];
        for (const [i,r] of data.rows.entries()) {
            const prefix=[...data.design,data.count,r.name];
            const write=values=>buffer.push([...prefix,...values].map(v=>v??'NA').join('\t')+'\n');
            if (individual) {
                r.values.forEach((v,j)=>write([j+1,!v?'Absent':v.delta===null?'Insufficient support':'Included',
                    v?.raw,v?.delta,v?.bands,v?.left,v?.right,v?.weight,r.omissions[j]]));
            } else write([r.n,r.absent,r.unsupported,r.raw,r.delta,r.median,r.positive,r.negative,r.zero,
                r.p,r.q,r.low,r.high,r.changed]);
            if (i%128===0) {
                parts.push(buffer.join(''));buffer=[];
                await pause();active.throwIfAborted();
            }
        }
        parts.push(buffer.join(''));
        return new Blob(parts,{type:'text/tab-separated-values;charset=utf-8'});
    }

    function donorMotifs(host) {
        const card=node('article',null,'atac-card atac-cicero atac-motif-local motif-donors');
        const note=s=>node('p',s,'atac-note'),controls=()=>node('div',null,'atac-controls');
        const button=text=>{const b=node('button',text);b.type='button';return b;};
        const field=(name,input)=>{const label=node('label',name);label.append(input);return label;};
        const input=node('input'),files=controls(),run=button('Compare donors'),demo=button('Try synthetic example'),clear=button('Clear');
        input.type='file';input.accept='.tsv,.txt';input.multiple=true;
        files.append(field('Depth TSV files',input),run,demo,clear);
        const help=node('details'),steps=node('ol'),message=status('');
        for (const s of ['In chromVAR Deviations, load one library and choose Compare cell groups. Assign groups A and B.',
            'Choose Compare all motifs, then Check depth sensitivity and Export depth TSV. Save one file per donor.',
            'Repeat with the same group order, assembly, motif definitions, preprocessing and band settings. Select all files together here.'])
            steps.append(node('li',s));
        help.append(node('summary','Prepare files and interpret results'),steps,
            note('Use 2–32 independent donors, up to 8 MiB per file, 64 MiB total and 5,000 distinct motif IDs. The browser checks group names, order and depth settings. It cannot verify donor identity, genome or preprocessing. Use anonymous filenames.'),
            note('Each donor contributes one B − A difference in mean chromVAR Z. Both averages use the same donors with shared depth support. Missing motifs and unsupported donors are excluded. Two contributing donors are needed for a mean and three for omissions.'),
            note('The two-sided exact sign test uses the direction of each depth-weighted difference, excluding exact zeros. It requires at least two nonzero donors and assumes independent, equally likely signs under the null. BH adjustment includes all uploaded motifs. Small effects near zero can change direction.'),
            note('These summaries cannot establish binding or a disease effect. All processing stays in this tab. Filenames are shown only here.'),
            link('Open chromVAR Deviations','#motif-deviations'));
        const output=node('div'),order=node('details'),names=node('ol'),tools=controls(),find=node('input');
        order.append(node('summary','Donor order'),names);find.type='search';find.placeholder='Motif ID';
        const view=node('select'),pick=node('select'),back=button('Previous motif'),next=button('Next motif');
        for (const s of ['All motifs','Every donor supported','Sign changes on omission','Partial coverage','Insufficient support'])
            view.add(new Option(s,s));
        tools.append(field('Find motif',find),field('Show',view));
        const selection=controls(),position=status('');
        selection.append(field('Ranked motif',pick),back,next,position);
        const chart=node('div',null,'donor-chart'),summary=node('div',null,'cicero-counts'),detail=note('');
        const key=node('div',null,'donor-key');
        key.append(node('span','Raw'),node('span','Depth weighted'));
        const axis=node('div',null,'donor-axis'),panel=node('div');
        panel.append(summary,detail,key,axis,chart);
        const actions=controls(),save=button('Export motif summary TSV'),individual=button('Export donor details TSV');
        actions.append(save,individual);
        output.append(order,tools,selection,panel,actions,note('Both exports include every motif. Donor numbers follow the order shown above.'));
        output.hidden=true;
        card.append(node('h3','Compare cell groups across donors'),
            note('Check whether a chromVAR difference between two cell groups holds across donors. Use one depth export per donor. Each donor has equal weight.'),
            files,help,message,output);
        host.append(card);
        const pause=()=>new Promise(resolve=>setTimeout(resolve,0));
        const fmt=n=>n==null?'NA':number.format(n);
        let data,visible=[],job;
        function reset() {
            job?.abort();job=null;data=null;visible=[];
            output.hidden=true;order.open=false;find.value='';view.selectedIndex=0;
            message.textContent=detail.textContent=position.textContent='';
            run.textContent='Compare donors';
            for (const el of [names,pick,chart,summary,axis]) el.replaceChildren();
        }
        function draw() {
            const i=pick.selectedIndex,r=visible[i];
            panel.hidden=!r;
            back.disabled=i<=0;next.disabled=i<0||i===visible.length-1;
            position.textContent=r?(i+1)+' of '+visible.length:'No matching motifs';
            if (!r) return;
            summary.replaceChildren();
            for (const [label,value] of [['Supported donors',r.n+' / '+data.count],['Mean raw',fmt(r.raw)],
                ['Mean weighted',fmt(r.delta)],['Median weighted',fmt(r.median)],['Sign test P',fmt(r.p)],['BH-adjusted P',fmt(r.q)]]) {
                const cell=node('div',label);cell.append(node('span',value));summary.append(cell);
            }
            detail.textContent=r.positive+' positive · '+r.negative+' negative · '+r.zero+' zero · '+r.absent+' absent · '+
                r.unsupported+' without shared depth support. '+(r.changed===null?'Omission analysis needs three supported donors.':
                'Leave-one-out means range from '+fmt(r.low)+' to '+fmt(r.high)+'. Direction changes in '+r.changed+' of '+r.n+' omissions, counting a change to or from zero.');
            const scale=Math.max(...r.values.map(v=>v?.delta==null?0:Math.max(Math.abs(v.raw),Math.abs(v.delta))))||1;
            const x=v=>50+50*v/scale;
            axis.replaceChildren(...['−'+fmt(scale),'0','+'+fmt(scale)].map(t=>node('span',t)));
            chart.replaceChildren();
            for (const [j,v] of r.values.entries()) {
                const line=node('div',null,'donor-line');
                line.append(node('span','Donor '+(j+1)));
                if (!v||v.delta===null) {
                    line.append(node('span',v?'Insufficient support · raw '+fmt(v.raw):'Motif absent','donor-missing'));
                } else {
                    const track=node('div',null,'donor-track'),bar=node('span');
                    track.setAttribute('aria-hidden','true');
                    bar.style.left=x(Math.min(v.raw,v.delta))+'%';
                    bar.style.width=Math.abs(x(v.raw)-x(v.delta))+'%';track.append(bar);
                    for (const value of [v.raw,v.delta]) {
                        const dot=node('i');dot.style.left=x(value)+'%';track.append(dot);
                    }
                    line.append(track,node('span',fmt(v.raw)+' → '+fmt(v.delta)+' · Without donor '+fmt(r.omissions[j])));
                }
                chart.append(line);
            }
        }
        function filter() {
            if (!data) return;
            const term=find.value.trim().toLowerCase();
            visible=data.rows.filter(r=>r.name.toLowerCase().includes(term)&&
                [true,r.n===data.count,r.changed>0,r.n>=2&&r.n<data.count,r.n<2][view.selectedIndex]);
            const options=document.createDocumentFragment();
            for (const [i,r] of visible.entries()) options.append(new Option(r.name+' · '+fmt(r.delta),String(i)));
            pick.replaceChildren(options);draw();
        }
        find.oninput=view.onchange=filter;pick.onchange=draw;
        back.onclick=()=>{pick.selectedIndex--;draw();};
        next.onclick=()=>{pick.selectedIndex++;draw();};
        async function perform(label,action) {
            const active=(job=new AbortController()).signal;
            const finish=window.MultiSAIDLoading?.start(label,{signal:active});
            run.textContent='Cancel';
            try {await pause();active.throwIfAborted();await action(active);}
            catch(e) {if (!active.aborted) message.textContent=e.message;}
            finally {
                if(job?.signal===active) {job=null;run.textContent='Compare donors';}
                finish?.();
            }
        }
        function calculate(example) {
            reset();
            const files=example?Array.from({length:8},(_,i)=>new File([donorExample(i)],'Example-'+(i+1)+'.tsv')):Array.from(input.files);
            perform('Comparing donors…',async active=>{
                const result=await compareDonorDepth(files,active,pause);
                active.throwIfAborted();data=result;
                const [source,a,b,width,minimum]=data.design;
                for (const f of files) names.append(node('li',f.name));
                message.textContent=(source==='synthetic'?'Synthetic data':'Local data')+' · '+b+' − '+a+
                    ' · '+files.length+' donors · '+data.rows.length+' motifs · '+(width==='1'?'2×':'√2×')+
                    ' depth bands · minimum '+minimum+' per group. Ranked by absolute weighted mean.';
                filter();output.hidden=false;
            });
        }
        function download(all) {
            if (!data||job) return;
            perform('Preparing donor export…',async active=>{
                const blob=await donorExport(data,all,active,pause);
                active.throwIfAborted();
                const href=URL.createObjectURL(blob),a=link('Download',href);
                a.download='chromvar-donor-'+(all?'details':'summary')+'.tsv';a.click();
                setTimeout(()=>URL.revokeObjectURL(href),30000);
            });
        }
        save.onclick=()=>download(false);individual.onclick=()=>download(true);
        input.onchange=reset;
        run.onclick=()=>{if (job) {reset();message.textContent='Cancelled.';} else calculate(false);};
        demo.onclick=()=>calculate(true);
        clear.onclick=()=>{reset();input.value='';message.textContent='Files and results cleared.';};
        signal.addEventListener('abort',reset,{once:true});
    }

    const pairedHeader='gene\tregion\tdonor\tcondition\tcells\trna_umi\tatac_insertions\trna_library\tatac_library';

    function pairedExample() {
        const lines=[pairedHeader];
        for (let k=0;k<12;k++) for (let i=0;i<14;i++) {
            const group=i<9?'A':'B',x=(i*5+Math.floor(k/4)*4)%14;
            const counts=[5+x*2,35-x*2,(i*7+k)%13,(i*11+k)%21];
            lines.push(['Gene'+(1+Math.floor(k/4)),'Region'+(k+1),'D'+(i+1),group,100+i,
                5+x*3,counts[k%4],100000+i*50,50000+i*20].join('\t'));
        }
        return lines.join('\n')+'\n';
    }

    async function pairedCounts(text,task,pause) {
        const lines=text.replace(/^\uFEFF/,'').trimEnd().split(/\r?\n/);
        const extended=pairedHeader+'\trna_log_cpm\tatac_log_cpm';
        const supplied=lines[0]===extended;
        if (!supplied&&lines[0]!==pairedHeader) throw Error('Use the header and column order in the example TSV.');
        if (lines.length>100001) throw Error('Use up to 100,000 donor rows.');
        const pairs=new Map(),design=new Map(),rna=new Map(),atac=new Map(),blocks=new Map();
        const valid=/^[A-Za-z0-9][A-Za-z0-9_.:+-]{0,99}$/;
        for (let i=1;i<lines.length;i++) {
            if (i%1000===0) {await pause();task.throwIfAborted();}
            const row=lines[i].split('\t'),[gene,region,id,condition]=row;
            const fail=why=>{throw Error('Row '+(i+1)+' · '+why);};
            if (row.length!==(supplied?11:9)||!row.slice(0,4).every(v=>valid.test(v)))
                fail('Check the columns and identifiers.');
            const raw=row.slice(4,9),[cells,umi,cuts,rDepth,aDepth]=raw.map(Number);
            if (!raw.every(v=>/^\d+$/.test(v)&&Number.isSafeInteger(+v))||!cells||!rDepth||!aDepth||umi>rDepth||cuts>aDepth)
                fail('Use whole counts within library totals and positive cell and library sizes.');
            if (supplied&&![umi/rDepth,cuts/aDepth].every((v,k)=>row[9+k].trim()&&
                Math.abs(Number(row[9+k])-Math.log1p(v*1e6))<1e-10)) fail('Normalized values disagree with counts.');
            if (!design.has(id)) {
                if (design.size>=64) fail('Use up to 64 donors.');
                if (!blocks.has(condition)) blocks.set(condition,[]);
                blocks.get(condition).push(design.size);
                design.set(id,{id,condition,cells,rDepth,aDepth});
            }
            const donor=design.get(id);
            if (donor.condition!==condition||donor.cells!==cells||donor.rDepth!==rDepth||donor.aDepth!==aDepth)
                fail('The condition, paired cell count and library totals must agree within each donor.');
            for (const [seen,name,count,assay] of [[rna,gene,umi,'RNA'],[atac,region,cuts,'ATAC']]) {
                const key=name+'\t'+id;
                if (seen.has(key)&&seen.get(key)!==count) fail(assay+' count changed for the same donor and feature.');
                seen.set(key,count);
            }
            const key=gene+'\t'+region;
            if (!pairs.has(key)) {
                if (pairs.size>=2000) fail('Use up to 2,000 gene and region pairs.');
                pairs.set(key,{gene,region,values:new Map()});
            }
            const pair=pairs.get(key);
            if (pair.values.has(id)) fail('Duplicate donor for this gene and region.');
            pair.values.set(id,{umi,cuts});
        }
        if (design.size<8) throw Error('Supply at least eight independent donors.');
        if ([...blocks.values()].some(ids=>ids.length<2)) throw Error('Each condition needs at least two independent donors.');
        for (const pair of pairs.values()) if (pair.values.size!==design.size)
            throw Error(pair.gene+' · '+pair.region+' needs one observation per donor. Include measured zeros.');
        return {pairs:[...pairs.values()],donors:[...design.values()],blocks};
    }

    // PCG XSL RR 128/64 using NumPy PCG64(20261203) initial state.
    async function pairedPermutations(blocks,n,task,pause) {
        let state=136644551520179322441460957214220966543n;
        const mask=(1n<<64n)-1n;
        function random() {
            state=BigInt.asUintN(128,state*47026247687942121848144207491837523525n+78088695783551449397188252822823702339n);
            const word=((state>>64n)^state)&mask,rot=state>>122n;
            return Number((((word>>rot)|(word<<(64n-rot)))&mask)>>11n);
        }
        const indices=new Uint8Array(n*9999),keys=new Float64Array(n);
        for (const group of [...blocks.keys()].sort()) {
            const ids=blocks.get(group);
            for (let row=0;row<9999;row++) {
                if (row%512===0) {await pause();task.throwIfAborted();}
                for (const i of ids) keys[i]=random();
                const order=ids.slice().sort((a,b)=>keys[a]-keys[b]);
                for (let i=0;i<ids.length;i++) indices[row*n+ids[i]]=order[i];
            }
        }
        return indices;
    }

    function pairedResiduals(values,blocks,omit=-1) {
        const result=new Float64Array(values.length);
        const ids=values.map((_,i)=>i).filter(i=>i!==omit).sort((i,j)=>values[i]-values[j]);
        for (let i=0;i<ids.length;) {
            let j=i+1;
            while (j<ids.length&&values[ids[j]]===values[ids[i]]) j++;
            for (let k=i;k<j;k++) result[ids[k]]=(i+j+1)/2;
            i=j;
        }
        let norm=0;
        for (const group of blocks.values()) {
            let sum=0,count=0;
            for (const i of group) if (i!==omit) {sum+=result[i];count++;}
            for (const i of group) if (i!==omit) {result[i]-=sum/count;norm+=result[i]**2;}
        }
        if (norm<1e-24) return null;
        norm=Math.sqrt(norm);
        for (const i of ids) result[i]/=norm;
        return result;
    }

    async function pairedAnalysis(text,task,pause,report) {
        return fitPaired(await pairedCounts(text,task,pause),task,pause,report);
    }

    async function fitPaired({pairs,donors,blocks},task,pause,report) {
        const n=donors.length,order=await pairedPermutations(blocks,n,task,pause);
        const rows=[],excluded=[];
        const dot=(a,b)=>{
            if (!a||!b) return null;
            const rho=a.reduce((s,x,i)=>s+x*b[i],0);
            // A numerically zero omission must never count as a stable direction.
            return Math.abs(rho)<=1e-12?0:Math.min(1,Math.max(-1,rho));
        };
        let last=performance.now();
        for (const [i,pair] of pairs.entries()) {
            if (!i||performance.now()-last>22) {
                report(i,pairs.length);await pause();task.throwIfAborted();last=performance.now();
            }
            const x=donors.map(d=>pair.values.get(d.id).cuts/d.aDepth);
            const y=donors.map(d=>pair.values.get(d.id).umi/d.rDepth);
            const a=pairedResiduals(x,blocks),b=pairedResiduals(y,blocks);
            const rho=dot(a,b);
            const insufficient=Math.min(x.filter(Boolean).length,y.filter(Boolean).length)<8;
            if (insufficient||rho===null) {
                excluded.push({...pair,reason:insufficient?'Fewer than eight positive donors in an assay':'Constant adjusted ranks'});
                continue;
            }
            let extreme=0;
            for (let r=0;r<order.length;r+=n) {
                let nullRho=0;
                for (let j=0;j<n;j++) nullRho+=a[j]*b[order[r+j]];
                if (Math.abs(nullRho)>=Math.abs(rho)-1e-12) extreme++;
            }
            const loo=donors.map((d,k)=>dot(pairedResiduals(x,blocks,k),pairedResiduals(y,blocks,k)));
            const valid=loo.filter(v=>v!==null);
            rows.push({...pair,x,y,rho,p:(extreme+1)/10000,loo,count:valid.length,
                min:valid.length?Math.min(...valid):null,max:valid.length?Math.max(...valid):null,
                stable:valid.length===n&&valid.every(v=>v*rho>0)});
        }
        rows.sort((a,b)=>a.p-b.p||Math.abs(b.rho)-Math.abs(a.rho));
        let q=1;
        for (let i=rows.length-1;i>=0;i--) rows[i].fdr=q=Math.min(q,rows[i].p*rows.length/(i+1));
        return {rows,excluded,donors,blocks};
    }

    async function pairedRerun(full,id,task,pause,report) {
        const omitted=full.donors.find(d=>d.id===id);
        if (!omitted) throw Error('Choose a donor from the current analysis.');
        const donors=full.donors.filter(d=>d!==omitted);
        if (donors.length<8) throw Error('At least eight donors must remain after omission.');
        if (full.blocks.get(omitted.condition).length<=2)
            throw Error('At least two donors must remain in each condition.');
        const blocks=new Map();
        donors.forEach(({condition},i)=>{
            if (!blocks.has(condition)) blocks.set(condition,[]);
            blocks.get(condition).push(i);
        });
        // Recheck every input pair, independent of the active plot and result filters.
        const original=[...full.rows,...full.excluded];
        const pairs=original.map(({gene,region,values})=>({gene,region,values}));
        const fit=await fitPaired({donors,blocks,pairs},task,pause,report);
        task.throwIfAborted();
        const key=r=>r.gene+'\t'+r.region;
        const index=new Map([...fit.rows,...fit.excluded].map(r=>[key(r),r]));
        const rows=original.map(before=>{
            const after=index.get(key(before));
            const delta=before.reason||after.reason?null:after.rho-before.rho;
            const change=after.reason?(before.reason?'Excluded in both':'No longer eligible'):
                before.reason?'Newly eligible':(before.fdr<.05)===(after.fdr<.05)?
                    (after.fdr<.05?'Below in both':'Neither below'):after.fdr<.05?'Below only after':'Below only before';
            const crossed=delta!==null&&(before.fdr<.05)!==(after.fdr<.05);
            return {before,after,delta,change,crossed};
        });
        rows.sort((a,b)=>Number(b.crossed)-Number(a.crossed)||
            (b.delta===null?-1:Math.abs(b.delta))-(a.delta===null?-1:Math.abs(a.delta)));
        return {rows,omitted,fullSize:full.rows.length,keptSize:fit.rows.length,donors:donors.length};
    }

    function comparisonNumber(value,threshold=false) {
        if (value==null) return 'NA';
        const rounded=Number(value.toPrecision(5));
        if (threshold&&rounded===.05&&value!==.05) return value<.05?'<0.05':'>0.05';
        return String(rounded);
    }

    function pairedComparisonTSV(result,source,rows) {
        const lines=[['source','gene','region','omitted_donor','condition','donors_full','donors_remaining',
            'tested_full','tested_remaining','rho_full','rho_remaining','delta_rho','p_full','p_remaining',
            'fdr_full','fdr_remaining','fdr_0.05','excluded_full','excluded_remaining','permutations','seed']];
        for (const {before:a,after:b,delta,change} of rows) {
            lines.push([source,a.gene,a.region,result.omitted.id,result.omitted.condition,result.donors+1,
                result.donors,result.fullSize,result.keptSize,a.rho,b.rho,delta,a.p,b.p,a.fdr,b.fdr,change,
                a.reason,b.reason,9999,20261203]);
        }
        return lines.map(row=>row.map(x=>x??'NA').join('\t')).join('\n')+'\n';
    }

    async function pairedFile(file,task) {
        const cap=32*1024**2;
        if (!file?.size||file.size>cap) throw Error('Choose a nonempty TSV or TSV.gz up to 32 MiB.');
        const head=new Uint8Array(await file.slice(0,2).arrayBuffer());
        task.throwIfAborted();
        let stream=file.stream();
        if (head[0]===31&&head[1]===139) {
            if (!window.DecompressionStream) throw Error('Unzip the TSV before opening it.');
            stream=stream.pipeThrough(new DecompressionStream('gzip'));
        } else if (/\.gz$/i.test(file.name)) throw Error('Invalid gzip header.');
        const reader=stream.getReader(),parts=[];
        const abort=()=>reader.cancel().catch(()=>{});
        task.addEventListener('abort',abort,{once:true});
        let size=0;
        try {
            while (true) {
                task.throwIfAborted();
                const {value,done}=await reader.read();
                task.throwIfAborted();
                if (done) break;
                size+=value.length;
                if (size>cap) throw Error('Uncompressed TSV exceeds 32 MiB.');
                parts.push(value);
            }
            return new TextDecoder('utf-8',{fatal:true}).decode(await new Blob(parts).arrayBuffer());
        } finally {task.removeEventListener('abort',abort);abort();}
    }

    function pairedCalculator(host) {
        const card=node('article',null,'atac-card atac-cicero atac-motif-local paired-local');
        const button=s=>{const b=node('button',s);b.type='button';return b;};
        const note=s=>node('p',s,'atac-note'),controls=()=>node('div',null,'atac-controls');
        const label=(s,e)=>{const l=node('label',s);l.append(e);return l;};
        const file=node('input');file.type='file';file.accept='.tsv,.txt,.gz';
        const run=button('Test pairs'),example=button('Try synthetic example'),pilot=button('Run published pilot'),clear=button('Clear');
        const inputs=controls(),template=button('Download example TSV'),help=node('details'),extras=controls();
        inputs.append(label('Paired counts TSV',file),run,example,pilot,clear);
        const path='/data/20261204-atac-downstream-v1/paired/GSE312129/donor-values.tsv.gz';
        extras.append(template,link('Download public donor counts',path));
        help.append(node('summary','Input format and statistical test'),
            note('Choose gene and region pairs in advance. Each row represents one donor and one pair. Use the same cells for both assays and the same donors across the entire panel. Include measured zeros. Missing data cannot be entered as zero.'),
            note('Columns in order are gene, region, donor, condition, cells, rna_umi, atac_insertions, rna_library and atac_library. Use tab separators. IDs start with a letter or digit. Use pseudonyms. Donor totals cover the whole transcriptome and all shared regions.'),
            note('Use 8–64 independent donors with at least two per condition, up to 2,000 pairs and 100,000 rows. The limit is 32 MiB before and after decompression. You must confirm specimen matching, region coordinates and assembly independently.'),
            note('We rank counts divided by library totals, average ties and subtract the mean rank in each condition. We correlate the residuals across donors. Each assay needs eight donors with positive counts and variation after adjustment.'),
            note('We shuffle RNA ranks within condition 9,999 times, using seed 20261203 and donors in first appearance order. Labels must be exchangeable within conditions under the null. Two-sided P values include the observed arrangement. Benjamini–Hochberg adjustment covers every eligible pair before filtering.'),
            note('Each omission reranks after removing that donor. Correlations within 10⁻¹² of zero count as zero. Undefined correlations are shown as NA. Cell composition can affect associations. Correlation alone cannot establish regulation.'),
            note('The GSE312129 pilot uses published totals across paired whole-skin nuclei for three genes. The expanded panel uses a separate adjustment.'),extras);
        const message=status(''),progress=node('progress'),out=node('div'),filters=controls(),actions=controls();
        progress.setAttribute('aria-label','Paired analysis progress');progress.hidden=out.hidden=true;
        const gene=node('select'),filter=node('select'),pair=node('select'),donor=node('select'),metric=node('select');
        for (const [s,v] of [['All tested pairs','all'],['FDR < 0.05','fdr'],['Positive','pos'],['Negative','neg'],['Stable direction','stable'],['Sensitive or undefined','sensitive']])
            filter.add(new Option(s,v));
        filters.append(label('Gene',gene),label('Filter pairs',filter),label('Gene and region',pair));
        const stats=node('div',null,'cicero-counts'),detail=node('div'),plot=node('figure'),caption=node('figcaption');
        const chart=node('canvas'),inspect=controls(),info=note(''),count=status(''),key=node('div',null,'paired-key');
        chart.setAttribute('role','img');
        metric.add(new Option('Adjusted ranks','rank'));metric.add(new Option('Log counts per million','log'));
        inspect.append(label('Plot values',metric),label('Inspect donor',donor));
        plot.append(caption,key,chart,inspect,info);
        detail.append(stats,plot);
        const save=button('Export results TSV'),sensitivity=button('Export donor omissions TSV'),excluded=button('Export exclusions TSV');
        actions.append(save,sensitivity,excluded);
        const comparison=node('details',null,'paired-rerun'),setup=controls(),omit=node('select');
        const repeat=button('Rerun without donor'),change=node('select'),comparePair=node('select');
        const notice=status(''),resultBox=node('div'),resultControls=controls(),values=node('div');
        const exportDiff=button('Export comparison TSV'),indicator=status('');
        for (const [id,text] of [['all','All input pairs'],['cross','Crossed FDR 0.05'],['lost','No longer eligible'],
            ['flip','Opposite signs'],['both','Below 0.05 in both']]) change.add(new Option(text,id));
        setup.append(label('Donor to omit',omit),repeat);
        resultControls.append(label('Comparison filter',change),label('Compare pair',comparePair),exportDiff);
        resultBox.append(resultControls,indicator,values);
        resultBox.hidden=true;
        comparison.append(node('summary','Repeat the test without one donor'),
            note('Rerun all input pairs with one donor removed. Each run checks eligibility, shuffles within conditions 9,999 times and adjusts FDR across its own eligible pairs. Use changes to assess sensitivity. FDR does not account for trying multiple omissions.'),
            setup,notice,resultBox);
        let rerun,comparisonData,visible=[];
        function clearComparison() {
            rerun?.abort();rerun=null;comparisonData=null;visible=[];
            repeat.textContent='Rerun without donor';
            resultBox.hidden=true;notice.textContent=indicator.textContent='';
            values.replaceChildren();comparePair.replaceChildren();
        }
        function showChange() {
            values.replaceChildren();
            if (!visible.length) return;
            const {before:a,after:b,change:outcome,delta}=visible[+comparePair.value];
            const table=node('table'),header=table.createTHead().insertRow(),body=table.createTBody();
            table.setAttribute('aria-label','Association before and after omission');
            for (const name of ['Measure','Full','Without '+comparisonData.omitted.id]) {
                const cell=node('th',name);cell.scope='col';header.append(cell);
            }
            for (const [name,x,y] of [['Donors',comparisonData.donors+1,comparisonData.donors],
                ['Pairs tested',comparisonData.fullSize,comparisonData.keptSize],['Adjusted rank ρ',a.rho,b.rho],
                ['P value',a.p,b.p],['BH FDR',a.fdr,b.fdr]]) {
                const row=body.insertRow(),th=node('th',name);th.scope='row';row.append(th);
                for (const v of [x,y]) {
                    const td=row.insertCell();
                    td.textContent=comparisonNumber(v,name==='BH FDR');
                    if (v!=null) td.title=String(v);
                }
            }
            values.append(table,note('FDR < 0.05 · '+outcome+' · Change in ρ '+comparisonNumber(delta)));
            if (a.reason) values.append(note('Full analysis excluded this pair. '+a.reason+'.'));
            if (b.reason) values.append(note('Rerun excluded this pair. '+b.reason+'.'));
        }
        function compareFilter() {
            const mode=change.value;
            visible=comparisonData.rows.filter(r=>mode==='all'||(mode==='cross'&&r.crossed)||
                (mode==='lost'&&!r.before.reason&&r.after.reason)||
                (mode==='flip'&&r.delta!==null&&r.before.rho*r.after.rho<0)||
                (mode==='both'&&r.before.fdr<.05&&r.after.fdr<.05));
            comparePair.replaceChildren(...visible.map(({before:r},i)=>new Option(r.gene+' · '+r.region,String(i))));
            comparePair.disabled=exportDiff.disabled=!visible.length;
            indicator.textContent=visible.length+' of '+comparisonData.rows.length+' input pairs · The comparison export follows this filter.';
            showChange();
        }
        omit.onchange=clearComparison;change.onchange=compareFilter;comparePair.onchange=showChange;
        repeat.onclick=async()=>{
            if (rerun) {clearComparison();notice.textContent='Rerun cancelled.';return;}
            clearComparison();
            const active=(rerun=new AbortController()).signal;
            const finish=window.MultiSAIDLoading?.start('Repeating the paired analysis…',{signal:active});
            repeat.textContent='Cancel rerun';
            notice.textContent='Preparing permutations…';
            try {
                const result=await pairedRerun(data,omit.value,active,pause,(i,n)=>{
                    notice.textContent='Testing pair '+(i+1)+' of '+n+'…';
                });
                active.throwIfAborted();
                comparisonData=result;
                const n=result.rows.filter(r=>r.crossed).length;
                notice.textContent='Without '+result.omitted.id+' · '+result.donors+' donors · '+result.keptSize+
                    ' pairs tested · '+n+' crossed FDR 0.05 among pairs eligible in both runs.';
                change.value='all';resultBox.hidden=false;compareFilter();
            } catch (error) {
                if (!active.aborted) {clearComparison();notice.textContent=error.message;}
            } finally {
                if (!active.aborted) {rerun=null;repeat.textContent='Rerun without donor';}
                finish?.();
            }
        };
        exportDiff.onclick=async()=>{
            const active=job.signal,result=comparisonData,list=visible,source=data.source;
            const finish=window.MultiSAIDLoading?.start('Preparing comparison…',{signal:active});
            try {
                await pause();
                if (!active.aborted&&comparisonData===result&&visible===list)
                    download('rna-atac-'+source+'-comparison.tsv',[pairedComparisonTSV(result,source,list)]);
            } finally {finish?.();}
        };
        out.append(filters,count,detail,actions,comparison);
        card.append(node('h3','Link accessibility with gene expression'),
            note('Test gene–region associations across donors using paired RNA and ATAC counts. Files stay on your device. The published pilot downloads public counts only when requested.'),
            inputs,help,progress,message,out);
        host.append(card);
        let job,data,shown=[],positions=[];
        const pause=()=>new Promise(resolve=>setTimeout(resolve,0));
        const fmt=x=>x===null?'NA':number.format(x);
        const selected=()=>shown[+pair.value];
        const color=i=>['#316b99','#b55a2b','#258071','#785a96'][i]||'hsl('+((i*137.5)%360)+' 48% 36%)';
        function reset() {
            clearComparison();comparison.open=false;omit.replaceChildren();
            job?.abort();job=data=null;shown=[];positions=[];
            message.textContent=count.textContent=info.textContent='';
            progress.hidden=out.hidden=true;run.textContent='Test pairs';
            for (const el of [gene,pair,donor,key,stats,caption]) el.replaceChildren();
            chart.width=1;
        }
        function draw() {
            if (!data||!shown.length) return;
            const r=selected(),idx=+donor.value,d=data.donors[idx],v=r.values.get(d.id);
            const groups=[...data.blocks.keys()];
            const rank=metric.value==='rank';
            const vectors=[r.x,r.y].map(series=>rank?pairedResiduals(series,data.blocks):series.map(x=>Math.log1p(x*1e6)));
            const [xs,ys]=vectors;
            const width=Math.max(180,chart.clientWidth),height=260;
            chart.width=width*2;chart.height=height*2;
            const c=chart.getContext('2d');c.scale(2,2);
            c.font='300 12px "Inter Variable", Helvetica, Arial, system-ui, sans-serif';
            const left=54,right=width-18,top=16,bottom=height-42;
            const limits=series=>[Math.min(...series),Math.max(...series)];
            const [xmin,xmax]=limits(xs),[ymin,ymax]=limits(ys);
            const x=v=>left+(right-left)*(v-xmin)/(xmax-xmin||1),y=v=>bottom-(bottom-top)*(v-ymin)/(ymax-ymin||1);
            for (let j=0;j<=4;j++) {
                const a=xmin+(xmax-xmin)*j/4,b=ymin+(ymax-ymin)*j/4;
                c.fillStyle='#d9e2e8';c.fillRect(left,y(b),right-left,1);c.fillRect(x(a),top,1,bottom-top);
                c.fillStyle='#435260';c.textAlign='right';c.fillText(b.toFixed(2),left-7,y(b)+4);
                c.textAlign='center';if (width>330||j%2===0) c.fillText(a.toFixed(2),x(a),bottom+17);
            }
            c.fillText('ATAC',(left+right)/2,height-4);
            c.save();c.translate(10,(top+bottom)/2);c.rotate(-Math.PI/2);c.fillText('RNA',0,0);c.restore();
            positions=data.donors.map((item,j)=>{
                const point=[x(xs[j]),y(ys[j])];
                c.beginPath();c.arc(...point,5,0,Math.PI*2);
                c.fillStyle=color(groups.indexOf(item.condition));c.fill();return point;
            });
            c.beginPath();c.arc(...positions[idx],8,0,Math.PI*2);c.strokeStyle='#1b3447';c.lineWidth=2;c.stroke();
            caption.textContent=r.gene+' × '+r.region+' · '+metric.selectedOptions[0].textContent+
                (rank?' (unit length)':'')+' · Each point represents one donor.';
            info.textContent=d.id+' · '+d.condition+' · '+d.cells+' paired cells · '+v.cuts+' insertions · '+v.umi+
                ' RNA UMIs · Correlation without this donor '+fmt(r.loo[idx]);
            chart.setAttribute('aria-label',caption.textContent+' '+info.textContent);
        }
        function describe() {
            const r=selected();
            stats.replaceChildren();
            for (const [name,value] of [['Adjusted rank ρ',fmt(r.rho)],['P value',fmt(r.p)],['FDR',fmt(r.fdr)],
                ['Omission range',fmt(r.min)+' to '+fmt(r.max)],['Valid omissions',r.count+' / '+data.donors.length]]) {
                const item=node('div',name);item.append(node('span',value));stats.append(item);
            }
            draw();
        }
        function refresh() {
            const v=filter.value;
            shown=data.rows.filter(r=>(!gene.value||gene.value===r.gene)&&
                (v==='all'||(v==='fdr'&&r.fdr<.05)||(v==='pos'&&r.rho>0)||(v==='neg'&&r.rho<0)||
                 (v==='stable'&&r.stable)||(v==='sensitive'&&!r.stable)));
            pair.replaceChildren(...shown.map((r,i)=>new Option(r.gene+' · '+r.region+' · ρ '+r.rho.toFixed(3),String(i))));
            detail.hidden=pair.disabled=save.disabled=sensitivity.disabled=!shown.length;
            count.textContent=shown.length+' of '+data.rows.length+' tested pairs · Results and donor exports follow the filters.';
            if (shown.length) describe();
        }
        chart.onclick=e=>{
            const rect=chart.getBoundingClientRect();
            const dist=positions.map(([x,y])=>Math.hypot(x-e.clientX+rect.left,y-e.clientY+rect.top));
            donor.selectedIndex=dist.indexOf(Math.min(...dist));draw();
        };
        gene.onchange=filter.onchange=refresh;pair.onchange=describe;donor.onchange=metric.onchange=draw;
        const observer=new ResizeObserver(()=>{if (chart.clientWidth) draw();});
        observer.observe(chart);
        async function calculate(source) {
            reset();
            const active=(job=new AbortController()).signal;
            const finish=window.MultiSAIDLoading?.start('Testing gene and region pairs…',{signal:active});
            try {
                run.textContent='Cancel analysis';
                message.textContent=source==='pilot'?'Downloading public donor counts…':'Reading donor counts…';
                await pause();active.throwIfAborted();
                let text;
                if (source==='pilot') {
                    const response=await fetch(path,{signal:active});
                    if (!response.ok) throw Error('Public donor counts unavailable. Try again later.');
                    text=await pairedFile(await response.blob(),active);
                    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
                    if (Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('')!==
                        '13cf491195aabe2f70d1e69d5c6cd3b4b7446f26d3a386fc0f936ad1b53f7282')
                        throw Error('The public counts differ from the verified pilot. Analysis stopped.');
                } else text=source==='synthetic'?pairedExample():await pairedFile(file.files[0],active);
                active.throwIfAborted();
                message.textContent='Checking donors and preparing within-condition permutations…';
                const result=await pairedAnalysis(text,active,pause,(i,n)=>{
                    progress.hidden=false;progress.max=n;progress.value=i;
                    message.textContent='Testing pair '+(i+1)+' of '+n+'…';
                });
                active.throwIfAborted();
                const {donors,blocks,rows,excluded:skipped}=result;
                data={...result,source};
                message.textContent=({pilot:'GSE312129 pilot',local:'Local counts',synthetic:'Synthetic example'})[source]+
                    ' · '+donors.length+' donors · '+rows.length+' tested · '+skipped.length+' excluded · '+
                    rows.filter(r=>r.fdr<.05).length+' at FDR < 0.05';
                gene.add(new Option('All genes',''));
                for (const g of [...new Set(rows.map(r=>r.gene))].sort()) gene.add(new Option(g,g));
                donors.forEach((d,i)=>{
                    donor.add(new Option(d.id+' · '+d.condition,String(i)));
                    omit.add(new Option(d.id+' · '+d.condition,d.id));
                });
                [...blocks].forEach(([name,ids],i)=>{
                    const item=node('span',name+' (n = '+ids.length+')');
                    item.style.setProperty('--group',color(i));key.append(item);
                });
                filter.value='all';metric.value='rank';excluded.hidden=!skipped.length;out.hidden=false;refresh();
            } catch(error) {
                if (!active.aborted) {reset();message.textContent='Analysis failed. '+error.message;}
            } finally {
                if (!active.aborted) {run.textContent='Test pairs';progress.hidden=true;}
                finish?.();
            }
        }
        function download(name,parts) {
            const href=URL.createObjectURL(new Blob(parts,{type:'text/tab-separated-values;charset=utf-8'}));
            const anchor=link('Download',href);anchor.download=name;anchor.click();
            setTimeout(()=>URL.revokeObjectURL(href),30000);
        }
        async function exportData(kind) {
            const active=job.signal,{source,donors,excluded:skipped,rows}=data;
            const list=kind==='exclusions'?skipped:shown;
            const finish=window.MultiSAIDLoading?.start('Preparing paired export…',{signal:active});
            try {
                const tail={results:'donors\trho\tp\tfdr\tloo_min\tloo_max\tloo_count\tstable_direction\tfamily_size\tpermutations\tseed',
                    omissions:'donor\tcondition\tcells\trna_umi\tatac_insertions\trna_library\tatac_library\trna_log_cpm\tatac_log_cpm\trho_without_donor',
                    exclusions:'reason'};
                const parts=['source\tgene\tregion\t'+tail[kind]+'\n'];
                const line=values=>values.map(v=>v===null?'NA':v).join('\t')+'\n';
                for (let i=0;i<list.length;i+=64) {
                    await pause();active.throwIfAborted();
                    const chunk=[];
                    for (const r of list.slice(i,i+64)) {
                        const head=[source,r.gene,r.region];
                        if (kind==='results') chunk.push(line([...head,donors.length,r.rho,r.p,r.fdr,r.min,r.max,r.count,
                            r.stable?'yes':'no',rows.length,9999,20261203]));
                        else if (kind==='exclusions') chunk.push(line([...head,r.reason]));
                        else donors.forEach((d,j)=>{
                            const {umi,cuts}=r.values.get(d.id);
                            chunk.push(line([...head,d.id,d.condition,d.cells,umi,cuts,d.rDepth,d.aDepth,
                                Math.log1p(r.y[j]*1e6),Math.log1p(r.x[j]*1e6),r.loo[j]]));
                        });
                    }
                    parts.push(chunk.join(''));
                }
                download('rna-atac-'+source+'-'+kind+'.tsv',parts);
            } catch(error) {if (!active.aborted) message.textContent='Export failed. '+error.message;}
            finally {finish?.();}
        }
        file.onchange=reset;
        template.onclick=()=>download('paired-example.tsv',[pairedExample()]);
        example.onclick=()=>calculate('synthetic');pilot.onclick=()=>calculate('pilot');
        run.onclick=()=>{
            if (run.textContent==='Cancel analysis') {reset();message.textContent='Analysis cancelled.';}
            else calculate('local');
        };
        clear.onclick=()=>{reset();file.value='';message.textContent='File and results cleared.';};
        save.onclick=()=>exportData('results');sensitivity.onclick=()=>exportData('omissions');excluded.onclick=()=>exportData('exclusions');
        signal.addEventListener('abort',()=>{observer.disconnect();reset();},{once:true});
    }

    function analysisPanels(content,visibleSections) {
        const panels={};
        for (const [key,title] of visibleSections) {
            if (key==='overview') continue;
            const section=node('section',null,'atac-panel');section.id=key;
            const heading=node('h2',title);heading.id=key+'-heading';
            section.setAttribute('aria-labelledby',heading.id);
            panels[key]=node('div');
            if (key==='paired-counts') pairedCalculator(panels[key]);
            if (key==='motif-donors') donorMotifs(panels[key]);
            if (key==='motif-deviations') motifCalculator(panels[key]);
            if (key==='label-transfer') labelTransfer(panels[key]);
            if (key==='motif-footprints') motifFootprints(panels[key]);
            if (key==='reference-check') referenceCalculator(panels[key]);
            if (key==='footprints') footprintCalculator(panels[key]);
            if (key==='differential-footprints') differentialFootprints(panels[key]);
            section.append(heading,panels[key]);content.append(section);
        }
        if (panels.coaccessibility) {
            const assignRun=ciceroComparison(panels.coaccessibility);
            if (panels['cicero-fit']) ciceroFitting(panels['cicero-fit'],assignRun);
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
            const [record,meta,evidenceIndex,embeddingIndex,index]=await Promise.all([
                read(api+'detail?'+new URLSearchParams({dataset:id})),studyInfo(),
                released('/assets/atac-evidence/catalog.json'),coordinateIndex(),curationIndex()]);
            if (record.id!==id || !Array.isArray(record.tools) || !record.metrics) throw Error('Unknown sample.');
            if (legacy && url.searchParams.has('study') && url.searchParams.get('study')!==record.study) {
                url.searchParams.delete('dataset');
                history.replaceState(null,'',url);
                return browse();
            }
            const specimen=meta?.samples?.[id];
            const {panels,nav}=summary(record,specimen,meta?.studies?.[record.study],index);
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
    const standalone=downstream && !sampleRequest && (url.searchParams.get('analysis')==='local' ||
        (!url.search && localSections.some(([id])=>url.hash==='#'+id)));
    let shortcut;
    function offerLocalTools() {
        shortcut=link('Open local analysis',url.pathname,'atac-local-link');
        const refresh=()=>{
            const dest=new URL(backUrl(new URL(location.href)),url);
            dest.searchParams.set('analysis','local');
            shortcut.href=dest.href;
        };
        refresh();
        // Filters and pagination update the catalog URL in place.
        for (const event of ['focus','pointerdown','click','contextmenu']) shortcut.addEventListener(event,refresh);
        root.before(shortcut);
    }
    function localAnalysis() {
        document.title='Local ATAC-seq analysis | MultiSAID';
        root.classList.add('atac-detail','atac-local');
        const hero=node('header',null,'mi-hero'), inner=node('div',null,'mi-inner'), intro=node('div');
        intro.append(node('div','ATAC-seq','mi-eyebrow'),node('h1','Local analysis'),
            node('p','Fit or compare peak pairs, calculate motif deviations, profile motif sites, check references, score footprints, test RNA–ATAC associations or compare cell labels. Try a synthetic example or open your own files. All calculations stay in this tab.','mi-subtitle'));
        inner.append(intro);hero.append(inner);
        const nav=sectionNav(localSections), content=node('div',null,'mi-content');
        nav.setAttribute('aria-label','ATAC navigation');
        nav.querySelector('nav').setAttribute('aria-label','Local analyses');
        window.arrangeSampleSidebar(nav);
        analysisPanels(content,localSections);
        root.replaceChildren(hero,nav,content);
        document.addEventListener('DOMContentLoaded',()=>{
            document.querySelector('#inventory-find-dataset')?.addEventListener('click',()=>location.assign(backUrl()+'#catalog-search'));
            trackNavigation(nav);
        },{once:true});
    }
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
    // Local calculations have no dependency on the sample catalog or its scripts.
    if (standalone) localAnalysis();
    else {
        if (downstream && !sampleRequest) offerLocalTools();
        document.addEventListener('DOMContentLoaded',()=>{
            sources=window.atacSources;
            loadSelection();
        },{once:true});
    }
})();
