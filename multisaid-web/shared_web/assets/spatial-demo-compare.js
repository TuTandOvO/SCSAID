(() => {
    'use strict';

    const inventoryPath = '/api/inventory/spatial/';
    const comparisonPath = '/assays/spatial/details.html';
    const collator = new Intl.Collator('en', {numeric: true, sensitivity: 'base'});
    const number = new Intl.NumberFormat('en-US', {maximumFractionDigits: 8});
    const defaultGene = 'KRT14';

    function element(tag, text, className) {
        const node = document.createElement(tag);
        if (text !== undefined) node.textContent = text;
        if (className) node.className = className;
        return node;
    }

    async function inventory(route, params, signal) {
        const response = await window.readSpatialResource(`${inventoryPath}${route}?${new URLSearchParams(params)}`, {
            headers: {Accept: 'application/json'}, signal,
        });
        if (!response.ok) throw new Error('The spatial inventory could not be loaded.');
        return response.json();
    }

    function checkMapLayer(q) {
        if (q.get('layer') === 'authorFractions' && !q.get('dataset')?.startsWith('human:GSE202011:'))
            q.delete('layer');
        if (q.get('layer') !== 'authorFractions') q.delete('fraction');
    }

    // Keep the other member of the comparison when following either sample.
    function overviewLink(record, feature) {
        const target = new URL(comparisonPath, location.href);
        target.search = location.search;
        const q = target.searchParams;
        if (record.id === q.get('compare') && q.get('dataset')) q.set('compare', q.get('dataset'));
        q.set('dataset', record.id);
        q.delete('id');
        if (feature) {
            q.set('gene', feature);
            q.set('layer', 'gene');
        }
        checkMapLayer(q);
        target.hash = feature ? 'spatial-map' : 'sample-overview';
        return target.href;
    }

    function sampleCard(record) {
        const card = element('div', undefined, 'spatial-comparison-sample');
        const title = element('a', record.sample);
        title.href = overviewLink(record);
        const heading = element('h3');
        heading.append(title);
        card.append(heading, element('p', [record.study, record.platform, record.species].filter(Boolean).join(' · '), 'analysis-note'));
        return card;
    }

    function matches(query, ...values) {
        return values.some(value => typeof value === 'string' && value.toUpperCase() === query.toUpperCase());
    }

    async function featureSummary(record, query, signal) {
        const response = await inventory('query', {dataset: record.id, tool: 'features', q: query}, signal);
        if (!Array.isArray(response.columns) || !Array.isArray(response.rows)) {
            throw new Error('The feature summary could not be loaded.');
        }
        return {...response, exact: response.rows.filter(row => matches(query, row[0], row[1]))};
    }

    function nativeCard(record, summary, query) {
        const card = sampleCard(record);
        if (!summary) {
            card.append(element('p', 'The feature summary could not be loaded.', 'analysis-note'));
            return card;
        }
        if (!summary.exact.length) {
            card.append(element('p', `No indexed feature matched ${query}. Try a feature ID or choose a suggestion.`, 'analysis-note'));
            return card;
        }
        const wrap = element('div', undefined, 'detail-table-wrap');
        const table = element('table', undefined, 'detail-table');
        const header = table.createTHead().insertRow();
        for (const label of summary.columns) {
            const cell = element('th', label);
            cell.scope = 'col';
            header.append(cell);
        }
        const body = table.createTBody();
        for (const values of summary.exact) {
            const row = body.insertRow();
            for (const value of values) {
                const text = typeof value === 'number' ? number.format(value) : value ?? 'Unavailable';
                row.append(element('td', text));
            }
        }
        wrap.append(table);
        card.append(wrap);
        return card;
    }

    async function compatiblePair(live, records, slides, query) {
        const [first, second] = slides;
        if (!first || !second || !first.panel || first.panel !== second.panel ||
            first.species !== second.species || !/^[a-z0-9][a-z0-9_.-]{0,63}$/i.test(query)) return null;

        const sections = Promise.all(slides.map(slide => live.slide(slide.sample)));
        const features = Promise.all(slides.map(slide => live.feature(slide.sample, query)));
        const [coordinates, expressions] = await Promise.all([sections, features]);
        const [a, b] = expressions;
        if (!a?.targeted || !b?.targeted || a.id !== b.id || !matches(query, a.id, a.symbol) ||
            coordinates.some(({slide, spots}, index) => slide.sample !== slides[index].sample || slide.panel !== first.panel ||
                expressions[index].slide !== slide.sample || expressions[index].total_spots !== spots.length ||
                expressions[index].value_columns?.[2] !== 'log1p_umi_per_10000_panel_umi')) return null;

        const maximum = Math.max(1, ...expressions.flatMap(expression => expression.values.map(entry => entry[2])));
        if (!Number.isFinite(maximum)) return null;
        const cards = records.map((record, index) => {
            const card = sampleCard(record);
            const map = element('div', undefined, 'spatial-comparison-map');
            const graphic = live.drawMap(map, coordinates[index], expressions[index], {maximum, histology: true});
            if (graphic instanceof SVGElement && !map.contains(graphic)) map.append(graphic);
            card.append(map, element('p', `${a.symbol || a.id} · ${number.format(expressions[index].detected_spots)} of ${number.format(expressions[index].total_spots)} retained spots detected.`, 'analysis-note'));
            return card;
        });
        return {cards, maximum};
    }


    const byId = id => document.getElementById(id);
    const lower = value => value.toLowerCase();
    const panelRoot = '/data/spatial-panels-20261208/';
    const panelCache = new Map();

    async function readPanel(key, signal) {
        if (panelCache.has(key)) return panelCache.get(key);
        const response = await window.readSpatialResource(panelRoot + key + '.json', {signal});
        if (!response.ok) throw Error('The measured panel is temporarily unavailable.');
        const data = await response.json();
        if (panelCache.size > 8) panelCache.delete([...panelCache.keys()][1]);
        panelCache.set(key, data);
        return data;
    }

    // Compare names and IDs within species. A gene outside the intersection can
    // still be requested so each sample reports its own measurement status.
    async function sharedGenes(records, signal) {
        if (new Set(records.map(r => r.species)).size !== 1) return null;
        const index = await readPanel('index', signal);
        const keys = [...new Set(records.map(r => index[r.id]))];
        if (keys.some(key => !key)) return [];
        if (keys.some(key => !/^[a-f0-9]{64}$/.test(key))) throw Error('Invalid panel.');
        // Bound requests even when a selection spans many different assay panels.
        const lists = [];
        for (let i = 0; i < keys.length; i += 3) {
            signal.throwIfAborted();
            lists.push(...await Promise.all(keys.slice(i, i + 3).map(key => readPanel(key, signal))));
        }
        const sets = lists.slice(1).map(list => new Set(list.flat().map(lower)));
        const names = lists[0].map(row => row.find(item => sets.every(set => set.has(lower(item)))));
        return [...new Set(names.filter(Boolean))];
    }

    window.mountSpatialDemoCompare = async function mountSpatialDemoCompare() {
        const live = window.MultiSAIDSpatialLive;
        const title = document.querySelector('[data-st-demo-context]');
        const section = byId('cross-study-comparison');
        const result = byId('st-cross-result');
        const picker = byId('st-picker');
        const edit = byId('st-edit-samples');
        const rows = byId('st-sample-rows');
        const selected = byId('st-picked');
        const form = byId('sc-filters');
        const search = byId('st-sample-search');
        const gene = byId('st-cross-gene');
        const geneForm = byId('sc-gene-form');
        const status = byId('st-cross-status');
        const shared = byId('sc-shared');
        const topics = [...section.querySelectorAll('button[data-topic]')];

        let samples, registered;
        try {
            const [catalog, slides, metadata] = await Promise.all([
                live.inventoryCatalog(), live.catalog().catch(() => ({slides: []})),
                window.STPublicSamples.publishedMetadata().catch(() => new Map()),
            ]);
            if (!catalog.length) throw Error('Empty inventory.');
            registered = new Map(slides.slides.map(slide => [slide.sample, slide]));
            samples = catalog.map(record => {
                const [accession, condition, tissue, site] = window.SpatialPublicMetadata?.[record.id] || [];
                const review = metadata.get(record.id);
                const image = window.STHistology.stains(record.id);
                if (!image.length) image.push('No registered image');
                const check = window.STReferenceData?.records[record.id]?.status;
                const markers = check === 'concordant' ? 'Label agreement' : check === 'signature' ? 'Signal only' : 'No alternate layer';
                const annotation = window.STScope?.annotationSource(record.id);
                const fit = window.STMatrixEvidence?.[record.id];
                const rna = fit?.agreed ? 'Agreement layer' : fit ? 'No comparable spots' : 'Not assessed';
                return {...record, accession, image, markers, rna, annotation, condition: condition || review?.condition, tissue: tissue || review?.tissue,
                    site: site || review?.site, observation: review?.map};
            }).sort((a, b) => collator.compare(a.study, b.study) || collator.compare(a.sample, b.sample));
        } catch {
            title.textContent = 'The spatial dataset list could not be loaded. Reload to retry.';
            return;
        }
        title.textContent = samples.length + ' datasets · ' + new Set(samples.map(r => r.study)).size + ' studies';

        function registeredRecord(record) {
            const slide = registered.get(live.registeredSample(record.id) || live.registeredSample(record.sample));
            return slide?.sample === record.sample && slide.study === record.study &&
                slide.species === record.species && slide.platform === record.platform ? slide : null;
        }
        function more(parent,label) {
            const d=element('details',undefined,'st-method');
            d.append(element('summary',label)); parent.append(d);return d;
        }
        function extras(pair,query,signal){
            const extra=more(result,'Source measurements and registered tissue');
            extra.ontoggle=async()=>{
                if(!extra.open||extra.dataset.loaded)return;
                extra.dataset.loaded='1';
                const cards=element('div',undefined,'pair');extra.append(cards);
                const area = r => /^GeoMx/.test(r.platform);
                const summaries=await Promise.allSettled(pair.map(r=>area(r) ? null : featureSummary(r,query,signal)));
                if(signal.aborted)return;
                pair.forEach((r,i)=>{
                    if (!area(r)) return cards.append(nativeCard(r,summaries[i].value,query));
                    const card = sampleCard(r);
                    card.append(element('p','Use the reporter summary above to inspect pooled areas by ID. This panel has no point coordinates.', 'analysis-note'));
                    cards.append(card);
                });
                if (pair.some(area)) return;
                const paired=await compatiblePair(live,pair,pair.map(registeredRecord),query).catch(()=>null);
                if(signal.aborted)return;
                if(paired){
                    const images=element('div',undefined,'pair');images.append(...paired.cards);
                    extra.append(element('p','Registered tissue · shared scale from 0 to '+number.format(paired.maximum)+' in log(1 + UMI per 10,000 panel UMIs).'),images);
                }
                const button=element('button','Compare cell labels','btn'),labels=element('div',undefined,'pair st-label-comparison');
                button.type='button';labels.hidden=true;button.setAttribute('aria-expanded','false');
                button.onclick=()=>{
                    labels.hidden=!labels.hidden;button.setAttribute('aria-expanded',String(!labels.hidden));
                    if(labels.childElementCount)return;
                    for(const record of pair){const card=sampleCard(record),body=element('div');card.append(body);labels.append(card);void live.showLabels(body,record.id);}
                };
                extra.append(button,labels);
            };
        }

        const records = new Map(samples.map(record => [record.id, record]));
        const initial = new URL(location.href);
        const params = initial.searchParams;
        const fragment = '#cross-study-comparison?';
        const initialSamples = initial.hash.startsWith(fragment)
            ? new URLSearchParams(initial.hash.slice(fragment.length)).getAll('sample')
            : params.getAll('sample');
        const primary = params.get('dataset') || params.get('id');
        const requested = [primary, ...initialSamples, params.get('compare')].filter(Boolean);
        const picked = [];
        let unknown = 0;
        for (const id of new Set(requested)) {
            const hits = records.has(id) ? [records.get(id)] : samples.filter(r => r.sample === id);
            if (hits.length !== 1) unknown++;
            else if (!picked.includes(hits[0])) picked.push(hits[0]);
        }
        if (unknown) byId('sc-notice').textContent =
            'One or more sample IDs were missing or ambiguous. Choose a full dataset from the catalog.';
        // Old registered-slide links used the first compatible companion by default.
        if (picked.length === 1 && registeredRecord(picked[0]) && !initialSamples.length &&
            !params.has('topic') && !params.has('compare')) {
            const companion = samples.find(r => r.id !== picked[0].id && r.study === picked[0].study &&
                registeredRecord(r)?.panel === registeredRecord(picked[0]).panel);
            if (companion) picked.push(companion);
        }

        let topic = topics.find(button => button.dataset.topic === params.get('topic'))?.dataset.topic || 'expression';
        let feature = params.get('gene')?.trim().slice(0, 512) || (picked[0]?.species === 'mouse' ? 'Krt14' : defaultGene);
        let page = Math.max(0, Number.parseInt(params.get('columns'), 10) - 1 || 0);
        let current = [], names = [], lastFirst, commonNames;
        let delay, active;
        const filters = [...form.querySelectorAll('select')];
        for (const select of filters) {
            if (select.name === 'annotation') {
                const sources = window.STScope?.annotationSources || {};
                for (const [key, label] of Object.entries(sources)) select.add(new Option(label, key));
            } else {
                const values = new Set(samples.flatMap(r => r[select.name]).filter(Boolean));
                for (const value of [...values].sort(collator.compare)) select.add(new Option(value, value));
            }
            const requestedValue = params.get(select.name);
            if (requestedValue && [...select.options].some(option => option.value === requestedValue)) {
                select.value = requestedValue;
            }
        }
        const items = samples.map(record => {
            const tr = rows.insertRow();
            const label = element('label');
            const check = element('input');
            check.type = 'checkbox';
            check.value = record.id;
            check.setAttribute('aria-label', 'Select ' + record.id);
            label.append(check, record.sample);
            tr.insertCell().append(label);
            const map = record.observation;
            for (const value of [record.study, record.species, record.platform, record.image.join(' · '),
                window.STScope?.annotationSources[record.annotation], record.markers, record.rna, record.condition, record.tissue,
                map && number.format(map.n) + ' ' + (map.kind === 'areas' ? 'areas' : window.STMeasure.unit(record.platform).toLowerCase() + 's')]) {
                const cell = tr.insertCell();
                if (value?.length > 65) cell.title = value;
                cell.textContent = value?.length > 65 ? value.slice(0, 62) + '…' : value || '—';
            }
            const text = lower([tr.textContent, record.id, record.accession, record.condition, record.site,
                record.tissue, record.study, record.platform, record.sample, window.SpatialStudyMetadata?.[record.study]?.title].join(' '));
            tr.onclick = event => { if (!event.target.closest('label, input')) check.click(); };
            check.onchange = () => {
                if (check.checked) picked.push(record);
                else picked.splice(picked.indexOf(record), 1);
                refresh(true, check.checked ? picked.length - 1 : undefined);
            };
            return {record, check, tr, text};
        });

        function filter() {
            const words = lower(search.value.trim()).split(/\s+/);
            let count = 0;
            for (const {record, check, tr, text} of items) {
                tr.hidden = filters.some(f => f.value && (f.name === 'image'
                    ? !record.image.includes(f.value) : record[f.name] !== f.value)) || !words.every(w => text.includes(w));
                if (!tr.hidden) count++;
                check.checked = picked.includes(record);
                tr.classList.toggle('is-picked', check.checked);
            }
            byId('sc-count').textContent = count + ' of ' + samples.length + ' datasets · ' + picked.length + ' selected';
            byId('sc-no-match').hidden = count !== 0;
            byId('st-use-samples').disabled = picked.length < 2;
        }
        function pickerOpen(open) {
            edit.setAttribute('aria-expanded', String(open));
            edit.textContent = open ? 'Hide catalog' : 'Edit samples';
            picker.hidden = !open;
        }
        edit.onclick = () => pickerOpen(picker.hidden);
        byId('st-use-samples').onclick = () => {
            pickerOpen(false);
            section.scrollIntoView({block:'start'});
            topics.find(button => button.dataset.topic === topic).focus({preventScroll:true});
        };
        byId('st-clear-samples').onclick = () => {
            picked.length = 0;
            pickerOpen(true);
            refresh(true);
            search.focus();
        };
        function filterSamples() {
            filter();
            rows.closest('.sc-table').scrollTop = 0;
            const url = new URL(location.href);
            for (const {name, value} of filters) {
                if (value) url.searchParams.set(name, value);
                else url.searchParams.delete(name);
            }
            if (url.href !== location.href) history.replaceState(history.state, '', url);
        }
        form.oninput = filterSamples;
        form.onreset = () => requestAnimationFrame(filterSamples);
        form.onsubmit = event => event.preventDefault();
        function showPicked() {
            const list = document.createDocumentFragment();
            picked.forEach((record, index) => {
                const item = element('li');
                const text = element('span', (index + 1) + '. ' + record.sample);
                text.append(element('small', [record.study, record.platform, record.image.join(' · ')].join(' · ')));
                item.append(text);
                const move = (symbol, action, to) => {
                    const button = element('button', symbol);
                    button.type = 'button';
                    button.title = action + ' ' + record.sample;
                    button.setAttribute('aria-label', button.title);
                    button.disabled = to !== null && (to < 0 || to >= picked.length);
                    button.onclick = () => {
                        picked.splice(index, 1);
                        if (to !== null) picked.splice(to, 0, record);
                        refresh(true, to);
                        const target = selected.children[to ?? Math.min(index, picked.length - 1)];
                        (target?.querySelector('button:enabled') || edit).focus({preventScroll:true});
                    };
                    item.append(button);
                };
                move('←', 'Move left', index - 1);
                move('→', 'Move right', index + 1);
                move('×', 'Remove', null);
                list.append(item);
            });
            selected.replaceChildren(list);
            byId('st-clear-samples').hidden = !picked.length;
        }
        function remember() {
            const url = new URL(location.href);
            const q = url.searchParams;
            for (const key of ['id', 'dataset', 'sample', 'compare', 'columns']) q.delete(key);
            if (picked.length) q.set('dataset', picked[0].id);
            if (picked.length === 2) q.set('compare', picked[1].id);
            checkMapLayer(q);
            if (page) q.set('columns', String(page + 1));
            q.set('topic', topic);
            q.set('gene', feature);
            for (const record of picked) q.append('sample', record.id);
            if (url.hash.startsWith(fragment)) url.hash = '#cross-study-comparison';
            // Very long selections stay shareable without exceeding HTTP request-line limits.
            if (url.search.length > 6000) {
                url.hash = fragment + new URLSearchParams(picked.map(r => ['sample', r.id]));
                q.delete('sample');
                for (const record of current) q.append('sample', record.id);
            }
            history.replaceState(history.state, '', url);
            if (picked[0] && picked[0] !== lastFirst) {
                document.dispatchEvent(new CustomEvent('multisaid:spatial-slide', {detail:{sample: picked[0]?.id}}));
            }
            const sources=section.querySelector('[data-panel="cross-study-comparison"]')?.closest('details');
            if (sources) sources.hidden=!picked.length;
            if (!picked.length) document.dispatchEvent(new Event('st:clear-selection'));
            lastFirst = picked[0];
            document.dispatchEvent(new CustomEvent('multisaid:spatial-feature', {detail:{gene: feature}}));
        }
        function setGene(value) {
            if (!value?.trim()) return;
            feature = value.trim();
            if (geneForm.hidden) topic = 'expression';
            refresh();
        }
        function suggest() {
            const query = lower(gene.value.trim());
            const matches = names.filter(name => lower(name).startsWith(query)).slice(0, 100);
            byId('sc-gene-options').replaceChildren(...matches.map(name => new Option(name, name)));
        }
        gene.oninput = suggest;
        geneForm.onsubmit = event => {
            event.preventDefault();
            if (gene.value.trim()) setGene(gene.value);
            else gene.value = feature;
        };
        for (const button of topics) button.onclick = () => {
            if (topic === button.dataset.topic) return;
            topic = button.dataset.topic;
            refresh();
        };
        byId('sc-prev').onclick = () => { page--; refresh(); };
        byId('sc-next').onclick = () => { page++; refresh(); };
        byId('sc-share').onclick = async event => {
            const button = event.currentTarget;
            try {
                await navigator.clipboard.writeText(location.href);
                button.textContent = 'Link copied';
                setTimeout(() => { button.textContent = 'Copy link'; }, 1800);
            } catch { window.prompt('Copy comparison link', location.href); }
        };

        async function loadSuggestions(signal) {
            if (picked.some(r => /^GeoMx/.test(r.platform))) {
                shared.textContent = 'Enter the complete target name. Each sample is checked against its own panel.';
                return;
            }
            try {
                const common = commonNames ?? await sharedGenes(picked, signal);
                if (signal.aborted || common === null) return;
                commonNames = names = common;
                suggest();
                if (!common.length) {
                    shared.textContent = 'No shared panel is indexed. Inspect availability for each sample.';
                    return;
                }
                shared.textContent = number.format(common.length) + ' shared features. Type a symbol or ID, or try';
                const suggestions = ['KRT14','KRT5','COL1A1','LUM','VIM','CD74','PECAM1','CD3D','S100A8'];
                const choices = suggestions.map(symbol => common.find(g => lower(g) === lower(symbol)));
                const offered = new Set([...choices, ...common].filter(g => g && lower(g) !== lower(feature)));
                if (!offered.size) shared.textContent = 'One shared feature in the selected samples.';
                for (const name of [...offered].slice(0, 5)) {
                    const option = element('button', name);
                    option.type = 'button';
                    option.onclick = () => setGene(name);
                    shared.append(option);
                }
            } catch {
                if (!signal.aborted) shared.textContent = 'Shared suggestions are unavailable. Enter a gene to query each sample.';
            }
        }
        async function draw(signal) {
            if (!geneForm.hidden) void loadSuggestions(signal);
            const host = element('div');
            result.replaceChildren(host);
            const visible = current.slice();
            try {
                await window.SpatialComparePlots.render(host, {samples: visible, topic, gene: feature, signal,
                    onGeneChange: symbol => {
                        if (signal.aborted) return;
                        topic = 'expression';
                        setGene(symbol);
                        byId('sc-visualize').scrollIntoView({block: 'start'});
                    }});
                if (!signal.aborted) status.textContent = '';
            } catch {
                if (!signal.aborted) status.textContent = 'This view could not be loaded. Choose another topic or reload to retry.';
            }
            if (!signal.aborted && picked.length === 2 && topic === 'expression') extras(visible, feature, signal);
        }
        function refresh(changed = false, modifiedIndex) {
            clearTimeout(delay);
            active?.abort();
            active = new AbortController();
            const {signal} = active;
            if (changed) {
                byId('sc-notice').textContent = '';
                commonNames = undefined;
            }
            filter();
            showPicked();
            section.classList.toggle('no-selection', !picked.length);
            // Balance large sets over groups of at most six columns, without orphan columns.
            const count = Math.ceil(picked.length / 6);
            if (modifiedIndex != null) page = Math.floor(modifiedIndex * count / picked.length);
            page = Math.min(page, Math.max(0, count - 1));
            const boundary = n => Math.ceil(n * picked.length / (count || 1));
            const first = boundary(page);
            current = picked.slice(first, boundary(page + 1));
            byId('sc-pages').hidden = count < 2;
            const mixed = new Set(picked.map(r => r.species)).size > 1;
            byId('sc-page-info').textContent = 'Samples ' + (first + 1) + '–' + (first + current.length) + ' of ' +
                picked.length + (mixed ? ' · Mixed species. No ortholog mapping.' : '');
            byId('sc-prev').disabled = !page;
            byId('sc-next').disabled = page >= count - 1;
            for (const button of topics) button.setAttribute('aria-pressed', String(button.dataset.topic === topic));
            names = [];
            shared.replaceChildren();
            byId('sc-gene-options').replaceChildren();
            gene.value = feature;
            geneForm.hidden = !['expression','interactions'].includes(topic) || picked.length < 2;
            remember();
            result.replaceChildren();
            if (picked.length < 2) {
                status.textContent = picked.length ? 'Select one more sample to compare.' : 'Select at least two samples to compare.';
                return;
            }
            status.textContent = 'Loading comparisons…';
            const finish = window.MultiSAIDLoading?.start('Loading comparisons…',{signal});
            delay = setTimeout(() => draw(signal).finally(() => finish?.()), changed ? 350 : 0);
        }

        byId('st-comparison-workspace').hidden = false;
        pickerOpen(picked.length < 2);
        refresh();
    };
})();
