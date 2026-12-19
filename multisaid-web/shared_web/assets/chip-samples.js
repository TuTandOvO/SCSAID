(() => {
    'use strict';

    const root = document.querySelector('[data-chip-browser]');
    if (!root) return;

    const url = new URL(location.href);
    // Keep dataset selection and catalog filters when opening retired bookmarks.
    const retiredPanel = /^#(chromhmm|state-agreement)$/.test(url.hash);
    if (retiredPanel || url.searchParams.get('analysis') === 'local') {
        if (retiredPanel) url.hash = '';
        if (url.searchParams.get('analysis') === 'local') url.searchParams.delete('analysis');
        url.searchParams.delete('fit');
        history.replaceState(history.state, '', url);
    }
    // The production build injects this link only when the overlap service is enabled.
    const overlap = root.previousElementSibling?.querySelector('a[href="/assays/chromatin/overlap/"]');
    function placeOverlap(parent) {
        if (!overlap || !parent) return;
        const previous = overlap.parentElement;
        overlap.classList.add('chip-overlap-link');
        parent.append(overlap);
        if (previous?.matches('p.wrap') && !previous.textContent.trim()) previous.remove();
    }
    const controller = new AbortController();
    const {signal} = controller;
    window.addEventListener('pagehide', event => { if (!event.persisted) controller.abort(); });
    const assayNames = {CHIP: 'ChIP-seq', CUTTAG: 'CUT&Tag', CUTRUN: 'CUT&RUN'};
    const sectionsInfo = [
        ['overview', 'Overview', 'specimen-card'],
        ['genome', 'Genome Browser', 'peak-track'],
        ['landscape', 'Histone Signal Landscape', 'accessibility-track'],
        ['matrix', 'Signal Matrix', 'cell-signals'],
        ['regions', 'Histone Peaks & Annotation', 'tagged-nucleosome'],
        ['differential', 'Differential Regions', 'differential-bars'],
        ['genes', 'Gene-associated Histone Signals', 'regulatory-element'],
        ['enrichment', 'Motif Enrichment', 'pathway-enrichment'],
    ];
    const number = new Intl.NumberFormat('en-US');
    const percent = new Intl.NumberFormat('en-US', {maximumFractionDigits: 2});

    function el(tag, value, className) {
        const item = document.createElement(tag);
        if (value !== null && value !== undefined) item.textContent = value;
        if (className) item.className = className;
        return item;
    }

    function link(label, href) {
        const a = el('a', label);
        a.href = href;
        return a;
    }

    function geo(id) {
        return link(id, 'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=' + encodeURIComponent(id));
    }

    function factList(items, className) {
        const dl = el('dl', null, className);
        for (const [name, value] of items) {
            const row = el('div');
            const data = el('dd');
            data.append(value ?? 'Not reported');
            row.append(el('dt', name), data);
            dl.append(row);
        }
        return dl;
    }

    function speciesName(raw) {
        return raw === 'human' ? 'Human' : raw === 'mouse' ? 'Mouse' : raw;
    }

    // Retry an interrupted read once. Never retry a rejected accession, a
    // rate limit, malformed JSON or a scientific consistency check.
    async function json(path) {
        const get = () => fetch(path, {headers: {Accept: 'application/json'}, signal});
        let response;
        try {
            response = await get();
        } catch (error) {
            if (signal.aborted || !(error instanceof TypeError)) throw error;
        }
        if (!response || ([408, 502, 503, 504].includes(response.status) && !response.headers.has('Retry-After'))) {
            await new Promise(resolve => setTimeout(resolve, 950));
            signal.throwIfAborted();
            response = await get();
        }
        if (!response.ok) throw new Error('The archive could not serve this request.');
        return response.json();
    }

    function backUrl(from = url) {
        const next = new URL(url.pathname, url.origin);
        for (const key of ['species', 'study', 'platform', 'assay', 'target', 'condition', 'tissue', 'q', 'page', 'offset', 'sort', 'order']) {
            if (from.searchParams.has(key)) next.searchParams.set(key, from.searchParams.get(key));
        }
        return next.pathname + next.search;
    }

    function matchesLibraries(ids, libraries) {
        return Array.isArray(ids) && ids.length === libraries.length &&
            new Set(ids).size === ids.length && libraries.every(gsm => ids.includes(gsm));
    }

    const curationIndex = () => json('/assets/epigenomics-metadata-json.txt').catch(() => null);
    function metadataDownload() {
        const a = link('Download ATAC and Histone metadata (TSV)', '/assets/epigenomics-metadata-tsv.txt?v=20261219-evidence');
        a.download = 'epigenomics-metadata.tsv';
        return a;
    }

    function curatedExperiment(index, experiment) {
        const row = index?.chromatin?.[experiment.id];
        if (!row || row.study !== experiment.study || row.species !== experiment.species ||
            row.assay !== assayNames[experiment.assay] || row.target !== experiment.target ||
            !matchesLibraries(row.members, experiment.replicates) ||
            !matchesLibraries(Object.keys(row.libraries || {}), experiment.replicates) ||
            row.members.some(gsm => !row.libraries[gsm]) ||
            ![row.condition, row.tissue].every(values =>
                Array.isArray(values) && values.every(value => typeof value === 'string'))) return null;
        return row;
    }

    // These five archived IDs retain their submitted names. The protocol describes
    // the reagent, but does not map individual library files to that reagent.
    function markConflict(experiment) {
        if (experiment.study !== 'GSE226425' || experiment.target !== 'H3K4me3' ||
            !experiment.replicates.some(id => /^GSM707476[2-6]$/.test(id))) return null;
        return {
            label: 'Unresolved mark · H3K4me3 title · H3K27me3 antibody',
            antibody: 'anti-H3K27me3', catalog: 'MA5-11198',
            methods: 'https://pmc-oa-opendata.s3.amazonaws.com/PMC10710069.1/pnas.2315096120.sapp.pdf#page=8',
        };
    }

    function markEvidence(conflict, gsm) {
        const p = el('p', null, 'mi-field-source');
        p.id = 'mark-evidence';
        p.append('The ', geo(gsm), ' title and the ',
            link('published results', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC10710069/#fig07'),
            ' report H3K4me3. The GEO antibody field and ',
            link('CUT&RUN protocol (PDF, p. 8)', conflict.methods),
            ' specify H3K27me3. The protocol lists ',
            link('Invitrogen ' + conflict.catalog, 'https://www.thermofisher.com/antibody/product/H3K27me3-Antibody-clone-G-299-10-Monoclonal/MA5-11198'),
            ' without mapping the antibody to individual libraries. We retain the original exploratory results for ',
            'GSM7074762–GSM7074766 and exclude these libraries from mark comparisons. ',
            'Do not attribute their signal to either mark.');
        return p;
    }

    function targetLabel(experiment, curated) {
        return curated?.mark === null ? experiment.target + ' (conflicting records)' : experiment.target;
    }

    function loadCatalog() {
        return json('/api/review/chromatin/catalog').then(data => {
            const entries = data.experiments;
            if (!Array.isArray(entries) || entries.length === 0 || data.summary?.experiments !== entries.length ||
                new Set(entries.map(item => item.id)).size !== entries.length) throw new Error('Incomplete archive catalog.');
            return data;
        });
    }

    function showError(message, back, retryAction) {
        const panel = el('div', null, 'chip-status');
        const text = el('p', message);
        text.setAttribute('role', 'status');
        const retry = el('button', 'Retry');
        retry.type = 'button';
        if (retryAction) retry.addEventListener('click', retryAction);
        panel.append(text);
        if (retryAction) panel.append(retry);
        if (back) panel.append(link('Return to Sample Browser', backUrl()));
        root.replaceChildren(panel);
    }

    async function browse() {
        const finishLoading = window.MultiSAIDLoading?.start("Loading chromatin datasets…");
        try {
            const [catalog, metadata, index] = await Promise.all([
                loadCatalog(), json('/assets/chip-evidence/catalog.json').catch(() => null), curationIndex(),
            ]);
            const records = catalog.experiments.map(exp => {
                const candidate = metadata?.experiments?.[exp.id];
                const meta = candidate && candidate.study === exp.study && candidate.assembly === exp.assembly &&
                    candidate.target === exp.target && candidate.assay === exp.assay && candidate.species === exp.species &&
                    matchesLibraries(candidate.samples, exp.replicates) ? candidate : null;
                const curated = curatedExperiment(index, exp);
                const conflict = markConflict(exp);
                return {
                    id: exp.id, sample: exp.replicates, study: exp.study, species: exp.species,
                    platform: assayNames[exp.assay] || exp.assay, target: conflict ? 'Unresolved mark' : exp.target,
                    targetLabel: conflict?.label || targetLabel(exp, curated),
                    curated, condition: curated?.condition || meta?.conditions || [], tissue: curated?.tissue || meta?.tissues || [],
                    titles: meta?.titles || [], catalog: conflict?.catalog, annotations: Object.values(curated?.libraries || {}).flatMap(lib =>
                        [lib.identity, lib.disease, lib.treatment, lib.genotype, lib.stage, lib.site, lib.composition, lib.replicate]),
                };
            });
            const listing = el('div');
            root.replaceChildren(listing);
            const complete = records.every(row => row.curated);
            if (!complete) {
                const note = el('p', 'Curated metadata is unavailable for some experiments. Showing submitted values where available.', 'chip-status');
                note.setAttribute('role', 'status');
                root.prepend(note);
            }
            const facets = {species: 'Species', platform: 'Assays', target: 'Targets'};
            if (metadata || records.some(row => row.curated)) Object.assign(facets, {condition: 'Conditions', tissue: 'Tissues'});
            facets.study = 'Studies';
            const studies = new Set(records.map(item => item.study)).size;
            renderAssayCatalog({
                host: listing, records,
                title: 'Browse Histone ChIP/CUT Datasets',
                description: 'Browse ' + records.length + ' ChIP-seq, CUT&Tag and CUT&RUN experiments from ' + studies + ' studies by species, assay and target.',
                columns: {sample: 'Source libraries', study: 'Study', species: 'Species', platform: 'Assay',
                    target: 'Target', condition: 'Condition', tissue: 'Tissue'},
                facets,
                secondaryFacets: ['study'],
                defaultSort: 'sample',
                unit: 'experiments',
                formatCell: (r, key) => key === 'target' ? r.targetLabel : null,
                searchText: r => [r.id, r.sample, r.study, r.species, r.platform, r.targetLabel, r.catalog,
                    r.condition, r.tissue, r.titles, r.annotations].flat().join(' '),
            });
            listing.querySelector('.page-hero__inner').append(window.EpiBrowser.entry());
            if (complete) listing.querySelector('.page-hero__description').append(' ', metadataDownload());
            const selection = listing.querySelector('#view-selected');
            if (overlap && selection) {
                const actions = el('div', null, 'chip-catalog-actions');
                selection.before(actions);
                placeOverlap(actions);
                actions.append(selection);
            }
            if (location.hash === '#catalog-search') {
                document.querySelector('#inventory-find-dataset')?.click();
                history.replaceState(null, '', location.pathname + location.search);
                return;
            }
            // Opening the browser from a detail page should return focus to the corresponding row.
            const referrer = document.referrer ? new URL(document.referrer) : null;
            if (referrer?.origin === url.origin && referrer.pathname === url.pathname) {
                const previous = referrer.searchParams.get('dataset');
                const trigger = [...listing.querySelectorAll('a.cell-link')].find(a =>
                    new URL(a.href).searchParams.get('dataset') === previous);
                if (!focused) trigger?.focus();
            }
        } finally {
            finishLoading?.();
        }
    }

    function makeNavigation() {
        const aside = el('aside', null, 'mi-index');
        aside.setAttribute('aria-label', 'Experiment navigation');
        const back = link('←  Sample Browser', backUrl());
        back.className = 'mi-back';
        const nav = el('nav');
        nav.setAttribute('aria-label', 'Experiment analyses');
        const ns = 'http://www.w3.org/2000/svg';
        let group;
        for (const [id, label, symbol] of sectionsInfo) {
            if (id === 'overview' || id === 'regions') {
                const name = id === 'overview' ? 'Data exploration' : 'Downstream analysis';
                group = el('div', null, 'chip-nav-group');
                group.setAttribute('role','group');
                group.setAttribute('aria-label',name);
                group.append(el('h3',name));
                nav.append(group);
            }
            const a = link(label, '#' + id);
            const svg = document.createElementNS(ns, 'svg');
            svg.classList.add('concept-icon');
            svg.setAttribute('width', 16);
            svg.setAttribute('height', 16);
            svg.setAttribute('aria-hidden', 'true');
            const use = document.createElementNS(ns, 'use');
            use.setAttribute('href', '/assets/vellum-icons.svg#' + symbol);
            svg.append(use);
            a.prepend(svg);
            group.append(a);
        }
        aside.append(back, nav);
        placeOverlap(aside);
        return aside;
    }

    function trackNavigation(nav, observed) {
        const links = [...nav.querySelectorAll('nav a')];
        let anchored = observed.find(section => '#' + section.id === location.hash);
        let scheduled = false;
        function update() {
            scheduled = false;
            // Native anchor scrolling applies the document padding and the target margin.
            const header = innerWidth < 1200 ? nav.getBoundingClientRect().bottom : 50;
            const margin = parseFloat(getComputedStyle(observed[1]).scrollMarginTop) || 0;
            const padding = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
            const line = Math.max(header + 36, margin + padding + 2);
            let active = 0;
            observed.forEach((sec, i) => { if (sec.getBoundingClientRect().top <= line) active = i; });
            links.forEach((a, i) => {
                if (i === active) a.setAttribute('aria-current', 'location');
                else a.removeAttribute('aria-current');
            });
        }
        function schedule() {
            if (!scheduled) { scheduled = true; requestAnimationFrame(update); }
        }
        function dropAnchor() { anchored = null; }
        for (const type of ['touchstart', 'wheel', 'keydown', 'pointerdown']) {
            window.addEventListener(type, dropAnchor, {passive: true});
        }
        window.addEventListener('hashchange', () => {
            anchored = observed.find(section => '#' + section.id === location.hash);
            schedule();
        });
        window.addEventListener('scroll', schedule, {passive: true});
        window.addEventListener('resize', schedule);
        const observer = new ResizeObserver(() => {
            if (anchored) anchored.scrollIntoView({block: 'start'});
            schedule();
        });
        observed.forEach(section => observer.observe(section));
        if (anchored) anchored.scrollIntoView({block: 'start'});
        update();
    }

    function libraryTable(libraries, curated, conflict, withQC = true) {
        const table = el('table');
        const header = table.createTHead().insertRow();
        const formatNumber = x => number.format(x);
        const formatPercent = x => percent.format(x) + '%';
        const columns = [
            ['Library', 'gsm', geo], ['Submitted sample', 'title'],
            ['Source', 'source'], ['Tissue', 'tissue'], ['Condition', 'condition'],
            ...(curated ? [['Disease status', 'disease'], ['Treatment', 'treatment'], ['Genotype', 'genotype'],
                ['Developmental stage', 'stage'], ['Anatomical site', 'site'], ['Histone mark', 'mark'], ['Sample composition', 'composition']] :
                conflict ? [['Histone mark', 'mark']] : []),
            ['Layout', 'layout'],
            ['Post-trim reads', 'rawReads', formatNumber], ['Mapped after trimming', 'rawMappingPercent', formatPercent],
            ['Filtered reads', 'finalReads', formatNumber], ['Reads retained', 'retainedPercent', formatPercent],
            ['FRiP', 'FRiP', x => formatPercent(x * 100)],
            ['Processing warnings', 'warnings'],
        ];
        if (!withQC) columns.splice(columns.findIndex(([, key]) => key === 'layout'));
        columns.forEach(([name]) => {
            const th = el('th', name);
            th.scope = 'col';
            header.append(th);
        });
        const body = table.createTBody();
        for (const source of libraries) {
            const {rawReads, finalReads} = source;
            const retainedPercent = Number.isSafeInteger(rawReads) && rawReads > 0 &&
                Number.isSafeInteger(finalReads) && finalReads >= 0 && finalReads <= rawReads
                ? 100 * finalReads / rawReads : null;
            const lib = {...source, retainedPercent};
            // Overlay display fields by accession only. The archived evidence
            // object sent to the analysis panels retains its original QC.
            if (curated) {
                const matched = curated.libraries[source.gsm];
                for (const field of ['tissue', 'condition', 'disease', 'treatment', 'genotype', 'stage', 'site', 'mark', 'composition']) {
                    lib[field] = matched[field];
                }
            }
            if (conflict) lib.mark = conflict.label;
            const row = body.insertRow();
            for (const [, key, format] of columns) {
                const v = lib[key];
                const missing = v == null || v === '' || (Array.isArray(v) && v.length === 0);
                const cell = row.insertCell();
                if (typeof v === 'number') cell.className = 'chip-qc-number';
                if (missing) cell.textContent = key === 'warnings' ? 'None recorded' : 'Not reported';
                else cell.append(format ? format(v) : Array.isArray(v) ? v.join(' · ') : String(v));
            }
        }
        const wrap = el('div', null, 'mi-qc-scroll');
        wrap.tabIndex = 0;
        wrap.setAttribute('role', 'region');
        wrap.setAttribute('aria-label', 'Source library metadata and QC');
        wrap.append(table);
        return wrap;
    }

    function appendPanels(content, items, sections = {}, observed = []) {
        for (const [key, label] of items) {
            const section = el('section', null, 'chip-panel');
            section.id = key;
            const heading = el('h2', label);
            heading.id = key + '-heading';
            section.setAttribute('aria-labelledby', heading.id);
            const body = el('div');
            sections[key] = body;
            section.append(heading, body);
            observed.push(section);
            content.append(section);
        }
    }

    async function detail(id) {
        const finishLoading = window.MultiSAIDLoading?.start("Loading the chromatin dataset…");
        try {
            const [catalog, record, publications, index] = await Promise.all([
                loadCatalog(), json('/api/inventory/chromatin/detail?' + new URLSearchParams({dataset: id})),
                json('/assets/chip-study-publications.json').catch(() => null), curationIndex(),
            ]);
            const experiment = catalog.experiments.find(entry => entry.id === id);
            if (!experiment || record.id !== id || record.study !== experiment.study ||
                record.reference !== experiment.assembly || record.species !== experiment.species) {
                throw new Error('This experiment is unavailable in the archive.');
            }
            let studyEvidence = null;
            let studyError = null;
            try {
                const file = await json('/assets/chip-evidence/' + encodeURIComponent(experiment.study) + '.json');
                const entry = file?.experiments?.[id];
                if (!entry || entry.study !== experiment.study || entry.assembly !== experiment.assembly ||
                    !matchesLibraries(entry.libraries?.map(lib => lib.gsm), experiment.replicates)) {
                    throw new Error('The study file does not match this experiment.');
                }
                studyEvidence = file;
            } catch (err) {
                studyError = err.message;
            }
            const libraries = studyEvidence?.experiments[id].libraries || [];
            const curated = curatedExperiment(index, experiment);
            const conflict = markConflict(experiment);
            const nav = makeNavigation();
            const title = assayNames[experiment.assay] || record.platform;
            const content = el('div', null, 'mi-content');
            const study = publications?.archive === catalog.archive ? publications.studies[record.study] : null;
            window.appendEpigenomicsStudy(content, {
                study, accession: record.study,
                summary: study && window.chipStudySummaries?.[record.study],
            });
            const overview = el('section', null, 'mi-qc chip-overview');
            overview.append(el('h2', 'Metadata & QC'));
            if (conflict) overview.append(markEvidence(conflict, experiment.replicates[0]));
            const samples = el('span');
            experiment.replicates.forEach((gsm, i) => { if (i) samples.append(', '); samples.append(geo(gsm)); });
            overview.append(factList([
                ['GEO study', geo(record.study)], ['Source libraries', samples],
                ...(curated ? [['Condition', curated.condition.join(' · ') || null], ['Tissue', curated.tissue.join(' · ') || null],
                    ['Disease status', curated.disease], ['Treatment', curated.treatment], ['Genotype', curated.genotype],
                    ['Developmental stage', curated.stage], ['Anatomical site', curated.site]] : []),
                ...(conflict ? [['Histone mark', 'Unresolved'], ['GEO title target', experiment.target],
                    ['GEO antibody', conflict.antibody + ' · ' + conflict.catalog]] :
                    curated ? [['Histone mark', curated.mark]] : []),
                ...(curated ? [['Sample composition', curated.composition]] : []),
                ['Peak format', experiment.peak_type], ['Archive', record.metrics?.Archive || catalog.archive], ['Archive method', experiment.method],
                ['Control policy', experiment.control_policy], ['Archived public-use review', catalog.summary?.public_status],
            ], 'mi-facts'));
            const identifier = el('details', null, 'chip-identifier');
            identifier.append(el('summary', 'Experiment ID'), el('code', record.id));
            overview.append(identifier);
            if (!conflict && curated?.mark === null) {
                overview.append(el('p', 'The submitted histone mark and antibody records disagree. The archived target is shown for reference.', 'mi-field-source'));
            }
            if (curated) overview.append(metadataDownload());
            else overview.append(el('p', 'Curated metadata is unavailable. Showing submitted values where available.', 'mi-field-source'));
            if (libraries.length) {
                overview.append(el('p', 'Post-trim reads include mapped and unmapped reads in the initial alignment. ' +
                    'The retention percentage shows how many of those reads passed filtering. Each mate counts separately in paired libraries.',
                    'mi-field-source'), libraryTable(libraries, curated, conflict));
            } else {
                overview.append(el('p', 'The per-library QC measurements could not be loaded.', 'mi-field-source'));
                if (curated) {
                    const specimens = curated.members.map(gsm => ({
                        gsm, title: curated.libraries[gsm].identity, source: curated.libraries[gsm].source,
                    }));
                    overview.append(libraryTable(specimens, curated, conflict, false));
                }
            }
            if (window.paperReview?.relevant(record.study,experiment.replicates)) {
                overview.append(link('View paper comparison','#paper-comparison'),el('br'));
            }
            const concordance=el('div',null,'chip-analysis');
            concordance.id='library-concordance';
            overview.append(concordance);
            content.append(overview);

            const sections = {};
            const hero = window.makeEpigenomicsOverview({
                nav, id: experiment.replicates.join(' · '), species: speciesName(record.species),
                accession: record.study, study, title: (conflict?.label || targetLabel(experiment, curated)) + ' — ' + title,
                technology: title, sampleTitle: conflict ? 'GEO title · ' + (libraries[0]?.title || record.label) : libraries[0]?.title || record.label,
                facts: [['Archived peaks', number.format(experiment.peaks)],
                    ['Source libraries', experiment.replicates.length], ['Assembly', record.reference]],
            });
            const observed = [hero];
            appendPanels(content, sectionsInfo.slice(1), sections, observed);
            if (conflict) {
                for (const section of Object.values(sections)) {
                    const notice = el('p', conflict.label + ' · ', 'chip-note');
                    notice.append(link('Review the evidence', '#mark-evidence'));
                    section.append(notice);
                }
            }
            root.classList.add('chip-detail');
            root.replaceChildren(hero, nav, content);
            document.title = (conflict?.label || record.label) + ' · ' + record.study + ' | MultiSAID';
            document.querySelector('#inventory-find-dataset')?.addEventListener('click', () => {
                location.assign(backUrl() + '#catalog-search');
            });
            try {
                window.renderChipAnalysis({record, experiment, catalog, sections, concordance, studyEvidence, studyError, signal, conflict,
                    chromosomes: catalog.chromosomes?.[experiment.assembly]});
            } catch (error) {
                console.error('Unable to load the experiment analyses.', error);
                for (const body of Object.values(sections)) {
                    if (!body.childElementCount) body.append(el('p', 'This analysis could not be loaded. Reload to retry.'));
                }
            }
            trackNavigation(nav, observed);
        } finally {
            finishLoading?.();
        }
    }

    const ids = url.searchParams.getAll('dataset');

    async function loadSelection() {
        root.setAttribute('aria-busy', 'true');
        root.replaceChildren(el('p', ids.length ? 'Loading experiment…' : 'Loading experiment catalog…', 'chip-status'));
        try {
            if (ids.length === 0) {
                await browse();
            } else if (ids.length === 1 && ids[0].startsWith('EXP__') && ids[0].length <= 360) {
                await detail(ids[0]);
            } else {
                showError('Select a valid experiment from the catalog.', true);
            }
        } catch {
            if (!signal.aborted) showError(
                ids.length ? 'This experiment could not be opened. Check the accession or retry.' :
                    'The experiment catalog could not be loaded.', Boolean(ids.length), loadSelection);
        } finally {
            root.removeAttribute('aria-busy');
        }
    }

    document.addEventListener('DOMContentLoaded', loadSelection, {once: true});
})();
