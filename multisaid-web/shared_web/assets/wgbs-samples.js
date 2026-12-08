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
                description:'QC review of '+all.length+' WGBS libraries from '+new Set(all.map(r=>r.study)).size+' skin studies. All libraries are on hold for scientific use.'+
                    (qc?' '+records.filter(v=>v.bias==='Unresolved R2 M-bias').length+' have unresolved read-2 methylation bias.':''),
                columns:{sample:'Sample',study:'Study',species:'Species',assembly:'Assembly',tissue:'Tissue',condition:'Condition',bias:'Read-2 QC',mask:'Mask comparison'},
                facets:{species:'Species',study:'Studies',assembly:'Assemblies',tissue:'Tissues',condition:'Conditions',bias:'Read-2 QC',mask:'Mask results'},
                secondaryFacets:['assembly','tissue','condition'],defaultSort:'sample',unit:'samples',searchText:r=>[r.id,r.study,r.species,r.reference,r.title,r.tissue,r.condition].join(' ')});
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
            const nav=node('aside',null,'mi-index'), links=node('nav'); links.setAttribute('aria-label','Sample analyses');
            nav.append(link('← Sample Browser',backHref(),'mi-back'),node('p','Analyses'),links);
            for (const [key,title] of sections) links.append(link(title,'#'+key));
            const hero=node('section',null,'mi-hero'); hero.id='overview';
            const inner=node('div',null,'mi-inner'), title=node('div'), eyebrow=node('p','Dataset ','mi-eyebrow');
            eyebrow.append(node('code',r.study));
            title.append(eyebrow,node('h1',s?.title || r.sample),node('p',r.sample+' · QC review · Scientific use: '+(m['Public review'] || 'Not reported'),'mi-subtitle'));
            inner.append(title,facts([['Accession',r.sample],['Species',r.species],['Assembly',r.reference],['Assay','WGBS']], 'mi-hero-facts'));
            hero.append(inner);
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
            const entries=Object.entries(m).map(([key,v])=>[key,typeof v==='number' ? v.toLocaleString('en-US',{maximumFractionDigits:3}) : v]);
            qc.append(facts([['Tissue',s?.tissue],['Condition',s?.condition],...entries],'mi-facts'));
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
            host.classList.add('wg-detail');host.replaceChildren(nav,hero,content);
            window.renderWgbsQuality?.(qc,r);
            document.title=r.sample+' · '+r.study+' | MultiSAID';
            document.querySelector('#inventory-find-dataset')?.addEventListener('click',()=>location.assign(backHref()+'#catalog-search'));
            const highlight=()=>{
                const edge=innerWidth>=1200 ? 80 : nav.getBoundingClientRect().bottom+28;
                let selected='overview';
                for (const [key] of sections) if(document.getElementById(key).getBoundingClientRect().top<=edge) selected=key;
                for (const a of links.children) {
                    if (a.hash==='#'+selected) a.setAttribute('aria-current','location'); else a.removeAttribute('aria-current');
                }
            };
            window.addEventListener('scroll',highlight,{passive:true,signal});
            await window.renderWgbsAnalysis({r,panels,catalog,masks,signal,read,node,link,status,release});
            if (document.querySelector('meta[name="multisaid-internal"][content="enabled"]')) {
                try {
                    const internal = await import('/assets/wgbs-internal.js?v=20261207-1');
                    await internal.mount({r,panels,signal,node});
                } catch (error) {
                    if (!signal.aborted) qc.append(status('Internal WGBS archive unavailable. Public QC panels remain usable.'));
                }
            }
            const initial=panels[location.hash.slice(1)]; if(initial) initial.scrollIntoView();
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
