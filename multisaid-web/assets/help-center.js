(() => {
    'use strict';

    const main = document.querySelector('main.help-page[data-help-topic]');
    const content = main?.querySelector('#help-content');
    if (!content) return;

    const topic = main.dataset.helpTopic;
    const topics = new Set(['faq', 'methods', 'markers', 'pipeline', 'usage']);
    const tags = new Set([
        'a', 'blockquote', 'br', 'caption', 'code', 'dd', 'del', 'dl', 'dt', 'em',
        'figcaption', 'figure', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'kbd',
        'li', 'ol', 'p', 'pre', 'samp', 'strong', 'sub', 'sup', 'table', 'tbody',
        'td', 'tfoot', 'th', 'thead', 'tr', 'ul',
    ]);
    const original = 'https://skin-scsaid.com';
    const nativeLinks = main.hasAttribute('data-native-links');
    const tools = new Set(['/gene-search.jsp', '/deg-search.jsp', '/featureplot.jsp', '/compare.jsp', '/psospotter.jsp']);
    const localPages = new Set(['/browse.jsp', '/download.jsp']);
    const nativePages = new Set(['/', '/index.jsp', '/cite.jsp', '/whats-new.jsp', '/feedback', '/feedback.jsp', '/contact.jsp', '/subscribe']);
    const pdfs = new Map([
        ['/help/pdf/dotplot_DE_Human_Gross_Map_top3.pdf', 'Human broad cell-type markers'],
        ['/help/pdf/dotplot_DE_Mouse_Gross_Map_top3.pdf', 'Mouse broad cell-type markers'],
        ['/help/pdf/Fig1-overview.pdf', 'scSAID overview figure'],
    ]);
    const slugPattern = /^[a-z0-9][a-z0-9-]*$/;
    const toc = main.querySelector('#toc-subheadings');
    main.querySelector('.help-sidebar__topics')?.setAttribute('aria-label', 'Help topics');

    function approvedLink(href) {
        if (!href) return null;
        if (href.startsWith('#')) return slugPattern.test(href.slice(1)) ? {href} : null;
        let url;
        try {
            url = new URL(href, `${location.origin}/help.jsp`);
        } catch {
            return null;
        }
        if (url.username || url.password) return null;
        const {origin, pathname} = url;
        if (origin === location.origin || origin === original) {
            if (pathname === '/help' || pathname === '/help.jsp') {
                const args = [...url.searchParams];
                if (args.length > 1 || (args.length && (args[0][0] !== 'topic' || !topics.has(args[0][1]))) ||
                    (url.hash && !slugPattern.test(url.hash.slice(1)))) return null;
                return {href: '/help' + url.search + url.hash};
            }
            if (url.search || url.hash) return null;
            if (localPages.has(pathname)) return {href: pathname};
            if (pdfs.has(pathname)) return {href: pathname, newTab: true, label: `Open the PDF for ${pdfs.get(pathname)}`};
            if (nativeLinks && nativePages.has(pathname)) return {href: pathname === '/index.jsp' ? '/' : pathname};
            if (tools.has(pathname)) {
                return nativeLinks ? {href: pathname} : {href: original + pathname, newTab: true, sourceLabel: true};
            }
        }
        if (origin === original && pathname === '/') return {href: original + '/', newTab: true};
        return null;
    }

    function appendApprovedChildren(source, destination) {
        for (const node of source.childNodes) {
            if (node.nodeType === Node.TEXT_NODE) {
                destination.append(node.data);
                continue;
            }
            const tag = node.localName;
            if (node.namespaceURI !== 'http://www.w3.org/1999/xhtml' || !tags.has(tag)) continue;

            const link = tag === 'a' ? approvedLink(node.getAttribute('href')) : null;
            if (tag === 'a' && !link) {
                appendApprovedChildren(node, destination);
                continue;
            }
            const child = document.createElement(tag);
            if (link) {
                child.href = link.href;
                if (link.newTab) {
                    child.target = '_blank';
                    child.rel = 'noopener';
                }
                if (link.label) child.setAttribute('aria-label', link.label);
            }
            if (tag === 'figure' && node.classList.contains('help-pdf')) child.className = 'help-pdf';
            if (tag === 'ol' && /^\d{1,9}$/.test(node.getAttribute('start') || '')) child.start = node.start;
            if (tag === 'th' || tag === 'td') {
                const alignment = node.getAttribute('align');
                if (alignment === 'left' || alignment === 'center' || alignment === 'right') {
                    child.setAttribute('align', alignment);
                }
            }
            appendApprovedChildren(node, child);
            if (link?.sourceLabel) child.append(' (scSAID)');
            destination.append(child);
        }
    }

    function setHeadingIds(section) {
        const used = new Set(Array.from(document.querySelectorAll('[id]'), node => node.id));
        const headings = new Map();
        for (const heading of section.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
            const base = heading.textContent.toLowerCase().trim().replace(/[^a-z0-9\s-]/g, '')
                .replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'section';
            let id = base;
            for (let i = 1; used.has(id); i++) id = `${base}-${i}`;
            used.add(id);
            heading.id = id;
            heading.tabIndex = -1;
            headings.set(id, heading);
        }
        return headings;
    }

    function fragmentHeading(headings) {
        try {
            return headings.get(decodeURIComponent(location.hash.slice(1)));
        } catch {
            return undefined;
        }
    }

    function setupToc(headings) {
        if (!toc) return;
        const links = new Map();
        for (const [id, heading] of headings) {
            if (heading.tagName !== 'H2') continue;
            const link = document.createElement('a');
            link.className = 'help-sidebar__sublink';
            link.href = `#${id}`;
            link.textContent = heading.textContent;
            links.set(id, link);
            toc.append(link);
        }
        if (!links.size) {
            const message = document.createElement('span');
            message.className = 'help-sidebar__empty';
            message.textContent = 'No sub-sections on this page.';
            toc.append(message);
            return;
        }

        let active;
        function setActive(id) {
            const link = links.get(id);
            if (!link || link === active) return;
            active?.classList.remove('help-sidebar__sublink--active');
            active?.removeAttribute('aria-current');
            link.classList.add('help-sidebar__sublink--active');
            link.setAttribute('aria-current', 'location');
            active = link;
        }

        const first = links.keys().next().value;
        let scrollFrame = 0;

        function updateActive() {
            scrollFrame = 0;
            const margin = Number.parseFloat(getComputedStyle(headings.get(first)).scrollMarginTop) || 0;
            const fragment = fragmentHeading(headings);
            if (links.has(fragment?.id)) {
                const y = window.scrollY;
                const bottom = document.documentElement.scrollHeight - window.innerHeight;
                // The browser clamps anchors near the bottom to its maximum scroll position.
                const desired = Math.max(0, Math.min(bottom, y + fragment.getBoundingClientRect().top - margin));
                if (Math.abs(y - desired) < 3) {
                    setActive(fragment.id);
                    return;
                }
            }
            let current = first;
            for (const id of links.keys()) {
                if (headings.get(id).getBoundingClientRect().top > margin + 2) break;
                current = id;
            }
            setActive(current);
        }

        function scheduleActiveUpdate() {
            if (!scrollFrame) scrollFrame = window.requestAnimationFrame(updateActive);
        }

        const initialId = fragmentHeading(headings)?.id;
        setActive(links.has(initialId) ? initialId : first);
        window.addEventListener('hashchange', scheduleActiveUpdate);
        window.addEventListener('scroll', scheduleActiveUpdate, {passive: true});
        window.addEventListener('resize', scheduleActiveUpdate);
        toc.addEventListener('click', event => {
            const link = event.target.closest('a.help-sidebar__sublink');
            if (!link || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            const id = link.hash.slice(1);
            setActive(id);
            if (event.detail === 0) {
                const heading = headings.get(id);
                heading.focus({preventScroll: true});
                // Let the native link update history before finishing the keyboard jump.
                window.requestAnimationFrame(() => {
                    if (location.hash === link.hash) heading.scrollIntoView({behavior: 'instant'});
                });
            }
        });
    }

    function setState(state) {
        content.dataset.helpState = state;
        if (state === 'loading') {
            content.setAttribute('aria-busy', 'true');
        } else {
            content.classList.remove('panel-loader');
            content.removeAttribute('aria-busy');
            content.removeAttribute('role');
            content.removeAttribute('aria-label');
        }
    }

    async function load() {
        const finishLoading = window.MultiSAIDLoading?.start("Loading help topic…");
        try {
            setState('loading');
            try {
                if (!topics.has(topic) || typeof window.marked?.parse !== 'function') throw new Error();
                const response = await fetch(`/help/${topic}.md`, {headers: {Accept: 'text/markdown'}, redirect: 'error'});
                if (!response.ok) throw new Error();
                const markdown = await response.text();
                if (!markdown.trim()) throw new Error();
                const template = document.createElement('template');
                template.innerHTML = window.marked.parse(markdown);
                const section = document.createDocumentFragment();
                appendApprovedChildren(template.content, section);
                const headings = setHeadingIds(section);
                content.replaceChildren(section);
                setState('ready');
                setupToc(headings);
                fragmentHeading(headings)?.scrollIntoView();
            } catch {
                setState('error');
                const error = document.createElement('p');
                error.className = 'help-content__error';
                error.setAttribute('role', 'status');
                error.textContent = 'Unable to load help content. Refresh this page to try again.';
                content.replaceChildren(error);
            }
        } finally {
            finishLoading?.();
        }
    }

    load();
})();
