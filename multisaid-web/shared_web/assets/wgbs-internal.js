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
    if (ids.length === 2) {
      row.comparator = ids[1];
      row.coverage = calls.every(Boolean) ? 'both' : calls[0] ? 'current_only' : 'comparator_only';
      row.delta_beta_current_minus_comparator = row.coverage === 'both' ? calls[0].beta - calls[1].beta : 'NA';
    }
    return row;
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
    box.append(node('h3', title), note(r.sample + ' · ' + assembly + ' · Corrected counts · 2 Dec 2026'));
    const overview = document.querySelector('.wg-detail .study-supplement') || document.querySelector('.wg-detail .mi-study');
    if (overview) {
      let links = overview.querySelector('.wg-quick-links');
      if (!links) {
        const summary = node('p', 'Corrected calls at ≥5× depth · ' + fmt(data.sample.new_ge5)
          + ' CpGs · ' + fmt(data.sample.new_weighted_pct) + '% weighted methylation. The original QC results below use the earlier counting and masking rules.', 'wg-inline-info');
        links = node('div', null, 'wg-quick-links');
        overview.append(summary, links);
      }
      const label = {sites:'Single CpGs', tss:'TSS profiles', genes:'Gene regions',
        diff:'Differential methylation', terms:'GO and KEGG', distribution:'Distribution and PCA', context:'Genomic context', matrix:'CpG matrix'}[id];
      if (label && (data.comparisons.length || !['diff','terms'].includes(id))) {
        const shortcut = node('a',label);
        shortcut.href = '#' + box.id;
        links.append(shortcut);
      }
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
    if (p.view === 'genes') changes.gene = p.q;
    else for (const [k,v] of Object.entries(p)) {
      if (k !== 'view') changes['wg.' + p.view + '.' + k] = v;
    }
    state.update(changes, section);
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
        const v = await load({ ...p, offset }, request.signal);
        if (token !== revision || signal.aborted) return;
        if (offset && !v.rows?.length) return show(0, linked);
        if (!initial) record(p, offset, linked || location.hash !== entryHash ? null : box.id);
        out.replaceChildren();
        if (v.credit) out.append(sourceNote(v));
        if (v.group) {
          let g = v.group;
          out.append(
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
          );
        }
        if (!v.rows?.length) {
          out.append(note(messages[v.state] || 'No rows on this page.'));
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
        if (v.total > v.rows.length) completeExport(bar,p,v,offset);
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
        out.append(bar, ...render(v.rows, inspect, p), details);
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
    box.append(note('Each partition covers all reference CpGs at ≥5×. A CpG appears once in each partition. β is weighted by depth.'),
      note('Shore · 0–2 kb from an island. Shelf · 2–4 kb. Open sea · beyond 4 kb. Gene assignment takes the first applicable category, starting with promoters, then exons, introns and intergenic sequence.'),
      table('Corrected methylation by genomic context', [
        ['Partition', x => x.partition === 'island' ? 'CpG island' : 'Gene'],
        ['Annotation', x => x.category.replace('_', ' ')],
        ['CpGs', x => fmt(x.n5)], ['Methylated', x => fmt(x.m)],
        ['Unmethylated', x => fmt(x.u)], ['Weighted β', x => heat(x.beta)],
      ],lib.context), button('Export annotation TSV', () => save('genomic-context', lib.context)));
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
      hist,detail,button('Export distribution TSV', () => save('beta-bins',bins)),methods,chr);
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
  function matrixView(d, cohort) {
    const box = card('matrix','Matched CpGs · current library and optional comparator','matrix');
    const options = [['','Current library only']];
    for (const { sample } of cohort?.scores || []) {
      if (sample===r.sample) continue;
      const lib = d.libraries[sample];
      options.push([sample,sample+' · '+(lib.cohort==='human'?lib.tissue:lib.group)]);
    }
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
      if (other.value) ids.push(other.value);
      const task=pending=new AbortController();
      const finish=window.MultiSAIDLoading?.start('Reading matching CpGs…',{signal:task.signal});
      run.textContent='Cancel matrix';
      status.replaceChildren(note('Reading matching CpGs…'));
      try {
        const columns=await Promise.all(ids.map(sample=>readCpGColumn(
          {view:'sites',sample,assembly,locus:range,depth:min},data.scope,load,task.signal)));
        task.signal.throwIfAborted();
        const paired=ids.length===2;
        const coverage=select([['all','All covered sites'],['both','Covered in both libraries']],
          query.get('wg.pair.coverage'));
        function remember() {
          state.update({'wg.pair.sample':ids[1] || null,'wg.pair.locus':range,'wg.pair.depth':min,
            'wg.pair.coverage':paired && coverage.value==='both' ? 'both' : null},box.id);
        }
        if (!initial) remember();
        const rows=joinCpGColumns(ids,columns,match[1],min);
        const shared=rows.filter(x=>x.coverage==='both');
        status.replaceChildren(note(range+' · depth ≥'+min+' · '+fmt(rows.length)+' positions'+
          (paired ? ' · '+fmt(shared.length)+' covered in both libraries' : '')));
        if (!rows.length) { status.append(note(messages.no_covered_sites)); return; }
        const pane=node('div'), step=150, controls=row(), count=node('span');
        controls.classList.add('wg-pagination');
        let start=0, selected;
        const prev=button('Previous sites',()=>show(start-step)), next=button('More sites',()=>show(start+step));
        const download=button('Export matrix TSV',()=>save('matched-cpg',selected,{filters:{
          locus:range, minimum_depth:min, libraries:ids, coverage:paired ? coverage.value : 'all'
        }}));
        if (paired) {
          status.append(note('Δβ = '+ids[0]+' minus '+ids[1]+'. Only sites meeting the depth threshold in both libraries have a difference.'));
          coverage.onchange=()=>{ remember(); show(0); };
          controls.append(field('Coverage',coverage));
        }
        controls.append(prev,count,next,download);
        status.append(controls,pane);
        function show(offset) {
          start=offset;
          selected=paired && coverage.value==='both' ? shared : rows;
          prev.disabled=start===0;
          next.disabled=start+step>=selected.length;
          download.disabled=!selected.length;
          count.textContent=selected.length ? fmt(start+1)+'–'+fmt(Math.min(start+step,selected.length))+' of '+fmt(selected.length) : '0 sites';
          if (!selected.length) {
            pane.replaceChildren(note('No CpGs meet the depth threshold in both libraries. Choose all covered sites to see individual calls.'));
            return;
          }
          pane.replaceChildren(table('Corrected single CpG matrix',[
            ['C anchor',x => button(match[1]+':'+x.start0,() => {
              depth.value=min;
              visit(x);
            })],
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
    if (prior && other.value!==prior) status.replaceChildren(note('The linked comparator does not belong to this cohort. Select an available library to rebuild the matrix.'));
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
  const site = card('genome', 'Single CpG query · corrected counts', 'sites');
  const legacy = document.querySelector('#genome input[name=interval]');
  const defaultLocus = assembly === 'mm10' ? 'chr1:3000000-3005000' : 'chr1:10000-15000';
  const locus = input(state.init('sites', defaultLocus)),
    depth = input(query.get('depth') || '1');
  locus.required = true;
  depth.required = true;
  depth.type = 'number';
  depth.min = 1;
  depth.max = 100000;
  const siteForm = node('form', null, 'wg-controls');
  siteForm.append(field('Interval · 0-based, end exclusive', locus), field('Minimum depth', depth));
  site.append(
    note(
      'Strand-collapsed reference C anchors · primary chromosomes · up to 200 kb per query. β = methylated / total. Read-end masking follows the archived tissue-specific QC rules.',
    ),
    note(
      fmt(data.sample.new_ge5) +
        ' sites at ≥5× · weighted methylation ' +
        fmt(data.sample.new_weighted_pct) +
        '%.',
    ),
    siteForm,
  );
  if (legacy)
    siteForm.append(
      button('Use current genome interval', () => {
        locus.value = legacy.value;
        locus.setCustomValidity('');
        siteForm.requestSubmit();
      }),
    );
  const trackTools = row();
  const initialLocus = locus.value;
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
    button('Reset CpG view', () => { locus.setCustomValidity(''); locus.value = initialLocus; depth.value = '1'; siteForm.requestSubmit(); }));
  const entry = node('a', 'Find a gene or promoter');
  entry.href = '#wg-private-genes';
  trackTools.append(entry);
  site.append(trackTools);
  const showSites = paged(
    site,
    'sites',
    () => ({ view: 'sites', locus: locus.value.trim().replaceAll(',', ''), depth: depth.value }),
    (rows, inspect, p) => {
      const [a,b] = p.locus.split(':')[1].split('-').map(Number);
      const settings=layers(), holder=node('div',null,'wg-site-chart');
      const s = svg('svg',{viewBox:'0 0 900 275',class:'wg-chart',role:'group','aria-label':'Single CpG β and depth on this page'});
      const maxDepth = Math.max(...rows.map(x => +x.depth),1);
      const xCoord = pos => 76 + 766 * (pos - a) / (b - a);
      const tracks = [['CpG β',1,122,92,'#247b75'],['Depth ×',maxDepth,226,70,'#427ca4']];
      for (const [label,limit,y,height] of tracks) {
        s.append(svg('text',{x:10,y:y-height-9},label));
        for (const k of [0,0.5,1]) {
          const yy = y-height*k;
          s.append(svg('line',{x1:76,x2:842,y1:yy,y2:yy,stroke:'#dce6ed'}),
            svg('text',{x:65,y:yy+4,'text-anchor':'end'},fmt(limit*k)));
        }
      }
      for (let i=0;i<=4;i++) {
        const pos = Math.round(a+(b-a)*i/4);
        s.append(svg('text',{x:xCoord(pos),y:251,'text-anchor':'middle'},fmt(pos)));
      }
      const out = node('div',null,'wg-inline-info');
      out.setAttribute('role','status');
      const marker = svg('line',{y1:20,y2:228,stroke:'#94714a','stroke-dasharray':'3 3','pointer-events':'none'});
      s.append(marker);
      function describe(x) {
        return x.chrom + ':' + x.start0 + ' · β ' + fmt(x.beta) + ' · depth ' + fmt(x.depth) + '× · ' +
          fmt(x.m) + ' methylated · ' + fmt(x.u) + ' unmethylated';
      }
      function focus(x,open) {
        marker.setAttribute('x1',xCoord(x.start0)); marker.setAttribute('x2',xCoord(x.start0));
        out.textContent=describe(x);
        if (open) inspect(x);
      }
      for (const x of rows) {
        const px=xCoord(x.start0), h=70*x.depth/maxDepth;
        const point=svg('g',{});
        point.append(svg('title',{},describe(x)),
          svg('rect',{x:px-1.3,y:226-h,width:2.6,height:h,fill:'#427ca4',class:'wg-depth'}),
          svg('circle',{cx:px,cy:122-92*x.beta,r:3.2,fill:'#247b75',class:'wg-beta'}));
        point.onpointerenter=point.onfocus=()=>focus(x,false);
        activate(point,describe(x),()=>focus(x,true));
        s.append(point);
      }
      for (const [label,cls,color] of [['CpG methylation (β)','wg-beta','#247b75'],['Read depth','wg-depth','#427ca4']]) {
        toggle(settings,label,color,checked=>{
          for(const mark of s.querySelectorAll('.'+cls)) mark.setAttribute('visibility',checked?'visible':'hidden');
        });
      }
      const link=node('a','Link to this CpG interval');
      detachLink?.();
      detachLink = state.listen(() => {
        const target = state.share('sites', p.locus, 'wg-private-sites');
        target.searchParams.set('depth',p.depth);
        link.href=target.href;
      });
      settings.append(link);
      holder.append(s);
      focus(rows[0],false);
      return [
        settings, note(p.locus+' · Only sites on this page are plotted. Select a point or a depth bar to inspect its counts.'),
        holder, out,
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
  function visit(x) {
    let b = Math.min(Number(x.end0), Number(x.start0) + 200000);
    locus.setCustomValidity('');
    locus.value = x.chrom + ':' + x.start0 + '-' + b;
    if (legacy) {
      legacy.value = locus.value;
      legacy.form.requestSubmit();
    }
    location.hash = 'wg-private-sites';
    siteForm.requestSubmit();
    site.scrollIntoView({ block: 'center' });
  }
  const tss = card('landscape', 'Transcription start sites · all annotated genes', 'tss');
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
    note(
      'Coverage-weighted β by strand-oriented 100 bp bin. Hover for the archived contributing count. Darker cells indicate higher methylation. Missing bins show a dash.',
    ),
    legend,
    curves,
    table(
      'TSS heatmap',
      [
        ['Gene set', (x) => x.title],
        ...matrix[0].rows.map((z, i) => [z.offset + ' bp', (x) => heat(x.rows[i].beta)]),
      ],
      matrix,
    ),
    button('Export TSS TSV', () => save('tss', data.tss)),
  );
  const gene = card('genes', 'Promoter and gene-body methylation · archived genes', 'genes'),
    geneForm = node('form', null, 'wg-controls'),
    symbol = input(query.get('gene') || '');
  geneForm.append(field('Gene symbol or Ensembl prefix', symbol));
  const profile=node('div',null,'wg-gene-strip');
  function describeGene(x) {
    profile.replaceChildren(node('h4',(x.symbol || x.gene_id)+' · '+x.chrom+' · '+x.strand+' strand'));
    const segments=node('div',null,'wg-segments');
    for (const [key,name] of [['promoter','Promoter'],['body','Gene body'],['downstream','Downstream']]) {
      const start=x[key+'_start0'], end=x[key+'_end0'];
      const segment=button(name,()=>visit({chrom:x.chrom,start0:start,end0:end}));
      segment.disabled=!/^\d+$/.test(start)||!/^\d+$/.test(end)||Number(end)<=Number(start);
      segment.append(node('small',segment.disabled?'No genomic interval':x.chrom+':'+start+'–'+end),
        heat(x[key+'_beta']), node('small',fmt(x[key+'_n5'])+' CpGs at ≥5×'));
      segments.append(segment);
    }
    profile.append(segments);
  }
  gene.append(note('β uses sites at ≥5×. Select a gene to compare its three archived regions. Select a region to view its individual CpGs. Intervals longer than 200 kb open at the lower genomic coordinate.'), geneForm);
  const showGenes = paged(
    gene,
    'genes',
    () => ({ view: 'genes', q: symbol.value.trim() }),
    (rows, inspect) => {
      describeGene(rows[0]);
      return [profile, table(
        'Archived genes',
        [
          ['Gene', (x) => button(x.symbol || x.gene_id, () => { describeGene(x); inspect(x); })],
          ['Ensembl', (x) => x.gene_id],
          ['Strand', (x) => x.strand],
          [
            'Promoter',
            (x) =>
              button(x.chrom + ':' + x.promoter_start0 + '-' + x.promoter_end0, () =>
                visit({ chrom: x.chrom, start0: x.promoter_start0, end0: x.promoter_end0 }),
              ),
          ],
          ['Promoter β', (x) => heat(x.promoter_beta)],
          ['Body β', (x) => heat(x.body_beta)],
          ['Downstream β', (x) => heat(x.downstream_beta)],
        ],
        rows,
      ),
      ];
    },
  );
  submit(geneForm, 'Find genes', showGenes);
  const extra = appendProfiles().catch(() => {
    if (!signal.aborted) panels.landscape.append(note('Some cohort summaries are unavailable.'));
  });
  const diff = card('differential', 'Differential methylation · archived comparisons', 'diff'),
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
  const contrasts = [...new Set(data.comparisons.map((x) => x.contrast))].map((k) => [
    k,
    k
      .split('_')
      .join(' · ')
      .replace(/ · ([^·]+)$/, ' minus $1'),
  ]);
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
    geneFilter = input('', 'Nearest symbol or linked ID');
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
    field('Interval', region),
    field('Gene annotation', geneFilter),
  );
  diff.append(
    note(
      'Exploratory GSE231658 results for this tissue. Mice are independent units. Δβ is first group minus reference. The two dorsal contrasts share older controls. An association does not establish causality.',
    ),
    table(
      'Comparison coverage',
      [
        ['Comparison', (x) => x.contrast],
        ['This mouse', x => participates(x.contrast)?'Included':'Outside group'],
        ['Feature', (x) => labels[x.feature]],
        ['Tested', (x) => fmt(x.tested)],
        ['Calls', (x) => fmt(x.calls)],
        ['Strict', (x) => fmt(x.stable)],
      ],
      data.comparisons,
    ),
    dForm,
    participation,
    summary,
  );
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
      for (let x of rows) {
        let pt = svg('circle', {
          cx: 345 + (285 * x.delta) / cap,
          cy: 166 - (144 * y(x)) / top,
          r: 3,
          fill: x.call.toLowerCase() !== 'true' ? '#888' : x.delta > 0 ? '#b84c31' : '#3479ac',
        });
        pt.append(svg('title', {}, coordinates(x) + ' · Δβ ' + fmt(x.delta)));
        activate(pt,coordinates(x)+' · Δβ '+fmt(x.delta),() => inspect(x));
        s.append(pt);
      }
      return [
        note(
          'Horizontal Δβ · vertical −log₁₀(' +
            metric +
            ') · red higher, blue lower, grey outside call set. Select a point or effect for all fields.',
        ),
        s,
        table(
          'Differential results',
          [
            ['Interval', (x) => button(coordinates(x), () => visit(x))],
            ['Δβ', (x) => button(fmt(x.delta), () => inspect(x))],
            [metric, (x) => stat(score(x))],
            ['Call', (x) => x.call],
            ['Strict', (x) => x.stable ?? x.call],
            ['Nearest TSS', (x) => x.annotation.nearest_tss_symbol || '—'],
          ],
          rows,
        ),
      ];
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
  terms.append(
    note(
      'Enrichment uses the tested gene background, matched by tested feature count. BH is within comparison, feature, mapping, direction and collection. Stress BH checks removal of a dense 1 Mb cluster. Collection-wide values pool tests for the same resource within the screened or strict panel. Variable blocks have no independent enrichment. Select a term for the available statistics and supporting information.',
    ),
    note('These are exploratory screens. No GO or KEGG finding passed all sensitivity checks. The two remaining GO terms in tail epidermis did not survive the multiple-testing correction for spatial shifts.'),
    eForm,
    enrichmentDesign,
  );
  function termPlot(rows, inspect, stress) {
    const values = rows.slice(0, 12),
      metric = stress ? 'q_stress' : 'q';
    const score = (x) => -Math.log10(Math.max(1e-300, Number(x[metric])));
    const max = Math.max(1, ...values.map(score)),
      hits = Math.max(1, ...values.map((x) => Number(x.hits)));
    const chart = svg('svg', {
      class: 'wg-chart',
      viewBox: '0 0 720 ' + (44 + values.length * 24),
      role: 'img',
      'aria-label': 'Adjusted enrichment results on this page',
    });
    chart.append(
      svg(
        'text',
        { x: 12, y: 17 },
        'First ' +
          values.length +
          ' displayed terms · −log₁₀(' +
          (stress ? 'stress BH' : 'BH') +
          ') · dot area increases with hits',
      ),
    );
    values.forEach((x, i) => {
      let y = 40 + i * 24;
      let label = x.term.replace(/^GOBP_/, '').replaceAll('_', ' ');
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
    (rows, inspect, p) => [
      termPlot(rows, inspect, p.cutoff === 'stress'),
      table(
        'Enrichment results',
        [
          ['Term', (x) => button(x.term_id, () => inspect(x))],
          ['Description', (x) => x.pathway_url ? pathway(x.term_id) : x.term],
          ['Hits', (x) => fmt(x.hits)],
          ['Expected', (x) => fmt(x.expected)],
          ['P', (x) => stat(x.p)],
          ['BH q', (x) => stat(x.q)],
          ['Stress BH q', (x) => stat(x.q_stress)],
          ['Collection BH q', (x) => stat(x.q_resource)],
          ['Collection stress BH q', (x) => stat(x.q_stress_resource)],
        ],
        rows,
      ),
    ],
  );
  contrast.addEventListener('change', () => {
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
