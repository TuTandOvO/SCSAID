(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  $('mr-study-style').media = 'all';
  const main = $('main');
  const work = document.createElement('section');
  work.id = 'mr-work';
  work.hidden = true;
  const esc = (v) =>
    String(v ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const tabs = {
    browser: 'Sample Browser',
    studies: 'Study Index',
    expression: 'Expression Explorer',
    differential: 'Differential Expression',
    targets: 'Targets & Enrichment',
    'cross-study': 'Cross-study Evidence',
  };
  const path = '/assays/mirna/';
  const link = (params) => path + '?' + esc(new URLSearchParams(params));
  const initial = new URLSearchParams(location.search);
  const tab = initial.has('dataset') ? 'browser' : initial.get('tab') || 'browser';
  const browser = tab === 'browser' || !Object.hasOwn(tabs,tab);
  const nav = document.createElement(browser ? 'div' : 'nav');
  if (browser) nav.setAttribute('role', 'navigation');
  nav.id = 'mr-nav';
  nav.setAttribute('aria-label', 'Reviewed study analyses');
  const records = Object.values(window.MultiSAIDMirnaMetadata?.samples || {});
  if (initial.has('sample') && !initial.has('dataset') && (!initial.has('tab') || tab === 'browser')) {
    const redirected = new URL(location.href);
    redirected.searchParams.set('dataset', initial.get('sample'));
    redirected.searchParams.delete('sample');
    location.replace(redirected);
    return;
  }
  const sample = records.find((r) => r.id === initial.get('dataset'));
  const study = sample?.study || initial.get('study') || '';
  nav.innerHTML = Object.entries(tabs)
    .map(([key, label]) => {
      const params = { tab: key };
      if (study && ['expression', 'differential', 'targets'].includes(key)) params.study = study;
      if (key === 'expression' && sample) params.sample = sample.sample;
      if (['targets', 'differential'].includes(key) && initial.has('contrast'))
        params.contrast = initial.get('contrast');
      return (
        '<a data-tab="' + key + '" href="' +
        (key === 'browser' ? path : link(params)) +
        '" ' +
        (key === tab ? 'aria-current="page"' : '') +
        '>' +
        esc(label) +
        '</a>'
      );
    })
    .join('');
  if (sample || initial.has('dataset')) {
    const rail = document.querySelector('#mirna-detail .mi-index nav');
    if (rail) {
      nav.firstElementChild.remove();
      nav.setAttribute('role','group');
      const heading = document.createElement('h3');
      heading.textContent = 'Study analyses';
      rail.append(heading, nav);
    }
    return;
  }
  // Keep the shared assay catalog full width. Its footer hosts the study links.
  if (!browser) main.classList.add('mr-layout','mr-study');
  const icon = name => '<svg class="concept-icon" width="16" height="16" aria-hidden="true"><use href="/assets/vellum-icons.svg#'+name+'"></use></svg>';
  const icons={browser:'specimen-card',studies:'library-stack',expression:'expression-bars',
    differential:'differential-bars',targets:'regulatory-network','cross-study':'integrated-embedding'};
  for (const a of nav.children) {
    a.insertAdjacentHTML('afterbegin',icon(icons[a.dataset.tab]));
  }
  if (browser) {
    nav.querySelector('[data-tab=browser]').remove();
    const menu = document.createElement('details');
    menu.className = 'mr-browser-menu';
    const trigger = document.createElement('summary');
    trigger.textContent = 'Study analyses';
    menu.append(trigger,nav);
    main.prepend(menu);
    document.addEventListener('click', event => {
      if (!menu.contains(event.target) || event.target.closest('a')) menu.open=false;
    });
    document.addEventListener('focusin', event => {
      if (!menu.contains(event.target)) menu.open=false;
    });
    document.addEventListener('keydown',event=>{
      if (event.key==='Escape' && menu.open) {
        menu.open=false;
        trigger.focus({preventScroll:true});
      }
    });
    return;
  }
  // Share the sample rail and responsive menu, retaining the study-specific links.
  const sidebar = document.createElement('aside');
  sidebar.className = 'mi-index';
  sidebar.setAttribute('aria-label', 'Study navigation');
  const back = nav.querySelector('[data-tab=browser]');
  back.className = 'mi-back';
  const toggle=document.createElement('button');
  toggle.type='button';
  toggle.className='mr-menu analysis-menu-toggle';
  toggle.setAttribute('aria-expanded','false');
  toggle.setAttribute('aria-controls','mr-nav');
  toggle.textContent='Analysis menu';
  sidebar.append(back,toggle,nav);
  window.arrangeSampleSidebar(sidebar);
  function closeNav(focus=false) {
    toggle.setAttribute('aria-expanded','false');
    if(focus)toggle.focus({preventScroll:true});
  }
  toggle.onclick=()=>{
    const open=toggle.getAttribute('aria-expanded')!=='true';
    toggle.setAttribute('aria-expanded',String(open));
    if(open)nav.querySelector('[aria-current="page"]')?.focus({preventScroll:true});
  };
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape' && toggle.getAttribute('aria-expanded')==='true')closeNav(true);
  });
  document.addEventListener('click',e=>{
    if(!toggle.contains(e.target) && (!nav.contains(e.target) || e.target.closest('a')))closeNav();
  });
  main.prepend(sidebar,work);
  main.querySelector('[data-mirna-catalog]')?.remove();
  work.hidden = false;
  document.title = tabs[tab] + ' | microRNA | MultiSAID';
  const events = work;
  const num = (v) => v !== null && v !== undefined && String(v).trim() !== '' && Number.isFinite(Number(v));
  // Identifiers such as Entrez IDs are stored as strings. Never round their digits.
  const fmt = (v) =>
    typeof v === 'string' && /^[-+]?\d+$/.test(v)
      ? v
      : !num(v)
        ? v || '—'
        : String(+Number(v).toPrecision(5));
  const unique = (arr) => [...new Set(arr)];
  const pretty = (v) => String(v).replaceAll('_', ' ');
  const short = (v, n = 25) => (v.length > n ? v.slice(0, n - 1) + '…' : v);
  const contains = (s, q) => String(s).toLowerCase().includes(q.toLowerCase().trim());
  const note = (s) => '<p class="mr-note">' + s + '</p>';
  const empty = (s) => '<p class="mr-empty">' + s + '</p>';
  const panel = (title, s) => '<section class="mr-panel"><h2>' + esc(title) + '</h2>' + s + '</section>';
  const tools = (...parts) => '<div class="mr-tools">' + parts.join('') + '</div>';
  const flag = (s) => '<span class="mr-flag">' + esc(s) + '</span>';
  const set = (k, v) => 'data-set="' + esc(k) + '" data-value="' + esc(v) + '"';
  const action = (k, v, text) => '<button type="button" ' + set(k, v) + '>' + esc(text) + '</button>';
  const opt = (v, t, p) =>
    '<option value="' +
    esc(v) +
    '" ' +
    (String(p) === String(v) ? 'selected' : '') +
    '>' +
    esc(t) +
    '</option>';
  const menu = (key, title, pairs, value) =>
    '<label>' +
    esc(title) +
    '<select data-key="' +
    key +
    '">' +
    pairs.map((x) => (Array.isArray(x) ? opt(...x, value) : opt(x, x, value))).join('') +
    '</select></label>';
  const field = (key, title, value, attrs = 'type="search"') =>
    '<label>' +
    esc(title) +
    '<input ' +
    attrs +
    ' data-key="' +
    key +
    '" value="' +
    esc(value) +
    '"></label>';
  const cutoff = (key, title, value, max = 1) =>
    field(key, title, value, 'type="number" min="0" max="' + max + '" step="any" required');
  const svg = (title, w, h, body, scale = 1) =>
    '<div class="mr-scroll" tabindex="0" aria-label="' +
    esc(title) +
    '"><svg role="img" aria-label="' +
    esc(title) +
    '" viewBox="0 0 ' +
    w +
    ' ' +
    h +
    '" data-chart-scale="' + scale + '">' +
    body +
    '</svg></div>';
  const txt = (x, y, t, anchor = 'middle', attrs = '') =>
    '<text x="' + x + '" y="' + y + '" text-anchor="' + anchor + '" ' + attrs + '>' + esc(t) + '</text>';
  const line = (x, y, X, Y, c = '#d9e3ea') =>
    '<line x1="' + x + '" y1="' + y + '" x2="' + X + '" y2="' + Y + '" stroke="' + c + '"/>';
  const dot = (x, y, r, c, title, attrs = '') =>
    '<circle cx="' +
    x +
    '" cy="' +
    y +
    '" r="' +
    r +
    '" fill="' +
    c +
    '" ' +
    attrs +
    '><title>' +
    esc(title) +
    '</title></circle>';
  const palette = ['#1f719c', '#ba5946', '#19846e', '#7756a6', '#aa7031', '#397fc4', '#bb568a'];
  const cache = new Map();
  async function read(view, params = {}) {
    const url = '/api/review/mirna/analysis?' + new URLSearchParams({ view, ...params });
    if (cache.has(url)) return cache.get(url);
    const response = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!response.ok || !response.headers.get('content-type')?.includes('json'))
      throw Error(
        'This review result is currently unavailable. The sample browser remains available.',
      );
    const data = await response.json();
    if (cache.size >= 12) cache.delete(cache.keys().next().value);
    cache.set(url, data);
    return data;
  }
  function csv(name, rows, keys = Object.keys(rows[0] || {}), credit) {
    if (credit) {
      keys = [...keys, 'source_credit'];
      rows = rows.map((r) => ({ ...r, source_credit: credit }));
    }
    const quote = (value) => {
      let s = String(value ?? '');
      if (!num(s) && /^\s*[=+@-]/.test(s)) s = "'" + s;
      return '"' + s.replaceAll('"', '""') + '"';
    };
    const body = [keys, ...rows.map((r) => keys.map((k) => r[k]))]
      .map((r) => r.map(quote).join(','))
      .join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([body], { type: 'text/csv;charset=utf-8' }));
    a.download = name + '.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  const columnName = key => ({
    id:'ID',accession:'Accession',gsm:'GSM',mirna:'miRNA',mature_name:'Mature miRNA',
    mature_id:'Mature ID',target_entrez:'Entrez ID',target_symbol:'Target',pmids:'PMIDs',
    bh_fdr:'BH FDR',p:'P value',q:'Adjusted P',gsm_id:'GSM ID',score_type:'Score type'
  })[key] || pretty(key).replace(/^[a-z]/,c=>c.toUpperCase());
  const tableState = new Map();
  function table(id, rows, options = {}) {
    const host = $(id);
    if (!rows.length) {
      host.innerHTML = empty('No rows match this selection.');
      return;
    }
    const keys = options.keys || Object.keys(rows[0]);
    const state = tableState.get(id) || { page: 0, sort: null, dir: 1 };
    tableState.set(id, state);
    const size = options.size || 15;
    function draw() {
      const sorted = rows.slice(),
        k = state.sort;
      if (k)
        sorted.sort(
          (a, b) =>
            state.dir *
            (num(a[k]) && num(b[k])
              ? a[k] - b[k]
              : String(a[k] ?? '').localeCompare(String(b[k] ?? ''), undefined, { numeric: true })),
        );
      const pages = Math.ceil(rows.length / size);
      state.page = Math.min(state.page, pages - 1);
      const start = state.page * size;
      const th = keys
        .map(
          (key) =>
            '<th scope="col" aria-sort="' +
            (key !== k ? 'none' : state.dir > 0 ? 'ascending' : 'descending') +
            '"><button data-sort="' +
            esc(key) +
            '">' +
            esc(options.labels?.[key] || columnName(key)) +
            (key !== k ? '' : state.dir > 0 ? ' ↑' : ' ↓') +
            '</button></th>',
        )
        .join('');
      const body = sorted
        .slice(start, start + size)
        .map(
          (r) =>
            '<tr class="' +
            (options.active?.(r) ? 'mr-selected' : '') +
            '">' +
            keys.map((key) => '<td>' + (options.render?.[key]?.(r) ?? esc(fmt(r[key]))) + '</td>').join('') +
            '</tr>',
        )
        .join('');
      host.innerHTML =
        tools(
          '<small>' +
            (start + 1) +
            '–' +
            Math.min(start + size, rows.length) +
            ' of ' +
            rows.length.toLocaleString() +
            '</small>',
          pages > 1
            ? '<button data-page="-1" ' +
                (!state.page ? 'disabled' : '') +
                '>Previous</button><button data-page="1" ' +
                (state.page + 1 === pages ? 'disabled' : '') +
                '>Next</button>'
            : '',
          options.noExport ? '' : '<button data-csv>Download CSV</button>',
        ) +
        '<div class="mr-scroll" tabindex="0"><table aria-label="' +
        esc(pretty(id)) +
        '"><thead><tr>' +
        th +
        '</tr></thead><tbody>' +
        body +
        '</tbody></table></div>';
      host.onclick = (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.hasAttribute('data-csv')) csv(options.filename || id, sorted, undefined, options.credit);
        else if (b.dataset.sort) {
          state.dir = k === b.dataset.sort ? -state.dir : 1;
          state.sort = b.dataset.sort;
          state.page = 0;
          draw();
        } else if (b.dataset.page) {
          state.page += +b.dataset.page;
          draw();
        }
      };
    }
    draw();
  }
  const params = () => Object.fromEntries(new URLSearchParams(location.search));
  let revision = 0;
  function change(key, value, replace = false) {
    const p = params();
    if (!p.study && p.cohort) p.study = p.cohort;
    delete p.cohort;
    const clears = {
      wound: 'start edge',
      metric: 'start edge',
      family: 'start edge',
      cutoff: 'start edge',
      needle: 'start edge',
      reference: 'gene mirnas score picked term offset',
      study: 'layer sample scale contrast mirna condition direction mirnas offset gene picked term',
      layer: 'sample scale mirna condition',
      condition: 'sample',
      contrast: 'mirna direction mirnas gene picked term offset',
      direction: 'mirnas picked term offset',
      evidence: 'score picked term offset',
      mirnas: 'picked term offset',
      gene: 'picked term offset',
      score: 'picked term offset',
      collection: 'term termSearch',
      analysis: 'axis search focus picked term mirnas gene termSearch qcut',
      reset: 'gene mirnas score picked term offset termSearch qcut',
    };
    for (const k of (clears[key] || '').split(' ')) delete p[k];
    if (
      key === 'sample' &&
      p.condition &&
      !Array.from(work.querySelector('[data-key=sample]')?.options || []).some((o) => o.value === value)
    )
      delete p.condition;
    if (value === '' || key === 'reset') delete p[key];
    else p[key] = value;
    if (key === 'contrast' && !p.study) p.study = work.querySelector('[data-key=study]')?.value || '';
    history[replace ? 'replaceState' : 'pushState'](
      null,
      '',
      path + '?' + new URLSearchParams(p) + location.hash,
    );
    if (!['mirna', 'picked', 'term', 'focus', 'zoom', 'termZoom'].includes(key)) tableState.clear();
    render();
  }
  let timer;
  events.addEventListener('click', (e) => {
    const b = e.target.closest('[data-set]');
    if (!b) return;
    clearTimeout(timer);
    change(b.dataset.set, b.dataset.value);
  });
  events.addEventListener('change', (e) => {
    const el = e.target;
    if (el.hasAttribute('data-choice')) {
      const choices = [...(el.closest('.mr-inline') || work).querySelectorAll('[data-choice]:checked')].map(
        (x) => x.value,
      );
      if (choices.length > 6) {
        el.checked = false;
        return;
      }
      change('mirnas', choices.join(','));
      return;
    }
    if (!el.dataset.key || el.type === 'search' || !el.reportValidity()) return;
    clearTimeout(timer);
    change(el.dataset.key, el.value);
  });
  events.addEventListener('input', (e) => {
    const el = e.target;
    if (el.type !== 'search' || !el.dataset.key) return;
    clearTimeout(timer);
    timer = setTimeout(() => change(el.dataset.key, el.value, true), 250);
  });
  let renderedQuery;
  window.addEventListener('popstate', () => {
    if (location.search === renderedQuery) return;
    clearTimeout(timer);
    tableState.clear();
    render();
  });
  const quantile = (sorted, p) => {
    if (!sorted.length) return null;
    const i = (sorted.length - 1) * p,
      a = Math.floor(i);
    return sorted[a] + (sorted[Math.ceil(i)] - sorted[a]) * (i - a);
  };
  function extent(values) {
    let lo = Infinity,
      hi = -Infinity;
    for (const v of values)
      if (num(v)) {
        lo = Math.min(lo, +v);
        hi = Math.max(hi, +v);
      }
    return !Number.isFinite(lo) ? [0, 1] : lo === hi ? [lo - 1, hi + 1] : [lo, hi];
  }
  function scatter(points, xLabel, yLabel, limits = {}) {
    if (!points.length) return empty('No finite coordinates are available.');
    const [xmin, xmax] = extent(points.map((r) => r.x).concat(limits.x || [])),
      [ymin, ymax] = extent(points.map((r) => r.y).concat(limits.y || []));
    const narrow = innerWidth < 620,
      width = narrow ? 302 : 755,
      left = narrow ? 61 : 84,
      right = narrow ? 285 : 709;
    const tick = (v) => (narrow ? String(Number(v.toPrecision(2))) : fmt(v));
    const X = (x) => left + ((right - left) * (x - xmin)) / (xmax - xmin),
      Y = (y) => 326 - (296 * (y - ymin)) / (ymax - ymin);
    let s = '';
    for (let i = 0; i <= 4; i++) {
      const x = xmin + ((xmax - xmin) * i) / 4,
        y = ymin + ((ymax - ymin) * i) / 4;
      s += line(left, Y(y), right, Y(y)) + txt(left - 8, Y(y) + 4, tick(y), 'end') + txt(X(x), 349, tick(x));
    }
    for (const x of limits.x || []) s += line(X(x), 30, X(x), 326, '#8398a5');
    for (const y of limits.y || []) s += line(left, Y(y), right, Y(y), '#8398a5');
    for (const r of points)
      s += dot(
        X(r.x),
        Y(r.y),
        r.active ? 6 : narrow ? 2.5 : 3.6,
        r.c || palette[0],
        r.label + ' · ' + fmt(r.x) + ' / ' + fmt(r.y),
        (r.attr || '') + (r.active ? ' stroke="#132b39" stroke-width="2"' : ' opacity=".78"'),
      );
    return svg(
      xLabel + ' and ' + yLabel,
      width,
      390,
      s +
        txt((left + right) / 2, 378, narrow ? short(xLabel, 35) : xLabel) +
        txt(0, 0, yLabel, 'middle', 'transform="translate(15 174) rotate(-90)"'),
    );
  }
  function boxes(groups, title, key) {
    const values = groups.flatMap((g) => g.values.map((v) => v.y));
    if (!values.length) return empty('No measured values in this selection.');
    const [lo, hi] = extent(values),
      Y = (v) => 275 - ((v - lo) * 244) / (hi - lo);
    const w = Math.max(540, 100 + groups.length * 72),
      X = (i) => 94 + ((i + 0.5) * (w - 113)) / groups.length;
    let grid = '',
      marks = '',
      pairs = '';
    const donors = new Map();
    for (let i = 0; i < 5; i++) {
      const value = lo + ((hi - lo) * i) / 4;
      grid += line(76, Y(value), w - 18, Y(value)) + txt(69, Y(value) + 4, fmt(value), 'end');
    }
    groups.forEach((g, i) => {
      const sorted = g.values
        .map((v) => v.y)
        .filter(num)
        .sort((a, b) => a - b);
      if (!sorted.length) return;
      const q = [0, 0.25, 0.5, 0.75, 1].map((p) => quantile(sorted, p)),
        x = X(i),
        color = palette[i % palette.length];
      const label = esc(g.name + ' · min / Q1 / median / Q3 / max  ' + q.map(fmt).join(' / '));
      marks +=
        '<g ' +
        (g.attr || '') +
        '><title>' +
        label +
        '</title>' +
        line(x, Y(q[0]), x, Y(q[4]), color) +
        '<rect x="' +
        (x - 18) +
        '" y="' +
        Y(q[3]) +
        '" width="36" height="' +
        Math.max(1, Y(q[1]) - Y(q[3])) +
        '" fill="#e9f1f6" stroke="' +
        color +
        '"/>' +
        line(x - 18, Y(q[2]), x + 18, Y(q[2]), '#1b2b3a') +
        txt(0, 0, short(g.name, 22), 'end', 'transform="translate(' + x + ' 294) rotate(-43)"') +
        '</g>';
      if (key)
        g.values.forEach((v, j) => {
          if (!num(v.y)) return;
          const xx = x + ((j * 13) % 19) - 9,
            yy = Y(v.y);
          marks += dot(xx, yy, 4, color, v.name + ' · ' + fmt(v.y), set(key, v.name));
          if (v.donor && !/^(NA|unknown|none|-)$/i.test(v.donor)) {
            if (!donors.has(v.donor)) donors.set(v.donor, []);
            donors.get(v.donor).push([xx, yy, i]);
          }
        });
    });
    for (const pair of donors.values())
      if (pair.length === 2 && pair[0][2] !== pair[1][2])
        pairs += line(...pair[0].slice(0, 2), ...pair[1].slice(0, 2), '#748c9c');
    return svg(title, w, 414, grid + pairs + marks);
  }
  function tree(ord) {
    if (!ord.tree.length) return empty('No verified linkage order is available for this matrix.');
    const n = ord.points.length,
      xy = [],
      max = Math.max(...ord.tree.map((t) => t[2]), 1);
    let y = 16,
      body = '';
    function visit(i) {
      if (i < n) {
        const name = ord.points[i].gsm;
        xy[i] = [585, y];
        body += txt(594, y + 4, name, 'start', set('sample', name));
        y += 20;
      } else {
        const [a, b, d] = ord.tree[i - n];
        visit(a);
        visit(b);
        const x = 585 - (d / max) * 562;
        body +=
          line(x, xy[a][1], ...xy[a], '#54788a') +
          line(x, xy[b][1], ...xy[b], '#54788a') +
          line(x, xy[a][1], x, xy[b][1], '#54788a') +
          '<title>' +
          esc(fmt(d)) +
          '</title>';
        xy[i] = [x, (xy[a][1] + xy[b][1]) / 2];
      }
    }
    visit(n + ord.tree.length - 1);
    return svg(
      'Archived sample clustering',
      715,
      y + 32,
      body + txt(310, y + 15, 'Euclidean height · ' + fmt(max) + ' (left) to 0 (right)'),
    );
  }
  function heat(rows, samples, p) {
    const means = p.group === 'mean',
      z = p.color !== 'value';
    const labels = unique(samples.map((r) => (means ? r.condition : r.gsm)));
    const cols = labels.map((label) => samples.filter((s) => (means ? s.condition : s.gsm) === label));
    const matrix = rows.map((row) => {
      const values = cols.map((group) => {
        const xs = group.map((s) => row.values[s.i]).filter(num);
        return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
      });
      if (!z) return values;
      const xs = values.filter(num),
        mean = xs.reduce((a, b) => a + b, 0) / xs.length;
      const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length);
      return values.map((v) => (v === null ? null : sd ? (v - mean) / sd : 0));
    });
    const [lo, hi] = z ? [-3, 3] : extent(matrix.flat());
    const narrow = innerWidth < 620;
    const left = narrow ? 130 : 202;
    const w = Math.max(narrow ? 300 : 680, left + 30 + labels.length * 25),
      step = (w - left - 30) / labels.length;
    let body = '';
    labels.forEach((label, i) => {
      body += txt(
        0,
        0,
        short(label, 16),
        'start',
        'transform="translate(' + (left + (i + 0.42) * step) + ' 108) rotate(-68)"',
      );
    });
    rows.forEach((r, j) => {
      const y = 117 + j * 24;
      body += txt(left - 10, y + 16, short(r.name, narrow ? 17 : 26), 'end', set('mirna', r.id));
      matrix[j].forEach((v, i) => {
        const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo))),
          a = t < 0.5 ? [41, 110, 167] : [191, 72, 53];
        const fill =
          v === null
            ? '#b6bfc7'
            : 'rgb(' + a.map((c) => Math.round(248 + (c - 248) * Math.abs(t * 2 - 1))).join(',') + ')';
        body +=
          '<rect ' +
          set('mirna', r.id) +
          ' x="' +
          (left + i * step) +
          '" y="' +
          y +
          '" width="' +
          (step - 0.8) +
          '" height="23" fill="' +
          fill +
          '"><title>' +
          esc(r.name + ' · ' + labels[i] + ' · ' + fmt(v)) +
          '</title></rect>';
      });
    });
    return (
      note(
        'Blue ' +
          fmt(lo) +
          ' · white ' +
          fmt((lo + hi) / 2) +
          ' · red ' +
          fmt(hi) +
          ' · gray missing. ' +
          (z ? 'Row z-scores use population SD, constant rows are zero and colors saturate at ±3. ' : '') +
          'Select a row to inspect its profile.',
      ) + svg('Expression heatmap', w, 132 + rows.length * 24, body)
    );
  }
  const byName = (r, q) => contains([r.name, r.accession, r.id, r.feature, r.cluster].join(' '), q);
  const exact = (r, q) =>
    [
      r.id,
      r.name,
      r.accession,
      r.cluster,
      r.feature,
      ...String(r.accession || '').split(/[,;] */),
      ...String(r.name || '').split(/[,;] */),
    ].includes(q);
  const sampleCell = (r) =>
    records.some((x) => x.id === r.gsm)
      ? '<a href="' + link({ dataset: r.gsm }) + '">' + esc(r.gsm) + '</a>'
      : esc(r.gsm);
  const studyMenu = (list, key) =>
    menu(
      'study',
      'Study',
      list.map((s) => [
        s.study,
        s.study + ' · ' + pretty(s.domain) + ' · ' + (s.species || 'Study screening'),
      ]),
      key,
    );
  function studies(c, p) {
    const families = [...new Set(c.studies.map(r=>r.domain))].sort();
    const rows = c.studies.map(r=>({
      study:r.study, species:r.species || 'Unreported', topic:pretty(r.domain), records:Number(r.GSM),
      samples:records.filter(x=>x.study===r.study).length,
      matrices:c.layers.filter(x=>x.study===r.study).length,
      comparisons:c.contrasts.filter(x=>x.study===r.study).length,
      title:r.study_title,
    })).filter(r=>
      (!p.topic || r.topic===p.topic) && (!p.species || r.species===p.species) &&
      (!p.available || r[p.available]>0) && contains(Object.values(r).join(' '),p.search||''));
    const html=panel('Study coverage',tools(
      field('search','Study, title or topic',p.search||''),
      menu('species','Species',[['','All species'],...unique(c.studies.map(r=>r.species||'Unreported'))],p.species),
      menu('topic','Topic',[['','All topics'],...families.map(pretty)],p.topic),
      menu('available','Available results',[['','All studies'],['samples','Sample profiles'],['matrices','Expression matrices'],['comparisons','Differential analysis']],p.available),
    )+'<div class="mr-counts">'+[
      rows.length+' studies',rows.reduce((n,r)=>n+r.records,0).toLocaleString()+' catalog records',
      rows.reduce((n,r)=>n+r.matrices,0)+' expression matrices',
      rows.reduce((n,r)=>n+r.comparisons,0)+' comparisons',
    ].map(label=>'<span>'+label+'</span>').join('')+'</div>'+
    note('Open a study to inspect its QC, exclusions and available expression layers. Sample profiles are a subset of the screened records. Zero indicates no indexed result of that type.')+
    '<div id="mr-studies"></div>');
    const to=(r,k,t)=>r[k]?'<a href="'+link({tab:t,study:r.study})+'">'+r[k]+'</a>':'0';
    return {html,after:[()=>table('mr-studies',rows,{
      render:{
        study:r=>'<a href="'+link({tab:'expression',study:r.study})+'">'+esc(r.study)+'</a>',
        samples:r=>r.samples?'<a href="'+link({study:r.study})+'">'+r.samples+'</a>':'0',
        matrices:r=>to(r,'matrices','expression'),
        comparisons:r=>to(r,'comparisons','differential'),
      },
      labels:{samples:'Profiles',matrices:'Matrices',comparisons:'Contrasts',title:'Study title'},
    })]};
  }

  async function expression(c, p) {
    const id = p.study || c.studies[0].study,
      study = c.studies.find((s) => s.study === id);
    if (!study) throw Error('Unknown study. Reset Expression Explorer to select an indexed study.');
    const layers = c.layers.filter((l) => l.study === id);
    const layer = p.layer
      ? layers.find((l) => l.id === p.layer)
      : layers.find((l) => l.samples?.includes(p.sample)) || layers[0];
    const qc = await read('qc', { study: id });
    const controls = tools(
      studyMenu(c.studies, id),
      layers.length
        ? menu(
            'layer',
            'Expression source',
            layers.map((l) => [l.id, pretty(l.layer) + ' · ' + l.count + ' columns · ' + l.unit]),
            layer?.id,
          )
        : '',
    );
    let html = panel(
      'Study and sample coverage',
      controls +
        '<p>' +
        esc(study.study_title) +
        '</p>' +
        note(
          esc(study.GSM) +
            ' catalog records · ' +
            esc(study.measurement_units) +
            ' measurement units. QC counts refer to the core pipeline. A blank is unreported. Separate layers can describe the same samples.',
        ) +
        '<details ' +
        (!layer ? 'open' : '') +
        '><summary>Sample metadata, QC and exclusions</summary><div id="mr-qc"></div></details>',
    );
    const after = [() => table('mr-qc', qc.rows, { render: { gsm: sampleCell } })];
    if (!layer)
      return {
        html:
          html +
          empty('No matching expression matrix is indexed. See the sample records for scope and exclusions.'),
        after,
      };
    const data = await read('matrix', { layer: layer.id, scale: p.scale || 'source' });
    const all = data.samples.map((s, i) => ({
      ...s,
      i,
      condition: s.model_condition || s.stratum || 'Unspecified',
    }));
    const samples = all.filter((s) => !p.condition || s.condition === p.condition);
    const focus = samples.find((s) => s.gsm === p.sample) || samples[0];
    html += panel(
      'Expression matrix',
      tools(
        menu(
          'scale',
          'Measurement scale',
          [
            ['source', layer.unit],
            ...(data.alternate
              ? [['normalized', layer.layer === 'author64' ? 'TMM log₂ CPM' : 'CPM from mature counts']]
              : []),
          ],
          p.scale,
        ),
        menu(
          'condition',
          'Condition',
          [['', 'All conditions'], ...unique(all.map((s) => s.condition))],
          p.condition,
        ),
        menu(
          'sample',
          'Library',
          samples.map((s) => [s.gsm, s.gsm + ' · ' + s.title]),
          focus?.gsm,
        ),
        field('search', 'miRNA, accession or source ID', p.search || ''),
      ) +
        note(
          esc(data.unit) +
            ' · ' +
            samples.length +
            ' columns · ' +
            data.rows.length.toLocaleString() +
            ' features. Values retain the selected source scale. Shared mature sequences may have several names. Source-specific features retain their original identifiers.',
        ) +
        (p.sample && focus?.gsm !== p.sample
          ? empty(
              'The requested library is unavailable in this layer. The selector shows the displayed library.',
            )
          : '') +
        '<div id="mr-rank"></div><button id="mr-matrix-export">Download matching matrix</button>',
    );
    if (!focus) {
      after.push(() => {
        $('mr-matrix-export').disabled = true;
      });
      return { html: html + empty('No libraries in this condition.'), after };
    }
    const ranked = data.rows
      .filter((r) => byName(r, p.search || ''))
      .sort((a, b) => (b.values[focus.i] ?? -Infinity) - (a.values[focus.i] ?? -Infinity));
    const chosen = ranked.find((r) => exact(r, p.mirna)) || ranked[0];
    const matrix = ranked.map((r) => ({
      id: r.id,
      name: r.name,
      accession: r.accession,
      ...Object.fromEntries(samples.map((s) => [s.gsm, r.values[s.i]])),
    }));
    after.push(() => {
      table(
        'mr-rank',
        ranked.map((r) => ({
          name: r.name,
          accession: r.accession,
          id: r.id,
          value: r.values[focus.i],
        })),
        {
          keys: ranked.every(r => r.id === r.name)
            ? ['name', 'accession', 'value']
            : ['name', 'accession', 'id', 'value'],
          labels: { value: focus.gsm },
          active: (r) => r.id === chosen.id,
          render: { name: (r) => action('mirna', r.id, r.name) },
        },
      );
      $('mr-matrix-export').disabled = !matrix.length;
      $('mr-matrix-export').onclick = () => csv(id + '-' + (p.scale || 'source'), matrix);
    });
    if (chosen) {
      const groups = unique(samples.map((s) => s.condition));
      const identifiers = (chosen.accession || '').split(/[,;] */).filter((k) => /^MIMAT\d+$/.test(k));
      const targetLink =
        identifiers.length && identifiers.length <= 6
          ? '<a href="' +
            link({
              tab: 'targets',
              study: id,
              reference: layer.species,
              mirnas: identifiers.join(','),
            }) +
            '">Explore reference targets and enrichment</a>'
          : '';
      const reference = identifiers.length
        ? targetLink +
          note(
            'miRBase 23.1 · ' +
              identifiers
                .map(
                  (k) =>
                    '<a target="_blank" rel="noopener" href="https://www.mirbase.org/mature/' +
                    k +
                    '">' +
                    k +
                    '</a>',
                )
                .join(' · ') +
              (chosen.sequence ? ' · <code>' + esc(chosen.sequence) + '</code>' : ''),
          )
        : '';
      const selected = samples.map((s) => ({
        gsm: s.gsm,
        condition: s.condition,
        donor_or_block: s.donor_or_block,
        value: chosen.values[s.i],
      }));
      const bars = ranked.slice(0, 10);
      if (!bars.includes(chosen)) bars.push(chosen);
      const [min, max] = extent([0, ...bars.map((r) => r.values[focus.i])]),
        plotWidth = window.matchMedia('(max-width: 540px)').matches ? 352 : 464,
        labelX = 140,
        X = (v) => labelX + ((plotWidth - labelX - 83) * (v - min)) / (max - min);
      html += panel(
        'Expression profile',
        (p.mirna && !exact(chosen, p.mirna)
          ? empty('The requested feature does not match this selection. Showing the first matching row.')
          : '') +
          '<h3>' +
          esc(chosen.name) +
          '</h3>' +
          reference +
          note(esc([
            identifiers.join(',') === (chosen.accession || '').replace(/[,;] */g, ',') ? '' : chosen.accession,
            chosen.id === chosen.name ? '' : chosen.id,
            data.unit,
          ].filter(Boolean).join(' · '))) +
          '<div class="mr-grid"><div><h3>Highest values in ' +
          esc(focus.gsm) +
          '</h3>' +
          svg(
            'Top ten features and selection',
            plotWidth,
            bars.length * 29 + 15,
            bars
              .map((r, i) => {
                const y = 6 + i * 29,
                  v = r.values[focus.i],
                  x = X(v ?? 0);
                return (
                  '<g ' +
                  set('mirna', r.id) +
                  '><title>' +
                  esc(r.name + ' · ' + fmt(v)) +
                  '</title>' +
                  txt(labelX - 6, y + 14, short(r.name, 19), 'end') +
                  '<rect x="' +
                  Math.min(x, X(0)) +
                  '" y="' +
                  y +
                  '" width="' +
                  Math.abs(x - X(0)) +
                  '" height="20" fill="' +
                  (r === chosen ? '#17639a' : '#8ab8d3') +
                  '"/>' +
                  txt(plotWidth - 3, y + 14, fmt(v), 'end') +
                  '</g>'
                );
              })
              .join(''),
          ) +
          '</div><div><h3>Across conditions</h3>' +
          boxes(
            groups.map((g) => ({
              name: g,
              values: selected
                .filter((s) => s.condition === g)
                .map((s) => ({ name: s.gsm, y: s.value, donor: s.donor_or_block })),
            })),
            'Condition profiles',
            'sample',
          ) +
          '</div></div>' +
          note(
            'Boxes show quartiles and median, with whiskers to observed extremes. Lines join an annotated donor or block only when exactly two observations span different conditions. Select a point to inspect its library.',
          ) +
          '<details><summary>Profile values by library</summary><div id="mr-profile"></div></details>',
      );
      after.push(() =>
        table('mr-profile', selected, { render: { gsm: (r) => action('sample', r.gsm, r.gsm) } }),
      );
      const top = Number(p.top) || 20,
        shown = ranked.slice(0, Math.min(top, 100));
      if (!shown.includes(chosen)) shown.push(chosen);
      html += panel(
        'Expression heatmap',
        tools(
          menu(
            'group',
            'Columns',
            [
              ['sample', 'Libraries'],
              ['mean', 'Condition means'],
            ],
            p.group,
          ),
          menu(
            'color',
            'Color scale',
            [
              ['z', 'Row z-score'],
              ['value', data.unit],
            ],
            p.color,
          ),
          menu('top', 'Top features', [10, 20, 50, 100], top),
        ) +
          note(
            'Ranked in ' +
              esc(focus.gsm) +
              ', plus the selected feature. Means use available values on the displayed scale.',
          ) +
          heat(shown, samples, p),
      );
    }
    html += panel(
      'Expression distribution',
      note(
        'All measured features per library on the displayed scale, including zeros. Select a box to inspect its library.',
      ) +
        boxes(
          samples.map((s) => ({
            name: s.gsm,
            attr: set('sample', s.gsm),
            values: data.rows.map((r) => ({ y: r.values[s.i] })),
          })),
          'Library distributions',
        ),
    );
    const o = data.ordination;
    if (o) {
      const colors = unique(all.map((s) => s.condition));
      const points = o.points
        .filter((r) => num(r.x) && num(r.y))
        .map((r) => ({ ...r, condition: all.find((s) => s.gsm === r.gsm)?.condition || 'Unspecified' }));
      const axis = (i) =>
        'PC' + (i + 1) + (num(o.variance[i]) ? ' (' + (100 * o.variance[i]).toFixed(1) + '%)' : '');
      html += panel(
        'PCA and sample clustering',
        note(
          esc(o.scope) +
            '. These saved analyses retain the original sample set and preprocessing when display filters change.',
        ) +
          '<div class="mr-grid"><div><h3>Principal components</h3>' +
          scatter(
            points.map((r) => ({
              ...r,
              c: palette[colors.indexOf(r.condition) % palette.length],
              label: r.gsm + ' · ' + r.condition,
              active: r.gsm === focus.gsm,
              attr: set('sample', r.gsm),
            })),
            axis(0),
            axis(1),
          ) +
          note(
            colors
              .map((g, i) => '<span class="mr-series mr-c' + (i % palette.length) + '">●</span> ' + esc(g))
              .join(' &nbsp; '),
          ) +
          '</div><div><h3>Hierarchical clustering</h3>' +
          tree(o) +
          '</div></div><details><summary>Coordinates</summary><div id="mr-pca"></div></details>',
      );
      after.push(() => table('mr-pca', points, { render: { gsm: (r) => action('sample', r.gsm, r.gsm) } }));
    } else
      html += panel(
        'PCA and sample clustering',
        empty('No matching study-wide coordinates or linkage were verified for this layer.'),
      );
    return { html, after };
  }
  function comparison(c, p) {
    const supplied = c.contrasts.find((r) => r.version === p.contrast);
    const id = p.study || supplied?.study || 'GSE245676';
    const list = c.contrasts.filter((r) => r.study === id);
    const item = p.contrast ? list.find((r) => r.version === p.contrast) : list[0];
    const choices = list.map((r) => {
      const same = list.filter(x=>x.case===r.case && x.reference===r.reference);
      const name = pretty(r.case)+' vs '+pretty(r.reference);
      return [r.version,same.length>1?name+' · '+r.version:name];
    });
    const controls = tools(
      menu(
        'study',
        'Study',
        c.studies.map((s) => [
          s.study,
          s.study +
            ' · ' +
            pretty(s.domain) +
            ' · ' +
            c.contrasts.filter((r) => r.study === s.study).length +
            ' comparisons',
        ]),
        id,
      ),
      choices.length ? menu('contrast', 'Reviewed comparison', choices, item?.version) : '',
    );
    let html = controls;
    if (!item)
      return {
        html: panel(
          'Study design',
          controls +
            empty('No matching preferred comparison. Select an indexed study and design.') +
            (list.length ? action('contrast', list[0].version, 'Open the first available comparison') : ''),
        ),
      };
    html +=
      flag(item.level) +
      ' <b>' +
      esc(item.case) +
      ' (' +
      esc(item.n_case) +
      ') vs ' +
      esc(item.reference) +
      ' (' +
      esc(item.n_ref) +
      ')</b>' +
      note(
        esc(item.version) +
          ' · ' +
          esc(item.species) +
          ' · ' +
          esc(item.model) +
          ' · ' +
          esc(pretty(item.effect_unit)),
      ) +
      note(
        esc(item.tested) +
          ' tested · ' +
          esc(item.BH05) +
          ' at archived BH &lt; 0.05 · ' +
          esc(item.up) +
          ' up · ' +
          esc(item.down) +
          ' down. ' +
          esc(item.original_design_note),
      ) +
      '<details><summary>Original review note</summary><p lang="en">' +
      esc(item.note) +
      '</p></details>';
    return { item, html: panel('Study design', html) };
  }
  async function differential(c, p) {
    const base = comparison(c, p),
      item = base.item;
    if (!item) return base;
    const data = await read('differential', { contrast: item.version });
    const reversed = p.reverse === 'yes',
      sign = reversed ? -1 : 1,
      q = +(p.q ?? 0.05),
      threshold = +(p.fold ?? 0);
    const all = data.rows.map((r, i) => ({
      ...r,
      index: i,
      effect: num(r.effect) ? sign * r.effect : null,
    }));
    const pass = (r) => num(r.q) && num(r.effect) && r.q <= q && Math.abs(r.effect) >= threshold;
    const filtered = all
      .filter(
        (r) =>
          byName(r, p.search || '') &&
          (p.show !== 'hits' || pass(r)) &&
          (!p.sign || (p.sign === 'up' ? num(r.effect) && r.effect > 0 : num(r.effect) && r.effect < 0)),
      )
      .sort((a, b) => (a.q ?? 2) - (b.q ?? 2));
    const selected = filtered.find((r) => String(r.index) === p.mirna || exact(r, p.mirna)) || filtered[0];
    const Y = (v) => -Math.log10(Math.max(1e-300, v));
    const points = filtered
      .filter((r) => num(r.q) && num(r.effect))
      .map((r) => ({
        x: r.effect,
        y: Y(r.q),
        label: r.name,
        c: pass(r) ? (r.effect > 0 ? '#b74939' : '#196694') : '#9baab5',
        active: r === selected,
        attr: set('mirna', r.index),
      }));
    const hit = filtered.filter(pass);
    let detail = '';
    if (selected) {
      const direction = selected.effect * sign > 0 ? 'up' : 'down';
      const accessions = (selected.accession || '').split(/[,;] */).filter((x) => /^MIMAT\d+$/.test(x));
      const links = [
        '<a href="' +
          link({
            tab: 'expression',
            study: item.study,
            mirna: selected.accession?.split(/[,;] */)[0] || selected.name,
          }) +
          '">Inspect expression</a>',
      ];
      if (
        accessions.length &&
        accessions.length <= 6 &&
        num(selected.q) &&
        selected.q < 0.05 &&
        selected.effect
      )
        links.push(
          '<a href="' +
            link({
              tab: 'targets',
              study: item.study,
              contrast: item.version,
              direction,
              mirnas: accessions.join(','),
            }) +
            '">Inspect archived targets</a>',
        );
      detail =
        '<h3>' +
        esc(selected.name) +
        '</h3>' +
        note(
          esc(selected.accession || selected.feature || selected.cluster) +
            ' · effect ' +
            fmt(selected.effect) +
            ' · P ' +
            fmt(selected.p) +
            ' · adjusted P ' +
            fmt(selected.q),
        ) +
        tools(...links);
    }
    const html =
      base.html +
      panel(
        'Volcano plot',
        tools(
          menu(
            'reverse',
            'Direction',
            [
              ['no', 'Case vs reference'],
              ['yes', 'Reference vs case'],
            ],
            p.reverse,
          ),
          cutoff('q', 'Maximum adjusted P', q),
          cutoff('fold', 'Minimum |effect|', threshold, 1000),
          menu(
            'show',
            'Rows',
            [
              ['all', 'All tested'],
              ['hits', 'Passing thresholds'],
            ],
            p.show,
          ),
          menu(
            'sign',
            'Effect sign',
            [
              ['', 'Both'],
              ['up', 'Positive'],
              ['down', 'Negative'],
            ],
            p.sign,
          ),
          field('search', 'Feature or accession', p.search || ''),
        ) +
          note(
            'Reversing the contrast negates the saved effect. P values and the original multiple-testing family stay fixed. Only reviewed designs are selectable. Targets use the archived direction and eligibility rules.',
          ) +
          '<div class="mr-counts">' +
          '<span>' + filtered.length.toLocaleString() + ' in view</span>' +
          '<span class="mr-positive">' + hit.filter((r) => r.effect > 0).length + ' positive</span>' +
          '<span class="mr-negative">' + hit.filter((r) => r.effect < 0).length + ' negative</span>' +
          '<span>' + hit.length + ' passing thresholds</span></div>' +
          note('Gray marks values outside the thresholds. Missing coordinates are omitted. Zero adjusted P is plotted at 300.') +
          scatter(points, 'Effect · ' + pretty(item.effect_unit), '−log₁₀ adjusted P', {
            x: [-threshold, threshold],
            y: [0, Y(q)],
          }) +
          detail +
          '<div id="mr-differential"></div>',
      ) +
      panel('Comparison samples', '<div id="mr-design"></div>');
    return {
      html,
      after: [
        () => {
          table('mr-differential', filtered, {
            keys: ['name', 'accession', 'cluster', 'feature', 'effect', 'se', 'p', 'q'],
            labels: { p: 'P', q: 'Adjusted P', se: 'SE' },
            active: (r) => r === selected,
            render: { name: (r) => action('mirna', r.index, r.name) },
          });
          table('mr-design', data.samples, {
            keys: Object.keys(data.samples[0] || {}).filter((k) => data.samples.some((r) => r[k])),
            render: { gsm: sampleCell },
          });
        },
      ],
    };
  }
  function zoom(key, value) {
    return tools(
      action(key, Math.max(0.75, value - 0.25), 'Zoom out'),
      action(key, 1, 'Reset zoom'),
      action(key, Math.min(3, value + 0.25), 'Zoom in'),
      '<small>' + Math.round(value * 100) + '%</small>',
    );
  }
  function networkGraph(rows, p, consensusMode=false) {
    if (!rows.length) return empty('No edges match the selected direction, evidence and filters.');
    const limit = [12, 24, 40, 100].includes(+p.edgeCount) ? +p.edgeCount : 12;
    const shown = rows.slice(0, limit);
    const left = unique(shown.map(r => r.MIMAT));
    const right = unique(shown.map(r => r.target_entrez));
    const narrow = innerWidth < 620;
    const w = narrow ? 300 : 810, x = narrow ? 116 : 245, X = narrow ? 213 : 557;
    const h = Math.max(220, Math.max(left.length, right.length) * 25 + 46);
    const pos = (keys,k) => 34 + (keys.indexOf(k)+.5)*(h-46)/keys.length;
    let body = txt(x-11,18,'Mature miRNA','end') + txt(X+10,18,'Target gene','start');
    for (const r of shown) {
      const y = pos(left,r.MIMAT), Y = pos(right,r.target_entrez);
      const path = 'M'+x+' '+y+' C'+(x+(X-x)*.4)+' '+y+' '+(X-(X-x)*.4)+' '+Y+' '+X+' '+Y;
      body += '<g '+set('picked',r.target_entrez)+'><title>'+esc(r.mature_name+' → '+(r.target_symbol||r.target_entrez))+'</title>'+
        '<path d="'+path+'" fill="none" stroke="'+(p.picked===r.target_entrez?'#125f9c':'#78a0b2')+'"/>'+
        '<path d="'+path+'" fill="none" stroke="transparent" stroke-width="8"/></g>';
    }
    for (const k of left) {
      const y = pos(left,k), name = shown.find(r=>r.MIMAT===k).mature_name;
      body += '<g '+set('mirnas',k)+'>'+dot(x,y,6,palette[0],name+' · '+k)+
        txt(x-11,y+4,short(name,narrow?15:32),'end')+'</g>';
    }
    for (const k of right) {
      const y = pos(right,k), name = shown.find(r=>r.target_entrez===k).target_symbol||k;
      body += '<g '+set('picked',k)+'>'+dot(X,y,6,k===p.picked?palette[1]:palette[2],name+' · '+k)+
        txt(X+10,y+4,short(name,narrow?10:32),'start')+'</g>';
    }
    const scale = Math.max(.75,Math.min(+p.zoom||1,3));
    return note(consensusMode ? 'First '+shown.length+' matching edges. Select a miRNA to filter or a gene to inspect its evidence. GO and KEGG use the full archived target group.' : 'First '+shown.length+' edges on this page. Select a miRNA to narrow the query or a gene to inspect evidence. GO follows the current filters. Archived pathway statistics use the full comparison.')+
      tools(menu('edgeCount','Edges in graph',[12,24,40,100],limit),zoom('zoom',scale))+
      svg('miRNA and target gene network',w,h,body,scale);
  }
  function termPlot(rows, p) {
    if (!rows.length) return '';
    const narrow = window.innerWidth < 620;
    const shown = rows.slice(0, 20),
      count = Math.max(...shown.map((r) => +r.overlap));
    const max = Math.max(1, ...shown.map((r) => +r.fold_enrichment));
    const score = (r) => -Math.log10(Math.max(+r.bh_fdr, 1e-300));
    const darkest = Math.max(1, ...shown.map(score));
    const scale = Math.max(0.75, Math.min(+p.termZoom || 1, 3));
    const w = narrow ? 309 : 925,
      start = narrow ? 162 : 407,
      span = w - start - 24;
    const step = narrow ? 32 : 34,
      h = shown.length * step + 68;
    let body = '';
    for (let i = 0; i <= 4; i++) {
      const x = start + (span * i) / 4;
      body += line(x, 7, x, h - 44) + txt(x, h - 25, Number(((max * i) / 4).toPrecision(2)));
    }
    shown.forEach((r, i) => {
      const y = 21 + i * step,
        t = score(r) / darkest;
      const color =
        'rgb(' + [207, 231, 240].map((v, j) => Math.round(v + ([35, 89, 136][j] - v) * t)).join(',') + ')';
      body +=
        '<g ' +
        set('term', r.term) +
        '><title>' +
        esc(r.term + ' · ' + r.name + ' · BH ' + fmt(r.bh_fdr)) +
        '</title>' +
        '<rect x="0" y="' +
        (y - step / 2) +
        '" width="' +
        w +
        '" height="' +
        step +
        '" fill="transparent"/>' +
        txt(start - 12, y + 4, short(pretty(r.name), narrow ? 19 : 51), 'end') +
        dot(
          start + (span * r.fold_enrichment) / max,
          y,
          3 + 9 * Math.sqrt(r.overlap / count),
          color,
          r.term + ' · ' + r.name + ' · BH ' + fmt(r.bh_fdr),
          p.term === r.term ? 'stroke="#123345" stroke-width="2"' : '',
        ) +
        '</g>';
    });
    return (
      note(
        'Top ' +
          shown.length +
          ' terms by adjusted P. Dot size shows overlapping genes. Darker blue means smaller adjusted P (−log₁₀ scale).',
      ) +
      svg('Term enrichment', w, h, body + txt(start + span / 2, h - 4, 'Fold enrichment'), scale) +
      zoom('termZoom', scale)
    );
  }
  const backgroundPanel =
    '<details id="mr-background"><summary>View eligible background genes</summary><div></div></details>';
  function bindBackground(query, expected) {
    const box = $('mr-background');
    if (!box) return;
    const host = box.querySelector('div');
    const params = { collection: query.collection, evidence: query.evidence };
    if (query.reference) params.reference = query.reference;
    else Object.assign(params, { contrast: query.contrast, direction: query.direction });
    const load = async () => {
      if (!box.open || host.dataset.loaded) return;
      host.dataset.loaded = 'yes';
      host.innerHTML = note('Reading archived background membership…');
      try {
        const data = await read('background', params);
        if (!box.isConnected) return;
        if (expected != null && data.rows.length !== Number(expected))
          throw Error('The membership count differs from the reviewed background.');
        host.innerHTML =
          note(
            data.rows.length.toLocaleString() +
              ' eligible Entrez genes. Symbols come from the archived species annotation. Missing symbols retain the original ID.',
          ) +
          '<label>Search background genes<input type="search" placeholder="Gene symbol or Entrez ID"></label><div id="mr-background-genes"></div>';
        const input = host.querySelector('input');
        const draw = () => {
          tableState.delete('mr-background-genes');
          table(
            'mr-background-genes',
            data.rows.filter((r) => contains(r.symbol + ' ' + r.entrez, input.value)),
            {
              labels: { entrez: 'Entrez ID', symbol: 'Gene symbol' },
              render: {
                entrez: (r) =>
                  '<a href="https://www.ncbi.nlm.nih.gov/gene/' +
                  encodeURIComponent(r.entrez) +
                  '" target="_blank" rel="noopener">' +
                  esc(r.entrez) +
                  '</a>',
              },
            },
          );
        };
        input.oninput = draw;
        draw();
      } catch (error) {
        delete host.dataset.loaded;
        host.innerHTML = empty(esc(error.message));
      }
    };
    box.ontoggle = load;
    load();
  }
  async function targets(c, p) {
    const ref = p.reference || '';
    const source = tools(
      menu(
        'reference',
        'Target source',
        [
          ['', 'Reviewed differential set'],
          ['human', 'Human mature reference'],
          ['mouse', 'Mouse mature reference'],
        ],
        ref,
      ),
    );
    const base = ref
        ? {
            html: panel(
              'Species reference',
              note(
                'Choose one to six mature identifiers. This lookup spans reference interactions across studies and is independent of expression and differential significance.',
              ),
            ),
            item: { version: ref },
          }
        : comparison(c, p),
      item = base.item;
    if (!item) return { html: source + base.html };
    const query = {
      reference: ref,
      contrast: item.version,
      direction: p.direction || 'up',
      evidence: p.evidence || 'experimental_reporter',
      gene: p.gene || '',
      mirnas: p.mirnas || '',
      score: p.score || 0,
    };
    const collection = !ref && p.collection === 'KEGG' ? 'KEGG' : 'GO',
      archivedPathways = collection === 'KEGG',
      offset = Number(p.offset) || 0;
    const [first, edges, terms] = await Promise.all([
      read('network', query),
      offset ? read('network', { ...query, offset }) : null,
      read('terms', archivedPathways
        ? { contrast: query.contrast, direction: query.direction, evidence: query.evidence, collection }
        : { ...query, collection }),
    ]);
    const page = edges || first,
      selected = query.mirnas.split(',').filter(Boolean),
      pred = query.evidence === 'computational_prediction';
    const missing = selected.filter((id) => !first.choices.some(([k]) => k === id));
    const choices = first.choices
      .map(
        ([k, name]) =>
          '<label><input type="checkbox" data-choice value="' +
          esc(k) +
          '" ' +
          (selected.includes(k) ? 'checked' : selected.length >= 6 ? 'disabled' : '') +
          '>' +
          esc(name + ' · ' + k) +
          '</label>',
      )
      .join('');
    const labels = selected.map((k) =>
      action('mirnas', selected.filter((x) => x !== k).join(','), 'Remove ' + k),
    );
    const filters =
      tools(
        ref
          ? ''
          : menu(
              'direction',
              'Archived direction',
              [
                ['up', 'Up in case'],
                ['down', 'Down in case'],
              ],
              query.direction,
            ),
        menu(
          'evidence',
          'Evidence family',
          [
            ['experimental_reporter', 'Reporter-supported · curated'],
            ['computational_prediction', 'Predicted · miRDB v6'],
          ],
          query.evidence,
        ),
        pred ? cutoff('score', 'Minimum prediction score', query.score, 100) : '',
        field('gene', 'Gene symbol or Entrez ID', query.gene),
        action('reset', '', 'Reset filters'),
      ) +
      '<details id="mr-choices" ' +
      (ref && !selected.length ? 'open' : '') +
      '><summary>Choose up to six mature miRNAs · ' +
      (selected.length || (ref ? 'None' : 'All')) +
      ' of ' +
      first.choices.length +
      '</summary><label>Find a mature name or accession<input type="search" id="mr-choice-search"></label><div class="mr-selection">' +
      (choices || 'No mapped mature identifiers.') +
      '</div></details>' +
      tools(...labels) +
      (missing.length ? empty('Some selected accessions have no edges in this evidence family.') : '') +
      note(
        'Reporter evidence combines miRTarBase v11 with <a href="https://doi.org/10.5281/zenodo.19744622">miRVerified v4</a> (Haddon, Mahal &amp; Jabbari, <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>). Predictions retain <a href="https://mirdb.org/policy.html">miRDB v6</a> scores above 80 (Chen &amp; Wang 2020, Liu &amp; Wang 2019). Each evidence family has its own background. Neither establishes regulation in this tissue.',
      );
    const chosen = page.rows.filter((r) => r.target_entrez === p.picked);
    const selectedGene = chosen[0] || page.rows[0];
    const detail = selectedGene
      ? '<h3>' +
        esc(selectedGene.target_symbol || selectedGene.target_entrez) +
        '</h3>' +
        tools(
          '<a target="_blank" rel="noopener" href="https://www.ncbi.nlm.nih.gov/gene/' +
            encodeURIComponent(selectedGene.target_entrez) +
            '">Entrez ' +
            esc(selectedGene.target_entrez) +
            '</a>',
          action('gene', selectedGene.target_entrez, 'Filter to this gene'),
        ) +
        note(
          esc(
            unique(
              page.rows
                .filter((r) => r.target_entrez === selectedGene.target_entrez)
                .map(
                  (r) =>
                    r.mature_name +
                    ' · ' +
                    r.source +
                    (r.pmids ? ' · PMID ' + r.pmids : '') +
                    (r.score ? ' · score ' + r.score : ''),
                ),
            ).join(' / '),
          ),
        )
      : '';
    const rows = (archivedPathways ? terms.rows.map((r) => ({
      term: r.term, name: r.term, overlap: r.overlap, query_n: r.query_n,
      term_n: r.term_n, background_n: r.background_n, fold_enrichment: r.fold_enrichment,
      p: r.p, bh_fdr: r.bh_fdr, url: 'https://www.kegg.jp/pathway/' + encodeURIComponent(r.term),
      contrast: query.contrast, direction: query.direction, evidence: query.evidence,
    })) : terms.rows)
      .filter(
        (r) =>
          +r.bh_fdr <= +(p.qcut ?? 1) &&
          contains(r.name + ' ' + r.term + ' ' + (r.overlap_entrez || ''), p.termSearch || ''),
      )
      .sort((a, b) => a.bh_fdr - b.bh_fdr || a.p - b.p);
    const term = rows.find((r) => r.term === p.term) || rows[0],
      summary = terms.summary;
    const termDetail = term
      ? '<h3>' +
        esc(archivedPathways ? term.term : term.term + ' · ' + pretty(term.name)) +
        '</h3>' +
        note(
          'Overlap ' +
            term.overlap +
            ' of ' +
            term.query_n +
            ' query genes · ' +
            term.term_n +
            ' of ' +
            term.background_n +
            ' background genes · BH ' +
            fmt(term.bh_fdr),
        ) +
        (archivedPathways
          ? '<a href="' + esc(term.url) + '" target="_blank" rel="noopener">Open pathway at KEGG</a>'
          : '<details><summary>Overlapping genes · choose an Entrez ID to filter the network</summary><div class="mr-selection">' +
        term.overlap_entrez
          .split(',')
          .map((k) => action('gene', k, k))
          .join('') +
        '</div></details>')
      : '';
    let linkedViews = '';
    if (!ref && item.species === 'human') {
      const params = new URLSearchParams({
        contrast: query.contrast,
        direction: query.direction,
        kind: query.evidence === 'computational_prediction' ? 'prediction' : 'reporter',
        cut: String(query.score),
      });
      if (query.gene) params.set('target',query.gene);
      if (/^MIMAT[0-9]+$/.test(query.mirnas)) params.set('mature',query.mirnas);
      const url = '/cross-omics/?' + esc(params.toString());
      linkedViews = tools(
        '<a href="' + url + '#regulatory">Regulatory Explorer ↗</a>',
        '<a href="' + url + '#priority">Target Prioritization ↗</a>',
      );
    }
    const html =
      source +
      base.html +
      panel(
        'Target gene identification',
        filters + flag(page.total.toLocaleString() + ' of ' + page.unfiltered.toLocaleString() + ' edges') + linkedViews,
      ) +
      panel(
        'Regulatory network',
        networkGraph(page.rows, p) +
          detail +
          tools(
            offset ? action('offset', Math.max(0, offset - 100), 'Previous 100') : '',
            offset + 100 < page.total ? action('offset', offset + 100, 'Next 100') : '',
            page.total
              ? '<small>Edges ' +
                  (offset + 1) +
                  '–' +
                  (offset + page.rows.length) +
                  ' · sorted within this page</small><button id="mr-edges-export">Download all matching edges</button>'
              : '',
          ) +
          '<div id="mr-edges"></div>',
      ) +
      panel(
        'Functional enrichment',
        tools(
          menu('collection', 'Collection', ref ? ['GO'] : ['GO', 'KEGG'], collection),
          cutoff('qcut', 'Maximum BH FDR', p.qcut ?? 1),
          field('termSearch', archivedPathways ? 'Pathway ID' : 'Term, ID or overlap gene', p.termSearch || ''),
        ) +
          flag(terms.interactive ? 'Exploratory · filtered query' : 'Archived enrichment') +
          note(
            esc(summary.annotated_targets) +
              ' unique annotated targets · ' +
              esc(summary.annotated_background) +
              ' background genes · ' +
              esc(summary.tested_terms) +
              ' tested terms · ' +
              esc(summary.terms_BH05) +
              ' at BH < 0.05.',
          ) +
          note(
            archivedPathways
              ? 'These archived statistics use the full comparison, direction and evidence family. Network filters leave them unchanged. Select an ID to view pathway details at <a href="https://www.kegg.jp/kegg/legal.html">KEGG</a>. Live pathway queries and gene lists require a service license.'
              : 'GO uses <a href="https://www.gsea-msigdb.org/gsea/msigdb_license_terms.jsp">MSigDB C5/M5 2025.1</a> (© 2004–2025 Broad Institute, MIT and Regents of the University of California, <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>), mapped to species-specific Entrez IDs.' +
                (ref ? ' Archived KEGG statistics are available for reviewed differential sets.' : ''),
          ) +
          note(
            'Upper-tail hypergeometric enrichment uses the species, evidence and collection background of annotated targets linked to ' +
              (ref ? 'all eligible reference miRNAs' : 'tested miRNAs') +
              '. BH includes eligible zero-overlap terms. Only positive overlaps appear below.' +
              (archivedPathways ? '' : ' Narrowing the network updates the query against the same background.') +
              ' Term display filters leave P values unchanged.',
          ) +
          (archivedPathways ? '' : backgroundPanel) +
          (summary.reason ? empty(esc(pretty(summary.reason))) : '') +
          termPlot(rows, p) +
          termDetail +
          '<div id="mr-terms"></div>',
      );
    return {
      html,
      after: [
        () => {
          bindBackground({ ...query, collection }, summary.annotated_background);
          const lookup = $('mr-choice-search');
          lookup.oninput = () => {
            for (const label of $('mr-choices').querySelectorAll('.mr-selection label'))
              label.hidden = !contains(label.textContent, lookup.value);
          };
          table('mr-edges', page.rows, {
            noExport: true,
            keys: [
              'mature_name',
              'MIMAT',
              'target_symbol',
              'target_entrez',
              'source',
              ...(pred ? ['score', 'score_type'] : ['pmids']),
              'source_records',
            ],
            active: (r) => r.target_entrez === selectedGene?.target_entrez,
            render: {
              mature_name: (r) => action('mirnas', r.MIMAT, r.mature_name),
              target_symbol: (r) => action('picked', r.target_entrez, r.target_symbol || r.target_entrez),
              pmids: (r) =>
                r.pmids
                  .split(',')
                  .filter((k) => /^\d+$/.test(k))
                  .map(
                    (k) =>
                      '<a href="https://pubmed.ncbi.nlm.nih.gov/' +
                      k +
                      '/" target="_blank" rel="noopener">' +
                      k +
                      '</a>',
                  )
                  .join(', ') || '—',
            },
          });
          table('mr-terms', rows, {
            keys: ['term', ...(archivedPathways ? [] : ['name']), 'overlap', 'fold_enrichment', 'p', 'bh_fdr'],
            credit: terms.credits?.[collection],
            active: (r) => r === term,
            render: { term: (r) => action('term', r.term, r.term), name: (r) => esc(pretty(r.name)) },
          });
          const b = $('mr-edges-export');
          if (b)
            b.onclick = async () => {
              b.disabled = true;
              try {
                csv(
                  item.version + '-' + query.direction + '-' + query.evidence,
                  (await read('network', { ...query, export: 'all' })).rows, undefined, first.credits?.targets,
                );
              } catch {
                b.textContent = 'Download failed · retry';
              } finally {
                b.disabled = false;
              }
            };
        },
      ],
    };
  }
  // Only the retained consensus analyses have archived network / enrichment sets.
  const consensus = {
    psoriasis_whole_paired: 'Psoriasis · paired whole skin',
    psoriasis_skin_exact: 'Psoriasis · skin layers',
    psoriasis_three_whole: 'Psoriasis · three whole-skin studies',
    mouse_age: 'Mouse · aging',
    mouse_Zswim8: 'Mouse · Zswim8',
  };
  function crossTabs(view) {
    return tools(...[['','Concordance'],['network','Regulatory network'],['terms','GO & KEGG']].map(
      ([id,label])=>'<button type="button" '+set('xview',id)+' aria-pressed="'+(view===id)+'">'+label+'</button>'));
  }
  const archiveBase = '/data/assay-supplement/20261214-v1/';
  const archiveCache = new Map();
  async function archived(file) {
    if (!archiveCache.has(file)) {
      const response = await fetch(archiveBase+file,{headers:{Accept:'application/json'}});
      if (!response.ok || !response.headers.get('content-type')?.includes('json')) throw Error();
      const data = await response.json();
      if (archiveCache.size >= 6) archiveCache.delete(archiveCache.keys().next().value);
      archiveCache.set(file,data);
    }
    return archiveCache.get(file);
  }
  async function consensusResults(c, analysis, p) {
    const view = p.xview;
    const edges = view==='network';
    const direction = p.direction==='down'?'down':'up';
    const predicted = p.evidence==='computational_prediction';
    const evidence = predicted?'computational_prediction':'experimental_reporter';
    const collection = p.collection==='KEGG'?'KEGG':'GO';
    const header = panel('Cross-study analysis',tools(
      menu('analysis','Archived analysis',c.cross.filter(a=>Object.hasOwn(consensus,a.id)).map(a=>[a.id,consensus[a.id]]),analysis.id),
      menu('direction','Shared direction',[['up','Up'],['down','Down']],direction),
      menu('evidence','Target evidence',[
        ['experimental_reporter','Reporter-supported'],['computational_prediction','Predicted · miRDB v6']
      ],evidence),
    ) + flag(analysis.level) + note(esc(analysis.note)) + crossTabs(view));
    const title = edges?'Consensus target network':'Consensus enrichment';
    const result = (body, after=[])=>({html:header+panel(title,body),after});
    let group,rows,credits;
    try {
      const index = await archived('mirna.json');
      if(index.version!==c.release) throw Error();
      credits = index.credits;
      const analysisData = index.analyses.find(a=>a.id===analysis.id);
      group = analysisData.groups.find(g=>g.direction===direction && g.evidence===evidence);
      if (!group.edges) return result(empty('No mature miRNA with mapped targets was retained for this direction and evidence family. Choose another direction or evidence family.'));
      const n = edges?group.edges:group[collection].tested;
      if (!n) return result(empty('No terms were tested for this selection.'));
      const file = edges?group.edgeFile:group[collection].file;
      if (file!=='mirna/'+analysis.id+'-'+direction+'-'+evidence+'-'+(edges?'edges':collection)+'.json') throw Error();
      rows = (await archived(file)).rows;
      if (rows.length!==n || rows.some(r=>r.evidence!==evidence || r.direction!==direction ||
        (!edges && r.collection!==collection))) throw Error();
    } catch {
      archiveCache.clear();
      return result(empty('The selected archive could not be loaded. The concordance table is still available.')+
        action('xview',view,'Retry'));
    }
    const filename = [analysis.id,direction,evidence,edges?'edges':collection].join('-');
    if (edges) {
      const matching=rows.filter(r=>(!p.mirnas || p.mirnas===r.MIMAT) && contains(
        [r.mature_name,r.MIMAT,r.target_symbol,r.target_entrez].join(' '),p.gene||''));
      const picked=matching.find(r=>r.target_entrez===p.picked)||matching[0];
      const detail=picked?'<h3>'+esc(picked.target_symbol||picked.target_entrez)+'</h3>'+
        tools('<a href="https://www.ncbi.nlm.nih.gov/gene/'+encodeURIComponent(picked.target_entrez)+'" target="_blank" rel="noopener">Entrez '+esc(picked.target_entrez)+'</a>',
          action('gene',picked.target_entrez,'Filter to gene'))+
        note(esc(picked.mature_name+' · '+picked.MIMAT+' · '+pretty(picked.source)+
          (predicted?' · score '+fmt(picked.score):picked.pmids?' · PMID '+picked.pmids:''))) : '';
      const controls = tools(field('gene','miRNA, gene or ID',p.gene||''),
        p.mirnas?action('mirnas','','Remove '+p.mirnas):'', action('reset','','Reset filters'),
        flag(matching.length.toLocaleString()+' of '+group.edges.toLocaleString()+' edges'));
      return result(controls + note('These reference interactions involve miRNAs with a shared direction across studies. They do not establish regulation in the sampled tissue.')+
        '<details><summary>Evidence sources</summary>'+note(esc(credits.targets))+'</details>'+
        networkGraph(matching,p,true)+detail+'<div id="mr-consensus-edges"></div>',[
        ()=>table('mr-consensus-edges',matching,{
          filename,credit:credits.targets,
          keys:['mature_name','MIMAT','target_symbol','target_entrez','source',predicted?'score':'pmids'],
          labels:{mature_name:'Mature miRNA',target_symbol:'Target',target_entrez:'Entrez',pmids:'PMIDs'},
          active:r=>r===picked,
          render:{mature_name:r=>action('mirnas',r.MIMAT,r.mature_name),target_symbol:r=>action('picked',r.target_entrez,r.target_symbol||r.target_entrez)},
        }),
      ]);
    }
    const kegg=collection==='KEGG';
    const stats=group[collection];
    const threshold=num(p.qcut)&&+p.qcut>=0&&+p.qcut<=1 ? +p.qcut : 1;
    const matching=rows.filter(r=>r.bh_fdr<=threshold && contains(r.term+' '+pretty(r.name||''),p.termSearch||''));
    const selected=matching.find(r=>r.term===p.term)||matching[0];
    const plotted=matching.filter(r=>r.overlap>0).slice(0,20).map(r=>({...r,name:r.name||r.term}));
    const detail=selected?'<h3>'+esc(pretty(selected.name||selected.term))+'</h3>'+
      note('Overlap '+selected.overlap+' of '+selected.query_n+' query genes · '+selected.term_n+' of '+selected.background_n+' background genes · BH '+fmt(selected.bh_fdr))+
      '<a target="_blank" rel="noopener" href="'+(kegg?'https://www.kegg.jp/pathway/':'https://amigo.geneontology.org/amigo/term/')+
      encodeURIComponent(selected.term)+'">'+esc(selected.term)+' ↗</a>':'';
    return result(tools(menu('collection','Collection',['GO','KEGG'],collection),
      cutoff('qcut','Maximum BH FDR',threshold),field('termSearch',kegg?'Pathway ID':'Term or GO ID',p.termSearch||''))+
      note(stats.tested.toLocaleString()+' terms tested · '+stats.passing.toLocaleString()+' at BH < 0.05. Archived statistics use the complete target group, independent of network filters.')+
      '<details><summary>Source and attribution</summary>'+note(esc(credits[collection]))+'</details>'+
      (plotted.length?termPlot(plotted,p):matching.length?note('The matching terms have no overlapping targets.'):'')+
      detail+'<div id="mr-consensus-terms"></div>',[
      ()=>table('mr-consensus-terms',matching,{
        filename,credit:credits[collection],
        keys:['term',...(kegg?[]:['name']),'overlap','fold_enrichment','p','bh_fdr'],
        labels:{term:kegg?'Pathway':'GO ID',name:'Term',fold_enrichment:'Fold enrichment',p:'P',bh_fdr:'BH FDR'},
        active:r=>r===selected,
        render:{term:r=>action('term',r.term,r.term),name:r=>esc(pretty(r.name))},
      }),
    ]);
  }
  async function cross(c, p) {
    const analysis = c.cross.find((r) => r.id === (p.analysis || c.cross[0].id));
    if (!analysis) throw Error('Unknown or retired analysis.');
    const available = Object.hasOwn(consensus,analysis.id);
    if (available && ['network','terms'].includes(p.xview)) return consensusResults(c,analysis,p);
    const data = await read('cross', { analysis: analysis.id });
    const rows = data.rows.filter((r) => contains(Object.values(r).join(' '), p.search || ''));
    const keys = Object.keys(data.rows[0] || {}),
      axes = keys.filter((k) => k.endsWith('_logFC') && k !== 'anchor_logFC');
    const axis = axes.includes(p.axis) ? p.axis : axes[0];
    const label = (r) => r.mature_id || r.cluster_id || r.accession;
    const points = axis
      ? rows
          .filter((r) => num(r.anchor_logFC) && num(r[axis]))
          .map((r) => ({
            x: +r.anchor_logFC,
            y: +r[axis],
            label: label(r),
            attr: set('focus', label(r)),
            active: p.focus === label(r),
            c: r.anchor_logFC * r[axis] > 0 ? palette[2] : palette[1],
          }))
      : [];
    const selected = p.focus ? rows.find((r) => label(r) === p.focus) : null;
    const html = panel(
      'Cross-study evidence and paper checks',
      tools(
        menu(
          'analysis',
          'Archived analysis',
          c.cross.map((r) => [
            r.id,
            r.id === 'wounds' ? 'Wounds · paired miRNA–mRNA evidence' : consensus[r.id] || pretty(r.id),
          ]),
          analysis.id,
        ),
        field('search', 'Search all fields', p.search || ''),
        axis ? menu('axis', 'Comparison axis', axes, axis) : '',
      ) +
        (available ? crossTabs('') : '') +
        flag(analysis.level) +
        '<details><summary>Original review note</summary><p lang="en">' +
        esc(analysis.note) +
        '</p></details>' +
        note(
          'Each table retains its original population, feature definitions and adjustment family. Shared direction alone does not establish independent replication or causal regulation. The wounds view reports the archived joint-analysis counts.',
        ) +
        (axis
          ? scatter(points, 'Anchor logFC', pretty(axis), { x: [0], y: [0] }) +
            note(
              'Green · same nonzero sign &nbsp; Red · other. Select a point or table entry to inspect a feature.',
            )
          : '') +
        (selected
          ? '<h3>' +
            esc(label(selected)) +
            '</h3>' +
            note(
              esc(
                Object.entries(selected)
                  .map(([k, v]) => pretty(k) + ' = ' + v)
                  .join(' · '),
              ),
            )
          : '') +
        '<div id="mr-cross"></div>',
    );
    const after = [
      () =>
        table('mr-cross', rows, {
          active: (r) => r === selected,
          render: axis ? { mature_id: (r) => action('focus', label(r), label(r)) } : {},
        }),
    ];
    if (analysis.id !== 'wounds') return { html, after };
    const designs = unique(data.rows.map((r) => r.contrast));
    const args = {
      wound: p.wound || designs[0],
      family: p.family || 'reporter',
      metric: p.metric || 'BH',
      cutoff: p.cutoff || 0.05,
      needle: p.needle || '',
      start: +p.start || 0,
    };
    const edges = await read('wounds', args);
    const pair = (r) => r.mature_id + ' / ' + r.GeneSymbol;
    const pointsJoint = edges.rows
      .filter((r) => num(r.logFC_mir) && num(r.logFC_mrna))
      .map((r) => ({
        x: +r.logFC_mir,
        y: +r.logFC_mrna,
        label: pair(r),
        active: p.edge === pair(r),
        attr: set('edge', pair(r)),
      }));
    const detail = edges.rows.find((r) => p.edge === pair(r));
    const joint = panel(
      'Matched miRNA and mRNA specimens · GSE174661',
      note(
        'These are tissue-level contrast effects from matched specimens. Opposite signs do not establish within-patient correlation or direct regulation. No venous ulcer edges remained robust in the age and sex sensitivity check.',
      ) +
        tools(
          menu('wound', 'Contrast', designs, args.wound),
          menu('family', 'Evidence', ['reporter', 'predicted'], args.family),
          menu('metric', 'Adjustment', ['BH', 'BY'], args.metric),
          cutoff('cutoff', 'Maximum adjusted P', args.cutoff),
          field('needle', 'miRNA, gene or ID', args.needle),
        ) +
        note(
          edges.total.toLocaleString() +
            ' matching edges. Plot, sortable table and CSV cover this block of up to 100 edges, starting at ' +
            (edges.total ? args.start + 1 : 0) +
            ' in archived BH order.',
        ) +
        tools(
          args.start ? action('start', Math.max(0, args.start - 100), 'Previous 100') : '',
          args.start + 100 < edges.total ? action('start', args.start + 100, 'Next 100') : '',
        ) +
        scatter(pointsJoint, 'miRNA logFC', 'mRNA logFC', { x: [0], y: [0] }) +
        (detail
          ? note(
              esc(pair(detail)) +
                ' · joint P ' +
                fmt(detail.p_joint) +
                ' · BH ' +
                fmt(detail.BH) +
                ' · BY ' +
                fmt(detail.BY),
            )
          : '') +
        '<div id="mr-joint"></div>',
    );
    after.push(() =>
      table('mr-joint', edges.rows, {
        active: (r) => r === detail,
        render: { mature_id: (r) => action('edge', pair(r), r.mature_id) },
      }),
    );
    return { html: html + joint, after };
  }
  // The navigation and views reuse the same controls, rows and downloads.
  function node(tag, cls, label) {
    const el = document.createElement(tag);
    el.className = cls;
    if (label) el.textContent = label;
    return el;
  }
  function disclosure(container, label, elements) {
    const children = elements.filter(Boolean);
    if (!children.length) return;
    const box = node('details', 'mr-methods');
    box.append(node('summary', '', label), ...children);
    container.append(box);
  }
  function split(chart, end, label) {
    if (!chart || !end) return;
    const columns = node('div', 'mr-columns');
    const inspection = node('aside', 'mr-inspection');
    const first = chart.nextElementSibling;
    chart.before(columns);
    columns.append(chart);
    if (!first || first === end) return;
    inspection.append(node('div','mr-kicker',label));
    let cursor = first;
    while (cursor && cursor !== end) {
      const next = cursor.nextElementSibling;
      inspection.append(cursor);
      cursor = next;
    }
    columns.append(inspection);
  }
  window.addEventListener('hashchange',()=>{
    for(const a of nav.querySelectorAll('.mr-jump'))a.classList.toggle('is-section',location.hash===a.hash);
  });
  function polishWorkspace() {
    const scopes=[...work.querySelectorAll(':scope > .mr-scope')];
    const source=scopes[0];
    for(const select of work.querySelectorAll('select'))select.title=select.selectedOptions[0]?.textContent||'';
    if(tab==='studies'){
      const panel=$('mr-studies').parentNode;
      panel.classList.add('mr-index');
      const counts=panel.querySelector('.mr-counts');
      panel.before(counts);
      counts.classList.add('mr-overall');
      for(const span of counts.children) {
        const [value,...name]=span.textContent.split(' ');
        span.replaceChildren(node('strong','',value),node('span','',name.join(' ')));
      }
      const search=panel.querySelector('[type=search]');
      search.placeholder='Accession, title or topic';
      panel.querySelector('h2').textContent='Find a study';
      panel.querySelector('.mr-note').textContent='Select a study for sample QC and exclusions, or open its profiles, matrices or comparisons directly.';
    }
    if(source) {
      const tools=source.querySelector(':scope > .mr-tools');
      if(tab==='expression'){
        source.querySelector('h2').textContent='Study and expression source';
        const meta=source.querySelector('details');
        const study=source.querySelector(':scope > p:not(.mr-note)');
        const qc=source.querySelector(':scope > .mr-note');
        if(meta && study && qc){
          meta.querySelector('summary').after(study,qc);
          meta.querySelector('summary').textContent='Study metadata, QC and exclusions';
          source.append(meta);
        }
        const measures=source.querySelector('.mr-measures');
        if(measures) {
          const sample=measures.querySelector('[data-key=sample]')?.parentElement;
          const search=measures.querySelector('[data-key=search]');
          if(sample)sample.setAttribute('class','mr-sample-filter');
          if(search)search.placeholder='miRNA or MIMAT ID';
        }
      }
      if(['targets','differential'].includes(tab)){
        const detail=source.querySelector('details');
        const label=source.querySelector(':scope > b');
        if(label && detail) {
          const flag=source.querySelector('.mr-flag');
          const row=node('div','mr-context');
          if(flag)row.append(flag);
          row.append(label);
          detail.before(row);
        }
        if(tab==='targets' && scopes.length>1){
          const filters=scopes[1];
          const primary=filters.querySelector('.mr-tools');
          const second=filters.querySelector('.mr-tools:has(a[href*="cross-omics"])');
          const methods=filters.querySelector('.mr-methods');
          const controls=node('div','mr-disclosures');
          if(primary) {
            primary.classList.add('mr-subfilters');
            source.append(primary);
          }
          const choices=filters.querySelector('#mr-choices');
          if(choices)source.append(choices);
          for(const element of [...filters.children]){
            if(element.tagName!=='H2' && element!==methods && element!==second &&
                (element.textContent.trim() || element.children.length))source.append(element);
          }
          if(detail)controls.append(detail);
          if(methods)controls.append(methods);
          if(second)controls.append(second);
          source.append(controls);
          filters.remove();
        }
      }
      if(tools)tools.classList.add('mr-primary-filters');
    }
    for(const panel of work.querySelectorAll('.mr-panel')){
      const zoom=panel.querySelector(':scope > .mr-tools:has(button[data-set=zoom],button[data-set=termZoom])');
      if(zoom){
        const head=panel.querySelector('h2');
        const row=node('div','mr-plot-head');
        head.before(row);
        row.append(head,zoom);
      }
      const modes=panel.querySelector(':scope > .mr-tools:has([data-set=xview])');
      if(modes)modes.classList.add('mr-segments');
      const chart=panel.querySelector(':scope > .mr-columns');
      if(chart && ['target-network','consensus-network'].includes(panel.id)){
        const notes=[...panel.querySelectorAll(':scope > .mr-note')];
        for(const note of notes)chart.after(note);
      }
    }
    const matrix=$('mr-rank');
    if(matrix){
      const profile=work.querySelector('.mr-profile');
      const key=profile?.querySelector(':scope > h3');
      const action=profile?.querySelector(':scope > a');
      if(key && action){
        const row=node('div','mr-feature');
        key.before(row);
        row.append(key,action);
      }
    }
    const joint=$('joint');
    if(joint && $('mr-cross')){
      const summary=$('mr-cross');
      const detail=node('details','mr-methods');
      summary.before(detail);
      detail.append(node('summary','','Show measured edges by contrast and evidence'),summary);
    }
    for(const field of work.querySelectorAll('input[type=search]')){
      if(!field.placeholder)field.placeholder=field.parentNode.firstChild.textContent.trim();
    }
    for(const span of work.querySelectorAll('.mr-counts:not(.mr-overall) span')) {
      const m=span.textContent.match(/^([0-9,]+) (.+)$/);
      if(m)span.replaceChildren(node('strong','',m[1]),' '+m[2]);
    }
  }

  function organize(c, p) {
    work.dataset.module = tab;
    const panels = [...work.querySelectorAll(':scope > .mr-panel')];
    const find = (label) => panels.find(panel => panel.firstElementChild.textContent === label);
    const source = find('Study design') || find('Species reference') || find('Study and sample coverage');
    const header = work.querySelector('.mr-heading-actions');
    const study = work.querySelector('[data-key=study]')?.value;
    const counts = c.contrasts.filter(r=>r.study===study).length;
    if (study) {
      const sampleLink = node('a','mr-inline-link',study+' samples');
      sampleLink.href = path+'?'+new URLSearchParams({study});
      if(records.some(r=>r.study===study))header.append(sampleLink);
      if (tab==='expression' && counts) {
        const toDE = node('a','mr-action','Compare groups');
        toDE.href = path+'?'+new URLSearchParams({tab:'differential',study});
        header.append(toDE);
      }
    }
    if (source) {
      source.classList.add('mr-scope');
      const direct = work.querySelector(':scope > .mr-tools');
      if (direct) {
        const controls = source.querySelector('.mr-tools');
        if (controls) {
          controls.prepend(...direct.children);
          direct.remove();
        } else source.firstElementChild.after(direct);
      }
      if (find('Study design')) {
        const detail = source.querySelector('details');
        if (detail) {
          detail.firstElementChild.textContent = 'Study design and review';
          detail.firstElementChild.after(...source.querySelectorAll(':scope > .mr-note'));
        }
      }
    }
    const shortcuts = [];
    function section(el,id,title) {
      if (!el) return;
      el.id = id;
      shortcuts.push([id,title]);
    }
    if (tab==='expression') {
      const matrix = find('Expression matrix');
      const profile = find('Expression profile');
      const group = node('div','mr-overview');
      if (matrix) {
        const controls = matrix.querySelector('.mr-tools');
        controls.classList.add('mr-measures');
        source.append(controls);
        const note = matrix.querySelector('.mr-note');
        if (note) source.append(note);
        if (profile) {
          matrix.before(group);
          group.append(profile,matrix);
          matrix.classList.add('mr-rank-panel');
          profile.classList.add('mr-profile');
          profile.firstElementChild.textContent = 'Expression profile';
          const grid = profile.querySelector('.mr-grid');
          const across = grid.lastElementChild;
          const conditions = node('section','mr-panel mr-conditions');
          conditions.append(node('h2','','Expression by condition'),across);
          const explanation = grid.nextElementSibling;
          if(explanation?.classList.contains('mr-note')) conditions.append(explanation);
          across.querySelector('h3').textContent = profile.querySelector('h3').textContent;
          group.after(conditions);
          section(group,'profile','Profile & matrix');
          section(conditions,'conditions','By condition');
        } else section(matrix,'profile','Expression matrix');
      }
      section(find('Expression heatmap'),'heatmap','Heatmap');
      section(find('Expression distribution'),'distributions','Distribution');
      section(find('PCA and sample clustering'),'clustering','PCA & clustering');
    }
    if (tab==='differential') {
      const panel = find('Volcano plot');
      if (panel) {
        section(panel,'volcano','Volcano plot');
        section(find('Comparison samples'),'samples','Study groups');
        const chart = panel.querySelector(':scope > .mr-scroll');
        const table = $('mr-differential');
        const notes = [...panel.querySelectorAll(':scope > .mr-note')].slice(0,2);
        split(chart,table,'Selected miRNA');
        disclosure(panel.querySelector('.mr-inspection') || panel,'Plot and effect definitions',notes);
        table.before(node('h3','mr-table-label','Differential results'));
        shortcuts.splice(1,0,['mr-differential','Results table']);
      }
    }
    if (tab==='targets') {
      const filters = find('Target gene identification');
      if (filters) {
        filters.classList.add('mr-scope');
        const flag = filters.querySelector('.mr-flag');
        if (flag) filters.querySelector('.mr-tools').append(flag);
        disclosure(filters,'Sources and evidence levels',[...filters.querySelectorAll(':scope > .mr-note')]);
      }
      const network = find('Regulatory network');
      const enrichment = find('Functional enrichment');
      section(network,'target-network','Network');
      section(enrichment,'functional','GO & KEGG');
      if (network) {
        const chart = network.querySelector(':scope > .mr-scroll');
        const pagination = network.querySelector(':scope > #mr-edges')?.previousElementSibling;
        split(chart,pagination,'Selected gene');
        if ($('mr-edges')) shortcuts.splice(1,0,['mr-edges','Target table']);
      }
      if (enrichment) {
        const notes = [...enrichment.querySelectorAll(':scope > .mr-note')];
        disclosure(enrichment,'Background and methods',notes.slice(1,3));
        const chart = enrichment.querySelector(':scope > .mr-scroll');
        if (chart) {
          const zoom = chart.nextElementSibling;
          chart.before(zoom);
          split(chart,$('mr-terms'),'Selected term');
        }
      }
    }
    if (tab==='cross-study') {
      section(panels[0],'comparison','Across studies');
      const supplement = find('Cross-study analysis');
      if (supplement) {
        supplement.classList.add('mr-scope');
        const edges = $('mr-consensus-edges');
        const terms = $('mr-consensus-terms');
        const graphic = panels[1].querySelector(':scope > .mr-scroll');
        if (edges || terms) {
          section(panels[1],edges?'consensus-network':'consensus-enrichment',edges?'Target network':'GO & KEGG');
          if (graphic) {
            if (terms) graphic.before(graphic.nextElementSibling);
            split(graphic,edges || terms,edges?'Selected gene':'Selected term');
          }
          shortcuts.push([(edges||terms).id,'Results table']);
        }
      } else section(panels[1],'joint','Paired miRNA–mRNA');
      if (!panels[1] || supplement) {
        const joint = node('a','mr-action','Paired miRNA–mRNA');
        joint.href=path+'?tab=cross-study&analysis=wounds#joint';
        header.append(joint);
      }
      const chart=panels[0].querySelector(':scope > .mr-scroll');
      split(chart,$('mr-cross'),'Linked feature');
      if (chart && !p.focus) {
        const side=panels[0].querySelector('.mr-inspection');
        if (side) {
          side.prepend(node('h3','','Compare effect directions'));
          side.append(node('p','mr-note','Choose a plotted point or a feature in the table to inspect both studies.'));
        }
      }
    }
    for (const a of nav.querySelectorAll('[data-jump]')) a.remove();
    let after = nav.querySelector('[aria-current=page]');
    for (const [id,label] of shortcuts) {
      const a = node('a','mr-jump mi-subsection',label);
      a.dataset.jump=id;
      a.href='#'+id;
      a.classList.toggle('is-section',location.hash===a.hash);
      a.onclick=()=>{
        const dest=$(id);
        if(dest){dest.tabIndex=-1;dest.focus({preventScroll:true});}
      };
      after.after(a);
      after=a;
    }
    window.arrangeSampleSidebar(sidebar);
    polishWorkspace();
    for (const chart of work.querySelectorAll('svg[data-chart-scale]')) {
      const v = chart.viewBox.baseVal;
      const scale = Number(chart.dataset.chartScale) || 1;
      chart.style.width = (100*scale)+'%';
      if (v.width > 820 || scale!==1) chart.style.minWidth = v.width*scale+'px';
      if (chart.querySelector('[data-set]')) {
        chart.setAttribute('role','group');
        for (const point of chart.querySelectorAll('[data-set]')) {
          point.setAttribute('role','button');
          point.setAttribute('tabindex','0');
          const label=point.querySelector('title')?.textContent || point.textContent || point.dataset.value;
          point.setAttribute('aria-label',label);
        }
      }
    }
    if (revision===1 && location.hash) requestAnimationFrame(()=>$(location.hash.slice(1))?.scrollIntoView({block:'start'}));
  }
  work.addEventListener('keydown', e=>{
    const point=e.target.closest('svg [data-set]');
    if (!point || ![' ','Enter'].includes(e.key)) return;
    e.preventDefault();
    change(point.dataset.set,point.dataset.value);
  });

  async function render() {
    renderedQuery=location.search;
    const token = ++revision,
      p = params();
    if (!p.study && p.cohort) p.study = p.cohort;
    work.setAttribute('aria-busy', 'true');
    if (!work.innerHTML) work.innerHTML = note('Loading reviewed microRNA results…');
    try {
      const c = await read('catalog');
      const result = await { studies, expression, differential, targets, 'cross-study': cross }[tab](c, p);
      if (token !== revision) return;
      const active = document.activeElement,
        key = active?.dataset.key,
        position = active?.selectionStart;
      const lookup = $('mr-choice-search')?.value;
      const open = [...work.querySelectorAll('details[open]')].map(
        (d) => d.querySelector('summary')?.textContent.split(' · ')[0],
      );
      work.innerHTML =
        '<div class="mr-heading"><div><span class="mr-kicker">microRNA</span><h1>' +
        esc(tabs[tab]) +
        '</h1></div><div class="mr-heading-actions"></div></div>' +
        result.html;
      for (const fn of result.after || []) fn();
      organize(c, p);
      if (lookup && $('mr-choice-search')) {
        $('mr-choice-search').value = lookup;
        $('mr-choice-search').oninput();
      }
      for (const d of work.querySelectorAll('details'))
        if (open.includes(d.querySelector('summary')?.textContent.split(' · ')[0])) d.open = true;
      let next = key && work.querySelector('[data-key="' + key + '"]');
      if (!next && active?.hasAttribute('data-choice'))
        next = [...work.querySelectorAll('[data-choice]')].find((x) => x.value === active.value);
      if (!next && active?.dataset.set)
        next = [...work.querySelectorAll('button[data-set]')].find(
          (x) => x.dataset.set === active.dataset.set && x.dataset.value === active.dataset.value,
        );
      if (next) {
        next.focus({ preventScroll: true });
        if (position != null && next.type === 'search') next.setSelectionRange(position, position);
      }
      const current = params();
      for (const a of nav.querySelectorAll('a[data-tab]')) {
        const url = new URL(a.href),
          dest = url.searchParams.get('tab');
        if (['expression', 'differential', 'targets'].includes(dest)) {
          const id =
            current.study || work.querySelector('[data-key=study]')?.value ||
            c.contrasts.find((r) => r.version === current.contrast)?.study ||
            (tab === 'expression' ? c.studies[0].study : '');
          if (id) url.searchParams.set('study', id);
          url.searchParams.delete('contrast');
          if (dest !== 'expression' && current.contrast) url.searchParams.set('contrast', current.contrast);
          a.href = url;
        }
      }
    } catch (error) {
      if (token === revision)
        work.innerHTML =
          '<h1>' +
          esc(tabs[tab]) +
          '</h1>' +
          empty(esc(error.message)) +
          '<a href="' +
          link({ tab }) +
          '">Reset view</a> · <a href="' +
          path +
          '">Sample Browser</a>';
    } finally {
      if (token === revision) work.setAttribute('aria-busy', 'false');
    }
  }
  render();
  matchMedia('(max-width:619px)').addEventListener('change', render);
})();
