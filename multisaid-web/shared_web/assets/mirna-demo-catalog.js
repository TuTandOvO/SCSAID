'use strict';

function renderAssayCatalog({host, records, title, description, columns, facets, secondaryFacets,
    defaultSort, unit, searchText, signal, formatCell}) {
    const url = new URL(location.href);
    const isMirna = host.matches('[data-mirna-catalog]');
    host.classList.add('assay-demo-catalog');
    host.innerHTML = `
        <section class="page-hero"><div class="page-hero__inner">
            <span class="page-hero__eyebrow">Data Explorer</span>
            <h1 class="page-hero__title"></h1>
            <p class="page-hero__description"></p>
        </div></section>
        <div class="browse-content"><section class="table-card" aria-labelledby="preview-title">
            <header class="table-card__header">
                <h2 class="table-card__title" id="preview-title">Dataset Preview</h2>
                <a class="btn btn--primary" id="view-selected" aria-disabled="true">View Dataset Details</a>
            </header>
            <form class="filter-bar" aria-label="Filter processed datasets">
                <label class="filter-group catalog-search" hidden><span class="filter-group__label">Search datasets</span>
                    <input class="filter-group__select" id="inventory-search" type="search" maxlength="128" placeholder="Dataset, study or sample">
                </label>
                <div class="filter-bar__actions"><button class="filter-bar__btn filter-bar__btn--clear" type="reset">Clear Filters</button></div>
            </form>
            <div class="data-table-wrapper"><table class="browse-table" aria-labelledby="preview-title">
                <thead><tr></tr></thead><tbody></tbody>
            </table></div>
            <p class="catalog-status" role="status" aria-live="polite"></p>
            <footer class="table-card__footer"><nav class="pagination" aria-label="Dataset pages">
                <button class="pagination__btn" id="previous" type="button">‹ Previous</button>
                <form class="pagination__input-group browser-page-form">
                    <label class="pagination__label" for="page-number">Page</label>
                    <input class="pagination__input" id="page-number" type="number" min="1" required>
                    <span class="pagination__label" id="page-total"></span><button class="pagination__btn">Go</button>
                </form>
                <button class="pagination__btn" id="next" type="button">Next ›</button>
            </nav></footer>
        </section></div>`;

    const find = selector => host.querySelector(selector);
    const status = find('.catalog-status');
    find('.page-hero__title').textContent = title;
    const intro = find('.page-hero__description');
    intro.textContent = description;
    if (isMirna) {
        intro.append(make('br', 'mr-intro-break'), ' by species, condition and tissue.');
        const index = make('a', 'mr-study-entry', 'Study index');
        index.href = '/assays/mirna/?tab=studies';
        const actions = make('div', 'mr-browser-actions');
        find('.table-card__header').append(actions);
        actions.append(index,find('#view-selected'));
    }
    if (!records.length) {
        find('.filter-bar').hidden = true;
        find('.data-table-wrapper').hidden = true;
        find('.table-card__footer').hidden = true;
        status.textContent = 'The sample catalog could not be loaded. ';
        const retry = document.createElement('button');
        retry.textContent = 'Retry';
        retry.addEventListener('click', () => location.reload());
        status.append(retry);
        return;
    }

    const collator = new Intl.Collator('en', {numeric: true, sensitivity: 'base'});
    const filters = {};
    const missing = 'Not reported';
    const rowsPerPage = 10;
    const selected = new Set();
    const params = url.searchParams;
    const initialSort = params.get('sort');
    let sortKey = Object.hasOwn(columns, initialSort) ? initialSort : defaultSort;
    let direction = params.get('order') === 'desc' ? -1 : 1;
    // Older shared inventory links counted records rather than pages.
    const offset = Number(params.get('offset'));
    const oldPage = Number.isSafeInteger(offset) && offset >= 0 ? Math.floor(offset / rowsPerPage) + 1 : 1;
    let page = params.has('page') ? Math.max(1, Number.parseInt(params.get('page'), 10) || 1) : oldPage;
    const search = find('#inventory-search');
    search.value = (params.get('q') || '').slice(0, 128);
    search.parentElement.hidden = !isMirna && !search.value;

    function labelFor(key, value) {
        if (Array.isArray(value)) return value.length ? value.join(' · ') : missing;
        if (!value) return missing;
        return key === 'species' ? value.charAt(0).toUpperCase() + value.slice(1) : value;
    }

    function make(tag, className, text) {
        const element = document.createElement(tag);
        if (className) element.className = className;
        if (text !== undefined) element.textContent = text;
        return element;
    }

    const filterForm = find('.filter-bar');
    const actions = find('.filter-bar__actions');
    function facetValues(record, key) {
        const raw = record[key];
        if (Array.isArray(raw)) return raw.length ? raw : [missing];
        return [raw || missing];
    }
    for (const [key, plural] of Object.entries(facets)) {
        const label = make('label', 'filter-group');
        const field = make('select', 'filter-group__select');
        field.name = key;
        field.id = 'inventory-' + key;
        field.add(new Option('All ' + plural, ''));
        const options = new Map();
        for (const record of records) {
            for (const raw of facetValues(record, key)) {
                const normalized = raw.trim().toLowerCase();
                if (!options.has(normalized)) options.set(normalized, raw);
            }
        }
        for (const raw of [...options.values()].sort(collator.compare)) {
            field.add(new Option(labelFor(key, raw), raw));
        }
        const saved = options.get(params.get(key)?.trim().toLowerCase());
        if (saved) field.value = saved;
        if (secondaryFacets.includes(key)) {
            label.classList.add('catalog-extra-filter');
            label.hidden = !field.value && !search.value;
        }
        const caption = make('span', 'filter-group__label', key === 'study' ? 'Study' : columns[key]);
        caption.id = field.id + '-label';
        field.setAttribute('aria-labelledby', caption.id);
        label.append(caption, field);
        filterForm.insertBefore(label, actions);
        filters[key] = field;
    }

    // Match the spatial browser: keep three primary facets in view and move
    // the disclosure next to the main filters while expanded.
    if (isMirna) {
        filterForm.id = 'mr-dataset-filters';
        const extra = make('details', 'mr-extra-filters');
        extra.id = 'mr-extra-filters';
        const controls = make('div', 'filter-bar');
        extra.append(make('summary', '', 'Search and additional filters'), controls);
        search.placeholder = 'Sample or study';
        search.name = 'q';
        for (const field of [search, filters.study, filters.platform]) {
            field.setAttribute('form', filterForm.id);
            controls.append(field.parentElement);
            if (field.value) extra.open = true;
        }
        controls.addEventListener('change', event => {
            if (event.target !== search) applyFilters();
        });
        const opener = document.querySelector('#inventory-find-dataset');
        opener?.setAttribute('aria-controls', extra.id);
        const position = () => {
            if (extra.open) {
                if (filterForm.nextElementSibling !== extra) filterForm.after(extra);
            } else {
                find('.table-card').append(extra);
            }
            opener?.setAttribute('aria-expanded', String(extra.open));
        };
        position();
        extra.addEventListener('toggle', () => {
            const focused = extra.contains(document.activeElement) && document.activeElement;
            position();
            if (focused) focused.focus({preventScroll: true});
            if (extra.open) extra.scrollIntoView({block: 'nearest'});
        });
        opener?.addEventListener('click', () => {
            extra.open = true;
            position();
            search.focus();
        }, {signal});
        const count = make('span', 'mr-records');
        count.append(make('span', 'mr-total'), ' samples from ' + new Set(records.map(r => r.study)).size + ' studies');
        find('.pagination').after(count);
    }

    const selectedLink = find('#view-selected');
    const header = find('thead tr');
    const selectAll = make('input');
    selectAll.type = 'checkbox';
    selectAll.setAttribute('aria-label', 'Select all datasets on this page');
    header.append(make('th'));
    header.firstElementChild.append(selectAll);
    const sorts = {};
    for (const [key, label] of Object.entries(columns)) {
        const th = make('th');
        th.scope = 'col';
        const sort = make('button', 'sort-link', label);
        sort.type = 'button';
        sort.append(make('span', 'sort-arrow'));
        sort.addEventListener('click', () => {
            direction = key === sortKey ? -direction : 1;
            sortKey = key;
            page = 1;
            render();
        });
        th.append(sort);
        header.append(th);
        sorts[key] = th;
    }
    const details = make('th', '', 'Details');
    details.scope = 'col';
    header.append(details);

    function hrefFor(id) {
        const target = new URL(location.href);
        target.searchParams.set('dataset', id);
        target.hash = '';
        return target.pathname + target.search;
    }

    function saveQuery() {
        const next = new URL(location.href);
        const values = Object.fromEntries(Object.entries(filters).map(([key, input]) => [key, input.value]));
        Object.assign(values, {page: page > 1 ? page : '', q: search.value.trim(), offset: '',
            sort: sortKey === defaultSort ? '' : sortKey, order: direction < 0 ? 'desc' : ''});
        for (const [key, value] of Object.entries(values)) {
            if (value) next.searchParams.set(key, value);
            else next.searchParams.delete(key);
        }
        if (next.href !== location.href) history.replaceState(null, '', next);
    }

    function render() {
        const needle = search.value.trim().toLowerCase();
        const matches = records.filter(record => {
            if (needle && !searchText(record).toLowerCase().includes(needle)) return false;
            return Object.entries(filters).every(([key, input]) =>
                !input.value || facetValues(record, key).some(value => value.trim().toLowerCase() === input.value.trim().toLowerCase()));
        });
        matches.sort((a, b) => direction * collator.compare(a[sortKey] || '', b[sortKey] || '') ||
            collator.compare(a.id, b.id));
        const pages = Math.max(1, Math.ceil(matches.length / rowsPerPage));
        page = Math.max(1, Math.min(page, pages));
        saveQuery();
        const visible = matches.slice((page - 1) * rowsPerPage, page * rowsPerPage);
        const syncSelection = () => {
            const count = visible.filter(row => selected.has(row.id)).length;
            selectAll.disabled = !visible.length;
            selectAll.checked = visible.length > 0 && count === visible.length;
            selectAll.indeterminate = count > 0 && count < visible.length;
            const active = selected.size === 1;
            selectedLink.setAttribute('aria-disabled', String(!active));
            if (active) selectedLink.href = hrefFor(selected.values().next().value);
            else selectedLink.removeAttribute('href');
            selectedLink.title = active ? 'Open selected dataset' : 'Select one dataset to open its details';
        };
        selectAll.onchange = () => {
            for (const record of visible) {
                if (selectAll.checked) selected.add(record.id);
                else selected.delete(record.id);
            }
            render();
        };
        syncSelection();

        const body = find('tbody');
        body.replaceChildren();
        for (const record of visible) {
            const tr = body.insertRow();
            const check = make('input');
            check.type = 'checkbox';
            check.checked = selected.has(record.id);
            check.setAttribute('aria-label', 'Select dataset ' + record.id);
            tr.classList.toggle('selected-row', check.checked);
            check.onchange = () => {
                if (check.checked) selected.add(record.id);
                else selected.delete(record.id);
                tr.classList.toggle('selected-row', check.checked);
                syncSelection();
            };
            const selectionCell = tr.insertCell();
            selectionCell.dataset.label = 'Select';
            selectionCell.append(check);
            for (const [key, title] of Object.entries(columns)) {
                const td = tr.insertCell();
                td.dataset.label = title;
                if (key === 'species') td.append(make('span', 'species-badge species-badge--' + record.species,
                    labelFor(key, record.species)));
                else if (key === 'study' && isMirna) {
                    const studyLink = make('a', 'mr-study-link', record.study);
                    const args = new URLSearchParams({tab:'expression',study:record.study,
                        browse:new URLSearchParams(location.search).toString()});
                    studyLink.href = '/assays/mirna/?' + args + '#study-expression';
                    studyLink.title = 'Open study expression and quality control';
                    td.append(studyLink);
                } else {
                    if (key === defaultSort) td.className = 'cell-id';
                    td.textContent = formatCell?.(record, key) ?? labelFor(key, record[key]);
                }
            }
            const link = make('a', 'cell-link', 'View');
            link.href = hrefFor(record.id);
            link.setAttribute('aria-label', 'View details for ' + record.id);
            link.insertAdjacentHTML('beforeend',
                '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14m-7-7 7 7-7 7"></path></svg>');
            const action = tr.insertCell();
            action.dataset.label = 'Details';
            action.append(link);
        }
        if (!visible.length) {
            const empty = body.insertRow().insertCell();
            empty.className = 'empty-results';
            empty.colSpan = header.cells.length;
            empty.textContent = 'No datasets match these filters.';
        }
        for (const [key, th] of Object.entries(sorts)) {
            const sorted = key === sortKey;
            th.setAttribute('aria-sort', sorted ? direction > 0 ? 'ascending' : 'descending' : 'none');
            th.querySelector('.sort-arrow').textContent = sorted ? direction > 0 ? '▲' : '▼' : '';
        }
        find('#page-number').value = page;
        find('#page-number').max = pages;
        find('#page-total').textContent = 'of ' + pages;
        find('#previous').disabled = page === 1;
        find('#next').disabled = page === pages;
        if (isMirna) {
            find('.mr-total').textContent = matches.length.toLocaleString('en-US') + ' of ' + records.length.toLocaleString('en-US');
            const studyLink = new URL('/assays/mirna/?tab=studies', location.origin);
            studyLink.searchParams.set('browse', new URLSearchParams(location.search).toString());
            if (filters.study.value) studyLink.searchParams.set('search', filters.study.value);
            find('.mr-study-entry').href = studyLink;
        }
        status.classList.add('visually-hidden');
        status.textContent = `${matches.length} ${unit}. Page ${page} of ${pages}.`;
    }

    find('#previous').onclick = () => { page--; render(); };
    find('#next').onclick = () => { page++; render(); };
    find('.browser-page-form').onsubmit = event => {
        event.preventDefault();
        page = Number(find('#page-number').value) || 1;
        render();
    };
    function applyFilters() {
        page = 1;
        selected.clear();
        render();
    }
    // Search already filters on input. Rebuilding rows on blur cancels the pending View click.
    filterForm.onchange = event => { if (event.target !== search) applyFilters(); };
    filterForm.onsubmit = event => { event.preventDefault(); applyFilters(); };
    search.oninput = applyFilters;
    filterForm.onreset = event => {
        event.preventDefault();
        for (const input of Object.values(filters)) input.value = '';
        search.value = '';
        applyFilters();
    };
    if (!isMirna) document.querySelector('#inventory-find-dataset')?.addEventListener('click', () => {
        search.parentElement.hidden = false;
        host.querySelectorAll('.catalog-extra-filter').forEach(label => { label.hidden = false; });
        search.focus();
    });
    render();
}

window.mountMirnaCatalog = function (host, signal) {
    const records = Object.values(window.MultiSAIDMirnaMetadata?.samples || {});
    renderAssayCatalog({
        host, signal,
        records,
        title: 'Browse microRNA Datasets',
        description: 'Browse microRNA datasets from skin and appendage tissues',
        columns: {id: 'Dataset ID', study: 'Study ID', species: 'Species',
            platform: 'Technology', condition: 'Condition', tissue: 'Tissue'},
        facets: {species: 'Species', condition: 'Conditions', tissue: 'Tissues', study: 'Studies', platform: 'Platforms'},
        secondaryFacets: [],
        defaultSort: 'id',
        unit: 'samples',
        searchText: record => [record.id, record.label, record.sample, record.study, record.condition, record.tissue].join(' '),
    });
};
