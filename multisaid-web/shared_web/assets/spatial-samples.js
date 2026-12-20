(() => {
    'use strict';

    const folder = '/assays/spatial/';
    const reviewPath = '/api/review/spatial/analysis';
    const catalogPath = '/api/review/spatial/catalog';
    const current = new URL(location.href);
    const shell = document.querySelector('[data-st-shell]');
    const byId = id => document.getElementById(id);
    const number = new Intl.NumberFormat('en-US', {maximumFractionDigits: 8});
    const collator = new Intl.Collator('en', {numeric: true, sensitivity: 'base'});
    const contextKeys = ['gene','assembly','chrom','start','end','library','experiment','methylome','compare','slide','layer','fraction'];
    const browserKeys = [...contextKeys, 'q', 'species', 'condition', 'tissue', 'study', 'platform', 'viewer', 'annotation', 'sort', 'order', 'page', 'offset'];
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
        for (const key of contextKeys) {
            const value = current.searchParams.get(key) || state.get(key);
            if (value) parameters.set(key, value);
        }
        for (const sample of current.searchParams.getAll('sample')) parameters.append('sample',sample);
        if (parameters.get('layer') === 'authorFractions' && !dataset.startsWith('human:GSE202011:'))
            parameters.delete('layer');
        if (parameters.get('layer') !== 'authorFractions') parameters.delete('fraction');
        if (state.size) parameters.set('return', address(folder, state));
        if (state.get('viewer') === 'matrix' && window.STMatrixEvidence?.[dataset]?.agreed && !parameters.has('layer')) {
            parameters.set('layer','matrix');
            return address(folder + 'details.html', parameters) + '#spatial-map';
        }
        const hash = (current.searchParams.has('dataset') || current.searchParams.has('id')) && ['#spatial-map','#metadata-qc','#region-markers','#study-information'].includes(location.hash)
            ? location.hash : '#sample-overview';
        return address(folder + 'details.html', parameters) + hash;
    }

    function display(value) {
        if (typeof value === 'number') return number.format(value);
        if (typeof value === 'boolean') return value ? 'Yes' : 'No';
        return value || 'Not available';
    }

    async function read(path, parameters, signal) {
        const response = await window.readSpatialResource(address(path, parameters), {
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

    const category = {
            '发育': 'Development', '健康/解剖': 'Healthy / anatomy', '肿瘤': 'Tumor',
            '创伤/先天免疫': 'Wound / innate immunity', '纤维化': 'Fibrosis',
            '创伤/炎症': 'Wound / inflammation', '创伤/修复': 'Wound / repair',
            '毛囊/再生': 'Hair follicle / regeneration', '肿瘤/免疫抑制': 'Tumor / immunosuppression',
        };
    function metadataText(value) {
        if (typeof value !== 'string') return undefined;
        const text = value.trim();
        return text && text !== unknown ? category[text] || text : undefined;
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
        const [review, maps] = await Promise.all(['review-metadata', 'overview-index'].map(view =>
            read(reviewPath, {view}).catch(() => null)));
        const overview = new Map((maps?.objects || []).map(item => [item.dataset, item]));
        if (Array.isArray(review?.datasets)) {
            for (const row of review.datasets) {
                const base = index.get(row.dataset_id) || {};
                index.set(row.dataset_id, {...base, reviewed: true, map: overview.get(row.dataset_id),
                    condition: metadataText(row.condition) ?? base.condition,
                    tissue: metadataText(row.tissue) ?? base.tissue,
                    site: metadataText(row.anatomic_site), evidence: metadataText(row.condition_evidence),
                    tissueEvidence: metadataText(row.tissue_evidence), reviewedAxis: row.current_object_axis_n,
                    axisScope: row.current_axis_scope});
            }
        }
        // Public facts have an independent source and may be more specific
        // than a broad review category. Keep both provenances.
        for (const [id, [accession, condition, tissue, site, evidence]] of Object.entries(window.SpatialPublicMetadata || {})) {
            const prior = index.get(id) || {};
            index.set(id, {...prior, publicSource: {accession, evidence, condition, tissue, site},
                reviewCondition: prior.condition, reviewTissue: prior.tissue,
                condition: condition || prior.condition, tissue: tissue || prior.tissue, site: site || prior.site});
        }
        return index;
    }

    function recordFields(record, slide, metadata) {
        // An inventory row count or the number of map coordinates can differ
        // from the number of expression measurements. Never use either as a
        // substitute for a missing expression count.
        const review = window.STScopeData?.[record.id];
        const scope = review && (metadata?.map?.n == null || review.map === metadata.map.n) &&
            (metadata?.reviewedAxis == null || review.current === Number(metadata.reviewedAxis)) &&
            (metadata?.observations == null || review.source === metadata.observations) ? review : null;
        const areas = /geomx/i.test(record.platform);
        const measurement = areas ? scope?.map ?? metadata?.map?.n : scope?.expression;
        const units = observationUnit(record.platform);
        const explanation = areas ? 'Areas of interest (AOIs)' : units + ' in the expression matrix after QC';
        const counts = scope && (scope.source !== measurement || scope.map !== measurement)
            ? ' · ' + display(scope.source) + ' in the original catalog · ' + display(scope.map) + ' on the map' : '';
        return {
            ...record,
            condition: metadata?.condition ?? record.condition ?? slide?.condition ?? '',
            tissue: metadata?.tissue ?? record.tissue ?? slide?.tissue ?? '',
            observations: observationCount(measurement),
            observation_unit: measurement == null ? 'Analyzed count unavailable' : explanation + counts,
            scope,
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
        const requested = current.searchParams.getAll(current.searchParams.has('dataset') ? 'dataset' : 'id');
        if (!requested.length && current.searchParams.get('slide') && location.hash !== '#dataset-preview')
            requested.push(current.searchParams.get('slide'));
        if (requested.length === 1 && requested[0]) {
            const target = new URL(detailsLink(requested[0], initial), current);
            const section = location.hash.slice(1);
            const chapter = [
                ['molecular', ['deg', 'svg-go', 'pathways']],
                ['architecture', ['cell-distribution', 'domains', 'niches']],
                ['interactions', ['neighborhood', 'cci', 'gradients']],
                ['regions', ['roi-selection', 'region-comparison']],
                ['cross-study', ['cross-study-comparison']],
            ].find(([, ids]) => ids.includes(section));
            if (chapter) {
                target.pathname = folder + chapter[0] + '.html';
                target.hash = section;
            }
            location.replace(target.href);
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
        const facetValue = (key, value) => ['condition', 'tissue'].includes(key) && value && value !== unknown
            ? value.toLowerCase() : value;
        const pageSize = 10;
        const chosen = new Set();
        const resetSelection = button('Clear selection', () => { chosen.clear(); draw(); });
        resetSelection.hidden = true;
        const selection = element('div');
        selection.className = 'st-catalog-actions';
        selectedLink.replaceWith(selection);
        selection.append(resetSelection,selectedLink);
        // Keep filters separate from the comparison. A changed query should not
        // remove samples already selected on another page or in another study.
        function persistSelection() {
            const url = new URL(location.href);
            url.searchParams.delete('picked');
            for (const id of chosen) url.searchParams.append('picked',id);
            if (url.hash.startsWith('#dataset-preview?')) url.hash='dataset-preview';
            if (url.search.length>5500 && chosen.size) {
                url.searchParams.delete('picked');
                url.hash='dataset-preview?'+new URLSearchParams([...chosen].map(id=>['picked',id]));
            }
            if (url.href!==location.href) history.replaceState(history.state,'',url);
        }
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
        const stains = new Set(Object.keys(window.STTissueIndex || {}).flatMap(window.STHistology.stains));
        for (const stain of [...stains].sort(collator.compare))
            form.elements.viewer.add(new Option('Registered · ' + stain, 'stain-' + stain));
        form.elements.viewer.add(new Option('Reviewed coordinates', 'points'));
        form.elements.viewer.add(new Option('scSAID RNA agreement', 'matrix'));
        form.elements.viewer.add(new Option('Area IDs only', 'areas'));
        form.elements.viewer.value = initial.get('viewer') || '';
        if (!form.elements.viewer.value) form.elements.viewer.value = '';
        const annotation = form.elements.annotation;
        for (const [key, title] of Object.entries(window.STScope?.annotationSources || {}))
            annotation.add(new Option(title, key));
        const source = initial.get('annotation');
        if (Object.hasOwn(window.STScope?.annotationSources || {}, source)) annotation.value = source;
        extraFilters.open = ['q', 'study', 'platform', 'viewer', 'annotation'].some(key => initial.has(key));
        const headerSearch = byId('inventory-find-dataset');
        const extraHome = extraFilters.parentElement;
        function positionExtra() {
            if (extraFilters.open) form.after(extraFilters);
            else extraHome.append(extraFilters);
        }
        positionExtra();
        function updateSearchState() {
            headerSearch?.setAttribute('aria-expanded', String(extraFilters.open));
        }
        headerSearch?.addEventListener('click', () => {
            extraFilters.open = true;
            positionExtra();
            updateSearchState();
            search.focus();
        });
        extraFilters.addEventListener('toggle', () => {
            positionExtra();
            updateSearchState();
            if (extraFilters.open) extraFilters.scrollIntoView({block:'nearest'});
        });
        updateSearchState();

        function currentFilters() {
            const state = browserState(new URLSearchParams(new FormData(form)));
            for (const key of contextKeys) if (initial.has(key)) state.set(key, initial.get(key));
            if (sort !== 'id') state.set('sort', sort);
            if (direction < 0) state.set('order', 'desc');
            if (page > 1) state.set('page', page);
            return state;
        }

        function syncSelection() {
            resetSelection.hidden = !chosen.size;
            persistSelection();
            const count = visible.filter(row => chosen.has(row.id)).length;
            selectPage.disabled = !visible.length;
            selectPage.checked = count > 0 && count === visible.length;
            selectPage.indeterminate = count > 0 && count < visible.length;
            const [id] = chosen;
            if (chosen.size > 1) {
                const link = new URL(detailsLink(id, currentFilters()), location.href);
                link.pathname = folder + 'cross-study.html';
                if (annotation.value) link.searchParams.set('annotation', annotation.value);
                link.hash = 'cross-study-comparison';
                link.searchParams.delete('compare');
                link.searchParams.delete('sample');
                for (const sample of chosen) link.searchParams.append('sample', sample);
                if (link.search.length>5500) {
                    link.searchParams.delete('sample');
                    link.hash='cross-study-comparison?'+new URLSearchParams([...chosen].map(id=>['sample',id]));
                }
                selectedLink.href = link.href;
            } else if (chosen.size === 1) {
                const target=new URL(detailsLink(id,currentFilters()), current);
                target.searchParams.set('sample',id);
                selectedLink.href=target.href;
            } else selectedLink.removeAttribute('href');
            selectedLink.textContent = chosen.size > 1 ? `Compare ${chosen.size} samples` : 'View Dataset Details';
            selectedLink.setAttribute('aria-disabled', String(!chosen.size));
            selectedLink.title = chosen.size > 1 ? 'Compare across studies' :
                chosen.size === 1 ? `View ${id}` : 'Select one sample for details or several for comparison';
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
                    cell.textContent = key === 'observations' && value != null ? String(value) : display(value);
                    if (value == null || value === '') cell.textContent = '—';
                    if (key === 'observations' && record.observation_unit) cell.title = record.observation_unit;
                    if (['condition', 'tissue'].includes(key) && (value == null || value === '')) {
                        cell.textContent = '…';
                        void fetchRowMetadata(record).then(ok => {
                            if (!cell.isConnected) return;
                            const measurement = record[key];
                            cell.textContent = !ok ? 'Unavailable' : measurement == null || measurement === '' ? '—' : display(measurement);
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
            const map = published.get(record.id)?.map;
            const hint = window.STTissueIndex[record.id] ? 'Registered · ' + window.STHistology.stains(record.id).join(' · ') : map?.kind === 'points' ? 'Coordinates' : map?.kind === 'areas' ? 'Area IDs' : '';
            if (hint) row.querySelector('.cell-id')?.append(element('small', hint, 'ov-availability'));
            const action = row.insertCell();
            action.dataset.label = 'Details';
            action.append(link);
        }

        function matchesView(record) {
            if (annotation.value && window.STScope?.annotationSource(record.id) !== annotation.value) return false;
            const viewer = form.elements.viewer.value;
            if (!viewer) return true;
            const image = window.STTissueIndex?.[record.id];
            if (viewer === 'matrix') return Boolean(window.STMatrixEvidence?.[record.id]?.agreed);
            if (viewer === 'registered') return Boolean(image);
            if (viewer.startsWith('stain-')) return window.STHistology.stains(record.id).includes(viewer.slice(6));
            return published.get(record.id)?.map?.kind === viewer;
        }

        function draw() {
            if (!records.length) return;
            const terms = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
            const matches = records.filter(record => {
                const text = [...sortable.map(key => record[key]), record.label, record.sample, record.reference, category[record.condition]].join(' ').toLowerCase();
                return terms.every(term => text.includes(term)) && facetKeys.every(key => {
                    const value = form.elements[key].value;
                    return !value || value === facetValue(key, record[key] || unknown);
                }) && matchesView(record);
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
                ' Public annotations are linked to the source records in each overview. Unverified fields remain blank.' +
                (viewerUnavailable ? ' Legacy slide metadata could not be loaded.' : '');
            syncSelection();
        }

        function applyFilters() {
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
            if (!records.length) for (const key of facetKeys) initial.delete(key);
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
                retry.setAttribute('aria-disabled', 'true');
                status.textContent = 'Loading the spatial dataset catalog…';
                try {
                    const [rows, catalog, metadata] = await Promise.all([
                        catalogRows(), reviewCatalog().catch(() => null), publishedMetadata(),
                    ]);
                    viewerUnavailable = !catalog;
                    published = metadata;
                    records = rows.map(record => recordFields(record, reviewSlide(catalog, record), published.get(record.id)));
                    const restored=current.hash.startsWith('#dataset-preview?')
                        ? new URLSearchParams(current.hash.split('?')[1]).getAll('picked')
                        : current.searchParams.getAll('picked');
                    const known = new Set(records.map(record=>record.id));
                    for (const id of [...requested,...restored]) if (known.has(id)) chosen.add(id);
                    if (current.hash.startsWith('#dataset-preview?')) byId('dataset-preview').scrollIntoView();
                    for (const key of facetKeys) {
                        const control = form.elements[key];
                        const labels = new Map();
                        for (const row of records) {
                            const raw = row[key];
                            if (raw) labels.set(facetValue(key, raw), raw);
                        }
                        control.disabled = !labels.size;
                        if (!labels.size) control.options[0].text = 'No annotations available';
                        for (const [value, label] of [...labels].sort((a, b) => collator.compare(a[1], b[1])))
                            control.add(new Option(key === 'species' ? label[0].toUpperCase() + label.slice(1) : label, value));
                        if (labels.size && records.some(record => !record[key])) control.add(new Option('Metadata unavailable', unknown));
                        const value = facetValue(key, initial.get(key));
                        if (value && [...control.options].some(option => option.value === value)) control.value = value;
                    }
                    // The public registry and area metadata remain usable if the legacy slide list fails.
                    draw();
                    if (document.activeElement === retry) {
                        retry.textContent = 'Catalog loaded';
                        retry.addEventListener('blur', () => { retry.hidden = true; }, {once:true});
                    } else retry.hidden = true;
                } catch (error) {
                    status.textContent = error.message;
                    retry.removeAttribute('aria-disabled');
                    retry.hidden = false;
                } finally {
                    table.removeAttribute('aria-busy');
                }
            } finally {
                finishLoading?.();
            }
        }

        retry.addEventListener('click', () => {
            if (!retry.hasAttribute('aria-disabled')) load();
        });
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
        if (/visium hd/i.test(platform)) return '8 µm bins';
        return window.STMeasure.unit(platform) + 's';
    }

    const studyLimits = {
        GSE301486: 'Only quality-supported grids enter neighborhood and communication analyses.',
        GSE306162: 'D0 through D3 share a capture. They are not independent animals.',
        GSE308929: 'Do not infer two donors from two sections. Unresolved grids are not negative measurements.',
        GSE173651: 'Group sections by donor (P3 or P10). Pooled abundance is not a spot measurement.',
        GSE178758: 'The ranking and map use different masks. Changes across time may reflect tissue coverage.',
        GSE289263: 'Unmeasured immune and pathogen genes cannot be interpreted as absent.',
        GSE298774: 'Historical marker rankings and current domain means may use different positions.',
        GSE301280: 'Low-confidence top labels require caution. Unconfirmed pairs are excluded from paired inference.',
        GSE312129: 'SVG and GO use a separate spot mask. The pathway map uses the current expression mask.',
        GSE312932: 'The revised neighborhood graph and original communication graph are not independent validation. Some reported cell pairs were not reproduced.',
        GSE314158: 'Use the QC skin comparison for inference. Earlier skin results are provided for sensitivity analysis.',
        'S-BIAD2376': 'Cross-study region summaries also retain tissue doublets.',
        GSE144239: 'Spatial regions are not independent donors.',
        GSE206391: 'The expanded donor mapping is a sensitivity analysis. Pooled abundance cannot be assigned to individual spots.',
        GSE278431: 'The animal is the experimental unit. Label support can differ from domain coverage.',
        GSE286129: 'Unassigned and unresolved observations are distinct. No passing pairs does not imply absent signaling.',
        GSE306130: 'Unassigned positions are not a separate biological domain.',
        GSE308952: 'Cell-type estimates are restricted to nerve bundles and cannot be extrapolated to the entire wound.',
        GSE326639: 'Genotype effects cannot be inferred without confirmed animal identities.',
        'E-MTAB-13084': 'Dominant labels summarize the strongest supported author q05 signal. They are not measured cell counts. Sections alone cannot establish a disease effect.',
        'E-MTAB-15458': 'Available sections are descriptive. Missing groups are not negative controls.',
        GSE166948: 'Unresolved labels and unsupported fits do not establish absence of a cell type.',
        GSE167889: 'Mapping and gradient support vary by section. Response-group effects are not established.',
        GSE181297: 'This section describes one case without a matched normal comparison.',
        GSE197023: 'Small sections have limited spatial support. Compare the independent units in each design.',
        GSE202011: 'Replicate sections are grouped by donor. Healthy-group descriptive effects are distinct from paired tests.',
        GSE241124: 'Time points share controls and do not provide independent replication.',
        GSE278169: 'Low support differs from zero signal. Developmental patterns are exploratory.',
        GSE281086: 'The three tissue blocks are not independent group replicates.',
        GSE295061: 'Graph associations and ligand–receptor candidates describe spatial patterns, not causal signaling.',
        GSE310658: 'Supported labels represent a subset of the section and do not establish a treatment effect.',
        GSE320484: 'Paired effects are descriptive. Individual cells do not replace biological replicates.',
        GSE333479: 'The six author scores are not quantitative deconvolution. Screening is limited to the measured panel.',
        GSE166120: 'The ulcer comparison reports descriptive donor effects only.',
        GSE168013: 'Keep the targeted 1K panel separate. Comparisons use distinct donor and region selections.',
        GSE182825: 'Patient assignments are unconfirmed. Do not treat regions as patient replicates.',
        GSE220998: 'Joint compartment analyses with GSE221000 use six paired donors. Count each comparison once.',
        GSE221000: 'The six paired donors in the joint analysis with GSE220998 are shared across the two study entries.',
        GSE294009: 'Only selected regions contribute. Area counts cannot estimate the number of independent cases.',
        GSE319968: 'Each comparison has its own selected regions and matched units.'
    };

    function coverageFacts(scope, areas) {
        if (!scope) return [];
        const rows = [
            ['Original catalog rows', scope.source],
            ['Reviewed matrix rows', scope.current],
            [areas ? 'Recorded area IDs' : 'Map positions', scope.map],
        ];
        if (window.STScope.svgSeparate(scope)) {
            rows.push(['SVG input positions', scope.svg], ['Shared SVG and expression positions', scope.svgOverlap]);
        }
        if (scope.grid != null) rows.push(['32 µm annotation grids', scope.grid]);
        if (scope.study === 'GSE289263') {
            rows.push(['Recovered barcodes before QC', scope.rawRecovery], ['Strict sensitivity subset', scope.strict]);
        }
        if (scope.study === 'S-BIAD2376') {
            rows.push(['Outside tissue', scope.outside], ['Doublets excluded from expression', scope.doublets]);
        }
        return rows;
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

    function studyIntroduction(record, publication, slide, metadata) {
        const box = byId('study-information');
        const references = publication.references || [];
        window.renderStudyOverview(box, {
            title: publication.title || record.study_title || record.study,
            summary: publication.summary || record.study_summary,
            design: publication.design || record.study_design,
            pmids: references.map(reference => reference.pmid).filter(Boolean),
        });

        const supplement = document.querySelector('#study-information + .study-supplement') ||
            element('section', undefined, 'study-supplement');
        supplement.setAttribute('aria-label', 'Study sources and related datasets');
        supplement.replaceChildren();
        box.after(supplement);
        const item = (label, value) => {
            const group = element('div', undefined, 'study-brief__item');
            const entry = element('div', undefined, 'study-brief__value');
            entry.append(value);
            group.append(element('span', label, 'study-brief__label'), entry);
            supplement.append(group);
        };
        const external = (label, url) => {
            const link = element('a', label);
            link.href = url;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            return link;
        };
        const papers = element('div', undefined, 'st-citations');
        for (const reference of references) {
            const line = element('div');
            if (reference.citation) line.append(reference.citation);
            if (reference.doi) line.append(line.childNodes.length ? ' · ' : '',
                external('DOI ' + reference.doi, 'https://doi.org/' + reference.doi));
            if (line.childNodes.length) papers.append(line);
        }
        if (papers.childElementCount) item(papers.childElementCount > 1 ? 'Publications' : 'Publication', papers);

        const source = element('div');
        const repository = record.study.startsWith('GSE') ? 'GEO' :
            record.study.startsWith('E-MTAB-') ? 'ArrayExpress' : 'BioImage Archive';
        source.append(accessionLink(record.study, repository + ' · ' + record.study));
        const access = metadata.get(record.id)?.publicSource?.accession;
        const gsm = [slide?.geo_sample, access, record.sample].find(id => /^GSM\d+$/.test(id || ''));
        if (gsm) source.append(' · This dataset: ', accessionLink(gsm));
        if (record.study === 'S-BIAD2376') {
            source.append(' · ', external('DOI 10.6019/S-BIAD2376', 'https://doi.org/10.6019/S-BIAD2376'),
                ' · ', external('Author sample table', 'https://zenodo.org/records/16795569'));
        }
        if (publication.geoRecords) {
            const total = publication.geoRecords;
            source.append(' · ' + total + ' sample record' + (total === 1 ? '' : 's') + ' in the full GEO series');
        }
        item('Data source', source);

        // The public review index enumerates current objects. Do not count all
        // GSM annotations as independent objects, specimens or participants.
        const matches = [...metadata].filter(([id, row]) => row.reviewed && id.split(':')[1] === record.study)
            .map(([id, row]) => ({id, row, name: id.split(':').slice(2).join(':')}))
            .sort((a, b) => collator.compare(a.name, b.name));
        if (!matches.some(entry => entry.id === record.id)) return;
        const scope = element('div', undefined, 'st-study-scope');
        const count = matches.length;
        const collection = element('a', count + ' spatial dataset' + (count === 1 ? '' : 's'));
        const studyState = new URLSearchParams({study: record.study});
        for (const key of contextKeys) if (current.searchParams.has(key)) studyState.set(key,current.searchParams.get(key));
        const query = address(folder, studyState);
        collection.href = query + '#dataset-preview';
        scope.append(collection);
        if (matches.every(({row}) => ['points', 'areas'].includes(row.map?.kind))) {
            const points = matches.filter(({row}) => row.map.kind === 'points').length;
            if (points) scope.append(' · ' + points + ' with spatial coordinates');
            if (count > points) scope.append(' · ' + (count - points) + ' with area identifiers');
        }
        const conditions = new Map();
        const gsms = new Set();
        for (const {row} of matches) {
            const key = row.publicSource?.condition;
            if (key) conditions.set(key, (conditions.get(key) || 0) + 1);
            if (/^GSM\d+$/.test(row.publicSource?.accession)) gsms.add(row.publicSource.accession);
        }
        if (gsms.size && gsms.size < count && matches.every(({row}) => /^GSM\d+$/.test(row.publicSource?.accession))) {
            scope.append(' · ' + gsms.size + ' distinct GEO sample accessions');
        }
        if (conditions.size > 1 && conditions.size <= 6 &&
            [...conditions.values()].reduce((a, b) => a + b, 0) === count &&
            [...conditions.keys()].every(s => s.length < 56 && !/[\u3400-\u9fff]/.test(s))) {
            scope.append(element('div', [...conditions].map(([key, n]) => key + ' (' + n + ')').join(' · ')));
        }
        scope.append(element('p', 'Counts refer to spatial datasets in MultiSAID. One dataset may combine several specimens, and one specimen may contribute several datasets.', 'st-study-note'));
        if (count > 1) {
            const nav = element('div', undefined, 'st-study-nav');
            const select = element('select');
            select.id = 'st-related-dataset';
            const label = element('label', 'Dataset in this study');
            label.htmlFor = select.id;
            for (const {id, name, row} of matches) {
                const part = row.publicSource?.condition;
                const suffix = part && part.length < 56 && !/[\u3400-\u9fff]/.test(part) ? ' · ' + part : '';
                select.add(new Option(name + suffix, id, false, id === record.id));
            }
            const open = button('Open dataset', () => {
                const next = new URL('details.html', location.href);
                const context = new URLSearchParams(location.search);
                next.searchParams.set('dataset', select.value);
                for (const key of contextKeys) {
                    if (context.get(key)) next.searchParams.set(key, context.get(key));
                }
                for (const id of context.getAll('sample')) next.searchParams.append('sample',id);
                if (context.has('topic')) next.searchParams.set('topic',context.get('topic'));
                next.searchParams.set('return', context.get('return') || query);
                next.hash = 'sample-overview';
                location.assign(next);
            });
            open.disabled = true;
            select.onchange = () => { open.disabled = select.value === record.id; };
            nav.append(label, select, open);
            scope.append(nav);
        }
        item('In MultiSAID', scope);
    }

    // The initial details shell can be too short to reach the requested map.
    // Wait for the map layout. A visitor who has started navigating takes priority.
    function mapArrival() {
        if (current.hash !== '#spatial-map' ||
            performance.getEntriesByType('navigation')[0]?.type === 'back_forward') return null;
        const controller = new AbortController();
        const cancel = () => controller.abort();
        for (const type of ['wheel','pointerdown','touchstart','keydown','hashchange','pagehide']) {
            window.addEventListener(type, cancel, {signal:controller.signal, passive:true, capture:true});
        }
        let scheduled = false;
        function ready() {
            if (scheduled || controller.signal.aborted) return;
            scheduled = true;
            document.fonts.ready.then(() => requestAnimationFrame(() => {
                if (!controller.signal.aborted && location.hash === '#spatial-map') {
                    byId('spatial-map')?.scrollIntoView({block:'start',behavior:'instant'});
                }
                cancel();
            }));
        }
        return {ready,cancel};
    }

    function renderDetail(record, catalog, metadata, arrival) {
        const state = returnState();
        const slide = reviewSlide(catalog, record);
        const sample = recordFields(record, slide, metadata.get(record.id));
        const areas = /geomx/i.test(record.platform);
        const unit = areas ? 'Areas of interest' : 'Analyzed ' + observationUnit(record.platform).toLowerCase();
        const scope = sample.scope;
        const publication = window.SpatialStudyMetadata?.[record.study] || {};
        const reviewed = metadata.get(record.id);
        const species = record.species ? record.species.charAt(0).toUpperCase() + record.species.slice(1) : '';
        const title = species && sample.condition && sample.tissue
            ? `${species} · ${sample.condition} — ${sample.tissue}` : record.label;
        byId('detailId').textContent = record.sample || record.id;
        byId('detailId').title = record.id;
        byId('detailTitle').textContent = title;
        document.title = `${record.label} | MultiSAID Spatial Transcriptomics`;
        byId('detailSubtitle').textContent = publication.title || record.study_title || [species, record.study, record.platform].filter(Boolean).join(' · ');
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
        studyIntroduction(record, publication, slide, metadata);
        const {'Source bytes': bytes, 'Source SHA-256': digest, 'Public visualization': archivedQC, ...metrics} = record.metrics ?? {};
        const identity = [['Sample ID', record.sample || record.id], ['Study ID', accessionLink(record.study)],
            ['Technology', record.platform], [unit, sample.observations]];
        const coverage = [...coverageFacts(scope, areas),
            ['Physical resolution', window.STScope?.physical?.(record.id)],
            ['Annotation reference', window.STScope?.qualification?.(record.id)],
            ['scSAID marker check', window.STReference?.status(record.id)],
            ['scSAID RNA comparison', window.STReference?.matrixStatus(record.id)],
            ['Spatial reference', window.STHistology.stains(record.id).join(' · ') || window.STHistology.unavailable(record.id)]];
        const compact = [...identity, ...coverage,
            ['Stored features', metrics['Stored features']], ['Reference', record.reference],
            ['Archived visualization QC', archivedQC], ['Spatial coordinates', metrics['Spatial coordinates']],
            ['Measurement', metrics['Feature measurement']]];
        if (slide && catalog?.normalization) compact.push(['Normalization', 'log(1 + UMI per 10,000 panel UMIs)']);
        const qcGrid = byId('st-qc-metadata');
        const hasMetric = ([,value]) => value != null && value !== '';
        facts(qcGrid, compact.filter(hasMetric));
        const scopeNote = !scope ? 'The analyzed count could not be verified against the current dataset.'
            : areas ? 'Each area is an observation. Multiple areas may come from the same donor.'
            : scope.study === 'GSE289263' ? 'Expression uses the recovered 100-gene host panel. The original catalog predates barcode recovery.'
            : scope.study === 'S-BIAD2376' ? 'The map excludes positions outside tissue. Expression also excludes doublets, retained in the domain map and region summaries.'
            : scope.study === 'GSE314158' ? 'Expression uses skin cells that passed QC. The original matrix also includes kidney and liver cells.'
            : scope.grid != null ? 'Expression and domains use 8 µm bins. Cell labels and niches use separate 32 µm grids.'
            : scope.source !== scope.expression ? 'Expression uses only positions retained by the tissue and count filters.' : '';
        const guidance = [scopeNote, studyLimits[record.study]].filter(Boolean).join(' ');
        if (guidance) {
            const note = element('p', guidance, 'analysis-note');
            note.classList.add('analysis-panel__body');
            qcGrid.after(note);
        }
        // The reviewed QC receipt has the source measurement scale and medians.
        // Keep catalog fields if the object has no such receipt.
        async function reviewedQC(meta) {
            if (meta?.dataset !== record.id) return;
            const qcOption = meta.options.find(o => o.feature === 'QC');
            if (!qcOption) return;
            const table = await read(reviewPath, {view:'review-table', dataset:record.id, id:qcOption.id, limit:100});
            if (table.dataset !== record.id || table.columns.join(',') !== 'metric,value') return;
            const fields = Object.fromEntries(table.rows);
            function median(key, percent=false) {
                const raw = fields['quantitative_qc / ' + key + ' / median'];
                if (!raw || !Number.isFinite(Number(raw))) return null;
                return Number(raw).toLocaleString('en-US',{maximumFractionDigits:2}) + (percent ? '%' : '');
            }
            const method = fields.normalization_method && window.STReview.english(fields.normalization_method);
            const quality = fields.internal_expression_qc?.replaceAll('_',' ').toLowerCase();
            const q3 = window.STQuality?.records?.[record.id]?.scale === 'area_q3';
            const summary = [...identity, ...coverage,
                [areas ? 'Median nonzero source features' : 'Median detected features', median('detected_features')],
                [q3 ? 'Median processed signal total' : 'Median library total', median('library_total')],
                ['Median mitochondrial fraction', median('mt_percent',true)],
                ['Source QC observations', /^\d+$/.test(fields.eligible_axis_n) ? observationCount(Number(fields.eligible_axis_n)) : null],
                ['Expression QC', quality], ['Archived visualization QC', archivedQC], ['Normalization', method]];
            if (slide && catalog?.normalization) summary.push(['Tissue panel display', compact.at(-1)[1]]);
            const grid = document.createDocumentFragment();
            facts(grid, summary.filter(hasMetric));
            qcGrid.replaceChildren(grid);
        }
        if (window.STReview?.meta) reviewedQC(window.STReview.meta).catch(() => {});
        else document.addEventListener('st:review-ready', e => reviewedQC(e.detail.meta).catch(() => {}), {once:true});
        const qc = [['Dataset key', record.id]];
        if (archivedQC != null) qc.push(['Archived visualization QC', archivedQC]);
        qc.push(...Object.entries(metrics));
        qc.push(['Reference', record.reference]);
        if (slide) qc.push(['Panel', slide.panel], ['Targeted features', slide.targeted_genes], ['Author tissue spots', slide.author_tissue_spots]);
        if (catalog?.normalization && slide) qc.push(['Reviewer normalization', 'log(1 + UMI per 10,000 panel UMIs)']);
        if (reviewed?.publicSource) {
            const {accession, evidence, condition, tissue, site} = reviewed.publicSource;
            qc.push(['Public annotation source', accessionLink(accession)], ['Sample match', evidence],
                ['Reported condition', condition], ['Reported tissue', tissue], ['Anatomic site', site]);
            if (accession === 'S-BIAD2376') {
                const table = element('a', 'Author sample table (Table S1)');
                table.href = 'https://zenodo.org/records/16795569';
                qc.push(['Specimen metadata', table]);
            }
        }
        if (reviewed?.reviewed) {
            qc.push(['Additional annotations', 'Scientific review'],
                ['Review category', reviewed.reviewCondition || reviewed.condition],
                ['Review tissue', reviewed.reviewTissue || reviewed.tissue],
                ['Review condition evidence', reviewed.evidence], ['Review tissue evidence', reviewed.tissueEvidence],
                ['Reviewed observation axis', reviewed.reviewedAxis], ['Axis scope', reviewed.axisScope]);
        }

        const source = [...qc, ['Source bytes', bytes], ['Source SHA-256', digest]].filter(([, value]) => value != null);
        if (source.length) {
            facts(byId('st-source-metadata'), source);
            byId('st-source-details').hidden = false;
        }
        const origin = new URLSearchParams(state);
        origin.set('dataset', record.id);
        origin.set('inventory', '1');
        byId('st-original-inventory').href = address(folder, origin);
        const params = new URLSearchParams({dataset: record.id});
        if (state.size) params.set('return', address(folder, state));
        for (const key of contextKeys) if (current.searchParams.get(key)) params.set(key, current.searchParams.get(key));
        for (const member of current.searchParams.getAll('sample')) params.append('sample',member);
        if (current.searchParams.has('topic')) params.set('topic',current.searchParams.get('topic'));
        const available = slide || reviewed?.map?.kind === 'points';
        if (available) {
            const native = byId('st-native-viewer');
            native.href = `${address(`${folder}molecular.html`, params)}#svg-go`;
            native.hidden = false;
            const architecture = byId('st-sample-map-viewer');
            architecture.href = `${address(`${folder}architecture.html`, params)}#cell-distribution`;
            architecture.hidden = false;
            const roi = byId('st-sample-roi');
            roi.href = `${address(`${folder}regions.html`, params)}#roi-selection`;
            roi.hidden = false;
        }
        byId('st-viewer-status').textContent = window.STTissueIndex[record.id] ? 'Registered reference and measured expression are available.'
            : available ? 'This sample has a reviewed map in native coordinates.'
            : reviewed?.map?.kind === 'areas' ? 'This sample has area identifiers without point coordinates.'
            : 'Feature summaries are available. Map availability could not be confirmed.';
        const map = window.SpatialOverview.open({record, slide, read, address, scope, onMapReady:arrival?.ready}).catch(() => {
            byId('st-sample-map-status').textContent = 'The spatial map could not be loaded. Metadata and available feature summaries remain accessible.';
        });
        for (const tool of record.tools ?? []) {
            if (tool.kind === 'feature' || tool.kind === 'table') byId('st-sample-tools').append(reportTool(record.id, tool));
        }
        byId('st-sample-status').hidden = true;
        byId('detailSections').hidden = false;
        // Also handle area-only records or an unavailable map.
        if (arrival) map.then(arrival.ready);
        if (location.hash && location.hash !== '#sample-overview' && location.hash !== '#spatial-map') {
            const section = byId(location.hash.slice(1));
            section?.scrollIntoView();
        }
    }

    async function details() {
        const arrival = mapArrival();
        const finishLoading = window.MultiSAIDLoading?.start("Loading the spatial dataset…");
        try {
            const status = byId('st-sample-status');
            const ids = current.searchParams.getAll('dataset');
            if (!ids.length) ids.push(...current.searchParams.getAll('id'));
            if (!ids.length) {
                // Use the same public default as the other ST workspaces on a direct visit.
                const initial='human:GSE312129:SSC1';
                ids.push(initial);
                current.searchParams.set('dataset',initial);
                history.replaceState(history.state,'',current);
                document.dispatchEvent(new CustomEvent('multisaid:spatial-slide',{detail:{sample:initial}}));
            }
            const [id] = ids;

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
                renderDetail(record, await reviewPromise, await metadataPromise, arrival);
            } catch (error) {
                status.textContent = error.message;
            }
        } finally {
            if (byId('detailSections').hidden) arrival?.cancel();
            finishLoading?.();
        }
    }

    if (shell?.dataset.stShell === 'cross-study') window.STPublicSamples = Object.freeze({publishedMetadata});
    if (shell?.dataset.stShell === 'browser') browser();
    if (shell?.dataset.stShell === 'details') details();
})();
