/* Display measured review tables in the spatial interactions and region workspaces. */
(() => {
  'use strict';
  const $ = (p, q) => p.querySelector(q),
    esc = (x) =>
      String(x ?? '').replace(
        /[&<>"']/g,
        (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
      ),
    tr = (x) => window.STReview.english(String(x ?? '')),
    E = (x) => esc(tr(x)),
    unique = (a) => Array.from(new Set(a)),
    num = (x) => (x == null || String(x).trim() === '' || !Number.isFinite(+x) ? null : +x),
    fmt = (x) =>
      num(x) == null ? '—' : window.STMeasure.number(x),
    short = (s, n = 20) => (s.length > n ? s.slice(0, n - 1) + '…' : s),
    opts = (a, selected) =>
      a
        .map(
          (v) =>
            '<option ' + (v === selected ? 'selected' : '') + ' value="' + esc(v) + '">' + E(v) + '</option>',
        )
        .join(''),
    help = (t) => '<p class="sx-help">' + t + '</p>',
    detail = (title, body, cls = '', open = false) =>
      '<details class="' +
      cls +
      '" ' +
      (open ? 'open' : '') +
      '><summary>' +
      title +
      '</summary>' +
      body +
      '</details>',
    text = (x, y, s, attrs = '') => '<text x="' + x + '" y="' + y + '" ' + attrs + '>' + E(s) + '</text>',
    rect = (x, y, w, h, c) =>
      '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" fill="' + c + '"/>',
    circle = (x, y, r, c) => '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" fill="' + c + '"/>',
    svg = (w, h, s, min = 0) =>
      '<div class="sx-scroll"><svg class="sx-plot sx-min-' +
      min +
      '" viewBox="0 0 ' +
      w +
      ' ' +
      h +
      '">' +
      s +
      '</svg></div>',
    hit = (id, title, s) =>
      '<g role="button" tabindex="0" data-choose="' +
      esc(id) +
      '" aria-label="' +
      E(title) +
      '"><title>' +
      E(title) +
      '</title>' +
      s +
      '</g>',
    grid = (a, b, c = '') => '<div class="sx-grid ' + c + '"><div>' + a + '</div><div>' + b + '</div></div>',
    table = (headers, rows) =>
      '<table><thead><tr>' +
      headers.map((h) => '<th>' + E(h) + '</th>').join('') +
      '</tr></thead><tbody>' +
      rows.map((r) => '<tr>' + r.map((v) => '<td>' + E(v) + '</td>').join('') + '</tr>').join('') +
      '</tbody></table>',
    colors = [
      '#357eb7',
      '#279f8d',
      '#9877bd',
      '#d38c4e',
      '#d47f86',
      '#54aa9a',
      '#62aec8',
      '#ab8dc3',
      '#9baa48',
      '#e4b96a',
      '#6f85ad',
      '#c36eae',
    ],
    hue = (i) => colors[i % colors.length],
    blend = (a, b, t) =>
      'rgb(' + a.map((v, i) => Math.round(v + (b[i] - v) * Math.max(0, Math.min(1, t)))).join(',') + ')',
    diverge = (t) => blend([255, 255, 255], t < 0 ? [45, 88, 170] : [182, 30, 40], Math.abs(t)),
    scoreColor = (t) => blend([52, 127, 184], [213, 80, 97], t),
    heat = (t) => 'hsl(' + (240 - 240 * Math.max(0, Math.min(1, t))) + ' 67% 49%)',
    span = (a) =>
      a.reduce(
        ([l, h], v) => (num(v) == null ? [l, h] : [Math.min(l, +v), Math.max(h, +v)]),
        [Infinity, -Infinity],
      ),
    fraction = (v, lo, hi) => (hi === lo ? 0.5 : (v - lo) / (hi - lo)),
    key = (s, c) => '<span><svg aria-hidden="true" width="20" height="10">' + rect(0, 0, 16, 10, c) + '</svg>' + E(s) + '</span>',
    problem = (el, e) => {
      if (el?.isConnected && e?.name !== 'AbortError')
        el.innerHTML = '<p class="sx-error" role="status">' + E(e?.message || e) + '</p>';
    };
  let state,
    revision = 0;
  const selections = [];
  function activate(root, fn) {
    root.onclick = (e) => {
      const g = e.target.closest('[data-choose]');
      if (g && root.contains(g)) fn(g.dataset.choose);
    };
    root.onkeydown = (e) => {
      if (e.target.matches('g[data-choose]') && ['Enter', ' '].includes(e.key)) {
        e.preventDefault();
        fn(e.target.dataset.choose);
      }
    };
  }
  function once(c, k, loader) {
    if (!c.cache.has(k)) {
      const p = loader().catch((e) => {
        c.cache.delete(k);
        throw e;
      });
      c.cache.set(k, p);
    }
    return c.cache.get(k);
  }
  function api(c, params) {
    return window.STReview.api({ dataset: c.ds, ...params }, c.ctrl.signal);
  }
  function map(c) {
    return once(c, 'map', () => api(c, { view: 'overview-map' }));
  }
  function values(c, gene) {
    return once(c, 'gene:' + gene, async () => {
      const [m, d] = await Promise.all([map(c), api(c, { view: 'overview-gene', target: gene })]);
      if (d.axis_key !== m.axis_key || d.values.length !== m.ids.length)
        throw Error('Expression and coordinate axes differ.');
      return d.values;
    });
  }
  function rows(c, o, params = {}) {
    if (!o) return Promise.resolve([]);
    return once(c, 'table:' + o.id + JSON.stringify(params), async () => {
      let data = [],
        offset = 0;
      for (;;) {
        const d = await api(c, { view: 'review-table', id: o.id, plot: 0, limit: 2500, offset, ...params });
        for (const r of d.rows) data.push(Object.fromEntries(d.columns.map((k, i) => [k, r[i]])));
        offset += d.rows.length;
        if (offset >= d.count || !d.rows.length) return data;
      }
    });
  }
  function measuredPanel(c) {
    return once(c, 'panel', () => loadPanel(c));
  }
  async function loadPanel(c) {
    const root = '/data/spatial-panels-20261208/';
    const read = async (path) => {
      const response = await window.readSpatialResource(root + path, { signal: c.ctrl.signal });
      if (!response.ok) throw Error('Measured panel unavailable');
      return response.json();
    };
    const hash = (await read('index.json'))[c.ds];
    if (!/^[0-9a-f]{64}$/.test(hash)) return [];
    return read(hash + '.json');
  }
  function bindGene(c, input, run) {
    const list = document.createElement('datalist');
    list.id = 'sx-genes-' + ++revision;
    input.after(list);
    input.setAttribute('list', list.id);
    let timer, local;
    measuredPanel(c)
      .then((panel) => {
        local = panel;
        if (panel.length) list.innerHTML = opts(panel.slice(0, 100).map((a) => a[0]));
      })
      .catch(() => {});
    input.onfocus = () => input.select();
    input.oninput = () => {
      clearTimeout(timer);
      const target = input.value.trim();
      if (local?.length) {
        const q = target.toLowerCase(),
          starts = [],
          other = [];
        for (const aliases of local) {
          const hit = aliases.find((x) => x.toLowerCase().includes(q));
          if (hit) (hit.toLowerCase().startsWith(q) ? starts : other).push(hit);
          if (starts.length === 100) break;
        }
        list.innerHTML = opts(starts.concat(other).slice(0, 100));
        return;
      }
      if (target)
        timer = setTimeout(async () => {
          try {
            const d = await api(c, { view: 'overview-search', target });
            if (target === input.value.trim()) list.innerHTML = opts(unique(d.matches.flat()));
          } catch {
            list.replaceChildren();
          }
        }, 280);
    };
    input.onchange = () => {
      if (input.value.trim()) run(input.value.trim());
    };
    input.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (input.value.trim()) run(input.value.trim());
      }
    };
  }
  function sampleSelect(c, box) {
    const sel = $(box, '.sx-sample');
    for (const s of window.STReview.samples)
      sel.add(
        new Option(
          s.id.split(':').slice(2).join(':') + ' · ' + s.platform + ' · ' + s.id.split(':')[1],
          s.id,
          false,
          s.id === c.ds,
        ),
      );
    sel.onchange = () => {
      const original = document.querySelector('[data-st-demo-sample]');
      if (original && Array.from(original.options).some((o) => o.value === sel.value)) {
        original.value = sel.value;
        original.dispatchEvent(new Event('change', { bubbles: true }));
      } else window.STReview.switchSample(sel.value);
    };
  }
  function shell(id) {
    const section = document.getElementById(id);
    let box = $(section, ':scope > .sx');
    if (!box) {
      const extra = document.createElement('details');
      extra.className = 'sx-more';
      extra.innerHTML =
        '<summary>' +
        ({
          'roi-selection': 'Registered tissue, alternative selections and source data',
          'region-comparison': 'Archived comparisons and additional region summaries',
        }[id] || 'Source tables, filters and downloads') +
        '</summary>';
      for (const node of [...section.children].slice(1))
        if (!node.hasAttribute('data-st-coverage')) extra.append(node);
      box = document.createElement('div');
      box.className = 'sx';
      section.append(box, extra);
    }
    box.replaceChildren();
    return box;
  }
  const sample = '<label>Sample<select class="sx-sample"></select></label>';
  function info(f) {
    return (
      '<p>' +
      E(f?.method) +
      '</p>' +
      help([f?.analysis_denominator, f?.limitations, f?.status].filter(Boolean).map(E).join(' · '))
    );
  }
  function onAxis(m, k) {
    const l = m.layers?.[k];
    return l && !l.axis && l.codes?.length === m.ids.length ? l : null;
  }
  function label(m, i, k = 'cell') {
    const l = onAxis(m, k);
    return l?.labels[l.codes[i]] || '';
  }
  // A pooled annotation has its own identifiers and geometry. Never carry
  // native domain codes, expression values or ROI indices onto that grid.
  function cellMap(m) {
    const cell = m.layers?.cell;
    if (!cell?.axis) return onAxis(m, 'cell') ? m : null;
    const {ids, x, y, fov, unit} = cell.axis;
    if (!ids?.length || new Set(ids).size !== ids.length ||
        [x, y, fov, cell.codes].some(v => v?.length !== ids.length) ||
        ids.some((id, i) => !id || !Number.isFinite(x[i]) || !Number.isFinite(y[i])))
      throw Error('Cell labels have incomplete or ambiguous grid coordinates. Only archived statistics are available.');
    const pooled = ids.every(id => String(id).startsWith('grid32_')) ? '32 µm grid' : 'pooled grid';
    return {ids, x, y, fov, pooled, dataset:m.dataset, axis_key:cell.axis.axis_key, unit: unit || m.unit,
      layers: {cell: {labels: cell.labels, codes: cell.codes}}};
  }
  // Archived pairs and gradient profiles are keyed by their original
  // feature names. A grouped reference name cannot identify one subtype.
  function sourceLabels(m) {
    return m.sourceCell ? {...m,layers:{...m.layers,cell:m.sourceCell}} : m;
  }
  function pairMap(host, m, pair) {
    const grid = cellMap(sourceLabels(m));
    if (grid && [pair.a, pair.b].every(v => grid.layers.cell.labels.includes(v))) {
      tissue(host, grid, {
        color: i => label(grid, i) === pair.a ? hue(0) : label(grid, i) === pair.b ? hue(3) : null,
        note: i => label(grid, i),
        legend: key(pair.a, hue(0)) + (pair.b === pair.a ? '' : key(pair.b, hue(3))) +
          '<span>Recorded labels show sample context. They do not identify the observations used for this pair.</span>',
      });
    } else if (grid?.pooled) {
      tissue(host, grid, {
        color: () => '#aabac9',
        note: () => 'Grid context',
        legend: 'Grid context only. The archived groups have no exact match to individual cell labels.',
      });
    } else if (onAxis(m, 'domain')) {
      tissue(host, m, {
        color: i => label(m, i, 'domain') ? hue(m.layers.domain.codes[i]) : null,
        note: i => label(m, i, 'domain'),
        legend: 'Domain context only. The archived groups have no exact match to individual cell labels.',
      });
    } else {
      host.textContent = 'No matching annotation map is available for these groups.';
    }
  }
  function fields(m) {
    return unique((m.fov || []).filter((v) => v != null && String(v) !== ''));
  }
  function indices(m, fov) {
    return m.ids
      .map((_, i) => i)
      .filter(
        (i) => (fov == null || String(m.fov[i]) === String(fov)) && num(m.x[i]) != null && num(m.y[i]) != null,
      );
  }
  function save(name, lines) {
    // Keep source labels and user input literal in spreadsheets. Numeric
    // measurements, including negative coordinates, remain numbers.
    const literal = v => typeof v === 'string' && /^[\s\x00-\x1f]*[=+@＝＋－＠-]/u.test(v) ? "'" + v : v;
    const csv = lines
      .map((row) => row.map((v) => '"' + String(literal(v) ?? '').replaceAll('"', '""') + '"').join(','))
      .join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })),
      a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  function exportRegions() {
    const includeMatrix = selections.some(r => r.matrixMode);
    const includeAuthors = selections.some(r => r.authorSample);
    const lines = [[
      'ROI', 'Sample', 'Field', 'Observation', 'x', 'y', 'Coordinate unit', 'Domain',
      'Cell type', 'Feature', 'Source value', 'scSAID marker check', 'Marker evidence',
      'Source cell label', 'Annotation method', 'Annotation status',
      ...(includeMatrix ? ['scSAID matrix check', 'Matrix evidence'] : []),
      ...(includeAuthors ? ['Author sample', 'Author region', 'Region source'] : []), 'Polygon',
    ]];
    selections.forEach((r, j) => {
      const polygon = JSON.stringify(r.poly);
      for (const p of r.rows) {
        const [id, x, y, unit, domain, cell, value, marker, raw, status, matrix, region] = p;
        lines.push([j + 1, r.dataset, r.fov, id, x, y, unit, domain, cell, r.gene, value, r.checkMode, marker,
          raw, r.annotationMethod, status, ...(includeMatrix ? [r.matrixMode || 'Unavailable', matrix] : []),
          ...(includeAuthors ? [r.authorSample, region, r.regionSource] : []), polygon]);
      }
    });
    save('spatial-regions.csv', lines);
  }
  const regionMetrics = ['Observations','Measured','Missing','Mean','Median','Above zero (%)'];
  function regionStats(r,shared,exclude,vector) {
    const values = [];
    let n = 0;
    for (let j = 0; j < r.indices.length; j++) {
      if (exclude && shared.has(r.indices[j])) continue;
      n++;
      const v = vector ? vector[r.indices[j]] : num(r.rows[j][6]);
      if (v != null) values.push(v);
    }
    values.sort((x, y) => x - y);
    const k = values.length;
    return [n, k, n-k,
      k ? values.reduce((sum,x) => sum+x, 0)/k : null,
      k ? (values[Math.floor((k-1)/2)] + values[Math.floor(k/2)])/2 : null,
      k ? 100*values.filter(v => v>0).length/k : null];
  }
  function regionPanel(c) {
    const box = document.createElement('div');
    box.className = 'sx-gene-panel';
    box.innerHTML = '<h3>Compare a gene panel</h3>' +
      help('Use the same two regions for up to 20 measured genes. Separate gene names with spaces, commas or line breaks.') +
      '<form class="sx-tools"><label>Gene names<textarea rows="2" maxlength="2400"></textarea></label>' +
      '<button type="submit">Compare genes</button></form>' +
      '<p role="status"></p><div data-results hidden>' +
      '<div class="sx-tools"><label>Show<select><option value="3">Mean</option><option value="4">Median</option>' +
      '<option value="5">Above zero (%)</option><option value="1">Measured</option><option value="2">Missing</option></select></label>' +
      '<button type="button" data-panel-csv>Download gene panel (CSV)</button></div>' +
      '<div class="sx-table-wrap" role="region" aria-label="Gene panel comparison" tabindex="0"></div>' +
      help('Values use each gene’s measured observations, including zeros. A dash means no measurement. Differences are A minus B, in percentage points for above zero. The CSV contains all metrics.') + '</div>';
    const input = $(box,'textarea'), run = $(box,'button'), status = $(box,'[role=status]');
    const results = $(box,'[data-results]'), metric = $(box,'select'), grid = $(box,'.sx-table-wrap');
    const download = $(box,'[data-panel-csv]');
    let pair, task, records;

    function reset(message='') {
      task?.abort();
      task = records = null;
      run.textContent = 'Compare genes';
      status.textContent = message;
      results.hidden = true;
      grid.replaceChildren();
      download.onclick = null;
    }
    function draw() {
      if (!records) return;
      const {a,b,shared,exclude} = pair;
      const ids = [a,b].map(r=>'ROI '+(selections.indexOf(r)+1));
      const left = exclude ? a.indices.length-shared.size : a.indices.length;
      const right = exclude ? b.indices.length-shared.size : b.indices.length;
      const valid = records.filter(r=>r.stats);
      status.textContent = valid.length+' of '+records.length+' genes loaded · '+ids[0]+' (A) '+left+' observations · '+
        ids[1]+' (B) '+right+' observations · '+shared.size+' shared '+(exclude?'excluded':'included')+
        ' · '+a.source+' · Review status '+a.review;
      const index = Number(metric.value);
      const rows = records.map(r=>{
        if (!r.stats) return [r.gene,r.error,'—','—'];
        const [x,y] = r.stats[Number(exclude)];
        return [r.gene,fmt(x[index]),fmt(y[index]),fmt(x[index]==null || y[index]==null ? null : x[index]-y[index])];
      });
      grid.innerHTML = table(['Gene',ids[0],ids[1],'A − B'],rows);
      if (valid.length!==records.length) {
        status.textContent += '. Check unavailable gene names or retry. Mismatched measurements are excluded.';
        records.forEach((r,i)=>{
          if (!r.error) return;
          const row = grid.querySelector('tbody').rows[i];
          row.cells[1].colSpan = 3;
          row.deleteCell(3);
          row.deleteCell(2);
        });
      }
      download.disabled = !valid.length;
      download.onclick = () => {
        const header = ['Sample','Gene','Result','Axis','Source','Review status','Version','A','B','Shared observations',
          'Shared policy','A field','B field','A polygon','B polygon'];
        for (const name of regionMetrics) header.push('A '+name,'B '+name,'Difference '+name);
        save('spatial-region-genes.csv',[header,...records.map(r=>{
          const row = [a.dataset,r.gene,r.error || 'Loaded',a.axis,a.source,a.review,a.version,...ids,
            shared.size,exclude?'Exclude':'Include',a.fov,b.fov,JSON.stringify(a.poly),JSON.stringify(b.poly)];
          if (!r.stats) return [...row,...Array(regionMetrics.length*3).fill(null)];
          const [x,y] = r.stats[Number(exclude)];
          x.forEach((v,i)=>row.push(v,y[i],v==null || y[i]==null ? null : v-y[i]));
          return row;
        })]);
      };
      results.hidden = false;
    }
    input.oninput = () => reset();
    metric.onchange = draw;
    $(box,'form').onsubmit = async event => {
      event.preventDefault();
      if (task) return reset('Gene comparison cancelled.');
      const names = unique(input.value.split(/[\s,;]+/).filter(Boolean));
      reset();
      if (!names.length || names.length>20 || names.some(s=>s.length>110)) {
        status.textContent = 'Enter 1 to 20 distinct gene names, each up to 110 characters.';
        return;
      }
      const {a,b,shared} = pair;
      task = new AbortController();
      const {signal} = task;
      const finish = window.MultiSAIDLoading?.start('Comparing genes across regions…',{signal});
      run.textContent = 'Cancel comparison';
      status.textContent = 'Loading '+names.length+' genes…';
      const output = [];
      let next = 0;
      async function worker() {
        while (!signal.aborted && next<names.length) {
          const i = next++, gene = names[i];
          try {
            const data = await window.STReview.api({view:'overview-gene',dataset:a.dataset,target:gene},signal);
            if (signal.aborted) return;
            if (data.dataset!==a.dataset || data.axis_key!==a.axis || data.version!==a.version ||
                data.review_status!==a.review || data.target!==gene || !Array.isArray(data.values) ||
                data.values.length!==a.axisLength || !data.values.every(v=>v===null || Number.isFinite(v))) {
              output[i] = {gene,error:'Mismatch'};
              continue;
            }
            output[i] = {gene,stats:[false,true].map(omit=>
              [a,b].map(r=>regionStats(r,shared,omit,data.values)))};
          } catch {
            output[i] = {gene,error:'Unavailable'};
          }
        }
      }
      try {
        await Promise.all([worker(),worker()]);
        if (signal.aborted) return;
        records = output;
        draw();
      } finally {
        if (!signal.aborted) {
          task = null;
          run.textContent = 'Compare genes';
        }
        finish?.();
      }
    };
    c.ctrl.signal.addEventListener('abort',()=>reset(),{once:true});
    return function attach(form,a,b,exclude) {
      if (!a || !b || a===b || !a.axis || a.dataset!==b.dataset || a.axis!==b.axis ||
          a.axisLength!==b.axisLength || a.version!==b.version || a.source!==b.source || a.review!==b.review) {
        reset();
        pair = null;
        box.remove();
        return;
      }
      if (pair?.a!==a || pair?.b!==b) {
        reset();
        const indices = new Set(a.indices);
        pair = {a,b,shared:new Set(b.indices.filter(i=>indices.has(i)))};
        input.placeholder = a.dataset.startsWith('mouse:') ? 'Krt14, Col1a1, Krt5' : 'KRT14, COL1A1, KRT5';
      }
      pair.exclude = exclude;
      if (form.nextElementSibling!==box) form.after(box);
      draw();
    };
  }
  // Observation indices are meaningful only on the exact reviewed sample axis.
  function compareRegions(root, a, b) {
    const output = $(root, '[data-differences]');
    const download = $(root, '[data-compare-csv]');
    download.hidden = true;
    download.onclick = null;
    if (a === b || !a || !b) {
      output.textContent = 'Select two different regions.';
      return;
    }
    if (a.dataset !== b.dataset || !a.axis || a.axis !== b.axis || a.gene !== b.gene) {
      output.textContent = 'Choose regions from the same sample, observation axis and gene. Source scales can differ across samples.';
      return;
    }
    const overlap = new Set(a.indices);
    const shared = new Set(b.indices.filter(i => overlap.has(i)));
    const exclude = $(root, '[data-exclude]').checked;
    const left = regionStats(a,shared,exclude), right = regionStats(b,shared,exclude);
    const records = regionMetrics.map((name,i) => [name,left[i],right[i],
      left[i] == null || right[i] == null ? null : left[i]-right[i]]);
    const ids = [a,b].map(r=>'ROI '+(selections.indexOf(r)+1));
    const headers = ['Metric', ...ids, 'A − B'];
    const intro = a.gene + ' · ' + shared.size + ' shared observations ' +
      (exclude ? 'excluded from both regions.' : 'included in both regions.');
    output.innerHTML = '<p role="status">'+E(intro)+'</p>' +
      '<div class="sx-table-wrap" tabindex="0" aria-label="Region differences">' +
      table(headers, records.map(([name,...xs])=>[name,...xs.map(fmt)])) + '</div>' +
      help('Expression uses measured observations, including zeros. A dash means no measurement. The last row reports differences in percentage points. These descriptive summaries do not test differential expression.') +
      help(E(a.source)+' · Review status '+E(a.review));
    download.hidden = false;
    download.onclick = () => save('spatial-region-comparison.csv', [
      ['Sample','Feature','Source','Review status','Axis','A','B','Shared observations','Shared policy',
        'Metric','A value','B value','A minus B','A field','B field','A polygon','B polygon'],
      ...records.map(row=>[a.dataset,a.gene,a.source,a.review,a.axis,...ids,shared.size,exclude?'Exclude':'Include',
        ...row,a.fov,b.fov,JSON.stringify(a.poly),JSON.stringify(b.poly)]),
    ]);
  }
  function regionControls(root, refresh, redraw, panel) {
    if (selections.length < 2) panel();
    if (!selections.length) return;
    const rows = root.querySelectorAll('tbody tr');
    const head = document.createElement('th');
    head.textContent = 'Edit';
    $(root,'thead tr').prepend(head);
    rows.forEach((row,i) => {
      const remove = document.createElement('button');
      remove.textContent = 'Remove';
      remove.setAttribute('aria-label','Remove ROI '+(i+1));
      remove.onclick = () => {
        selections.splice(i,1);
        refresh();
        redraw();
        const buttons = root.querySelectorAll('tbody button');
        const next = buttons[Math.min(i,buttons.length-1)] || document.getElementById('region-comparison-heading');
        if (!buttons.length) next.tabIndex = -1;
        next.focus({preventScroll:true});
      };
      row.insertCell(0).append(remove);
    });
    if (selections.length < 2) return;
    const form = document.createElement('div');
    form.className = 'sx-contrast';
    form.innerHTML = '<h3>Compare two regions</h3><div class="sx-tools">' +
      '<label>Region A<select data-left></select></label><label>Region B<select data-right></select></label>' +
      '<label class="sx-omit"><input type="checkbox" data-exclude> Exclude shared observations</label></div>' +
      '<div data-differences aria-live="polite"></div><button data-compare-csv>Download comparison (CSV)</button>';
    const left = $(form,'[data-left]'), right = $(form,'[data-right]');
    const previous = root._regionPair;
    for (const [i,r] of selections.entries()) {
      const text = 'ROI '+(i+1)+' · '+r.dataset.split(':').pop() + (r.fov ? ' · '+r.fov : '');
      for (const select of [left,right]) select.add(new Option(text,i));
    }
    const last = selections.length-1;
    const partner = selections.findIndex((r,i) => i!==last && r.dataset===selections[last].dataset);
    left.selectedIndex = selections.includes(previous?.a) ? selections.indexOf(previous.a) : Math.max(0,partner);
    right.selectedIndex = selections.includes(previous?.b) ? selections.indexOf(previous.b) : last;
    if (right.selectedIndex === left.selectedIndex) right.selectedIndex = left.selectedIndex===last ? 0 : last;
    const exclude = $(form,'[data-exclude]');
    exclude.checked = previous?.exclude ?? false;
    function update() {
      const a=selections[left.selectedIndex], b=selections[right.selectedIndex];
      root._regionPair = {a,b,exclude:exclude.checked};
      compareRegions(form,a,b);
      panel(form,a,b,exclude.checked);
    }
    form.onchange = update;
    root.querySelector('.sx-table-wrap').after(form);
    update();
  }
  function coordinateEntry(host, unit, add) {
    const details = document.createElement('details');
    details.className = 'sx-coordinates';
    details.innerHTML = '<summary>Enter region coordinates</summary>' +
      '<p class="sx-help" data-limits></p><form class="sx-tools">' +
      ['X1','Y1','X2','Y2'].map(key=>'<label>'+key+'<input type="number" step="any" required name="'+key+'"></label>').join('') +
      '<button type="submit">Add rectangle</button></form>' +
      '<details><summary>Enter polygon vertices</summary><form><label>Vertices in order, one x,y pair per line' +
      '<textarea rows="4" required placeholder="100,100&#10;100,300&#10;250,300"></textarea></label>' +
      '<button type="submit">Add polygon</button></form></details><p role="status"></p>';
    $(host,'[data-tools]').after(details);
    const fields = [...details.querySelectorAll('input')];
    const vertices = $(details,'textarea');
    const result = $(details,'[role=status]');
    $(details,'form').onsubmit = e => {
      e.preventDefault();
      const [a,b,c,d] = fields.map(field=>field.valueAsNumber);
      if (a===c || b===d) {
        result.textContent = 'Use different X and Y values for the two corners.';
        return;
      }
      result.textContent = add([[a,b],[a,d],[c,d],[c,b]]);
    };
    vertices.form.onsubmit = e => {
      e.preventDefault();
      const points = vertices.value.trim().split(/\r?\n/).map(line=>line.trim().split(/,\s*|\s+/).map(num));
      if (points.some(p => p.length!==2 || p.some(v=>v==null)) || new Set(points.map(String)).size<3) {
        result.textContent = 'Enter at least three distinct numeric x,y pairs, one per line.';
        return;
      }
      result.textContent = add(points);
    };
    return ({x0,y0,x1,y1}) => {
      const limits = [x0,y0,x1,y1];
      fields.forEach((field,i)=>{field.value='';field.placeholder=String(limits[i]);});
      vertices.value = result.textContent = '';
      $(details,'[data-limits]').textContent = (unit || 'Source coordinates')+' · X '+x0+' to '+x1+
        ', Y '+y0+' to '+y1+'. Enter opposite corners in either order. Centers on the boundary are included.';
    };
  }
  // One transform is used for display, hit testing and ROI export in native units.
  function tissue(host, m, config) {
    const fs = fields(m).map(String);
    let fov = fs.includes(config.fov) ? config.fov : fs[0],
      zoom = 1,
      dx = 0,
      dy = 0,
      start,
      drag,
      size = 1,
      opacity = 1,
      draft = [],
      mode = config.roi ? 'rect' : 'pan',
      ids = [],
      points = [],
      xf;
    host.innerHTML =
      (fs.length > 1
        ? '<div class="sx-inline"><label>Field<select data-field>' + opts(fs, fov) + '</select></label></div>'
        : '') +
      '<canvas class="sx-map ' +
      (config.roi ? 'sx-roi' : '') +
      '" role="img" aria-label="' +
      esc(config.title || 'Spatial observations') +
      '"></canvas><div class="sx-tip" hidden></div><div class="sx-key" data-key></div>' +
      '<div class="sx-inline" data-tools>' +
      (config.roi
        ? '<button data-clear>Clear ROIs</button><button data-export>Download all selected ROIs (CSV)</button><label>Selection<select data-mode><option value="rect">Rectangle</option><option value="polygon">Polygon</option><option value="pan">Pan</option></select></label><button data-undo>Undo vertex</button><button data-finish>Finish polygon</button>'
        : '<label>Drag mode<select data-mode><option value="pan">Pan</option><option value="zoom">Zoom to rectangle</option></select></label>') +
      '<button data-plus>Zoom In</button><button data-minus>Zoom Out</button><button data-reset>Reset View</button><label>Point size<input data-size type="range" min="20" max="300" value="100"></label><label>Tissue opacity<input data-alpha type="range" min="10" max="100" value="100"></label></div><p role="status" data-status></p>';
    if (config.roi) {
      const tools = $(host, '[data-tools]'),
        more = document.createElement('details');
      more.className = 'sx-controls';
      more.innerHTML = '<summary>Polygon, zoom and display controls</summary><div class="sx-inline"></div>';
      for (const item of [...tools.children].slice(2)) $(more, 'div').append(item);
      tools.append(more);
      const hint = $(host, '[data-key]');
      hint.classList.add('sx-expression');
    }
    const canvas = $(host, 'canvas'),
      ctx = canvas.getContext('2d'),
      tip = $(host, '.sx-tip'),
      status = $(host, '[data-status]');
    const registration = window.STHistology.axis(m.dataset,m,state?.ctrl.signal);
    const tissueView = window.STHistology.pair(canvas,registration,config.title || 'Spatial map',draw);
    canvas.dataset.observations = m.ids.length;
    canvas.dataset.axis = m.pooled || 'native';
    let corner;
    const setBounds = config.roi ? coordinateEntry(host,m.unit,poly=>{
      corner=null;
      pick(poly);
      return status.textContent;
    }) : null;
    function field() {
      ids = indices(m, fov);
      const [x0, x1] = span(ids.map((i) => m.x[i])),
        [y0, y1] = span(ids.map((i) => m.y[i]));
      xf = { x0, x1, y0, y1 };
      corner = null;
      setBounds?.(xf);
      zoom = 1;
      dx = dy = 0;
      draft = [];
      start = drag = null;
      config.onField?.(fov);
      legend();
    }
    function legend() {
      $(host, '[data-key]').innerHTML =
        (m.pooled ? '<span>Full ' + m.pooled + ' · ' + m.ids.length.toLocaleString() + ' units</span>' : '') +
        config.legend +
        (config.roi ? '<span>Drag a rectangle, tap two corners or enter coordinates below.</span>' : '');
      if (!registration) {
        const note = document.createElement('span');
        note.textContent = window.STHistology.unavailable(m.dataset,m);
        $(host,'[data-key]').append(note);
      } else if (config.roi) {
        $(host,'[data-key]').insertAdjacentHTML('afterbegin','<span>Draw on either view. Both use the same coordinates.</span>');
      }
      if (config.scale) {
        const box=document.createElement('div');
        $(host,'[data-key]').prepend(box);
        config.scale.legend(box, draw, config.titleScale || 'Sample scale');
      }
      draw();
    }
    function draw() {
      if (!host.isConnected || !xf) return;
      const w = canvas.clientWidth,
        h = canvas.clientHeight,
        dpr = Math.min(devicePixelRatio || 1, 2);
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.scale(dpr, dpr);
      const { x0, x1, y0, y1 } = xf,
        scale = zoom * Math.min((w - 36) / Math.max(x1 - x0, 1), (h - 42) / Math.max(y1 - y0, 1));
      const a = w / 2 + dx - (scale * (x0 + x1)) / 2,
        b = h / 2 + dy - (scale * (y0 + y1)) / 2;
      const reference = tissueView?.draw(...registration.frame(a,b,scale));
      xf.to = ([x, y]) => [x * scale + a, y * scale + b];
      xf.back = ([x, y]) => [(x - a) / scale, (y - b) / scale];
      const rad =
        Math.max(0.8, Math.min(6, Math.sqrt((Math.min(w, 740) * h) / Math.max(ids.length, 1)) * 0.18)) *
        size *
        zoom;
      points = [];
      ctx.globalAlpha = opacity;
      for (const i of ids) {
        const [x, y] = xf.to([m.x[i], m.y[i]]);
        if (x < -rad || x > w + rad || y < -rad || y > h + rad) continue;
        points.push([x, y, i]);
        ctx.fillStyle = config.color(i) || '#d9dee4';
        ctx.beginPath();
        ctx.arc(x, y, rad, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      function outline(poly,name,closed) {
        trace(ctx,poly,name,closed);
        if (reference) trace(reference,poly,name,closed);
      }
      function trace(ctx,poly,name,closed) {
        if (!poly.length) return;
        ctx.beginPath();
        for (const [j, p] of poly.entries()) ctx[j ? 'lineTo' : 'moveTo'](...xf.to(p));
        if (closed) ctx.closePath();
        if (ctx === reference) {
          ctx.strokeStyle = '#fff';
          ctx.lineWidth = 4;
          ctx.stroke();
        }
        ctx.strokeStyle = '#202833';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = '#28609022';
        ctx.fill();
        const [x, y] = xf.to(poly[0]);
        ctx.fillStyle = '#152939';
        ctx.font = '300 14px "Inter Variable", Helvetica, Arial, sans-serif';
        if (ctx === reference) {
          ctx.strokeStyle = '#fff';
          ctx.lineWidth = 3;
          ctx.strokeText(name || '●',x,y-4);
        }
        ctx.fillText(name || '●', x, y - 4);
      }
      if (mode === 'zoom' && start && drag) outline(rectangle(xf.back(start), xf.back(drag)), '', true);
      if (config.roi) {
        selections.forEach((r, j) => {
          if (r.dataset === m.dataset && r.fov === fov) outline(r.poly, 'ROI ' + (j + 1), true);
        });
        if (start && drag && mode === 'rect') outline(rectangle(xf.back(start), xf.back(drag)), '', true);
        if (mode === 'polygon') outline(draft, '', false);
        if (corner) outline([corner], '●', false);
        $(host, '[data-undo]').hidden = $(host, '[data-finish]').hidden = mode !== 'polygon';
        $(host, '[data-undo]').disabled = !draft.length;
        $(host, '[data-finish]').disabled = draft.length < 3;
        $(host, '[data-export]').disabled = !selections.length;
      }
    }
    function rectangle([a, b], [c, d]) {
      return [
        [a, b],
        [a, d],
        [c, d],
        [c, b],
      ];
    }
    function local(e) {
      const b = e.currentTarget.getBoundingClientRect();
      return [e.clientX - b.left, e.clientY - b.top];
    }
    function pick(poly) {
      // Reject points and straight lines before checking inclusive boundaries.
      const [x0,y0] = poly[0];
      const other = poly.find(([x,y])=>x!==x0 || y!==y0);
      if (!other || !poly.some(([x,y]) => (x-x0)*(other[1]-y0)!==(y-y0)*(other[0]-x0))) {
        status.textContent = 'A region must enclose an area.';
        return;
      }
      const chosen = ids.filter((i) => {
        let inside = false;
        for (let a = 0, b = poly.length - 1; a < poly.length; b = a++) {
          const [x, y] = poly[a],
            [u, v] = poly[b],
            px = m.x[i],
            py = m.y[i];
          if (px>=Math.min(x,u) && px<=Math.max(x,u) && py>=Math.min(y,v) && py<=Math.max(y,v)
              && (px-x)*(v-y)===(py-y)*(u-x)) return true;
          if (y > py !== v > py && px < ((u - x) * (py - y)) / (v - y) + x) inside = !inside;
        }
        return inside;
      });
      if (chosen.length) config.onPick(chosen, poly, fov);
      const entry = $(host,'.sx-coordinates [role=status]');
      if (entry) entry.textContent = '';
      status.textContent = chosen.length
        ? chosen.length.toLocaleString() + ' observations in this region.'
        : 'No observations selected.';
      draft = [];
      draw();
    }
    canvas.onpointerdown = (e) => {
      start = drag = local(e);
      tip.hidden = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    };
    canvas.onpointermove = (e) => {
      const p = local(e);
      if (start) {
        if (mode === 'pan') {
          dx += p[0] - drag[0];
          dy += p[1] - drag[1];
        }
        drag = p;
        draw();
        return;
      }
      let nearest,
        best = 144;
      for (const [x, y, i] of points) {
        const d = (x - p[0]) ** 2 + (y - p[1]) ** 2;
        if (d < best) {
          nearest = i;
          best = d;
        }
      }
      tip.hidden = nearest == null;
      if (!tip.hidden) {
        tip.textContent = m.ids[nearest] + ' · ' + tr(config.note(nearest));
        tip.style.left = Math.max(4, Math.min(innerWidth - 267, e.clientX + 10)) + 'px';
        tip.style.top = Math.max(4, Math.min(innerHeight - 80, e.clientY + 12)) + 'px';
      }
    };
    canvas.onpointerleave = () => (tip.hidden = true);
    canvas.onpointercancel = () => {
      start = drag = null;
      draw();
    };
    canvas.onpointerup = (e) => {
      if (!start) return;
      const a = start,
        p = local(e);
      start = drag = null;
      if (mode === 'zoom' && Math.abs(p[0] - a[0]) > 2 && Math.abs(p[1] - a[1]) > 2) {
        const w = canvas.clientWidth,
          h = canvas.clientHeight;
        const k = Math.min(30 / zoom, w / Math.abs(p[0] - a[0]), h / Math.abs(p[1] - a[1]));
        dx = (dx + w / 2 - (a[0] + p[0]) / 2) * k;
        dy = (dy + h / 2 - (a[1] + p[1]) / 2) * k;
        zoom *= k;
      } else if (config.roi && mode === 'polygon') draft.push(xf.back(p));
      else if (config.roi && mode === 'rect') {
        const moved = Math.hypot(p[0]-a[0],p[1]-a[1]) > (e.pointerType==='touch' ? 8 : 2);
        if (moved || corner) {
          const first = moved ? xf.back(a) : corner;
          corner = null;
          pick(rectangle(first,xf.back(p)));
        } else {
          corner = xf.back(p);
          status.textContent = 'First corner set. Tap the opposite corner to add the region.';
        }
      }
      else if (Math.hypot(p[0] - a[0], p[1] - a[1]) < 4) {
        const near = points.find(([x, y]) => Math.hypot(x - p[0], y - p[1]) < 10);
        if (near) {
          config.clicked?.(near[2]);
          status.textContent = m.ids[near[2]] + ' · ' + tr(config.note(near[2]));
        }
      }
      draw();
    };
    tissueView?.sync();
    function magnify(k) {
      const z = Math.max(1, Math.min(30, zoom * k));
      dx *= z / zoom;
      dy *= z / zoom;
      zoom = z;
      draw();
    }
    $(host, '[data-plus]').onclick = () => magnify(1.35);
    $(host, '[data-minus]').onclick = () => magnify(1 / 1.35);
    $(host, '[data-reset]').onclick = () => {
      zoom = 1;
      dx = dy = 0;
      draw();
    };
    $(host, '[data-size]').oninput = (e) => {
      size = e.target.value / 100;
      draw();
    };
    $(host, '[data-alpha]').oninput = (e) => {
      opacity = e.target.value / 100;
      draw();
    };
    if (fs.length > 1)
      $(host, '[data-field]').onchange = (e) => {
        fov = e.target.value;
        field();
      };
    if (config.roi) {
      $(host, '[data-mode]').onchange = (e) => {
        mode = e.target.value;
        draft = [];
        corner = null;
        status.textContent = '';
        draw();
      };
      $(host, '[data-undo]').onclick = () => {
        draft.pop();
        draw();
      };
      $(host, '[data-finish]').onclick = () => pick(draft);
      $(host, '[data-clear]').onclick = () => {
        selections.length = 0;
        corner = null;
        $(host,'.sx-coordinates [role=status]').textContent = '';
        draft = [];
        status.textContent = '';
        config.refresh();
        draw();
      };
      $(host, '[data-export]').onclick = exportRegions;
    }
    if (!config.roi)
      $(host, '[data-mode]').onchange = (e) => {
        mode = e.target.value;
      };
    if (config.detected) {
      const button = document.createElement('button');
      button.textContent = 'Focus on co-detection';
      button.title = 'Fit observations with both genes detected in the current field';
      $(host, '[data-tools]').append(button);
      button.onclick = () => {
        const positive = ids.filter(config.detected);
        if (!positive.length) {
          status.textContent = 'No observations in this field have both genes detected.';
          return;
        }
        const [a, b] = span(positive.map((i) => m.x[i])),
          [y, z] = span(positive.map((i) => m.y[i]));
        const w = canvas.clientWidth,
          h = canvas.clientHeight,
          [x0, y0] = xf.to([a, y]),
          [x1, y1] = xf.to([b, z]);
        const k = Math.max(
          1 / zoom,
          Math.min(30 / zoom, (w - 50) / Math.max(x1 - x0, 1), (h - 50) / Math.max(y1 - y0, 1)),
        );
        dx = (dx + w / 2 - (x0 + x1) / 2) * k;
        dy = (dy + h / 2 - (y0 + y1) / 2) * k;
        zoom *= k;
        draw();
        status.textContent =
          positive.length.toLocaleString() +
          ' observations with both genes detected. This selection describes expression only.';
      };
    }
    field();
    const observer = new ResizeObserver(() => {
      if (host.isConnected && canvas.isConnected) draw();
      else observer.disconnect();
    });
    observer.observe(canvas);
    return {
      draw, magnify,
      update(next) {
        config = next;
        tip.hidden = true;
        legend();
      },
    };
  }
  function roi(c) {
    const box = shell('roi-selection'),
      comparison = shell('region-comparison');
    const sourceRegions = document.querySelector('[data-native-summary]');
    if (sourceRegions) comparison.before(sourceRegions);
    const panel = regionPanel(c);
    function summary() {
      const focused = comparison.querySelector('.sx-gene-panel :focus');
      const focusKey = ['data-left','data-right','data-exclude','data-compare-csv'].find(
        key => comparison.contains(document.activeElement) && document.activeElement.hasAttribute(key));
      if (!selections.length) delete comparison._regionPair;
      comparison.innerHTML = selections.length
        ? '<div class="sx-table-wrap">' +
          table(
            [
              'ROI',
              'Sample',
              'Observations',
              'Measured gene',
              'Mean source value (descriptive)',
              'Observation labels',
              'scSAID checks',
            ],
            selections.map((r, j) => [
              j + 1,
              r.dataset + (r.fov ? ' · ' + r.fov : ''),
              r.rows.length,
              r.gene,
              fmt(r.mean) + ' (' + r.measured + ' measured)',
              r.composition,
              r.check,
            ]),
          ) +
          '</div>' +
          help(
            'Changing the selected gene updates the stored regions where the feature is measured. Values retain their source scale. Label shares include unassigned observations. A marker signal is separate from a cell assignment. Spots can contain several cell types. Overlapping observations appear in each selected region. Regions within a sample are not independent biological replicates.',
          )
        : '<p>Select a region on the map above to see its expression and composition here.</p>';
      comparison.insertAdjacentHTML(
        'beforeend',
        detail(
          'Precomputed / On-demand / Required Data',
          help(
            'Coordinates, expression and annotations come from the reviewed sample. Region summaries use all selected observations. Missing expression is excluded from the mean.',
          ),
        ),
      );
      for (const id of new Set(selections.map(r=>r.dataset))) {
        const card = window.STHistology.context(comparison,id,c.ctrl.signal);
        card.prepend(document.createTextNode(id.split(':').at(-1)));
      }
      regionControls(comparison, summary, () => viewer?.draw(), panel);
      if (focused?.isConnected) focused.focus({preventScroll:true});
      if (focusKey) $(comparison,'['+focusKey+']')?.focus({preventScroll:true});
    }
    let viewer;
    summary();
    box.innerHTML =
      '<div class="sx-tools">' +
      sample +
      '<label>Measured gene<input type="search" placeholder="Search genes" maxlength="110"></label></div><div data-map>Loading observations…</div>';
    sampleSelect(c, box);
    const target = $(box, '[data-map]'),
      input = $(box, 'input');
    let turn = 0,
      field;
    async function render(gene, vector) {
      const finish = window.MultiSAIDLoading?.start('Loading region measurements…',{signal:c.ctrl.signal});
      const n = ++turn;
      if (!viewer) target.textContent = 'Loading observations…';
      try {
        const m = await map(c);
        if (n !== turn || state!==c || c.ctrl.signal.aborted) return;
        const areas = m.kind === 'areas';
        for (const legacy of document.querySelectorAll('.sx-more > .sr-live')) legacy.hidden = areas;
        if (areas) {
          input.parentElement.hidden = true;
          const r = await rows(c, c.option('Region Explorer'));
          if (n !== turn || state !== c || c.ctrl.signal.aborted) return;
          const ids = new Set(m.ids);
          if (!r.length || ids.size !== m.ids.length || r.length !== ids.size ||
              !r.every(row => typeof row.obs_id === 'string' && ids.delete(row.obs_id))) {
            throw Error('The area IDs do not match the public sample. No selection has been applied.');
          }
          const names = {obs_id:'Area ID', compartment:'Compartment', group:'Group',
            condition_group:'Condition', gsm:'GEO sample', source_sample_accessions:'Source samples',
            total_source:'Source total', source_obs_row:'Source row'};
          const cols = unique([...Object.keys(names),...Object.keys(r[0])]).filter(k => Object.hasOwn(r[0],k));
          target.innerHTML = '<div class="sx-table-wrap">' + table(
            cols.map(k => names[k] || k.replaceAll('_', ' ')), r.map(row => cols.map(k => row[k])),
          ) + '</div>';
          window.STReview.mountAreaSelection(target, c.ds, r, c.ctrl.signal);
          if (!selections.length) comparison.innerHTML = help(
            'Add areas above to compare recorded groups. Save the selected observations as a TSV file before leaving this page.',
          );
          return;
        }
        // Resolve the measured panel before requesting an implicit default.
        // A panel without KRT14 may have already selected a measured feature
        // and advanced the turn. Never replace an explicitly requested gene.
        if (vector === undefined && c.option('Spatial Expression') && !selections.length &&
            !new URL(location.href).searchParams.has('gene')) {
          await measuredPanel(c).catch(() => null);
          if (n !== turn || state !== c || c.ctrl.signal.aborted) return;
        }
        let vals = Array(m.ids.length).fill(null),
          message = '';
        try {
          if (vector === null) throw Error('Missing expression');
          vals = vector ?? await values(c, gene);
        } catch {
          message =
            'This feature has no matching expression vector. Select a measured gene. Coordinates remain available.';
        }
        if (n !== turn || state!==c || c.ctrl.signal.aborted) return;
        const regions = await once(c, 'authorRegions', async () => window.STAuthorLabels?.layer(c.ds, m));
        if (n !== turn || state !== c || c.ctrl.signal.aborted) return;
        const region = i => regions?.labels[regions.codes[i]] || '';
        const expressionScale = window.STMeasure.scale(vals);
        const reference = window.STReference?.layer(c.ds, m);
        const checkMode = reference?.layers.cell.title || 'Unavailable';
        const evidence = i => reference ? label(reference,i) || 'Insufficient evidence' : '';
        const matrix = window.STReference?.matrix(c.ds, m);
        const fitEvidence = i => matrix ? label(matrix, i) || 'No demonstrated agreement' : '';
        const source = sourceLabels(m);
        const origin = window.STQuality?.records?.[c.ds]?.method;
        const annotationMethod = window.STQuality?.methods?.[origin] || m.notes?.cell || 'Unavailable';
        const separate = m.layers?.cell?.axis || source.layers?.cell?.axis;
        const aligned = onAxis(m, 'cell') && onAxis(source, 'cell');
        const cellNotice = onAxis(m, 'cell') ? '' : m.layers?.cell?.axis
          ? 'Cell labels use a separate grid. Native ROI observations have no cell-type assignment.'
          : 'No cell labels are available on this observation axis.';
        input.value = gene;
        const settings = {
          roi: true,
          fov: field,
          onField: (v) => (field = v),
          title: 'Expression map',
          scale: message ? null : expressionScale,
          color: (i) => expressionScale.color(vals[i]),
          note: (i) => [gene + ' ' + fmt(vals[i]), label(m, i), region(i) && 'Author region · ' + region(i),
            reference && checkMode + ' · ' + evidence(i),
            matrix && 'scSAID RNA fit · ' + fitEvidence(i)].filter(Boolean).join(' · '),
          legend:
            (message ||
            esc(gene) +
              ' expression · ' + E(m.notes?.gene || 'Source units') + '. Gray indicates missing expression.') +
            (cellNotice ? '<span>' + cellNotice + '</span>' : '') +
            (regions ? '<span>Author regions appear in spot details and the CSV. ' +
              E(regions.info.description) + '</span>' : ''),
          onPick: (ids, poly, fov) => {
            // Snapshot both names on this sample's native axis. Never look
            // up a stored observation against a later sample or a pooled grid.
            const data = ids.map(i => {
              const cell = label(m, i);
              const raw = aligned ? label(source, i) : '';
              const status = separate ? 'Separate grid' : !aligned ? 'Unavailable'
                : !raw ? 'Unassigned' : cell === 'Unmapped' ? 'Unmapped'
                : /^(unknown|unresolved)$/i.test(cell) ? 'Unresolved' : 'Recorded';
              return [m.ids[i], m.x[i], m.y[i], m.unit, label(m, i, 'domain'), cell, vals[i],
                evidence(i), raw, status, fitEvidence(i), region(i)];
            });
            const measured = ids.map((i) => num(vals[i])).filter((v) => v != null),
              counts = new Map();
            if (!cellNotice) for (const i of ids) {
              const name = label(m, i) || 'Unassigned';
              counts.set(name, (counts.get(name) || 0) + 1);
            }
            function support(title, column) {
              const totals = new Map();
              for (const point of data) totals.set(point[column], (totals.get(point[column]) || 0) + 1);
              return title + ' · ' + [...totals].map(([k,v]) => k + ' ' + v + '/' + ids.length).join(' · ');
            }
            selections.push({
              checkMode,
              matrixMode: matrix?.layers.cell.title,
              authorSample: regions?.sample,
              regionSource: regions && regions.gsm + ' · ' + regions.info.source,
              annotationMethod,
              check: [reference ? support(checkMode, 7) : window.STReference?.status(c.ds) || checkMode,
                matrix && support(matrix.layers.cell.title, 10)].filter(Boolean).join(' / '),
              dataset: c.ds,
              axis: m.axis_key,
              axisLength: m.ids.length,
              version: m.version,
              source: m.notes?.gene || 'Source units',
              review: m.review_status || 'Unspecified',
              indices: ids,
              fov,
              gene,
              poly,
              rows: data,
              measured: measured.length,
              mean: measured.length ? measured.reduce((a, b) => a + b, 0) / measured.length : null,
              composition: cellNotice || [...counts]
                .map(([k, v]) => k + ' ' + ((v * 100) / ids.length).toFixed(1) + '%')
                .join(' · '),
            });
            summary();
          },
          refresh: summary,
        };
        if (viewer) viewer.update(settings);
        else viewer = tissue(target, m, settings);
      } catch (e) {
        if (n === turn && state===c && !c.ctrl.signal.aborted) problem(target, e);
      } finally {
        finish?.();
      }
    }
    let switchTask;
    const change = async (gene) => {
      switchTask?.abort();
      const task = switchTask = new AbortController();
      const cancel = () => task.abort();
      c.ctrl.signal.addEventListener('abort',cancel,{once:true});
      const finish = window.MultiSAIDLoading?.start('Updating selected regions…',{signal:task.signal});
      ++turn;
      try {
        // Read each sample once. Commit the vectors together so a superseded
        // request cannot mix two genes in the table or downloaded file.
        const datasets = unique([...selections.map(r=>r.dataset),c.ds]);
        const m = await map(c);
        if (task.signal.aborted || state !== c) return;
        const results = new Map(await Promise.all(datasets.map(async dataset => {
          try {
            return [dataset,await window.STReview.api({view:'overview-gene',dataset,target:gene},task.signal)];
          } catch { return [dataset,null]; }
        })));
        if (task.signal.aborted || state !== c) return;
        c.gene = gene;
        const url = new URL(location.href);
        url.searchParams.set('gene', gene);
        url.searchParams.set('layer', 'gene');
        history.replaceState(history.state, '', url);
        document.dispatchEvent(new CustomEvent('multisaid:spatial-feature', { detail: { gene } }));
        for (const r of selections) {
          const data = results.get(r.dataset);
          const valid = data?.axis_key === r.axis && Array.isArray(data?.values) && data.values.length === r.axisLength;
          r.gene = gene;
          let total = 0;
          r.measured = 0;
          r.rows.forEach((row,j) => {
            const v = valid ? num(data.values[r.indices[j]]) : null;
            row[6] = v;
            if (v !== null) {
              total += v;
              r.measured++;
            }
          });
          r.mean = r.measured ? total/r.measured : null;
        }
        const current = results.get(c.ds);
        const valid = current?.axis_key === m.axis_key && Array.isArray(current?.values) && current.values.length===m.ids.length;
        summary();
        await render(gene,valid ? current.values : null);
      } catch (error) {
        if (!task.signal.aborted) problem(target,error);
      } finally {
        c.ctrl.signal.removeEventListener('abort',cancel);
        finish?.();
      }
    };
    bindGene(c, input, change);
    if (c.option('Spatial Expression')) {
      measuredPanel(c)
        .then((panel) => {
          if (!panel.length || state !== c) return;
          const desired = input.value.trim() || c.gene;
          const row = panel.find((a) => a.some((x) => x.toLowerCase() === desired.toLowerCase()));
          const current =
            row?.[0] || (!new URL(location.href).searchParams.has('gene') && !selections.length &&
              ['Krt14', 'KRT14'].includes(desired) ? panel[0][0] : desired);
          const select = document.createElement('select');
          select.className = 'sx-panel';
          select.setAttribute('aria-label', 'Measured gene');
          select.innerHTML =
            (row || current === panel[0][0]
              ? ''
              : '<option value="' + esc(desired) + '">' + E(desired) + ' (unavailable)</option>') +
            panel.map((a) => '<option value="' + esc(a[0]) + '">' + E(a[0]) + '</option>').join('');
          select.value = current;
          const owner = input.parentElement;
          input.before(select);
          const toggle = document.createElement('button');
          toggle.textContent = 'Search';
          toggle.className = 'sx-find';
          toggle.setAttribute('aria-label', 'Search measured genes and aliases');
          input.hidden = true;
          owner.after(toggle);
          toggle.onclick = () => {
            input.hidden = !input.hidden;
            select.hidden = !input.hidden;
            toggle.textContent = input.hidden ? 'Search' : 'List';
            if (!input.hidden) input.focus();
          };
          select.onchange = () => change(select.value);
          input.addEventListener('change', () => {
            const alias = input.value.trim().toLowerCase();
            select.value = panel.find((a) => a.some((x) => x.toLowerCase() === alias))?.[0] || '';
          });
          if (!row && current !== desired) change(current);
        })
        .catch(() => {});
    }
    render(c.gene);
  }
  const showAt = (root, fn) => activate(root, (id) => fn(id).catch((e) => problem(root, e)));
  function strata(box, all, draw) {
    const groups = unique(all.map((r) => [r.donor, r.condition].filter(Boolean).join(' · ')));
    if (groups.length === 1) {
      draw(box, all);
      return;
    }
    box.innerHTML =
      '<div class="sx-inline"><label>Donor and condition<select>' +
      opts(groups) +
      '</select></label></div><div data-group></div>';
    const change = () =>
      draw(
        $(box, '[data-group]'),
        all.filter((r) => [r.donor, r.condition].filter(Boolean).join(' · ') === $(box, 'select').value),
      );
    $(box, 'select').onchange = change;
    change();
  }
  async function compositionPair(c, host, pair, m) {
    const result = await once(c, 'composition', () => api(c, {view:'composition'}));
    if (c.ctrl.signal.aborted || !host.isConnected) return;
    const source = result.sources?.[0], model = c.meta.composition;
    if (!source || result.composition?.matrix_sha256 !== model.matrix_sha256 ||
        result.composition_revision !== model.revision || source.rows.length !== model.supported ||
        m.composition_revision !== model.revision || source.scale !== model.scale)
      throw Error('Composition versions differ. Reload the sample.');
    const grid = cellMap(m);
    if (!grid || grid.ids.length !== model.rows) throw Error('Unexpected composition axis.');
    const lookup = new Map(source.rows.map(r => [r[0],r]));
    if (grid.ids.filter(i => lookup.has(i)).length !== source.rows.length) throw Error('Composition IDs differ.');
    const names = [...new Set([pair.a,pair.b])];
    const selector = document.createElement('select');
    selector.setAttribute('aria-label','Show signal for this feature');
    names.forEach(n => selector.add(new Option(n,n)));
    const panel = document.createElement('div');
    host.replaceChildren(selector,panel);
    function render() {
      const name=selector.value, col=source.lineages.indexOf(name);
      if (col<0) throw Error('No matching signal for this pair.');
      const values=grid.ids.map(i=>lookup.get(i)?.[4+col] ?? null);
      const scale=window.STMeasure.scale(values);
      tissue(panel,grid,{scale,titleScale:name,
        color:i=>scale.color(values[i]),note:i=>name+' · '+fmt(values[i]),
        legend:E(source.valueUnit)+'. Grey indicates unavailable estimates. The map includes supported units without an edge.'});
    }
    selector.onchange=render;
    render();
  }
  async function neighborhood(c, box, o) {
    const all = await rows(c, o);
    if (!all.length) {
      box.innerHTML = help('The archived screen contains no eligible neighborhood pairs.');
      return;
    }
    strata(box, all, (host, group) => {
      const first = group[0],
        spot = 'edge_end_pearson_r' in first;
      const pairs = group
        .map((r) => ({
          a: r.type_a || r.lineage_a || r.marker_group_a,
          b: r.type_b || r.lineage_b || r.marker_group_b,
          v: num(r.edge_end_pearson_r ?? r.z_score ?? r.z),
          edges: r.obs ?? r.edges_ab ?? (!spot ? r.edges : undefined),
          r,
        }))
        .sort((a, b) => (b.v ?? -Infinity) - (a.v ?? -Infinity));
      const names = unique(pairs.flatMap((p) => [p.a, p.b])),
        max = spot ? 1 : Math.max(1, ...pairs.map((p) => Math.abs(p.v))),
        metric = spot ? (c.meta.composition?.kind === 'rna' ? 'Adjacent RNA contribution (Pearson r)' : 'Adjacent abundance (Pearson r)') : 'Neighborhood enrichment z score',
        hint = first.undirected_edges || first.all_edges || (first.distance_cap_um && first.edges);
      const n = names.length,
        sz = Math.min(80, Math.max(24, 305 / n)),
        h = Math.max(360, sz * n + 116),
        w = Math.max(520, 235 + sz * n);
      let mat = '',
        bars = '',
        start = 0;
      names.forEach((name, i) => {
        const z = 140 + (i + 0.15) * sz;
        mat +=
          text(z, 80, short(name, 16), 'transform="rotate(-33 ' + z + ' 80)"') +
          text(134, 90 + (i + 0.55) * sz, short(name, 20), 'text-anchor="end"');
      });
      pairs.forEach((p, i) => {
        if (p.v == null) return;
        const title = p.a + ' – ' + p.b + ' · ' + fmt(p.v);
        for (const [a, b] of p.a === p.b
          ? [[p.a, p.b]]
          : [
              [p.a, p.b],
              [p.b, p.a],
            ]) {
          const x = 140 + names.indexOf(b) * sz,
            y = 90 + names.indexOf(a) * sz;
          mat += hit(
            i,
            title,
            rect(x, y, sz - 2, sz - 2, diverge(p.v / max)) +
              (sz >= 28
                ? text(
                    x + sz / 2,
                    y + sz / 2 + 3,
                    p.v.toFixed(2),
                    'text-anchor="middle" font-size="' + Math.min(12, sz * 0.29) + '"',
                  )
                : ''),
          );
        }
      });
      const ranked = pairs.map((p, i) => ({ ...p, i })).filter((p) => p.v !== null);
      host.innerHTML =
        detail(
          'Methodology',
          help(
            'The two orientations of each undirected pair share the same recorded value. Blank cells have no estimate. Select a cell or bar to inspect the measured sample.',
          ),
        ) +
        '<div class="sx-inline">' +
        (first.distance_cap_um ? 'Distance cap ' + E(first.distance_cap_um) + ' µm · ' : '') +
        E(hint ? Number(hint).toLocaleString() + ' undirected edges · ' : '') +
        (c.meta.composition ? E(c.meta.composition.graph_rule) : 'Archived neighborhood graph') + '</div>' +
        grid(
          '<h3>' +
            (spot ? (c.meta.composition?.kind === 'rna' ? 'RNA Contribution Association' : 'Abundance Association') : 'Enrichment Heatmap') +
            '</h3>' +
            svg(w, h, mat, 420) +
            '<div class="sx-key sx-centered">−' +
            fmt(max) +
            '<i class="sx-scale sx-diverging"></i>+' +
            fmt(max) +
            ' · ' +
            metric +
            '</div>',
          '<h3>' +
            (spot ? (c.meta.composition?.kind === 'rna' ? 'Ranked RNA Contribution Pairs' : 'Ranked Cell-type Abundance Pairs') : 'Ranked Cell Pairs · Homo + Hetero') +
            '</h3><div data-bars></div>',
          'sx-pairs',
        ) +
        '<div data-view>' +
        help('Select a heatmap cell or ranked pair to display the spatial map.') +
        '</div>';
      function rank() {
        const page = ranked.slice(start, start + 10);
        bars = rect(425, 20, 1, 330, '#aaa');
        page.forEach((p, j) => {
          const y = 23 + 32 * j,
            length = (p.v / max) * 155;
          bars += hit(
            p.i,
            p.a + ' – ' + p.b + ' · ' + fmt(p.v),
            rect(0, y, 595, 30, 'transparent') +
              text(255, y + 18, short(p.a, 19) + ' – ' + short(p.b, 19), 'text-anchor="end"') +
              rect(426 + Math.min(0, length), y, Math.max(0.5, Math.abs(length)), 24, diverge(p.v / max)),
          );
        });
        $(host, '[data-bars]').innerHTML =
          svg(
            610,
            415,
            bars +
              text(264, 370, '−' + fmt(max)) +
              text(425, 370, '0') +
              text(568, 370, '+' + fmt(max)) +
              text(425, 397, metric, 'text-anchor="middle"'),
            440,
          ) +
          (ranked.length > 10
            ? '<div class="sx-choice"><button data-prev>Previous</button>' +
              (start + 1) +
              '–' +
              (start + page.length) +
              ' of ' +
              ranked.length +
              '<button data-next>Next</button></div>'
            : '');
        if (ranked.length > 10) {
          $(host, '[data-prev]').disabled = !start;
          $(host, '[data-next]').disabled = start + 10 >= ranked.length;
          $(host, '[data-prev]').onclick = () => {
            start -= 10;
            rank();
          };
          $(host, '[data-next]').onclick = () => {
            start += 10;
            rank();
          };
        }
      }
      rank();
      const viewer = $(host, '[data-view]');
      let version = 0;
      showAt($(host, '.sx-grid'), async (i) => {
        const p = pairs[i],
          turn = ++version;
        viewer.innerHTML =
          '<h3>Spatial Neighbor Viewer · ' +
          E(p.a) +
          ' – ' +
          E(p.b) +
          '</h3>' +
          help(metric + ' ' + fmt(p.v) + (p.edges != null ? ' · ' + fmt(p.edges) + ' observed edges' : '')) +
          '<div data-spots>Opening map…</div>' +
          detail('Pair statistics', table(Object.keys(p.r), [Object.values(p.r)]));
        const m = await map(c);
        if (turn !== version) return;
        const target = $(viewer, '[data-spots]');
        if (spot && c.meta.composition) {
          try { await compositionPair(c,target,p,m); }
          catch (error) { if (turn === version && !c.ctrl.signal.aborted) problem(target,error); }
          if (turn !== version) return;
        } else pairMap(target, m, p);
        viewer.append(
          document.createTextNode(
            'The map shows sample context. The statistic uses supported adjacent pairs.' +
              (first.donor ? ' The map shows sample context across donors.' : ''),
          ),
        );
        viewer.scrollIntoView({ block: 'nearest' });
      });
    });
  }
  async function cci(c, box, o) {
    const all = await rows(c, o);
    if (!all.length || o.status === 'screened_zero') {
      box.innerHTML = help('The screen was run. No eligible interactions were retained.' +
        (all.length ? ' The ' + all.length + ' tested ligand–receptor pairs remain available in the full table.' : ''));
      return;
    }
    const unit = c.feature('Spatial CCI')?.observation_unit;
    const networkTitle = window.STScopeData?.[c.ds]?.grid ? '32 µm Grid Candidate Network' : {
      spot: 'Spot-level Candidate Network',
      cell: 'Cell-level Candidate Network',
      bin: 'Bin-level Candidate Network',
      'segmented Stereo-seq cell-bin': 'Cell-bin Candidate Network',
    }[unit] || 'Candidate Interaction Network';
    strata(box, all, (host, group) => {
      const scored = 'score' in group[0],
        pairs = group
          .map((r) => ({
            a: r.sender_label || 'All units',
            b: r.receiver_label || 'All units',
            lr: r.ligand + '–' + r.receptor,
            count: num(r.candidate_pairs ?? r.candidate_directed_edges),
            v: num(scored ? r.score : r.candidate_directed_edges),
            r,
          }))
          .filter((r) => r.v != null);
      if (!pairs.length) {
        host.innerHTML = help('No measured interactions in this group.');
        return;
      }
      const edges = [],
        by = new Map();
      for (const p of pairs) {
        const name = p.a + ' → ' + p.b;
        if (!by.has(name)) {
          by.set(name, edges.length);
          edges.push({ a: p.a, b: p.b, name, sum: 0 });
        }
        p.edge = by.get(name);
        edges[p.edge].sum += p.v;
      }
      const names = unique(edges.flatMap((p) => [p.a, p.b])),
        [lo, hi] = span(edges.map((p) => p.sum)),
        [min, max] = span(pairs.map((p) => p.v)),
        [low, high] = span(pairs.map((p) => p.count));
      const labelScore = scored ? 'Co-detection Score' : 'Candidate Count';
      let edge = null,
        chosen = null,
        col = 0,
        row = 0,
        turn = 0;
      host.innerHTML =
        detail(
          'Shared data &amp; candidate rules',
          help(
            'Directions follow the archived sender and receiver groups. Each edge sums the displayed group’s archived ligand–receptor ' +
              (scored ? 'scores' : 'candidate counts') +
              ' across all matrix pages. Blank combinations have no reported estimate. Candidate co-detection does not establish signaling. A single spot group has no cell-type direction assignment.',
          ),
          'sx-note',
        ) +
        '<button data-reset-all>Reset / Show All</button>' +
        grid(
          '<h3>' +
            networkTitle +
            '</h3><div data-net></div>',
          '<h3>LR Interaction Matrix</h3><div data-dots></div>',
        ) +
        '<div data-view></div>';
      const net = $(host, '[data-net]'),
        dots = $(host, '[data-dots]'),
        viewer = $(host, '[data-view]');
      function network() {
        const xy = names.map((_, i) => [
          245 + (names.length === 1 ? 0 : 137 * Math.sin((i * 2 * Math.PI) / names.length)),
          215 - (names.length === 1 ? 0 : 137 * Math.cos((i * 2 * Math.PI) / names.length)),
        ]);
        let s =
          '<defs><marker id="sx-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0L10 5L0 10L2 5Z" fill="#286090"/></marker></defs>';
        edges.forEach((p, j) => {
          const [a, b] = xy[names.indexOf(p.a)],
            [x, y] = xy[names.indexOf(p.b)],
            d = Math.hypot(x - a, y - b),
            t = fraction(p.sum, lo, hi),
            v = d ? (x - a) / d : 0,
            w = d ? (y - b) / d : 0;
          const path = d
            ? 'M' +
              (a + 22 * v - 6 * w) +
              ' ' +
              (b + 22 * w + 6 * v) +
              ' Q' +
              ((a + x) / 2 - 32 * w) +
              ' ' +
              ((b + y) / 2 + 32 * v) +
              ' ' +
              (x - 23 * v - 6 * w) +
              ' ' +
              (y - 23 * w + 6 * v)
            : 'M' +
              (a - 16) +
              ' ' +
              (b - 13) +
              ' C' +
              (a - 85) +
              ' ' +
              (b - 87) +
              ' ' +
              (a + 80) +
              ' ' +
              (b - 87) +
              ' ' +
              (a + 16) +
              ' ' +
              (b - 13);
          s += hit(
            j,
            p.name + ' · ' + fmt(p.sum),
            '<path d="' +
              path +
              '" stroke="transparent" stroke-width="14" fill="none"/><path d="' +
              path +
              '" fill="none" marker-end="url(#sx-arrow)" stroke="' +
              blend([164, 201, 233], [24, 82, 141], t) +
              '" stroke-width="' +
              (2 + 7 * t) +
              '" opacity="' +
              (edge == null || edge === j ? 1 : 0.13) +
              '"/>',
          );
        });
        names.forEach((v, i) => {
          const [x, y] = xy[i];
          s +=
            '<g><title>' +
            E(v) +
            '</title>' +
            circle(x, y, 18, hue(i)) +
            text(x, y + 34, short(v, 17), 'paint-order="stroke" stroke="white" stroke-width="3" text-anchor="middle"') +
            '</g>';
        });
        net.innerHTML =
          (names.length === 1
            ? svg(490, 240, s, 335).replace('0 0 490 240', '0 82 490 240')
            : svg(490, 430, s, 335)) +
          '<div class="sx-key">' +
          (lo === hi
            ? key('Aggregate ' + fmt(lo), '#5489bb')
            : ['Low', 'Medium', 'High']
                .map((v, i) =>
                  key(v + ' ' + fmt(lo + ((hi - lo) * i) / 2), blend([164, 201, 233], [24, 82, 141], i / 2)),
                )
                .join('')) +
          '</div>' +
          help(
            (names.length === 1
              ? 'The source provides one pooled group. Its loop summarizes all recorded pairs and does not imply self-signaling. '
              : '') +
              'Edge width follows the sum of archived ' +
              (scored ? 'scores' : 'counts') +
              ' for each direction. Select an arrow to filter the matrix.',
          );
        activate(net, (id) => {
          edge = +id;
          chosen = null;
          col = row = 0;
          draw();
        });
      }
      function matrix() {
        const items = pairs.filter((p) => edge == null || p.edge === edge),
          columns = unique(items.map((p) => p.lr)),
          lines = unique(items.map((p) => p.edge)),
          xs = columns.slice(col, col + 4),
          ys = lines.slice(row, row + 12),
          width = 365 / xs.length;
        let s = '';
        xs.forEach(
          (v, i) =>
            (s += text(
              205 + width * (i + 0.5),
              25,
              short(v, Math.floor(width / 6)),
              'text-anchor="middle" font-size="11"',
            )),
        );
        ys.forEach((j, i) => {
          s += text(193, 57 + i * 32, short(edges[j].name, 31), 'text-anchor="end" font-size="11"');
          xs.forEach((_, k) => (s += rect(205 + width * k, 39 + i * 32, width - 1, 31, '#f2f4f6')));
        });
        for (const p of items) {
          const a = xs.indexOf(p.lr),
            b = ys.indexOf(p.edge);
          if (a < 0 || b < 0) continue;
          s += hit(
            pairs.indexOf(p),
            edges[p.edge].name +
              ' · ' +
              p.lr +
              ' · ' +
              labelScore +
              ' ' +
              fmt(p.v) +
              ' · ' +
              fmt(p.count) +
              ' candidate pairs',
            circle(
              205 + width * (a + 0.5),
              55 + 32 * b,
              2.5 + 8.5 * Math.sqrt(fraction(p.count, low, high)),
              scoreColor(fraction(p.v, min, max)),
            ),
          );
        }
        const pager = (label, n, at, size) =>
          n > size
            ? '<div class="sx-choice"><button data-step="-' +
              size +
              '" data-for="' +
              label +
              '" ' +
              (!at ? 'disabled' : '') +
              '>Previous</button>' +
              label +
              ' ' +
              (at + 1) +
              '–' +
              Math.min(n, at + size) +
              ' of ' +
              n +
              '<button data-step="' +
              size +
              '" data-for="' +
              label +
              '" ' +
              (at + size >= n ? 'disabled' : '') +
              '>Next</button></div>'
            : '';
        dots.innerHTML =
          svg(590, 65 + 32 * ys.length, s, 480) +
          '<div class="sx-key">' +
          labelScore +
          ' <i class="sx-scale sx-score"></i>' +
          fmt(min) +
          ' → ' +
          fmt(max) +
          '</div><div class="sx-key">Candidate Count ' +
          [0, 0.5, 1]
            .map(
              (t) =>
                '<i class="sx-dot sx-size-' + (2 * t) + '"></i>' +
                fmt(Math.round(low + t * (high - low))),
            )
            .join('') +
          '</div>' +
          help(
            'Color shows the archived ' +
              (scored ? 'score' : 'count') +
              '. Dot diameter follows candidate count. Select a dot to inspect its spatial context.',
          ) +
          pager('Ligands', columns.length, col, 4) +
          pager('Directions', lines.length, row, 12) +
          '<label>Find LR pair <select data-lr><option value="">Select a pair</option>' +
          opts(columns) +
          '</select></label>';
        for (const b of dots.querySelectorAll('[data-step]'))
          b.onclick = () => {
            if (b.dataset.for === 'Ligands') col += +b.dataset.step;
            else row += +b.dataset.step;
            matrix();
          };
        $(dots, '[data-lr]').onchange = (e) => {
          const lr = e.target.value;
          if (!lr) return;
          col = Math.floor(columns.indexOf(lr) / 4) * 4;
          row = Math.floor(lines.indexOf(items.find((p) => p.lr === lr).edge) / 12) * 12;
          matrix();
          $(dots, '[data-lr]').value = lr;
        };
        activate(dots, (id) => {
          chosen = pairs[id];
          edge = chosen.edge;
          col =
            Math.floor(unique(pairs.filter((p) => p.edge === edge).map((p) => p.lr)).indexOf(chosen.lr) / 4) * 4;
          row = 0;
          draw();
        });
      }
      async function view() {
        const n = ++turn,
          p = chosen;
        if (edge == null) {
          viewer.innerHTML = help('Select a network direction or LR dot to open the spatial viewer.');
          return;
        }
        const pair = edges[edge];
        viewer.innerHTML =
          '<h3>Interactive Spatial CCI Viewer · ' +
          E(pair.name) +
          (p ? ' · ' + E(p.lr) : '') +
          '</h3><button data-clear ' +
          (!p ? 'disabled' : '') +
          '>Clear LR Selection</button><div data-map>Opening observations…</div>' +
          help(
            'The viewer shows measured expression or annotation context. Individual candidate edge endpoints are unavailable.' +
              (group[0].donor ? ' Tissue context includes the full sample across donors.' : ''),
          ) +
          (p ? detail('Interaction statistics', table(Object.keys(p.r), [Object.values(p.r)])) : '');
        $(viewer, '[data-clear]').onclick = () => {
          chosen = null;
          draw();
        };
        const m = await map(c),
          genes = p ? [p.r.ligand, p.r.receptor] : [],
          v = await Promise.all(genes.map((g) => values(c, g).catch(() => null)));
        if (n !== turn) return;
        const host = $(viewer, '[data-map]');
        if (p) {
          if (v.some((d) => !d)) {
            host.textContent = 'A measured expression vector is unavailable for this pair.';
            return;
          }
          tissue(host, m, {
            color: (i) =>
              v[0][i] == null || v[1][i] == null
                ? null
                : v[0][i] > 0
                  ? v[1][i] > 0
                    ? hue(2)
                    : hue(0)
                  : v[1][i] > 0
                    ? hue(3)
                    : null,
            detected: (i) => v[0][i] > 0 && v[1][i] > 0,
            note: (i) => genes.map((g, j) => g + ' ' + fmt(v[j][i])).join(' · '),
            legend:
              key(genes[0] + ' only', hue(0)) +
              key(genes[1] + ' only', hue(3)) +
              key('Both detected', hue(2)) +
              key('Neither or missing', '#d9dee4') +
              (m.layers?.cell?.axis
                ? '<span>Measured expression across ' + m.ids.length.toLocaleString() +
                  ' native bins. The pooled graph has a different resolution.</span>'
                : ''),
          });
        } else pairMap(host, m, pair);
        viewer.scrollIntoView({ block: 'nearest' });
      }
      function draw() {
        network();
        matrix();
        view().catch((e) => problem(viewer, e));
      }
      $(host, '[data-reset-all]').onclick = () => {
        edge = chosen = null;
        col = row = 0;
        draw();
      };
      draw();
    });
  }
  async function gradients(c, box) {
    const f = c.feature('Spatial Gradients'),
      set = c.meta.options.filter((o) => o.feature === f.feature),
      m = sourceLabels(await map(c));
    const named = (t) => set.find((o) => o.title === t),
      blocks = set.filter((o) => o.title.endsWith(' · Gene profile')).map((o) => o.title.split(' · ')[0]);
    let prefix = '',
      version = 0;
    box.innerHTML =
      detail(
        '<strong>Spatial Reference / Methodology</strong> · ' + E(c.ds),
        '<p>' +
          E(f.method) +
          '</p>' +
          table(
            ['Reference', 'Recorded value'],
            [
              ['Reference Type', f.result_detail?.replaceAll('_', ' ') || f.method],
              ['Reference Boundary / Axis', f.analysis_denominator],
              ['Direction', f.limitations],
              ['Distance Unit', 'Native coordinates (' + m.unit + ') or the recorded dimensionless axis'],
              ['Method', f.method],
              ['Validation Status', f.status?.replaceAll('_', ' ')],
            ],
          ) +
          help(
            'Each axis follows the archived section or component. Distances and directions may differ across sections. Choose a tissue region to inspect its distribution along the recorded axis. No anatomical boundary is inferred from the orientation of the map.',
          ),
        'sx-note sx-ref',
        true,
      ) +
      '<div class="sx-inline"><label>Analysis Target <select data-target><option>Gene Expression</option><option>' + (c.meta.composition?.kind === 'rna' ? 'RNA Contribution' : c.meta.composition?.kind === 'cell' ? 'Cell Label Frequency' : 'Cell-type Abundance') + '</option></select></label>' +
      (blocks.length ? '<label>Component<select data-block>' + opts(blocks) + '</select></label>' : '') +
      '</div>' +
      detail(
        'Methodology',
        help(
          'Region composition counts exact observation matches between the archived axis and spatial annotations. The heatmap and curve use archived profiles for the indicated component. Choosing a region highlights the bins it occupies. Unmeasured bins remain blank.',
        ),
      ) +
      '<div data-body></div>';
    const body = $(box, '[data-body]'),
      target = $(box, '[data-target]'),
      component = $(box, '[data-block]');
    async function load() {
      const ticket = ++version;
      body.textContent = 'Opening spatial reference…';
      prefix = component ? component.value + ' · ' : '';
      const profile = named(prefix + (component ? 'Gene profile' : 'Spatial Gradients')),
        axis = named(prefix + 'Axis') || named('Axis subset'),
        types = named(prefix + 'Cell types') || set.find(o => o.title === 'Composition');
      const [positions, cell] = await Promise.all([rows(c, axis), rows(c, types)]);
      if (ticket !== version) return;
      target.options[1].disabled = !cell.length;
      if (!cell.length && c.meta.composition?.gradient_note) {
        target.title = c.meta.composition.gradient_note;
      } else target.removeAttribute('title');
      if (!cell.length) target.selectedIndex = 0;
      const b = (r) => num(r.bin_index ?? r.bin),
        byId = new Map(m.ids.map((id, i) => [String(id), i])),
        index = new Map();
      if (byId.size !== m.ids.length) throw Error('Ambiguous map IDs prevent gradient alignment.');
      const comps = unique(positions.map((r) => r.block).filter(Boolean));
      if (comps.length && !component) {
        const holder = document.createElement('label');
        holder.innerHTML = 'Component <select>' + opts(comps) + '</select>';
        target.parentElement.after(holder);
        const sel = $(holder, 'select');
        sel.onchange = () => stage(sel.value);
        stage(sel.value);
      } else stage(component?.value || '');
      function stage(block) {
        const selected = positions.filter((r) => !r.block || r.block === block);
        index.clear();
        for (const r of selected) {
          const i = byId.get(String(r.obs_id));
          if (i != null && b(r) != null) {
            if (index.has(i)) throw Error('Multiple gradient bins match one observation.');
            index.set(i, b(r));
          }
        }
        const group = (i) => label(m, i, 'domain') || 'Unassigned';
        const names = unique(m.ids.map((_, i) => group(i))),
          color = (name) =>
            ['#d38086', '#60b1ca', '#56a98c', '#a58bc5'][names.indexOf(name)] || hue(names.indexOf(name)),
          counts = new Map(),
          byBin = new Map();
        for (let i = 0; i < m.ids.length; i++) {
          const name = group(i);
          counts.set(name, (counts.get(name) || 0) + 1);
          if (index.has(i)) {
            const j = index.get(i);
            if (!byBin.has(j)) byBin.set(j, new Map());
            const one = byBin.get(j);
            one.set(name, (one.get(name) || 0) + 1);
          }
        }
        const bins = [...byBin.keys()].sort((a, b) => a - b);
        let region = null,
          serial = 0,
          chosen = '',
          order = 'Peak position',
          focus = null;
        body.innerHTML =
          '<h3>1. Tissue regions &amp; spatial reference</h3>' +
          grid(
            '<h4>Region Annotation Map</h4><div data-region-map></div>' +
              help('Measured coordinates colored by the recorded domain. Select a point or a region below.'),
            '<h4>Region Composition Along Spatial Axis</h4><div data-composition></div>',
            'sx-even',
          ) +
          '<div class="sx-legend">' +
          names
            .map(
              (n, j) =>
                '<button data-region="' +
                j +
                '">' +
                E(n) +
                ' · ' +
                counts.get(n).toLocaleString() +
                '</button>',
            )
            .join('') +
          '<button data-clear>Clear selection</button></div><div data-heat></div>' +
          detail('Spatial reference &amp; visualization provenance', info(f)) +
          detail(
            'Precomputed / On-demand / Required Data',
            help(
              'Archived bin means and annotations supply the profiles. Spatial expression comes directly from the source matrix. The archive does not supply a region-specific model or uncertainty bands for every profile.',
            ),
          );
        for (const button of body.querySelectorAll('button[data-region]'))
          button.style.setProperty('--group', color(names[Number(button.dataset.region)]));
        const chart = $(body, '[data-composition]'),
          panel = $(body, '[data-heat]');
        const tissueMap = tissue($(body, '[data-region-map]'), m, {
          color: (i) => (region && group(i) !== region ? '#e4e7eb' : color(group(i))),
          note: (i) => group(i) + (index.has(i) ? ' · bin ' + index.get(i) : ''),
          clicked: (i) => select(group(i)),
          legend: '',
        });
        function composition() {
          if (!bins.length) {
            chart.innerHTML = help(
              'This archive provides binned profiles without an observation-to-bin join. Region composition cannot be recovered. Select a region to inspect the available section profile.',
            );
            return;
          }
          let s = '',
            width = 443 / bins.length;
          for (let t = 0; t <= 4; t++) s += text(47, 328 - t * 75, t * 25 + '%', 'text-anchor="end"');
          bins.forEach((j, i) => {
            const row = byBin.get(j),
              total = [...row.values()].reduce((a, b) => a + b, 0);
            let y = 324;
            for (const [name, n] of row) {
              const h = (300 * n) / total;
              y -= h;
              s += hit(
                names.indexOf(name),
                name + ' · bin ' + j + ' · ' + n + '/' + total,
                rect(
                  53 + i * width,
                  y,
                  Math.max(0.2, width - 0.5),
                  h,
                  region && name !== region ? '#e4e7eb' : color(name),
                ),
              );
            }
            if (i % Math.ceil(bins.length / 10) === 0)
              s += text(53 + (i + 0.5) * width, 343, j, 'text-anchor="middle"');
          });
          chart.innerHTML =
            svg(515, 392, s + text(264, 370, 'Archived spatial bin', 'text-anchor="middle"'), 345) +
            help(
              'Within-bin fractions across ' +
                index.size.toLocaleString() +
                ' matched positions on this axis. Region counts below refer to the whole sample.',
            );
          activate(chart, (id) => select(names[+id]));
        }
        composition();
        function select(name) {
          region = name;
          serial++;
          focus = null;
          chosen = '';
          panel.replaceChildren();
          tissueMap.draw();
          composition();
          for (const btn of body.querySelectorAll('[data-region]'))
            btn.setAttribute('aria-pressed', String(names[+btn.dataset.region] === name));
          if (name) heatmap().catch((e) => problem(panel, e));
        }
        for (const btn of body.querySelectorAll('[data-region]'))
          btn.onclick = () => select(names[+btn.dataset.region]);
        $(body, '[data-clear]').onclick = () => select(null);
        target.onchange = () => select(region || names[0]);
        async function heatmap() {
          const seq = ++serial,
            isCell = target.selectedIndex === 1,
            // HD cell profiles aggregate pooled grids by median native-bin
            // position. The native axis table has no grid-to-bin join.
            pooled = isCell && !!m.layers?.cell?.axis,
            linked = !pooled && index.size > 0,
            series = new Map();
          panel.innerHTML =
            '<h3>2. ' +
            (isCell ? target.options[1].text : 'Multi-gene') +
            ' Gradient Heatmap · ' +
            E(pooled ? block || 'Pooled grids' : region) +
            '</h3>' +
            help(
              'Profiles show the archived ' +
                (block ? E(block) : 'section') +
                ' means. ' +
                (pooled
                  ? 'Pooled profiles use complete units within one gradient bin. Native regions do not filter these means.'
                  : linked ? 'The strip marks bins containing ' + E(region) + '.'
                    : 'Observation-to-bin membership is unavailable.'),
            ) +
            '<div class="sx-tools">' +
            (isCell ? '' : '<label>Add measured gene<input type="search"></label>') +
            '<label>' +
            (isCell ? 'Cell-type' : 'Gene') +
            ' order<select data-order>' +
            opts(['Peak position', 'Name', 'End-to-start change'], order) +
            '</select></label></div><p data-status></p><div data-matrix></div><div data-profile></div>';
          const matrix = $(panel, '[data-matrix]'),
            detailBox = $(panel, '[data-profile]'),
            status = $(panel, '[data-status]');
          function add(name, bin, val, x = bin, support) {
            if (!series.has(name)) series.set(name, new Map());
            series.get(name).set(bin, { v: num(val), x: num(x), n: num(support) });
          }
          const countNote = d => d?.n == null ? '' : ' · n = ' + d.n.toLocaleString() + (pooled ? ' grids' : '');
          function show() {
            if (!series.size) return;
            const bs = unique([...series.values()].flatMap((row) => [...row.keys()])).sort((a, b) => a - b);
            const peak = (r) =>
              [...r].filter(([, d]) => d.v != null).sort((a, b) => b[1].v - a[1].v)[0]?.[0] ?? Infinity;
            const delta = (r) => {
              const a = [...r.values()].filter((d) => d.v != null);
              return a.length ? a.at(-1).v - a[0].v : 0;
            };
            const ns = [...series.keys()].sort((a, b) =>
              order === 'Name'
                ? a.localeCompare(b)
                : order === 'Peak position'
                  ? peak(series.get(a)) - peak(series.get(b))
                  : delta(series.get(b)) - delta(series.get(a)),
            );
            let s = '',
              width = 710 / bs.length;
            bs.forEach((j, i) => {
              if (linked)
                s += rect(220 + i * width, 8, width - 1, 9, byBin.get(j)?.has(region) ? color(region) : '#eee');
              if (i % Math.ceil(bs.length / 16) === 0)
                s += text(220 + (i + 0.5) * width, 32, j, 'text-anchor="middle"');
            });
            ns.forEach((name, j) => {
              const row = series.get(name),
                [lo, hi] = span([...row.values()].map((d) => d.v));
              let marks = text(210, 55 + j * 26, short(name, 30), 'text-anchor="end"');
              bs.forEach((k, i) => {
                const v = row.get(k)?.v;
                marks +=
                  '<g><title>' +
                  E(name) +
                  ' · bin ' +
                  k +
                  ' · ' +
                  fmt(v) + countNote(row.get(k)) +
                  '</title>' +
                  rect(
                    220 + i * width,
                    39 + j * 26,
                    width - 1,
                    24,
                    v == null ? '#eceff1' : blend([255, 248, 245], [180, 40, 57], fraction(v, lo, hi)),
                  ) +
                  '</g>';
              });
              s += hit(j, name, marks);
            });
            matrix.innerHTML =
              svg(960, 55 + 26 * ns.length, s, 620) +
              help(
                'Row-scaled means · pale to dark red indicates lower to higher values. Gray is missing. Select a row for its map and curve.',
              );
            activate(matrix, (id) => showCurve(ns[+id]).catch((e) => problem(detailBox, e)));
          }
          $(panel, '[data-order]').onchange = (e) => {
            order = e.target.value;
            show();
          };
          async function showCurve(name) {
            chosen = name;
            focus = null;
            const row = series.get(name),
              data = [...row].sort((a, b) => a[1].x - b[1].x),
              [x0, x1] = span(data.map(([, d]) => d.x)),
              [lo, hi] = span(data.map(([, d]) => d.v));
            detailBox.innerHTML =
              '<h3>3. ' +
              E(name) +
              ' · ' +
              E(pooled ? block || 'Pooled grids' : region) +
              '</h3>' +
              grid(
                '<h4>' +
                  (isCell ? 'Spatial Cell-type Map' : 'Spatial Expression Map') +
                  '</h4><div data-locations>Opening map…</div>',
                '<h4>' + (isCell ? target.options[1].text : 'Expression') + ' Gradient Curve</h4><div data-curve></div>',
                'sx-even',
              );
            const curve = $(detailBox, '[data-curve]'),
              loc = $(detailBox, '[data-locations]');
            if (!Number.isFinite(lo)) {
              curve.textContent = loc.textContent = 'This profile has no measured bins.';
              return;
            }
            let canvas;
            function drawCurve() {
              let s = '<path d="M64 32V322H514" fill="none" stroke="#777"/>',
                points = '', prev, prevBin;
              for (let i = 0; i <= 4; i++)
                s +=
                  text(59, 325 - i * 69, fmt(lo + ((hi - lo) * i) / 4), 'text-anchor="end"') +
                  text(72 + i * 108, 342, fmt(x0 + ((x1 - x0) * i) / 4), 'text-anchor="middle"');
              for (const [j, d] of data) {
                if (d.v == null || d.x == null) {
                  prev = null;
                  continue;
                }
                const x = 72 + 432 * fraction(d.x, x0, x1),
                  y = 322 - 276 * fraction(d.v, lo, hi);
                if (prev && j === prevBin + 1)
                  s +=
                    '<path pointer-events="none" d="M' +
                    prev +
                    ' L' +
                    x +
                    ' ' +
                    y +
                    '" fill="none" stroke="' +
                    color(region) +
                    '" stroke-width="2"/>';
                points += hit(
                  j,
                  'Bin ' + j + ' · ' + fmt(d.v) + countNote(d),
                  circle(x, y, 8, 'transparent') +
                    circle(x, y, focus === j ? 7 : 4, focus === j ? '#151515' : color(region)),
                );
                prev = x + ' ' + y;
                prevBin = j;
              }
              curve.innerHTML =
                svg(
                  550,
                  386,
                  s + points +
                    text(
                      285,
                      371,
                      isCell ? 'Archived bin' : 'Archived bin center or index',
                      'text-anchor="middle"',
                    ),
                  325,
                ) +
                help(
                  (isCell ? E(cell[0]?.metric || 'Recorded fraction or mean') : 'Archived expression mean') +
                    ' · ' +
                    (focus == null
                      ? (linked ? 'Select a bin to highlight matching observations.' : 'Select a bin to inspect its value.')
                      : 'Bin ' + focus + ' · ' + fmt(row.get(focus)?.v) + countNote(row.get(focus)) + '. Select again to clear.'),
                );
              activate(curve, (id) => {
                focus = focus === +id ? null : +id;
                drawCurve();
                canvas?.draw();
              });
            }
            drawCurve();
            if (pooled) {
              const grid = cellMap(m);
              if (!grid.layers.cell.labels.includes(name)) {
                loc.textContent = 'No matching grid label is available. The curve shows the archived bin means.';
                return;
              }
              tissue(loc, grid, {
                color: i => label(grid, i) === name ? hue(0) : null,
                note: i => label(grid, i),
                legend: key(name, hue(0)) + 'Recorded labels across the full grid. Contributing grids per bin are not identified.',
              });
              return;
            }
            const layer = isCell && onAxis(m, 'cell')?.labels.includes(name) && 'cell';
            const vals = isCell ? null : await values(c, name).catch(() => null);
            if (seq !== serial || chosen !== name) return;
            if (isCell && !layer) {
              loc.textContent =
                'Per-observation abundance is unavailable for this label. The archived bin profile is shown.';
              return;
            }
            if (!isCell && !vals) {
              loc.textContent = 'The source matrix has no matching feature.';
              return;
            }
            const expressionScale = isCell ? null : window.STMeasure.scale(vals),
              selectedRegion = region;
            canvas = tissue(loc, m, {
              scale: expressionScale,
              color: (i) =>
                group(i) !== selectedRegion || (focus != null && index.size && index.get(i) !== focus)
                  ? null
                  : isCell
                    ? label(m, i, layer) === name
                      ? color(region)
                      : null
                    : vals[i] == null
                      ? null
                      : expressionScale.color(vals[i]),
              note: (i) => (isCell ? label(m, i, layer) : name + ' ' + fmt(vals[i])),
              legend: isCell
                ? 'Matched observation labels in the selected region. The curve uses archived bin summaries.'
                : 'Selected region · ' + E(m.notes?.gene || 'Source expression'),
            });
          }
          if (isCell) {
            for (const r of cell.filter(r => !r.block || r.block === block))
              add(
                r.cell_type || r.broad_lineage || r.reference_label || r.author_label,
                b(r),
                r.value ?? r.mean ?? r.fraction,
                b(r),
                r.denominator_n ?? r.denominator ?? r.contributing_observations,
              );
            if (!series.size) status.textContent = 'No cell-type gradient is archived for this component.';
            show();
            return;
          }
          if (!profile) {
            status.textContent = 'No gene profile is available for this component.';
            return;
          }
          async function loadGene(gene, open) {
            const data = (await rows(c, profile, { target: gene })).filter((r) => !r.block || r.block === block);
            if (!data.length) throw Error('No archived profile for ' + gene + '.');
            data.forEach((r, i) => {
              const bin = b(r) ?? i,
                mid = r.lower_native != null ? (+r.lower_native + +r.upper_native) / 2 : null;
              add(gene, bin, r.mean ?? r.mean_log1p_cp10k, num(r.center) ?? mid ?? bin,
                r.cells ?? r.spots ?? r.denominator_n ?? r.contributing_observations);
            });
            if (seq !== serial) return;
            show();
            if (open) await showCurve(gene);
          }
          bindGene(c, $(panel, 'input'), (g) =>
            loadGene(g, true)
              .then(() => (status.textContent = ''))
              .catch((e) => (status.textContent = e.message)),
          );
          const seeds = unique([
            c.gene,
            ...(m.markers?.[region] || []),
            ...Object.values(m.markers || {}).map((a) => a[0]),
          ])
            .filter(Boolean)
            .slice(0, 6);
          status.textContent = 'Opening archived profiles…';
          for (const g of seeds) {
            if (seq !== serial || c.ctrl.signal.aborted) return;
            try {
              await loadGene(g, false);
            } catch {
              /* Some panel markers have no archived gradient. */
            }
          }
          if (seq === serial)
            status.textContent = series.size ? '' : 'Enter a measured gene to open its archived profile.';
        }
      }
    }
    if (component) component.onchange = () => load().catch((e) => problem(body, e));
    await load();
  }
  function start({ dataset, meta }) {
    if (state?.ds === dataset && state.meta === meta) return;
    state?.ctrl.abort();
    const c = (state = {
      ds: dataset,
      meta,
      cache: new Map(),
      ctrl: new AbortController(),
      feature: (name) => meta.features.find((f) => f.feature === name),
      option: (name) => meta.options.find((o) => o.feature === name),
      gene: new URL(location.href).searchParams.get('gene') || (dataset.startsWith('mouse:') ? 'Krt14' : 'KRT14'),
    });
    if (document.getElementById('roi-selection')) roi(c);
    else
      for (const [id, name, run] of [
        ['neighborhood', 'Neighborhood Enrichment', neighborhood],
        ['cci', 'Spatial CCI', cci],
        ['gradients', 'Spatial Gradients', gradients],
      ]) {
        const box = shell(id),
          f = c.feature(name),
          o = c.option(name);
        box.innerHTML =
          '<div class="sx-tools">' +
          sample +
          '</div>' +
          (id === 'gradients' && o ? '' : detail('Methodology', info(f))) +
          '<div data-body>Opening results…</div>';
        sampleSelect(c, box);
        const body = $(box, '[data-body]');
        body.before(window.STHistology.context(box,dataset,c.ctrl.signal));
        if (o) run(c, body, o).catch((e) => problem(body, e));
        else body.innerHTML = help('No applicable archived result for this sample. ' + E(f?.limitations || ''));
      }
    for (const extra of document.querySelectorAll('.sx-more')) {
      const open = () => {
        if (extra.open)
          for (const box of extra.querySelectorAll('.st-review[data-panel]'))
            box.dispatchEvent(new Event('st:open-review'));
      };
      extra.ontoggle = open;
      open();
    }
  }
  document.addEventListener('st:review-changing', () => state?.ctrl.abort());
  document.addEventListener('st:review-ready', (e) => start(e.detail));
  if (window.STReview?.meta) start({ dataset: window.STReview.active, meta: window.STReview.meta });
})();
