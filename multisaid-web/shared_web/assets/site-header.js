(() => {
    'use strict';

    // Append verified additions without mutating the frozen search release.
    const additionalAtac = [
        ['GSE178758','GSM5397136','Dorsal wound · Inner POD7'],
        ['GSE189210','GSM5696149','Trunk skin · Postnatal day 0 · Wild type'],
        ['GSE227783','GSM7108146','Skin · 12-month control'],
        ['GSE230842','GSM7244926','Skin · Psoriasis','human','GRCh38'],
        ['GSE278069','GSM8539201','Skin · Unwounded · Wild type'],
        ['GSE278069','GSM8539202','Skin · Day 12 · Wild type'],
        ['GSE278069','GSM8539203','Skin · Day 21 · Wild type'],
        ['GSE278069','GSM8539204','Skin · Day 28 · Wild type']
    ].map(([study,title,label,species='mouse',assembly='GRCm38'])=>({
        type:'accessibility', study, title, aliases:[title], species,
        description:assembly+' · '+label+' · Verified supplement', id:species+':'+study+':'+title,
        recovered:true
    }));
    window.MultiSAIDSearchRecords = rows => rows.concat(additionalAtac.filter(x=>!rows.some(r=>r.id===x.id)));

    // One assistant per top-level workspace, including the scRNA JSP gateway.
    if (window.top === window && !/^\/(?:index\.html)?$/.test(location.pathname) &&
        !document.getElementById('multisaid-assistant-loader')) {
        const script = document.createElement('script');
        script.id = 'multisaid-assistant-loader';
        script.src = '/assets/research-sidebar.js?v=20261220-roi';
        document.head.append(script);
    }

    // Keep the server-rendered links as a no-script fallback. Every interactive
    // route uses this menu, including pages supplied by the scRNA gateway.
    const header = document.querySelector('header.inventory-topbar, header[data-st-demo-header]');
    if (!header || header.dataset.siteNavigation) return;
    header.dataset.siteNavigation = 'shared';
    const path = location.pathname;
    const spatialChapter = header.hasAttribute('data-st-demo-header');
    const catalogButton = header.querySelector('#inventory-find-dataset');
    const existingDialog = header.querySelector('#header-search-dialog');
    const icon = name => `<svg class="concept-icon" width="18" height="18" aria-hidden="true" focusable="false"><use href="/assets/vellum-icons.svg#${name}"></use></svg>`;
    const assay = (key, title, symbol) =>
        `<a href="/assays/${key}/" data-assay="${key}">${icon(symbol)}${title}</a>`;
    const menu = (label, links, cls = '') =>
        `<details class="inventory-assay-menu ${cls}"><summary>${label}</summary><div class="inventory-assay-options">${links}</div></details>`;
    const links = `
        <a class="inventory-nav-home" href="/">Home</a>
        <a class="inventory-nav-browse" href="/browse.jsp" data-assay="scrna">${icon('cell-transcript')}scRNA-seq</a>
        ${menu('Multi-omics', `
            <a href="/#compare-studies">${icon('spotted-section')}Compare studies</a>
            ${assay('spatial', 'Spatial Transcriptomics', 'spotted-section')}
            <div class="inventory-omics-group" role="group" aria-label="Epigenomics">
                <span class="inventory-omics-label" aria-hidden="true">${icon('modified-strands')}Epigenomics</span>
                <a href="/assays/methylation/?analysis=landscape">${icon('methylation-track')}Epigenomics Landscape</a>
                ${assay('methylation', 'WGBS', 'methylated-dna')}
                ${assay('accessibility', 'ATAC-seq', 'open-chromatin')}
                ${assay('chromatin', 'Histone ChIP/CUT', 'tagged-nucleosome')}
            </div>
            ${assay('mirna', 'microRNA', 'rna-hairpin')}
            <a href="/cross-omics/">Cross-omics</a>
            <a href="/releases/#omics-data">Data &amp; methods</a>
            <a href="/#search-datasets" data-all-assays aria-haspopup="dialog">Search all assays</a>`)}
        ${menu('Navigate', `
            <a href="/gene-search.jsp">Search Marker</a>
            <a href="/deg-search.jsp">Search DEG</a>
            <a href="/compare.jsp">Compare conditions</a>
            <a href="/featureplot.jsp">Expression</a>
            <a href="/psospotter.jsp">psoSpotter</a>`, 'site-tools')}
        <a class="inventory-nav-download" href="/download.jsp">Download</a>
        ${menu('Help', `
            <a href="/help?topic=faq">FAQ</a><a href="/help?topic=methods">Methods</a>
            <a href="/help?topic=markers">Markers</a><a href="/help?topic=pipeline">Pipeline</a>
            <a href="/help?topic=usage">Usage</a>
            <a href="/releases/#programmatic-access">Programmatic access</a>`, 'inventory-help-menu')}
        ${menu('About', `
            <a href="/releases/">Releases</a>
            <a href="https://skin-scsaid.com/">Original scSAID</a>
            <a href="https://skin-scsaid.com/cite.jsp">Cite scSAID</a>
            <a href="https://skin-scsaid.com/whats-new.jsp">scSAID updates</a>
            <a href="https://skin-scsaid.com/feedback">Feedback</a>`, 'site-about')}`;
    header.classList.add('topbar', 'inventory-topbar', 'inventory-topbar--multiomics');
    header.innerHTML = `
      <div class="header-inner header__container">
        <a class="brand" href="/" aria-label="MultiSAID home"><img class="brand-logo" src="/assets/multisaid-wordmark.svg" width="108" height="38" alt=""></a>
        <nav class="inventory-primary-nav" aria-label="Main navigation">${links}</nav>
        <button type="button" id="inventory-find-dataset" class="inventory-quick-search">Search datasets</button>
        <details id="inventory-menu-toggle" class="inventory-mobile-menu">
          <summary aria-label="Menu" aria-controls="multiomics-mobile-navigation"></summary>
          <button type="button" data-navigation-backdrop aria-label="Close navigation menu" tabindex="-1"></button>
          <nav aria-label="Main navigation" id="multiomics-mobile-navigation">
            <div class="inventory-drawer-heading"><span>Menu</span>
              <button type="button" data-close-navigation aria-label="Close navigation menu"><span aria-hidden="true">&times;</span></button>
            </div>${links}
          </nav>
        </details>
      </div>`;
    if (catalogButton) header.querySelector('#inventory-find-dataset').replaceWith(catalogButton);
    if (existingDialog) header.append(existingDialog);
    const searchButton = header.querySelector('#inventory-find-dataset');
    searchButton.textContent = 'Search datasets';
    // Assay pages own their catalogue controls, including microRNA's
    // in-document return to the filtered sample list.
    const reviewKey = {atac:'accessibility', wgbs:'methylation', chromatin:'chromatin', mirna:'mirna', spatial:'spatial'};
    let activePath = path;
    if (path.startsWith('/review/')) activePath = '/assays/' + reviewKey[path.split('/')[2]] + '/';
    else if (path.startsWith('/assays/')) activePath = '/assays/' + path.split('/')[2] + '/';
    else if (path.startsWith('/cross-omics/')) activePath = '/cross-omics/';
    else if (path === '/details.jsp') activePath = '/browse.jsp';
    else if (path === '/gene-details') activePath = '/gene-search.jsp';
    else if (path === '/help' || path === '/help.jsp') activePath = '/help?topic=' + (new URLSearchParams(location.search).get('topic') || 'faq');
    else if (path.endsWith('/index.html')) activePath = path.slice(0, -10);
    const landscape = activePath === '/assays/methylation/' && new URLSearchParams(location.search).get('analysis') === 'landscape';
    if (landscape) activePath += '?analysis=landscape';
    for (const a of header.querySelectorAll('nav a')) {
        if (a.getAttribute('href') === activePath) a.setAttribute('aria-current', 'page');
    }
    if (spatialChapter) {
        const panel = document.createElement('dialog');
        panel.className = 'header-search-dialog';
        panel.id = 'spatial-header-search';
        panel.setAttribute('aria-labelledby', 'spatial-search-heading');
        panel.innerHTML = `
            <div class="header-search-heading"><h2 id="spatial-search-heading">Search spatial datasets</h2>
                <button type="button" data-close-header-search>Close</button></div>
            <form action="/assays/spatial/" method="get" role="search">
                <label for="spatial-header-query">Sample, study or keyword</label>
                <div class="header-search-controls"><input required maxlength="120" name="q" type="search" id="spatial-header-query"><button type="submit">Search</button></div>
            </form>`;
        header.append(panel);
        searchButton.setAttribute('aria-controls', panel.id);
        searchButton.setAttribute('aria-haspopup', 'dialog');
        searchButton.onclick = () => { panel.showModal(); panel.querySelector('input').focus(); };
        panel.querySelector('[data-close-header-search]').onclick = () => panel.close();
        panel.onclose = () => searchButton.focus();
        // Production blocks native form submissions. Keep navigation on the
        // spatial catalog and carry only the analytical context across samples.
        panel.querySelector('form').addEventListener('submit', event => {
            event.preventDefault();
            const target = new URL('/assays/spatial/', location.origin);
            const query = event.currentTarget.elements.q.value.trim();
            if (query) target.searchParams.set('q', query);
            const params = new URLSearchParams(location.search);
            for (const key of ['gene','layer','compare','assembly','chrom','start','end','slide','library','experiment','methylome']) {
                if (params.has(key)) target.searchParams.set(key, params.get(key));
            }
            location.assign(target);
        });
    }
    // The ST index is mounted after the header. Other assay detail pages build
    // the same rail once the selected library has loaded.
    function attachAnalysisMenu() {
        const rail = document.querySelector('.st-module-index, .mi-index > nav');
        if (!rail) return false;
        if (rail.previousElementSibling?.classList.contains('analysis-menu-toggle')) return true;
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'analysis-menu-toggle';
        if (!rail.id) rail.id = 'module-analysis-navigation';
        toggle.setAttribute('aria-controls', rail.id);
        toggle.textContent = 'Analysis menu';
        const setOpen = open => toggle.setAttribute('aria-expanded', String(open));
        setOpen(false);
        toggle.addEventListener('click', () => setOpen(toggle.getAttribute('aria-expanded') !== 'true'));
        rail.before(toggle);
        rail.addEventListener('click', event => {
            if (event.target.closest('a[href]')) setOpen(false);
        }, true);
        rail.addEventListener('keydown', event => {
            if (event.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') {
                event.preventDefault();
                setOpen(false);
                toggle.focus();
            }
        });
        return true;
    }
    const samplePage = path.startsWith('/assays/') && location.search.includes('dataset=');
    if ((spatialChapter || samplePage || document.querySelector('[data-atac-browser] .mi-index')) && !attachAnalysisMenu()) {
        const observer = new MutationObserver(() => {
            if (attachAnalysisMenu()) observer.disconnect();
        });
        observer.observe(document.body, { childList: true, subtree: true });
        window.addEventListener('pagehide', () => observer.disconnect(), { once: true });
    }

    // Keep each assay's existing quick search. The Multi-omics menu also
    // provides the shared lookup without navigating away from an analysis.
    const localSearch = !landscape && (spatialChapter || path.startsWith('/assays/') || path.startsWith('/review/'));
    const dialog = existingDialog || document.createElement('dialog');
    if (!existingDialog) {
        dialog.id = 'header-search-dialog';
        dialog.className = 'header-search-dialog';
        dialog.setAttribute('aria-labelledby', 'header-search-title');
        dialog.innerHTML = `
            <div class="header-search-heading">
                <h2 id="header-search-title"></h2>
                <button type="button" data-close-header-search>Close</button>
            </div>
            <form role="search">
                <label for="header-search-input"></label>
                <div class="header-search-controls">
                    <input id="header-search-input" type="search" name="q" required>
                    <button type="submit">Search</button>
                </div>
            </form>
            <p class="header-search-status" role="status"></p>
            <ul class="header-search-results"></ul>`;
        header.append(dialog);
    }
    const multiomics = header.classList.contains('inventory-topbar--multiomics');
    const drawer = multiomics ? header.querySelector('#inventory-menu-toggle') : null;
    const drawerNav = drawer?.querySelector('#multiomics-mobile-navigation');
    const drawerOpener = drawer?.querySelector(':scope > summary');
    const desktopNav = header.querySelector('.inventory-primary-nav');
    const drawerLayout = drawer ? window.matchMedia('(max-width: 1179px)') : null;

    function collapseDrawerMenus() {
        for (const menu of drawerNav?.querySelectorAll('details[open]') ?? []) menu.open = false;
    }

    function dismiss(menu, restoreFocus = false) {
        menu.open = false;
        if (menu === drawer) collapseDrawerMenus();
        if (restoreFocus) menu.querySelector(':scope > summary')?.focus();
    }

    document.addEventListener('pointerdown', event => {
        for (const menu of header.querySelectorAll('details[open]')) {
            if (!menu.contains(event.target)) dismiss(menu);
        }
    });

    if (drawer && drawerNav) {
        const closeButton = drawerNav.querySelector('[data-close-navigation]');
        closeButton?.addEventListener('click', () => dismiss(drawer, true));
        drawer.querySelector('[data-navigation-backdrop]')?.addEventListener('click', () => dismiss(drawer, true));
        drawer.addEventListener('toggle', () => {
            if (!drawer.open) collapseDrawerMenus();
            else if (drawerLayout.matches) (closeButton || drawerNav.querySelector('a[href]'))?.focus();
        });
        drawerLayout.addEventListener('change', event => {
            const focused = document.activeElement;
            if (event.matches) {
                for (const menu of desktopNav?.querySelectorAll('details[open]') ?? []) dismiss(menu);
                if (desktopNav?.contains(focused)) drawerOpener?.focus();
            } else {
                const restoreFocus = drawer.open || drawer.contains(focused);
                dismiss(drawer);
                if (restoreFocus) desktopNav?.querySelector('.inventory-assay-menu > summary')?.focus();
            }
        });
    }

    function drawerControls() {
        return [...drawerNav.querySelectorAll('a[href], button:not(:disabled), summary')].filter(control => {
            const closed = control.closest('details:not([open])');
            return (!closed || closed.querySelector(':scope > summary')?.contains(control)) &&
                control.getClientRects().length && getComputedStyle(control).visibility !== 'hidden';
        });
    }

    document.addEventListener('keydown', event => {
        if (event.defaultPrevented || dialog?.open) return;
        const navigatingDrawer = drawerNav && drawer.open && drawerLayout.matches;
        if (event.key === 'Escape') {
            const focused = header.contains(event.target) ? event.target.closest('details[open]') : null;
            const menu = navigatingDrawer ? drawerNav.querySelector('details[open]') ?? drawer
                : focused ?? (multiomics ? desktopNav?.querySelector('details[open]') : null);
            if (!menu) return;
            dismiss(menu, true);
            event.preventDefault();
            event.stopPropagation();
        } else if (event.key === 'Tab' && navigatingDrawer) {
            const controls = drawerControls();
            const boundary = event.shiftKey ? controls[0] : controls.at(-1);
            const destination = event.shiftKey ? controls.at(-1) : controls[0];
            if (!destination || (event.target !== boundary && controls.includes(event.target))) return;
            destination.focus();
            event.preventDefault();
        }
    }, true);

    // Review tools share the site header, but their accessions belong to the
    // corresponding assay catalog. The browser Back action restores the review.
    if (/^\/review\/(?:atac|wgbs|chromatin|mirna)\/(?:index\.html)?$/.test(path)) {
        searchButton.removeAttribute('aria-controls');
        searchButton.removeAttribute('aria-haspopup');
        searchButton.title = 'Search this assay’s datasets';
        searchButton.addEventListener('click', () => location.assign(activePath + '#catalog-search'));
    }

    const opener = header.querySelector('#inventory-find-dataset');
    const form = dialog.querySelector('form');
    const input = form.elements.q;
    const status = dialog.querySelector('.header-search-status');
    const results = dialog.querySelector('.header-search-results');
    const browse = document.createElement('a');
    browse.href = '/browse.jsp';
    browse.textContent = 'Browse scRNA-seq datasets';
    browse.hidden = true;
    status.after(browse);
    dialog.querySelector('#header-search-title').textContent = 'Search all assays';
    dialog.querySelector('label').textContent = 'scRNA-seq accession or multi-omics ID';
    input.maxLength = 360;
    input.placeholder = 'SAID, GSM, GSE or dataset ID';
    if (!localSearch) opener.title = 'Search all assays';
    const accession = /^(?:SAID[0-9]{1,3}|GSM[0-9]{1,12}|GSE[0-9]{1,12})$/i;
    const identifier = /^[a-z0-9][a-z0-9._:%+-]{1,359}$/i;
    const assays = new Map([
        ['spatial','Spatial transcriptomics'], ['accessibility','ATAC-seq'],
        ['extra','ATAC-seq'], ['chromatin','Histone ChIP/CUT'],
        ['methylation','WGBS'], ['mirna','microRNA'], ['registry','microRNA'],
    ]);
    let catalog;
    function findAccession(rows,query) {
        const value=query.toUpperCase();
        return rows.filter(r=>[r.study,r.id,...(r.aliases ?? [])].some(id=>id.toUpperCase()===value));
    }
    async function lookup(query, signal) {
        if (/^SAID\d+$/i.test(query)) return [];
        if (!catalog) {
            const response = await fetch('/data/assay-supplement/20261215-v3/search.json', {signal});
            if (!response.ok) throw Error('Catalog unavailable');
            const data = await response.json();
            if (data.version !== '20261215-v3' || !Array.isArray(data.records) ||
                data.records.length !== 1971 || !data.records.every(r => assays.has(r.type) &&
                    [r.study, r.id, r.title, r.description, ...(r.aliases ?? [])].every(v => typeof v === 'string'))) {
                throw Error('Incomplete catalog');
            }
            catalog = window.MultiSAIDSearchRecords(data.records);
        }
        return findAccession(catalog,query);
    }

    // Only use fixed destinations and escaped parameters. Accessions can be
    // shared across assays or refer to more than one spatial field of view.
    function recordLink(r) {
        const params = new URLSearchParams({dataset:r.id});
        if (r.recovered) return '/assays/accessibility/?' + params + '#gene-regions';
        if (r.type === 'spatial') return '/assays/spatial/details.html?' + params + '#sample-overview';
        if (r.type === 'extra') return '/assays/accessibility/?' +
            new URLSearchParams({study:r.study, archiveLibrary:r.id}) + '#overview';
        if (r.type === 'registry') return '/assays/mirna/?' +
            new URLSearchParams({tab:'studies',study:r.study,search:r.study}) + '#studies';
        return '/assays/' + r.type + '/?' + params;
    }

    async function singleCell(query, signal) {
        if (!accession.test(query)) return [];
        const response = await fetch(`/site-search?${new URLSearchParams({q:query})}`, {
            signal, headers:{Accept:'application/json'},
        });
        if (!response.ok) throw Error('Single-cell search unavailable');
        const data = await response.json();
        if (!Array.isArray(data)) throw Error('Invalid response');
        return data;
    }
    const sections = new Set([
        '', '#ExperimentInformation', '#CellProportion', '#CellClustering', '#DEGResults',
        '#GeneSetScoring', '#CellPhoneDBAnalysis', '#EnrichmentAnalysis', '#RegulatoryNetwork',
        '#AIInterpretation',
    ]);
    let active;

    function showStatus(message, offerBrowse = false) {
        status.textContent = message;
        browse.hidden = !offerBrowse;
    }

    function stopPendingSearch() {
        if (!active) return;
        active.abort();
        active = undefined;
        results.removeAttribute('aria-busy');
        showStatus('');
    }

    function showInvalidAccession() {
        input.setAttribute('aria-invalid', 'true');
        showStatus('Enter one accession or dataset ID, such as SAID002 or GSE312129.', true);
        input.focus();
    }

    function destination(value) {
        if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) return null;
        let url;
        try {
            url = new URL(value, location.origin);
        } catch {
            return null;
        }
        if (url.origin !== location.origin) return null;
        if (url.pathname === '/browse.jsp' && !url.search && !url.hash) return url.pathname;
        if (url.pathname !== '/details.jsp' || url.searchParams.size !== 1
            || !/^SAID\d{3}$/.test(url.searchParams.get('said') ?? '') || !sections.has(url.hash)) return null;
        return url.pathname + url.search + url.hash;
    }

    const choices = document.createElement('div');
    results.before(choices);
    let restoreGroup = '';
    function showMatches([scrna, omics]) {
        const unavailable = [];
        if (scrna.status === 'rejected') unavailable.push('scRNA-seq');
        if (omics.status === 'rejected') unavailable.push('Multi-omics');
        const warning = unavailable.length ? ' ' + unavailable.join(' and ') +
            ' search temporarily unavailable. Retry to check missing results.' : '';
        const links = new Map();
        function add(assay, href, title, detail) {
            if (!href || typeof title !== 'string' || links.has(href)) return;
            const row = document.createElement('li');
            const link = document.createElement('a');
            link.href = href;
            link.textContent = title;
            const description = document.createElement('small');
            description.textContent = [assay, detail].filter(Boolean).join(' · ');
            link.append(description);
            row.append(link);
            links.set(href, {assay, row});
        }
        for (const item of scrna.value ?? []) {
            add('scRNA-seq', destination(item?.url), item?.title, item?.description);
        }
        for (const r of omics.value ?? []) {
            add(assays.get(r.type), recordLink(r), r.title,
                (r.title === r.study ? '' : r.study + ' · ') + r.description);
        }
        const items = [...links.values()];
        const groups = [...new Set(items.map(i => i.assay))];
        choices.replaceChildren();
        if (groups.length > 1) {
            const menu = document.createElement('select');
            menu.setAttribute('aria-label', 'Filter search results by assay');
            menu.add(new Option('All assays (' + items.length + ')',''));
            for (const group of groups) {
                const count = items.filter(item => item.assay === group).length;
                menu.add(new Option(group + ' (' + count + ')', group));
            }
            menu.onchange = () => {
                const visible = items.filter(item => !menu.value || item.assay === menu.value);
                for (const {row,assay} of items) row.hidden = !!menu.value && assay !== menu.value;
                showStatus((menu.value ? visible.length + ' of ' : '') + items.length + ' results' + warning);
            };
            choices.append(menu);
        }
        results.replaceChildren(...items.map(item => item.row));
        const summary = items.length ? `${items.length} ${items.length === 1 ? 'result' : 'results'}` :
            (warning ? '' : 'No matching public dataset. Check the full accession or ID.');
        showStatus(summary + warning,!items.length);
        const menu = choices.querySelector('select');
        if (menu && groups.includes(restoreGroup)) {
            menu.value = restoreGroup;
            menu.onchange();
        }
        restoreGroup = '';
    }

    function openSearch() {
        dialog.showModal();
        input.focus();
    }
    if (!localSearch) opener.addEventListener('click',openSearch);
    for (const link of header.querySelectorAll('[data-all-assays]')) {
        link.addEventListener('click',event => {
            if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            for (const group of header.querySelectorAll('details[open]')) dismiss(group);
            openSearch();
        });
    }
    // Remember only a submitted public identifier on this history entry.
    // A cold Back navigation refetches data instead of storing result HTML.
    results.addEventListener('click', event => {
        if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey ||
            event.shiftKey || event.altKey || !event.target.closest('a[href]')) return;
        const query = input.value.trim();
        if (!identifier.test(query) || (history.state && typeof history.state !== 'object')) return;
        const group = choices.querySelector('select')?.value || '';
        history.replaceState({...history.state,atlasSearch:{query,group}},'');
    });
    function forgetSearch() {
        if (!history.state?.atlasSearch) return;
        const state = {...history.state};
        delete state.atlasSearch;
        history.replaceState(state,'');
    }
    window.addEventListener('pageshow', event => {
        const saved = history.state?.atlasSearch;
        if (!saved || !identifier.test(saved.query)) return;
        forgetSearch();
        if (!dialog.open) openSearch();
        if (event.persisted && results.childElementCount) return;
        input.value = saved.query;
        restoreGroup = saved.group;
        form.requestSubmit();
    });
    if (path === '/' && location.hash === '#search-datasets') openSearch();
    // Native search fields consume the first Escape to clear text. Close the
    // modal consistently, leaving the query intact for the next visit.
    dialog.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !event.isComposing) {
            event.preventDefault();
            dialog.close();
        }
    });
    dialog.querySelector('[data-close-header-search]').addEventListener('click', () => {
        stopPendingSearch();
        dialog.close();
    });
    dialog.addEventListener('cancel', stopPendingSearch);
    dialog.addEventListener('close', () => {
        forgetSearch();
        stopPendingSearch();
        opener.focus();
    });
    input.addEventListener('input', () => {
        restoreGroup = '';
        results.replaceChildren();
        choices.replaceChildren();
        showStatus('');
        input.removeAttribute('aria-invalid');
        stopPendingSearch();
    });
    form.addEventListener('submit', async event => {
        event.preventDefault();
        stopPendingSearch();
        results.replaceChildren();
        const query = input.value.trim();
        choices.replaceChildren();
        if (!identifier.test(query)) {
            showInvalidAccession();
            return;
        }

        const request = new AbortController();
        active = request;
        input.removeAttribute('aria-invalid');
        results.setAttribute('aria-busy', 'true');
        const label = 'Searching datasets…';
        const local=findAccession(catalog || additionalAtac,query);
        if(local.length) showMatches([{value:[]},{value:local}]);
        showStatus(local.length?'Checking for other matches…':label);
        const stop = window.MultiSAIDLoading?.start(label, {signal: request.signal, announce: false});
        const signal = AbortSignal.any && AbortSignal.timeout
            ? AbortSignal.any([request.signal, AbortSignal.timeout(15000)]) : request.signal;
        try {
            const matches = await Promise.allSettled([singleCell(query, signal), lookup(query, signal)]);
            if (!request.signal.aborted) {
                // Keep exact, verified links when another catalog fails or times out.
                if(matches[1].status==='rejected') matches[1].value=local;
                showMatches(matches);
            }
        } catch {
            if (!request.signal.aborted) showStatus('Dataset search is temporarily unavailable. Try searching again.', true);
        } finally {
            stop?.();
            if (active === request) {
                active = undefined;
                results.removeAttribute('aria-busy');
            }
        }
    });
})();
