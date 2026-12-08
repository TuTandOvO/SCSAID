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
        const response = await fetch(`${inventoryPath}${route}?${new URLSearchParams(params)}`, {
            headers: {Accept: 'application/json'}, signal,
        });
        if (!response.ok) throw new Error('The spatial inventory could not be loaded.');
        return response.json();
    }

    function sampleOptions(select, records, isRegistered) {
        const studies = new Map();
        [...records].sort((a, b) => Number(isRegistered(b)) - Number(isRegistered(a)) ||
            collator.compare(a.study, b.study) || collator.compare(a.sample, b.sample)).forEach(record => {
            const label = record.study || 'Study not recorded';
            if (!studies.has(label)) {
                const group = document.createElement('optgroup');
                group.label = label;
                studies.set(label, group);
            }
            const sampleLabel = [record.sample, record.platform, record.species].filter(Boolean).join(' · ');
            studies.get(label).append(new Option(sampleLabel, record.id));
        });
        select.replaceChildren(...studies.values());
    }

    function sampleCard(record) {
        const card = element('div', undefined, 'spatial-comparison-sample');
        const title = element('a', record.sample);
        title.href = `${comparisonPath}?${new URLSearchParams({dataset: record.id})}#sample-overview`;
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

    window.mountSpatialDemoCompare = async function mountSpatialDemoCompare() {
        const first = document.getElementById('st-cross-first');
        const second = document.getElementById('st-cross-second');
        const gene = document.getElementById('st-cross-gene');
        const result = document.getElementById('st-cross-result');
        const live = window.MultiSAIDSpatialLive;
        if (!first || !second || !gene || !result || !live) throw new Error('The Cross-study comparison controls are unavailable.');

        const status = document.getElementById('st-cross-status') || element('p', undefined, 'analysis-note');
        status.setAttribute('role', 'status');
        if (!status.isConnected) result.after(status);
        const controls = [first, second, gene];
        controls.forEach(control => { control.disabled = true; });
        status.textContent = 'Loading spatial samples…';

        let records;
        let registered;
        const finishLoading = window.MultiSAIDLoading?.start('Loading spatial samples…', {announce: false});
        try {
            const [samples, catalog] = await Promise.all([live.inventoryCatalog(), live.catalog().catch(() => ({slides: []}))]);
            records = new Map(samples.map(record => [record.id, record]));
            registered = new Map(catalog.slides.map(slide => [slide.sample, slide]));
        } catch {
            status.textContent = 'The spatial sample list could not be loaded. Reload to try again.';
            return;
        } finally {
            finishLoading?.();
        }

        function registeredRecord(record) {
            const slide = registered.get(live.registeredSample(record.id) || live.registeredSample(record.sample));
            return slide?.sample === record.sample && slide.study === record.study &&
                slide.species === record.species && slide.platform === record.platform ? slide : null;
        }
        const samples = [...records.values()];
        const sections = samples.filter(registeredRecord).sort((a, b) => collator.compare(a.sample, b.sample));
        const initial = new URLSearchParams(location.search);
        const initialRecord = id => records.get(id) || sections.find(record => record.sample === id);
        const primary = initialRecord(initial.get('dataset')) || sections[0] || samples[0];
        const secondary = initialRecord(initial.get('compare')) ||
            sections.find(record => record.id !== primary.id) || samples.find(record => record.id !== primary.id);
        sampleOptions(first, samples, record => !!registeredRecord(record));
        sampleOptions(second, samples, record => !!registeredRecord(record));
        first.value = primary.id;
        second.value = secondary.id;
        const requested = initial.get('gene') || gene.value.trim() || defaultGene;
        if (gene instanceof HTMLSelectElement && ![...gene.options].some(option => option.value === requested)) {
            gene.add(new Option(requested, requested));
        }
        gene.value = requested.slice(0, 128);
        let suggestions = gene.list;
        if (gene instanceof HTMLInputElement) gene.maxLength = 128;
        if (gene instanceof HTMLInputElement && !suggestions) {
            suggestions = element('datalist');
            suggestions.id = 'st-cross-gene-options';
            gene.setAttribute('list', suggestions.id);
            gene.after(suggestions);
        }
        controls.forEach(control => { control.disabled = false; });

        let pending;
        let timer;
        async function compare() {
            pending?.abort();
            const request = new AbortController();
            pending = request;
            const query = gene.value.trim();
            const pair = [records.get(first.value), records.get(second.value)];
            result.replaceChildren();
            delete result.dataset.mode;
            if (first.value === second.value || !query) {
                status.textContent = first.value === second.value ? 'Select two different samples.' : 'Enter a measured gene or feature ID.';
                return;
            }
            const address = new URL(location.href);
            address.searchParams.set('dataset', pair[0].id);
            address.searchParams.set('compare', pair[1].id);
            address.searchParams.set('gene', query);
            if (address.href !== location.href) history.replaceState(history.state, '', address);
            document.dispatchEvent(new CustomEvent('multisaid:spatial-slide', {detail: {sample: pair[0].id}}));
            status.textContent = 'Reading feature measurements…';
            const finish = window.MultiSAIDLoading?.start('Reading feature measurements…', {signal: request.signal, announce: false});
            try {
                const summaries = Promise.allSettled(pair.map(record => featureSummary(record, query, request.signal)));
                const maps = compatiblePair(live, pair, pair.map(registeredRecord), query).catch(() => null);
                const [native, paired] = await Promise.all([summaries, maps]);
                if (request.signal.aborted) return;

                const reports = native.map(item => item.status === 'fulfilled' ? item.value : null);
                const proposed = new Map();
                reports.forEach(report => report?.rows.forEach(([symbol, id]) => {
                    for (const name of [symbol, id]) {
                        if (typeof name === 'string' && name && !proposed.has(name)) proposed.set(name, `${symbol} · ${id}`);
                    }
                }));
                if (suggestions) {
                    suggestions.replaceChildren(...[...proposed].slice(0, 50).map(([name, title]) => new Option(title, name)));
                } else if (gene instanceof HTMLSelectElement) {
                    gene.replaceChildren(new Option(query, query), ...[...proposed]
                        .filter(([name]) => name !== query).slice(0, 50).map(([name, title]) => new Option(title, name)));
                    gene.value = query;
                }
                const comparison = element('div', undefined, 'pair');
                if (paired) {
                    result.dataset.mode = 'registered';
                    status.textContent = `Paired maps share a 0–${number.format(paired.maximum)} scale in log(1 + UMI per 10,000 panel UMIs).`;
                    comparison.append(...paired.cards);
                } else {
                    result.dataset.mode = 'native';
                    status.textContent = pair[0].species === pair[1].species
                        ? 'Each sample’s feature summary uses its own reported units.'
                        : 'Each sample’s feature summary uses its own species-specific identifiers and reported units. Cross-species comparison requires ortholog mapping.';
                    comparison.append(...pair.map((record, index) => nativeCard(record, reports[index], query)));
                }
                result.replaceChildren(comparison);
                if (live.reviewed()) {
                    const button = element('button', 'Compare cell labels', 'btn');
                    button.type = 'button';
                    const labels = element('div', undefined, 'pair st-label-comparison');
                    button.onclick = () => {
                        labels.hidden = !labels.hidden;
                        button.setAttribute('aria-expanded', String(!labels.hidden));
                        if (labels.childElementCount) return;
                        for (const record of pair) {
                            const card = sampleCard(record);
                            const body = element('div');
                            card.append(body);
                            labels.append(card);
                            void live.showLabels(body, record.id);
                        }
                    };
                    labels.hidden = true;
                    button.setAttribute('aria-expanded','false');
                    result.append(button,labels);
                }
                result.dispatchEvent(new CustomEvent('st-comparison-ready', {bubbles:true, detail:{registered:!!paired}}));
            } finally {
                finish?.();
            }
        }

        const update = () => { clearTimeout(timer); void compare(); };
        controls.forEach(control => control.addEventListener('change', update));
        gene.addEventListener('input', () => {
            pending?.abort();
            clearTimeout(timer);
            timer = setTimeout(update, 350);
        });
        gene.addEventListener('keydown', event => {
            if (event.key === 'Enter') {
                event.preventDefault();
                update();
            }
        });
        await compare();
    };
})();
