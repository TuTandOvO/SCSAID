// Demo section tracking (assets/dataset-scroll.js).
window.trackDatasetSections = function (sidebar, sectionLinks = sidebar.querySelectorAll('nav a')) {
  const links = [...sectionLinks];
  const targets = links.map(link => document.getElementById(link.hash.slice(1)));
  const header = document.querySelector('[data-st-demo-header]');
  let pending = false;
  let pinned = null, lastPosition, lastMargin;
  function measure(node) {
    return [node.getBoundingClientRect().top + scrollY, parseFloat(getComputedStyle(node).scrollMarginTop) || 0];
  }
  function remember(node) {
    pinned = node;
    [lastPosition,lastMargin] = measure(node);
  }
  function pin(node, behavior) {
    remember(node);
    node.scrollIntoView({behavior});
    schedule();
  }
  function layoutChanged() {
    if (getComputedStyle(sidebar).position === 'sticky') {
      document.documentElement.style.setProperty('--dataset-mobile-index',sidebar.offsetHeight + 'px');
    }
    if (pinned) {
      const [position,margin] = measure(pinned);
      if (Math.abs(position-lastPosition) > 1 || margin !== lastMargin) pin(pinned,'instant');
    }
    schedule();
  }
  function release() {
    if (pinned) { pinned = null; schedule(); }
  }
  for (const event of ['wheel','touchstart','pointerdown','keydown'])
    window.addEventListener(event,release,{passive:true});
  function sync() {
    pending = false;
    const mobileNav = getComputedStyle(sidebar).position === 'sticky' ? sidebar.offsetHeight : 0;
    const line = header.offsetHeight + mobileNav + 18;
    const remaining = document.documentElement.scrollHeight - innerHeight - scrollY;
    let current;
    if (remaining <= 1) {
      // Several short sections can share the same final scroll position.
      const top = pinned?.getBoundingClientRect().top;
      current = top >= lastMargin - 2 && top < innerHeight ? pinned : targets.at(-1);
    } else {
      current = targets.filter(node => {
        const {top, bottom} = node.getBoundingClientRect();
        return top <= line || (top - line > remaining && bottom <= innerHeight);
      }).at(-1) || targets[0];
    }
    for (const link of links) {
      const active = link.hash.slice(1) === current.id;
      const changed = active && !link.classList.contains('active');
      link.classList.toggle('active', active);
      if (changed && ((!mobileNav && sidebar.classList.contains('epi-assay-index')) || sidebar.querySelector('.st-module-index'))) {
        const item = link.getBoundingClientRect();
        const bounds = sidebar.getBoundingClientRect();
        if (mobileNav) {
          const strip = link.closest('.st-module-index');
          if (item.left < bounds.left) strip.scrollLeft += item.left - bounds.left;
          else if (item.right > bounds.right) strip.scrollLeft += item.right - bounds.right;
        } else if (item.bottom > bounds.bottom) sidebar.scrollTop += item.bottom - bounds.bottom + 8;
        else if (item.top < bounds.top) sidebar.scrollTop += item.top - bounds.top - 8;
      }
      if (active) {
        link.setAttribute('aria-current', 'location');
        const nav = link.parentElement;
        if (mobileNav && nav.scrollWidth > nav.clientWidth) {
          if (link.offsetLeft < nav.scrollLeft) nav.scrollLeft = link.offsetLeft;
          else if (link.offsetLeft + link.offsetWidth > nav.scrollLeft + nav.clientWidth)
            nav.scrollLeft = link.offsetLeft + link.offsetWidth - nav.clientWidth;
        }
      } else link.removeAttribute('aria-current');
    }
  }
  function schedule() {
    if (!pending) { pending = true; requestAnimationFrame(sync); }
  }
  document.addEventListener('click', event => {
    const anchor = event.target.closest('a[href^="#"]');
    const target = anchor && targets.find(section => '#' + section.id === anchor.hash);
    if (!target || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (location.hash !== anchor.hash) history.pushState(null, '', anchor.hash);
    pin(target,matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth');
    document.dispatchEvent(new CustomEvent('st:section',{detail:target.id}));
    const heading = target.querySelector('h1,h2');
    if (!heading) return;
    heading.tabIndex = -1;
    heading.focus({preventScroll:true});
  });
  window.addEventListener('scroll', schedule, {passive:true});
  window.addEventListener('popstate', () => {
    const target = targets.find(node => '#' + node.id === location.hash);
    if (target) remember(target);
    else pinned = null;
    schedule();
  });
  const observer = new ResizeObserver(layoutChanged);
  for (const node of [sidebar, header, document.getElementById('main-content'), ...targets]) observer.observe(node);
  window.addEventListener('resize',layoutChanged);
  const initial = targets.find(node => '#' + node.id === location.hash);
  if (initial) pin(initial,'instant');
  sync();
};

// Demo sidebar icons (st/assets/details-sidebar.js).
(() => {
const paths = {
browser:'<path d="M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3M7 12h10"/>',
bars:'<g fill="currentColor" stroke="none"><rect x="2" y="10" width="5" height="11" rx="1.4"/><rect x="9.5" y="3" width="5" height="18" rx="1.4"/><rect x="17" y="7" width="5" height="14" rx="1.4"/></g>',
table:'<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 10h18M9 3v18"/>',
overview:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v1"/>',
molecular:'<path d="M4 17V9m5 8V5m6 12v-6m5 6V3"/>',
architecture:'<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>',
interactions:'<circle cx="5" cy="5" r="2"/><circle cx="19" cy="5" r="2"/><circle cx="12" cy="19" r="2"/><path d="M7 5h10M6 7l5 10m7-10-5 10"/>',
regions:'<path d="M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6"/><rect x="8" y="8" width="8" height="8" rx="1"/>',
'cross-study':'<rect x="3" y="4" width="7" height="16" rx="1"/><rect x="14" y="4" width="7" height="16" rx="1"/><path d="M6 9h1m10 6h1M10 12h4"/>',
scatter:'<path d="M3 3v18h18"/><circle cx="7" cy="14" r="1"/><circle cx="12" cy="8" r="1"/><circle cx="17" cy="12" r="1"/><circle cx="19" cy="5" r="1"/>',
tree:'<circle cx="12" cy="4" r="2"/><circle cx="4" cy="18" r="2"/><circle cx="12" cy="18" r="2"/><circle cx="20" cy="18" r="2"/><path d="M12 6v10M4 16v-5h16v5"/>',
sub:'<path d="M5 4v8h14m-4-4 4 4-4 4"/>'
};

  const destinations = {
    index:'overview', overview:'overview', genome:'regions', expression:'molecular',
    landscape:'architecture', differential:'molecular', network:'interactions',
    enrichment:'cross-study', integration:'interactions'
  };
  function icon(key) {
    return '<svg class="st-reference-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths[key] + '</svg>';
  }
  function styleSidebar(sidebar) {
    if (!sidebar) return;
    sidebar.classList.add('st-reference-sidebar');
    sidebar.querySelectorAll('.details-sidebar__title').forEach((title, index) => {
      if (index === 0) title.textContent = 'Analyses';
      else title.remove();
    });
    for (const link of sidebar.querySelectorAll('.details-nav-item')) {
      if (link.querySelector('svg')) continue;
      const destination = (link.dataset.destination || 'overview').split('/')[0];
      const miIcons = document.body.dataset.omics === 'mirna' ? {network:'tree', enrichment:'scatter'} : {};
      const key = link.dataset.icon || (link.closest('.st-subnav') ? 'sub' : miIcons[destination] || destinations[destination] || 'overview');
      link.insertAdjacentHTML('afterbegin', icon(key));
    }
    for (const button of sidebar.querySelectorAll('.st-nav-toggle')) {
      if (button.querySelector('svg')) continue;
      const label = document.createElement('div');
      label.className = 'st-reference-label';
      for (const node of [...button.childNodes]) if (node.nodeType === 3) label.append(node);
      button.prepend(label);
      const group = button.closest('[data-group]').dataset.group;
      button.insertAdjacentHTML('afterbegin', icon(paths[group] ? group : destinations[group] || 'sub'));
    }
  }
  window.styleAnalysesSidebar = styleSidebar;
  styleSidebar(document.querySelector('.details-sidebar'));
})();

// Demo expanded navigation with live dataset, gene and catalog-return URLs.
(() => {
    const main = document.querySelector('[data-st-shell]');
    const sidebar = main?.querySelector('[data-st-navigation]');
    if (!sidebar) return;

    const base = '/assays/spatial/';
    const page = main.dataset.stShell;
    const groups = {
        regions: ['Interactive Region Explorer', [
            ['roi-selection', 'ROI Selection'],
            ['region-comparison', 'Region Comparison'],
        ]],
        'cross-study': ['Cross-study Explorer', [['cross-study-comparison', 'Cross-study Comparison']]],
        molecular: ['Spatial Molecular Patterns', [
            ['deg', 'Differentially Expressed Genes (DEGs)'],
            ['svg-go', 'SVG → GO'],
            ['pathways', 'Spatially Variable Pathways'],
        ]],
        architecture: ['Tissue Architecture', [
            ['cell-distribution', 'Cell-type Distribution'],
            ['domains', 'Spatial Domains'],
            ['niches', 'Niche Discovery'],
        ]],
        interactions: ['Spatial Interactions', [
            ['neighborhood', 'Neighborhood Enrichment'],
            ['cci', 'Spatial CCI'],
            ['gradients', 'Spatial Gradients'],
        ]],
    };

    const routes = [];
    const sectionLinks = [];
    function link(text, destination, section, className) {
        const anchor = document.createElement('a');
        anchor.textContent = text;
        anchor.className = className;
        routes.push({anchor, destination, section});
        return anchor;
    }

    const back = link('Sample Browser', 'browser', null, 'sample-browser-back');
    const title = document.createElement('p');
    title.className = 'details-sidebar__title';
    title.textContent = 'Analyses';
    const menu = document.createElement('div');
    menu.className = 'st-module-index';
    const overview = document.createElement('nav');
    overview.setAttribute('aria-label', 'Atlas Explorer');
    const overviewLink = link('Sample Overview', 'details', 'sample-overview', 'details-nav-item');
    if (page === 'details') sectionLinks.push(overviewLink);
    overview.append(overviewLink);
    menu.append(overview);

    for (const [key, [name, sections]] of Object.entries(groups)) {
        const group = document.createElement('section');
        group.className = 'st-nav-group';
        group.dataset.group = key;
        const moduleLink = link(name, key, sections[0][0], 'details-nav-item st-module-name');
        moduleLink.dataset.icon = key;
        const nav = document.createElement('nav');
        nav.className = 'st-subnav';
        nav.setAttribute('aria-label', name);
        for (const [section, label] of sections) {
            const anchor = link(label, key, section, 'details-nav-item');
            if (page === key) sectionLinks.push(anchor);
            nav.append(anchor);
        }
        group.append(moduleLink, nav);
        menu.append(group);
    }

    sidebar.classList.add('details-sidebar');
    sidebar.replaceChildren(back, title, menu);
    window.styleAnalysesSidebar(sidebar);
    document.body.classList.add('st-expanded-index');

    // Keep the active analytical context on sample-to-comparison transitions.
    const topics = {
        'spatial-map': 'expression', 'region-markers': 'architecture', 'roi-selection': 'expression',
        'svg-go': 'molecular', pathways: 'molecular', domains: 'architecture',
        niches: 'microenvironment', 'cell-distribution': 'microenvironment',
        neighborhood: 'interactions', cci: 'interactions', gradients: 'interactions',
    };
    const compareLinks = [];
    for (const section of Object.keys(topics)) {
        const heading = document.querySelector(`#${section} > h2, #${section} > .analysis-panel__header h2`);
        if (!heading) continue;
        const anchor = document.createElement('a');
        anchor.className = 'st-compare-link';
        anchor.textContent = 'Compare across studies';
        heading.classList.add('st-with-compare');
        heading.append(anchor);
        compareLinks.push({anchor, section});
    }
    function carryComparison(target, url, sample, section) {
        const params = target.searchParams;
        const input = url.searchParams;
        const source = document.getElementById(section);
        const selected = source?.querySelector('.sg-card a[href*="details.html"][href*="gene="]');
        const symbol = selected && new URL(selected.href).searchParams.get('gene');
        if (symbol) params.set('gene', symbol);
        const layer = document.getElementById('ov-layer')?.value || input.get('layer');
        const mapTopic = layer === 'domain' ? 'architecture' :
            ['cell','fine','niche','reference','authorFractions'].includes(layer) ? 'microenvironment' : 'expression';
        params.set('topic', section === 'spatial-map' ? mapTopic : topics[section] || input.get('topic') || 'expression');
        if (topics[section]) params.set('from', section);
        const cohort = new Set([sample, ...input.getAll('sample'), input.get('compare')].filter(Boolean));
        for (const member of cohort) params.append('sample', member);
    }

    let selectedSlide;
    const catalog = new URL(location.href);
    const direct = catalog.searchParams;
    // Resolve historical links before any of the live panels choose a sample.
    if (!direct.get('dataset') && !direct.get('id') && direct.get('slide')) {
        direct.set('dataset',direct.get('slide'));
        history.replaceState(history.state,'',catalog);
    }
    const chapter=Object.entries(groups).find(([,group])=>group[1].some(([id])=>'#'+id===catalog.hash));
    if (chapter && chapter[0]!==page) {
        catalog.pathname=base+chapter[0]+'.html';
        location.replace(catalog.href);
        return;
    }
    function carryFraction(target, source) {
        if (source.get('layer') === 'authorFractions' && source.has('fraction')) {
            target.set('fraction',source.get('fraction'));
        } else target.delete('fraction');
    }
    function updateLinks() {
        const url = new URL(location.href);
        const currentDataset = selectedSlide ?? url.searchParams.get('dataset') ?? url.searchParams.get('id');
        const gene = url.searchParams.get('gene');
        const returnValue = url.searchParams.get('return');
        let returnUrl;
        if (returnValue?.startsWith(base + '?')) {
            const candidate = new URL(returnValue, url);
            if (candidate.origin === url.origin && candidate.pathname === base) returnUrl = candidate;
        }
        for (const {anchor, destination, section} of routes) {
            if (destination === page) {
                if (!url.hash.startsWith('#cross-study-comparison?')) anchor.href = '#' + section;
                else anchor.href=url.href;
                continue;
            }
            if (destination === 'browser') {
                const browser = returnUrl ? new URL(returnUrl) : new URL(base,url);
                for (const key of ['gene','assembly','chrom','start','end','library','experiment','methylome','compare','slide','layer']) {
                    if (url.searchParams.has(key)) browser.searchParams.set(key,url.searchParams.get(key));
                }
                carryFraction(browser.searchParams,url.searchParams);
                // A comparison may exceed the request-line limit. Its full
                // ordered selection lives in the URL fragment in that case.
                const ids=url.hash.startsWith('#cross-study-comparison?')
                    ? new URLSearchParams(url.hash.split('?')[1]).getAll('sample')
                    : url.searchParams.getAll('sample');
                browser.searchParams.delete('picked');
                if (page==='cross-study') browser.searchParams.delete('compare');
                for (const id of ids) browser.searchParams.append('picked',id);
                browser.hash='dataset-preview';
                if (browser.search.length>5500 && ids.length) {
                    browser.searchParams.delete('picked');
                    browser.hash='dataset-preview?'+new URLSearchParams(ids.map(id=>['picked',id]));
                }
                anchor.href = browser.pathname + browser.search + browser.hash;
                continue;
            }
            if (page==='cross-study' && !currentDataset) {
                anchor.removeAttribute('href');
                anchor.setAttribute('aria-disabled','true');
                anchor.title='Select a sample in the catalog first.';
                continue;
            }
            anchor.removeAttribute('aria-disabled');
            anchor.removeAttribute('title');
            const target = new URL(`${base}${destination}.html`, url);
            if (currentDataset) target.searchParams.set('dataset', currentDataset);
            if (gene) target.searchParams.set('gene', gene);
            for (const key of ['assembly','chrom','start','end','library','experiment','methylome','compare','slide','layer']) {
                if (url.searchParams.has(key)) target.searchParams.set(key,url.searchParams.get(key));
            }
            carryFraction(target.searchParams,url.searchParams);
            if (returnUrl) target.searchParams.set('return', returnUrl.pathname + returnUrl.search);
            if (destination === 'cross-study') {
                carryComparison(target, url, currentDataset, url.hash.slice(1));
            } else {
                for (const sample of url.searchParams.getAll('sample')) target.searchParams.append('sample', sample);
                if (url.searchParams.has('topic')) target.searchParams.set('topic', url.searchParams.get('topic'));
            }
            target.hash = section;
            anchor.href = target.href;
        }
        for (const {anchor, section} of compareLinks) {
            const target = new URL(routes.find(r => r.destination === 'cross-study').anchor.href);
            target.searchParams.delete('sample');
            target.searchParams.delete('gene');
            if (gene) target.searchParams.set('gene', gene);
            carryComparison(target, url, currentDataset, section);
            if (anchor.href !== target.href) anchor.href = target.href;
        }
    }

    const url = new URL(location.href);
    if (groups[page] && url.searchParams.has('tab')) {
        const tab = url.searchParams.get('tab');
        const section = /^\d+$/.test(tab) ? groups[page][1][Number(tab)]?.[0] : null;
        if (!url.hash && section) url.hash = section;
        url.searchParams.delete('tab');
        history.replaceState(history.state, '', url);
    }
    updateLinks();
    document.addEventListener('st:section', updateLinks);
    document.addEventListener('st:clear-selection',()=>{ selectedSlide=undefined; updateLinks(); });
    if (compareLinks.length) {
        window.addEventListener('hashchange', updateLinks);
        document.addEventListener('st:review-ready', updateLinks);
        // A clicked SVG or marker opens a local expression panel without navigating.
        const observer = new MutationObserver(mutations => {
            if (mutations.some(m => m.type==='attributes' || [...m.addedNodes].some(node =>
                node.nodeType===1 && (node.matches('a[href*="details.html"]') || node.querySelector('a[href*="details.html"]'))))) updateLinks();
        });
        for (const {section} of compareLinks) {
            observer.observe(document.getElementById(section), {attributes: true, attributeFilter: ['href'], childList:true, subtree: true});
        }
    }
    document.addEventListener('multisaid:spatial-slide', event => {
        selectedSlide = event.detail?.sample || undefined;
        updateLinks();
    });
    document.addEventListener('multisaid:spatial-feature', updateLinks);
    window.addEventListener('popstate', () => {
        selectedSlide = undefined;
        updateLinks();
    });

    document.addEventListener('DOMContentLoaded', () => {
        const linked = sectionLinks.filter(anchor => document.getElementById(anchor.hash.slice(1)));
        if (linked.length) window.trackDatasetSections(sidebar, linked);
    }, {once: true});
})();
