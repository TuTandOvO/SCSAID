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
  // A browser filter named study, q or condition is independent of the
  // current analysis. Carry only allow-listed catalogue filters across scopes.
  function catalogURL(url) {
    const dest = new URL(path, location.origin);
    const from = url.searchParams.get('browse');
    const source = from !== null ? new URLSearchParams(from) : url.searchParams;
    const keys = from === null && !sampleID(url) && entry(url) ? ['study'] :
      ['species','condition','tissue','study','platform','q','page','sort','order','offset'];
    for (const key of keys) if (source.has(key)) dest.searchParams.set(key,source.get(key));
    return dest;
  }
  window.mirnaStudyBrief = (study, record) => {
    const box = element('section', null, 'mi-study');
    box.id = 'study-record';
    window.renderStudyOverview(box, { title:study?.title, summary:study?.summary,
      design:study?.overall_design, pmids:study?.pmids });
    const sources = element('section', null, 'study-supplement');
    sources.setAttribute('aria-label','Data source');
    const line = element('p');
    for (const [label,id] of [['GEO series',record.study],['GEO sample',record.id]]) {
      if (!id) continue;
      const link = element('a',id);
      link.href = 'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=' + encodeURIComponent(id);
      line.append((line.childNodes.length ? ' · ' : '') + label + ' ',link);
    }
    sources.append(line);
    const group = document.createDocumentFragment();
    group.append(box,sources);
    return group;
  };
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
        selected = links.find(a => a.hash === '#' + (section?.id || (pinned === 'network' ? 'enrichment' : pinned))) || selected;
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
    const overview = host.querySelector('#mi-overview-body');
    const isSample = input.has('dataset');
    const valid = !isSample || (sample && input.getAll('dataset').length === 1);
    const studyID = isSample ? sample?.study : input.get('study') ||
      input.get('cohort') || input.get('mr.expression.study');
    const start = url.hash.slice(1) || (Object.hasOwn(titles,tab) ? anchor(tab) : 'overview');
    const profile = Boolean(sample && !sample.matrixOnly && valid);
    const unscoped = !isSample && !studyID && !input.has('contrast');
    const referenceOnly = unscoped && tab === 'targets' && input.has('reference');
    const directory = unscoped && !referenceOnly;
    const sections = !valid ? [] : referenceOnly ? ['targets','studies']
      : Object.keys(titles).filter(key => !directory || !studyTabs.includes(key));
    const scope = element('div', null, 'mr-context');
    function selector(title,id) {
      const label = element('label',title);
      const select = element('select');
      select.id = id;
      select.disabled = true;
      select.add(new Option('Loading…',''));
      label.append(select);
      scope.append(label);
      return select;
    }
    const studies = selector('Study','mr-study-choice');
    const profiles = selector('Sample','mr-sample-choice');
    function group(label,icon) {
      const heading = element('h3',icon);
      const list = element('div');
      list.setAttribute('role','group');
      list.setAttribute('aria-label',label);
      nav.append(heading,list);
      return list;
    }
    host.querySelector('.mi-back').href = back.pathname + back.search;
    if (!profile) {
      for (const name of ['expression','network','enrichment']) find(name).remove();
    }
    if (isSample) window.mountMirnaSample({host,signal,back,read,reviewReady,onReady:()=>tracker.position()});
    if (valid && !unscoped) {
      const list = group('Study and sample','Data exploration');
      const add = (key,label) => {
        const link = element('a',label,'mi-subsection');
        link.href = '#' + key;
        list.append(link);
      };
      add('study-record','Study design');
      if (sample) add('sample-qc','Metadata & QC');
      if (profile) {
        add('expression','Sample expression');
        add('enrichment','Reference evidence');
      }
    }
    let list;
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
      if (referenceOnly && key === 'targets') list = group('Species reference','Species reference');
      if (referenceOnly && key === 'studies') list = group('Workspace','Workspace');
      if (key === 'expression') list = group('Study analyses','Study analyses');
      if (key === 'cross-study') list = group('Across studies','Workspace');
      list.append(link);
      views.set(key,{container});
    }
    const tracker = navigation(host,signal);
    window.arrangeSampleSidebar(host.querySelector('.mi-index'));
    for (const heading of nav.querySelectorAll('h3')) {
      heading.lastChild.textContent = heading.nextElementSibling.getAttribute('aria-label');
    }
    nav.querySelector('[href="#overview"]').lastChild.textContent = 'Overview';
    nav.prepend(scope);
    if (!valid) {
      work.hidden = true;
      scope.hidden = true;
      return {jump:tracker.jump, restore:()=>tracker.jump('overview')};
    }
    let series = studyID;
    function context(c) {
      const rows = c?.studies || [...new Set(Object.values(records).map(r => r.study))].map(study=>({study}));
      const row = rows.find(r=>r.study===series);
      const matches = Object.values(records).filter(r => r.study === series);
      studies.replaceChildren(new Option('Select a study',''));
      for (const r of rows) {
        const option = new Option([r.study,r.domain?.replaceAll('_',' ')].filter(Boolean).join(' · '),r.study);
        option.title = r.study_title || r.study;
        studies.add(option);
      }
      studies.value = row ? series : '';
      studies.disabled = !rows.length;
      studies.onchange = () => {
        const current = nav.querySelector('[aria-current]')?.dataset.tab;
        changeScope(studies.value,'',studyTabs.includes(current) ? current : 'expression');
      };
      profiles.replaceChildren(new Option(matches.length ? 'Study only' : 'No sample profiles',''));
      for (const r of matches) profiles.add(new Option([r.id,r.condition,r.tissue].filter(Boolean).join(' · '),r.id));
      profiles.disabled = !matches.length;
      profiles.value = sample?.id || '';
      profiles.parentElement.hidden = !series;
      profiles.onchange = () => changeScope(series,profiles.value,'overview');
      if (isSample) return;
      const data = window.MultiSAIDMirnaMetadata?.studies[series];
      const hero = find('mi-hero-summary');
      const title = series || (referenceOnly ? 'Mature microRNA reference' : 'Study Index');
      hero.replaceChildren(element('div','microRNA','mi-eyebrow'),element('h1',title));
      const studyTitle = data?.title || row?.study_title || reviewed?.titles[series];
      const note = referenceOnly ? 'Species-wide targets are independent of study comparisons. Choose a study to view its own results.'
        : directory ? 'Select a study to explore its expression data, comparisons and sample profiles.'
        : studyTitle || 'Select an indexed study in the analysis menu.';
      hero.append(element('p',note,'mi-subtitle'));
      document.title = title + ' · microRNA | MultiSAID';
      if (!row && !unscoped) {
        nav.querySelector('[href="#study-record"]')?.remove();
      }
      if (row) {
        overview.replaceChildren(window.mirnaStudyBrief({...data,title:studyTitle},{study:series}));
        const info = element('p',matches.length ?
          'Study-level results. Choose a sample in the analysis menu to inspect its individual profile and QC.'
          : 'No individual sample profiles are indexed for this study. See the study coverage and exclusions.','mi-layer');
        overview.append(info);
      }
    }
    // Store each workspace's controls under its own prefix. Catalog search, DE
    // thresholds and sample cluster keys can coexist even in a bookmarked URL.
    const state = new Map();
    const initial = new Map();
    function defaults(key, study) {
      if (referenceOnly && key === 'targets') return {reference:input.get('reference')};
      if (!studyTabs.includes(key)) return {};
      return {study, ...(key === 'expression' && sample && sample.study === study ? {sample:reviewed?.aliases[sample.sample] || sample.sample} : {})};
    }
    function changeScope(id, gsm, key, source) {
      const dest = new URL(path,location.origin);
      const query = dest.searchParams;
      query.set('browse',back.searchParams.toString());
      if (gsm) query.set('dataset',gsm);
      else {
        query.set('tab',id ? key === 'overview' ? 'expression' : key : 'studies');
        if (id) query.set('study',id);
      }
      if (id && !gsm && source) {
        for (const [k,v] of source.searchParams) if (k !== 'tab') query.set(k,v);
      }
      for (const [name,value] of state) {
        if (studyTabs.includes(name) && id !== series) continue;
        const next = {...value};
        if (name === 'expression' && sample?.id !== gsm && id === series) {
          const target = reviewed?.aliases[gsm] || gsm;
          delete next.sample;
          if (target) {
            next.sample = target;
            delete next.condition;
            const layer = catalogData?.layers.find(r=>r.id===next.layer);
            if (!layer?.samples.includes(target)) {
              delete next.layer;
              delete next.scale;
              delete next.ordination;
            }
          }
        }
        for (const [k,v] of Object.entries(next)) if (v != null) query.set('mr.'+name+'.'+k,v);
      }
      if (gsm && source) {
        for (const k of ['mirna','profilePeer','profileSearch','target_mirna','target_gene',
          'enrich_mirna','enrich_pathway','enrich_top','enrich_filter']) if (source.searchParams.has(k)) query.set(k,source.searchParams.get(k));
      }
      dest.hash = source?.hash || (id ? anchor(key) : 'studies');
      visit(dest);
    }
    function restore(current) {
      for (const key of sections) {
        const prefix = 'mr.' + key + '.';
        const own = [...current.searchParams].filter(([k]) => k.startsWith(prefix));
        const saved = Object.fromEntries(own.map(([k,v])=>[k.slice(prefix.length),v]));
        const scoped = studyTabs.includes(key);
        // Reject stale state from legacy links that mixed different cohorts.
        state.set(key,own.length && !(scoped && saved.study && saved.study !== series)
          ? {...(scoped ? {study:series} : {}),...saved} : {...initial.get(key)});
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
      if (!referenceOnly && (key === 'targets' || key === 'differential')) {
        const other = key === 'targets' ? 'differential' : 'targets';
        const linked = state.get(other);
        // Reference targets are independent of DE. Remember the reviewed contrast
        // when following a feature link, then restore it on returning to the set.
        if (linked.study === next.study && !next.contrast && linked.contrast && reason !== 'reset-section')
          next.contrast = linked.contrast;
        if (reason === 'contrast' || reason === 'reset-section' ||
            (reason === 'link' && next.contrast !== linked.contrast)) {
          // Keep compatible thresholds and display choices, never a row ID
          // or a direction-dependent target selection from another contrast.
          const related = {...linked,study:next.study,contrast:next.contrast};
          if (other === 'differential') delete related.mirna;
          else if (!related.reference) {
            for (const k of ['direction','mirnas','picked','gene','term','offset']) delete related[k];
          }
          state.set(other,related);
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
      const study = query.study || series;
      if (studyTabs.includes(key) && (study !== series || !old)) {
        changeScope(study,'',key,target);
        return;
      }
      if (!old) return;
      const next = {...old,...query};
      if (key === 'expression' && query.mirna && !query.search) delete next.search;
      if (key === 'targets') {
        for (const k of ['reference','direction','mirnas','gene','term','picked','offset','termSearch'])
          if (!Object.hasOwn(query,k)) delete next[k];
        if (query.term && !query.collection) next.collection = 'GO';
      }
      update(key,next,false,'link',target.hash.slice(1) || anchor(key));
    }
    work.setAttribute('aria-busy','true');
    let catalogData;
    const ready = (async () => {
      // An individual profile can render independently. Study controls need
      // the complete sample list and pooled-lane aliases before choosing defaults.
      if (indexPending) {
        await waitForIndex(signal);
        if (signal.aborted) return;
      }
      try {
        catalogData = await read('catalog');
        if (!series && !unscoped)
          series = catalogData.contrasts.find(row=>row.version===input.get('contrast'))?.study;
      } catch { /* Sample data and retry controls are independent of this request. */ }
      if (signal.aborted) return;
      context(catalogData);
      for (const key of sections) {
        const values = defaults(key,series);
        if (key === tab) {
          for (const [name,value] of input) {
            if (isSample && !sampleTabParams[key].includes(name)) continue;
            if (!name.startsWith('mr.') && !['tab','dataset','browse','v'].includes(name)) values[name] = value;
          }
        }
        if (['targets','differential'].includes(key) && input.has('contrast') &&
            (!isSample || Object.hasOwn(titles,tab))) values.contrast = input.get('contrast');
        initial.set(key,values);
      }
      restore(url);
      for (const [key,view] of views) {
        if (studyTabs.includes(key) && !referenceOnly && !series) {
          view.container.append(element('p',catalogData ?
            'This comparison is not indexed. Select a study to inspect its results.' :
            'The comparison index is unavailable. Reload to retry.','mr-note'));
          view.container.setAttribute('aria-busy','false');
          continue;
        }
        view.render = window.createMirnaSection({
          tab:key,work:view.container,signal,read,
          params:()=>({...state.get(key)}),
          update:(p,replace,reason)=>update(key,p,replace,reason),
        });
        paint(key);
      }
    })();
    tracker.jump(directory && studyTabs.includes(tab) ? 'studies' : start);
    return {
      jump:tracker.jump,
      sample:target=>ready.then(()=>{
        if (signal.aborted) return;
        const gsm = sampleID(target);
        changeScope(records[gsm]?.study,gsm,'overview',target);
      }),
      open:target=>ready.then(()=>{ if (!signal.aborted) openStudyLink(target); }),
      restore:target=>ready.then(()=>{
        if (signal.aborted) return;
        restore(target);
        for (const [key,view] of views) if (view.render && JSON.stringify(state.get(key)) !== view.snapshot) paint(key);
        tracker.jump(target.hash.slice(1) || start);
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
    if (active?.page?.open && Object.hasOwn(titles,entry(target)) && !sampleID(target)) active.page.open(target);
    else if (active?.page?.sample && sampleID(target) && !entry(target)) active.page.sample(target);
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
        entry(active.url) === entry(url) &&
        ['study','profilePeer','profileSearch','mirna','browse','cohort','target_mirna','target_gene',
         'enrich_mirna','enrich_pathway','enrich_top','enrich_filter','contrast','reference']
          .every(k=>active.url.searchParams.get(k)===url.searchParams.get(k))) {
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
