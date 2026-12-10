(() => {
    'use strict';

    const number = new Intl.NumberFormat('en-US', {maximumFractionDigits: 6});

    function element(tag, text) {
        const node = document.createElement(tag);
        if (text !== undefined) node.textContent = text;
        return node;
    }

    async function inventory(route, params, signal) {
        const response = await fetch(`/api/inventory/mirna/${route}?${new URLSearchParams(params)}`, {
            headers: {Accept: 'application/json'}, signal,
        });
        if (!response.ok) {
            if (response.status === 404 && route === 'detail') {
                throw new Error(`Sample ${params.dataset} was not found in the microRNA inventory.`);
            }
            throw new Error('The microRNA inventory is unavailable. Please try again.');
        }
        return response.json();
    }

    async function exactExpression(dataset, query, signal) {
        const needle = query.toLowerCase();
        let match = null;
        let offset = 0;
        // The index searches prefixes. Compare complete aliases, including those sharing a cluster.
        while (true) {
            const page = await inventory('query', {dataset, tool: 'mature_expression', q: query, offset}, signal);
            const columns = ['Mature names', 'Accessions', 'Cluster', 'Reads', 'CPM'];
            const indices = columns.map(column => page.columns.indexOf(column));
            if (indices.includes(-1)) throw new Error('The expression table is missing a required column.');
            for (const row of page.rows) {
                const [names, accessions, cluster, reads, cpm] = indices.map(index => row[index]);
                const aliases = [names, accessions, cluster].flatMap(value => value.split(','));
                if (!aliases.some(alias => alias.trim().toLowerCase() === needle)) continue;
                if (match && match.cluster !== cluster) {
                    throw new Error('This name matches multiple mature clusters. Enter an exact cluster ID.');
                }
                if (!Number.isSafeInteger(reads) || reads < 0 || !Number.isFinite(cpm) || cpm < 0) {
                    throw new Error(`Expression values for ${dataset} are incomplete.`);
                }
                match = {names, accessions, cluster, reads, cpm};
            }
            if (page.next_offset === null) return match;
            if (!Number.isSafeInteger(page.next_offset) || page.next_offset <= offset) {
                throw new Error('Expression results could not be paged. Please try again.');
            }
            offset = page.next_offset;
        }
    }

    function compatibleSamples(first, second) {
        return ['study', 'species', 'reference'].every(field => first[field] && first[field] === second[field]);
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
            await exactExpression(records[missing].id, feature.cluster, signal);
        matches[missing] = indexed ?? {...feature, reads: 0, cpm: 0, undetected: true};
    }

    function attachSampleSuggestions(peer, record, signal) {
        const list = element('datalist');
        list.id = `mirna-comparison-peers-${record.id}`;
        peer.setAttribute('list', list.id);
        const hint = element('small');
        hint.id = `${list.id}-status`;
        hint.setAttribute('role', 'status');
        peer.setAttribute('aria-describedby', hint.id);
        let loaded = false;
        peer.addEventListener('focus', async () => {
            const finishLoading = window.MultiSAIDLoading?.start("Loading samples to compare…");
            try {
                if (loaded || signal.aborted) return;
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

    function resultTable(records, matches) {
        const table = element('table');
        table.className = 'review-table';
        const feature = matches.find(Boolean);
        table.createCaption().textContent = `${feature.names} · ${feature.cluster}`;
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
        panel.append(heading, element('p', `Reference sample: ${record.id}. Compare expression descriptively within this study, species and mature reference. CPM uses all uniquely assigned mature reads in each sample.`), form, notice, results);

        let active;
        function reset() {
            active?.abort();
            active = undefined;
            results.replaceChildren();
            notice.textContent = '';
        }
        signal.addEventListener('abort', reset, {once: true});
        form.addEventListener('input', reset);
        form.addEventListener('submit', async event => {
            const finishLoading = window.MultiSAIDLoading?.start("Loading the microRNA comparison…");
            try {
                event.preventDefault();
                reset();
                if (signal.aborted) return;
                const id = peer.value.trim().toUpperCase();
                const query = feature.value.trim();
                if (!/^GSM\d+$/.test(id) || id === record.id) {
                    notice.textContent = 'Enter a different sample’s GSM accession.';
                    peer.focus();
                    return;
                }
                if (!query || query.length < 3) {
                    notice.textContent = 'Enter the complete mature name, MIMAT accession or cluster ID.';
                    feature.focus();
                    return;
                }
                const request = new AbortController();
                active = request;
                notice.textContent = 'Loading sample expression…';
                try {
                    const second = await inventory('detail', {dataset: id}, request.signal);
                    if (second.id !== id) throw new Error('The inventory returned a different sample.');
                    if (!compatibleSamples(record, second)) {
                        throw new Error('Choose a second sample from the same study, species and mature reference.');
                    }
                    const records = [record, second];
                    const matches = await Promise.all(records.map(sample => exactExpression(sample.id, query, request.signal)));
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
