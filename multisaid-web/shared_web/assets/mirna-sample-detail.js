(() => {
    'use strict';
    const host = document.querySelector('#mirna-detail');
    const url = new URL(location.href);
    if (!host || !url.searchParams.has('dataset')) return;
    const id = url.searchParams.get('dataset');
    const back = new URL(url);
    for (const key of ['dataset', 'profilePeer', 'mirna', 'cluster', 'target_mirna', 'target_gene', 'enrich_mirna', 'enrich_pathway']) back.searchParams.delete(key);
    back.hash = '';
    host.querySelector('.mi-back').href = back.pathname + back.search;
    const hero = host.querySelector('#mi-hero-summary');
    const overview = host.querySelector('#mi-overview-body');
    const controller = new AbortController();
    const {signal} = controller;
    window.addEventListener('pagehide', event => { if (!event.persisted) controller.abort(); });
    const format = new Intl.NumberFormat('en-US', {maximumFractionDigits: 6});
    const display = value => typeof value === 'number' ? format.format(value) : value || 'Not reported';
    const node = (tag, value, style) => {
        const item = document.createElement(tag);
        if (value != null) item.textContent = value;
        if (style) item.className = style;
        return item;
    };
    function link(text, href) {
        const a = node('a', text);
        a.href = href;
        return a;
    }
    const sampleNav = host.querySelector('.mi-index nav');
    const start = sampleNav.querySelector('[href="#overview"]');
    start.lastChild.textContent = 'Sample Overview';
    const sublink = (id, title) => {
        const a = link(title, '#' + id);
        a.className = 'mi-subsection';
        return a;
    };
    start.after(sublink('study-record','Study design'), sublink('sample-qc','Metadata & QC'));
    async function addExactCanonicalLink(record, container) {
        const finishLoading = window.MultiSAIDLoading?.start("Loading sample evidence…");
        try {
            if (record.study !== 'GSE36236' || record.species !== 'human') return;
            if (document.body.dataset.release === 'public-data' && !host.querySelector('[data-mirna-targets]')) return;
            try {
                const response = await fetch('/api/review/mirna/catalog', {signal, headers: {Accept: 'application/json'}});
                if (!response.ok) return;
                const catalog = await response.json();
                if (catalog.study !== record.study || catalog.species !== record.species ||
                    !Array.isArray(catalog.libraries)) return;
                const libraries = catalog.libraries.filter(library => library.geo_sample === record.sample);
                if (libraries.length !== 1 || !/^SRR\d+$/.test(libraries[0].run) || signal.aborted) return;
                const target = new URL('/review/mirna/', location.origin);
                target.searchParams.set('dataset', libraries[0].run);
                target.searchParams.set('return', location.pathname + location.search);
                const action = link('Open exact-canonical expression', target.pathname + target.search);
                action.dataset.focusedAnalysis = '';
                const entry = node('p');
                entry.append(action);
                container.append(entry);
            } catch {
                // The focused review is optional; the sample's archived measurements remain usable.
            }
        } finally {
            finishLoading?.();
        }
    }
    function listFacts(entries, className) {
        const list = node('dl', null, className);
        for (const [key, value] of entries) {
            const pair = node('div');
            pair.append(node('dt', key), node('dd', display(value)));
            list.append(pair);
        }
        return list;
    }
    function studyBrief(study, record) {
        const box = node('section', null, 'mi-study');
        box.setAttribute('aria-label', 'Experimental design');
        const citations = node('div');
        for (const pmid of study?.pmids || []) {
            if (!/^\d+$/.test(pmid)) continue;
            if (citations.childNodes.length) citations.append(', ');
            citations.append(link(pmid, 'https://pubmed.ncbi.nlm.nih.gov/' + pmid + '/'));
        }
        const geo = acc => link(acc, 'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=' + encodeURIComponent(acc));
        const accessions = node('div');
        accessions.append(geo(record.study), ' / ', geo(record.id));
        for (const [label, value] of [['Study', study?.title], ['Summary', study?.summary],
            ['Overall Design', study?.overall_design], ['PMID', citations.childNodes.length ? citations : null],
            ['GEO Accession', accessions]]) {
            const row = node('div'), content = node('div', null, 'mi-study-value');
            content.append(value ?? 'Not reported');
            row.append(node('span', label, 'mi-study-label'), content);
            box.append(row);
        }
        const [title,summary,design,pmids,source] = box.children;
        box.id = 'study-record';
        // Keep the study design visible, even for GEO records with long abstracts.
        for (const field of [summary,design]) {
            const value = field.querySelector('.mi-study-value');
            if (value.textContent.length <= 520) continue;
            const toggle = node('button','Read more','mi-expand');
            toggle.type = 'button';
            value.classList.add('mi-brief');
            toggle.setAttribute('aria-expanded','false');
            toggle.onclick = () => {
                const closed = value.classList.toggle('mi-brief');
                toggle.setAttribute('aria-expanded',String(!closed));
                toggle.textContent = closed ? 'Read more' : 'Show less';
            };
            field.append(toggle);
        }
        const refs = node('div',null,'mi-links');
        refs.append(pmids,source);
        box.replaceChildren(title,refs,summary,design);
        return box;
    }
    function downloadQc(payload) {
        const button = node('button','Download run QC','mi-download');
        button.type = 'button';
        button.addEventListener('click', () => {
            const quote = raw => {
                const value = String(raw ?? '');
                const cell = /^[=+@-]/.test(value.trim()) && !Number.isFinite(Number(value)) ? "'"+value : value;
                return '"' + cell.replaceAll('"','""') + '"';
            };
            const text = [payload.columns,...payload.rows].map(row=>row.map(quote).join(',')).join('\r\n');
            const file = link('Run QC',URL.createObjectURL(new Blob([text],{type:'text/csv;charset=utf-8'})));
            file.download = id + '-run-qc.csv';
            file.click();
            setTimeout(()=>URL.revokeObjectURL(file.href),30000);
        });
        return button;
    }
    function qualityTable(payload) {
        const wrap = node('div', null, 'mi-qc-scroll');
        wrap.tabIndex = 0;
        wrap.setAttribute('aria-label', 'Run quality control');
        const table = node('table');
        const header = table.createTHead().insertRow();
        payload.columns.forEach(label => {
            const cell = node('th', label === 'Public review' ? 'Archived visualization review' : label);
            cell.scope = 'col'; header.append(cell);
        });
        const body = table.createTBody();
        for (const values of payload.rows) {
            const row = body.insertRow();
            values.forEach(value => row.insertCell().textContent = display(value));
        }
        wrap.append(table);
        return wrap;
    }
    function trackSections() {
        const links = Array.from(host.querySelectorAll('.mi-index nav a'));
        const sections = links.map(a => document.getElementById(a.hash.slice(1)));
        const nav = host.querySelector('.mi-index');
        let pinned = sections.find(section => '#' + section.id === location.hash);
        let updatePending = false;
        function update() {
            updatePending = false;
            const line = (innerWidth < 1200 ? nav.getBoundingClientRect().bottom : 50) + 30;
            let current = 0;
            for (const [i, section] of sections.entries()) {
                if (section.getBoundingClientRect().top <= line) current = i;
            }
            if (scrollY > 0 && scrollY + innerHeight >= document.documentElement.scrollHeight - 2) current = sections.length - 1;
            links.forEach((a, i) => {
                if (i === current) a.setAttribute('aria-current', 'location');
                else a.removeAttribute('aria-current');
            });
        }
        function schedule() {
            if (!updatePending) { updatePending = true; requestAnimationFrame(update); }
        }
        for (const event of ['scroll', 'resize', 'hashchange']) window.addEventListener(event, schedule, {passive: true});
        for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
            window.addEventListener(type, () => { pinned = null; }, {passive: true});
        }
        window.addEventListener('hashchange', () => { pinned = sections.find(section => '#' + section.id === location.hash); });
        const observer = new ResizeObserver(() => {
            // Charts and QC tables can finish loading above a bookmarked section.
            if (pinned) pinned.scrollIntoView({block: 'start'});
            schedule();
        });
        sections.forEach(section => observer.observe(section));
        observer.observe(overview);
        if (pinned) pinned.scrollIntoView({block:'start'});
        update();
    }
    async function load() {
        const finishLoading = window.MultiSAIDLoading?.start("Loading the microRNA dataset…");
        try {
            const ids = url.searchParams.getAll('dataset');
            if (ids.length !== 1 || !/^GSM\d+$/.test(id)) throw new Error('Select a valid GSM accession in the Sample Browser.');
            const fetchData = async (path, search) => {
                const res = await fetch('/api/inventory/mirna/' + path + '?' + new URLSearchParams(search), {signal});
                if (!res.ok) throw new Error(res.status === 404 ? 'This sample is unavailable in the processed inventory.'
                    : 'The processed sample could not be loaded.');
                return res.json();
            };
            const record = await fetchData('detail', {dataset: id});
            if (record.id !== id) throw new Error('The sample returned by the inventory differs from the selected accession.');
            const meta = window.MultiSAIDMirnaMetadata?.samples[id];
            const matched = meta && meta.study === record.study && meta.species === record.species ? meta : {};
            const study = window.MultiSAIDMirnaMetadata?.studies[record.study];
            const species = record.species === 'human' ? 'Human' : record.species === 'mouse' ? 'Mouse' : record.species;
            const capitalize = value => value ? value[0].toUpperCase() + value.slice(1) : '';
            const tissue = capitalize(matched.tissue);
            const title = [species, capitalize(matched.condition)].filter(Boolean).join(' · ') +
                (tissue && tissue!==capitalize(matched.condition) ? ' — ' + tissue : '');
            const eyebrow = node('div', 'Dataset ', 'mi-eyebrow'); eyebrow.append(node('code', id));
            hero.replaceChildren(eyebrow, node('h1', title), node('p', study?.title || record.study, 'mi-subtitle'),
                listFacts([['Detected miRNA clusters', record.metrics['Detected mature clusters']], ['Study ID', record.study],
                    ['Species', species], ['Tissue', tissue], ['Condition', capitalize(matched.condition)], ['Technology', record.platform]], 'mi-hero-facts'));
            document.title = record.id + ' · microRNA | MultiSAID';
            const quality = node('section', null, 'mi-qc');
            quality.id = 'sample-qc';
            const qcBody = node('div', null, 'mi-qc-body');
            qcBody.append(listFacts([['Sample ID', id], ['Reference', record.reference],
                ['Mature-assigned reads', record.metrics['Mature-assigned reads']], ['Sequencing runs', record.metrics['Sequencing runs']],
                ['Archived visualization review', record.metrics['Public review']], ['Source release', 'mirna_processed_v1']], 'mi-facts'));
            if (matched.tissue_field || matched.condition_field) {
                qcBody.append(node('p', [['Tissue', matched.tissue_field], ['Condition', matched.condition_field]]
                    .filter(([, value]) => value).map(([key, value]) => key + ' from GEO field “' + value + '”').join(' · '), 'mi-field-source'));
            }
            const qcResult = node('div', 'Loading run QC…');
            qcResult.setAttribute('role', 'status');
            const actions = node('div', null, 'mi-tools');
            actions.append(link('View Expression Results', '#expression'));
            const studyLayer = node('div',null,'mi-layer');
            studyLayer.hidden=true;
            qcBody.append(qcResult, actions, studyLayer);
            // The sample archive and the preferred study matrix can differ.
            // Only join on the exact series and unique GEO accession.
            fetch('/api/review/mirna/analysis?' + new URLSearchParams({view:'qc',study:record.study}),{signal})
                .then(res => res.ok ? res.json() : null)
                .then(result => {
                    const rows = result?.rows?.filter(r=>r.gsm===record.sample);
                    if (signal.aborted || rows?.length!==1) return;
                    const row=rows[0];
                    const details = [];
                    if (row.model_condition) details.push('Study group · '+row.model_condition);
                    if (row.matrix_unit) details.push('Study matrix · '+row.matrix_unit);
                    if (row.omission_or_limit) details.push(row.omission_or_limit);
                    if (!details.length) return;
                    studyLayer.append(node('p',details.join('  /  ')),
                        link('Open study expression and QC', '/assays/mirna/?'+new URLSearchParams({
                            tab:'expression',study:record.study,sample:record.sample})));
                    studyLayer.hidden=false;
                    if (!matched.condition && row.model_condition && row.model_condition!==matched.tissue) {
                        const hint=hero.querySelector('.mi-hero-facts > div:nth-child(5)');
                        hint.querySelector('dt').textContent='Study group';
                        hint.querySelector('dd').textContent=capitalize(row.model_condition);
                    }
                }).catch(()=>{ /* The inventory remains usable without the study index. */ });

            addExactCanonicalLink(record, qcBody);
            quality.append(node('h2', 'Metadata & QC'), qcBody);
            overview.replaceChildren(studyBrief(study, record), quality);
            window.renderMirnaPanels({record, expression: host.querySelector('#expression'), enrichment: host.querySelector('#enrichment'),
                network: host.querySelector('#network'), signal});
            trackSections();
            try {
                let page = await fetchData('query', {dataset: id, tool: 'run_qc'});
                const combined = {columns: page.columns, rows: [...page.rows]};
                while (page.next_offset !== null) {
                    page = await fetchData('query', {dataset: id, tool: 'run_qc', offset: page.next_offset});
                    combined.rows.push(...page.rows);
                }
                qcResult.replaceChildren(qualityTable(combined));
                if (combined.rows.length) actions.append(downloadQc(combined));
            } catch { qcResult.textContent = 'Run QC could not be loaded. Reload the page to retry.'; }
        } finally {
            finishLoading?.();
        }
    }
    host.hidden = false;
    async function loadSelection() {
        host.setAttribute('aria-busy', 'true');
        hero.replaceChildren(node('h1', 'Loading sample…'));
        try {
            await load();
        } catch (error) {
            if (signal.aborted) return;
            hero.replaceChildren(node('h1', 'Sample details unavailable'), node('p', error.message));
            const retry = node('button', 'Retry');
            retry.type = 'button';
            retry.onclick = loadSelection;
            hero.append(retry, link('Return to Sample Browser', back.pathname + back.search));
        } finally {
            host.removeAttribute('aria-busy');
        }
    }
    loadSelection();
})();
