// Read the frozen applied query in archive order, retaining original page offsets.
// Reuse the visible page and serialize requests to avoid bursts on large results.
export async function collectWgbsRows(query, visible, shownOffset, scope, read, signal, progress) {
  const { total, limit } = visible;
  const invalid = () => Error('The archive returned incomplete or mismatched results. Refresh the query and try again.');
  if (!Number.isSafeInteger(total) || total < 1 || !Number.isSafeInteger(limit) || limit <= 0 ||
      !Number.isSafeInteger(shownOffset) || shownOffset < 0 || shownOffset >= total ||
      shownOffset % limit || !scope || !['diff','terms','genes','sites'].includes(query.view)) throw invalid();
  const seen = new Set(), all = [];
  const groupFields = ['contrast','feature','rule','direction','resource'];
  const site = query.view === 'sites' && /^([\w.-]+):(\d+)-(\d+)$/.exec(query.locus);
  if (query.view === 'sites' && (!site || total > +site[3] - +site[2] ||
      !Number.isSafeInteger(+query.depth) || +query.depth < 1)) throw invalid();
  let lastAnchor = -1;
  for (let offset = 0; offset < total; offset += limit) {
    signal.throwIfAborted();
    const page = offset === shownOffset ? visible : await read({...query, offset}, signal);
    signal.throwIfAborted();
    if (page.total !== total || page.offset !== offset || page.limit !== limit || page.scope !== scope ||
        page.state !== 'available' || !Array.isArray(page.rows) || page.rows.length !== Math.min(limit,total-offset) ||
        (query.view === 'terms' && (!page.group || groupFields.some(k => page.group[k] !== query[k]) ||
         ['background','query','tested','status'].some(k => page.group[k] !== visible.group?.[k])))) throw invalid();
    for (const x of page.rows) {
      if (!x || typeof x !== 'object' || Array.isArray(x) ||
          ['sample','assembly','source_page_offset','version','view','source_study','source_scope'].some(k => k in x))
        throw invalid();
      let id;
      if (query.view === 'terms') {
        if (groupFields.some(k => x[k] !== query[k])) throw invalid();
        id = x.term_id;
      } else if (query.view === 'genes') {
        id = x.gene_id;
      } else {
        if (!x.chrom || !Number.isSafeInteger(x.start0) || !Number.isSafeInteger(x.end0) ||
            x.start0 < 0 || x.start0 >= x.end0) throw invalid();
        if (query.view === 'sites') {
          if (site[1] !== x.chrom || x.start0 < +site[2] || x.start0 >= +site[3] ||
              x.start0 <= lastAnchor || x.end0 !== x.start0 + 1 ||
              !Number.isSafeInteger(x.depth) || x.depth < +query.depth ||
              !Number.isSafeInteger(x.m) || !Number.isSafeInteger(x.u) || x.m < 0 || x.u < 0 ||
              x.m + x.u !== x.depth || !Number.isFinite(x.beta) || x.beta < 0 || x.beta > 1 ||
              Math.abs(x.beta - x.m / x.depth) > 1e-6) throw invalid();
          lastAnchor = x.start0;
        }
        id = [x.chrom,x.start0,x.end0].join(':');
      }
      if (typeof id !== 'string' || !id || seen.has(id)) throw invalid();
      seen.add(id);
      all.push({...query,...x,source_page_offset:offset});
    }
    progress(all.length);
  }
  return all;
}

// Verify every library independently before joining on its 0-based C anchors.
export async function readCpGColumn(query, scope, read, signal) {
  async function page(params) {
    signal.throwIfAborted();
    const result = await read(params, signal);
    signal.throwIfAborted();
    if ((result.sample != null && result.sample !== query.sample) ||
        (result.assembly != null && result.assembly !== query.assembly) ||
        result.scope !== scope || result.offset !== params.offset ||
        !Number.isSafeInteger(result.limit) || result.limit < 1 || !Array.isArray(result.rows))
      throw Error('Mismatched CpG page');
    return result;
  }
  const first = await page({...query, offset:0});
  if (first.total === 0 && first.state === 'no_covered_sites' && !first.rows.length) return new Map();
  const calls = await collectWgbsRows(query, first, 0, scope, page, signal, () => {});
  return new Map(calls.map(call => [call.start0, call]));
}

export function joinCpGColumns(ids, columns, chrom, minimum_depth) {
  const positions = Array.from(new Set(columns.flatMap(c => [...c.keys()]))).sort((a,b) => a-b);
  return positions.map(start0 => {
    const row = {chrom, start0, end0:start0+1, minimum_depth};
    const calls = columns.map(c => c.get(start0));
    calls.forEach((call,i) => {
      for (const k of ['m','u','depth','beta','source_page_offset'])
        row[ids[i]+'_'+k] = call?.[k] ?? 'NA';
    });
    if (ids.length > 2) {
      row.libraries_covered = calls.filter(Boolean).length;
      const complete = row.libraries_covered === ids.length;
      const values = complete ? calls.map(x => x.m / x.depth) : [];
      row.mean_beta = complete ? values.reduce((a,b) => a+b,0) / ids.length : 'NA';
      row.beta_range = complete ? Math.max(...values) - Math.min(...values) : 'NA';
    }
    if (ids.length === 2) {
      row.comparator = ids[1];
      row.coverage = calls.every(Boolean) ? 'both' : calls[0] ? 'current_only' : 'comparator_only';
      row.delta_beta_current_minus_comparator = row.coverage === 'both' ? calls[0].beta - calls[1].beta : 'NA';
    }
    return row;
  });
}

// Preserve selection order even if a later library finishes first. Each
// worker reads one page at a time and never starts a new column after abort.
export async function readCpGCohort(ids, fields, scope, read, task, progress) {
  if (!ids.length || new Set(ids).size !== ids.length) throw Error('Invalid library selection');
  const columns = new Array(ids.length);
  let next = 0, done = 0;
  async function worker() {
    while (next < ids.length) {
      task.throwIfAborted();
      const i = next++;
      columns[i] = await readCpGColumn({...fields,sample:ids[i]}, scope, read, task);
      task.throwIfAborted();
      progress(++done);
    }
  }
  await Promise.all(Array.from({length:Math.min(2,ids.length)},worker));
  return columns;
}

// Always use the same C anchors across libraries. Changing the visible
// coverage filter does not change the denominator of either regional mean.
export function summarizeCpGCohort(ids, columns) {
  const anchors = [...columns[0].keys()].filter(pos => columns.every(c => c.has(pos)));
  const shared = anchors.length;
  return columns.map((column,i) => {
    let m = 0, u = 0, sum = 0;
    for (const pos of anchors) {
      const call = column.get(pos);
      m += call.m;
      u += call.u;
      sum += call.m / call.depth;
    }
    if (!Number.isSafeInteger(m+u)) throw Error('Invalid depth total');
    return {sample:ids[i], covered_cpgs:column.size, shared_cpgs:shared,
      shared_m:shared ? m : 'NA', shared_u:shared ? u : 'NA',
      mean_site_beta:shared>=10 ? sum/shared : 'NA',
      weighted_beta:shared>=10 ? m/(m+u) : 'NA',
      support:shared>=10 ? 'sufficient' : 'fewer_than_10_shared'};
  });
}

// Use the same archived measurements on both sites.
export async function mount({ r, panels, signal, node, state }) {
  const assembly = { GRCm38: 'mm10', GRCh38: 'hg38', mm10: 'mm10', hg38: 'hg38' }[r.reference];
  const fmt = (n) =>
    n == null || n === '' || n === 'NA'
      ? '—'
      : Number(n).toLocaleString(
          'en-US',
          Number.isInteger(Number(n)) ? {} : { maximumSignificantDigits: 5 },
        );
  const stat = (n) =>
    n == null || n === '' || n === 'NA'
      ? '—'
      : Number(n) > 0 && Number(n) < 0.001
        ? Number(n).toExponential(3)
        : fmt(n);
  const query = state.params;
  async function load(fields = {}, requestSignal = signal) {
    const response = await fetch(
      '/api/review/wgbs/analysis?' + new URLSearchParams({ sample: r.sample, assembly, ...fields }),
      { signal: requestSignal, cache: 'no-store' },
    );
    if (!response.ok)
      throw Error(
        response.status === 400
          ? (await response.json()).error
          : 'The corrected archive is currently unavailable.',
      );
    return response.json();
  }
  const data = await load();
  if (data.sample.study !== r.study || data.sample.sample !== r.sample || data.sample.assembly !== assembly)
    throw Error('Library identity mismatch');
  const note = (t) => node('p', t, 'wg-note');
  const row = () => node('div', null, 'wg-controls');
  const layers = () => node('div', null, 'wg-layers');
  function toggle(container, title, color, onChange) {
    const label = node('label'), check = node('input');
    check.type = 'checkbox';
    check.checked = true;
    check.onchange = () => onChange(check.checked);
    label.append(check, title);
    label.style.color = color;
    container.append(label);
  }
  function activate(element, description, handler) {
    element.setAttribute('role', 'button');
    element.setAttribute('aria-label', description);
    element.setAttribute('tabindex', 0);
    element.onclick = handler;
    element.onkeydown = e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        handler();
      }
    };
  }
  const button = (t, f) => {
    let b = node('button', t);
    b.type = 'button';
    b.onclick = f;
    return b;
  };
  const field = (label, input) => {
    let l = node('label', label);
    input.setAttribute('aria-label', label);
    l.append(input);
    return l;
  };
  const input = (value = '', placeholder = '') => {
    let e = node('input');
    e.value = value;
    e.placeholder = placeholder;
    return e;
  };
  function select(items, value) {
    let e = node('select');
    for (const [k, t] of items) e.add(new Option(t, k));
    if ([...e.options].some((o) => o.value === value)) e.value = value;
    return e;
  }
  function card(key, title, id) {
    const box = node('article', null, 'wg-card');
    box.id = 'wg-private-' + id;
    box.append(node('h3', title));
    const overview = document.querySelector('.wg-start');
    if (overview && !overview.childElementCount) {
      const links=node('div',null,'wg-quick-links');
      const summary = node('p',fmt(data.sample.new_ge5)+' CpGs at ≥5× depth · '+
        fmt(data.sample.new_weighted_pct)+'% weighted methylation · Corrected counts');
      for (const [anchor,label] of [['genes','Find a gene'],['genome','Inspect CpGs'],
          ...(data.comparisons.length ? [['differential','Compare groups']] : []),['landscape','View TSS profiles']]) {
        const a=node('a',label);
        a.href='#'+anchor;
        links.append(a);
      }
      overview.append(summary,links);
      const provenance=disclosure('Counting method and limitations',
        note('These sample profiles use corrected, strand-collapsed CpG calls. The original tracks and QC reports use different counting and read-end masking rules. Review sample QC before comparing libraries. A change in methylation alone does not establish a change in expression.'));
      overview.append(provenance);
    }
    panels[key].querySelector('h2').after(box);
    return box;
  }
  function table(name, columns, items) {
    let wrap = node('div', null, 'wg-scroll'),
      t = node('table');
    wrap.tabIndex = 0;
    t.setAttribute('aria-label', name);
    let head = t.createTHead().insertRow();
    for (const [k] of columns) {
      let th = node('th', k);
      th.scope = 'col';
      head.append(th);
    }
    let body = t.createTBody();
    for (const item of items) {
      let tr = body.insertRow();
      for (const [, get] of columns) tr.insertCell().append(get(item) ?? '—');
    }
    wrap.append(t);
    return wrap;
  }
  function sourceNote(data) {
    const line = note(data.identifier_only
      ? 'Search by KEGG pathway ID. Project statistics are shown. Pathway names and gene memberships are available at KEGG. '
      : 'Enrichment adapted from MSigDB 2025.1 GO sets © Broad Institute, MIT and Regents of the University of California. ');
    const a = document.createElement('a');
    a.href = data.identifier_only ? 'https://www.kegg.jp/kegg/legal.html' : 'https://www.gsea-msigdb.org/gsea/msigdb_license_terms.jsp';
    a.textContent = data.identifier_only ? 'KEGG terms' : 'Source and CC BY 4.0 license';
    line.append(a);
    return line;
  }
  function pathway(id) {
    const a = document.createElement('a');
    a.href = 'https://www.kegg.jp/pathway/' + encodeURIComponent(id);
    a.textContent = 'Open in KEGG';
    return a;
  }
  function scalar(x) {
    return typeof x === 'object' && x !== null ? JSON.stringify(x) : String(x ?? '');
  }
  function save(name, items, page = {}) {
    const rows = items.map((item) => ({
      sample: r.sample,
      assembly,
      version: data.version,
      ...item,
      ...(['diff','terms'].includes(item.view) ? {library_in_comparison:participates(item.contrast)} : {}),
      source_study: page.libraries?.[item.sample]?.study ?? r.study,
      source_scope: page.scope ?? data.scope,
      source_page_offset: page.offset ?? item.source_page_offset,
      ...(page.filters ? {applied_filters: page.filters, scientific_review: 'HOLD'} : {}),
    }));
    const keys = Array.from(new Set(rows.flatMap(Object.keys)));
    const safe = (x) => {
      let s = scalar(x).replace(/[\r\n\t]/g, ' ');
      return /^[=+@-]/.test(s) && !Number.isFinite(Number(s)) ? "'" + s : s;
    };
    const blob = new Blob(
      [[keys.join('\t'), ...rows.map((x) => keys.map((k) => safe(x[k])).join('\t'))].join('\n') + '\n'],
      { type: 'text/tab-separated-values' },
    );
    let a = node('a');
    a.href = URL.createObjectURL(blob);
    a.download = r.sample + '-' + name + '.tsv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  function svg(tag, attrs, text) {
    let e = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text != null) e.textContent = text;
    return e;
  }
  function plot(title, xlabels, ymax = 1, mid = false) {
    let s = svg('svg', { viewBox: '0 0 660 199', role: 'img', 'aria-label': title, class: 'wg-chart' });
    for (let i = 0; i <= 4; i++) {
      let y = 166 - i * 36;
      s.append(
        svg('line', { x1: 58, x2: 635, y1: y, y2: y, stroke: '#dae2e8' }),
        svg('text', { x: 50, y: y + 4, 'text-anchor': 'end' }, fmt((ymax * i) / 4)),
      );
    }
    for (let i = 0; i < xlabels.length; i++)
      s.append(
        svg(
          'text',
          { x: 60 + (570 * i) / (xlabels.length - 1), y: 188, 'text-anchor': 'middle' },
          xlabels[i],
        ),
      );
    if (mid) s.append(svg('line', { x1: 345, x2: 345, y1: 22, y2: 166, stroke: '#788895' }));
    return s;
  }
  function heat(n) {
    let e = node('span', fmt(n), 'wg-block');
    if (n !== null && n !== '' && n !== 'NA') {
      e.style.backgroundColor = 'hsl(202 56% ' + (96 - 56 * Number(n)) + '%)';
      e.style.color = Number(n) > 0.65 ? 'white' : '#183442';
    }
    return e;
  }
  const messages = {
    no_calls: 'No regions meet the archived criteria in this comparison.',
    not_connected: 'This archive is not connected for this library.',
    not_applicable: 'This analysis does not apply to the selected comparison.',
    no_eligible_tests: 'No eligible gene set was tested for this selection.',
    no_significant_terms: 'Terms were tested, but none met the selected adjusted threshold.',
    no_covered_sites: 'No covered sites meet the depth threshold in this interval.',
    empty_filter: 'No rows match the current filters.',
  };
  function restore(fields) {
    for (const [name, input] of Object.entries(fields)) {
      const value = query.get(name);
      if (value == null || (input.options && ![...input.options].some(o => o.value === value))) continue;
      input.value = value;
    }
  }
  // Give differential and enrichment filters separate namespaces. Preserve the
  // catalog's q, study and page even when all four panels are active.
  function record(p, offset, section) {
    const changes = {['wg.' + p.view + '.offset']: offset || null};
    if (p.view === 'sites') {
      changes.depth = p.depth;
      state.save('sites', p.locus, changes, section);
      return;
    }
    if (p.view === 'genes') {
      changes.gene = p.q;
      // A profile search does not replace an independently selected browser interval.
      if (!query.has('locus') && !query.has('wg.sites')) changes['wg.sites']=initialLocus;
    }
    else for (const [k,v] of Object.entries(p)) {
      if (k !== 'view') changes['wg.' + p.view + '.' + k] = v;
    }
    state.update(changes, section);
  }
  function disclosure(title, ...children) {
    const fold = node('details', null, 'wg-fold');
    fold.append(node('summary',title), ...children);
    return fold;
  }
  function paged(box, name, params, render) {
    const out = node('div');
    out.setAttribute('aria-live', 'polite');
    box.append(out);
    let revision = 0, pendingPage, pendingExport;
    // A new query or leaving the sample invalidates any in-progress download.
    function cancelExport() {
      pendingExport?.abort();
      pendingExport = undefined;
    }
    signal.addEventListener('abort', () => {
      cancelExport();
      pendingPage?.abort();
    }, {once:true});
    function completeExport(bar, p, v, offset) {
      const message = note('');
      message.classList.add('wg-export-status');
      message.setAttribute('role','status');
      const label = 'Export all ' + fmt(v.total) + ' rows (TSV)';
      const action = button(label, async () => {
        if (pendingExport) {
          cancelExport();
          message.textContent = 'Export canceled.';
          action.textContent = label;
          return;
        }
        if (signal.aborted) return;
        const task = pendingExport = new AbortController();
        const finish = window.MultiSAIDLoading?.start('Preparing the complete methylation export…', {signal:task.signal});
        action.textContent = 'Cancel export';
        const progress = n => {message.textContent = 'Preparing ' + fmt(n) + ' of ' + fmt(v.total) + ' rows…';};
        progress(0);
        try {
          const rows = await collectWgbsRows(p, v, offset, data.scope, load, task.signal, progress);
          task.signal.throwIfAborted();
          save([name,p.contrast,p.feature,'all'].filter(Boolean).join('-'),rows,{scope:v.scope,filters:p});
          message.textContent = 'Prepared all ' + fmt(rows.length) + ' rows using the applied filters.';
        } catch (error) {
          if (!task.signal.aborted) message.textContent = error.message + ' No file was saved. Retry the export.';
        } finally {
          finish?.();
          if (pendingExport === task) {
            pendingExport = undefined;
            action.textContent = label;
          }
        }
      });
      bar.append(action,message);
    }
    async function show(offset = 0, linked = false) {
      if (signal.aborted) return;
      cancelExport();
      pendingPage?.abort();
      const request = pendingPage = new AbortController();
      const token = ++revision;
      const p = params();
      const initial = token === 1, entryHash = location.hash;
      if (initial) {
        const saved = query.get('wg.' + p.view + '.offset');
        if (/^\d{1,9}$/.test(saved)) offset = Number(saved);
      }
      const finish = window.MultiSAIDLoading?.start('Loading methylation results…', { signal:request.signal });
      out.replaceChildren(note('Loading…'));
      try {
        if (p.view === 'sites') {
          const match = /^([\w.-]+):(\d+)-(\d+)$/.exec(p.locus);
          if (!match || !Object.hasOwn(data.sizes,match[1]) || +match[2] >= +match[3] || +match[3] > data.sizes[match[1]]) {
            out.replaceChildren(note('Choose a primary chromosome and a valid 0-based interval within ' + assembly + '.'));
            return;
          }
          if (+match[3] - +match[2] > 200000) {
            out.replaceChildren(note('This interval exceeds the 200 kb single-CpG limit. Narrow the interval or inspect the first 200 kb.'),
              button('Query first 200 kb', () => {
                locus.value = match[1] + ':' + match[2] + '-' + (+match[2] + 200000);
                siteForm.requestSubmit();
              }));
            return;
          }
        }
        const applied = p.view === 'diff' && p.q ? {...p, q:await annotationQuery(p.q)} : p;
        request.signal.throwIfAborted();
        const v = await load({ ...applied, offset }, request.signal);
        if (token !== revision || signal.aborted || request.signal.aborted) return;
        if (offset && !v.rows?.length) return show(0, linked);
        if (!initial) record(p, offset, linked || location.hash !== entryHash ? null : box.id);
        out.replaceChildren();
        if (v.credit) out.append(sourceNote(v));
        if (v.group) {
          const g = v.group;
          out.append(disclosure('Background, multiple testing and sensitivity',
            note(
              'Background ' +
                fmt(g.background) +
                ' genes · query ' +
                fmt(g.query) +
                ' · tested ' +
                fmt(g.tested) +
                ' terms · BH ≤ 0.05 ' +
                fmt(g.q_hits) +
                ' · after spatial stress test ' +
                fmt(g.q_stress_hits) +
                '. Across this collection in the selected panel, ' + fmt(g.q_resource_hits) +
                ' pass BH and ' + fmt(g.q_stress_resource_hits) + ' pass stress BH for this selection.',
            ),
          ));
        }
        if (!v.rows?.length) {
          out.append(note(messages[v.state] || 'No rows on this page.'));
          if (p.view==='sites' && v.state==='no_covered_sites')
            out.append(...render([], () => {}, p, v, request.signal));
          if (v.state==='no_significant_terms' && p.view==='terms' && p.cutoff!=='all')
            out.append(button('Show all tested terms', () => { cutoff.value='all'; showTerms(); }));
          if (v.group?.status==='no_linked_genes') out.append(note('No candidate overlaps the selected gene regions.'));
          if (v.group?.status==='no_mapped_genes') out.append(note('No linked gene maps to this collection.'));
          return;
        }
        const bar = row(),
          page = delta => show(JSON.stringify(params()) === JSON.stringify(p) ? offset + delta : 0),
          prev = button('Previous', () => page(-v.limit)),
          next = button('Next', () => page(v.limit));
        prev.disabled = !offset;
        next.disabled = offset + v.limit >= v.total;
        bar.classList.add('wg-pagination');
        bar.append(
          prev,
          node('span', fmt(offset + 1) + '–' + fmt(offset + v.rows.length) + ' of ' + fmt(v.total)),
          next,
          button('Export page TSV', () =>
            save(
              name,
              v.rows.map((x) => ({ ...p, ...x })),
              { scope: v.scope, offset, filters:p },
            ),
          ),
        );
        if (v.total > v.rows.length) completeExport(bar,applied,v,offset);
        let details = node('details');
        details.append(node('summary', 'Inspect all fields for this row'));
        const detail = node('div');
        details.append(detail);
        const inspect = (x, open = true) => {
          detail.replaceChildren(
            table(
              'Source fields',
              [
                ['Field', (z) => z[0]],
                ['Value', (z) => scalar(z[1])],
              ],
              Object.entries({ ...x, ...x.annotation }).filter(([k]) => k !== 'annotation'),
            ),
          );
          details.open = open;
        };
        inspect(v.rows[0], false);
        const results=render(v.rows, inspect, p, v, request.signal);
        if (p.view==='sites' || p.view==='genes') {
          const lead=results.shift();
          const tablePanel=disclosure(p.view==='sites' ? 'Single CpG table and downloads' : 'Matching genes and downloads',bar,...results);
          tablePanel.open=!!offset || (p.view==='genes' && p.q && !lead.matches('.wg-gene-strip'));
          out.append(lead,tablePanel,details);
        } else out.append(bar,...results,details);
      } catch (e) {
        if (token === revision && !signal.aborted) out.replaceChildren(note(e.message));
      } finally {
        finish?.();
      }
    }
    return show;
  }
  function submit(form, label, loadPage) {
    let b = node('button', label);
    b.type = 'submit';
    form.append(b);
    form.onsubmit = (e) => {
      e.preventDefault();
      loadPage();
    };
    for (let e of form.querySelectorAll('select')) e.addEventListener('change', () => loadPage());
  }
  // This release holds summaries only. Counts for individual sites always
  // come from the same read-only CpG service used by the genome browser.
  const cohortURL = '/data/assay-supplement/20261215-v1/wgbs.json';
  const supporting = fetch(cohortURL, { signal }).then(response => {
    if (!response.ok) throw Error('Unavailable cohort archive');
    return response.json();
  }).then(d => {
    const lib = d.libraries[r.sample];
    if (d.version !== data.version || lib.study !== r.study || lib.group !== data.sample.group ||
        lib.tissue !== data.sample.tissue || lib.distribution.reduce((n,x) => n+x, 0) !== +data.sample.new_ge5)
      throw Error('Mismatched WGBS release');
    return d;
  }).catch(() => null);
  function contextView(lib) {
    const box = card('regions', 'CpG islands and gene annotations', 'context');
    const groups=node('div',null,'wg-context-chart');
    for (const [kind,title,order] of [
      ['gene','Gene features',['promoter','exon','intron','intergenic']],
      ['island','Distance from a CpG island',['island','shore','shelf','open_sea']],
    ]) {
      const group=node('div');
      group.append(node('h4',title));
      for (const key of order) {
        const x=lib.context.find(z=>z.partition===kind && z.category.replace(' ','_')===key);
        if (!x) continue;
        const entry=node('div'), bar=node('meter');
        bar.max=1;
        bar.hidden=!(+x.n5>0 && Number.isFinite(+x.beta) && x.beta!==null && x.beta!=='');
        if (!bar.hidden) bar.value=+x.beta;
        bar.setAttribute('aria-label',key.replace('_',' ')+' methylation');
        entry.append(node('span',key.replace('_',' ')),bar,node('span',bar.hidden?'—':(100*x.beta).toFixed(1)+'%'));
        group.append(entry);
      }
      if (group.childElementCount>1) groups.append(group);
    }
    box.append(note('Depth-weighted methylation at ≥5×. Each CpG contributes once to each grouping.'),groups,
      disclosure('Assignment rules and read counts',
      note('Shore · 0–2 kb from an island. Shelf · 2–4 kb. Open sea · beyond 4 kb. Gene assignment takes the first applicable category, starting with promoters, then exons, introns and intergenic sequence.'),
      table('Corrected methylation by genomic context', [
        ['Partition', x => x.partition === 'island' ? 'CpG island' : 'Gene'],
        ['Annotation', x => x.category.replace('_', ' ')],
        ['CpGs', x => fmt(x.n5)], ['Methylated', x => fmt(x.m)],
        ['Unmethylated', x => fmt(x.u)], ['Weighted β', x => heat(x.beta)],
      ],lib.context)), button('Export annotation TSV', () => save('genomic-context', lib.context)));
  }
  function distributionView(lib) {
    const panel = card('landscape','Genome-wide methylation and coverage','distribution');
    // Keep the all-gene profile ahead of sample-level QC summaries.
    tss.after(panel);
    const bins = lib.distribution.map((count,i) => ({lower:i/20, upper:(i+1)/20, count}));
    const hist = svg('svg',{viewBox:'0 0 620 186',class:'wg-chart',role:'img','aria-label':'Methylation distribution for corrected CpG calls'});
    const top = Math.max(...lib.distribution);
    const label = b => b.lower.toFixed(2)+' to '+b.upper.toFixed(2);
    const detail = note('Select a bar to inspect a β interval and its number of CpGs.');
    detail.setAttribute('aria-live','polite');
    bins.forEach((b,i) => {
      const h = 121*b.count/top;
      const bar = svg('rect',{x:74+i*26,y:151-h,width:24,height:h,fill:'#337ab7'});
      const desc = 'β '+label(b)+' · '+fmt(b.count)+' CpGs';
      bar.append(svg('title',{},desc));
      activate(bar,desc,() => { detail.textContent = desc; });
      hist.append(bar);
    });
    hist.append(svg('text',{x:6,y:18},'CpGs'),svg('text',{x:68,y:36,'text-anchor':'end'},fmt(top)),
      svg('text',{x:68,y:151,'text-anchor':'end'},'0'),
      svg('line',{x1:72,x2:592,y1:151,y2:151,stroke:'#99acbb'}));
    [0,.25,.5,.75,1].forEach(t => hist.append(svg('text',{x:74+t*520,y:171,'text-anchor':'middle'},String(t))));
    const qc = lib.conversion;
    const text = qc.scope === 'study_mean'
      ? 'The author reports '+fmt(qc.percent)+'% mean conversion across the study. No library-specific control is available.'
      : 'ENCODE reports '+fmt(qc.percent)+'% conversion in the control for this library.';
    const source = node('a','Source');
    source.href = qc.source;
    const methods = note(text+' The archived 1 − CHH proxy ('+fmt(qc.chh_proxy)+'%) is an endogenous estimate. ');
    methods.append(source);
    const chr = node('details');
    chr.append(node('summary','Coverage by chromosome'),
      table('Corrected chromosome coverage',[
        ['Chromosome',x => x.chrom],['Reference CpGs',x => fmt(x.refsites)],['Covered',x => fmt(x.covered)],
        ['≥5×',x => fmt(x.ge5)],['≥10×',x => fmt(x.ge10)],
        ['Weighted β at ≥5×',x => heat(+x.ge5 ? +x.m5/(+x.m5 + +x.u5) : null)],
      ],lib.chromosomes),button('Export chromosome TSV', () => save('chromosomes',lib.chromosomes)));
    panel.append(note(fmt(data.sample.new_ge5)+' CpGs at ≥5× · '+fmt(data.sample.new_weighted_pct)+'% depth-weighted methylation. The histogram counts each CpG once. β bins include the lower boundary. The final bin includes 1.'),
      hist,detail,button('Export distribution TSV', () => save('beta-bins',bins)),disclosure('Conversion controls',methods),chr);
    return panel;
  }
  function cohortView(panel, cohort, d, matrix) {
    const { scores, correlations, summary } = cohort;
    const human = summary.tissue === 'human';
    const ids = scores.map(x => x.sample);
    const label = s => {
      const lib = d.libraries[s];
      return s+' · '+(human ? lib.tissue : lib.group);
    };
    const copy = node('details');
    const cols = [
      ['Library', x => label(x.sample)], ['Mean β (%)', x => fmt(x.mean_site_pct)],
      ['PC1', x => fmt(x.PC1)], ['PC2', x => fmt(x.PC2)],
    ];
    const xy = svg('svg',{class:'wg-chart',viewBox:'0 0 520 272',role:'img','aria-label':'Principal components of common 10 kb windows'});
    const lim = k => Math.max(...scores.map(x => Math.abs(+x[k]))) || 1;
    const a = lim('PC1'), b = lim('PC2');
    const pc = k => k+' ('+fmt(100*summary[k+'_fraction'])+'%)';
    xy.append(svg('line',{x1:63,x2:497,y1:121,y2:121,stroke:'#c1cfd8'}),
      svg('line',{x1:280,x2:280,y1:15,y2:227,stroke:'#c1cfd8'}),
      svg('text',{x:280,y:262,'text-anchor':'middle'},pc('PC1')),
      svg('text',{transform:'translate(16 120) rotate(-90)','text-anchor':'middle'},pc('PC2')));
    for (const t of [-1,0,1]) {
      xy.append(svg('text',{x:280+202*t,y:242,'text-anchor':'middle'},(t*a).toFixed(2)),
        svg('text',{x:64,y:125-96*t,'text-anchor':'end'},(t*b).toFixed(2)));
    }
    const pointInfo = note('');
    pointInfo.setAttribute('aria-live','polite');
    const inspect = x => {pointInfo.textContent = label(x.sample)+' · PC1 '+fmt(x.PC1)+' · PC2 '+fmt(x.PC2);};
    const colors = human ? {'lower leg skin':'#24689d','suprapubic skin':'#ae4d20'}
      : {Young:'#24689d',Old:'#ae4d20','Old+OSKM':'#308369'};
    for (const x of scores) {
      const lib = d.libraries[x.sample];
      const dot = svg('circle',{cx:280+202*x.PC1/a,cy:121-96*x.PC2/b,r:6,
        fill:colors[human?lib.tissue:lib.group],stroke:x.sample===r.sample?'#111':'white','stroke-width':2});
      dot.append(svg('title',{},label(x.sample)));
      activate(dot,label(x.sample),() => inspect(x));
      if (x.sample===r.sample) inspect(x);
      xy.append(dot);
    }
    const legend = layers();
    for (const [name,color] of Object.entries(colors)) {
      if (!ids.some(s => d.libraries[s][human?'tissue':'group']===name)) continue;
      const item = node('span','● '+name);
      item.style.color=color; legend.append(item);
    }
    const left = node('div'), right = node('div'), pair = node('div',null,'wg-pair');
    left.append(node('h4','Principal components'),xy,legend,pointInfo);
    right.append(node('h4','Common-site means and scores'),table('Library principal components',cols,scores));
    pair.append(left,right);
    copy.append(node('summary','Pearson correlations between libraries'),
      table('Pairwise window correlations', [
        ['Library A', x => x.sample_a], ['Library B', x => x.sample_b],
        ['Pearson r', x => fmt(x.Pearson)],['RMS difference (pp)',x => fmt(x.rms_pp)],
      ],correlations),button('Export correlations TSV',() => save('window-correlations',correlations)));
    const scope = human?'Three human libraries represent two donors. GSM3633681 and GSM3633992 share a donor. Differences in site, age or sex are descriptive only.'
      : 'Each point represents one male mouse. Dorsal skin and tail epidermis are analysed separately.';
    panel.append(node('h4','Sample relationships · '+data.sample.tissue.replace(/^(lower leg|suprapubic) skin$/,'human skin')),
      note(scope+' '+fmt(summary.dyads)+' common autosomal CpGs at 5–100×. Means give each site equal weight. PCA and correlations use '+fmt(summary.bins)+' 10 kb windows with ≥20 common CpGs. PCA centres each window without variance scaling. The outlined point is the selected library.'),
      pair,button('Export PCA TSV',() => save('PCA',scores,{libraries:d.libraries})),copy);
    if (!human) return;
    const regionTable = node('details');
    regionTable.append(node('summary','Shared regions by human library pair'),
      note('Coordinate duplicates are collapsed. Medians use the first library minus the second, in percentage points.'),
      table('Human shared regions',[
        ['Region',x => x.region],['Library A',x => x.sample_a],['Library B',x => x.sample_b],
        ['Regions',x => fmt(x.unique_regions)],['Median Δ',x => fmt(x.median_pp)],
        ['Median |Δ|',x => fmt(x.median_abs_pp)],['Pearson r',x => fmt(x.Pearson)],
      ],d.human),button('Export pair summaries TSV',() => save('human-regions',d.human)));
    matrix.append(node('h4','Shared human marker regions'),
      note('Site means across all three libraries at 5–100×. Fewer than 10 common CpGs gives insufficient support for a regional comparison. Choose a region to inspect CpGs in this library.'),
      table('Matched human marker regions',[
        ['Gene', x => x.symbol], ['Region', x => button(x.region,() => visit(x))],['Common CpGs', x => x.n_shared],
        ...ids.map(id => [id, x => +x.n_shared>=10 ? heat(x[id]) : 'Low support']),
      ],d.markers),button('Export marker regions TSV',() => save('human-markers',d.markers.map(x => ({...x,eligible:+x.n_shared>=10})))),regionTable);
  }
  let openMatrix;
  function matrixView(d, cohort) {
    const box = card('matrix','Matched CpGs across libraries','matrix');
    const options = [['','Current library only']];
    for (const { sample } of cohort?.scores || []) {
      if (sample===r.sample) continue;
      const lib = d.libraries[sample];
      options.push([sample,sample+' · '+(lib.cohort==='human'?lib.tissue:lib.group)]);
    }
    const choices = options.slice(1);
    if (choices.length>1) options.splice(1,0,['cohort','Multiple libraries']);
    const prior = query.get('wg.pair.sample');
    const other = select(options,prior);
    const address = input(query.get('wg.pair.locus') || locus.value);
    const threshold = input(query.get('wg.pair.depth') || '5');
    threshold.type='number'; threshold.min=1; threshold.max=100000; threshold.required=true;
    const form = node('form',null,'wg-controls');
    const status = node('div');
    status.setAttribute('aria-live','polite');
    form.append(field('Matrix interval · up to 10 kb',address),field('Depth ≥',threshold));
    if (options.length>1) form.append(field('Compare with',other));
    const linked = query.has('wg.pair.members') ? query.get('wg.pair.members').split(',') : null;
    const invalidMembers = linked && (prior!=='cohort' || new Set(linked).size!==linked.length ||
      linked.some(id => !choices.some(([sample]) => sample===id)));
    const members=node('fieldset',null,'wg-cohort-pick'), list=node('div',null,'wg-cohort-list');
    const checks=choices.map(([id,label])=>{
      const check=input(id); check.type='checkbox';
      check.checked=!linked || (!invalidMembers && linked.includes(id));
      list.append(field(label,check));
      return check;
    });
    function checkAll(checked) {
      for (const check of checks) check.checked=checked;
      form.dispatchEvent(new Event('input'));
    }
    const actions=row();
    actions.append(button('Select all',()=>checkAll(true)),button('Clear selection',()=>checkAll(false)));
    members.append(node('legend','Additional libraries'),note('The current library '+r.sample+' stays in the matrix.'),actions,list);
    members.hidden=other.value!=='cohort';
    other.onchange=()=>{members.hidden=other.value!=='cohort';};
    form.append(members);
    const run = button('Build matrix'); run.type='submit';
    form.append(run,button('Use CpG interval',() => { address.value=locus.value; threshold.value=depth.value; address.dispatchEvent(new Event('input',{bubbles:true})); }));
    box.append(note('Positions are 0-based C anchors. β is methylated reads divided by total depth. A dash indicates no qualifying call. Follow a position to inspect the current library. This view is descriptive.'),form,status);
    let pending;
    function cancel() {
      pending?.abort();
      pending=undefined;
      run.textContent='Build matrix';
    }
    signal.addEventListener('abort',cancel,{once:true});
    async function build(initial) {
      cancel();
      const range=address.value.trim().replaceAll(',','');
      const match=/^([\w.-]+):(\d+)-(\d+)$/.exec(range);
      if (!match || !Object.hasOwn(data.sizes,match[1]) || +match[2]>=+match[3] ||
          +match[3]>data.sizes[match[1]] || +match[3]-match[2]>10000 || !threshold.checkValidity()) {
        status.replaceChildren(note('Use a valid '+assembly+' interval up to 10 kb and positive depth.'));
        return;
      }
      const ids=[r.sample], min=threshold.value;
      const multi=other.value==='cohort';
      if (multi) {
        ids.push(...checks.filter(check=>check.checked).map(check=>check.value));
        if (ids.length<2) {
          status.replaceChildren(note('Select at least one additional library.'));
          return;
        }
      } else if (other.value) ids.push(other.value);
      const task=pending=new AbortController();
      const finish=window.MultiSAIDLoading?.start('Reading matching CpGs…',{signal:task.signal});
      run.textContent='Cancel matrix';
      status.replaceChildren(note('Reading matching CpGs…'));
      try {
        const columns=await readCpGCohort(ids,{view:'sites',assembly,locus:range,depth:min},
          data.scope,load,task.signal,n=>{
            if (ids.length>2) status.replaceChildren(note('Verified '+n+' of '+ids.length+' libraries…'));
          });
        task.signal.throwIfAborted();
        const paired=ids.length===2, cohortMode=ids.length>2;
        const choices=[['all','All covered sites']];
        if (cohortMode) {
          for (let i=2;i<ids.length;i++) choices.push([String(i),'At least '+i+' libraries']);
          choices.push(['every','All '+ids.length+' libraries']);
        } else if (paired) choices.push(['both','Covered in both libraries']);
        const previous=query.get('wg.pair.coverage');
        const coverage=select(choices,paired && previous==='every' ? 'both' :
          cohortMode && previous==='both' ? 'every' : previous);
        function remember() {
          state.update({'wg.pair.sample':multi?'cohort':ids[1] || null,
            'wg.pair.members':multi?ids.slice(1).join(','):null,'wg.pair.locus':range,'wg.pair.depth':min,
            'wg.pair.coverage':coverage.value==='all' ? null : coverage.value},box.id);
        }
        if (!initial) remember();
        const rows=joinCpGColumns(ids,columns,match[1],min);
        const shared=rows.filter(x=>paired ? x.coverage==='both' : x.libraries_covered===ids.length);
        status.replaceChildren(note(range+' · depth ≥'+min+' · '+fmt(rows.length)+' positions'+
          (paired ? ' · '+fmt(shared.length)+' covered in both libraries' :
            cohortMode ? ' · '+fmt(shared.length)+' covered in all '+ids.length+' libraries' : '')));
        if (!rows.length) { status.append(note(messages.no_covered_sites)); return; }
        if (paired || cohortMode) {
          const summary=summarizeCpGCohort(ids,columns).map(x=>{
            const lib=d.libraries[x.sample];
            return {...x,tissue:lib.tissue,group:lib.group,locus:range,minimum_depth:min};
          });
          const human=d.libraries[r.sample].cohort==='human';
          status.append(node('h4','Region summary on shared CpGs'),
            note('Site mean β gives each shared CpG equal weight. Weighted β divides total methylated reads by total depth across those same sites. The coverage filter changes only the site table.'),
            note(human?'The human cohort has three libraries from two donors. GSM3633681 and GSM3633992 share a donor.':'Each library represents one mouse. These summaries do not test differences between groups.'));
          if (shared.length<10) status.append(note('Fewer than 10 shared CpGs. Regional averages are unavailable.'));
          const exportRow=row();
          exportRow.append(button('Export region summary TSV',()=>save('shared-cpg-summary',summary,{
            libraries:d.libraries,filters:{locus:range,minimum_depth:min,libraries:ids,coverage:'every'}
          })));
          status.append(table('Shared CpG region summary',[
            ['Library',x=>x.sample],['Site mean β',x=>heat(x.mean_site_beta)],['Weighted β',x=>heat(x.weighted_beta)],
            [human?'Tissue':'Group',x=>human?x.tissue:x.group],
            ['Covered',x=>fmt(x.covered_cpgs)],['Shared',x=>fmt(x.shared_cpgs)],
            ['Methylated',x=>fmt(x.shared_m)],['Unmethylated',x=>fmt(x.shared_u)]
          ],summary),exportRow,node('h4','Individual CpGs'));
          if (cohortMode) status.append(note('For positions covered in every library, mean β weights libraries equally and the range is the highest β minus the lowest.'));
        }
        const pane=node('div'), step=150, controls=row(), count=node('span');
        controls.classList.add('wg-pagination');
        let start=0, selected;
        const prev=button('Previous sites',()=>show(start-step)), next=button('More sites',()=>show(start+step));
        const studies=Object.fromEntries(ids.map(id=>[id+'_study',d.libraries[id].study]));
        const download=button('Export matrix TSV',()=>save('matched-cpg',selected.map(site=>({...site,...studies})),{filters:{
          locus:range, minimum_depth:min, libraries:ids, coverage:coverage.value
        }}));
        if (paired || cohortMode) {
          if (paired) status.append(note('Δβ = '+ids[0]+' minus '+ids[1]+'. Only sites meeting the depth threshold in both libraries have a difference.'));
          coverage.onchange=()=>{ remember(); show(0); };
          controls.append(field('Coverage',coverage));
        }
        controls.append(prev,count,next,download);
        status.append(controls,pane);
        function show(offset) {
          start=offset;
          selected=coverage.value==='all' ? rows :
            ['both','every'].includes(coverage.value) ? shared : rows.filter(x=>x.libraries_covered>=Number(coverage.value));
          prev.disabled=start===0;
          next.disabled=start+step>=selected.length;
          download.disabled=!selected.length;
          count.textContent=selected.length ? fmt(start+1)+'–'+fmt(Math.min(start+step,selected.length))+' of '+fmt(selected.length) : '0 sites';
          if (!selected.length) {
            pane.replaceChildren(note(cohortMode?'No CpGs meet this coverage filter. Choose all covered sites to see individual calls.':
              'No CpGs meet the depth threshold in both libraries. Choose all covered sites to see individual calls.'));
            return;
          }
          pane.replaceChildren(table('Corrected single CpG matrix',[
            ['C anchor',x => button(match[1]+':'+x.start0,() => {
              depth.value=min;
              visit(x);
            })],
            ...(cohortMode ? [['Covered',x=>fmt(x.libraries_covered)],['Mean β',x=>fmt(x.mean_beta)],['β range',x=>fmt(x.beta_range)]] : []),
            ...ids.flatMap(id => [[id+' β',x=>heat(x[id+'_beta'])],[id+' depth',x=>fmt(x[id+'_depth'])]]),
            ...(paired ? [['Δβ',x=>fmt(x.delta_beta_current_minus_comparator)]] : []),
          ],selected.slice(start,start+step)));
        }
        show(0);
      } catch {
        if (!task.signal.aborted) {
          task.abort();
          status.replaceChildren(note('Could not verify all CpGs. Retry the query.'));
        }
      } finally {
        finish?.();
        if (pending===task) {
          pending=undefined;
          run.textContent='Build matrix';
        }
      }
    }
    form.onsubmit=e=>{
      e.preventDefault();
      if (!pending) return build(false);
      cancel();
      status.replaceChildren(note('Matrix canceled.'));
    };
    form.oninput=()=>{ cancel(); status.replaceChildren(note('Build the matrix to apply these settings.')); };
    openMatrix=(range,level)=>{
      address.value=range;
      threshold.value=level;
      form.dispatchEvent(new Event('input'));
      form.requestSubmit();
      box.scrollIntoView({block:'start'});
    };
    if (invalidMembers || (prior && other.value!==prior)) status.replaceChildren(note('The linked comparator does not belong to this cohort. Select an available library to rebuild the matrix.'));
    else if (query.has('wg.pair.locus')) build(true);
    return box;
  }
  async function appendProfiles() {
    const d = await supporting;
    if (signal.aborted) return;
    if (!d) {
      panels.landscape.append(note('Corrected cohort summaries could not be verified. The individual site and TSS queries are still available.'));
      return;
    }
    const lib=d.libraries[r.sample], cohort=d.cohorts[lib.cohort];
    const panel=distributionView(lib);
    contextView(lib);
    const matrix=matrixView(d,cohort);
    if (cohort) cohortView(panel,cohort,d,matrix);
    else panel.append(note('Only one skin library is available in this study. Between-library PCA and correlation require other samples.'));
  }
  const coordinates = (x) => x.chrom + ':' + x.start0 + '-' + x.end0;
  const site = card('genome', 'Gene annotations, CpG methylation and read depth', 'sites');
  const legacy = document.querySelector('#genome input[name=interval]');
  const hasInterval=['locus','wg.sites','chrom','start','end'].some(k=>query.has(k));
  const initialName=query.get('gene') || (hasInterval ? '' : state.example.symbol);
  let defaultLocus=state.example.locus;
  if (state.geneInterval) {
    const {chrom,start,end}=state.geneInterval;
    defaultLocus=chrom+':'+start+'-'+Math.min(end,data.sizes[chrom]);
  }
  const locus = input(state.init('sites', defaultLocus)), depth = input(query.get('depth') || '5');
  locus.required = true;
  depth.required = true;
  depth.type = 'number';
  depth.min = 1;
  depth.max = 100000;
  const siteForm = node('form', null, 'wg-controls');
  siteForm.append(field('Interval · 0-based, end exclusive', locus), field('Minimum depth', depth));
  const archiveNotes=[
    note('Primary chromosomes only, up to 200 kb per query. Corrected counts use tissue-specific read-end masking. Original bins use separate counting rules.'),
    note('Library '+r.sample+' · '+assembly+' · Corrected archive, 2 Dec 2026.')];
  if (!hasInterval && initialName && initialName!==state.example.symbol && !state.geneInterval)
    site.append(note('No unique reference locus was found for this query. Showing the '+state.example.symbol+' example. Select a gene above to inspect its region.'));
  site.append(siteForm);
  if (legacy) archiveNotes.push(button('Use original track interval', () => {
    locus.value = legacy.value;
    locus.setCustomValidity('');
    siteForm.requestSubmit();
  }));
  const trackTools = row();
  const initialLocus = locus.value, initialDepth=depth.value;
  let detachLink;
  function move(shift, factor) {
    const match = /^([\w.-]+):(\d+)-(\d+)$/.exec(locus.value.trim().replaceAll(',', ''));
    if (!match || +match[3] <= +match[2]) {
      locus.setCustomValidity('Enter a chromosome and interval, for example chr1:10000-15000.');
      locus.reportValidity();
      return;
    }
    const size = +match[3] - +match[2], next = Math.max(1, Math.min(200000, Math.round(size * factor)));
    const maximum = (data.sizes[match[1]] ?? Infinity) - next;
    const start = Math.max(0, Math.min(maximum, Math.round(+match[2] + size * (0.5 + shift) - next / 2)));
    locus.value = match[1] + ':' + start + '-' + (start + next);
    siteForm.requestSubmit();
  }
  locus.oninput = () => locus.setCustomValidity('');
  trackTools.append(button('Pan left ½', () => move(-0.5,1)), button('Pan right ½', () => move(0.5,1)),
    button('Zoom in 2×', () => move(0,0.5)), button('Zoom out 2×', () => move(0,2)),
    button('Reset CpG view', () => { locus.setCustomValidity(''); locus.value = initialLocus; depth.value = initialDepth; siteForm.requestSubmit(); }));
  const entry = node('a', 'Find a gene or promoter');
  entry.href = '#wg-private-genes';
  trackTools.append(entry);
  site.append(trackTools);
  const showSites = paged(
    site,
    'sites',
    () => ({ view: 'sites', locus: locus.value.trim().replaceAll(',', ''), depth: depth.value }),
    (rows, inspect, p, v, pageSignal) => {
      const track = window.WgbsLocus.render({
        assembly, locus:p.locus, depth:+p.depth, rows, total:v.total, limit:v.limit, offset:v.offset,
        inspect, signal:pageSignal, onRegion:visit, gene:query.get('gene') || initialName,
        highlight:markedRegion(p.locus),
        onGene:g => openGene(g.id),
        fullRows:onProgress => collectWgbsRows(p, v, v.offset, data.scope, load, pageSignal, onProgress),
      });
      const {focus} = track;
      const link=node('a','Link to this CpG interval');
      detachLink?.();
      detachLink = state.listen(() => {
        const target = state.share('sites', p.locus, 'wg-private-sites');
        target.searchParams.set('depth',p.depth);
        link.href=target.href;
      });
      const definitions=track.element.querySelector('details');
      if (definitions) definitions.append(...archiveNotes);
      track.controls.append(link);
      const bookmark=button('Save region',()=>{
        bookmark.textContent=state.bookmark(p.locus)?'Region saved':'Unable to save';
      });
      track.controls.append(bookmark);
      const [lo,hi]=p.locus.split(':')[1].split('-').map(Number);
      if (hi-lo<=10000) {
        const compare=button('CpG matrix',()=>openMatrix(p.locus,p.depth));
        supporting.then(d=>{ if (d && openMatrix && !pageSignal.aborted) track.controls.append(compare); });
      }
      if (data.comparisons.length)
        track.controls.append(button('DMRs in this interval',()=>openDifferential('',p.locus)));
      if (!rows.length) return [track.element];
      return [
        track.element,
        table(
          'Single CpG sites',
          [
            ['C anchor (0-based)', (x) => button(x.chrom + ':' + x.start0, () => focus(x,true))],
            ['Methylated', (x) => x.m],
            ['Unmethylated', (x) => x.u],
            ['Depth', (x) => x.depth],
            ['β', (x) => heat(x.beta)],
          ],
          rows,
        ),
      ];
    },
  );
  submit(siteForm, 'Query CpGs', showSites);


  function markedRegion(current) {
    const value=query.get('wg.highlight');
    if (!value) return;
    const [chrom,a,b,label] = value.split('|');
    if (!(Object.hasOwn(data.sizes,chrom) && /^\d+$/.test(a) && /^\d+$/.test(b)
        && +a<+b && +b<=data.sizes[chrom] && current.startsWith(chrom+':'))) return;
    return {chrom,start0:+a,end0:+b,label:label?.slice(0,60) || 'Selected region'};
  }
  function visit(x) {
    const start=Number(x.start0), end=Number(x.end0);
    const lo=x.strand==='-' ? Math.max(start,end-200000) : start;
    if (!Number.isInteger(lo) || !Number.isInteger(end) || lo<0 || end<=lo || end>data.sizes[x.chrom]) return;
    locus.setCustomValidity('');
    locus.value = x.chrom + ':' + lo + '-' + Math.min(end,lo+200000);
    if (x.depth) depth.value=String(x.depth);
    const mark=x.label ? [x.chrom,start,end,x.label].join('|') : null;
    state.update({'wg.highlight':mark},'wg-private-sites');
    if (legacy) {
      legacy.value = locus.value;
      legacy.form.requestSubmit();
    }
    showSites(0,true);
    site.scrollIntoView({block:'start'});
  }
  const tss = card('landscape', 'Methylation around transcription start sites', 'tss');
  const sets = [
    ['all_5', 'All genes · ≥5×'],
    ['coding_5', 'Coding · ≥5×'],
    ['all_5_100', 'All genes · 5–100×'],
    ['coding_5_100', 'Coding · 5–100×'],
  ];
  let curves = plot(
      'Coverage-weighted TSS methylation',
      ['−2 kb', '−1 kb', 'TSS', '+1 kb', '+2 kb'],
      1,
      true,
    ),
    legend = layers(),
    matrix = [];
  for (const [[key, title], color] of sets.map((x, i) => [
    x,
    ['#23578b', '#aa4a19', '#3d8068', '#78549e'][i],
  ])) {
    let rows = data.tss.filter((x) => x.set === key).sort((a, b) => a.offset - b.offset),
      points = [];
    const series = svg('g',{'data-set':key});
    curves.append(series);
    for (const x of rows) {
      if (x.beta === 'NA' || x.beta == null || x.beta === '') {
        points = [];
        continue;
      }
      let px = 60 + (570 * (Number(x.offset) + 2050)) / 4000,
        py = 166 - 144 * Number(x.beta);
      if (points.length)
        series.append(
          svg('line', {
            x1: points[0],
            y1: points[1],
            x2: px,
            y2: py,
            stroke: color,
            'stroke-width': 2,
            'stroke-dasharray': key.endsWith('_100') ? '4 3' : 'none',
          }),
        );
      points = [px, py];
      let dot = svg('circle', { cx: px, cy: py, r: 2, fill: color });
      dot.append(svg('title', {}, title + ' · ' + x.offset + ' bp · β ' + fmt(x.beta) + ' · n ' + x.n5));
      series.append(dot);
    }
    toggle(legend,title,color,checked=>series.setAttribute('visibility',checked?'visible':'hidden'));
    matrix.push({ title, rows });
  }
  tss.append(
    note('All genes are aligned in transcriptional order. Each point shows read-weighted methylation in a 100 bp bin. Hover for the contributing count.'),
    legend,
    curves,
    disclosure('TSS heatmap and bin values', table(
      'TSS heatmap',
      [
        ['Gene set', (x) => x.title],
        ...matrix[0].rows.map((z, i) => [z.offset + ' bp', (x) => heat(x.rows[i].beta)]),
      ],
      matrix,
    )),
    button('Export TSS TSV', () => save('tss', data.tss)),
  );
  const gene = card('genes', 'Methylation by gene region', 'genes');
  const geneForm = node('form', null, 'wg-controls wg-gene-query');
  const symbol = input(initialName, 'Gene symbol or Ensembl ID');
  symbol.maxLength=100;
  geneForm.append(field('Gene symbol or Ensembl prefix', symbol));
  const examples=row();
  examples.classList.add('wg-examples');
  examples.append(node('span','Skin genes'));
  for (const name of assembly==='hg38' ? ['KRT14','KRT5','COL1A1','EGFR'] : ['Krt14','Krt5','Col1a1','Egfr'])
    examples.append(button(name,()=>openGene(name)));
  gene.append(geneForm,examples);
  function openGene(name) {
    symbol.value=name;
    state.update({},'wg-private-genes');
    showGenes(0,true);
    gene.scrollIntoView({block:'start'});
  }
  // Reference starts are inclusive, ends exclusive. A minus-strand gene
  // starts transcription at body_end0 - 1, so the upstream window is on the right.
  function describeGene(x,pageSignal) {
    const profile=node('div',null,'wg-gene-strip');
    const name=x.symbol||x.gene_id, reverse=x.strand==='-';
    const left=+x.body_start0, right=+x.body_end0, chrom=x.chrom;
    const from=Math.max(left-2000,0), to=Math.min(right+2000,data.sizes[chrom]);
    const title=node('div',null,'wg-gene-title');
    title.append(node('h4',name),node('span',x.gene_id+' · '+chrom+' · '+(reverse?'← minus strand':'→ plus strand')+' · '+r.reference));
    const controls=row(), segments=node('div',null,'wg-segments');
    const span=to-from;
    const go=button(span>200000?'View TSS window':'View gene in Genome Browser',
      ()=>visit({chrom,start0:from,end0:to,strand:x.strand,depth:5}));
    controls.append(go);
    if (data.comparisons.length) controls.append(button('Find linked DMRs',()=>openDifferential(x.gene_id)));
    const values=[];
    const download=button('Export profile TSV',()=>save('gene-profile',values));
    download.disabled=true;
    controls.append(download);
    profile.append(title, note('Read-weighted methylation at ≥5× depth. Select a region to inspect individual CpGs. The promoter overlaps upstream and gene body intervals.'),segments,controls);
    if (span>200000) profile.append(note('The browser opens the first 200 kb in transcriptional order. The gene body summary includes the entire gene.'));
    const definitions=disclosure('Region definitions and interpretation',
      note('The promoter spans −2,000 to +500 bp relative to the transcription start site, including both endpoints. Upstream and downstream extend up to 2 kb outside the annotated gene, in transcriptional order. The promoter overlaps the upstream interval and part of the gene body. These values are not independent.'),
      note('β = methylated reads / total reads at qualifying CpGs. Promoter, body and downstream use archived summaries. Upstream uses the same corrected CpG calls across all result pages. A dash indicates missing coverage. Methylation alone does not establish a change in gene expression.'));
    profile.append(definitions);
    for (const [key,label] of [['upstream','Upstream'],['promoter','Promoter'],['body','Gene body'],['downstream','Downstream']]) {
      const up=key==='upstream';
      const start0=up ? (reverse?right:from) : +x[key+'_start0'];
      const end0=up ? (reverse?to:left) : +x[key+'_end0'];
      const range={chrom,start0,end0};
      const target=button(label,()=>visit({...range,strand:x.strand,label:name+' · '+label,depth:5}));
      target.dataset.region=key;
      target.disabled=!Number.isSafeInteger(start0)||!Number.isSafeInteger(end0)||start0<0||end0<=start0||end0>data.sizes[chrom];
      const pct=node('strong','…'), count=node('small','Reading CpGs…'), bar=node('meter');
      bar.max=1;
      bar.hidden=true;
      bar.setAttribute('aria-label',label+' methylation');
      target.append(pct,bar,count);
      segments.append(target);
      const result={gene_id:x.gene_id,symbol:name,strand:x.strand,region:key,...range,minimum_depth:5};
      values.push(result);
      const fill=(n,m,u,beta)=>{
        const covered=n>0 && Number.isFinite(beta) && beta>=0 && beta<=1 && m+u>0;
        pct.textContent=covered ? (100*beta).toLocaleString('en-US',{maximumSignificantDigits:3})+'%' : '—';
        count.textContent=covered ? fmt(n)+' CpGs' : (n===0?'No CpGs at ≥5×':'Unavailable');
        if (covered) {
          bar.hidden=false;
          bar.value=beta;
          target.title='β '+fmt(beta)+' · '+fmt(m)+' of '+fmt(m+u)+' reads methylated';
        }
        Object.assign(result,{n5:n,m:covered?m:'NA',u:covered?u:'NA',beta:covered?beta:'NA'});
      };
      if (target.disabled) {
        pct.textContent='—';
        count.textContent='No genomic interval';
        Object.assign(result,{n5:'NA',m:'NA',u:'NA',beta:'NA'});
        if (up) download.disabled=false;
      } else if (!up) {
        const beta=x[key+'_beta'];
        fill(+x[key+'_n5'],+x[key+'_m'],+x[key+'_u'],beta==null||beta==='' ? NaN : +beta);
      } else {
        readCpGColumn({view:'sites',sample:r.sample,assembly,locus:coordinates(range),depth:5},data.scope,load,pageSignal)
          .then(calls=>{
            if (pageSignal.aborted) return;
            let m=0,u=0;
            for (const call of calls.values()) {m+=call.m;u+=call.u;}
            fill(calls.size,m,u,m/(m+u));
            download.disabled=false;
          }).catch(()=>{
            if (pageSignal.aborted) return;
            pct.textContent='—';
            count.textContent='Query failed';
            controls.append(button('Retry profile',()=>openGene(x.gene_id)));
          });
      }
    }
    return profile;
  }
  const showGenes = paged(
    gene,'genes',
    () => ({view:'genes',q:symbol.value.trim().replace(/^(ENS(?:MUS)?G\d+)\.\d+$/i,'$1')}),
    (rows, inspect, p, v, pageSignal) => {
      const term=p.q.toUpperCase();
      const exact=rows.filter(x=>[x.symbol,x.gene_id].some(value=>value?.toUpperCase()===term));
      const selected=exact.length===1 && !v.offset && (rows.length===v.total || exact[0].gene_id===term);
      const lead=selected ? describeGene(exact[0],pageSignal)
        : note(exact.length>1 ? 'Several genes share this symbol. Choose a gene by Ensembl ID below.'
          : p.q ? 'Choose a matching gene below to view its methylation profile.' : 'Enter a gene above or select one on the annotation track.');
      if (selected) inspect(exact[0],false);
      return [lead,table('Archived genes',[
        ['Gene', x=>button(x.symbol||x.gene_id,()=>openGene(x.gene_id))],
        ['Ensembl', x=>x.gene_id],['Strand', x=>x.strand],
        ['Promoter',x=>button('Inspect on '+x.chrom,()=>visit({chrom:x.chrom,start0:x.promoter_start0,end0:x.promoter_end0,depth:5,label:(x.symbol||x.gene_id)+' promoter'}))],
        ['Promoter β', x=>heat(x.promoter_beta)],['Body β', x=>heat(x.body_beta)],
        ['Downstream β', x=>heat(x.downstream_beta)],
      ],rows)];
    },
  );
  submit(geneForm, 'Find genes', showGenes);
  const extra = appendProfiles().catch(() => {
    if (!signal.aborted) panels.landscape.append(note('Some cohort summaries are unavailable.'));
  });
  const diff = card('differential', 'Differential methylation by comparison', 'diff'),
    terms = card('enrichment', 'GO Biological Process and KEGG', 'terms');
  if (!data.comparisons.length) {
    for (let box of [diff, terms])
      box.append(
        note('Not applicable. No eligible independent group contrast was archived for this study.'),
        note(assembly==='hg38'
          ? 'Three ENCODE skin libraries come from two donors. The two sites in one donor do not establish independent groups. Matched marker summaries remain available in the CpG matrix.'
          : 'GSE42836 contains one female mouse skin specimen. Other tissues from this animal cannot supply independent controls. No group-level DMR or enrichment test is supported.'),
      );
    await Promise.all([extra, showSites(), showGenes()]);
    return;
  }
  const labels = {
    dmc: 'Individual CpGs',
    dmr: '1 kb DMRs',
    region: '50 kb regions',
    block: 'Variable blocks',
  };
  // The API intentionally returns all contrasts for this tissue. Pick one
  // containing the actual animal, unless a shared link chooses otherwise.
  const membership = {
    dorsal_Old_Young:['Old','Young'],
    dorsal_Dox_Old:['Old+OSKM','Old'],
    tail_Old_Young:['Old','Young'],
  };
  function participates(k) {
    return Boolean(membership[k]?.includes(data.sample.group));
  }
  function describeComparison(k) {
    const n = {dorsal_Old_Young:'4 old vs 3 young', dorsal_Dox_Old:'5 old + OSKM vs 4 old', tail_Old_Young:'5 old vs 5 young'};
    const role = participates(k) ? r.sample+' participates in the '+data.sample.group+' group.'
      : r.sample+' is not included in this comparison. This is a separate contrast for the same tissue.';
    return n[k]+' male mice · '+role+(k==='dorsal_Dox_Old'
      ? ' Read-end bias and processing differences limit treatment interpretation.' : '');
  }
  const groupLabels = {
    dorsal_Dox_Old: ['Old + OSKM', 'Old'],
    dorsal_Old_Young: ['Old', 'Young'],
    tail_Old_Young: ['Old', 'Young'],
  };
  function contrastLabel(k) {
    return (k.startsWith('dorsal_') ? 'Dorsal' : 'Tail') + ' · ' + groupLabels[k].join(' vs ');
  }
  const contrasts = [...new Set(data.comparisons.map(x => x.contrast))].map(k => [k, contrastLabel(k)]);
  const scales = Object.entries(labels);
  const preferred = contrasts.find(([k]) => participates(k))?.[0];
  const contrast = select(contrasts, preferred),
    feature = select(scales, 'dmr'),
    subset = select([
      ['calls', 'Screened calls'],
      ['stable', 'Strict calls'],
      ['all', 'All tested'],
    ]),
    direction = select([
      ['both', 'Both'],
      ['hyper', 'Higher'],
      ['hypo', 'Lower'],
    ]);
  const region = input('', 'chr1:3000000-3100000'),
    geneFilter = input('', 'Symbol or Ensembl ID');
  restore({
    'wg.diff.contrast': contrast, 'wg.diff.feature': feature, 'wg.diff.subset': subset,
    'wg.diff.direction': direction, 'wg.diff.locus': region, 'wg.diff.q': geneFilter,
  });
  const dForm = node('form', null, 'wg-controls'),
    summary = note(''), participation=node('p','','wg-inline-info');
  dForm.append(
    field('Within-tissue comparison', contrast),
    field('Feature', feature),
    field('Archive subset', subset),
    field('Direction', direction),
    field('Gene annotation', geneFilter),
    field('Interval', region),
  );
  const coverage = node('details'), totals = node('div', null, 'wg-call-counts');
  const clearRegion = button('Clear gene & interval', () => {
    geneFilter.value = region.value = '';
    showDiff();
  });
  coverage.append(
    node('summary', 'Methods and coverage across comparisons'),
    note('Exploratory GSE231658 results. Mice are independent units. The dorsal contrasts share older controls. Associations do not establish causality. Coordinates start at zero and exclude the end.'),
    summary,
    table(
      'Comparison coverage',
      [
        ['Comparison', x => contrastLabel(x.contrast)],
        ['This mouse', x => participates(x.contrast)?'Included':'Outside group'],
        ['Feature', (x) => labels[x.feature]],
        ['Tested', (x) => fmt(x.tested)],
        ['Calls', (x) => fmt(x.calls)],
        ['Strict', (x) => fmt(x.stable)],
      ],
      data.comparisons,
    ),
  );
  diff.append(dForm, participation, totals, coverage);
  const rules = {
    dmr: 'Each mouse contributes once. The primary limma model uses transformed counts at common autosomal CpGs with 5–100× depth. Calls require genome-wide BH ≤ 0.05 and |Δβ| ≥ 0.10. Strict calls also pass the alternate β model, retain direction on leave-one-out and avoid blacklisted regions. All archived calls are searchable. Non-calls have counts only.',
    region:
      '50 kb calls require model BH and permutation BH ≤ 0.05, |Δβ| ≥ 0.05, leave-one-out direction and ≥70% concordance. All tested windows are available.',
    block:
      'Cluster maximum permutation P ≤ 0.05, |Δβ| ≥ 0.05 and leave-one-out direction. All tested clusters are available. Long intervals open the first 200 kb.',
  };
  rules.dmc = rules.dmr;
  const showDiff = paged(
    diff,
    'differential',
    () => {
      participation.textContent=describeComparison(contrast.value);
      let full = ['region', 'block'].includes(feature.value);
      subset.options[2].disabled = !full;
      if (!full && subset.value === 'all') subset.value = 'calls';
      summary.textContent =
        rules[feature.value] +
        ' Annotations are available for calls. The plot shows the current page. Exports use the applied filters.';
      const counts = data.comparisons.find(x => x.contrast === contrast.value && x.feature === feature.value);
      totals.replaceChildren();
      if (counts) {
        totals.append(node('strong', 'Whole comparison'), node('span', fmt(counts.tested) + ' tested'),
          node('span', fmt(counts.calls) + ' screened calls'));
        if (counts.hyper != null && counts.hypo != null) {
          totals.append(node('span', fmt(counts.hyper) + ' higher', 'wg-higher'),
            node('span', fmt(counts.hypo) + ' lower', 'wg-lower'));
        }
        totals.append(node('span', fmt(counts.stable) + ' strict'));
      }
      if (region.value.trim() || geneFilter.value.trim()) totals.append(clearRegion);
      return {
        view: 'diff',
        contrast: contrast.value,
        feature: feature.value,
        subset: subset.value,
        direction: direction.value,
        locus: region.value.trim().replaceAll(',', ''),
        q: geneFilter.value.trim(),
      };
    },
    (rows, inspect, p) => {
      const block = p.feature === 'block',
        score = (x) => Number(block ? x.p_max_cluster : x.q),
        metric = block ? 'Max-cluster P' : 'BH q';
      const y = (x) => -Math.log10(Math.max(score(x), 1e-300)),
        top = Math.max(1, ...rows.map(y)),
        cap = Math.max(0.1, ...rows.map((x) => Math.abs(Number(x.delta))));
      const s = plot(
        'Differential effects for the displayed rows',
        ['−' + fmt(cap), '0', '+' + fmt(cap)],
        top,
        true,
      );
      const box = node('div', null, 'wg-effect-pair'),
        left = node('div'), info = node('div', null, 'wg-selection');
      const dots = new Map(), refs = new Map();
      const called = value => String(value).toLowerCase() === 'true';
      const kind = x => !called(x.call) ? 'Outside calls' : block ? 'Called' : called(x.stable) ? 'Strict' : 'Screened';
      const color = x => !called(x.call) ? '#788792' : x.delta > 0 ? '#b84c31' : '#3479ac';
      const featureLabel = {dmr:'DMR', dmc:'CpG', region:'50 kb region', block:'Block'}[p.feature];
      const group = groupLabels[p.contrast];
      const nearest = x => x.annotation?.nearest_tss_symbol || x.annotation?.nearest_tss_gene;
      const asList = str => (str || '').split(';').filter(id => id && id !== 'NA');
      function geneLink(id, symbol) {
        const b = button(symbol || id, () => openGene(id || symbol));
        b.title = 'View gene methylation · ' + (id || symbol);
        if (!symbol) {
          if (!refs.has(id)) refs.set(id, geneMatch(id));
          refs.get(id).then(g => { if (g?.symbol) b.textContent = g.symbol; });
        }
        return b;
      }
      function overlaps(x, column) {
        const a = x.annotation;
        const ids = asList(a?.[column]);
        if (!ids.length) return node('span', '—');
        const links = node('span', null, 'wg-gene-links');
        for (const id of ids) links.append(geneLink(id, id === a.nearest_tss_gene ? a.nearest_tss_symbol : null));
        return ids.length > 6 ? disclosure(fmt(ids.length) + ' genes', links) : links;
      }
      function viewSites(x) {
        visit({chrom:x.chrom, start0:x.start0, end0:x.end0, symbol:nearest(x), label:featureLabel});
      }
      function effect(x) {
        return (x.delta > 0 ? '+' : '') + fmt(x.delta);
      }
      const list = table('Differential results', [
        ...(rows.some(nearest) ? [
          ['Nearest TSS', x => nearest(x) ? geneLink(x.annotation.nearest_tss_gene, nearest(x)) : '—'],
          ['Context', x => contextName(x.annotation?.gene_context)],
        ] : []),
        ['Δβ', x => button(effect(x), () => {
          choose(x);
          if (info.getBoundingClientRect().top < 90) box.scrollIntoView({block:'center'});
        })],
        [metric, x => stat(score(x))],
        ['Call', kind],
        ['Interval', x => button(coordinates(x), () => viewSites(x))],
      ], rows);
      const entries = list.querySelectorAll('tbody tr');
      function choose(x) {
        inspect(x, false);
        const a = x.annotation || {};
        const status = x.delta > 0 ? 'Higher' : x.delta < 0 ? 'Lower' : 'Unchanged';
        const title = node('h4', called(x.call) ? status + ' methylation in ' + group[0] : 'Below the calling criteria');
        const lead = node('div', null, 'wg-delta-line');
        lead.append(node('strong', 'Δβ ' + effect(x), called(x.call) ? (x.delta > 0 ? 'wg-higher' : 'wg-lower') : ''),
          node('span', metric + ' ' + stat(score(x))), node('span', kind(x)));
        info.replaceChildren(title, lead);
        if (x.case != null && x.ref != null) {
          const values = node('div', null, 'wg-beta-bars');
          [x.case, x.ref].forEach((beta, i) => {
            if (!Number.isFinite(Number(beta)) || beta === '') return;
            const track = node('span'), bar = node('i');
            bar.style.width = 100 * beta + '%';
            track.append(bar);
            values.append(node('span', group[i]), track, node('span', (100 * beta).toFixed(1) + '%'));
          });
          info.append(values);
        }
        info.append(note(coordinates(x) + (a.gene_context ? ' · ' + contextName(a.gene_context)
          + ' · ' + contextName(a.island_context) : '')));
        if (nearest(x)) {
          const context = node('div', null, 'wg-overlap');
          context.append(node('span', 'Nearest TSS'), geneLink(a.nearest_tss_gene, nearest(x)),
            node('span', 'Promoter overlap'), overlaps(x, 'overlap_promoter_gene_ids'),
            node('span', 'Body overlap'), overlaps(x, 'overlap_gene_body_ids'));
          info.append(context);
        } else {
          info.append(note('No gene annotation is recorded for this interval.'));
        }
        const actions = row();
        actions.append(button(x.end0 - x.start0 > 200000 ? 'View CpGs · first 200 kb' : 'View CpGs', () => viewSites(x)));
        if (!block) actions.append(button('GO & KEGG for comparison', () => openTerms(p)));
        else info.append(note('Variable blocks have no separate enrichment test.'));
        info.append(actions);
        dots.forEach((dot, item) => dot.setAttribute('aria-pressed', String(item === x)));
        const active = dots.get(x);
        for (const key of ['cx', 'cy']) marker.setAttribute(key, active.getAttribute(key));
        entries.forEach((tr, i) => tr.classList.toggle('wg-chosen', rows[i] === x));
      }
      s.setAttribute('role', 'group');
      for (const x of rows) {
        const pt = svg('circle', {
          cx: 345 + (285 * x.delta) / cap,
          cy: 166 - (144 * y(x)) / top,
          r: 4, fill: color(x),
        });
        const label = [nearest(x), coordinates(x), 'Δβ ' + effect(x), metric + ' ' + stat(score(x))]
          .filter(Boolean).join(' · ');
        pt.append(svg('title', {}, label));
        activate(pt, label, () => choose(x));
        dots.set(x, pt);
        s.append(pt);
      }
      const marker = svg('circle', {r:6, fill:'none', stroke:'#183e59', 'stroke-width':1.5,
        'aria-hidden':'true', 'pointer-events':'none'});
      s.append(marker);
      info.setAttribute('aria-live', 'polite');
      left.append(node('h4', group.join(' minus ') + ' · ' + labels[p.feature]),
        s, note('Current page · Δβ vs −log₁₀(' + metric + '). Red indicates higher methylation, blue lower and grey outside the call set. Select a point or Δβ to inspect the region.'));
      box.append(left, info);
      choose(rows[0]);
      return [box, note(rows.some(nearest)
        ? 'Select a gene to view methylation or an interval to inspect CpGs. The nearest transcription start site (TSS) can belong to a different gene than the one overlapping the region.'
        : 'Select an interval to inspect CpGs. The archive provides gene annotations only for called regions.'), list];
    },
  );
  const eContrast = select(contrasts, contrast.value),
    eFeature = select(
      scales.filter(([k]) => k !== 'block'),
      feature.value==='block' ? 'dmr' : feature.value,
    ),
    panel = select([
      ['masked', 'Screened'],
      ['stable', 'Strict'],
    ]),
    rule = select([
      ['promoter', 'Promoter'],
      ['any', 'Promoter or body'],
    ]),
    dir = select([
      ['all', 'Both'],
      ['hyper', 'Higher'],
      ['hypo', 'Lower'],
    ]),
    resource = select([
      ['GO_BP', 'GO BP'],
      ['KEGG', 'KEGG'],
    ]),
    cutoff = select([
      ['bh', 'BH ≤ 0.05'],
      ['stress', 'Stress BH ≤ 0.05'],
      ['all', 'All tested terms'],
    ]),
    term = input();
  restore({
    'wg.terms.contrast': eContrast, 'wg.terms.feature': eFeature, 'wg.terms.panel': panel,
    'wg.terms.rule': rule, 'wg.terms.direction': dir, 'wg.terms.resource': resource,
    'wg.terms.cutoff': cutoff, 'wg.terms.q': term,
  });
  const eForm = node('form', null, 'wg-controls'), enrichmentDesign=node('p','','wg-inline-info');
  for (const [label, el] of [
    ['Comparison', eContrast],
    ['Feature', eFeature],
    ['Input calls', panel],
    ['Gene mapping', rule],
    ['Direction', dir],
    ['Collection', resource],
    ['Filter', cutoff],
    ['Term or ID', term],
  ])
    eForm.append(field(label, el));
  const method = node('details');
  method.append(node('summary', 'Gene mapping, background and statistical tests'),
    note('The tested gene background is matched by tested feature count. BH correction is within comparison, feature, mapping, direction and collection. Stress BH tests sensitivity to removing a dense 1 Mb cluster. Collection-wide values pool tests for the same resource in the screened or strict panel. Variable blocks have no independent enrichment.'),
    note('The two remaining GO terms in tail epidermis did not survive multiple-testing correction for spatial shifts. Full test statistics are available in the selected row and TSV exports.'));
  const returnLinks = row();
  returnLinks.append(button('Explore source calls', () => sourceCalls()), note('Enrichment uses gene overlaps across the comparison. Source calls include all regions before gene mapping.'));
  terms.append(eForm, returnLinks, enrichmentDesign,
    note('Exploratory results. No GO or KEGG finding passed all sensitivity checks.'), method);

  function contextName(text) {
    if (!text || text === 'NA') return '—';
    const words = text.replaceAll('_', ' ').toLowerCase();
    return words[0].toUpperCase() + words.slice(1);
  }
  async function geneMatch(q) {
    try {
      const matches = await window.WgbsReference.find(assembly, q);
      return matches.length === 1 ? matches[0] : null;
    } catch {
      // Reference unavailable. The results service also supports literal IDs and nearest symbols.
      return null;
    }
  }
  async function annotationQuery(q) {
    // A nearest-symbol search alone misses body overlaps when another TSS is closer.
    if (!q || /^ENSMUSG\d+$/.test(q)) return q;
    return (await geneMatch(q))?.id || q;
  }
  function focusResults(box) {
    state.update({}, box.id);
    box.scrollIntoView({block:'start'});
  }
  function openDifferential(symbol, interval = '') {
    if (data.comparisons.length) {
      feature.value = 'dmr';
      subset.value = 'calls';
      direction.value = 'both';
      region.value = interval;
      geneFilter.value = symbol;
      showDiff(0, true);
    }
    focusResults(diff);
  }
  function openTerms(p) {
    eContrast.value = p.contrast;
    eFeature.value = p.feature;
    panel.value = p.subset === 'stable' ? 'stable' : 'masked';
    dir.value = p.direction === 'both' ? 'all' : p.direction;
    rule.value = 'any';
    term.value = '';
    showTerms(0, true);
    focusResults(terms);
  }
  let fromTerms = false;
  function sourceCalls(gene = '') {
    contrast.value = eContrast.value;
    feature.value = eFeature.value;
    subset.value = panel.value === 'stable' ? 'stable' : 'calls';
    direction.value = dir.value === 'all' ? 'both' : dir.value;
    region.value = '';
    geneFilter.value = gene;
    // Also refresh the external sensitivity panel bound to this control.
    fromTerms = true;
    contrast.dispatchEvent(new Event('change'));
    fromTerms = false;
    focusResults(diff);
  }
  function termName(x) {
    if (!x.term || x.pathway_url) return x.term_id;
    return contextName(x.term.replace(/^GOBP_/, ''));
  }
  function termPlot(rows, inspect, stress) {
    const values = rows.slice(0, 12),
      metric = stress ? 'q_stress' : 'q';
    const score = (x) => -Math.log10(Math.max(1e-300, Number(x[metric])));
    const max = Math.max(1, ...values.map(score)),
      hits = Math.max(1, ...values.map((x) => Number(x.hits)));
    const chart = svg('svg', {
      class: 'wg-chart',
      viewBox: '0 0 720 ' + (44 + values.length * 24),
      role: 'group',
      'aria-label': 'Adjusted enrichment results on this page',
    });
    chart.append(
      svg(
        'text',
        { x: 12, y: 17 },
        'Displayed terms (' + values.length + ') · −log₁₀(' +
          (stress ? 'stress BH' : 'BH') +
          ') · dot area increases with hits',
      ),
    );
    values.forEach((x, i) => {
      let y = 40 + i * 24;
      let label = termName(x);
      let g = svg('g', {});
      g.append(
        svg('title', {}, x.term_id + ' · ' + label + ' · ' + x.hits + ' hits'),
        svg('text', { x: 12, y: y + 4 }, label.length > 38 ? label.slice(0, 37) + '…' : label),
        svg('line', { x1: 335, x2: 610, y1: y, y2: y, stroke: '#dbe4ee' }),
        svg('circle', {
          cx: 335 + (275 * score(x)) / max,
          cy: y,
          r: Math.sqrt(5 + (65 * Number(x.hits)) / hits),
          fill: Number(x[metric]) <= 0.05 ? '#286090' : '#77848d',
        }),
        svg('text', { x: 630, y: y + 4 }, stat(x[metric])),
      );
      activate(g,x.term_id+' · '+label,() => inspect(x));
      chart.append(g);
    });
    return chart;
  }
  const showTerms = paged(
    terms,
    'enrichment',
    () => {
      enrichmentDesign.textContent=describeComparison(eContrast.value);
      return {
        view: 'terms',
        contrast: eContrast.value,
        feature: eFeature.value,
        panel: panel.value,
        rule: rule.value,
        direction: dir.value,
        resource: resource.value,
        cutoff: cutoff.value,
        q: term.value.trim(),
      };
    },
    (rows, inspect, p) => {
      const pair = node('div', null, 'wg-effect-pair'),
        graph = node('div'), info = node('div', null, 'wg-selection');
      graph.append(termPlot(rows, choose, p.cutoff === 'stress'));
      info.setAttribute('aria-live', 'polite');
      pair.append(graph, info);
      const list = table('Enrichment results', [
        ['Term', x => button(x.term_id, () => {
          choose(x);
          if (info.getBoundingClientRect().top < 90) info.scrollIntoView({block:'center'});
        })],
        ['Description', x => x.pathway_url ? pathway(x.term_id) : termName(x)],
        ['Hits', x => fmt(x.hits)],
        ['Expected', x => fmt(x.expected)],
        ['BH q', x => stat(x.q)],
        ['Stress BH q', x => stat(x.q_stress)],
      ], rows);
      const entries = list.querySelectorAll('tbody tr');
      function choose(x) {
        inspect(x, false);
        info.replaceChildren(node('h4', termName(x)),
          note(fmt(x.hits) + ' mapped genes · ' + fmt(x.expected) + ' expected'),
          note('BH q ' + stat(x.q) + ' · stress BH q ' + stat(x.q_stress)));
        entries.forEach((tr, i) => tr.classList.toggle('wg-chosen', rows[i] === x));
        graph.querySelectorAll('g[role="button"]').forEach((g, i) =>
          g.setAttribute('aria-pressed', String(rows[i] === x)));
        if (x.pathway_url) {
          info.append(pathway(x.term_id));
        } else if (x.members_retained || x.members_removed) {
          info.append(note('Select a gene to trace its annotated differential calls.'));
          const groups = node('div', null, 'wg-members');
          for (const [label, members] of [['Retained in stress test', x.members_retained],
            ['Removed in stress test', x.members_removed]]) {
            if (!members) continue;
            const links = node('div', null, 'wg-gene-links');
            for (const symbol of members.split(';').filter(s => s && s !== 'NA'))
              links.append(button(symbol, () => sourceCalls(symbol)));
            if (links.childElementCount) groups.append(node('strong', label + ' (' + links.childElementCount + ')'), links);
          }
          const genes = groups.querySelectorAll('button');
          if (genes.length > 16) {
            const filter = input('', 'Find a member gene');
            const count = node('span');
            filter.setAttribute('aria-label', filter.placeholder);
            count.setAttribute('aria-live', 'polite');
            filter.oninput = () => {
              const q = filter.value.trim().toUpperCase();
              let matches = 0;
              genes.forEach(b => {
                b.hidden = !b.textContent.toUpperCase().includes(q);
                if (!b.hidden) matches++;
              });
              count.textContent = q ? ' ' + matches + ' of ' + genes.length : '';
              groups.scrollTop = 0;
            };
            info.append(filter, count);
          }
          info.append(groups);
        } else if (+x.hits) {
          info.append(note('Gene membership is unavailable for this term.'));
        }
        const details = node('details');
        details.append(node('summary', 'Additional statistics'),
          note('P ' + stat(x.p) + ' · collection BH q ' + stat(x.q_resource) + ' · collection stress BH q ' + stat(x.q_stress_resource)));
        info.append(details);
      }
      choose(rows[0]);
      return [pair, list];
    },
  );
  contrast.addEventListener('change', () => {
    if (fromTerms) return;
    eContrast.value = contrast.value;
    showTerms(0, true);
  });
  feature.addEventListener('change', () => {
    if (feature.value !== 'block') {
      eFeature.value = feature.value;
      showTerms(0, true);
    }
  });
  submit(dForm, 'Apply', showDiff);
  submit(eForm, 'Apply', showTerms);
  await Promise.all([extra, showSites(), showGenes(), showDiff(), showTerms()]);
}
