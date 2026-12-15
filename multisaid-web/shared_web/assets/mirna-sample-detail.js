'use strict';

window.mountMirnaSample = function ({host, signal, back, onReady, read, reviewReady}) {
    if (signal.aborted) return;
    const url = new URL(location.href);
    const id = url.searchParams.get('dataset');
    const returnTo = back.pathname + back.search;
    host.querySelector('.mi-back').href = returnTo;
    const hero = host.querySelector('#mi-hero-summary');
    const overview = host.querySelector('#mi-overview-body');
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
    const sublink = (id, title) => {
        const a = link(title, '#' + id);
        a.className = 'mi-subsection';
        return a;
    };
    function group(label, items) {
        const list = node('div');
        list.setAttribute('role', 'group');
        list.setAttribute('aria-label', label);
        list.append(...items);
        return [node('h3', label), list];
    }
    const indexRow = window.MultiSAIDMirnaMetadata?.samples[id];
    if (indexRow?.matrixOnly) {
        for (const key of ['expression','enrichment','network']) {
            sampleNav.querySelector('[href="#'+key+'"]').remove();
            host.querySelector('#'+key).remove();
        }
        start.after(...group('Data exploration', [sublink('study-record','Study design'), sublink('sample-qc','Metadata & QC')]));
    } else start.after(
        ...group('Data exploration', [
            sublink('study-record','Study design'), sublink('sample-qc','Metadata & QC'),
            sampleNav.querySelector('[href="#expression"]'),
        ]),
        ...group('Downstream analysis', [
            sampleNav.querySelector('[href="#enrichment"]'), sampleNav.querySelector('[href="#network"]'),
        ]),
    );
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
        box.id = 'study-record';
        window.renderStudyOverview(box, {
            title: study?.title,
            summary: study?.summary,
            design: study?.overall_design,
            pmids: study?.pmids,
        });
        const sources = node('section', null, 'study-supplement');
        sources.setAttribute('aria-label', 'Data source');
        const geo = acc => link(acc, 'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=' + encodeURIComponent(acc));
        const line = node('p');
        line.append('GEO series ', geo(record.study), ' · GEO sample ', geo(record.id));
        sources.append(line);
        const group = document.createDocumentFragment();
        group.append(box, sources);
        return group;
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
    async function load() {
        const finishLoading = window.MultiSAIDLoading?.start("Loading the microRNA dataset…", {signal});
        try {
            const ids = url.searchParams.getAll('dataset');
            if (ids.length !== 1 || !/^GSM\d+$/.test(id)) throw new Error('Select a valid GSM accession in the Sample Browser.');
            if (!indexRow && !window.MultiSAIDMirnaReview) {
                throw new Error('The study index is unavailable. Reload the page to look up this accession.');
            }
            if (indexRow?.matrixOnly) {
                const study = indexRow.study;
                const [catalog, qc] = await Promise.all([read('catalog'),read('qc',{study})]);
                if (signal.aborted) return;
                const entry = catalog.studies.find(s=>s.study===study);
                const layers = catalog.layers.filter(l=>l.study===study && l.samples.includes(id));
                const row = qc.rows.find(r=>r.gsm===id);
                if (!entry || !row || layers.length!==1 || entry.species!==indexRow.species)
                    throw Error('The selected accession does not have a unique reviewed matrix column.');
                const layer = layers[0];
                const species = entry.species === 'mouse' ? 'Mouse' : 'Human';
                const eyebrow = node('div','Dataset ','mi-eyebrow');
                eyebrow.append(node('code',id));
                hero.replaceChildren(eyebrow,node('h1',[species,indexRow.condition || indexRow.tissue].filter(Boolean).join(' · ')),
                    node('p',entry.study_title,'mi-subtitle'),
                    listFacts([['Study ID',study],['Species',species],['Tissue',indexRow.tissue],
                        ['Study group',indexRow.condition],['Technology',indexRow.platform]],'mi-hero-facts'));
                document.title = id+' · microRNA | MultiSAID';
                const quality = node('section',null,'mi-qc');
                quality.id = 'sample-qc';
                const label = row.scope === 'repeat_culture_QC' ? 'Combined cultures for sensitivity checks only'
                    : row.scope === 'locus_only' ? 'Locus counts only. Mature strands cannot be resolved.'
                    : row.scope === 'expression_only' ? 'Expression only' : 'Study expression matrix';
                const body = node('div',null,'mi-layer');
                body.append(node('p',label+' · '+layer.unit),
                    node('p','Study-level quantification. No separate run-level profile is indexed for this accession.'),
                    link('View the selected matrix column and QC','#study-expression'));
                if (row.omission_or_limit) body.append(node('p',row.omission_or_limit));
                quality.append(node('h2','Metadata & QC'),listFacts([['GEO sample',row.title],['Source',layer.layer.replaceAll('_',' ')],
                    ['Core runs',row.core_qc_runs],['Passed',row.core_pass_runs],['Failed',row.core_fail_runs]],'mi-facts'),body);
                const meta = window.MultiSAIDMirnaMetadata.studies[study] || {title:entry.study_title};
                overview.replaceChildren(studyBrief(meta,indexRow),quality);
                onReady();
                return;
            }
            const fetchData = async (path, search) => {
                const res = await fetch('/api/inventory/mirna/' + path + '?' + new URLSearchParams(search), {signal, priority: 'high'});
                if (!res.ok) throw new Error(res.status === 404 ? 'This sample is unavailable in the processed inventory.'
                    : 'The processed sample could not be loaded.');
                return res.json();
            };
            const record = await fetchData('detail', {dataset: id});
            if (signal.aborted) return;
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
            Promise.all([read('qc', {study: record.study}), reviewReady])
                .then(([result]) => {
                    const rows = result?.rows?.filter(r=>r.gsm===record.sample);
                    if (signal.aborted || rows?.length!==1) return;
                    const row=rows[0];
                    const details = [];
                    if (row.recommended_layer==='core_QC_only') {
                        details.push('QC only. Low mature read recovery prevents biological interpretation of the sample profile.');
                    } else if (row.recommended_layer && row.recommended_layer!=='core_mature') {
                        details.push('The original run profile differs from the preferred study matrix. Use Expression Explorer for study analyses.');
                    }
                    const representative = window.MultiSAIDMirnaReview?.aliases[record.sample];
                    if (representative) details.push('Technical lane pooled under '+representative+' in the study matrix.');
                    if (row.model_condition) details.push('Study group · '+row.model_condition);
                    if (row.matrix_unit) details.push('Study matrix · '+row.matrix_unit);
                    if (row.omission_or_limit) details.push(row.omission_or_limit);
                    if (!details.length) return;
                    studyLayer.append(node('p',details.join('  /  ')),
                        link('Study expression and QC', '#study-expression'));
                    studyLayer.hidden=false;
                    if (!matched.condition && row.model_condition && row.model_condition!==matched.tissue) {
                        const hint=hero.querySelector('.mi-hero-facts > div:nth-child(5)');
                        hint.querySelector('dt').textContent='Study group';
                        hint.querySelector('dd').textContent=capitalize(row.model_condition);
                    }
                }).catch(()=>{ /* The inventory remains usable without the study index. */ });

            quality.append(node('h2', 'Metadata & QC'), qcBody);
            overview.replaceChildren(studyBrief(study, record), quality);
            window.renderMirnaPanels({record, expression: host.querySelector('#expression'), enrichment: host.querySelector('#enrichment'),
                network: host.querySelector('#network'), signal});
            onReady();
            async function loadQc() {
                if (signal.aborted) return;
                qcResult.textContent = 'Loading run QC…';
                try {
                    let page = await fetchData('query', {dataset: id, tool: 'run_qc'});
                    const combined = {columns: page.columns, rows: [...page.rows]};
                    while (!signal.aborted && page.next_offset !== null) {
                        page = await fetchData('query', {dataset: id, tool: 'run_qc', offset: page.next_offset});
                        combined.rows.push(...page.rows);
                    }
                    if (signal.aborted) return;
                    qcResult.replaceChildren(qualityTable(combined));
                    if (combined.rows.length) actions.append(downloadQc(combined));
                } catch {
                    if (signal.aborted) return;
                    const retry = node('button', 'Retry QC', 'mi-download');
                    retry.type = 'button';
                    retry.onclick = loadQc;
                    qcResult.replaceChildren('Run QC could not be loaded. ', retry);
                }
            }
            await loadQc();
        } finally {
            finishLoading?.();
        }
    }
    host.hidden = false;
    async function loadSelection() {
        if (signal.aborted) return;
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
            hero.append(retry, link('Return to Sample Browser', returnTo));
        } finally {
            if (!signal.aborted) host.removeAttribute('aria-busy');
        }
    }
    return loadSelection();
};
