(() => {
    'use strict';

    const pageSize = 12;
    const numbers = new Intl.NumberFormat('en-US');
    const assays = {
        CHIP: 'ChIP-seq',
        CUTTAG: 'CUT&Tag',
        CUTRUN: 'CUT&RUN',
    };
    const titleCase = value => value ? value[0].toUpperCase() + value.slice(1) : value;
    const number = value => Number.isFinite(value) ? numbers.format(value) : null;
    const percent = value => Number.isFinite(value) ? `${numbers.format(value)}%` : null;
    const text = value => Array.isArray(value) ? (value.length ? value.join(', ') : null) : value;
    const reviewStatus = gate => gate === 'HOLD' || gate === 'HELD' ? 'Public release on hold' : 'Private evidence';

    const catalogs = {
        atac: {
            collection: 'libraries',
            columns: ['Library', 'Study', 'Species', 'Assembly', 'Retained nuclei'],
            facets: ['Study'],
            action: 'Open accessibility browser',
            actionIcon: 'accessibility-track',
            row(item, catalog) {
                const species = titleCase(catalog.species);
                return {
                    id: item.accession, study: item.study,
                    cells: [item.accession, item.study, species, catalog.assembly, number(item.nuclei)],
                    filters: [item.study],
                    facts: {'Study': item.study, 'Assay': 'Single-cell ATAC-seq', 'Species': species,
                        'Assembly': catalog.assembly, 'Evidence release': catalog.candidate,
                        'Regulatory element registry': catalog.registry},
                    quality: {'Retained nuclei': number(item.nuclei), 'Assigned cCRE insertions': number(item.ccre_insertions),
                        'Broad scSAID calls': number(item.gross_calls), 'Fine scSAID calls': number(item.fine_calls)},
                    status: reviewStatus(),
                };
            },
        },
        spatial: {
            collection: 'slides',
            columns: ['Slide', 'GEO sample', 'Study', 'Platform', 'Retained spots'],
            facets: ['Study', 'Platform'],
            action: 'Open tissue viewer',
            actionIcon: 'tissue-layers',
            row(item) {
                return {
                    id: item.sample, study: item.study,
                    cells: [item.sample, item.geo_sample, item.study, item.platform, number(item.retained_spots)],
                    filters: [item.study, item.platform],
                    facts: {'GEO sample': item.geo_sample, 'Study': item.study, 'Species': titleCase(item.species),
                        'Platform': item.platform, 'Panel': item.panel},
                    quality: {'Retained spots': number(item.retained_spots), 'Author tissue spots': number(item.author_tissue_spots),
                        'Targeted genes': number(item.targeted_genes), 'Detected genes': number(item.detected_genes),
                        'Image dimensions': item.image_width && item.image_height ? `${item.image_width} × ${item.image_height} px` : null},
                    status: reviewStatus(item.public_visualization),
                };
            },
        },
        wgbs: {
            collection: 'libraries',
            columns: ['Library', 'Study', 'Assembly', 'Processing profiles'],
            facets: ['Processing profile'],
            action: 'Open methylation browser',
            actionIcon: 'methylation-track',
            row(item, catalog) {
                const profiles = item.profiles.map(profile => profile.id);
                return {
                    id: item.sample, study: catalog.study,
                    cells: [item.sample, catalog.study, catalog.assembly, number(profiles.length)],
                    filters: [profiles],
                    facts: {'Study': catalog.study, 'Assay': 'Whole-genome bisulfite sequencing', 'Assembly': catalog.assembly,
                        'Processing profiles': text(profiles), 'Bin width (bp)': number(catalog.bin_width)},
                    quality: {'Minimum CpG coverage (calls)': number(catalog.minimum_depth),
                        'CpGs meeting minimum coverage': text(item.profiles.map(profile =>
                            `${profile.id}: ${number(profile.sites_at_minimum_depth)}`))},
                    status: reviewStatus(catalog.public_status),
                };
            },
        },
        mirna: {
            collection: 'libraries',
            columns: ['Run', 'GEO sample', 'Specimen', 'Preservation', 'Mature yield'],
            facets: ['Specimen', 'Preservation', 'Yield review'],
            action: 'Open mature miRNA expression',
            actionIcon: 'expression-bars',
            row(item, catalog) {
                const yieldStatus = {
                    below_threshold: 'Below review threshold',
                    clears_threshold: 'Meets review threshold',
                }[item.mature_yield_review];
                return {
                    id: item.run, study: catalog.study,
                    cells: [item.run, item.geo_sample, item.specimen, item.preservation, percent(item.broad_mature_yield_pct)],
                    filters: [item.specimen, item.preservation, yieldStatus],
                    facts: {'GEO sample': item.geo_sample, 'Study': catalog.study, 'Author sample code': item.sample,
                        'Specimen': item.specimen, 'Preservation': item.preservation,
                        'Matched specimen group': item.matched_group, 'Evidence release': catalog.evidence_release},
                    quality: {'Broad mature yield': percent(item.broad_mature_yield_pct),
                        'Exact-canonical mature yield': percent(item.canonical_yield_pct),
                        'Exact-canonical reads': number(item.canonical_reads),
                        'Detected mature features': number(item.detected_features),
                        'Mature yield review': yieldStatus},
                    status: reviewStatus(item.public_visualization),
                };
            },
        },
        chromatin: {
            collection: 'experiments',
            columns: ['Source libraries', 'Study', 'Species', 'Assay', 'Target', 'Assembly'],
            facets: ['Species', 'Assay', 'Target'],
            action: 'Open peak browser',
            actionIcon: 'peak-track',
            row(item, catalog) {
                const species = titleCase(item.species);
                const protocol = assays[item.assay] || item.assay;
                const [firstLibrary, ...otherLibraries] = item.replicates;
                const sourceLibraries = otherLibraries.length
                    ? `${firstLibrary} + ${otherLibraries.length}`
                    : firstLibrary;
                return {
                    id: item.id, study: item.study, title: `${item.target} · ${protocol}`,
                    cells: [sourceLibraries, item.study, species, protocol, item.target, item.assembly],
                    filters: [species, protocol, item.target],
                    facts: {'Study': item.study, 'Assay': protocol, 'Species': species, 'Assembly': item.assembly,
                        'Target': item.target, 'Target class': item.target_class, 'Source libraries': text(item.replicates),
                        'Peak archive': catalog.archive, 'Experiment ID': item.id},
                    quality: {'Archived peak count': number(item.peaks), 'Peak type': item.peak_type,
                        'Processing method': item.method, 'Control policy': item.control_policy,
                        'Matched input': item.matched_input?.input,
                        'Same-library control comparisons': number(item.control_comparisons?.length)},
                    status: reviewStatus(catalog.summary.public_status),
                };
            },
        },
    };

    function element(tag, value = '', className = '') {
        const node = document.createElement(tag);
        if (value !== null && value !== undefined) node.textContent = value;
        if (className) node.className = className;
        return node;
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

    function isDefined(value) {
        return value !== null && value !== undefined && value !== '';
    }

    function factsCard(title, values) {
        const card = element('section', '', 'dataset-facts-card');
        card.append(element('h4', title));
        const data = element('dl', '', 'dataset-facts');
        for (const [key, value] of Object.entries(values)) {
            const item = element('div');
            item.append(element('dt', key), element('dd', isDefined(value) ? value : 'Unavailable'));
            data.append(item);
        }
        card.append(data);
        return card;
    }

    function showDetails(details, row, assay, {action, actionIcon}, onClose) {
        const heading = element('h3', row.title || row.id);
        heading.id = details.getAttribute('aria-labelledby');
        heading.tabIndex = -1;
        const header = element('div', '', 'dataset-detail-header');
        const close = element('button', 'Close details', 'dataset-close');
        close.type = 'button';
        close.addEventListener('click', onClose);
        header.append(heading, close);
        const source = element('div', '', 'dataset-detail-actions');
        const browser = element('a', action, 'dataset-review-link primary');
        browser.prepend(conceptIcon(actionIcon));
        browser.href = `/review/${assay}/?${new URLSearchParams({dataset: row.id})}`;
        source.append(browser);
        if (/^GSE\d+$/.test(row.study)) {
            const study = element('a', 'Study in GEO');
            study.href = `https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=${encodeURIComponent(row.study)}`;
            source.append(study);
        }
        const cards = element('div', '', 'dataset-detail-grid');
        cards.append(factsCard('Dataset information', row.facts), factsCard('Quality and evidence', row.quality));
        details.replaceChildren(header, element('p', row.status, 'dataset-release-status'), cards, source);
        details.hidden = false;
        heading.focus();
    }

    function filterControl(id, name, options) {
        const field = element('div', '', 'dataset-filter');
        const label = element('label', name);
        const select = element('select');
        label.htmlFor = id;
        select.id = id;
        const all = element('option', 'All');
        all.value = '';
        select.append(all);
        for (const value of options) {
            const option = element('option', value);
            option.value = value;
            select.append(option);
        }
        field.append(label, select);
        return {field, select};
    }

    function renderBrowser(root, assay, schema, rows, status) {
        const form = element('form', '', 'dataset-filters');
        form.setAttribute('aria-label', 'Filter datasets');
        const queryLabel = element('label', '', 'dataset-filter dataset-search');
        const query = element('input');
        query.type = 'search';
        query.placeholder = 'Accession, study or sample';
        query.maxLength = 128;
        queryLabel.append(element('span', 'Search datasets'), query);
        form.append(queryLabel);
        const filters = schema.facets.map((facet, index) => {
            const values = [...new Set(rows.flatMap(row => row.filters[index]).filter(isDefined))];
            values.sort((a, b) => a.localeCompare(b, undefined, {numeric: true}));
            const filter = filterControl(`${assay}-dataset-filter-${index}`, facet, values);
            form.append(filter.field);
            return filter.select;
        });
        const reset = element('button', 'Reset', 'dataset-reset');
        reset.type = 'reset';
        form.append(reset);

        const tableWrap = element('div', '', 'dataset-table-wrap');
        tableWrap.tabIndex = 0;
        tableWrap.setAttribute('role', 'region');
        tableWrap.setAttribute('aria-label', 'Dataset table');
        const table = element('table', '', 'dataset-table');
        const head = table.createTHead().insertRow();
        for (const label of [...schema.columns, 'Details']) {
            const cell = element('th', label);
            cell.scope = 'col';
            head.append(cell);
        }
        const tbody = table.createTBody();
        tableWrap.append(table);

        const pager = element('nav', '', 'dataset-pagination');
        pager.setAttribute('aria-label', 'Dataset pages');
        const previous = element('button', 'Previous', 'dataset-previous');
        const next = element('button', 'Next', 'dataset-next');
        previous.type = 'button';
        next.type = 'button';
        const indicator = element('span', '', 'dataset-page-label');
        pager.append(previous, indicator, next);

        const details = element('section', '', 'dataset-detail');
        details.id = `${assay}-dataset-detail`;
        details.setAttribute('aria-labelledby', `${assay}-dataset-heading`);
        details.hidden = true;
        root.append(form, tableWrap, pager, details);

        let page = 0;
        let selected = null;
        function update() {
            const terms = query.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
            const matched = rows.filter(row => terms.every(term => row.search.includes(term))
                && filters.every((select, i) => !select.value || [row.filters[i]].flat().includes(select.value)));
            const start = page * pageSize;
            const visible = matched.slice(start, start + pageSize);
            status.textContent = matched.length === rows.length
                ? `${numbers.format(rows.length)} datasets in this candidate`
                : `${numbers.format(matched.length)} of ${numbers.format(rows.length)} datasets match`;
            indicator.textContent = matched.length ? `${start + 1}–${start + visible.length} of ${matched.length}` : '0 results';
            previous.disabled = !page;
            next.disabled = start + pageSize >= matched.length;
            if (selected && !visible.includes(selected)) {
                details.hidden = true;
                selected = null;
            }
            tbody.replaceChildren();
            if (!visible.length) {
                const message = tbody.insertRow().insertCell();
                message.colSpan = schema.columns.length + 1;
                message.textContent = 'No datasets match these filters.';
            }
            for (const row of visible) {
                const line = tbody.insertRow();
                line.dataset.datasetId = row.id;
                for (const [index, value] of row.cells.entries()) {
                    const cell = element(index ? 'td' : 'th', isDefined(value) ? value : 'Unavailable');
                    cell.dataset.label = schema.columns[index];
                    if (!index) cell.scope = 'row';
                    line.append(cell);
                }
                const button = element('button', 'Details', 'dataset-details-button');
                button.type = 'button';
                button.setAttribute('aria-label', `Details for ${row.id}`);
                button.setAttribute('aria-controls', details.id);
                button.setAttribute('aria-expanded', String(selected === row));
                button.addEventListener('click', () => {
                    for (const control of tbody.querySelectorAll('.dataset-details-button')) {
                        control.setAttribute('aria-expanded', 'false');
                    }
                    if (selected === row) {
                        selected = null;
                        details.hidden = true;
                        return;
                    }
                    selected = row;
                    button.setAttribute('aria-expanded', 'true');
                    showDetails(details, row, assay, schema, () => {
                        const active = tbody.querySelector('.dataset-details-button[aria-expanded="true"]');
                        selected = null;
                        details.hidden = true;
                        if (active) {
                            active.setAttribute('aria-expanded', 'false');
                            active.focus();
                        }
                    });
                });
                line.insertCell().append(button);
            }
        }

        function firstPage() {
            page = 0;
            update();
        }
        query.addEventListener('input', firstPage);
        for (const filter of filters) filter.addEventListener('change', firstPage);
        form.addEventListener('submit', event => event.preventDefault());
        form.addEventListener('reset', event => {
            event.preventDefault();
            query.value = '';
            for (const filter of filters) filter.value = '';
            firstPage();
        });
        previous.addEventListener('click', () => { page -= 1; update(); });
        next.addEventListener('click', () => { page += 1; update(); });
        update();
    }

    async function start(container) {
        const assay = container.dataset.datasetBrowser;
        const schema = Object.hasOwn(catalogs, assay) ? catalogs[assay] : null;
        if (!schema) return;
        const root = element('div', '', 'dataset-catalog');
        const status = element('p', 'Loading dataset catalog…', 'dataset-count');
        status.setAttribute('role', 'status');
        root.setAttribute('aria-busy', 'true');
        root.append(status);
        container.append(root);
        try {
            const response = await fetch(`/api/review/${assay}/catalog`, {headers: {Accept: 'application/json'}});
            if (!response.ok) throw new Error('Dataset catalog is unavailable.');
            const catalog = await response.json();
            const ids = new Set();
            const rows = catalog[schema.collection].map(item => {
                const row = schema.row(item, catalog);
                if (typeof row.id !== 'string' || !row.id || ids.has(row.id)) throw new Error('Invalid dataset identity.');
                ids.add(row.id);
                row.search = [...row.cells, ...Object.values(row.facts), ...Object.values(row.quality)]
                    .filter(isDefined).join(' ').toLowerCase();
                return row;
            });
            if (!rows.length) {
                status.textContent = 'No datasets are available in this private catalog.';
                return;
            }
            renderBrowser(root, assay, schema, rows, status);
        } catch {
            status.textContent = 'This dataset catalog is unavailable. Reload the page to try again.';
        } finally {
            root.removeAttribute('aria-busy');
        }
    }

    for (const container of document.querySelectorAll('[data-dataset-browser]')) start(container);
})();
