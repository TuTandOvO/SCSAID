(() => {
    'use strict';

    const header = document.querySelector('.inventory-topbar');
    if (!header) return;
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
    opener.textContent = 'Search scRNA-seq';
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
