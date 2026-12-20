(() => {
    'use strict';

    const root = document.querySelector('[data-atac-browser]');
    if (!root) return;
    const url = new URL(location.href);
    // Keep dataset selection and catalog filters when opening retired bookmarks.
    const retiredPanel = /^#(cicero-fit|coaccessibility|motif-deviations|motif-donors|reference-check|footprints|motif-footprints|differential-footprints|paired-counts|label-transfer)$/.test(url.hash);
    if (retiredPanel || url.searchParams.get('analysis') === 'local') {
        if (retiredPanel) url.hash = '';
        if (url.searchParams.get('analysis') === 'local') url.searchParams.delete('analysis');
        url.searchParams.delete('footprint');
        history.replaceState(history.state, '', url);
    }
    const downstream = Boolean(document.querySelector('[data-downstream-module="ATAC"]'));
    const legacy = downstream && url.searchParams.get('analysis') === 'downstream';
    const downstreamSections = {
        profile:'landscape', annotation:'regions', markers:'markers', differential:'differential',
        activity:'genes', motif:'enrichment'
    };
    const downstreamSectionIds = new Set(Object.values(downstreamSections));
    const controller = new AbortController();
    const {signal} = controller;
    window.addEventListener('pagehide', event => { if (!event.persisted) controller.abort(); });
    const nativeSections = [
        ['overview', 'Overview', 'specimen-card'],
        ['gene-regions', 'Gene & Region Explorer', 'regulatory-element'], ['genome', 'Genome Browser', 'peak-track'],
        ['landscape', 'Accessibility Landscape', 'accessibility-track'], ['matrix', 'Peak Count Matrix', 'cell-signals'],
        ['regions', 'Peaks & Annotation', 'regulatory-element'], ['cells', 'Cell-level Analysis', 'cell-transcript'],
        ['clustering', 'Cell Clustering & UMAP', 'cell-signals'], ['markers', 'Cell-type Marker Peaks', 'peak-track'],
        ['differential', 'Differential Regions', 'differential-bars'], ['genes', 'Gene Activity', 'regulatory-element'],
        ['enrichment', 'Motif Enrichment', 'peak-track']
    ];
    const sectionGroups = downstream ? [
        ['Data exploration', nativeSections.filter(([id])=>!downstreamSectionIds.has(id))],
        ['Downstream analysis', nativeSections.filter(([id])=>downstreamSectionIds.has(id))]
    ] : [['Analyses', nativeSections]];
    const sections = sectionGroups.flatMap(([,items])=>items);
    const api = '/api/inventory/atac/';
    let sources;
    const number = new Intl.NumberFormat('en-US', {maximumSignificantDigits: 5});
    const integer = new Intl.NumberFormat('en-US');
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
        for (const key of ['species','study','platform','assembly','tissue','condition','umap','collection','q','page','offset','sort','order']) {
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
        const a = link('Download V8 ATAC and Histone metadata (TSV)', '/assets/epigenomics-metadata-tsv.txt?v=20261219-evidence');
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
    function supplementalRow(r) {
        if (r.recovered) return {...r,assembly:r.reference,collection:'Verified supplement',umap:'Coordinates available'};
        const meta=window.atacCandidates.metadata(r);
        return {...r,id:'extra:'+r.sample,species:meta.species.toLowerCase(),assembly:r.reference,
            label:meta.study.title+' '+meta.sample,platform:'Single-cell ATAC-seq',tissue:'Skin',
            condition:r.study==='GSE277165'?'Primary melanoma · '+meta.sample:meta.sample,
            collection:'Archive supplement',umap:'Coordinates available'};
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
            const [meta,coordinates,index,extras] = await Promise.all([
                studyInfo(),coordinateIndex(),curationIndex(),downstream ? archiveLibraries().catch(()=>null) : []]);
            const rows = records.map(r => {
                const m = meta?.samples?.[r.id];
                const entry = coordinates?.samples?.[[r.species,r.study,r.sample].join(':')];
                const umap = entry?.study === r.study && entry.sample === r.sample ? (entry.matched>0?'Coordinates available':'No matched coordinates') : 'Not verified';
                const source = sources.info(r);
                const curated = curatedSample(index, r, source);
                return {...r, collection:'V8', umap, assembly:r.reference, sample:sources.label(r),
                    curated, platform:curated?.assay || r.platform,
                    label:[source.title, m?.title, r.label, curated?.identity, curated?.members,
                        curated?.disease, curated?.treatment, curated?.genotype, curated?.stage,
                        curated?.site, curated?.composition].flat().filter(Boolean).join(' '),
                    tissue:curated ? curated.tissue : m?.tissue,
                    condition:curated ? curated.condition : source.condition || m?.condition};
            });
            const curated=rows.every(r=>r.curated);
            const archive=(extras || []).filter(r=>r.candidate);
            const {recovered}=window.atacRegions;
            rows.push(...[...archive,...recovered].map(supplementalRow));
            const facets = {species:'Species', study:'Studies', assembly:'Assemblies',collection:'Collections'};
            if (coordinates) facets.umap='UMAP records';
            if (rows.some(r => r.condition)) facets.condition = 'Conditions';
            if (rows.some(r => r.tissue)) facets.tissue = 'Tissues';
            root.replaceChildren();
            const listing = node('div');
            root.append(listing);
            renderAssayCatalog({host:listing, records:rows, title:'Browse ATAC-seq Datasets',
                description:legacy ? 'Choose a sample to open the downstream analysis in its detail page.' :
                    'Browse '+rows.length+' ATAC-seq libraries across '+new Set(rows.map(r=>r.study)).size+' studies. '+
                    records.length+' V8 libraries, '+archive.length+' archive supplements and '+recovered.length+' verified supplements. ',
                columns:{sample:'ATAC dataset',study:'Study',species:'Species',assembly:'Assembly',platform:'Assay',collection:'Collection',umap:'UMAP',condition:'Condition',tissue:'Tissue'},
                facets, secondaryFacets:[], defaultSort:'sample', unit:'samples',
                searchText:r=>[r.id,r.label,r.sample,r.study,r.species,r.assembly,r.platform,r.collection,r.condition,r.tissue].join(' ')});
            if (curated) {
                listing.querySelector('.page-hero__description').append(' ', metadataDownload());
            } else root.append(status('Curated metadata is unavailable for some datasets. Showing submitted values where available.'));
            if (!meta) root.append(status('Submitted specimen metadata could not be loaded.'));
            if (location.hash === '#catalog-search') {
                document.querySelector('#inventory-find-dataset')?.click();
                history.replaceState(null,'',location.pathname+location.search);
            }
            if (downstream && archive.length!==7) root.append(status('Some archive supplements could not be loaded. Reload to retry.'));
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
    function analysisPanels(content,visibleSections) {
        const panels={};
        for (const [key,title] of visibleSections) {
            if (key==='overview') continue;
            const section=node('section',null,'atac-panel');section.id=key;
            const heading=node('h2',title);heading.id=key+'-heading';
            section.setAttribute('aria-labelledby',heading.id);
            panels[key]=node('div');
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
        const visibleSections=sections.filter(([key])=>key==='overview'||key==='gene-regions'||Object.values(available).includes(key));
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
        window.atacRegions.mount({host:panels['gene-regions'],record,signal,node,link,status,read});
        if (record.candidate) window.atacCandidates.mount({record,panels,signal,node,link,status,geo});
        await window.mountAtacDownstream({record,panels,sections:record.sections,signal});
        trackNavigation(nav);
    }
    async function recoveredDetail(record) {
        const [m,info]=await Promise.all([window.atacRegions.manifest(record,signal),studyInfo()]);
        const visible=sections.filter(([id])=>id==='overview' || id==='gene-regions');
        const nav=sectionNav(visible),content=node('div',null,'mi-content');
        const study=record.deposit?.study ?? record.studyNote ?? info?.studies?.[record.study] ?? window.atacCandidates?.study?.(record.study);
        const hero=window.makeEpigenomicsOverview({
            nav,id:record.sample,accession:record.study,study,species:record.species,
            technology:record.platform,condition:record.condition,tissue:record.tissue,sampleTitle:record.label,
            facts:[['Retained nuclei',integer.format(m.cells)],['Native peaks',integer.format(m.peaks)],['Assembly',record.reference]]
        });
        window.appendEpigenomicsStudy(content,{study,accession:record.study,sample:record.sample});
        const panels=analysisPanels(content,visible);
        const qc=node('section',null,'mi-qc');
        qc.append(node('h2','Metadata & QC'),factList([
            ['Input nuclei',integer.format(m.cellsBefore)],['Depth and TSS eligible',integer.format(m.eligible)],
            ['Doublets removed',integer.format(m.doublets)],['UMAP nuclei',integer.format(m.projected)]
        ],'mi-facts'));
        const provenance=node('details');
        provenance.append(node('summary','Source checks and embedding method'),
            node('p','All input barcodes matched the fragment QC table. Retained peaks and counts match the submitted matrix. '+
                'The exploratory UMAP uses TF-IDF, LSI components 2–31 and 15 neighbors per library. Cell types are unassigned.'),
            node('p','Singlet matrix SHA-256'),node('code',m.sha256));
        if (record.study==='GSE230842') {
            provenance.append(node('p','We reconstructed fragments from the archived reads for quality checks. '+
                'UMAP trustworthiness at 15 neighbors is '+m.trust15.toFixed(3)+' on a scale from 0 to 1. '+
                'Higher scores indicate better preservation of local neighborhoods. Use the map to explore individual peaks. '+
                'The positions alone cannot establish cell identities or disease effects.'));
        }
        for (const [file,sha] of Object.entries(m.originals)) provenance.append(node('p',file),node('code',sha));
        if (record.deposit) {
            provenance.append(node('p','Quality control used the fragment file deposited by the authors. '+
                'Fragment counts for all '+integer.format(m.cellsBefore)+' input barcodes agreed with the authors’ cell table before filtering.'));
            for (const [file,sha] of Object.entries(record.deposit.checks)) {
                provenance.append(node('p',file),node('code',sha));
            }
        }
        qc.append(provenance);content.append(qc);
        nav.append(node('small','Verified supplement · outside V8','atac-use'));
        restoreAnalysisLink({},content);
        root.classList.add('atac-detail');
        root.replaceChildren(hero,nav,content);
        document.title=record.sample+' · '+record.study+' | MultiSAID';
        document.querySelector('#inventory-find-dataset')?.addEventListener('click',()=>location.assign(backUrl()+'#catalog-search'));
        window.atacRegions.mount({host:panels['gene-regions'],record,signal,node,link,status,read,recovery:m});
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
            window.atacRegions.mount({host:panels['gene-regions'],record,signal,node,link,status,read});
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
                const extra=window.atacRegions.recovered.find(r=>r.id===requested || r.sample===requested);
                if (extra) return recoveredDetail(extra);
                if (downstream && /^extra:GSM\d+$/.test(requested)) return archiveDetail(requested.slice(6));
                if (downstream && /^GSM\d+$/.test(requested) &&
                    (await archiveLibraries().catch(()=>[])).some(r=>r.sample===requested)) return archiveDetail(requested);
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
        const finish=window.MultiSAIDLoading?.start('Loading accessibility…',{signal});
        start().catch(error=>{
            if (signal.aborted) return;
            console.error('ATAC browser',error.message);
            const msg=status(sampleRequest?'This dataset could not be opened.':'The ATAC catalog could not be loaded.');
            const retry=node('button','Retry');retry.type='button';retry.onclick=loadSelection;
            msg.append(' ',retry,' ',link('Return to Sample Browser',backUrl()));root.replaceChildren(msg);
        }).finally(()=>{finish?.();root.removeAttribute('aria-busy');});
    }
    document.addEventListener('DOMContentLoaded',()=>{
        sources=window.atacSources;
        loadSelection();
    },{once:true});
})();
