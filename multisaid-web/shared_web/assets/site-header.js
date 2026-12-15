(() => {
    'use strict';

    // Keep the server-rendered links as a no-script fallback. Every interactive
    // route uses this menu, including pages supplied by the scRNA gateway.
    const header = document.querySelector('header.inventory-topbar, header[data-st-demo-header]');
    if (!header || header.dataset.siteNavigation) return;
    header.dataset.siteNavigation = 'shared';
    const path = location.pathname;
    const spatialChapter = header.hasAttribute('data-st-demo-header');
    const nativeScRNA = header.hasAttribute('data-native-scrna-tools');
    const scrnaTool = (path, label) =>
        `<a href="${nativeScRNA ? path : 'https://skin-scsaid.com' + path}">${label}</a>`;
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
            ${assay('spatial', 'Spatial Transcriptomics', 'spotted-section')}
            <div class="inventory-omics-group" role="group" aria-label="Epigenomics">
                <span class="inventory-omics-label" aria-hidden="true">${icon('modified-strands')}Epigenomics</span>
                ${assay('methylation', 'WGBS', 'methylated-dna')}
                ${assay('accessibility', 'ATAC-seq', 'open-chromatin')}
                ${assay('chromatin', 'Histone ChIP/CUT', 'tagged-nucleosome')}
            </div>
            ${assay('mirna', 'microRNA', 'rna-hairpin')}
            <a href="/cross-omics/">Cross-omics</a>`)}
        ${menu('Navigate', `
            ${scrnaTool('/gene-search.jsp', nativeScRNA ? 'Search Marker' : 'Search markers')}
            ${scrnaTool('/deg-search.jsp', nativeScRNA ? 'Search DEG' : 'Search DEGs')}
            ${scrnaTool('/compare.jsp', nativeScRNA ? 'Compare conditions' : 'Compare datasets')}
            ${scrnaTool('/featureplot.jsp', nativeScRNA ? 'Expression' : 'Gene expression')}
            ${scrnaTool('/psospotter.jsp', nativeScRNA ? 'psoSpotter' : 'PsoSpotter')}`, 'site-tools')}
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
    if (path.startsWith('/assays/mirna/')) {
        // In a sample or study view the catalog search input is absent.
        // Return to the original list and reveal its real search control.
        searchButton.addEventListener('click', () => {
            if (document.querySelector('[data-mirna-catalog]:not([hidden])')) return;
            const back = document.querySelector('#mirna-detail:not([hidden]) .mi-back');
            const target = new URL(back?.href || '/assays/mirna/', location.origin);
            if (target.origin !== location.origin || !target.pathname.startsWith('/assays/mirna/')) return;
            target.searchParams.delete('dataset');
            target.searchParams.delete('tab');
            target.hash = 'catalog-search';
            location.assign(target);
        });
        if (location.hash === '#catalog-search') {
            window.addEventListener('DOMContentLoaded', () => {
                if (document.querySelector('[data-mirna-catalog]:not([hidden]) #inventory-search')) searchButton.click();
            }, { once: true });
        }
    }
    const reviewKey = {atac:'accessibility', wgbs:'methylation', chromatin:'chromatin', mirna:'mirna', spatial:'spatial'};
    let activePath = path;
    if (path.startsWith('/review/')) activePath = '/assays/' + reviewKey[path.split('/')[2]] + '/';
    else if (path.startsWith('/assays/')) activePath = '/assays/' + path.split('/')[2] + '/';
    else if (path.startsWith('/cross-omics/')) activePath = '/cross-omics/';
    else if (path === '/details.jsp') activePath = '/browse.jsp';
    else if (nativeScRNA && path === '/gene-details') activePath = '/gene-search.jsp';
    else if (path === '/help' || path === '/help.jsp') activePath = '/help?topic=' + (new URLSearchParams(location.search).get('topic') || 'faq');
    else if (path.endsWith('/index.html')) activePath = path.slice(0, -10);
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
    if ((spatialChapter || (path.startsWith('/assays/') && location.search.includes('dataset='))) && !attachAnalysisMenu()) {
        const observer = new MutationObserver(() => {
            if (attachAnalysisMenu()) observer.disconnect();
        });
        observer.observe(document.body, { childList: true, subtree: true });
        window.addEventListener('pagehide', () => observer.disconnect(), { once: true });
    }

    const dialog = header.querySelector('#header-search-dialog');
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
        return;
    }
    if (!dialog) return;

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
    dialog.querySelector('#header-search-title').textContent = 'Search scRNA-seq datasets';
    opener.title = 'Search scRNA-seq datasets';
    const accession = /^(?:SAID[0-9]{1,3}|GSM[0-9]{1,12}|GSE[0-9]{1,12})$/i;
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
        showStatus('Enter a SAID, GSM or GSE accession, such as SAID001.', true);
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

    function showMatches(matches) {
        const links = [];
        const seen = new Set();
        for (const item of matches) {
            const href = destination(item?.url);
            if (!href || typeof item.title !== 'string' || seen.has(href)) continue;
            seen.add(href);
            const row = document.createElement('li');
            const link = document.createElement('a');
            link.href = href;
            link.textContent = item.title;
            if (typeof item.description === 'string' && item.description) {
                const description = document.createElement('small');
                description.textContent = item.description;
                link.append(description);
            }
            row.append(link);
            links.push(row);
        }
        results.replaceChildren(...links);
        showStatus(links.length
            ? `${links.length} ${links.length === 1 ? 'result' : 'results'}`
            : 'No scRNA-seq datasets match this accession.', !links.length);
    }

    opener.addEventListener('click', () => {
        dialog.showModal();
        input.focus();
    });
    dialog.querySelector('[data-close-header-search]').addEventListener('click', () => {
        stopPendingSearch();
        dialog.close();
    });
    dialog.addEventListener('cancel', stopPendingSearch);
    dialog.addEventListener('close', () => {
        stopPendingSearch();
        opener.focus();
    });
    input.addEventListener('input', () => {
        if (input.hasAttribute('aria-invalid')) showStatus('');
        input.removeAttribute('aria-invalid');
        stopPendingSearch();
    });
    form.addEventListener('submit', async event => {
        event.preventDefault();
        stopPendingSearch();
        results.replaceChildren();
        const query = input.value.trim();
        if (!accession.test(query)) {
            showInvalidAccession();
            return;
        }

        const request = new AbortController();
        active = request;
        input.removeAttribute('aria-invalid');
        results.setAttribute('aria-busy', 'true');
        const label = 'Searching scRNA-seq datasets…';
        showStatus(label);
        const stop = window.MultiSAIDLoading?.start(label, {signal: request.signal, announce: false});
        try {
            const response = await fetch(`/site-search?${new URLSearchParams({q: query})}`, {
                signal: request.signal, headers: {Accept: 'application/json'},
            });
            if (request.signal.aborted) return;
            if (response.status === 400) {
                showInvalidAccession();
                return;
            }
            if (!response.ok) throw new Error();
            const matches = await response.json();
            if (!Array.isArray(matches)) throw new Error();
            if (!request.signal.aborted) showMatches(matches);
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
