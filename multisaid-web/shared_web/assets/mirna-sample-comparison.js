(() => {
    'use strict';

    const number = new Intl.NumberFormat('en-US', {maximumFractionDigits: 6});

    function element(tag, text) {
        const node = document.createElement(tag);
        if (text !== undefined) node.textContent = text;
        return node;
    }

    async function inventory(route, params, signal) {
        if (route === 'detail') {
            const samples = window.MultiSAIDMirnaMetadata?.samples;
            if (!samples?.[params.dataset]) await window.MultiSAIDMirnaReviewReady;
            signal.throwIfAborted();
            if (samples?.[params.dataset]?.matrixOnly) {
                throw new Error(params.dataset + ' is available only in the study matrix. Open Expression Explorer to view it.');
            }
        }
        const response = await fetch(`/api/inventory/mirna/${route}?${new URLSearchParams(params)}`, {
            headers: {Accept: 'application/json'}, signal, priority: 'high',
        });
        if (!response.ok) {
            if (response.status === 404 && route === 'detail') {
                throw new Error(`Sample ${params.dataset} was not found in the microRNA inventory.`);
            }
            throw new Error('The microRNA inventory is unavailable. Please try again.');
        }
        return response.json();
    }

    async function exactExpression(record, query, signal) {
        const dataset = record.id;
        const total = record.metrics?.['Mature-assigned reads'];
        const needle = query.toLowerCase();
        let match = null;
        let offset = 0;
        // The index searches prefixes. Compare complete aliases, including those sharing a cluster.
        while (true) {
            const page = await inventory('query', {dataset, tool: 'mature_expression', q: query, offset}, signal);
            const columns = ['Mature names', 'Accessions', 'Cluster', 'Reads', 'CPM'];
            const indices = columns.map(column => page.columns.indexOf(column));
            if (indices.includes(-1) || page.offset !== offset || !Array.isArray(page.rows)) {
                throw new Error('The archived expression table has an unexpected format.');
            }
            for (const row of page.rows) {
                const [names, accessions, cluster, reads, cpm] = indices.map(index => row[index]);
                const aliases = [names, accessions, cluster].flatMap(value => value.split(','));
                if (!aliases.some(alias => alias.trim().toLowerCase() === needle)) continue;
                if (match && match.cluster !== cluster) {
                    throw new Error('This name matches multiple mature clusters. Enter an exact cluster ID.');
                }
                if (!Number.isSafeInteger(total) || total <= 0 || !Number.isSafeInteger(reads) ||
                    reads < 0 || reads > total || !Number.isFinite(cpm) || cpm < 0 ||
                    Math.abs(cpm - reads * 1e6 / total) > 0.00000051) {
                    throw new Error(`Expression values for ${dataset} disagree with the archived read total.`);
                }
                match = {names, accessions, cluster, reads, cpm};
            }
            if (page.next_offset === null) return match;
            if (!page.rows.length || page.next_offset !== offset + page.rows.length) {
                throw new Error('Expression results could not be paged. Please try again.');
            }
            offset = page.next_offset;
        }
    }

    function compatibleSamples(first, second) {
        return ['study', 'species', 'reference'].every(field => first[field] && first[field] === second[field]);
    }

    // Reject known mismatches without waiting for a second detail request.
    // A missing entry or inconsistent primary record falls back to the live inventory.
    function incompatiblePeer(record, id, profile = false) {
        const samples = window.MultiSAIDMirnaMetadata?.samples;
        const primary = samples?.[record.id], other = samples?.[id];
        if (other?.matrixOnly || primary?.id !== record.id || other?.id !== id || !compatibleSamples(record, primary)) return false;
        const fields = ['study', 'species', 'reference'];
        if (profile && record.platform && primary.platform === record.platform) fields.push('platform');
        return fields.some(k => other[k] && other[k] !== record[k]);
    }

    function sharesArchivedCountMatrix(records) {
        const reference = 'miRBase 23.1 mature clusters';
        const referenceClusters = records[0].metrics?.['Reference clusters'];
        return Number.isSafeInteger(referenceClusters) && referenceClusters > 0 && records.every(record => {
            const metrics = record.metrics;
            const assignedReads = metrics?.['Mature-assigned reads'];
            return record.reference === reference && metrics?.['Reference clusters'] === referenceClusters &&
                Number.isSafeInteger(assignedReads) && assignedReads > 0 &&
                record.tools?.some(tool => tool.id === 'mature_expression' && tool.kind === 'feature');
        });
    }

    async function addMeasuredZero(records, matches, query, signal) {
        const missing = matches.indexOf(null);
        if (missing < 0 || !sharesArchivedCountMatrix(records)) return;
        const feature = matches.find(Boolean);
        if (!feature) return;
        // The archived count matrices cover the entire shared feature axis. Their
        // lookup indexes detections only, so confirm the exact cluster key before
        // representing an absent index row as zero reads in this measured sample.
        const indexed = query.toLowerCase() === feature.cluster.toLowerCase() ? null :
            await exactExpression(records[missing], feature.cluster, signal);
        matches[missing] = indexed ?? {...feature, reads: 0, cpm: 0, undetected: true};
    }

    function attachSampleSuggestions(peer, record, signal, scope = "comparison") {
        const list = element('datalist');
        list.id = `mirna-${scope}-peers-${record.id}`;
        peer.setAttribute('list', list.id);
        const hint = element('small');
        hint.id = `${list.id}-status`;
        hint.setAttribute('role', 'status');
        peer.setAttribute('aria-describedby', hint.id);
        let loaded = false;
        peer.addEventListener('focus', async () => {
            if (loaded || signal.aborted) return;
            // The page already carries the run inventory. Suggestions are
            // hints only. Submission still checks the live sample and counts.
            const samples = window.MultiSAIDMirnaMetadata?.samples;
            const primary = samples?.[record.id];
            if (primary?.id === record.id && compatibleSamples(record, primary)) {
                const peers = Object.values(samples).filter(row => !row.matrixOnly && row.id !== record.id &&
                    compatibleSamples(record, row) && (scope !== 'profiles' || row.platform === record.platform));
                if (peers.length) {
                    loaded = true;
                    list.replaceChildren(...peers.map(row => new Option(row.id, row.id)));
                    return;
                }
            }
            const finishLoading = window.MultiSAIDLoading?.start('Loading samples to compare…', {signal});
            try {
                loaded = true;
                try {
                    let offset = 0;
                    const options = [];
                    do {
                        const page = await inventory('datasets', {study: record.study, species: record.species, offset}, signal);
                        for (const row of page.rows) {
                            if (row.id !== record.id && compatibleSamples(record, row)) options.push(new Option(row.id, row.id));
                        }
                        if (page.next_offset === null) break;
                        if (!Number.isSafeInteger(page.next_offset) || page.next_offset <= offset) throw new Error();
                        offset = page.next_offset;
                    } while (!signal.aborted);
                    if (signal.aborted) return;
                    list.replaceChildren(...options);
                    hint.textContent = options.length ? '' : 'No other compatible sample is listed for this study.';
                } catch {
                    if (signal.aborted) return;
                    loaded = false;
                    hint.textContent = 'Suggestions unavailable. Enter a GSM accession.';
                }
            } finally {
                finishLoading?.();
            }
        });
        return [list, hint];
    }

    // rank() has already reconciled each complete profile with its own denominator.
    // The shared archive indexes detections. Absence can mean zero only on this verified axis.
    function joinProfiles(records, first, second) {
        const prefix = {human: 'h', mouse: 'm'}[records[0].species];
        const axisSize = records[0].metrics['Reference clusters'];
        const byId = new Map();
        const aliases = value => value.split(',').map(s => s.trim()).sort().join(',');
        for (const [index, profile] of [first, second].entries()) {
            for (const item of profile) {
                const {cluster, names, accessions, reads, cpm} = item;
                if (!prefix || !cluster.startsWith(prefix + '_mirbase_') || !/^[hm]_mirbase_\d+$/.test(cluster)) {
                    throw new Error('A cluster identifier disagrees with the selected species.');
                }
                const row = byId.get(cluster) || {cluster, names, accessions, counts: [0, 0], cpms: [0, 0]};
                if (aliases(names) !== aliases(row.names) || aliases(accessions) !== aliases(row.accessions)) {
                    throw new Error('The two profiles disagree on mature cluster identities.');
                }
                row.counts[index] = reads;
                row.cpms[index] = cpm;
                byId.set(cluster, row);
            }
        }
        if (byId.size > axisSize) throw new Error('The detected clusters exceed the reference size.');
        return Array.from(byId.values(), row => ({
            ...row,
            group: !row.counts[0] ? 'b' : !row.counts[1] ? 'a' : 'both',
            delta: Number((row.cpms[1] - row.cpms[0]).toFixed(6)),
            search: [row.names, row.accessions, row.cluster].join(' ').toLowerCase(),
        }));
    }

    function control(text, input) {
        const field = element('label', text);
        field.append(input);
        return field;
    }

    function pairButton(text, type = 'button') {
        const button = element('button', text);
        button.className = 'mp-button';
        button.type = type;
        return button;
    }

    function exportProfiles(records, rows) {
        const [a,b] = records;
        const lines = [['study','species','reference','cluster','mature_names','accessions',
            'sample_A','reads_A','assigned_reads_A','CPM_A','review_A',
            'sample_B','reads_B','assigned_reads_B','CPM_B','review_B','CPM_B_minus_A','detected_in','source_release']];
        for (const row of rows) {
            const fields = (sample, i) => [sample.id, row.counts[i], sample.metrics['Mature-assigned reads'],
                row.cpms[i], sample.metrics['Public review'] ?? 'Unreported'];
            lines.push([a.study, a.species, a.reference, row.cluster, row.names, row.accessions,
                ...fields(a, 0), ...fields(b, 1), Number(row.delta.toFixed(6)),
                row.group === 'both' ? 'both' : row.group.toUpperCase(), 'mirna_processed_v1']);
        }
        const safe = value => typeof value === 'string' ?
            value.replace(/[\t\r\n]/g, ' ').replace(/^(?=\s*[=+@-])/, "'") : value;
        const blob = new Blob([lines.map(line => line.map(safe).join('\t')).join('\n') + '\n'],
            {type: 'text/tab-separated-values;charset=utf-8'});
        const link = element('a');
        link.href = URL.createObjectURL(blob);
        link.download = a.id + '-' + b.id + '-detected-miRNA.tsv';
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    }

    function pairPlot(host, rows, max, inspect) {
        const svg = (name, attrs, text) => {
            const el = document.createElementNS('http://www.w3.org/2000/svg', name);
            for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
            if (text !== undefined) el.textContent = text;
            return el;
        };
        const chart = svg('svg', {viewBox: '0 0 340 325', role: 'img',
            'aria-label': 'Paired expression on log₂(CPM + 1) axes. All points are available in the table.'});
        const scale = v => v * 254 / max;
        for (let n = 0; n <= max; n += max / 4) {
            const x = 52 + scale(n), y = 272 - scale(n);
            chart.append(svg('path', {d: 'M52 ' + y + 'H306 M' + x + ' 18V272', class: 'mp-grid'}),
                svg('text', {x, y: 291, 'text-anchor': 'middle'}, n),
                svg('text', {x: 43, y: y + 4, 'text-anchor': 'end'}, n));
        }
        chart.append(svg('path', {d: 'M52 272 L306 18', stroke: '#657883', 'stroke-dasharray': '4 4'}),
            svg('text', {x: 179, y: 316, 'text-anchor': 'middle'}, 'A · log₂(CPM + 1)'),
            svg('text', {transform: 'translate(14 145) rotate(-90)', 'text-anchor': 'middle'}, 'B · log₂(CPM + 1)'));
        const points = new Map();
        for (const row of rows) {
            const point = svg('circle', {cx: 52 + scale(Math.log2(1 + row.cpms[0])),
                cy: 272 - scale(Math.log2(1 + row.cpms[1])), r: 3.2, 'data-group': row.group});
            point.append(svg('title', {}, row.names + ' · ' + row.cluster));
            point.addEventListener('pointerenter', () => inspect(row));
            point.addEventListener('click', () => inspect(row));
            chart.append(point);
            points.set(row, point);
        }
        const ring = svg('circle', {r: 6, fill: 'none', stroke: '#193c59', 'stroke-width': 2, 'pointer-events': 'none'});
        chart.append(ring);
        host.replaceChildren(chart);
        return row => {
            for (const attr of ['cx', 'cy']) ring.setAttribute(attr, points.get(row).getAttribute(attr));
        };
    }
    function showProfiles(host, records, rows) {
        const [a, b] = records;
        const counts = {both: 0, a: 0, b: 0};
        for (const row of rows) counts[row.group]++;
        const describe = (r, tag) => tag + ' · ' + r.id + ' · ' +
            number.format(r.metrics['Mature-assigned reads']) + ' assigned reads · ' +
            (r.metrics['Public review'] ?? 'Unreported');
        const summary = element('div');
        summary.className = 'mp-pair-summary';
        summary.append(element('span', describe(a, 'A')), element('span', describe(b, 'B')));
        const hint = element('p', a.reference + ' · ' + a.study + ' · ' + a.species +
            '. Each CPM uses that sample’s mature-assigned reads. Zero means no reads on the shared reference. ' +
            number.format(a.metrics['Reference clusters'] - rows.length) +
            ' clusters without reads in either sample are omitted. Differences are descriptive.');
        hint.className = 'mp-hint';
        const toolbar = element('div');
        toolbar.className = 'mp-pair-tools';
        const search = element('input');
        search.type = 'search';
        search.placeholder = 'Name, MIMAT or cluster';
        const subset = element('select');
        subset.add(new Option('Either (' + number.format(rows.length) + ')', 'all'));
        for (const [key, title] of [['both','Both'], ['a','A only'], ['b','B only']]) {
            subset.add(new Option(title + ' (' + number.format(counts[key]) + ')', key));
        }
        const order = element('select');
        for (const [key, title] of [['difference','Largest CPM gap'], ['a','Highest A CPM'], ['b','Highest B CPM']]) {
            order.add(new Option(title, key));
        }
        const download = pairButton('Download filtered TSV');
        const share = element('a', 'Link to this pair');
        const link = new URL('/assays/mirna/', location.origin);
        link.searchParams.set('dataset', a.id);
        link.searchParams.set('profilePeer', b.id);
        link.hash = 'expression';
        share.href = link.href;
        toolbar.append(control('Find a cluster', search), control('Detected in', subset), control('Order by', order),
            download, share);
        const count = element('p');
        count.setAttribute('role', 'status');
        const view = element('div');
        view.className = 'mp-pair-view';
        const plot = element('div');
        const graph = element('div');
        const focus = element('div');
        focus.className = 'mp-pair-focus';
        focus.setAttribute('aria-live', 'polite');
        plot.append(graph, focus);
        const frame = element('div');
        frame.className = 'mp-pair-table';
        frame.setAttribute('role', 'region');
        frame.setAttribute('aria-label', 'Paired mature expression values');
        frame.tabIndex = 0;
        const table = element('table');
        const header = table.createTHead().insertRow();
        for (const title of ['Mature miRNA', 'A reads', 'B reads', 'A CPM', 'B CPM', 'B − A CPM']) {
            const th = element('th', title);
            th.scope = 'col';
            header.append(th);
        }
        const body = table.createTBody();
        frame.append(table);
        view.append(plot, frame);
        host.replaceChildren(summary, hint, toolbar, count, view);
        const max = 4 * Math.max(1, Math.ceil(Math.log2(1 + Math.max(...rows.flatMap(row => row.cpms))) / 4));
        let filtered = [];
        function render() {
            const needle = search.value.trim().toLowerCase();
            const score = row => order.value === 'a' ? row.cpms[0] :
                order.value === 'b' ? row.cpms[1] : Math.abs(row.delta);
            filtered = rows.filter(row => (subset.value === 'all' || row.group === subset.value) &&
                row.search.includes(needle)).sort((x, y) => score(y) - score(x) || x.cluster.localeCompare(y.cluster));
            download.disabled = !filtered.length;
            view.hidden = !filtered.length;
            count.textContent = filtered.length ? number.format(filtered.length) +
                ' clusters · Select a point or a name to inspect its values. The dashed line marks equal CPM.' :
                'No clusters match these filters.';
            body.replaceChildren();
            frame.scrollTop = frame.scrollLeft = 0;
            if (!filtered.length) return;
            const buttons = new Map();
            let selected;
            const mark = pairPlot(graph, filtered, max, inspect);
            function inspect(row) {
                if (selected === row) return;
                buttons.get(selected)?.setAttribute('aria-pressed', 'false');
                selected = row;
                buttons.get(row).setAttribute('aria-pressed', 'true');
                mark(row);
                focus.replaceChildren(element('strong', row.names), element('span', row.accessions + ' · ' + row.cluster),
                    element('span', 'A ' + number.format(row.cpms[0]) + ' CPM · B ' + number.format(row.cpms[1]) + ' CPM'));
                for (const [index, record] of records.entries()) {
                    if (!row.counts[index]) continue;
                    const detail = element('a', 'Open ' + record.id);
                    detail.href = '/assays/mirna/?' + new URLSearchParams({dataset: record.id, mirna: row.cluster}) + '#expression';
                    focus.append(detail);
                }
            }
            const frag = document.createDocumentFragment();
            for (const row of filtered) {
                const tr = element('tr');
                const select = pairButton(row.names);
                select.className = 'mp-link-button';
                select.setAttribute('aria-pressed', 'false');
                select.addEventListener('click', () => inspect(row));
                buttons.set(row, select);
                tr.insertCell().append(select);
                for (const value of [...row.counts, ...row.cpms, row.delta]) tr.insertCell().textContent = number.format(value);
                frag.append(tr);
            }
            body.append(frag);
            inspect(filtered[0]);
        }
        search.addEventListener('input', render);
        order.addEventListener('change', render);
        subset.addEventListener('change', render);
        download.addEventListener('click', () => exportProfiles(records, filtered));
        render();
    }

    window.createMirnaProfilePair = function (record, ranked, loadRanked, signal) {
        const panel = element('section');
        panel.className = 'mp-box mp-pair';
        const heading = element('h3', 'Compare full profiles');
        const form = element('form');
        form.className = 'mp-pair-tools';
        const peer = element('input');
        peer.required = true;
        peer.maxLength = 32;
        peer.placeholder = 'GSM accession';
        const [options, help] = attachSampleSuggestions(peer, record, signal, 'profiles');
        const compare = pairButton('Compare profiles', 'submit');
        const cancel = pairButton('Cancel');
        cancel.hidden = true;
        const status = element('p');
        status.setAttribute('role', 'status');
        const output = element('div');
        output.className = 'mp-pair-result';
        form.append(control('Second profile from ' + record.study, peer), compare, cancel, options, help);
        panel.append(heading, element('p', 'Compare all mature clusters detected in ' + record.id +
            ' or a second sample from the same study.'), form, status, output);
        let pending;
        function reset() {
            pending?.abort();
            pending = null;
            cancel.hidden = true;
            output.replaceChildren();
            status.textContent = '';
        }
        peer.addEventListener('input', reset);
        cancel.addEventListener('click', () => {
            reset();
            status.textContent = 'Comparison cancelled.';
            compare.focus({preventScroll: true});
        });
        signal.addEventListener('abort', reset, {once: true});
        form.addEventListener('submit', async event => {
            event.preventDefault();
            reset();
            const id = peer.value.trim().toUpperCase();
            if (signal.aborted) return;
            if (!/^GSM\d+$/.test(id) || id === record.id) {
                status.textContent = 'Enter a different sample’s GSM accession.';
                return;
            }
            if (incompatiblePeer(record, id, true)) {
                status.textContent = 'Choose a sample with the same study, species, platform and mature reference.';
                return;
            }
            const request = new AbortController();
            pending = request;
            cancel.hidden = false;
            const finish = window.MultiSAIDLoading?.start('Comparing microRNA profiles…', {signal: request.signal});
            try {
                const second = await inventory('detail', {dataset: id}, request.signal);
                if (request.signal.aborted) return;
                if (second.id !== id || !compatibleSamples(record, second) || !record.platform ||
                    record.platform !== second.platform || !sharesArchivedCountMatrix([record, second])) {
                    throw new Error('Choose a sample with the same study, species, platform and mature reference.');
                }
                const other = await loadRanked(second, request.signal);
                if (request.signal.aborted) return;
                const records = [record, second];
                showProfiles(output, records, joinProfiles(records, ranked, other));
            } catch (error) {
                if (!request.signal.aborted) {
                    output.replaceChildren();
                    status.textContent = error.message || 'The second profile could not be loaded. Try again.';
                }
            } finally {
                finish?.();
                if (pending === request) {
                    pending = null;
                    cancel.hidden = true;
                }
            }
        });
        const ids = new URLSearchParams(location.search).getAll('profilePeer');
        if (ids.length === 1 && /^GSM\d+$/.test(ids[0])) {
            peer.value = ids[0];
            queueMicrotask(() => {
                if (!signal.aborted && panel.isConnected) {
                    form.requestSubmit();
                    panel.scrollIntoView({block: 'start', behavior: 'instant'});
                }
            });
        } else if (ids.length) status.textContent = 'The comparison link needs one valid GSM accession.';
        return panel;
    };

    function resultTable(records, matches) {
        const table = element('table');
        table.className = 'review-table';
        const feature = matches.find(Boolean);
        const totals = records.map((record, i) => matches[i]
            ? record.id + ' (' + number.format(record.metrics['Mature-assigned reads']) + ' assigned reads)' : '').filter(Boolean);
        table.createCaption().textContent = [feature.names, feature.cluster, ...totals].join(' · ');
        const columns = ['Sample', 'Reads', 'CPM', 'Archived public review'];
        const header = table.createTHead().insertRow();
        for (const title of columns) {
            const cell = element('th', title);
            cell.scope = 'col';
            header.append(cell);
        }
        const body = table.createTBody();
        records.forEach((record, i) => {
            const result = matches[i];
            const row = body.insertRow();
            const label = element('th', record.id);
            label.scope = 'row';
            row.append(label);
            row.insertCell().textContent = result ? number.format(result.reads) : 'No indexed value';
            row.insertCell().textContent = result ? number.format(result.cpm) : '—';
            row.insertCell().textContent = record.metrics?.['Public review'] ?? 'Unreported';
        });
        return table;
    }

    window.createMirnaSampleComparison = function (record, signal) {
        const panel = element('section');
        panel.className = 'mirna-comparison';
        const heading = element('h3', 'Compare two samples');
        const form = element('form');
        const peer = element('input');
        peer.name = 'sample';
        peer.required = true;
        peer.maxLength = 32;
        peer.placeholder = 'GSM accession';
        const feature = element('input');
        feature.name = 'feature';
        feature.required = true;
        feature.maxLength = 128;
        feature.placeholder = 'Mature name, MIMAT or cluster ID';
        feature.value = record.tools?.find(tool => tool.id === 'mature_expression')?.example?.q ?? '';
        const sampleLabel = element('label', `Second sample from ${record.study}`);
        const featureLabel = element('label', 'Mature microRNA');
        const [peerOptions, peerHint] = attachSampleSuggestions(peer, record, signal);
        sampleLabel.append(peer);
        featureLabel.append(feature);
        const submit = element('button', 'Compare expression');
        submit.type = 'submit';
        form.append(sampleLabel, featureLabel, submit, peerOptions, peerHint);
        const notice = element('p');
        notice.setAttribute('role', 'status');
        const results = element('div');
        results.className = 'mirna-comparison-results';
        results.setAttribute('role', 'region');
        results.setAttribute('aria-label', 'Sample comparison results');
        panel.append(heading, element('p', `Reference sample: ${record.id}. Compare expression descriptively within this study, species and mature reference. CPM uses all uniquely assigned mature reads in each sample.`), form, notice, results);

        let active;
        function reset() {
            active?.abort();
            active = undefined;
            results.replaceChildren();
            results.removeAttribute('tabindex');
            notice.textContent = '';
        }
        signal.addEventListener('abort', reset, {once: true});
        form.addEventListener('input', reset);
        form.addEventListener('submit', async event => {
            let finishLoading;
            try {
                event.preventDefault();
                reset();
                if (signal.aborted) return;
                const id = peer.value.trim().toUpperCase();
                const query = feature.value.trim();
                if (!/^GSM\d+$/.test(id) || id === record.id) {
                    notice.textContent = 'Enter a different sample’s GSM accession.';
                    return;
                }
                if (!query || query.length < 3) {
                    notice.textContent = 'Enter the complete mature name, MIMAT accession or cluster ID.';
                    return;
                }
                if (incompatiblePeer(record, id)) {
                    notice.textContent = 'Choose a second sample from the same study, species and mature reference.';
                    return;
                }
                const request = new AbortController();
                active = request;
                finishLoading = window.MultiSAIDLoading?.start('Loading the microRNA comparison…', {signal:request.signal});
                notice.textContent = 'Loading sample expression…';
                try {
                    const second = await inventory('detail', {dataset: id}, request.signal);
                    if (second.id !== id) throw new Error('The inventory returned a different sample.');
                    if (!compatibleSamples(record, second)) {
                        throw new Error('Choose a second sample from the same study, species and mature reference.');
                    }
                    const records = [record, second];
                    const matches = await Promise.all(records.map(sample => exactExpression(sample, query, request.signal)));
                    if (request.signal.aborted) return;
                    const clusters = new Set(matches.filter(Boolean).map(item => item.cluster));
                    if (clusters.size > 1) throw new Error('The identifier resolves to different clusters. Enter a shared cluster ID.');
                    if (!clusters.size) {
                        notice.textContent = 'Neither sample has an indexed measurement for this exact identifier.';
                        return;
                    }
                    await addMeasuredZero(records, matches, query, request.signal);
                    if (request.signal.aborted) return;
                    results.append(resultTable(records, matches));
                    results.tabIndex = 0;
                    const undetected = matches.findIndex(result => result?.undetected);
                    notice.textContent = undetected >= 0 ? `The cluster was measured in both samples. No reads were detected in ${records[undetected].id}.` :
                        matches.every(Boolean) ? 'Expression loaded for both samples.' :
                            'Only one sample has an indexed measurement for this cluster.';
                } catch (error) {
                    if (!request.signal.aborted) notice.textContent = error.message;
                } finally {
                    request.abort();
                    if (active === request) active = undefined;
                }
            } finally {
                finishLoading?.();
            }
        });
        return panel;
    };
})();
