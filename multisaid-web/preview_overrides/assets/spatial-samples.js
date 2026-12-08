(() => {
    'use strict';

    const folder = '/assays/spatial/';
    const internal = Boolean(document.querySelector('meta[name="multisaid-internal"][content="enabled"]'));
    const reviewPath = '/api/review/spatial/analysis';
    const catalogPath = '/api/review/spatial/catalog';
    const current = new URL(location.href);
    const shell = document.querySelector('[data-st-shell]');
    const byId = id => document.getElementById(id);
    const number = new Intl.NumberFormat('en-US', {maximumFractionDigits: 8});
    const collator = new Intl.Collator('en', {numeric: true, sensitivity: 'base'});
    const browserKeys = ['q', 'species', 'condition', 'tissue', 'study', 'platform', 'viewer', 'sort', 'order', 'page', 'offset'];
    const unknown = '__unavailable__';

    function element(tag, text, className) {
        const node = document.createElement(tag);
        if (text !== undefined) node.textContent = text;
        if (className) node.className = className;
        return node;
    }

    function button(text, callback) {
        const node = element('button', text, 'btn');
        node.type = 'button';
        node.addEventListener('click', callback);
        return node;
    }

    function address(path, parameters = {}) {
        const query = new URLSearchParams(parameters).toString();
        return query ? `${path}?${query}` : path;
    }

    function browserState(parameters) {
        const result = new URLSearchParams();
        for (const key of browserKeys) {
            if (parameters.get(key)) result.set(key, parameters.get(key));
        }
        return result;
    }

    function returnState() {
        const value = current.searchParams.get('return');
        if (!value?.startsWith(`${folder}?`)) return new URLSearchParams();
        const candidate = new URL(value, location.origin);
        return candidate.origin === location.origin && candidate.pathname === folder
            ? browserState(candidate.searchParams) : new URLSearchParams();
    }

    function detailsLink(dataset, state) {
        const parameters = new URLSearchParams({dataset});
        if (state.size) parameters.set('return', address(folder, state));
        return `${address(`${folder}details.html`, parameters)}#sample-overview`;
    }

    function display(value) {
        if (typeof value === 'number') return number.format(value);
        if (typeof value === 'boolean') return value ? 'Yes' : 'No';
        return value || 'Not available';
    }

    async function read(path, parameters, signal) {
        const response = await fetch(address(path, parameters), {
            signal,
            headers: {Accept: 'application/json'},
            redirect: 'error',
        });
        const data = await response.json().catch(() => null);
        if (!response.ok || !data) {
            const error = new Error(data?.error || 'The request could not be completed.');
            error.status = response.status;
            throw error;
        }
        return data;
    }

    function inventory(route, parameters, signal) {
        return read(`/api/inventory/spatial/${route}`, parameters, signal);
    }

    async function reviewCatalog() {
        const data = await read(catalogPath);
        if (!Array.isArray(data.slides)) throw new Error('The tissue viewer catalog could not be read.');
        return data;
    }

    function reviewSlide(catalog, record) {
        return catalog?.slides.find(slide => slide.sample === record.sample && slide.study === record.study &&
            slide.species === record.species && (!slide.platform || !record.platform || slide.platform === record.platform));
    }

    function metadataText(value) {
        if (typeof value !== 'string') return undefined;
        const text = value.trim();
        return text && text !== unknown ? text : undefined;
    }

    function observationCount(value) {
        return Number.isSafeInteger(value) && value >= 0 ? value : null;
    }

    async function publishedMetadata() {
        const data = await read(catalogPath, {view: 'metadata'}).catch(() => null);
        const index = new Map();
        for (const row of Array.isArray(data?.datasets) ? data.datasets : []) {
            if (typeof row?.dataset_id !== 'string' || !row.dataset_id) continue;
            if (index.has(row.dataset_id)) return new Map();
            index.set(row.dataset_id, {
                condition: metadataText(row.condition),
                tissue: metadataText(row.tissue),
                observations: observationCount(row.observations),
                observation_unit: metadataText(row.observation_unit),
            });
        }
        if (internal) {
            const review = await read(reviewPath, {view: 'review-metadata'}).catch(() => null);
            if (review?.access === 'internal_preview_only' && review.public_admission === 'HOLD') {
                for (const row of review.datasets) {
                    const base = index.get(row.dataset_id) || {};
                    index.set(row.dataset_id, {...base, internal: true,
                        condition: metadataText(row.condition) ?? base.condition,
                        tissue: metadataText(row.tissue) ?? base.tissue,
                        site: metadataText(row.anatomic_site), evidence: metadataText(row.condition_evidence),
                        tissueEvidence: metadataText(row.tissue_evidence), reviewedAxis: row.current_object_axis_n,
                        axisScope: row.current_axis_scope});
                }
            }
        }
        return index;
    }

    function recordFields(record, slide, metadata) {
        const measurement = metadata?.observations ?? record.observations ?? record.metrics?.['Matrix observations'] ?? slide?.retained_spots;
        return {
            ...record,
            condition: metadata?.condition ?? record.condition ?? slide?.condition ?? '',
            tissue: metadata?.tissue ?? record.tissue ?? slide?.tissue ?? '',
            observations: observationCount(measurement),
            observation_unit: metadata?.observation_unit ?? record.observation_unit,
            slide,
        };
    }

    function loadScript(src) {
        return new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = src;
            script.onload = resolve;
            script.onerror = reject;
            document.head.append(script);
        });
    }

    async function originalInventory() {
        shell.remove();
        document.body.classList.add('inventory-page');
        const styles = element('link');
        styles.rel = 'stylesheet';
        styles.href = '/assets/site.css?v=20261129-spatial-atlas-vellum-home-hero';
        document.head.append(styles);
        byId('spatial-inventory').hidden = false;
        const catalog = byId('spatial-inventory-catalog');
        catalog.dataset.fullInventory = 'spatial';
        try {
            await loadScript('/assets/spatial-atlas.js?v=20261129-spatial-atlas');
            await loadScript('/assets/full-inventory.js?v=20261129-spatial-atlas-vellum');
        } catch {
            catalog.append(element('p', 'Inventory detail could not be loaded. Reload the page to try again.', 'analysis-note'));
        }
    }

    async function catalogRows() {
        const page = await inventory('datasets', {offset: 0});
        const size = 25;
        const total = page.total;
        if (!Array.isArray(page.rows) || !Number.isSafeInteger(total) || total < 0 ||
            total > 100000 || page.rows.length !== Math.min(total, size)) {
            throw new Error('The spatial catalog returned incomplete data.');
        }
        const rows = [...page.rows];
        let offset = size;
        async function loadPages() {
            while (offset < total) {
                const start = offset;
                offset += size;
                const next = await inventory('datasets', {offset: start});
                if (next.offset !== start || next.total !== total || !Array.isArray(next.rows) ||
                    next.rows.length !== Math.min(total - start, size)) {
                    throw new Error('The spatial catalog changed while it was loading. Try again.');
                }
                for (const [index, row] of next.rows.entries()) rows[start + index] = row;
            }
        }
        await Promise.all(Array.from({length: Math.min(4, Math.ceil(total / size) - 1)}, loadPages));
        if (rows.some(row => typeof row.id !== 'string') || new Set(rows.map(row => row.id)).size !== total) {
            throw new Error('The spatial catalog returned incomplete data.');
        }
        return rows;
    }

    function browser() {
        if (current.searchParams.get('inventory') === '1') {
            originalInventory();
            return;
        }
        const initial = browserState(current.searchParams);
        const requested = current.searchParams.getAll('dataset');
        if (requested.length === 1 && requested[0]) {
            location.replace(detailsLink(requested[0], initial));
            return;
        }

        const form = byId('st-dataset-filters');
        const extraFilters = byId('st-extra-filters');
        const search = form.elements.q;
        const status = byId('st-dataset-status');
        const retry = byId('st-retry-catalog');
        const table = byId('st-dataset-table');
        const tbody = byId('st-dataset-rows');
        const pageNumber = byId('page-number');
        const previous = byId('previous');
        const next = byId('next');
        const selectPage = byId('st-select-page');
        const selectedLink = byId('view-selected');
        const sorts = [...table.querySelectorAll('[data-st-sort]')];
        const sortable = sorts.map(item => item.dataset.stSort);
        const facetKeys = ['species', 'condition', 'tissue', 'study', 'platform'];
        // Keep the original broad review category searchable and visible.
        const category = {
            '发育': 'Development', '健康/解剖': 'Healthy / anatomy', '肿瘤': 'Tumor',
            '创伤/先天免疫': 'Wound / innate immunity', '纤维化': 'Fibrosis',
            '创伤/炎症': 'Wound / inflammation', '创伤/修复': 'Wound / repair',
            '毛囊/再生': 'Hair follicle / regeneration', '肿瘤/免疫抑制': 'Tumor / immunosuppression',
        };
        const facetValue = (key, value) => ['condition', 'tissue'].includes(key) && value && value !== unknown
            ? value.toLowerCase() : value;
        const pageSize = 10;
        const chosen = new Set();
        const sampleMetadata = new Map();
        let records = [];
        let published;
        let viewerUnavailable = false;
        let sort = sortable.includes(initial.get('sort')) ? initial.get('sort') : 'id';
        let direction = initial.get('order') === 'desc' ? -1 : 1;
        const savedPage = Number(initial.get('page')) || 1 + Math.floor(Number(initial.get('offset')) / pageSize);
        let page = Number.isSafeInteger(savedPage) ? savedPage : 1;
        let visible = [];
        search.value = (initial.get('q') || '').slice(0, 128);
        form.elements.viewer.value = initial.get('viewer') === 'registered' ? 'registered' : '';
        extraFilters.open = ['q', 'study', 'platform', 'viewer'].some(key => initial.has(key));
        const headerSearch = byId('inventory-find-dataset');
        function updateSearchState() {
            headerSearch?.setAttribute('aria-expanded', String(extraFilters.open));
        }
        headerSearch?.addEventListener('click', () => {
            extraFilters.open = true;
            updateSearchState();
            search.focus();
        });
        extraFilters.addEventListener('toggle', updateSearchState);
        updateSearchState();

        function currentFilters() {
            const state = browserState(new URLSearchParams(new FormData(form)));
            if (sort !== 'id') state.set('sort', sort);
            if (direction < 0) state.set('order', 'desc');
            if (page > 1) state.set('page', page);
            return state;
        }

        function syncSelection() {
            const count = visible.filter(row => chosen.has(row.id)).length;
            selectPage.disabled = !visible.length;
            selectPage.checked = count > 0 && count === visible.length;
            selectPage.indeterminate = count > 0 && count < visible.length;
            const [id] = chosen;
            if (chosen.size === 1) selectedLink.href = detailsLink(id, currentFilters());
            else selectedLink.removeAttribute('href');
            selectedLink.setAttribute('aria-disabled', String(chosen.size !== 1));
            selectedLink.title = chosen.size === 1 ? `View ${id}` : 'Select one dataset to open its details';
        }

        function compare(left, right) {
            const a = sort === 'id' ? left.sample || left.id : left[sort];
            const b = sort === 'id' ? right.sample || right.id : right[sort];
            if (a == null || a === '') return b == null || b === '' ? collator.compare(left.id, right.id) : 1;
            if (b == null || b === '') return -1;
            return direction * collator.compare(a, b) || collator.compare(left.id, right.id);
        }

        function fetchRowMetadata(record) {
            if (!sampleMetadata.has(record.id)) {
                const pending = inventory('detail', {dataset: record.id}).then(detail => {
                    const values = recordFields({...record, ...detail}, record.slide, published.get(record.id));
                    for (const key of ['condition', 'tissue', 'observations', 'observation_unit']) record[key] = values[key];
                    return true;
                }).catch(() => { sampleMetadata.delete(record.id); return false; });
                sampleMetadata.set(record.id, pending);
            }
            return sampleMetadata.get(record.id);
        }

        function renderRow(record, state) {
            const row = tbody.insertRow();
            const checkbox = element('input');
            checkbox.type = 'checkbox';
            checkbox.name = 'current-dataset';
            checkbox.checked = chosen.has(record.id);
            checkbox.setAttribute('aria-label', `Select dataset ${record.id}`);
            row.classList.toggle('selected-row', checkbox.checked);
            checkbox.addEventListener('change', () => {
                if (checkbox.checked) chosen.add(record.id);
                else chosen.delete(record.id);
                row.classList.toggle('selected-row', checkbox.checked);
                syncSelection();
            });
            const choice = row.insertCell();
            choice.dataset.label = 'Select';
            choice.append(checkbox);
            for (const sortButton of sorts) {
                const key = sortButton.dataset.stSort;
                const cell = row.insertCell();
                cell.dataset.label = sortButton.firstChild.textContent;
                if (key === 'id') {
                    cell.className = 'cell-id';
                    cell.title = record.id;
                }
                const value = key === 'id' ? record.sample || record.id : record[key];
                if (key === 'species' && value) {
                    const badge = element('span', value, 'species-badge');
                    if (value === 'human' || value === 'mouse') badge.classList.add(`species-badge--${value}`);
                    cell.append(badge);
                } else {
                    cell.textContent = value === '' ? '—' : display(value);
                    if (value == null || value === '') cell.textContent = '—';
                    if (key === 'observations' && record.observation_unit) cell.title = record.observation_unit;
                    if (['observations', 'condition', 'tissue'].includes(key) && (value == null || value === '')) {
                        cell.textContent = '…';
                        void fetchRowMetadata(record).then(ok => {
                            if (!cell.isConnected) return;
                            const measurement = record[key];
                            cell.textContent = !ok ? 'Unavailable' : measurement == null || measurement === '' ? '—' : display(measurement);
                            if (key === 'observations' && record.observation_unit) cell.title = record.observation_unit;
                        });
                    }
                }
            }
            const link = element('a', 'View ', 'cell-link');
            link.href = detailsLink(record.id, state);
            link.setAttribute('aria-label', `View details for ${record.id}`);
            const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            arrow.setAttribute('viewBox', '0 0 24 24');
            arrow.setAttribute('aria-hidden', 'true');
            arrow.setAttribute('fill', 'none');
            arrow.setAttribute('stroke', 'currentColor');
            arrow.setAttribute('stroke-width', '2');
            arrow.setAttribute('stroke-linecap', 'round');
            arrow.setAttribute('stroke-linejoin', 'round');
            const path = document.createElementNS(arrow.namespaceURI, 'path');
            path.setAttribute('d', 'M5 12h14m-7-7 7 7-7 7');
            arrow.append(path);
            link.append(arrow);
            const action = row.insertCell();
            action.dataset.label = 'Details';
            action.append(link);
        }

        function draw() {
            const terms = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
            const matches = records.filter(record => {
                const text = [...sortable.map(key => record[key]), record.label, record.sample, record.reference, category[record.condition]].join(' ').toLowerCase();
                return terms.every(term => text.includes(term)) && facetKeys.every(key => {
                    const value = form.elements[key].value;
                    return !value || value === facetValue(key, record[key] || unknown);
                }) && (!form.elements.viewer.value || record.slide);
            }).sort(compare);
            const pages = Math.max(1, Math.ceil(matches.length / pageSize));
            page = Math.max(1, Math.min(page, pages));
            visible = matches.slice((page - 1) * pageSize, page * pageSize);
            const state = currentFilters();
            const target = address(folder, state) + location.hash;
            if (target !== location.pathname + location.search + location.hash) history.replaceState(history.state, '', target);
            tbody.replaceChildren();
            for (const record of visible) renderRow(record, state);
            if (!visible.length) {
                const cell = tbody.insertRow().insertCell();
                cell.colSpan = sortable.length + 2;
                cell.className = 'empty-results';
                cell.textContent = 'No datasets match these filters.';
            }
            for (const sortButton of sorts) {
                const selected = sort === sortButton.dataset.stSort;
                sortButton.parentElement.setAttribute('aria-sort', selected ? (direction > 0 ? 'ascending' : 'descending') : 'none');
                sortButton.lastElementChild.textContent = selected ? (direction > 0 ? '▲' : '▼') : '';
            }
            pageNumber.value = page;
            pageNumber.max = pages;
            byId('page-total').textContent = `of ${pages}`;
            previous.disabled = page <= 1;
            next.disabled = page >= pages;
            status.textContent = `${number.format(matches.length)} of ${number.format(records.length)} spatial datasets.` +
                (internal ? (records.some(r => published.get(r.id)?.internal)
                    ? ' Disease and tissue annotations are internal review metadata (HOLD).'
                    : ' Internal annotations unavailable.') : '') +
                (viewerUnavailable ? ' Tissue viewer availability could not be checked.' : '');
            syncSelection();
        }

        function applyFilters() {
            chosen.clear();
            page = 1;
            draw();
        }

        form.addEventListener('submit', event => {
            event.preventDefault();
            applyFilters();
        });
        for (const control of form.elements) {
            if (control.tagName === 'SELECT') control.addEventListener('change', applyFilters);
        }
        search.addEventListener('input', applyFilters);
        form.addEventListener('reset', event => {
            event.preventDefault();
            search.value = '';
            for (const control of form.elements) {
                if (control.tagName === 'SELECT') control.value = '';
            }
            applyFilters();
        });
        selectPage.addEventListener('change', () => {
            for (const record of visible) {
                if (selectPage.checked) chosen.add(record.id);
                else chosen.delete(record.id);
            }
            draw();
        });
        for (const item of sorts) {
            item.addEventListener('click', () => {
                direction = sort === item.dataset.stSort ? -direction : 1;
                sort = item.dataset.stSort;
                page = 1;
                draw();
            });
        }
        previous.addEventListener('click', () => { page--; draw(); });
        next.addEventListener('click', () => { page++; draw(); });
        byId('st-page-form').addEventListener('submit', event => {
            event.preventDefault();
            page = Number(pageNumber.value);
            draw();
        });

        async function load() {
            const finishLoading = window.MultiSAIDLoading?.start("Loading spatial datasets…");
            try {
                table.setAttribute('aria-busy', 'true');
                form.inert = true;
                extraFilters.inert = true;
                retry.hidden = true;
                status.textContent = 'Loading the spatial dataset catalog…';
                try {
                    const [rows, catalog, metadata] = await Promise.all([
                        catalogRows(), reviewCatalog().catch(() => null), publishedMetadata(),
                    ]);
                    if (internal) form.elements.condition.previousElementSibling.textContent = 'Disease / condition';
                    viewerUnavailable = !catalog;
                    published = metadata;
                    records = rows.map(record => recordFields(record, reviewSlide(catalog, record), published.get(record.id)));
                    for (const key of facetKeys) {
                        const control = form.elements[key];
                        const labels = new Map();
                        for (const row of records) {
                            const raw = row[key];
                            if (raw) labels.set(facetValue(key, raw), category[raw] ? category[raw] + ' · ' + raw : raw);
                        }
                        control.disabled = !labels.size;
                        if (!labels.size) control.options[0].text = internal ? 'No annotations available' : 'No released annotations';
                        for (const [value, label] of [...labels].sort((a, b) => collator.compare(a[1], b[1])))
                            control.add(new Option(label, value));
                        if (labels.size && records.some(record => !record[key])) control.add(new Option('Metadata unavailable', unknown));
                        const value = facetValue(key, initial.get(key));
                        if (value && [...control.options].some(option => option.value === value)) control.value = value;
                    }
                    form.elements.viewer.disabled = viewerUnavailable;
                    if (viewerUnavailable) form.elements.viewer.value = '';
                    draw();
                } catch (error) {
                    status.textContent = error.message;
                    retry.hidden = false;
                } finally {
                    table.removeAttribute('aria-busy');
                    form.inert = false;
                    extraFilters.inert = false;
                }
            } finally {
                finishLoading?.();
            }
        }

        retry.addEventListener('click', load);
        load();
    }

    function accessionLink(value, label = value) {
        if (!value) return '';
        let href;
        if (/^GS[EM]\d+$/.test(value)) href = address('https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi', {acc: value});
        if (/^E-[A-Z]+-\d+$/.test(value)) href = `https://www.ebi.ac.uk/biostudies/arrayexpress/studies/${value}`;
        if (/^S-BIAD\d+$/.test(value)) href = `https://www.ebi.ac.uk/biostudies/bioimages/studies/${value}`;
        if (!href) return label;
        const anchor = element('a', label);
        anchor.href = href;
        return anchor;
    }

    function facts(root, items) {
        for (const [label, value] of items) {
            const group = element('div');
            const entry = element('dd');
            entry.append(value instanceof Node ? value : display(value));
            group.append(element('dt', label), entry);
            root.append(group);
        }
    }

    function observationUnit(platform) {
        if (/geomx/i.test(platform)) return 'Areas of interest';
        if (/xenium|cosmx|merfish/i.test(platform)) return 'Cells';
        if (/stereo-seq|visium hd/i.test(platform)) return 'Bins';
        if (/slide-seq/i.test(platform)) return 'Beads';
        return /visium/i.test(platform) ? 'Spots' : 'Observations';
    }

    function resultTable(data) {
        const wrapper = element('div', undefined, 'detail-table-wrap');
        wrapper.tabIndex = 0;
        const grid = element('table', undefined, 'detail-table');
        const head = grid.createTHead().insertRow();
        for (const name of data.columns) {
            const th = element('th', name);
            th.scope = 'col';
            head.append(th);
        }
        const body = grid.createTBody();
        for (const values of data.rows) {
            const row = body.insertRow();
            for (const value of values) row.insertCell().textContent = display(value);
        }
        wrapper.append(grid);
        return wrapper;
    }

    function reportTool(dataset, tool) {
        const panel = element('details', undefined, 'spatial-demo-sample-tool');
        panel.append(element('summary', tool.title), element('p', tool.description));
        const form = element('form', undefined, 'spatial-detail-toolbar');
        const query = element('input');
        query.type = 'search';
        query.maxLength = 128;
        query.value = tool.example?.q ?? '';
        const label = element('label', tool.kind === 'feature' ? 'Feature name or ID' : 'Filter results');
        label.append(query);
        form.append(label, element('button', 'Search', 'btn btn--primary'));
        const status = element('p', undefined, 'analysis-note');
        status.setAttribute('role', 'status');
        const results = element('div');
        panel.append(form, status, results);
        let active;
        let lastQuery;

        async function search(offset = 0) {
            const finishLoading = window.MultiSAIDLoading?.start("Loading spatial expression…");
            try {
                active?.abort();
                const request = new AbortController();
                active = request;
                if (offset === 0) lastQuery = query.value.trim();
                status.textContent = 'Loading indexed results…';
                results.replaceChildren();
                try {
                    const data = await inventory('query', {dataset, tool: tool.id, q: lastQuery, offset}, request.signal);
                    if (request.signal.aborted) return;
                    status.textContent = data.rows.length ? '' : 'No indexed results match this query.';
                    if (!data.rows.length) return;
                    results.append(resultTable(data));
                    const pager = element('nav', undefined, 'spatial-detail-toolbar');
                    pager.setAttribute('aria-label', `${tool.title} result pages`);
                    if (offset > 0) pager.append(button('‹ Previous', () => search(Math.max(0, offset - 50))));
                    if (data.next_offset != null) pager.append(button('Next ›', () => search(data.next_offset)));
                    if (pager.childElementCount > 0) results.append(pager);
                } catch (error) {
                    if (!request.signal.aborted) status.textContent = error.message;
                }
            } finally {
                finishLoading?.();
            }
        }

        form.addEventListener('submit', event => { event.preventDefault(); search(); });
        panel.addEventListener('toggle', () => { if (panel.open && !active) search(); });
        return panel;
    }

    function sampleMap(slide, viewerUrl) {
        const tools = byId('st-sample-map-tools');
        const status = byId('st-sample-map-status');
        const viewport = byId('st-sample-map-viewport');
        const image = byId('st-sample-histology');
        const toggle = byId('tissueVisible');
        const zoomIn = byId('detailZoom');
        const zoomOut = byId('detailZoomOut');
        const reset = byId('detailReset');
        let scale = 1;
        let drag;

        function zoom(next) {
            const ratio = next / scale;
            const left = (viewport.scrollLeft + viewport.clientWidth / 2) * ratio - viewport.clientWidth / 2;
            const top = (viewport.scrollTop + viewport.clientHeight / 2) * ratio - viewport.clientHeight / 2;
            scale = next;
            image.style.width = `${scale * 100}%`;
            viewport.scrollTo(left, top);
            zoomIn.disabled = scale >= 4;
            zoomOut.disabled = scale <= 1;
        }

        toggle.addEventListener('change', () => {
            viewport.hidden = !toggle.checked;
            zoomIn.disabled = !toggle.checked || scale >= 4;
            zoomOut.disabled = !toggle.checked || scale <= 1;
            reset.disabled = !toggle.checked;
        });
        zoomIn.addEventListener('click', () => zoom(Math.min(4, scale * 1.25)));
        zoomOut.addEventListener('click', () => zoom(Math.max(1, scale / 1.25)));
        reset.addEventListener('click', () => { zoom(1); viewport.scrollTo(0, 0); });
        viewport.addEventListener('wheel', event => {
            if (event.deltaY === 0) return;
            const next = Math.max(1, Math.min(4, scale * (event.deltaY < 0 ? 1.1 : 1 / 1.1)));
            if (next === scale) return;
            event.preventDefault();
            zoom(next);
        }, {passive: false});
        viewport.addEventListener('pointerdown', event => {
            if (event.pointerType !== 'mouse' || event.button !== 0 || scale <= 1) return;
            event.preventDefault();
            drag = {left: viewport.scrollLeft + event.clientX, top: viewport.scrollTop + event.clientY};
            viewport.setPointerCapture(event.pointerId);
            viewport.classList.add('is-panning');
        });
        viewport.addEventListener('pointermove', event => {
            if (drag) viewport.scrollTo(drag.left - event.clientX, drag.top - event.clientY);
        });
        viewport.addEventListener('lostpointercapture', () => {
            drag = null;
            viewport.classList.remove('is-panning');
        });
        image.addEventListener('error', () => {
            status.textContent = 'Registered histology could not be loaded. You can still open Tissue Architecture.';
            viewport.hidden = true;
            for (const control of [toggle, zoomIn, zoomOut, reset]) control.disabled = true;
        });
        image.alt = `Registered histology for ${slide.sample}`;
        image.src = address('/api/review/spatial/histology', {slide: slide.sample});
        const viewer = byId('st-sample-map-viewer');
        viewer.href = viewerUrl;
        viewer.hidden = false;
        byId('st-sample-region-status').hidden = false;
        tools.hidden = false;
        viewport.hidden = false;
        zoomOut.disabled = true;
    }

    function renderDetail(record, catalog, metadata) {
        const state = returnState();
        const slide = reviewSlide(catalog, record);
        const sample = recordFields(record, slide, metadata.get(record.id));
        const unit = sample.observation_unit ?? observationUnit(record.platform);
        const species = record.species ? record.species.charAt(0).toUpperCase() + record.species.slice(1) : '';
        const title = species && sample.condition && sample.tissue
            ? `${species} · ${sample.condition} — ${sample.tissue}` : record.label;
        byId('detailId').textContent = record.id;
        byId('detailTitle').textContent = title;
        document.title = `${record.label} | MultiSAID Spatial Transcriptomics`;
        byId('detailSubtitle').textContent = record.study_title || [species, record.study, record.platform].filter(Boolean).join(' · ');
        const masthead = byId('detailMeta');
        for (const [label, value] of [
            [unit, sample.observations], ['Study ID', record.study], ['Species', species],
            ['Tissue', sample.tissue], ['Condition', sample.condition], ['Technology', record.platform],
        ]) {
            const item = element('div', undefined, 'dataset-hero__meta-item');
            const valueClass = 'dataset-hero__meta-value' + (label === unit ? ' dataset-hero__meta-value--large' : '');
            item.append(element('span', label, 'dataset-hero__meta-label'), element('span', display(value), valueClass));
            masthead.append(item);
        }
        masthead.hidden = false;
        const studyItems = [['Study', record.study_title || accessionLink(record.study)], ['Sample', record.sample]];
        if (record.study_summary) studyItems.push(['Summary', record.study_summary]);
        if (record.study_design) studyItems.push(['Overall Design', record.study_design]);
        if (slide?.geo_sample) studyItems.push(['GEO sample accession', accessionLink(slide.geo_sample)]);
        const study = byId('study-information');
        for (const [label, value] of studyItems) {
            const item = element('div', undefined, 'study-brief__item');
            const entry = element('div', undefined, 'study-brief__value' + (label === 'Study' ? ' study-brief__value--title' : ''));
            entry.append(value instanceof Node ? value : display(value));
            item.append(element('span', label, 'study-brief__label'), entry);
            study.append(item);
        }
        const {'Source bytes': bytes, 'Source SHA-256': digest, 'Public visualization': archivedQC, ...metrics} = record.metrics ?? {};
        const qc = [['Sample ID', record.id], ['Technology', record.platform], ['Reference', record.reference]];
        if (archivedQC != null) qc.push(['Archived visualization QC', archivedQC]);
        qc.push(...Object.entries(metrics));
        if (slide) qc.push(['Panel', slide.panel], ['Targeted features', slide.targeted_genes], ['Author tissue spots', slide.author_tissue_spots]);
        if (catalog?.normalization && slide) qc.push(['Reviewer normalization', 'log(1 + UMI per 10,000 panel UMIs)']);
        const reviewed = metadata.get(record.id);
        if (reviewed?.internal) {
            qc.push(['Metadata access', 'Internal review · HOLD'], ['Condition evidence', reviewed.evidence],
                ['Tissue evidence', reviewed.tissueEvidence], ['Anatomic site', reviewed.site],
                ['Reviewed observation axis', reviewed.reviewedAxis], ['Axis scope', reviewed.axisScope]);
        }
        facts(byId('st-qc-metadata'), qc);
        const source = [['Source bytes', bytes], ['Source SHA-256', digest]].filter(([, value]) => value != null);
        if (source.length) {
            facts(byId('st-source-metadata'), source);
            byId('st-source-details').hidden = false;
        }
        const origin = new URLSearchParams(state);
        origin.set('dataset', record.id);
        origin.set('inventory', '1');
        byId('st-original-inventory').href = address(folder, origin);
        if (slide) {
            const native = byId('st-native-viewer');
            const params = new URLSearchParams({dataset: record.id});
            if (state.size) params.set('return', address(folder, state));
            native.href = `${address(`${folder}molecular.html`, params)}#svg-go`;
            native.hidden = false;
            byId('st-viewer-status').textContent = 'Registered histology and spatial expression are available for this sample.';
            sampleMap(slide, `${address(`${folder}architecture.html`, params)}#domains`);
        } else {
            const message = catalog ? 'Data not yet connected for registered tissue in this sample.'
                : 'Registered tissue viewer availability could not be checked.';
            byId('st-viewer-status').textContent = message;
            byId('st-sample-map-status').textContent = message;
        }
        for (const tool of record.tools ?? []) {
            if (tool.kind === 'feature' || tool.kind === 'table') byId('st-sample-tools').append(reportTool(record.id, tool));
        }
        byId('st-sample-status').hidden = true;
        byId('detailSections').hidden = false;
        if (location.hash && location.hash !== '#sample-overview') {
            const section = byId(location.hash.slice(1));
            section?.scrollIntoView();
        }
    }

    async function details() {
        const finishLoading = window.MultiSAIDLoading?.start("Loading the spatial dataset…");
        try {
            const status = byId('st-sample-status');
            const ids = current.searchParams.getAll('dataset');
            if (!ids.length) ids.push(...current.searchParams.getAll('id'));
            const [id] = ids;
            const browserUrl = `${address(folder, returnState())}#dataset-preview`;
            const back = document.querySelector('[data-st-navigation] .sample-browser-back');
            if (back) back.href = browserUrl;
            if (ids.length !== 1 || !id) {
                status.textContent = 'Choose a sample in the Sample Browser to open its overview.';
                return;
            }
            try {
                const reviewPromise = reviewCatalog().catch(() => null);
                const metadataPromise = publishedMetadata();
                const record = await inventory('detail', {dataset: id}).catch(async error => {
                    const catalog = await reviewPromise;
                    const slide = catalog?.slides.find(item => item.sample === id);
                    if (error.status !== 404 || !slide) throw error;
                    return inventory('detail', {dataset: `${slide.species}:${slide.study}:${slide.sample}`});
                });
                renderDetail(record, await reviewPromise, await metadataPromise);
            } catch (error) {
                status.textContent = error.message;
            }
        } finally {
            finishLoading?.();
        }
    }

    if (shell?.dataset.stShell === 'browser') browser();
    if (shell?.dataset.stShell === 'details') details();
})();
