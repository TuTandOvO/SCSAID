(() => {
    'use strict';

    const root = document.querySelector('[data-full-inventory]');
    if (!root) return;
    const assay = root.dataset.fullInventory;
    const publicData = document.body.dataset.release === 'public-data';
    const archivedLabels = new Map([
        ['Public visualization', 'Archived visualization QC'],
        ['Public review', 'Archived QC review'],
    ]);
    const focusedAnalysis = {
        atac: {label: 'Open accessibility browser', icon: 'accessibility-track'},
        spatial: {label: 'Open registered tissue viewer', icon: 'tissue-layers'},
        wgbs: {label: 'Open methylation profile comparison', icon: 'mask-comparison'},
        mirna: {label: 'Open mature microRNA explorer', icon: 'expression-bars'},
        chromatin: {label: 'Open chromatin interval browser', icon: 'peak-track'},
    };
    const detailSections = {
        'dataset-overview': {label: 'Overview', icon: 'specimen-card'},
        'dataset-quality': {label: 'Processing and QC', icon: 'quality-check'},
        'dataset-analyses': {label: 'Analyses', icon: 'expression-bars'},
        'dataset-evidence': {label: 'Evidence', icon: 'evidence-file'},
        'sample-comparison': {label: 'Compare samples', icon: 'expression-bars'},
    };
    const toolIcons = new Map([
        ['features', 'expression-bars'],
        ['peaks', 'peak-track'],
        ['cpg_methylation', 'methylation-track'],
        ['mature_expression', 'expression-bars'],
        ['run_qc', 'quality-check'],
        ['source_libraries', 'library-stack'],
        ['control_profiles', 'peak-overlap'],
    ]);
    const mirnaSectionLabels = {'dataset-analyses': 'Expression explorer', 'dataset-evidence': 'Run QC'};
    const number = new Intl.NumberFormat('en-US', {maximumFractionDigits: 6});
    const facetDefaults = {species: 'All Species', study: 'All Studies', platform: 'All Platforms'};
    const pageSize = 25;
    const toolPageSize = 50;
    const atlas = assay === 'spatial' ? window.createSpatialAtlas?.({
        list: (filters, signal) => api('datasets', filters, signal),
        pageSize,
    }) : null;
    let catalogRequest;
    let detailRequest;
    let selectedDataset;
    let searchTimer;
    let mirnaCatalog;
    const datasetButtons = new Map();

    function node(tag, value, className) {
        const element = document.createElement(tag);
        if (value !== undefined) element.textContent = value;
        if (className) element.className = className;
        return element;
    }

    function conceptIcon(name) {
        const namespace = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(namespace, 'svg');
        svg.setAttribute('class', 'concept-icon');
        svg.setAttribute('width', '18');
        svg.setAttribute('height', '18');
        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('focusable', 'false');
        const use = document.createElementNS(namespace, 'use');
        use.setAttribute('href', `/assets/vellum-icons.svg#${name}`);
        svg.append(use);
        return svg;
    }

    function present(value) {
        if (value === null || value === undefined || value === '') return 'Unavailable';
        if (typeof value === 'number') return number.format(value);
        if (typeof value === 'boolean') return value ? 'Yes' : 'No';
        return value;
    }

    function evidenceLabel(label) {
        return publicData ? archivedLabels.get(label) ?? label : label;
    }

    async function api(route, values, signal) {
        const query = new URLSearchParams(values);
        const response = await fetch(`/api/inventory/${assay}/${route}?${query}`, {
            signal, headers: {Accept: 'application/json'},
        });
        const payload = await response.json().catch(() => null);
        if (!response.ok || !payload) throw new Error(payload?.error || 'This dataset request failed.');
        return payload;
    }

    function button(label, type = 'button', className = undefined) {
        const control = node('button', label, className);
        control.type = type;
        return control;
    }

    function status(initial = '') {
        const text = node('p', initial, 'dataset-count');
        text.setAttribute('role', 'status');
        return text;
    }

    function field(label, control, id) {
        const formItem = node('div', undefined, 'dataset-filter');
        const caption = node('label', label);
        caption.htmlFor = control.id = id;
        formItem.append(caption, control);
        return formItem;
    }

    function table(columns, rows, records) {
        const wrapper = node('div', undefined, 'dataset-table-wrap');
        wrapper.tabIndex = 0;
        wrapper.setAttribute('role', 'region');
        wrapper.setAttribute('aria-label', records ? 'Processed datasets' : 'Analysis results');
        const grid = node('table', undefined, 'dataset-table');
        const header = grid.createTHead().insertRow();
        for (const label of columns) {
            const cell = node('th', evidenceLabel(label));
            cell.scope = 'col';
            header.append(cell);
        }
        const body = grid.createTBody();
        rows.forEach((row, position) => {
            const line = body.insertRow();
            row.forEach((value, index) => {
                const cell = node(index ? 'td' : 'th', present(value));
                if (index === 0) cell.scope = 'row';
                cell.dataset.label = evidenceLabel(columns[index]);
                if (records && columns[index] === 'Species' && value) {
                    cell.replaceChildren(node('span', value, 'inventory-species'));
                }
                line.append(cell);
            });
            if (records) {
                const record = records[position];
                const {id, label, sample} = record;
                if (sample !== label) line.cells[0].append(node('small', sample, 'dataset-sample'));
                const open = button('View', 'button', 'dataset-details-button');
                const arrow = node('span', '→');
                arrow.setAttribute('aria-hidden', 'true');
                open.append(arrow);
                open.setAttribute('aria-label', `Details for ${sample === label ? label : `${label}, ${sample}`}`);
                open.setAttribute('aria-controls', detail.id);
                open.setAttribute('aria-expanded', String(selectedDataset === id));
                open.addEventListener('click', () => {
                    if (selectedDataset === id) closeDataset(true);
                    else openDataset(id);
                });
                datasetButtons.set(id, open);
                const actionsCell = line.insertCell();
                const viewerTarget = atlas?.href(record);
                if (viewerTarget) {
                    const actions = node('div', undefined, 'spatial-catalog-actions');
                    const viewerLink = node('a', 'Open tissue viewer', 'spatial-catalog-viewer');
                    viewerLink.prepend(conceptIcon(focusedAnalysis.spatial.icon));
                    viewerLink.href = focusedHref(viewerTarget, id);
                    viewerLink.dataset.spatialViewer = '';
                    viewerLink.setAttribute('aria-label', `Open tissue viewer for ${sample || label}`);
                    actions.append(open, viewerLink);
                    actionsCell.append(actions);
                } else {
                    actionsCell.append(open);
                }
            }
        });
        wrapper.append(grid);
        return wrapper;
    }

    function pagination(result, step, load) {
        const pager = node('nav', undefined, 'dataset-pagination');
        const isCatalog = Number.isInteger(result.matches);
        pager.setAttribute('aria-label', isCatalog ? 'Dataset pages' : 'Analysis result pages');
        const previous = button('Previous');
        const next = button('Next');
        previous.disabled = result.offset === 0;
        next.disabled = result.next_offset === null;
        const from = result.rows.length ? result.offset + 1 : 0;
        const to = result.offset + result.rows.length;
        previous.addEventListener('click', () => load(Math.max(0, result.offset - step)));
        next.addEventListener('click', () => load(result.next_offset));
        const range = `${number.format(from)}–${number.format(to)}`;
        pager.append(previous, node('span', isCatalog ? `${range} of ${number.format(result.matches)}` : range), next);
        return pager;
    }

    function factList(entries) {
        const pairs = node('dl', undefined, 'dataset-facts');
        for (const [key, value] of Object.entries(entries)) {
            const row = node('div');
            row.append(node('dt', evidenceLabel(key)), node('dd', present(value)));
            pairs.append(row);
        }
        return pairs;
    }

    function facts(title, entries) {
        const block = node('section', undefined, 'dataset-facts-card');
        block.append(node('h4', title), factList(entries));
        return block;
    }

    function studyLink(accession) {
        let label;
        let href;
        if (/^GSE\d+$/.test(accession)) {
            label = 'Study in GEO';
            href = `https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=${accession}`;
        } else if (/^E-MTAB-\d+$/.test(accession)) {
            label = 'Study in ArrayExpress';
            href = `https://www.ebi.ac.uk/biostudies/arrayexpress/studies/${accession}`;
        } else if (/^S-BIAD\d+$/.test(accession)) {
            label = 'Study in BioImage Archive';
            href = `https://www.ebi.ac.uk/biostudies/bioimages/studies/${accession}`;
        } else {
            return null;
        }
        const link = node('a', label, 'dataset-study-link');
        link.href = href;
        return link;
    }

    function analysis(dataset, tool, signal) {
        const block = node('section', undefined, 'inventory-tool');
        const description = publicData && assay === 'mirna' && tool.id === 'run_qc'
            ? 'Recorded sequencing metrics and visualization QC decisions from the archived release.'
            : tool.description;
        block.append(node('p', description));
        const form = node('form', undefined, 'dataset-filters');
        const results = node('div');
        const notice = status();
        const inputs = {};
        const fields = tool.kind === 'region'
            ? [['chrom', 'Chromosome', 'text'], ['start', 'Start (inclusive)', 'number'], ['end', 'End (exclusive)', 'number']]
            : [['q', tool.kind === 'feature' ? 'Feature name or ID' : 'Filter results', 'search']];
        for (const [name, label, type] of fields) {
            const control = node('input');
            control.type = type;
            control.value = tool.example?.[name] ?? '';
            control.required = tool.kind === 'region';
            if (type === 'number') {
                control.min = 0;
                control.step = 1;
            }
            if (type !== 'number') control.maxLength = name === 'chrom' ? 60 : 128;
            inputs[name] = control;
            form.append(field(label, control, `tool-${tool.id}-${name}`));
        }
        form.append(button(tool.kind === 'region' ? 'View interval' : 'Search', 'submit'));
        if (tool.kind === 'region') {
            form.setAttribute('aria-describedby', `tool-${tool.id}-coordinates`);
            const coordinates = node('p', `Zero-based coordinates. Maximum span ${number.format(tool.max_span)} bp.`,
                'inventory-coordinate-note');
            coordinates.id = form.getAttribute('aria-describedby');
            block.append(coordinates);
        }
        block.append(form, notice, results);
        let active;
        let selection;
        signal.addEventListener('abort', () => active?.abort(), {once: true});

        async function load(offset) {
            active?.abort();
            const request = new AbortController();
            active = request;
            notice.textContent = 'Loading analysis…';
            try {
                const data = await api('query', {dataset, tool: tool.id, ...selection, offset}, request.signal);
                if (active !== request || !block.isConnected) return;
                results.replaceChildren();
                notice.textContent = data.rows.length ? '' : 'No indexed results match this query.';
                if (data.rows.length) {
                    const resultTable = table(data.columns, data.rows);
                    if (assay === 'mirna' && tool.id === 'mature_expression') {
                        addComparisonActions(resultTable, data);
                    }
                    results.append(resultTable, pagination(data, toolPageSize, load));
                }
            } catch (error) {
                if (request.signal.aborted || !block.isConnected) return;
                results.replaceChildren();
                notice.textContent = error.message;
            }
        }

        const run = () => {
            selection = Object.fromEntries(Object.entries(inputs).map(([name, input]) => [name, input.value.trim()]));
            load(0);
        };
        form.addEventListener('submit', event => {
            event.preventDefault();
            run();
        });
        return {block, start: () => { if (form.checkValidity()) run(); }};
    }

    function analysisPanel(dataset, tool, signal) {
        const toggle = node('details', undefined, 'inventory-panel');
        const summary = node('summary', tool.title);
        const icon = toolIcons.get(tool.id) ?? (tool.kind === 'table' ? 'evidence-file' : null);
        if (icon) summary.prepend(conceptIcon(icon));
        toggle.append(summary);
        // Initialize the form and its query only when the researcher opens this tool.
        toggle.addEventListener('toggle', () => {
            if (!toggle.open || signal.aborted || toggle.childElementCount > 1) return;
            const view = analysis(dataset, tool, signal);
            toggle.append(view.block);
            view.start();
        });
        return toggle;
    }

    function detailSection(id, title) {
        const section = node('section', undefined, 'inventory-detail-section');
        const heading = node('h4', title);
        heading.id = id;
        heading.tabIndex = -1;
        section.setAttribute('aria-labelledby', id);
        section.append(heading);
        return {section, heading};
    }

    function addComparisonActions(wrapper, data) {
        const clusterColumn = data.columns.indexOf('Cluster');
        const comparison = detail.querySelector('.mirna-comparison');
        if (clusterColumn < 0 || !comparison) return;
        const grid = wrapper.querySelector('table');
        const header = node('th', 'Compare');
        header.scope = 'col';
        grid.tHead.rows[0].append(header);
        for (const [i, row] of data.rows.entries()) {
            const cluster = row[clusterColumn];
            const action = button('Compare', 'button', 'mirna-compare-link');
            action.setAttribute('aria-label', `Compare ${cluster} with another sample`);
            action.addEventListener('click', () => {
                const feature = comparison.querySelector('[name="feature"]');
                feature.value = cluster;
                feature.dispatchEvent(new Event('input', {bubbles: true}));
                comparison.querySelector('[name="sample"]').focus();
            });
            const cell = grid.tBodies[0].rows[i].insertCell();
            cell.dataset.label = 'Compare';
            cell.append(action);
        }
    }

    function detailNavigation(headings) {
        const nav = node('nav', undefined, 'inventory-detail-nav');
        nav.setAttribute('aria-label', 'Dataset detail sections');
        nav.append(node('p', 'Dataset sections', 'inventory-detail-nav-title'));
        for (const heading of headings) {
            const {label, icon} = detailSections[heading.id];
            const link = node('a', assay === 'mirna' ? mirnaSectionLabels[heading.id] ?? label : label);
            link.prepend(conceptIcon(icon));
            link.href = `#${heading.id}`;
            if (heading === headings[0]) link.setAttribute('aria-current', 'location');
            link.addEventListener('click', event => {
                event.preventDefault();
                nav.querySelector('[aria-current]')?.removeAttribute('aria-current');
                link.setAttribute('aria-current', 'location');
                if (assay === 'mirna') {
                    const toolPanel = heading.parentElement.querySelector('.inventory-panel');
                    if (toolPanel) toolPanel.open = true;
                }
                heading.focus();
            });
            nav.append(link);
        }
        return nav;
    }

    function setLink(values) {
        const url = new URL(location.href);
        for (const [key, value] of Object.entries(values)) {
            if (value) url.searchParams.set(key, value);
            else url.searchParams.delete(key);
        }
        if (url.href !== location.href) history.replaceState(history.state, '', url);
    }

    function focusedHref(href, dataset) {
        const target = new URL(href, location.origin);
        const source = new URL(location.href);
        source.searchParams.set('dataset', dataset);
        target.searchParams.set('return', source.pathname + source.search);
        return target.pathname + target.search;
    }

    function focusedLink(href, id, label) {
        const focus = focusedAnalysis[assay];
        const link = node('a', label ?? focus.label, 'primary');
        link.prepend(conceptIcon(focus.icon));
        link.href = focusedHref(href, id);
        link.dataset.focusedAnalysis = '';
        const action = node('div', undefined, 'inventory-focused-action');
        action.append(link);
        return action;
    }

    async function addMirnaFocusedLink(record, analysis, signal) {
        if (!root.hasAttribute('data-mirna-focused') || record.study !== 'GSE36236' || record.species !== 'human') return;
        try {
            mirnaCatalog ??= fetch('/api/review/mirna/catalog', {headers: {Accept: 'application/json'}}).then(response => {
                if (!response.ok) throw new Error('The exact-canonical catalog is temporarily unavailable.');
                return response.json();
            });
            const catalog = await mirnaCatalog;
            if (signal.aborted || catalog.study !== record.study || catalog.species !== record.species) return;
            const matches = catalog.libraries.filter(library => library.geo_sample === record.sample);
            if (matches.length !== 1 || !/^SRR\d+$/.test(matches[0].run)) return;
            const query = new URLSearchParams({dataset: matches[0].run});
            analysis.heading.after(focusedLink(`/review/mirna/?${query}`, record.id, 'Open exact-canonical expression'));
        } catch {
            mirnaCatalog = undefined;
        }
    }

    const initial = new URLSearchParams(location.search);
    const listing = node('div', undefined, 'dataset-catalog');
    const catalogNotice = status('Loading the processed inventory…');
    catalogNotice.tabIndex = -1;
    const filter = node('form', undefined, 'dataset-filters inventory-filters');
    filter.setAttribute('aria-label', 'Filter processed datasets');
    const search = node('input');
    search.type = 'search';
    search.placeholder = 'Dataset, study or sample';
    search.maxLength = 128;
    search.value = (initial.get('q') || '').slice(0, search.maxLength);
    const searchField = field('Search datasets', search, 'inventory-search');
    searchField.classList.add('dataset-search');
    searchField.hidden = assay !== 'mirna' && !search.value;
    filter.append(searchField);
    const selects = {};
    for (const [key, label] of [['species', 'Species'], ['study', 'Study'], ['platform', 'Platform']]) {
        selects[key] = node('select');
        const saved = initial.get(key);
        selects[key].append(new Option(facetDefaults[key], ''));
        if (saved) selects[key].append(new Option(saved, saved, false, true));
        filter.append(field(label, selects[key], `inventory-${key}`));
        selects[key].addEventListener('change', applyFilters);
    }
    const viewer = atlas ? node('select') : null;
    if (viewer) {
        viewer.append(new Option('All datasets', ''), new Option('Viewer available', 'registered'));
        viewer.value = initial.get('viewer') === 'registered' ? 'registered' : '';
        filter.append(field('Tissue viewer', viewer, 'inventory-viewer'));
        viewer.addEventListener('change', applyFilters);
    }
    filter.append(button('Clear filters', 'reset'));
    const rows = node('div', undefined, 'inventory-results');
    const detail = node('section', undefined, 'dataset-detail');
    detail.id = 'inventory-detail';
    detail.setAttribute('aria-labelledby', 'inventory-detail-heading');
    detail.hidden = true;
    listing.append(filter, rows, catalogNotice, detail);
    root.append(listing);

    const topbar = document.querySelector('.inventory-topbar');
    const findDataset = document.querySelector('#inventory-find-dataset');
    findDataset?.addEventListener('click', () => {
        closeDataset();
        searchField.hidden = false;
        search.focus();
    });
    topbar?.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        const menu = event.target.closest('details[open]');
        if (menu) {
            menu.open = false;
            menu.querySelector('summary').focus();
            event.preventDefault();
        }
    });

    function closeDataset(restoreFocus = false) {
        detailRequest?.abort();
        const trigger = datasetButtons.get(selectedDataset);
        trigger?.setAttribute('aria-expanded', 'false');
        selectedDataset = null;
        detail.hidden = true;
        detail.replaceChildren();
        setLink({dataset: null});
        if (restoreFocus) {
            const fallback = searchField.hidden && findDataset ? findDataset : search;
            (trigger?.isConnected ? trigger : fallback).focus();
        }
    }

    function detailHeader(title, record = undefined) {
        const masthead = node('div', undefined, 'dataset-detail-header');
        const inner = node('div', undefined, 'inventory-detail-hero-inner');
        const identity = node('div', undefined, 'inventory-detail-identity');
        const heading = node('h1', title);
        heading.id = 'inventory-detail-heading';
        heading.tabIndex = -1;
        if (record && assay !== 'mirna') identity.append(node('p', 'Dataset details', 'inventory-detail-eyebrow'));
        identity.append(heading);
        if (record && record.sample !== title) identity.append(node('p', record.sample, 'inventory-detail-sample'));
        const close = button('Close details', 'button', 'inventory-close-details');
        close.addEventListener('click', () => closeDataset(true));
        inner.append(identity, close);
        if (record) {
            const meta = node('dl', undefined, 'inventory-detail-hero-meta');
            for (const [key, value] of Object.entries({Study: record.study, Species: record.species, Platform: record.platform})) {
                if (!value) continue;
                const item = node('div');
                item.append(node('dt', key), node('dd', value));
                meta.append(item);
            }
            inner.append(meta);
        }
        masthead.append(inner);
        return {masthead, heading};
    }

    function renderRecord(record, signal, focusHeading) {
        const {masthead, heading} = detailHeader(record.label, record);
        const info = node('div', undefined, 'dataset-detail-grid');
        const identity = facts('Dataset information', {
            Dataset: record.id, Sample: record.sample, 'Study accession': record.study, Reference: record.reference,
        });
        const source = studyLink(record.study);
        if (source) identity.append(source);
        const {'Source bytes': bytes, 'Source SHA-256': digest, ...metrics} = record.metrics;
        const quality = facts('Processing and quality evidence', metrics);
        const provenance = Object.fromEntries(Object.entries({'Source bytes': bytes, 'Source SHA-256': digest})
            .filter(([, value]) => value !== null && value !== undefined));
        if (Object.keys(provenance).length) {
            const file = node('details', undefined, 'inventory-source-file');
            const summary = node('summary', 'Source file details');
            summary.prepend(conceptIcon('evidence-file'));
            file.append(summary, factList(provenance));
            quality.append(file);
        }
        identity.firstElementChild.id = 'dataset-overview';
        quality.firstElementChild.id = 'dataset-quality';
        identity.firstElementChild.tabIndex = quality.firstElementChild.tabIndex = -1;
        info.append(identity, quality);

        const analysis = detailSection('dataset-analyses', 'Available analyses');
        const evidence = detailSection('dataset-evidence', 'Supporting evidence');
        if (record.review_url) {
            analysis.section.append(focusedLink(record.review_url, record.id));
        }
        for (const tool of record.tools) {
            const group = tool.kind === 'table' ? evidence : analysis;
            group.section.append(analysisPanel(record.id, tool, signal));
        }
        const sections = [analysis, evidence].filter(group => group.section.childElementCount > 1);
        if (assay === 'mirna' && record.tools.some(tool => tool.id === 'mature_expression')) {
            const section = window.createMirnaSampleComparison(record, signal);
            const heading = section.querySelector('h3');
            heading.id = 'sample-comparison';
            heading.tabIndex = -1;
            section.setAttribute('aria-labelledby', heading.id);
            section.classList.add('inventory-detail-section');
            sections.splice(sections.indexOf(analysis) + 1, 0, {section, heading});
        }
        const nav = detailNavigation([identity.firstElementChild, quality.firstElementChild, ...sections.map(group => group.heading)]);
        const content = node('div', undefined, 'inventory-detail-content');
        content.append(info, ...sections.map(group => group.section));
        detail.replaceChildren(masthead, nav, content);
        if (!record.review_url) addMirnaFocusedLink(record, analysis, signal);
        if (focusHeading) heading.focus({preventScroll: true});
        masthead.scrollIntoView({block: 'start'});
    }

    function showDetailError(message, retry) {
        const {masthead, heading} = detailHeader('Dataset details unavailable');
        const info = node('div', undefined, 'inventory-message');
        info.append(status(message));
        if (retry) {
            const again = button('Retry details');
            again.addEventListener('click', retry);
            info.append(again);
        }
        detail.hidden = false;
        detail.replaceChildren(masthead, info);
        heading.focus();
    }

    async function openDataset(dataset, focusHeading = true) {
        detailRequest?.abort();
        const request = new AbortController();
        detailRequest = request;
        datasetButtons.get(selectedDataset)?.setAttribute('aria-expanded', 'false');
        selectedDataset = dataset;
        datasetButtons.get(dataset)?.setAttribute('aria-expanded', 'true');
        setLink({dataset});
        detail.hidden = false;
        const {masthead} = detailHeader('Loading dataset details…');
        detail.replaceChildren(masthead, status('Fetching dataset information…'));
        try {
            const record = await api('detail', {dataset}, request.signal);
            if (request.signal.aborted || detailRequest !== request) return;
            if (record.id !== dataset) throw new Error('The response did not match the selected dataset.');
            renderRecord(record, request.signal, focusHeading);
        } catch (error) {
            if (!request.signal.aborted) showDetailError(error.message, () => openDataset(dataset));
        }
    }

    function loadingCatalog() {
        catalogRequest?.abort();
        catalogNotice.textContent = 'Loading the processed inventory…';
        rows.setAttribute('aria-busy', 'true');
        rows.inert = true;
    }

    let hasFacets = false;
    async function loadCatalog(offset, fromPager = false) {
        loadingCatalog();
        const request = new AbortController();
        catalogRequest = request;
        const facets = Object.fromEntries(Object.entries(selects).map(([name, select]) => [name, select.value]));
        const query = {...facets, q: search.value.trim(), offset};
        const viewerOnly = viewer?.value === 'registered';
        setLink(viewer ? {...query, viewer: viewer.value} : query);
        try {
            const data = await (atlas ? atlas.search(query, viewerOnly, request.signal) : api('datasets', query, request.signal));
            if (request.signal.aborted) return;
            if (!hasFacets) {
                for (const [key, select] of Object.entries(selects)) {
                    select.replaceChildren(new Option(facetDefaults[key], ''), ...data.facets[key].map(value => new Option(value, value)));
                    if (data.facets[key].includes(facets[key])) select.value = facets[key];
                }
                hasFacets = true;
                if (Object.entries(selects).some(([key, select]) => select.value !== facets[key])) {
                    return loadCatalog(0, fromPager);
                }
            }
            if (offset && !data.rows.length) return loadCatalog(0, fromPager);
            const matched = number.format(data.matches);
            const total = number.format(data.total);
            catalogNotice.textContent = data.matches === data.total
                ? `${total} processed datasets` : `${matched} of ${total} processed datasets`;
            if (data.viewerUnavailable) {
                catalogNotice.append(' Tissue viewer availability is temporarily unavailable.');
            }
            datasetButtons.clear();
            rows.replaceChildren();
            if (!data.rows.length) {
                rows.append(node('p', 'No datasets match these filters.', 'inventory-message'));
            } else {
                const columns = ['Dataset', 'Study', 'Species', 'Platform', 'Reference', 'Details'];
                rows.append(table(columns, data.rows.map(row => [row.label, row.study, row.species, row.platform, row.reference]),
                    data.rows), pagination(data, pageSize, nextOffset => {
                    closeDataset();
                    loadCatalog(nextOffset, true);
                }));
            }
            if (fromPager) catalogNotice.focus();
        } catch (error) {
            if (request.signal.aborted) return;
            catalogNotice.textContent = error.message;
            datasetButtons.clear();
            const message = node('div', undefined, 'inventory-message');
            const retry = button('Retry catalog');
            retry.addEventListener('click', () => loadCatalog(offset, true));
            message.append(retry);
            rows.replaceChildren(message);
            if (fromPager) catalogNotice.focus();
        } finally {
            if (!request.signal.aborted && catalogRequest === request) {
                rows.removeAttribute('aria-busy');
                rows.inert = false;
            }
        }
    }

    function applyFilters() {
        clearTimeout(searchTimer);
        closeDataset();
        loadCatalog(0);
    }

    search.addEventListener('input', () => {
        clearTimeout(searchTimer);
        closeDataset();
        loadingCatalog();
        searchTimer = setTimeout(() => loadCatalog(0), 160);
    });
    filter.addEventListener('submit', event => {
        event.preventDefault();
        applyFilters();
    });
    filter.addEventListener('reset', event => {
        event.preventDefault();
        search.value = '';
        searchField.hidden = assay !== 'mirna';
        for (const select of Object.values(selects)) select.value = '';
        if (viewer) viewer.value = '';
        applyFilters();
    });

    const offset = Number(initial.get('offset'));
    loadCatalog(Number.isInteger(offset) && offset >= 0 && offset <= 100_000 && offset % pageSize === 0 ? offset : 0);
    const requested = initial.getAll('dataset');
    if (requested.length === 1 && requested[0]) openDataset(requested[0], false);
    else if (requested.length) showDetailError('Open a link with exactly one dataset ID.');
})();
