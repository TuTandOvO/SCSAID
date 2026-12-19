(() => {
    'use strict';
    const host = document.querySelector('[data-wgbs-browser]');
    if (!host) return;
    const url = new URL(location.href);
    if (url.searchParams.get('analysis')==='landscape') {
        window.EpiBrowser.mount(host,url);
        return;
    }
    if (['#enrichment','#wg-private-terms','#wg-private-tss','#landscape','#regions'].includes(url.hash)) {
        url.hash = ['#landscape','#regions'].includes(url.hash) ? 'study-overview' : 'genome';
        history.replaceState(history.state,'',url);
    }
    const controller = new AbortController();
    const signal = controller.signal;
    const release = 'strict_release_20261120';
    const api = '/api/inventory/wgbs/';
    const sections = [
        ['overview','Overview'], ['genome','Gene Browser'], ['genes','Gene Methylation'],
        ['differential','Differential Regions'], ['matrix','CpG Methylation Matrix'], ['saved','Saved Regions']
    ];
    const icons = {
        overview:'specimen-card', genome:'methylation-track',
        matrix:'cell-signals', regions:'peak-track', differential:'differential-bars',
        genes:'regulatory-element', saved:'specimen-card',
    };
    function analysisNavigation(nav, links) {
        links.setAttribute('aria-label','Sample analyses');
        nav.append(link('← Sample Browser',backHref(),'mi-back'),links);
        for (const [name,items] of [['Explore a gene', sections.slice(0,3)],
                ['Compare groups', sections.slice(3,5)], ['Workspace', sections.slice(5)]]) {
            const group=node('div',null,'wg-nav-group'),heading=node('h3',name);
            group.setAttribute('role','group');
            group.setAttribute('aria-label',name);
            group.append(heading);
            for (const [key,title] of items) {
                const a=link(title,'#'+key);
                const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');
                const use=document.createElementNS(icon.namespaceURI,'use');
                use.setAttribute('href','/assets/vellum-icons.svg#'+icons[key]);
                icon.setAttribute('class','concept-icon');
                icon.setAttribute('width',16); icon.setAttribute('height',16);
                icon.setAttribute('aria-hidden','true'); icon.append(use);
                a.prepend(icon); group.append(a);
            }
            links.append(group);
        }
    }
    window.addEventListener('pagehide', e => { if (!e.persisted) controller.abort(); });
    function node(tag, text, cls) {
        const el = document.createElement(tag);
        if (text != null) el.textContent = text;
        if (cls) el.className = cls;
        return el;
    }
    function link(text, href, cls) {
        const el = node('a', text, cls); el.href = href; return el;
    }
    async function read(path) {
        const response = await fetch(path, {signal, headers:{Accept:'application/json'}});
        if (!response.ok) throw Error('Could not read ' + path.split('?')[0]);
        return response.json();
    }
    const studies = read('/assets/wgbs-studies.json').then(v => v.release === release ? v : null).catch(() => null);
    const evidence = read('/assets/wgbs-evidence/catalog.json').then(v => v.release === release ? v : null).catch(() => null);
    const focused = read('/api/review/wgbs/catalog').then(v => v.study && Array.isArray(v.libraries) ? v : null).catch(() => null);
    async function listSamples() {
        const rows = [], seen = new Set(); let total, offset = 0;
        do {
            const data = await read(api+'datasets?offset='+offset);
            total ??= data.total;
            if (!Number.isInteger(total) || data.total !== total || data.offset !== offset || !Array.isArray(data.rows)) throw Error('Incomplete WGBS catalog');
            for (const row of data.rows) {
                if (seen.has(row.id)) throw Error('Duplicate sample');
                rows.push(row); seen.add(row.id);
            }
            offset = data.next_offset;
            if (offset !== null && (offset !== rows.length || !data.rows.length)) throw Error('Incomplete WGBS catalog page');
        } while (offset !== null);
        if (rows.length !== total) throw Error('Incomplete sample catalog');
        return rows;
    }
    function backHref() {
        const dest = new URL(url);
        for (const key of [...dest.searchParams.keys()]) {
            if (key.startsWith('wg.') || ['dataset','locus','depth','chrom','start','end','gene'].includes(key))
                dest.searchParams.delete(key);
        }
        dest.hash='';
        return dest.pathname+dest.search;
    }
    // The corrected single-CpG query and the original 10 kb track can be
    // inspected independently. Keep both windows when sharing either one.
    function queryState(r, panel) {
        const current = new URL(location.href);
        const params = current.searchParams;
        const assembly = params.get('assembly');
        const alias = {GRCh38:'hg38', GRCm38:'mm10'}[r.reference];
        const bounds = ['chrom','start','end'];
        if (assembly && assembly !== r.reference && assembly !== alias) {
            panel.append(status('The link specifies '+assembly+' but this library uses '+r.reference+
                '. The linked queries were not applied. Showing this library’s defaults.'));
            for (const key of [...params.keys()]) {
                if (key.startsWith('wg.') || [...bounds,'gene','locus','depth'].includes(key)) params.delete(key);
            }
            params.set('assembly',r.reference);
        }
        const region = bounds.some(key=>params.has(key))
            ? params.get('chrom')+':'+params.get('start')+'-'+params.get('end') : '';
        const requested = params.get('locus') || region;
        // A compact keratin locus with coverage in each species. A shared
        // query, including a separate original-track window, takes precedence.
        const example = alias === 'mm10'
            ? {symbol:'Krt14',locus:'chr11:100201161-100209548'}
            : {symbol:'KRT14',locus:'chr17:41580278-41588896'};
        const windows = {};
        const listeners = new Set();
        let search = location.search;
        function update(changes, section) {
            for (const [key,value] of Object.entries(changes)) {
                if (value === '' || value == null) params.delete(key);
                else params.set(key,value);
            }
            current.hash = section || location.hash;
            if (current.href !== location.href) history.replaceState(history.state,'',current);
            search = location.search;
            for (const listener of listeners) listener();
        }
        // History entries for earlier in-page anchors may carry previous filters.
        window.addEventListener('popstate',()=>{
            if (location.search !== search) location.reload();
        },{signal});
        function locate(target, key, locus) {
            const other = key === 'track' ? 'sites' : 'track';
            target.set('locus',locus);
            target.delete('wg.'+key);
            if (windows[other] && windows[other] !== locus) target.set('wg.'+other,windows[other]);
            else target.delete('wg.'+other);
            const match = /^([\w.-]+):(\d+)-(\d+)$/.exec(locus);
            if (match) bounds.forEach((name,i)=>target.set(name,match[i+1]));
        }
        return {
            params, update, example,
            siteWindow: () => windows.sites,
            init(key, fallback) {
                windows[key] = params.get('wg.'+key) || requested || fallback;
                for (const listener of listeners) listener();
                return windows[key];
            },
            save(key, locus, changes, section) {
                windows[key] = locus;
                locate(params,key,locus);
                update(changes,section);
            },
            share(key, locus, hash) {
                const target = new URL(current);
                locate(target.searchParams,key,locus);
                target.hash = hash;
                return target;
            },
            listen(fn) {
                listeners.add(fn);
                fn();
                return () => listeners.delete(fn);
            }
        };
    }
    function facts(rows, cls) {
        const dl = node('dl',null,cls);
        for (const [label,value] of rows) {
            const pair = node('div'); const v = node('dd'); v.append(value ?? 'Not reported');
            pair.append(node('dt',label),v); dl.append(pair);
        }
        return dl;
    }
    async function browse() {
        const finishLoading = window.MultiSAIDLoading?.start("Loading methylation datasets…");
        try {
            const quality=read('/assets/wgbs-qc.json').then(v=>v.release===release ? v.samples : null).catch(()=>null);
            const [all, meta, masks, qc] = await Promise.all([listSamples(), studies, focused, quality]);
            const eligibility = r => masks?.assembly === r.reference && masks.study === r.study && masks.libraries.some(l=>l.sample===r.sample);
            const records = all.map(r => {
                const m=meta?.samples?.[r.id], q=qc?.[r.id];
                let bias='Not verified';
                if(q?.study===r.study && q.countsByCycle?.R1) {
                    if(!q.countsByCycle.R2) bias='Single-end · R2 not applicable';
                    else bias=q.technicalFlags.includes('UNRESOLVED_R2_MBIAS')?'Unresolved R2 M-bias':'No unresolved R2 flag';
                }
                return {...r, assembly:r.reference, tissue:m?.tissue || '', condition:m?.condition || '',
                    title:m?.title || r.label, bias,
                    mask:masks ? (eligibility(r)?'Available':'Outside reviewed cohort') : 'Not verified'};
            });
            host.replaceChildren();
            renderAssayCatalog({host,records,title:'Browse WGBS Datasets',
                description:'Explore methylation, coverage and gene profiles across '+all.length+' WGBS libraries from '+new Set(all.map(r=>r.study)).size+' skin studies.',
                columns:{sample:'Sample',study:'Study',species:'Species',assembly:'Assembly',tissue:'Tissue',condition:'Condition',bias:'Read-2 QC',mask:'Mask comparison'},
                facets:{species:'Species',study:'Studies',assembly:'Assemblies',tissue:'Tissues',condition:'Conditions',bias:'Read-2 QC',mask:'Mask results'},
                secondaryFacets:['assembly','bias','mask'],defaultSort:'sample',unit:'samples',searchText:r=>[r.id,r.study,r.species,r.reference,r.title,r.tissue,r.condition].join(' ')});
            // A gene is sample-specific. Let users choose an explicit library
            // without silently pooling tissues or translating gene symbols.
            const entry=node('form',null,'wg-entry');
            const term=node('input'),library=node('select'),submit=node('button','View methylation');
            term.required=true;
            term.placeholder='e.g. KRT14 or SOX9';
            term.maxLength=100;
            term.value=url.searchParams.get('gene') || '';
            library.required=true;
            library.add(new Option('Choose a sample',''));
            for (const v of records) library.add(new Option(
                [v.id,v.species,v.study,v.tissue].filter(Boolean).join(' · '),v.id));
            const geneLabel=node('label','Gene symbol or Ensembl ID'),sampleLabel=node('label','WGBS sample');
            geneLabel.append(term);
            sampleLabel.append(library);
            entry.append(geneLabel,sampleLabel,submit);
            entry.onsubmit=e=>{
                e.preventDefault();
                if (!term.value.trim()) { term.focus(); return; }
                const target=new URL(location.href);
                for (const key of [...target.searchParams.keys()])
                    if (key.startsWith('wg.') || ['locus','chrom','start','end','depth'].includes(key))
                        target.searchParams.delete(key);
                target.searchParams.set('dataset',library.value);
                target.searchParams.set('gene',term.value.trim());
                const matching=records.find(v=>v.id===library.value);
                if (target.searchParams.get('assembly')!==matching.reference) target.searchParams.delete('assembly');
                target.hash='genome';
                location.assign(target);
            };
            host.querySelector('.page-hero__inner').append(window.EpiBrowser.entry());
            const original=node('details',null,'wg-catalog-note');
            original.append(node('summary','QC and corrected counts'),node('p',
                'The original scientific assessment is HOLD.'+
                (qc?' '+records.filter(v=>v.bias==='Unresolved R2 M-bias').length+' libraries have a read-2 bias flag in the original archive.':'')+
                ' Open a library for corrected single-CpG calls, DMRs and study summaries. The original QC and mask diagnostics remain available.'));
            host.querySelector('.table-card__header')?.after(entry,original);
            if (location.hash==='#catalog-search') document.querySelector('#inventory-find-dataset')?.click();
        } finally {
            finishLoading?.();
        }
    }
    function status(text) {
        const p=node('p', text, 'wg-status'); p.setAttribute('role','status'); return p;
    }
    async function detail(id) {
        const finishLoading = window.MultiSAIDLoading?.start("Loading the methylation dataset…");
        try {
            const [r, meta, catalog, masks] = await Promise.all([read(api+'detail?'+new URLSearchParams({dataset:id})), studies, evidence, focused]);
            if (r.id !== id || !r.metrics || !Array.isArray(r.tools)) throw Error('Sample unavailable');
            const s=meta?.samples?.[id], study=meta?.studies?.[r.study], m=r.metrics;
            const nav=node('aside',null,'mi-index'), links=node('nav');
            analysisNavigation(nav,links);
            const content=node('div',null,'mi-content');
            const start=node('section',null,'wg-start');
            const studyInfo=node('details',null,'wg-fold');
            studyInfo.append(node('summary','Study introduction and publication'));
            window.appendEpigenomicsStudy(studyInfo, {study, accession:r.study, sample:r.sample});
            studyInfo.id='study-overview';
            studyInfo.querySelector('summary').textContent='Study overview · publication, coverage, methylation and genomic context';
            content.append(start,studyInfo);
            const qc=node('section',null,'mi-qc'); qc.append(node('h2','Metadata & QC'));
            qc.id='wg-library-qc';
            const entries=Object.entries(m).map(([key,v])=>[key,typeof v==='number' ? v.toLocaleString('en-US',{maximumFractionDigits:3}) : v]);
            qc.append(facts([['Submitted title',s?.title || r.sample],['Tissue',s?.tissue],['Condition',s?.condition],...entries],'mi-facts'));
            if (s?.characteristics?.length) {
                const extra=node('details'), ul=node('ul');
                for (const t of s.characteristics) ul.append(node('li',t));
                extra.append(node('summary','Submitted sample characteristics'),ul);qc.append(extra);
            }
            const quality=node('details',null,'wg-fold');
            quality.append(node('summary','Sample metadata, QC and review history'),qc);
            content.append(quality);
            const panels={};
            for (const [key,label] of [['landscape','Library and cohort summaries'],['regions','Genomic context']]) {
                const sub=node('section',null,'wg-panel');
                sub.append(node('h2',label));
                panels[key]=sub;
                studyInfo.append(sub);
            }
            for (const [key,title] of sections.slice(1)) {
                const panel=node('section',null,'wg-panel');panel.id=key; panel.append(node('h2',title));content.append(panel);panels[key]=panel;
            }
            const hero=window.makeEpigenomicsOverview({
                nav, id:r.sample, species:r.species, study, accession:r.study,
                condition:s?.condition, tissue:s?.tissue, technology:'WGBS', sampleTitle:s?.title,
                facts:[['CpGs ≥5× · original',m['CpGs ≥5×']?.toLocaleString('en-US')],
                    ['Tissue',s?.tissue],['Assembly',r.reference],['Visualization review',m['Public review']]],
            });
            // These are independent decisions. A technically passing library can be on hold.
            const review=node('details',null,'wg-review-status');
            const heading=node('summary');
            heading.append(node('span','Archive QC · '+(m['Archive QC'] || 'Not reported')),
                node('span','Visualization review · '+(m['Public review'] || 'Not reported')));
            const decisions=node('div');
            decisions.append(node('p','Scientific use decisions are unavailable.'));
            review.append(heading,decisions);
            qc.querySelector('h2').after(review);
            host.classList.add('wg-detail');host.replaceChildren(hero,nav,content);
            window.renderWgbsQuality?.(qc,r,decisions);
            document.title=r.sample+' · '+r.study+' | MultiSAID';
            document.querySelector('#inventory-find-dataset')?.addEventListener('click',()=>location.assign(backHref()+'#catalog-search'));
            const highlight=()=>{
                const edge=Math.max(innerWidth>=1200 ? 80 : nav.getBoundingClientRect().bottom+28,
                    parseFloat(getComputedStyle(panels.genome).scrollMarginTop)+
                    (parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop)||0)+8);
                let selected='overview';
                for (const [key] of sections) if(document.getElementById(key).getBoundingClientRect().top<=edge) selected=key;
                if (scrollY+innerHeight >= document.documentElement.scrollHeight-2) selected='saved';
                for (const a of links.querySelectorAll('a')) {
                    if (a.hash==='#'+selected) a.setAttribute('aria-current','location'); else a.removeAttribute('aria-current');
                }
            };
            let frame;
            const update=()=>{if (!frame) frame=requestAnimationFrame(()=>{frame=0;highlight();});};
            window.addEventListener('scroll',update,{passive:true,signal});
            window.addEventListener('resize',update,{passive:true,signal});
            highlight();
            // The comparison supplement arrives independently. Keep its original
            // nodes and event handlers, including the direct validation anchor.
            if (r.study==='GSE231658') {
                const observer=new MutationObserver(()=>{
                    const validation=panels.differential.querySelector('#wg-validation');
                    if (!validation) return;
                    observer.disconnect();
                    const fold=node('details',null,'wg-fold');
                    fold.append(node('summary','Validation and sensitivity'));
                    validation.before(fold);
                    fold.append(validation);
                    if (location.hash==='#wg-validation') {
                        fold.open=true;
                        validation.scrollIntoView({block:'start'});
                    }
                });
                observer.observe(panels.differential,{childList:true});
                signal.addEventListener('abort',()=>observer.disconnect(),{once:true});
            }
            const state=queryState(r,panels.genome);
            const params=state.params;
            if (params.has('gene') && !['wg.sites','locus','chrom','start','end'].some(k=>params.has(k))) {
                const found=await window.WgbsReference.find(r.reference,params.get('gene')).catch(()=>[]);
                if (found.length===1 && found[0].chrom!=='chrM') {
                    const g=found[0], lo=Math.max(0,g.start0-2000),hi=g.end0+2000;
                    const start=g.strand==='-' ? Math.max(lo,hi-200000) : lo;
                    state.geneInterval={chrom:g.chrom,start,end:Math.min(start+200000,hi)};
                }
            }
            await window.renderWgbsAnalysis({r,panels,catalog,masks,signal,read,node,link,status,release,state});
            {
                try {
                    // Keep the earlier archive available alongside corrected calls.
                    const earlier = {
                        genome:['Original 10 kb tracks, bin details and saved intervals','bin'],
                        genes:['Reference search and original marker panel','reference','promoter'],
                        landscape:['Original coverage and methylation distributions'],
                        matrix:['Original marker matrix by library','matrix','columns'],
                        regions:['Original 10 kb bin counts and chromosome tables'],
                        differential:['Original differential summaries'],
                    };
                    for (const [id,[label,...fields]] of Object.entries(earlier)) {
                        const panel=panels[id], old=[...panel.children].filter(v=>v.matches('.wg-card,.wg-pair') || id==='landscape' && v.tagName!=='H2');
                        if (!old.length) continue;
                        const fold=node('details',null,'wg-fold wg-original');
                        fold.append(node('summary',label),...old);
                        fold.open=fields.some(k=>state.params.has('wg.'+k));
                        panel.append(fold);
                    }
                    const internal = await import('/assets/wgbs-internal.js?v=20261219-controls');
                    await internal.mount({r,panels,signal,node,state});
                    // Make the diagnostic reachable without expanding the original
                    // 10 kb track. The two windows can have independent coordinates.
                    if (masks?.study===r.study && masks.assembly===r.reference &&
                        masks.libraries.some(x=>x.sample===r.sample)) {
                        const sites=panels.genome.querySelector('#wg-private-sites');
                        const tools=sites?.querySelector('form');
                        const compare=link('Compare read-end masks','#');
                        compare.title='Open the archived mask comparison for this CpG interval';
                        tools?.after(compare);
                        state.listen(()=>{
                            const loc=state.siteWindow();
                            const match=/^([\w.-]+):(\d+)-(\d+)$/.exec(loc);
                            compare.hidden=!match || +match[2]>=+match[3] || +match[3]-Number(match[2])>200000 ||
                                !(masks.chromosomes[match[1]]>=+match[3]);
                            if (compare.hidden) {compare.removeAttribute('href');return;}
                            const shared=state.share('sites',loc,'wg-private-sites');
                            const target=new URLSearchParams({dataset:r.sample,assembly:r.reference,
                                chrom:match[1],start:match[2],end:match[3],support:'common',
                                return:shared.pathname+shared.search,returnSection:'wg-private-sites'});
                            compare.href='/review/wgbs/?'+target;
                        });
                    }
                } catch (error) {
                    if (!signal.aborted) {
                        qc.append(status('Corrected WGBS results are unavailable. Original QC panels remain usable.'));
                        for (const key of ['genome','landscape','genes','differential']) {
                            panels[key].append(status('Corrected results could not be loaded. Reload to retry.'));
                        }
                    }
                }
            }
            const reveal = () => {
                const target=document.getElementById(location.hash.slice(1));
                if (!target || !host.contains(target)) return;
                for (let e=target;e && e!==host;e=e.parentElement)
                    if (e.tagName==='DETAILS') e.open=true;
                return target;
            };
            window.addEventListener('hashchange', reveal, {signal});
            const initial=reveal();
            if (initial && host.contains(initial)) initial.scrollIntoView({block:'start'});
            highlight();
        } finally {
            finishLoading?.();
        }
    }
    const ids=url.searchParams.getAll('dataset');
    function loadSelection() {
        host.setAttribute('aria-busy', 'true');
        host.replaceChildren(status('Loading WGBS data…'));
        (ids.length===0 ? browse() : ids.length===1 && /^GSM\d+$/.test(ids[0]) ? detail(ids[0]) : Promise.reject(Error('Invalid dataset'))).catch(e=>{
            if (signal.aborted) return;
            console.error('WGBS browser',e.message);
            const txt=status('The WGBS record could not be opened. '), retry=node('button','Retry');
            retry.type = 'button';
            retry.onclick = loadSelection;
            txt.append(retry,' ',link('Return to Sample Browser',backHref())); host.replaceChildren(txt);
        }).finally(() => {
            host.removeAttribute('aria-busy');
        });
    }
    loadSelection();
})();
