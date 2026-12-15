(async () => {
  'use strict';
  const main = document.getElementById('main');
  const catalog = main.querySelector('[data-mirna-catalog]');
  const template = document.getElementById('mirna-detail');
  const records = window.MultiSAIDMirnaMetadata?.samples || {};
  const path = '/assays/mirna/';
  // Keep the independently released sample profiles intact. Matrix-only rows
  // must never be sent to the run-level inventory endpoints.
  const extra = '/data/assay-supplement/20261215-v1/mirna.json';
  let reviewed;
  let indexPending = true;
  const reviewReady = (async () => {
    try {
      const response = await fetch(extra, {signal:AbortSignal.timeout(45000)});
      if (!response.ok) throw Error('Index unavailable');
      const data = await response.json();
      if (data.release !== 'final_review_20261202' ||
          !Object.entries(data.samples).every(([gsm,r])=>/^GSM[0-9]+$/.test(gsm) &&
            r.id === gsm && r.sample === gsm && r.matrixOnly && !records[gsm] &&
            /^GSE[0-9]+$/.test(r.study))) throw Error('Unexpected sample index');
      Object.assign(records,data.samples);
      window.MultiSAIDMirnaReview = reviewed = data;
    } catch {
      const alert = document.createElement('p');
      alert.className = 'mr-note';
      alert.setAttribute('role','status');
      alert.textContent = 'Additional study profiles and clustering are temporarily unavailable. Reload to retry.';
      main.prepend(alert);
    }
  })().finally(() => { indexPending = false; });

  // A pasted comparison partner may be a matrix-only accession.
  window.MultiSAIDMirnaReviewReady = reviewReady;

  async function waitForIndex(signal) {
    if (!indexPending) return;
    const finish = window.MultiSAIDLoading?.start('Loading microRNA study records…', {signal});
    try { await reviewReady; } finally { finish?.(); }
  }
  const titles = {
    expression: 'Expression Explorer', differential: 'Differential Expression',
    targets: 'Targets & Enrichment', 'cross-study': 'Cross-study Evidence', studies: 'Study Index',
  };
  const studyTabs = ['expression','differential','targets'];
  // Sample links also carry browser filters. Only accept unambiguous controls
  // for the named analysis. Shared names (e.g. q, condition) use mr.<tab>.*.
  const sampleTabParams = {
    expression: ['mirna','layer','scale','search','group','color','top','ordination'],
    differential: ['mirna','reverse','fold','show','sign','search'],
    targets: ['reference','direction','evidence','gene','mirnas','score','picked','collection',
      'term','termSearch','qcut','zoom','termZoom'],
    'cross-study': ['analysis','axis','search','focus','picked','term','mirnas','gene',
      'termSearch','qcut','wound','metric','family','cutoff','needle','start','edge','zoom','termZoom'],
    studies: ['profiles','search','topic','available'],
  };
  const anchor = tab => tab === 'expression' ? 'study-expression' : tab;
  const entry = url => url.searchParams.get('tab');
  const sampleID = url => url.searchParams.get('dataset');
  const detail = url => url.searchParams.has('dataset') || Object.hasOwn(titles,entry(url));
  const find = id => document.getElementById(id);
  let active;
  template.remove();

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  function catalogURL(url) {
    const dest = new URL(path, location.origin);
    // Keep list filters when returning from a sample, never copy a DE q-value.
    const keys = !sampleID(url) && entry(url) ? ['study'] :
      ['species','condition','tissue','study','platform','q','page','sort','order','offset'];
    for (const key of keys) if (url.searchParams.has(key)) dest.searchParams.set(key,url.searchParams.get(key));
    return dest;
  }
  function requestCache(signal) {
    const cache = new Map();
    return function read(view, params = {}) {
      const url = '/api/review/mirna/analysis?' + new URLSearchParams({view, ...params});
      if (!cache.has(url)) {
        const priority = sampleID(new URL(location.href)) && !location.hash.startsWith('#study-') &&
            !Object.hasOwn(titles, location.hash.slice(1)) ? 'low' : 'auto';
        const request = fetch(url, {signal, priority, headers:{Accept:'application/json'}}).then(response => {
          if (!response.ok || !response.headers.get('content-type')?.includes('json'))
            throw Error('These results could not be loaded. Retry this section.');
          return response.json();
        });
        if (cache.size >= 16) cache.delete(cache.keys().next().value);
        cache.set(url,request);
        request.catch(() => { if (cache.get(url) === request) cache.delete(url); });
      }
      return cache.get(url);
    };
  }

  // One scroll owner for the sample, asynchronously sized plots and study results.
  function navigation(host, signal) {
    const aside = host.querySelector('.mi-index');
    const nav = aside.querySelector('nav');
    const toggle = aside.querySelector('.analysis-menu-toggle');
    const expanded = () => toggle.getAttribute('aria-expanded') === 'true';
    const setOpen = value => toggle.setAttribute('aria-expanded',String(value));
    toggle.onclick = () => setOpen(!expanded());
    aside.onkeydown = e => {
      if (e.key === 'Escape' && expanded()) { setOpen(false); toggle.focus(); }
    };
    document.addEventListener('click', e => {
      if (!aside.contains(e.target) || e.target.closest('a')) setOpen(false);
    }, {signal});
    let pinned = '', frame = 0;
    const current = () => {
      frame = 0;
      if (signal.aborted) return;
      const links = [...nav.querySelectorAll('a[href^="#"]')];
      const line = innerWidth < 1200 ? 138 : 88;
      let selected;
      for (const link of links) {
        const target = find(link.hash.slice(1));
        if (target && target.getBoundingClientRect().top <= line) selected = link;
      }
      if (scrollY > 0 && scrollY + innerHeight >= document.documentElement.scrollHeight - 2)
        selected = links.at(-1);
      if (pinned) {
        const section = find(pinned)?.closest('.mr-section');
        selected = links.find(a => a.hash === '#' + (section?.id || pinned)) || selected;
      }
      for (const a of links) {
        if (a === selected) {
          if (!a.hasAttribute('aria-current')) {
            a.setAttribute('aria-current','location');
            const rect = a.getBoundingClientRect();
            if (innerWidth >= 1200 && (rect.top < 55 || rect.bottom > innerHeight))
              aside.scrollTop += rect.top - innerHeight / 2;
          }
        } else a.removeAttribute('aria-current');
      }
    };
    const schedule = () => { if (!frame && !signal.aborted) frame = requestAnimationFrame(current); };
    function position() {
      if (signal.aborted) return;
      const target = pinned && find(pinned);
      if (target && host.contains(target)) target.scrollIntoView({block:'start',behavior:'instant'});
      schedule();
    }
    const observer = new ResizeObserver(position);
    for (const item of host.querySelectorAll('#overview,.mi-content > *, .mr-section')) observer.observe(item);
    signal.addEventListener('abort', () => { observer.disconnect(); cancelAnimationFrame(frame); }, {once:true});
    for (const type of ['scroll','resize']) window.addEventListener(type,schedule,{signal,passive:true});
    for (const type of ['wheel','touchstart','pointerdown','keydown'])
      window.addEventListener(type,() => { pinned = ''; },{signal,passive:true});
    function jump(id) {
      setOpen(false);
      pinned = id;
      position();
    }
    return {jump,position};
  }

  function mount(url, back, signal) {
    const host = template.cloneNode(true);
    main.append(host);
    host.hidden = false;
    const nav = host.querySelector('.mi-index nav');
    const work = host.querySelector('#mr-work');
    const read = requestCache(signal);
    const sample = Object.hasOwn(records,sampleID(url)) ? records[sampleID(url)] : null;
    const tab = entry(url);
    const input = url.searchParams;
    const views = new Map();
    const group = element('div');
    group.setAttribute('role','group');
    group.setAttribute('aria-label','Study analyses');
    nav.append(element('h3','Study analyses'),group);
    const overview = host.querySelector('#mi-overview-body');
    const isSample = input.has('dataset');
    const studyID = sample?.study || input.get('study') || input.get('cohort');
    const start = url.hash.slice(1) || (Object.hasOwn(titles,tab) ? anchor(tab) : 'overview');
    if (!isSample) {
      host.classList.add('mr-study-only');
      host.querySelector('.mi-back').href = back.pathname + back.search;
      for (const name of ['expression','network','enrichment']) {
        nav.querySelector('[href="#' + name + '"]').remove();
        find(name).remove();
      }
      const label = element('label','Sample profile ', 'mr-sample-picker');
      const selector = element('select');
      label.append(selector);
      overview.append(label);
      selector.onchange = () => {
        if (selector.value) openSample(selector.value);
      };
    }
    const sections = Object.keys(titles);
    for (const key of sections) {
      const container = element('section',null,'mr-section');
      container.id = anchor(key);
      container.dataset.section = key;
      container.setAttribute('aria-label',titles[key]);
      container.setAttribute('aria-busy','true');
      container.append(element('h2',titles[key]));
      work.append(container);
      const link = element('a',titles[key]);
      link.dataset.tab = key;
      link.href = '#' + container.id;
      group.append(link);
      views.set(key,{container});
    }
    const tracker = navigation(host,signal);
    if (isSample) {
      window.mountMirnaSample({host,signal,back,read,reviewReady,onReady:tracker.position});
    }
    window.arrangeSampleSidebar(host.querySelector('.mi-index'));
    if (!isSample) nav.querySelector('[href="#overview"]').lastChild.textContent = 'Study Overview';
    function studyOverview(id) {
      if (isSample) return;
      const data = window.MultiSAIDMirnaMetadata?.studies[id];
      const hero = find('mi-hero-summary');
      const eyebrow = element('div','microRNA','mi-eyebrow');
      hero.replaceChildren(eyebrow,element('h1',id || 'Study analyses'));
      const studyTitle = data?.title || reviewed?.titles[id];
      if (typeof studyTitle === 'string') hero.append(element('p',studyTitle,'mi-subtitle'));
      document.title = (id || 'Study analyses') + ' · microRNA | MultiSAID';
      const selector = overview.querySelector('select');
      const matches = Object.values(records).filter(r => r.study === id);
      selector.replaceChildren(new Option(matches.length ? 'Select a sample' : 'No sample profiles available',''));
      selector.disabled = !matches.length;
      for (const r of matches) selector.add(new Option([r.id,r.condition,r.tissue].filter(Boolean).join(' · '),r.id));
    }
    // Store each workspace's controls under its own prefix. Catalog search, DE
    // thresholds and sample cluster keys can coexist even in a bookmarked URL.
    const state = new Map();
    const initial = new Map();
    function defaults(key, study) {
      if (!studyTabs.includes(key)) return {};
      return {study, ...(key === 'expression' && sample?.study === study ? {sample:reviewed?.aliases[sample.sample] || sample.sample} : {})};
    }
    function restore(current) {
      for (const key of sections) {
        const prefix = 'mr.' + key + '.';
        const own = [...current.searchParams].filter(([k]) => k.startsWith(prefix));
        state.set(key,own.length ? Object.fromEntries(own.map(([k,v])=>[k.slice(prefix.length),v])) : {...initial.get(key)});
      }
    }
    function save(key, dest) {
      const prefix = 'mr.' + key + '.';
      for (const name of [...dest.searchParams.keys()]) if (name.startsWith(prefix)) dest.searchParams.delete(name);
      for (const [name,value] of Object.entries(state.get(key))) if (value != null) dest.searchParams.set(prefix + name,value);
      // An explicitly cleared filter set must not restore the original deep link.
      if (!Object.keys(state.get(key)).length) dest.searchParams.set(prefix + 'reset','1');
    }
    function paint(key) {
      work.setAttribute('aria-busy','true');
      const view = views.get(key);
      view.snapshot = JSON.stringify(state.get(key));
      const pending = view.render();
      view.pending = pending;
      pending.then(() => {
        if (signal.aborted || view.pending !== pending) return;
        tracker.position();
        work.setAttribute('aria-busy', String([...views.values()].some(v => v.container.getAttribute('aria-busy') === 'true')));
      });
    }
    function update(key, next, replace, reason, to) {
      if (signal.aborted) return;
      const dest = new URL(location.href);
      const affected = new Set([key]);
      const old = state.get(key);
      if (reason === 'reset-section') next = defaults(key,old.study);
      if (studyTabs.includes(key) && next.study && next.study !== old.study) {
        for (const name of studyTabs) {
          affected.add(name);
          state.set(name,defaults(name,next.study));
        }
        studyOverview(next.study);
        if (reason === 'study') next = defaults(key,next.study);
      }
      if (key === 'targets' || key === 'differential') {
        const other = key === 'targets' ? 'differential' : 'targets';
        const linked = state.get(other);
        // Reference targets are independent of DE. Remember the reviewed contrast
        // when following a feature link, then restore it on returning to the set.
        if (linked.study === next.study && !next.contrast && linked.contrast && reason !== 'reset-section')
          next.contrast = linked.contrast;
        if (reason === 'contrast' || reason === 'reset-section' ||
            (reason === 'link' && next.contrast !== linked.contrast)) {
          state.set(other,{study:next.study,contrast:next.contrast});
          affected.add(other);
        }
      }
      state.set(key,next);
      for (const name of affected) save(name,dest);
      if (to) dest.hash = to;
      history[replace ? 'replaceState' : 'pushState'](history.state,'',dest);
      for (const name of affected) paint(name);
      if (to) tracker.jump(to);
    }
    function openStudyLink(target) {
      const key = entry(target);
      const query = Object.fromEntries(target.searchParams);
      delete query.tab;
      const old = state.get(key);
      if (!old) return;
      const study = query.study || old.study;
      const next = key === 'studies' || (key === 'differential' && study === old.study && !query.contrast)
        ? {...old,...query} : {...defaults(key,study),...query};
      if (key === 'expression' && study === old.study && !query.sample && old.sample)
        Object.assign(next,{sample:old.sample,layer:old.layer});
      update(key,next,false,'link',target.hash.slice(1) || anchor(key));
    }
    work.setAttribute('aria-busy','true');
    const ready = (async () => {
      // An individual profile can render independently. Study controls need
      // the complete sample list and pooled-lane aliases before choosing defaults.
      if (indexPending) {
        await waitForIndex(signal);
        if (signal.aborted) return;
      }
      let series = studyID;
      if (!series && !isSample) {
        try {
          const c = await read('catalog');
          series = c.contrasts.find(row=>row.version===input.get('contrast'))?.study ||
            c.studies.find(r=>r.study==='GSE245676')?.study || c.studies[0]?.study;
        } catch { /* Each section has its own retry control. */ }
      }
      if (signal.aborted) return;
      if (isSample && (!sample || input.getAll('dataset').length !== 1)) {
        work.hidden = true;
        group.previousElementSibling.remove();
        group.remove();
        return;
      }
      for (const key of sections) {
        const values = defaults(key,series);
        if (key === tab) {
          for (const [name,value] of input) {
            if (isSample && !sampleTabParams[key].includes(name)) continue;
            if (!name.startsWith('mr.') && !['tab','dataset','v'].includes(name)) values[name] = value;
          }
        }
        if (['targets','differential'].includes(key) && input.has('contrast') &&
            (!isSample || Object.hasOwn(titles,tab))) values.contrast = input.get('contrast');
        initial.set(key,values);
      }
      restore(url);
      studyOverview(state.get('expression').study);
      for (const [key,view] of views) {
        view.render = window.createMirnaSection({
          tab:key,work:view.container,signal,read,
          params:()=>({...state.get(key)}),
          update:(p,replace,reason)=>update(key,p,replace,reason),
        });
        paint(key);
      }
    })();
    tracker.jump(start);
    return {
      jump:tracker.jump,
      open:target=>ready.then(()=>{ if (!signal.aborted) openStudyLink(target); }),
      restore:target=>ready.then(()=>{
        if (signal.aborted) return;
        restore(target);
        studyOverview(state.get('expression').study);
        for (const [key,view] of views) if (view.render && JSON.stringify(state.get(key)) !== view.snapshot) paint(key);
        tracker.jump(target.hash.slice(1) || 'overview');
      }),
    };
  }

  async function show(url, previous) {
    active?.controller.abort();
    find('mirna-detail')?.remove();
    const controller = new AbortController();
    const signal = controller.signal;
    active = {controller, url};
    // A missing accession may be a matrix column. Never query run-level
    // endpoints for that accession before resolving the study index.
    if (indexPending && !Object.hasOwn(records, sampleID(url))) {
      await waitForIndex(signal);
      if (signal.aborted) return;
    }
    catalog.hidden = detail(url);
    catalog.replaceChildren();
    window.scrollTo({top:0,behavior:'instant'});
    if (!catalog.hidden) {
      document.title = 'Browse microRNA Datasets | MultiSAID';
      window.mountMirnaCatalog(catalog,signal);
      if (url.hash === '#catalog-search') find('inventory-find-dataset').click();
      return;
    }
    const back = previous && !detail(previous) ? catalogURL(previous) : catalogURL(url);
    active.page = mount(url,back,signal);
  }
  function visit(target) {
    const previous = new URL(location.href);
    history.pushState(null,'',target);
    show(target,previous);
  }
  function openSample(id) {
    const target = catalogURL(new URL(location.href));
    target.searchParams.set('dataset',id);
    visit(target);
  }
  // Handle internal destinations only. Downloads, external resources and
  // explicit open-in-new-tab gestures retain the browser's native behavior.
  main.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest('a[href]');
    if (!link || link.hasAttribute('download') || link.hasAttribute('target')) return;
    const raw = link.getAttribute('href');
    const target = new URL(raw, location.href);
    if (target.origin !== location.origin || ![path,path+'index.html'].includes(target.pathname)) return;
    if (active?.page && raw.startsWith('#')) {
      event.preventDefault();
      if (target.hash !== location.hash) history.pushState(history.state,'',target);
      active.page.jump(target.hash.slice(1));
      return;
    }
    event.preventDefault();
    if (active?.page && Object.hasOwn(titles,entry(target)) && !sampleID(target)) active.page.open(target);
    else if (active?.page && sampleID(target) && !entry(target) && !target.searchParams.has('profilePeer'))
      openSample(sampleID(target));
    else visit(target);
  });
  const search = find('inventory-find-dataset');
  search?.parentElement.addEventListener('click', event => {
    if (!active?.page || !search.contains(event.target)) return;
    event.stopPropagation();
    event.preventDefault();
    const back = new URL(find('mirna-detail').querySelector('.mi-back').href);
    back.hash = 'catalog-search';
    visit(back);
  },true);
  window.addEventListener('popstate', () => {
    const url = new URL(location.href);
    if (active?.page && detail(url) && sampleID(active.url) === sampleID(url) &&
        entry(active.url) === entry(url) && active.url.searchParams.get('profilePeer') === url.searchParams.get('profilePeer')) {
      active.page.restore(url);
    } else show(url);
  });
  const url = new URL(location.href);
  // Old links from the study column identify both a GEO series and a GSM.
  // Keep their exact sample when a corresponding profile is available.
  const legacyID = url.searchParams.get('sample');
  if (legacyID && !sampleID(url) && !Object.hasOwn(records, legacyID)) {
    await waitForIndex();
    if (url.href !== location.href) return;
  }
  if (entry(url) === 'expression' && !sampleID(url) && records[legacyID]?.study === url.searchParams.get('study')) {
    const old = new URLSearchParams(url.search);
    url.search = '';
    url.searchParams.set('dataset',legacyID);
    for (const [name,value] of old) {
      if (name.startsWith('mr.')) url.searchParams.set(name,value);
      else if (name !== 'tab') url.searchParams.set('mr.expression.' + name,value);
    }
    if (!url.hash) url.hash = 'study-expression';
    history.replaceState(null,'',url);
  }
  if (url.searchParams.has('sample') && !detail(url)) {
    url.searchParams.set('dataset',url.searchParams.get('sample'));
    url.searchParams.delete('sample');
    history.replaceState(null,'',url);
  }
  show(url);
})();
