(() => {
    'use strict';

    const columns = ['Mature names', 'Accessions', 'Cluster', 'Reads', 'CPM'];
    const integer = new Intl.NumberFormat('en-US');
    const decimal = new Intl.NumberFormat('en-US', {maximumFractionDigits: 6});
    const ns = 'http://www.w3.org/2000/svg';

    function node(tag, text, className) {
        const element = document.createElement(tag);
        if (text !== undefined) element.textContent = text;
        if (className) element.className = className;
        return element;
    }

    function button(text, click) {
        const control = node('button', text, 'mp-button');
        control.type = 'button';
        control.addEventListener('click', click);
        return control;
    }

    function anchor(text, href) {
        const link = node('a', text);
        link.href = href;
        return link;
    }

    function box(title) {
        const panel = node('section', undefined, 'mp-box');
        panel.append(node('h3', title));
        return panel;
    }

    function svg(tag, attrs, value) {
        const item = document.createElementNS(ns, tag);
        for (const [key, v] of Object.entries(attrs)) item.setAttribute(key, v);
        if (value !== undefined) item.textContent = value;
        return item;
    }

    async function fromArchive(record, signal) {
        const params = new URLSearchParams({dataset: record.id});
        const opts = {signal, priority: 'high', headers: {Accept: 'application/json'}};
        const base = '/api/inventory/mirna/';
        const fast = await fetch(base + 'expression-profile?' + params, opts);
        if (fast.ok && fast.headers.get('content-type')?.includes('application/json')) {
            const full = await fast.json();
            if (full.dataset !== record.id) throw new Error('The sample returned by the archive differs from the selected sample.');
            return full;
        }
        if (!fast.ok && ![400, 404, 501].includes(fast.status)) {
            throw new Error('The complete sample profile is temporarily unavailable.');
        }
        // Older servers expose the same detected clusters via the paginated inventory.
        params.set('tool', 'mature_expression');
        const rows = [];
        let offset = 0;
        const expected = record.metrics['Detected mature clusters'];
        if (!Number.isSafeInteger(expected)) throw new Error('The sample lacks an archived cluster count.');
        do {
            params.set('offset', String(offset));
            const response = await fetch(base + 'query?' + params, opts);
            if (!response.ok) throw new Error('The released expression table is temporarily unavailable.');
            const page = await response.json();
            if (page.offset !== offset || JSON.stringify(page.columns) !== JSON.stringify(columns) || !Array.isArray(page.rows)) {
                throw new Error('The archived expression table has an unexpected format.');
            }
            rows.push(...page.rows);
            if (page.next_offset === null) return {columns, rows};
            if (!page.rows.length || page.next_offset !== rows.length || rows.length >= expected) {
                throw new Error('The archived expression pages disagree with the sample inventory.');
            }
            offset = page.next_offset;
        } while (!signal.aborted);
        throw new DOMException('Aborted', 'AbortError');
    }

    function rank(full, record) {
        if (JSON.stringify(full.columns) !== JSON.stringify(columns) || !Array.isArray(full.rows)) {
            throw new Error('The released profile has an unexpected column layout.');
        }
        const detected = record.metrics['Detected mature clusters'];
        const total = record.metrics['Mature-assigned reads'];
        let readsSeen = 0;
        const seen = new Set();
        const results = [];
        for (const [names, accessions, cluster, reads, cpm] of full.rows) {
            if (typeof names !== 'string' || !names || typeof accessions !== 'string' || !accessions ||
                typeof cluster !== 'string' || !cluster || seen.has(cluster) || !Number.isSafeInteger(reads) ||
                reads < 0 || !Number.isFinite(cpm) || cpm < 0 ||
                Math.abs(cpm - (total ? reads * 1e6 / total : 0)) > 0.00000051) {
                throw new Error('The expression profile does not reconcile with the archived count matrix.');
            }
            seen.add(cluster);
            readsSeen += reads;
            if (reads) results.push({names, accessions, cluster, reads, cpm, value: Math.log2(1 + cpm)});
        }
        if (readsSeen !== total || results.length !== detected) {
            throw new Error('The sample read total or detected cluster count is incomplete.');
        }
        return results.sort((a, b) => b.reads - a.reads || a.cluster.localeCompare(b.cluster));
    }

    function drawPlot(host, ranked, selected, select) {
        const rows = ranked.slice(0, 10);
        if (selected && !rows.includes(selected)) rows.push(selected);
        const width = Math.max(210, host.clientWidth);
        const left = Math.min(145, Math.round(width * .38));
        const right = width - (width >= 420 ? 52 : 26), top = 10, bottom = top + rows.length * 24;
        const tickSize = ranked[0].value > 10 ? 5 : 2;
        const max = Math.max(tickSize, Math.ceil(ranked[0].value / tickSize) * tickSize);
        const x = value => left + (right - left) * value / max;
        const plot = svg('svg', {viewBox: `0 0 ${width} ${bottom + 54}`, role: 'group', 'aria-label': 'Highest expression in this sample, log₂(CPM + 1)'});
        for (let n = 0; n <= max; n += tickSize) {
            const point = x(n);
            plot.append(svg('line', {x1: point, x2: point, y1: top, y2: bottom, class: 'mp-grid'}),
                svg('text', {x: point, y: bottom + 17, 'text-anchor': 'middle'}, n));
        }
        plot.append(svg('text', {x: (left + right) / 2, y: bottom + 39, 'text-anchor': 'middle'}, 'log₂(CPM + 1)'));
        rows.forEach((item, i) => {
            const label = item.names.split(',')[0];
            const row = svg('g', {class: 'mp-bar', role: 'button', tabindex: 0,
                'aria-label': item.names + ', ' + decimal.format(item.cpm) + ' CPM',
                'aria-pressed': String(item === selected)});
            const y = top + 24 * i;
            row.append(svg('title', {}, item.names + ' · ' + decimal.format(item.cpm) + ' CPM'),
                svg('text', {x: left - 6, y: y + 16, 'text-anchor': 'end'}, label),
                svg('rect', {x: left, y: y + 3, width: x(item.value) - left, height: 17}));
            if (width >= 420) row.append(svg('text', {x:x(item.value)+7, y:y+16, class:'mp-bar-value'},item.value.toFixed(2)));
            row.addEventListener('click', () => select(item));
            row.addEventListener('keydown', event => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    select(item);
                    host.querySelector('[aria-pressed="true"]')?.focus();
                }
            });
            plot.append(row);
        });
        host.replaceChildren(plot);
    }

    function drawTargetLinks(body, signal) {
        const graph = body.querySelector('#mirna-target-graph');
        const source = graph.querySelector('#mirna-target-source-node');
        const nodes = graph.querySelector('#mirna-target-nodes');
        const edges = svg('svg', {class: 'mp-target-edges', 'aria-hidden': 'true'});
        graph.prepend(edges);
        function redraw() {
            const bounds = graph.getBoundingClientRect();
            if (!bounds.width || !bounds.height) return;
            const start = source.getBoundingClientRect();
            const x1 = start.right - bounds.left - 8;
            const y1 = start.top + start.height / 2 - bounds.top;
            edges.replaceChildren(...Array.from(nodes.querySelectorAll('button'), target => {
                const end = target.getBoundingClientRect();
                return svg('line', {x1, y1, x2: end.left - bounds.left + 6, y2: end.top + end.height / 2 - bounds.top});
            }));
        }
        const resize = new ResizeObserver(redraw);
        resize.observe(graph);
        const change = new MutationObserver(redraw);
        change.observe(nodes, {childList: true, subtree: true});
        signal.addEventListener('abort', () => {
            resize.disconnect();
            change.disconnect();
        }, {once: true});
    }

    function enrichmentDots(body, signal) {
        const ranking = body.querySelector('#mirna-enrich-plot');
        const chart = node('div', undefined, 'mp-dots');
        const legend = node('p', undefined, 'mp-hint');
        ranking.before(chart, legend);
        let results;
        function draw() {
            if (!results) return;
            const {mappedTargets, rows} = results;
            legend.hidden = !rows.length;
            if (!rows.length || !mappedTargets) { chart.replaceChildren(); return; }
            const width = chart.clientWidth;
            if (!width) return;
            const left = Math.min(210, width * .43), right = width - 24;
            const top = 15, rowHeight = width < 480 ? 32 : 26, bottom = top + rowHeight * rows.length;
            const maxX = Math.max(.1, Math.ceil(10 * Math.max(...rows.map(row => row.count / mappedTargets))) / 10);
            const strength = q => -Math.log10(Math.max(Number.MIN_VALUE, q));
            const maxQ = Math.max(1, ...rows.map(row => strength(row.q)));
            const maxCount = Math.max(...rows.map(row => row.count));
            const significant = rows.filter(row => row.q < .05).length;
            legend.textContent = `Showing ${rows.length} overlapping pathways; ${significant} shown with BH FDR < 0.05. Dot size shows overlap count. Darker blue indicates a smaller adjusted P value.`;
            const x = value => left + (right - left) * value / maxX;
            const figure = svg('svg', {viewBox: `0 0 ${width} ${bottom + 52}`, role: 'group', 'aria-label': 'Reactome pathway enrichment dot plot'});
            for (let tick = 0; tick <= 4; tick++) {
                const value = maxX * tick / 4;
                figure.append(svg('line', {x1: x(value), x2: x(value), y1: top, y2: bottom, class: 'mp-grid'}),
                    svg('text', {x: x(value), y: bottom + 16, 'text-anchor': 'middle'}, Number(value.toFixed(3))));
            }
            figure.append(svg('text', {x: (left + right) / 2, y: bottom + 38, 'text-anchor': 'middle'}, 'Mapped target gene ratio'));
            rows.forEach((row, i) => {
                const y = top + (i + .5) * rowHeight;
                const ratio = row.count / mappedTargets;
                const full = `${row.name} · ${row.count}/${mappedTargets} mapped targets · P ${row.p} · BH ${row.q}`;
                const dot = svg('g', {tabindex: 0, role: 'button', class: 'mp-dot', 'aria-label': full,
                    'data-pathway': row.id, 'data-overlap': row.count, 'data-q': row.q});
                const limit = Math.max(9, Math.floor((left - 6) / 6.5));
                const label = row.name.length > limit ? row.name.slice(0, limit - 1) + '…' : row.name;
                const blue = strength(row.q) / maxQ;
                const rgb = [189 - 142 * blue, 220 - 137 * blue, 231 - 95 * blue].map(Math.round);
                dot.append(svg('title', {}, full),
                    svg('rect', {x: 0, y: y - rowHeight / 2, width, height: rowHeight, fill: 'transparent'}),
                    svg('text', {x: left - 6, y: y + 4, 'text-anchor': 'end'}, label),
                    svg('circle', {cx: x(ratio), cy: y, r: 3 + 8 * Math.sqrt(row.count / maxCount), fill: 'rgb(' + rgb.join(',') + ')'}));
                const select = () => ranking.querySelector(`[data-mirna-enrich-pathway="${CSS.escape(row.id)}"]`)?.click();
                dot.addEventListener('click', select);
                dot.addEventListener('keydown', event => {
                    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); select(); }
                });
                figure.append(dot);
            });
            chart.replaceChildren(figure);
        }
        const resize = new ResizeObserver(draw);
        resize.observe(chart);
        signal.addEventListener('abort', () => resize.disconnect(), {once: true});
        return result => { results = result; draw(); };
    }

    function analysisEvidence(section, type, record, allowed, signal) {
        const network = type === 'network';
        const title = network ? 'Regulatory Network' : 'Enrichment Analysis';
        const method = node('details', undefined, 'mp-method');
        method.append(node('summary', 'Methodology & data provenance'));
        method.append(node('p', network ?
            'miRVerified v4 provides literature-curated human microRNA–target interactions, indexed by mature accession and Ensembl gene.' :
            'The focused reviewer uses miRVerified v4 targets and Reactome v98 human pathways. It tests over-representation against annotated target genes and applies Benjamini–Hochberg correction.'));
        const ref = anchor('miRVerified v4', 'https://doi.org/10.5281/zenodo.19744622');
        method.append(ref);
        if (!network) method.append(' · ', anchor('Reactome v98', 'https://doi.org/10.5281/zenodo.24067822'));
        const body = box(network ? 'miRNA–Target Gene Network' : 'Pathway Enrichment');
        const message = node('p', undefined, 'mp-state');
        body.append(message);
        const eligibleStudy = record.study === 'GSE36236' && record.species === 'human';
        const available = allowed && eligibleStudy;
        const capability = network ? 'target evidence' : 'Reactome enrichment';
        message.textContent = available ? 'Select a measured microRNA to inspect its curated reference evidence.' :
            (eligibleStudy ? 'This build does not include the curated ' + capability + ' index for this study.' :
                'The released sample matrix contains mature expression counts. The focused ' + capability + ' index covers the human GSE36236 collection.');
        section.replaceChildren(node('h2', title), method, body);
        let viewer;
        let observer;
        function clear() {
            observer?.disconnect();
            observer = null;
            viewer?.clear();
        }
        return {
            available,
            clear,
            error(text) { clear(); message.textContent = text; },
            render(profile, run, restore) {
                const template = document.getElementById(network ? 'mirna-network-template' : 'mirna-enrichment-template');
                const create = network ? window.createMirnaTargetNetwork : window.createMirnaTargetEnrichment;
                message.textContent = 'Reference evidence for ' + profile.name + ' · ' + record.id + ' · ' + run +
                    '. Published target interactions are indexed independently of this sample’s expression.';
                if (template && create) {
                    if (!viewer) {
                        body.append(template.content.cloneNode(true));
                        if (network) {
                            viewer = create();
                            drawTargetLinks(body, signal);
                        } else {
                            viewer = create({onResults: enrichmentDots(body, signal)});
                        }
                    }
                    // The sample table and comparison do not need either large
                    // reference file. Start only the panel the reader reaches.
                    if (location.hash === '#' + type || !window.IntersectionObserver) {
                        viewer.render(profile, {restore});
                        return;
                    }
                    const pending = new IntersectionObserver(entries => {
                        if (signal.aborted || observer !== pending || !entries.some(e => e.isIntersecting)) return;
                        pending.disconnect();
                        observer = null;
                        viewer.render(profile, {restore});
                    }, {rootMargin: '-110px 0px -60px'});
                    observer = pending;
                    pending.observe(section);
                } else {
                    message.append(' The evidence panel could not be initialized. Refresh the page to retry.');
                }
            },
        };
    }

    // The GSE36236 profile already fetched for the evidence panels also
    // contains exact-canonical counts. Keep this denominator separate from
    // the sample's mature-assigned read total, including for matched runs.
    function canonicalTable(catalog, library, profile) {
        const values = new Map(profile.values.map(row => [row.run, row]));
        if (values.size !== profile.values.length || values.size !== catalog.libraries.length ||
            !catalog.libraries.every(item => values.has(item.run))) return;
        const peers = catalog.libraries.filter(item => library.matched_group &&
            item.matched_group === library.matched_group && item.run !== library.run);
        const table = node('table');
        const header = table.createTHead().insertRow();
        for (const label of ['Sample', 'Run', 'Exact yield', 'Exact reads', 'Cluster reads', 'CPM']) {
            const cell = node('th', label);
            cell.scope = 'col';
            header.append(cell);
        }
        const body = table.createTBody();
        for (const item of [library, ...peers]) {
            const value = values.get(item.run);
            if (!value || !Number.isSafeInteger(item.canonical_reads) || item.canonical_reads <= 0 ||
                !Number.isSafeInteger(value.count) || value.count < 0 || value.count > item.canonical_reads ||
                !Number.isFinite(value.cpm) || value.cpm < 0) return;
            const row = body.insertRow();
            const yieldPct = Number.isFinite(item.canonical_yield_pct)
                ? decimal.format(item.canonical_yield_pct) + '%' : 'Not reported';
            for (const text of [item.geo_sample, item.run, yieldPct, integer.format(item.canonical_reads),
                integer.format(value.count), decimal.format(value.cpm)]) row.insertCell().textContent = text;
        }
        const frame = node('div', undefined, 'mi-qc-scroll mp-canonical-table');
        frame.tabIndex = 0;
        frame.setAttribute('aria-label', 'Exact-canonical expression');
        frame.append(table);
        const note = node('p', 'CPM uses the total exact-canonical mature reads in each library. ' +
            (peers.length ? 'The selected sample appears first, followed by its matched specimens.' : ''), 'mp-hint');
        const aliases = profile.aliases.map(alias => alias.name + ' · ' + alias.accession).join(' / ');
        const label = node('p', profile.id + ' · ' + aliases);
        const result = document.createDocumentFragment();
        const params = new URLSearchParams({cluster:profile.id, library:library.run});
        result.append(label, note, frame, anchor('Compare exact-canonical profiles across GSE36236',
            '/review/mirna/?' + params + '#mirna-expression'));
        return result;
    }

    // An independent query can also return clusters with zero counts. It
    // never changes the sample feature, chart or associated target evidence.
    function canonicalSearch(details, catalog, library, initial, signal) {
        if (signal.aborted || catalog.normalization !== 'cpm_of_exact_canonical_reads' ||
            !/^SRR\d+$/.test(library.run)) return;
        const title = 'Exact-canonical expression';
        const summary = node('summary', title);
        const form = node('form', undefined, 'mp-pair-tools');
        const field = node('label', 'Search all canonical clusters, including undetected ones');
        const input = node('input');
        input.type = 'search';
        input.maxLength = 64;
        input.required = true;
        input.placeholder = 'miRNA, MIMAT or cluster ID';
        field.append(input);
        const submit = node('button', 'Search', 'mp-button');
        submit.type = 'submit';
        const pick = node('label', 'Matching cluster');
        const matches = node('select');
        pick.append(matches);
        pick.hidden = true;
        form.append(field, submit, pick);
        const status = node('p');
        status.setAttribute('role', 'status');
        const result = node('div');
        const scope = node('p', library.geo_sample + ' · ' + library.run +
            ' · This lookup leaves the sample profile and its target evidence unchanged.', 'mp-hint');
        details.replaceChildren(summary, scope, form, status, result);
        details.hidden = false;

        let pending;
        signal.addEventListener('abort', () => pending?.abort(), {once: true});
        function display(profile, id) {
            if (profile.id !== id || !Array.isArray(profile.aliases) ||
                !profile.aliases.length || !Array.isArray(profile.values)) throw Error();
            const panel = canonicalTable(catalog, library, profile);
            if (!panel) throw Error();
            result.replaceChildren(panel);
            summary.textContent = title + ' · ' + profile.name;
        }
        async function lookup(search) {
            if (signal.aborted) return;
            pending?.abort();
            const request = pending = new AbortController();
            summary.textContent = title;
            result.replaceChildren();
            status.textContent = 'Loading exact-canonical expression…';
            const read = async (path, params) => {
                const response = await fetch('/api/review/mirna/' + path + '?' + new URLSearchParams(params),
                    {signal: request.signal});
                if (!response.ok) throw Error();
                return response.json();
            };
            try {
                if (search) {
                    matches.replaceChildren();
                    pick.hidden = true;
                    const q = input.value.trim();
                    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(q)) {
                        status.textContent = 'Enter a mature name, accession or cluster ID.';
                        return;
                    }
                    const answer = await read('search', {q});
                    if (request.signal.aborted) return;
                    if (!answer.matches.length) {
                        status.textContent = 'No canonical cluster matches this search.';
                        return;
                    }
                    matches.replaceChildren(...answer.matches.map(row => new Option(row.name + ' · ' + row.id, row.id)));
                    pick.hidden = matches.length === 1;
                    matches.title = answer.more ? 'First 20 matches' : '';
                }
                const id = matches.value;
                if (!/^h_mirbase_[0-9]{5}$/.test(id)) throw Error();
                const profile = await read('profile', {cluster:id});
                if (request.signal.aborted) return;
                display(profile, id);
                status.textContent = matches.title ? 'Showing the first 20 matches. Refine your search for more.' : '';
            } catch {
                if (!request.signal.aborted) status.textContent = 'Could not verify this profile. Search again to retry.';
            }
        }
        form.onsubmit = event => { event.preventDefault(); lookup(true); };
        matches.onchange = () => lookup(false);
        if (initial) {
            try { display(initial, initial.id); }
            catch { status.textContent = 'This cluster has no verified exact-canonical counts.'; }
        }
    }

    function evidenceSelection(record, panels, signal) {
        const enabled = panels.filter(panel => panel.available);
        if (!enabled.length) return () => {};
        let catalogRequest;
        let active;
        signal.addEventListener('abort', () => {
            active?.abort();
            enabled.forEach(panel => panel.clear());
        }, {once: true});
        // Only restore link controls for the same measured feature at initial load.
        // The panels can be mounted much later by their visibility observers.
        const url = new URL(location.href);
        let first = url.searchParams.getAll('mirna').length === 1 && !!url.searchParams.get('mirna');
        return async (item, canonical) => {
            const restore = first && Boolean(item);
            first = false;
            if (signal.aborted) return;
            active?.abort();
            const request = active = new AbortController();
            const finishLoading = window.MultiSAIDLoading?.start("Loading the microRNA profile…", {signal: request.signal});
            try {
                for (const panel of enabled) panel.error('Loading curated reference evidence…');
                try {
                    catalogRequest ??= fetch('/api/review/mirna/catalog', {signal}).then(response => {
                        if (!response.ok) throw new Error();
                        return response.json();
                    }).catch(error => { catalogRequest = null; throw error; });
                    const catalog = await catalogRequest;
                    if (request.signal.aborted) return;
                    const matching = catalog.libraries.filter(library => library.geo_sample === record.id);
                    if (catalog.study !== record.study || catalog.species !== record.species || matching.length !== 1) {
                        for (const panel of enabled) panel.error('This sample has no unique library in the focused GSE36236 index.');
                        return;
                    }
                    if (!item) {
                        canonicalSearch(canonical, catalog, matching[0], null, request.signal);
                        for (const panel of enabled) panel.error('Select a detected sample feature to inspect its target evidence.');
                        return;
                    }
                    const query = new URLSearchParams({cluster: item.cluster});
                    const response = await fetch('/api/review/mirna/profile?' + query, {signal: request.signal});
                    if (request.signal.aborted) return;
                    if (response.status === 404) {
                        canonicalSearch(canonical, catalog, matching[0], null, request.signal);
                        for (const panel of enabled) panel.error('The selected cluster has no profile in the focused GSE36236 reference.');
                        return;
                    }
                    if (!response.ok) throw new Error();
                    const profile = await response.json();
                    const accessions = item.accessions.split(',').map(value => value.trim());
                    if (profile.id !== item.cluster || !profile.aliases.some(a => accessions.includes(a.accession)) ||
                        !profile.values.some(value => value.run === matching[0].run)) throw new Error();
                    if (request.signal.aborted) return;
                    canonicalSearch(canonical, catalog, matching[0], profile, request.signal);
                    for (const panel of enabled) panel.render(profile, matching[0].run, restore);
                } catch {
                    if (!request.signal.aborted) for (const panel of enabled) panel.error('The focused reference profile could not be verified. Select a microRNA to retry.');
                }
            } finally {
                finishLoading?.();
            }
        };
    }

    // Reference evidence is joined only by species and mature accession.
    // Each choice cancels both panels so previous evidence cannot linger.
    function referenceEvidence(record, sections, signal) {
        const [enrichment, network] = sections;
        const supported = ['human', 'mouse'].includes(record.species);
        const controls = node('div', undefined, 'mp-reference');
        const picker = node('select');
        picker.setAttribute('aria-label','Mature accession for both reference panels');
        const evidence = node('select');
        evidence.setAttribute('aria-label','Target evidence for both reference panels');
        evidence.add(new Option('Reporter-supported','experimental_reporter'));
        evidence.add(new Option('Predicted · miRDB','computational_prediction'));
        controls.hidden = true;
        controls.append(picker, evidence);
        const terms = box('GO enrichment');
        const genes = box('miRNA–target gene network');
        const basis = node('p', 'Reference targets and GO use the selected mature accession and species. They do not establish regulation in this sample.','mp-hint');
        const sources = node('details', undefined, 'mp-hint');
        sources.append(node('summary','Sources and evidence levels'),
            'Reporter assays · miRTarBase v11 and ',anchor('miRVerified v4','https://doi.org/10.5281/zenodo.19744622'),
            ' (Haddon, Mahal & Jabbari, ',anchor('CC BY 4.0','https://creativecommons.org/licenses/by/4.0/'),
            '). Predictions · ',anchor('miRDB v6','https://mirdb.org/policy.html'),
            ' scores above 80 (Chen & Wang 2020, Liu & Wang 2019). Each source family has a separate reference background.');
        enrichment.replaceChildren(node('h2','Enrichment Analysis'),controls,basis,sources,terms);
        network.replaceChildren(node('h2','Regulatory Network'),genes);
        const info = node('p', 'Select a detected feature in Expression Results.','mp-state');
        terms.append(info);
        genes.append(info.cloneNode(true));
        let request;
        signal.addEventListener('abort',()=>request?.abort(),{once:true});
        function refresh() {
            if (signal.aborted) return;
            request?.abort();
            const controller = request = new AbortController();
            const accession = picker.value;
            const ref = record.species;
            const pred = evidence.value === 'computational_prediction';
            const params = {reference:ref,contrast:ref,mirnas:accession,evidence:evidence.value,direction:'up',score:0,gene:''};
            const link = (fragment,extra={}) => '/assays/mirna/?'+new URLSearchParams({tab:'targets',study:record.study,reference:ref,mirnas:accession,evidence:params.evidence,...extra})+'#'+fragment;
            const name = picker.selectedOptions[0]?.text;
            for (const [container,view,fragment] of [[genes,'network','target-network'],[terms,'terms','functional']]) {
                const head = container.querySelector('h3');
                const pending = node('p',supported && accession ? 'Loading reference evidence…' : 'No single mature accession is available for this feature and species.','mp-state');
                container.replaceChildren(head,pending);
                if (!accession || !supported) continue;
                const tools = node('div',undefined,'mp-reference');
                tools.append(node('strong',name),node('span',evidence.selectedOptions[0].text),anchor(view === 'terms' ? 'Full GO results' : 'Full target network',link(fragment)));
                if (view==='network') tools.append(anchor('Change evidence','#enrichment'));
                head.after(tools);
                const url = '/api/review/mirna/analysis?'+new URLSearchParams({view,...params,...(view==='terms'?{collection:'GO'}:{})});
                fetch(url,{signal:controller.signal}).then(response=>{
                    if (!response.ok) throw Error();
                    return response.json();
                }).then(data=>{
                    if (controller.signal.aborted) return;
                    const isGO = view==='terms';
                    const rows = isGO ? data.rows.filter(r=>r.bh_fdr!=null).sort((a,b)=>a.bh_fdr-b.bh_fdr) : data.rows;
                    if (!isGO && rows.some(r=>r.MIMAT!==accession || r.evidence!==params.evidence)) throw Error();
                    if (!rows.length) {
                        pending.textContent=isGO ? (data.summary.reason?.replaceAll('_',' ') || 'No overlapping GO terms for these targets.') : 'No mapped target records for this evidence family.';
                        return;
                    }
                    const visible = rows.slice(0,10);
                    const frame = node('div',undefined,'mp-chart-frame');
                    const max = Math.max(...visible.map(r=>Number(r.fold_enrichment)||0),1);
                    const screen = matchMedia('(max-width:700px)');
                    const draw = () => {
                        const small = screen.matches;
                        const step = small ? 40 : 30;
                        const plot = svg('svg',{class:'mp-chart',viewBox:'0 0 '+(small?326:820)+' '+(visible.length*step+54),role:'group','aria-label':isGO?'GO terms for selected mature accession':'Linked reference targets'});
                        const mid = 24+step*(visible.length-1)/2;
                        const start = small ? 109 : 198, end = small ? 150 : 452;
                        if (!isGO) plot.append(svg('text',{x:start-12,y:mid+4,'text-anchor':'end'},accession),
                            svg('circle',{cx:start,cy:mid,r:7,fill:'#245f90'}));
                        for (const [i,r] of visible.entries()) {
                            const y=24+step*i;
                            const item=svg('a',{href:link(fragment,isGO?{term:r.term}:{picked:r.target_entrez})});
                            if (isGO) {
                                const title=r.name.replace(/^GO[A-Z]+_/,'').replaceAll('_',' ').toLowerCase();
                                const limit=small?40:46;
                                item.append(svg('title',{},title+' · '+r.term+' · BH '+r.bh_fdr),
                                    svg('text',{x:small?2:378,y:small?y-8:y+4,'text-anchor':small?'start':'end'},title.length>limit?title.slice(0,limit-1)+'…':title),
                                    svg('rect',{x:small?2:392,y:small?y:y-7,width:(small?205:267)*Number(r.fold_enrichment)/max,height:small?11:14,fill:r.bh_fdr<.05?'#286c9e':'#94bacc'}),
                                    svg('text',{x:small?218:681,y:small?y+10:y+4},'BH '+Number(r.bh_fdr).toPrecision(3)));
                            } else {
                                item.append(svg('title',{},r.mature_name+' → '+r.target_symbol+' · '+r.source),
                                    svg('path',{d:'M'+start+' '+mid+' C '+(small?123:315)+' '+mid+' '+(small?131:339)+' '+y+' '+end+' '+y,stroke:'#89a9bd',fill:'none'}),
                                    svg('circle',{cx:end,cy:y,r:5,fill:'#178374'}),svg('text',{x:end+13,y:y+4},r.target_symbol||r.target_entrez),
                                    svg('text',{x:small?end+13:615,y:small?y+18:y+4,class:'mp-source'},pred?'Score '+Number(r.score).toFixed(2):r.source.replaceAll('_',' ')));
                            }
                            plot.append(item);
                        }
                        if (isGO) plot.append(svg('text',{x:small?2:392,y:visible.length*step+35},'Fold enrichment · 0 to '+max.toPrecision(3)));
                        frame.replaceChildren(plot);
                    };
                    screen.addEventListener('change',draw,{signal:controller.signal});
                    draw();
                    pending.replaceWith(frame,node('p',isGO?
                      'Top '+visible.length+' of '+rows.length.toLocaleString()+' overlapping GO terms · '+data.summary.terms_BH05+' at BH < 0.05. Dark bars pass this threshold. Background and methods are in the full results.':
                      'First '+visible.length+' of '+data.total.toLocaleString()+' matching edges in source order. Select a gene to inspect its evidence.','mp-hint'));
                }).catch(()=>{
                    if (!controller.signal.aborted) pending.replaceChildren('Reference evidence could not be loaded. ',button('Retry',refresh));
                });
            }
        }
        const args = new URLSearchParams(location.search);
        if (args.get('refEvidence') === 'computational_prediction') evidence.value = args.get('refEvidence');
        picker.onchange = evidence.onchange = () => {
            const url = new URL(location.href);
            url.searchParams.set('refAccession',picker.value);
            url.searchParams.set('refEvidence',evidence.value);
            history.replaceState(history.state,'',url);
            refresh();
        };
        return item => {
            if (!item) return;
            const ids=[...new Set(item.accessions.split(/[,;] */).filter(v=>/^MIMAT\d+$/.test(v)))];
            picker.replaceChildren(...ids.map(id=>new Option(id,id)));
            const selected = new URLSearchParams(location.search).get('refAccession');
            if (ids.includes(selected)) picker.value = selected;
            controls.hidden=!ids.length||!supported;
            refresh();
        };
    }

    function expressionView(root, record, ranked, selectEvidence, signal) {
        const profile = box('Expression Profile');
        const plot = node('div', undefined, 'mp-plot');
        profile.append(node('p', record.id + ' · ' + record.platform + ' · log₂(CPM + 1)', 'mp-hint'), plot);
        const results = box('Expression Results Table');
        const field = node('label', 'Find miRNA or accession', 'mp-search');
        const search = node('input');
        search.type = 'search';
        field.append(search);
        const frame = node('div', undefined, 'mp-table-frame');
        frame.tabIndex = 0;
        frame.setAttribute('role', 'region');
        frame.setAttribute('aria-label', 'Ranked mature microRNA expression');
        const table = node('table');
        const head = table.createTHead().insertRow();
        for (const title of ['Rank', 'miRNA', 'Accession', 'Mapped reads', 'log₂(CPM + 1)']) {
            const cell = node('th', title);
            cell.scope = 'col';
            head.append(cell);
        }
        const body = table.createTBody();
        const noMatch = node('p', 'No detected cluster matches this search.', 'mp-state');
        noMatch.hidden = true;
        const assignedReads = record.metrics['Mature-assigned reads'];
        results.append(node('p', 'Clusters ranked by expression. CPM uses all ' + integer.format(assignedReads) +
            ' mature-assigned reads in this archived sample.', 'mp-hint'), field, frame, noMatch);
        frame.append(table);
        const detail = box('miRNA Detail');
        const facts = node('dl', undefined, 'mp-facts');
        const actions = node('div', undefined, 'mp-actions');
        const selectedLabel = node('h4',null,'mp-selected');
        selectedLabel.setAttribute('aria-live','polite');
        const canonical = node('details', undefined, 'mp-method');
        canonical.hidden = true;
        const detailControls = node('div');
        detail.append(selectedLabel, facts, actions, detailControls);
        const initial = new URLSearchParams(location.search).get('mirna')?.toLowerCase() || '';
        const matches = initial ? ranked.filter(item => item.cluster.toLowerCase() === initial ||
            [...item.names.split(','), ...item.accessions.split(',')].some(value => value.trim().toLowerCase() === initial)) : [];
        let selected = initial ? (matches.length === 1 ? matches[0] : null) : ranked[0];
        const unmatched = node('p', matches.length > 1 ?
            'The linked identifier matches multiple measured clusters. Select a cluster from the table.' :
            'The linked microRNA was not detected in this sample. Select a measured cluster from the table.', 'mp-state');
        unmatched.setAttribute('role', 'status');
        unmatched.hidden = Boolean(selected);
        detail.prepend(unmatched);
        const rows = new Map();
        let comparison;

        function compare() {
            if (!comparison) {
                comparison = window.createMirnaSampleComparison(record, signal);
                detailControls.append(comparison);
            }
            const feature = comparison.querySelector('input[name="feature"]');
            feature.value = selected.cluster;
            feature.dispatchEvent(new Event('input', {bubbles: true}));
            comparison.querySelector('input[name="sample"]').focus();
        }

        function drawDetails() {
            canonical.hidden = true;
            unmatched.hidden = Boolean(selected);
            if (!selected) {
                drawPlot(plot, ranked, null, choose);
                selectEvidence(null, canonical);
                return;
            }
            selectedLabel.textContent = selected.names;
            const values = {Accession: selected.accessions, 'Sequence cluster': selected.cluster,
                Sample: record.id, 'Mature reads': integer.format(selected.reads), CPM: decimal.format(selected.cpm),
                'log₂(CPM + 1)': selected.value.toFixed(3)};
            facts.replaceChildren();
            for (const [name, value] of Object.entries(values)) facts.append(node('dt', name), node('dd', value));
            actions.replaceChildren(anchor('Enrichment', '#enrichment'),anchor('Regulatory network', '#network'));
            // Never assign an ambiguous sequence cluster to its first mature strand.
            const accession = selected.accessions.trim();
            const feature = /^MIMAT\d+$/.test(accession) ? accession : selected.cluster;
            actions.append(anchor('Study expression', '/assays/mirna/?' + new URLSearchParams({
                tab:'expression', study:record.study, sample:record.id, mirna:feature,
            })));
            if (window.createMirnaSampleComparison) actions.append(button('Compare samples', compare));
            for (const raw of selected.accessions.split(',')) {
                const accession = raw.trim();
                if (/^MIMAT\d+$/.test(accession)) {
                    actions.append(anchor('miRBase · ' + accession + ' ↗', 'https://www.mirbase.org/mature/' + accession));
                }
            }
            rows.get(selected.cluster)?.setAttribute('aria-selected', 'true');
            rows.get(selected.cluster)?.querySelector('button')?.setAttribute('aria-pressed', 'true');
            drawPlot(plot, ranked, selected, choose);
            selectEvidence(selected, canonical);
        }

        function choose(item) {
            if (signal.aborted) return;
            const previous = selected && rows.get(selected.cluster);
            previous?.removeAttribute('aria-selected');
            previous?.querySelector('button')?.setAttribute('aria-pressed', 'false');
            selected = item;
            // Keep the second-sample form synchronized with the mature cluster displayed above it.
            if (comparison) {
                const feature = comparison.querySelector('[name="feature"]');
                feature.value = selected.cluster;
                feature.dispatchEvent(new Event('input', {bubbles: true}));
            }
            const url = new URL(location.href);
            url.searchParams.set('mirna', selected.cluster);
            url.searchParams.delete('refAccession');
            for (const key of ['target_mirna','target_gene','enrich_mirna','enrich_pathway','enrich_top','enrich_filter'])
                url.searchParams.delete(key);
            history.replaceState(history.state, '', url);
            drawDetails();
        }

        const fragments = document.createDocumentFragment();
        for (const [index, item] of ranked.entries()) {
            const row = node('tr');
            row.insertCell().textContent = integer.format(index + 1);
            const action = button(item.names, () => choose(item));
            action.className = 'mp-link-button';
            action.setAttribute('aria-pressed', 'false');
            row.insertCell().append(action);
            row.insertCell().textContent = item.accessions;
            row.insertCell().textContent = integer.format(item.reads);
            row.insertCell().textContent = item.value.toFixed(3);
            row.dataset.search = [item.names, item.accessions, item.cluster].join(' ').toLowerCase();
            rows.set(item.cluster, row);
            fragments.append(row);
        }
        body.append(fragments);
        const matchedCount = node('span',integer.format(ranked.length)+' detected','mp-found');
        matchedCount.setAttribute('role','status');
        search.placeholder='miRNA, MIMAT or cluster';
        search.addEventListener('input', () => {
            const url = new URL(location.href);
            if (search.value) url.searchParams.set('profileSearch',search.value);
            else url.searchParams.delete('profileSearch');
            history.replaceState(history.state,'',url);
            const q = search.value.trim().toLowerCase();
            let visible = 0;
            for (const row of rows.values()) {
                row.hidden = !row.dataset.search.includes(q);
                if (!row.hidden) visible++;
            }
            matchedCount.textContent = integer.format(visible)+' of '+integer.format(ranked.length);
            save.disabled = visible === 0;
            noMatch.hidden = visible !== 0;
            frame.hidden = visible === 0;
        });
        const both = node('div', undefined, 'mp-dual');
        both.append(profile, detail);
        const save = button('Download table', () => {
            const quote = v => '"' + String(v).replaceAll('"','""') + '"';
            const content = [['Sample','Rank','Mature names','Accessions','Cluster','Mapped reads','CPM','log2(CPM + 1)',
                'Study','Species','Reference','Mature-assigned reads','Public review','Source release']];
            ranked.forEach((r,i) => {
                if (!rows.get(r.cluster).hidden)
                    content.push([record.id,i+1,r.names,r.accessions,r.cluster,r.reads,r.cpm,r.value,
                        record.study, record.species, record.reference, assignedReads,
                        record.metrics['Public review'] ?? 'Unreported', 'mirna_processed_v1']);
            });
            const entry = anchor('Download', URL.createObjectURL(new Blob([content.map(row=>row.map(quote).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'})));
            entry.download=record.id+'-expression.csv';
            entry.click();
            setTimeout(()=>URL.revokeObjectURL(entry.href),30000);
        });
        save.classList.add('mp-download');
        const toolbar=node('div',undefined,'mp-toolbar');
        field.before(toolbar);
        toolbar.append(field,matchedCount,save);
        search.value = new URLSearchParams(location.search).get('profileSearch') || '';
        if (search.value) search.dispatchEvent(new Event('input'));
        root.replaceChildren(node('h2', 'Sample expression · ' + record.id), both, canonical, results);
        if (window.createMirnaProfilePair) {
            const loadRanked = async (sample, token) => rank(await fromArchive(sample, token), sample);
            results.before(window.createMirnaProfilePair(record, ranked, loadRanked, signal));
        }
        drawDetails();
        const resize = new ResizeObserver(() => {
            if (!signal.aborted) drawPlot(plot, ranked, selected, choose);
        });
        resize.observe(plot);
        signal.addEventListener('abort', () => resize.disconnect(), {once: true});
    }

    window.renderMirnaPanels = function ({record, expression, enrichment, network, signal}) {
        for (const panel of [expression, enrichment, network]) panel.classList.add('mirna-data-panel');
        const panels = [
            analysisEvidence(enrichment, 'enrichment', record, expression.hasAttribute('data-mirna-enrichment'), signal),
            analysisEvidence(network, 'network', record, expression.hasAttribute('data-mirna-targets'), signal),
        ];
        const selectEvidence = panels.some(panel => panel.available) ? evidenceSelection(record, panels, signal)
            : referenceEvidence(record, [enrichment, network], signal);
        const status = node('p', 'Loading the archived sample profile…', 'mp-state');
        status.setAttribute('role', 'status');
        expression.replaceChildren(node('h2', 'Sample expression · ' + record.id), status);
        const load = async () => {
            if (signal.aborted) return;
            const finishLoading = window.MultiSAIDLoading?.start("Loading microRNA data…", {signal});
            try {
                status.replaceChildren('Loading the archived sample profile…');
                try {
                    const full = await fromArchive(record, signal);
                    if (signal.aborted) return;
                    const sorted = rank(full, record);
                    if (sorted.length) expressionView(expression, record, sorted, selectEvidence, signal);
                    else {
                        status.textContent = 'No mature sequence cluster has a positive count in this sample.';
                        if (panels.some(panel => panel.available)) {
                            const canonical = node('details', undefined, 'mp-method');
                            canonical.hidden = true;
                            expression.append(canonical);
                            selectEvidence(null, canonical);
                        }
                    }
                } catch (error) {
                    if (signal.aborted) return;
                    status.replaceChildren(error.message + ' ', button('Retry profile', load));
                }
            } finally {
                finishLoading?.();
            }
        };
        // A catalog visit only needs metadata. Load a full profile once an analysis comes into view.
        const observer = new IntersectionObserver(entries => {
            if (!entries.some(entry => entry.isIntersecting) || signal.aborted) return;
            observer.disconnect();
            load();
        }, {rootMargin: '160px'});
        for (const section of [expression, enrichment, network]) observer.observe(section);
        signal.addEventListener('abort', () => observer.disconnect(), {once: true});
    };
})();
