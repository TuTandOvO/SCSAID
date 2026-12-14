(() => {
    'use strict';
    const host = document.querySelector('[data-wgbs-browser]');
    if (!host) return;
    const url = new URL(location.href);
    const controller = new AbortController();
    const signal = controller.signal;
    const release = 'strict_release_20261120';
    const api = '/api/inventory/wgbs/';
    const sections = [
        ['overview', 'Overview'], ['genome', 'Genome Browser'], ['landscape', 'Methylation Landscape'],
        ['matrix', 'CpG Methylation Matrix'], ['regions', 'Methylation Regions & Annotation'],
        ['differential', 'Differential Regions'], ['genes', 'Gene-associated Methylation'],
        ['enrichment', 'Functional Enrichment'], ['saved', 'Saved Regions']
    ];
    const icons = {
        overview:'specimen-card', genome:'methylation-track', landscape:'accessibility-track',
        matrix:'cell-signals', regions:'peak-track', differential:'differential-bars',
        genes:'regulatory-element', enrichment:'pathway-enrichment', saved:'specimen-card',
    };
    function analysisNavigation(nav, links) {
        links.setAttribute('aria-label','Sample analyses');
        nav.append(link('← Sample Browser',backHref(),'mi-back'),links);
        for (const [name,items] of [['Data exploration', sections.slice(0,4)],
                ['Downstream analysis', sections.slice(4,8)], ['Workspace', sections.slice(8)]]) {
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
        dest.searchParams.delete('dataset'); dest.searchParams.delete('locus'); dest.hash='';
        return dest.pathname+dest.search;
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
                secondaryFacets:['assembly'],defaultSort:'sample',unit:'samples',searchText:r=>[r.id,r.study,r.species,r.reference,r.title,r.tissue,r.condition].join(' ')});
            const original=node('details',null,'wg-catalog-note');
            original.append(node('summary','QC and corrected counts'),node('p',
                'The original scientific assessment is HOLD.'+
                (qc?' '+records.filter(v=>v.bias==='Unresolved R2 M-bias').length+' libraries have a read-2 bias flag in the original archive.':'')+
                ' Open a library for corrected single-CpG calls, TSS profiles and applicable comparisons. The original QC and mask diagnostics remain available.'));
            host.querySelector('.table-card__header')?.after(original);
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
            const content=node('div',null,'mi-content'), studyCard=node('section',null,'mi-study');
            function studyRow(label,value) {
                if (!value) return;
                const div=node('div'), body=node('div',null,'mi-study-value');
                body.append(value); div.append(node('span',label,'mi-study-label'),body); studyCard.append(div);
            }
            const geo=id=>link(id,'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc='+encodeURIComponent(id));
            studyRow('Study',study?.title); studyRow('Overall design',study?.design);
            studyRow('GEO series',geo(r.study)); studyRow('GEO sample',geo(r.sample));
            if(study?.pmids?.length) {
                const papers=node('span');
                study.pmids.forEach((p,i)=>{if(i) papers.append(' · '); papers.append(link(p,'https://pubmed.ncbi.nlm.nih.gov/'+p+'/'));});
                studyRow('PubMed',papers);
            }
            const qc=node('section',null,'mi-qc'); qc.append(node('h2','Metadata & QC'));
            qc.id='wg-library-qc';
            const entries=Object.entries(m).map(([key,v])=>[key,typeof v==='number' ? v.toLocaleString('en-US',{maximumFractionDigits:3}) : v]);
            qc.append(facts([['Submitted title',s?.title || r.sample],['Tissue',s?.tissue],['Condition',s?.condition],...entries],'mi-facts'));
            if (s?.characteristics?.length) {
                const extra=node('details'), ul=node('ul');
                for (const t of s.characteristics) ul.append(node('li',t));
                extra.append(node('summary','Submitted sample characteristics'),ul);qc.append(extra);
            }
            content.append(studyCard,qc);
            const panels={};
            for (const [key,title] of sections.slice(1)) {
                const panel=node('section',null,'wg-panel');panel.id=key; panel.append(node('h2',title));content.append(panel);panels[key]=panel;
            }
            const hero=window.makeEpigenomicsOverview({
                nav, id:r.sample, species:r.species, study, accession:r.study,
                condition:s?.condition, tissue:s?.tissue, technology:'WGBS', sampleTitle:s?.title,
                brief:studyCard, facts:[['CpGs ≥5× · original',m['CpGs ≥5×']?.toLocaleString('en-US')],
                    ['Tissue',s?.tissue],['Assembly',r.reference]],
            });
            // These are independent decisions. A technically passing library can be on hold.
            const review=node('details',null,'wg-review-status');
            const heading=node('summary');
            heading.append(node('span','Archive QC · '+(m['Archive QC'] || 'Not reported')),
                node('span','Visualization review · '+(m['Public review'] || 'Not reported')));
            const decisions=node('div');
            decisions.append(node('p','Scientific use decisions are unavailable.'));
            review.append(heading,decisions);
            hero.querySelector('.mi-hero-facts').after(review);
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
            await window.renderWgbsAnalysis({r,panels,catalog,masks,signal,read,node,link,status,release});
            {
                try {
                    const internal = await import('/assets/wgbs-internal.js?v=20261214-query');
                    await internal.mount({r,panels,signal,node});
                } catch (error) {
                    if (!signal.aborted) qc.append(status('Corrected WGBS results are unavailable. Original QC panels remain usable.'));
                }
            }
            const initial=document.getElementById(location.hash.slice(1));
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
