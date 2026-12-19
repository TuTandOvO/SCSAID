/* ST molecular and architecture workspaces follow the original Demo.
   All values come from reviewed queries. View transformations never join by position. */
(() => {
  'use strict';
  const palette = [
    '#377eb8',
    '#e86276',
    '#28ae88',
    '#9765ca',
    '#df962f',
    '#1b9eb8',
    '#ab5577',
    '#78883a',
    '#927158',
    '#538dda',
    '#5a548f',
  ];
  const labels = ['deg', 'svg-go', 'pathways', 'domains', 'niches', 'cell-distribution'];
  const style = ['dg', 'sg', 'sv', 'dm', 'nc', 'dm'];
  const { probability, isProbability } = window.STMeasure;
  const valid = (x) => x !== null && x !== undefined && x !== '' && Number.isFinite(+x);
  const fmt = (x) =>
    valid(x)
      ? +x === 0
        ? '0'
        : Math.abs(+x) < 0.001
          ? (+x).toExponential(2)
          : Number((+x).toPrecision(4)).toString()
      : '—';
  const first = (r, ...keys) => keys.map((k) => r?.[k]).find((x) => x != null && x !== '');
  const gene = (r) => first(r, 'gene', 'gene_name', 'symbol', 'feature', 'gene_id', 'feature_id');
  const marker = window.STMeasure.marker;
  const fdr = (r) => first(r, 'fdr_bh', 'FDR', 'padj', 'q_value', 'BH');
  const moran = (r) => first(r, 'moran_i', 'morans_I', 'Moran_I', 'I_adjusted_for_log_depth', 'depth_adjusted_I');
  const pretty = (s) =>
    String(s ?? '')
      .replace(/^(HALLMARK|GO[PMCBF]{2})_/, '')
      .replaceAll('_', ' ');
  const unique = (a) => [...new Set(a.filter((x) => x !== null && x !== undefined && x !== ''))];
  const cmp = (a, b) =>
    valid(a) && valid(b) ? a - b : String(a ?? '').localeCompare(String(b ?? ''), 'en', { numeric: true });
  const bounds = (a) =>
    a.reduce(([l, h], v) => (valid(v) ? [Math.min(l, +v), Math.max(h, +v)] : [l, h]), [Infinity, -Infinity]);
  const blue = (t) => {
    t = Math.max(0, Math.min(1, t));
    return 'rgb(' + [237 - 201 * t, 243 - 150 * t, 248 - 103 * t].map(Math.round).join(',') + ')';
  };
  const diverge = (t) =>
    t >= 0 ? 'rgb(255,' + Math.round(247 - 165 * t) + ',' + Math.round(247 - 154 * t) + ')' : blue(-t);
  const el = (p, t, c = '', s) => {
    const e = document.createElement(t);
    if (c) e.className = c;
    if (s != null) e.textContent = s;
    p?.append(e);
    return e;
  };
  const div = (p, c = '') => el(p, 'div', c),
    note = (p, s) => el(p, 'p', 'mx-note', s);
  const warn = (p, s) => el(p, 'p', 'mx-warn', s);
  const btn = (p, s, fn) => {
    const e = el(p, 'button', '', s);
    e.type = 'button';
    e.onclick = fn;
    return e;
  };
  const card = (p, c, s) => {
    const e = div(p, c + '-card mx-card');
    if (s) el(e, 'h3', '', s);
    return e;
  };
  function choices(e, values, v) {
    e.replaceChildren(
      ...values.map((item) => {
        const [k, s] = Array.isArray(item) ? item : [item, item];
        return new Option(s, k, false, String(v) === String(k));
      }),
    );
  }
  function select(p, s, values, v, fn) {
    const e = el(el(p, 'label', '', s), 'select');
    choices(e, values, v);
    e.onchange = fn;
    return e;
  }
  function input(p, s, ph, fn) {
    const e = el(el(p, 'label', '', s), 'input');
    e.type = 'search';
    e.placeholder = ph;
    e.oninput = fn;
    return e;
  }
  function details(p, s, wide = false) {
    const e = el(p, 'details', 'mx-method' + (wide ? ' mx-wide' : ''));
    el(e, 'summary', '', s);
    return e;
  }
  function methods(p, ctx, name, title = 'Methodology', wide = false) {
    const d = details(p, title, wide),
      f = ctx.meta.features.find((x) => x.feature === name);
    if (f)
      for (const key of ['method', 'analysis_denominator', 'limitations', 'status'])
        if (f[key]) note(d, window.STReview.english(f[key]));
    d.insertAdjacentHTML('beforeend', window.STReview.referenceNote(name));
    if (ctx.meta.review_status)
      note(d, 'Original scientific review: ' + ctx.meta.review_status + '. Interpret the recorded design, evidence and coverage for this result.');
    return d;
  }
  const describe = (s) => {
    const [, study, ...id] = s.id.split(':');
    return id.join(':') + ' · ' + s.platform + ' · ' + study;
  };
  function sample(p, ctx, title = 'Sample / Technology') {
    const e = select(
      p,
      title,
      window.STReview.samples.map((s) => [s.id, describe(s)]),
      ctx.id,
    );
    e.onchange = () => window.STReview.switchSample(e.value, p.closest('.st-analysis-section')?.id);
    return e;
  }
  const raw = (p, sig) => window.STReview.api(p, sig);
  function guard(box, fn) {
    return Promise.resolve()
      .then(fn)
      .catch((e) => {
        if (e.name !== 'AbortError' && box.isConnected) {
          box.replaceChildren();
          warn(box, e.message);
          console.error(e);
        }
      });
  }
  function context(meta, signal) {
    const memo = new Map(),
      id = meta.dataset;
    function read(view, opts = {}) {
      const key = JSON.stringify([view, opts]);
      if (!memo.has(key)) {
        memo.set(
          key,
          raw({ view, dataset: id, ...opts }, signal).catch((e) => {
            memo.delete(key);
            throw e;
          }),
        );
        if (memo.size > 35) memo.delete(memo.keys().next().value);
      }
      return memo.get(key);
    }
    const entry = (title) => meta.options.find((t) => t.title === title);
    async function table(title, opts = {}) {
      const item = typeof title === 'string' ? entry(title) : title;
      if (!item) throw Error('No archived ' + title + ' table for this sample.');
      const d = await read('review-table', { id: item.id, limit: 2500, plot: 0, ...opts });
      if (item.composition_revision && d.composition_revision !== item.composition_revision)
        throw Error('This result belongs to a different composition revision. Reload the sample.');
      const records = (rows, cols) => rows.map((r) => Object.fromEntries(cols.map((k, i) => [k, r[i]])));
      return { ...d, rows: records(d.rows, d.columns), chart: records(d.chart, d.projection) };
    }
    async function all(title, opts = {}) {
      const d = await table(title, opts),
        rows = [...d.rows];
      while (rows.length < d.count) {
        const more = await table(title, { ...opts, offset: rows.length });
        if (!more.rows.length) throw Error('Incomplete result page.');
        rows.push(...more.rows);
      }
      return rows;
    }
    return { id, signal, meta, read, entry, table, all };
  }
  function gridTable(box, rows, cols, choose, selected, limit = 100) {
    box.replaceChildren();
    if (!rows.length) return note(box, 'No matching records.');
    let ordered = [...rows],
      page = 0,
      key = -1,
      sign = 1,
      active = selected;
    const nav = div(box, 'mx-row'),
      wrap = div(box, 'mx-scroll'),
      t = el(wrap, 'table'),
      tr = t.createTHead().insertRow(),
      body = t.createTBody();
    const value = (r, c) => (typeof c[1] === 'function' ? c[1](r) : r[c[1]]);
    const heads = cols.map((c, i) =>
      btn(el(tr, 'th'), c[0], () => {
        sign = i === key ? -sign : 1;
        key = i;
        page = 0;
        ordered.sort((a, b) => sign * cmp(value(a, c), value(b, c)));
        paint();
      }),
    );
    function paint() {
      heads.forEach((h, i) => {
        h.textContent = cols[i][0] + (key === i ? (sign === 1 ? ' ↑' : ' ↓') : '');
      });
      nav.replaceChildren();
      nav.hidden = ordered.length <= limit;
      if (!nav.hidden) {
        btn(nav, 'Previous', () => {
          page--;
          paint();
        }).disabled = !page;
        el(
          nav,
          'span',
          '',
          page * limit + 1 + '–' + Math.min(ordered.length, (page + 1) * limit) + ' of ' + ordered.length,
        );
        btn(nav, 'Next', () => {
          page++;
          paint();
        }).disabled = (page + 1) * limit >= ordered.length;
      }
      body.replaceChildren();
      wrap.scrollTop = 0;
      for (const r of ordered.slice(page * limit, (page + 1) * limit)) {
        const row = body.insertRow();
        cols.forEach((c) => {
          const v = value(r, c);
          const td = row.insertCell();
          td.textContent = isProbability(c[0]) ? probability(v) : c[2] ? c[2](v) : (v ?? '—');
          if (isProbability(c[0]) && valid(v)) td.title = 'Recorded value: ' + v;
        });
        if (choose) {
          row.tabIndex = 0;
          row.setAttribute('aria-selected', r === active);
          row.onclick = () => {
            active = r;
            [...body.rows].forEach((x) => x.setAttribute('aria-selected', x === row));
            choose(r);
          };
          row.onkeydown = (e) => {
            if (e.key === 'Enter') row.click();
          };
        }
      }
    }
    paint();
  }
  function svg(p, t, attrs = {}, s) {
    const e = document.createElementNS('http://www.w3.org/2000/svg', t);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (s != null) e.textContent = s;
    p.append(e);
    return e;
  }
  function interactive(e, desc, fn) {
    svg(e, 'title', {}, desc);
    if (fn) {
      e.setAttribute('data-pick', '');
      e.setAttribute('tabindex', '0');
      e.setAttribute('role', 'button');
      e.setAttribute('aria-label', desc);
      e.onclick = fn;
      e.onkeydown = (ev) => {
        if (ev.key === 'Enter') fn();
      };
    }
    return e;
  }
  function label(p, x, y, s, a = {}) {
    return svg(p, 'text', { x, y, fill: '#263746', ...a }, s);
  }
  function chart(box, w, h, title) {
    return svg(box, 'svg', { viewBox: '0 0 ' + w + ' ' + h, 'aria-label': title, role: 'group' });
  }
  function scale(p, l, h, s = '') {
    const line = div(p, 'mx-note');
    el(line, 'i', 'mx-key');
    el(line, 'span', '', fmt(l) + ' → ' + fmt((l + h) / 2) + ' → ' + fmt(h) + ' · ' + s);
  }
  function heat(box, rows, ys, xs, getY, getX, getValue, click, opts = {}) {
    box.replaceChildren();
    if (!xs.length || !ys.length) return note(box, 'No matching values.');
    const map = new Map(rows.map((r) => [JSON.stringify([getY(r), getX(r)]), r]));
    const [low, high] = bounds(rows.map(getValue)),
      l = opts.min ?? low,
      h = opts.max ?? high,
      extent = Math.max(Math.abs(l), Math.abs(h), 1e-12);
    const left = opts.left || 100,
      dx = opts.dot ? 38 : Math.max(44, Math.min(110, 450 / xs.length)),
      dy = 38,
      top = opts.dot ? 135 : 16;
    const w = left + xs.length * dx + (opts.pathway ? 144 : 14),
      hgt = top + dy * ys.length + (opts.dot ? 18 : opts.pathway ? 184 : 145);
    const scroll = div(box, 'mx-wrap'),
      s = chart(scroll, w, hgt, opts.title || 'Heatmap');
    s.style.minWidth = Math.min(w, Math.max(340, w * 0.83)) + 'px';
    xs.forEach((x, i) => {
      const a = left + (i + 0.55) * dx,
        b = opts.dot ? top - 9 : top + ys.length * dy + 14;
      const e = label(s, a, b, String(x).slice(0, 28), {
        'text-anchor': opts.dot || opts.pathway ? 'start' : 'end',
        transform: 'rotate(' + (opts.pathway ? 48 : -50) + ' ' + a + ' ' + b + ')',
      });
      interactive(
        e,
        x,
        click
          ? () => {
              const r = rows.find((r) => getX(r) === x);
              if (r) click(r);
            }
          : null,
      );
    });
    ys.forEach((y, i) => {
      label(s, left - 10, top + dy * (i + 0.6), String(y).slice(0, 25), { 'text-anchor': 'end' });
      xs.forEach((x, j) => {
        const r = map.get(JSON.stringify([y, x])),
          v = r ? getValue(r) : null,
          t = valid(v) ? (+v - l) / (h - l || 1) : 0,
          fill = !valid(v)
            ? '#eee'
            : opts.diverge
              ? diverge(+v / Math.max(Math.abs(l), Math.abs(h), 1e-12))
              : blue(t);
        const g = svg(s, 'g'),
          a = left + j * dx,
          b = top + i * dy;
        if (opts.dot) {
          if (valid(v))
            svg(g, 'circle', {
              cx: a + dx / 2,
              cy: b + dy / 2,
              r: 3 + 12 * Math.sqrt(Math.min(1, +opts.dot(r) || 0)),
              fill,
            });
        } else {
          svg(g, 'rect', { x: a, y: b, width: dx - 1, height: dy - 1, fill });
          if (opts.numbers)
            label(g, a + dx / 2, b + dy * 0.6, valid(v) ? (+v > 0 && +v < .05 ? '<0.05' : (+v).toFixed(1)) : '—', {
              'text-anchor': 'middle',
              fill: t > 0.52 ? 'white' : '#24445b',
              class: 'mx-heat-value',
            });
        }
        if (r) interactive(g, y + ' · ' + x + ' · ' + fmt(v), () => click(r));
      });
    });
    scale(box, opts.diverge ? -extent : l, opts.diverge ? extent : h, opts.title || 'Recorded value');
    if (opts.diverge)
      box.querySelector('.mx-key').style.background = 'linear-gradient(90deg,#245d91,#fff,#ed5473)';
  }
  // A pooled annotation owns its coordinates. Its row numbers have no
  // relationship to native bin indices, even if the two lengths happen to match.
  function layerAxis(source, key) {
    const selected = source.layers[key];
    if (!selected?.axis) return source;
    const {ids, x, y, fov} = selected.axis;
    if (!ids?.length || new Set(ids).size !== ids.length ||
        [x, y, fov, selected.codes].some(v => v?.length !== ids.length) ||
        ids.some((id, i) => !id || !Number.isFinite(x[i]) || !Number.isFinite(y[i])))
      throw Error('This annotation has incomplete or ambiguous grid coordinates.');
    const layers = {[key]: {labels: selected.labels, codes: selected.codes}};
    // A niche may use only a subset of centers. Never borrow coordinates or
    // labels by row position, including on native Visium where IDs are barcodes.
    const cell = source.layers.cell;
    if (key === 'niche' && cell) {
      const grid = cell.axis?.ids || source.ids;
      const codes = new Map(grid.map((id, i) => [id, cell.codes[i]]));
      if (codes.size !== grid.length || cell.codes.length !== grid.length)
        throw Error('The cell-type grid has ambiguous identifiers.');
      layers.cell = {labels: cell.labels, codes: ids.map(id => codes.get(id) ?? -1)};
    }
    const scale = selected.axis.scale || source.compositionScale;
    const displayUnit = scaleName(scale) ||
      (ids.every(id => String(id).startsWith('grid32_')) ? '32 µm grid bin' : 'Pooled unit');
    const pooled = scale !== 'native_visium' && displayUnit !== 'Cell';
    return {ids, x, y, fov: fov || [], layers, displayUnit, pooled,
      dataset:source.dataset, sourceCell:source.sourceCell, registered:window.STHistology.axis(source.dataset,selected.axis,source.signal),
      notes: source.notes, unit: selected.axis.unit || source.unit, axis_key: selected.axis.axis_key};
  }
  function layer(a, key) {
    const item = a.layers[key];
    if (!item) return a.ids.map(() => null);
    if (item.axis || item.codes.length !== a.ids.length)
      throw Error('This label layer requires its own coordinates.');
    return item.codes.map(i => item.labels[i] ?? null);
  }
  const counts = (a) => {
    const m = new Map();
    for (const v of a) if (v != null) m.set(v, (m.get(v) || 0) + 1);
    return m;
  };
  async function geometry(ctx) {
    if (ctx.geometry) return ctx.geometry;
    return (ctx.geometry = (async () => {
      const a = await ctx.read('overview-map');
      const model = ctx.meta.composition;
      if (model && (model.revision !== compositionRevision || a.composition_revision !== model.revision ||
          a.composition?.matrix_sha256 !== model.matrix_sha256)) {
        // Leave expression and domains available, but never display retired labels.
        for (const key of ['cell', 'fine', 'niche']) delete a.layers[key];
        a.compositionError = 'The map and composition versions differ. Reload the sample.';
      }
      a.compositionScale = model?.scale;
      a.displayUnit = window.STMeasure.unit('',ctx.meta.features.find(r => r.feature === 'Spatial Expression')?.observation_unit);
      if (a.kind !== 'points') throw Error('This sample records areas without spatial coordinates.');
      a.signal = ctx.signal;
      a.registered = window.STHistology.axis(ctx.id, a, ctx.signal);
      if (location.hash === '#cell-distribution' && ctx.supportsAbundance && !navigator.connection?.saveData)
        ctx.abundance = readAbundance(ctx).catch(() => null);
      ctx.signal.throwIfAborted();
      return a;
    })());
  }
  async function expression(ctx, name) {
    const [a, d] = await Promise.all([geometry(ctx), ctx.read('overview-gene', { target: name })]);
    if (a.axis_key !== d.axis_key || a.ids.length !== d.values.length)
      throw Error('The measured feature and map use different axes.');
    return d.values;
  }
  function spatialMap(p, a, opts = {}) {
    const top = div(p, 'mx-row'),
      zoomBar = top;
    const display = opts.continuous
      ? select(opts.path ? top : p, opts.path ? 'Display' : 'Display Mode', [
          ['spot', (a.displayUnit || 'Observation') + ' View'],
          ['hex', 'Hexagon View'],
          ['smooth', 'Smoothed View'],
        ])
      : null;
    let zoom = 1,
      dx = 0,
      dy = 0,
      mode = 'spot',
      points = [],
      drag = null,
      values = [],
      selected = null,
      focus = null,
      valueScale, rangeMode = 'robust',
      paletteMap = new Map(),
      density = false;
    const zoomBy = (f) => {
      const z = Math.max(0.5, Math.min(18, zoom * f));
      dx *= z / zoom;
      dy *= z / zoom;
      zoom = z;
      draw();
    };
    btn(zoomBar, 'Zoom +', () => zoomBy(1.3));
    btn(zoomBar, 'Zoom −', () => zoomBy(1 / 1.3));
    const reset = () => {
      zoom = 1;
      dx = dy = 0;
      draw();
    };
    btn(zoomBar, opts.niche ? 'Reset View' : 'Reset', reset);
    if (opts.path)
      btn(zoomBar, 'Clear Region', () => {
        selected = null;
        draw();
        opts.clear?.();
      });
    if (opts.niche)
      btn(zoomBar, 'Clear cell-type highlight', () => {
        focus = null;
        draw();
      });
    const fieldNames = unique(a.fov);
    const field = fieldNames.length > 1 ? select(top, 'Field', fieldNames, fieldNames[0], reset) : null;
    let background;
    if (opts.domain) {
      choices(
        opts.domain,
        a.registered
          ? [
              ['yes', a.registered.stain + ' + Domain Overlay'],
              ['no', 'Domain Overlay'],
            ]
          : [['no', 'Domain Overlay']],
      );
      background = opts.domain;
    } else if (a.registered)
      background = select(top, window.STHistology.isOutline(a.registered) ? 'Reference' : 'Tissue', [
        ['yes', a.registered.stain + ' overlay'],
        ['no', 'Coordinates'],
      ]);
    const canvas = el(p, 'canvas');
    const tissue = window.STHistology.pair(canvas, a.registered, opts.title || 'Spatial map', draw);
    canvas.dataset.observations = a.ids.length;
    if (a.pooled) canvas.dataset.grid = a.displayUnit;
    canvas.setAttribute('aria-label', opts.title || 'Spatial map');
    canvas.tabIndex = 0;
    const g = canvas.getContext('2d'),
      legend = div(p, 'mx-legend'),
      read = div(p, 'mx-read');
    const info = note(p, '');
    function describeMap() {
      let status = a.pooled ? a.ids.length.toLocaleString('en-US') + ' ' + a.displayUnit + 's on the recorded grid.'
        : a.coordinates ? 'Model coordinates in ' + a.coordinates + '.'
        : 'Native spatial coordinates.';
      if (!a.registered) status += ' ' + window.STHistology.unavailable(a.dataset, a);
      if (a.registered) {
        status = (a.pooled || a.coordinates ? status + ' ' : '') + a.registered.method + '.';
        if (a.registered.done && !a.registered.img) {
          background.value = 'no';
          background.disabled = true;
          status += ' Image unavailable for this view.';
        } else if (background.value === 'yes') {
          status += a.registered.img ? ' ' + a.registered.stain + ' overlay shown.' : ' Loading reference…';
        }
      }
      if (mode === 'hex') status += ' Hexagonal glyphs only. No rebinning.';
      if (mode === 'smooth') status += ' Visual blur only. Select a point to inspect its recorded value.';
      info.textContent = status;
    }
    describeMap();
    if (background) background.onchange = () => {
      describeMap();
      reset();
    };
    if (display) display.onchange = () => {
      mode = display.value;
      describeMap();
      draw();
    };
    if (a.registered && !a.registered.done) a.registered.ready.then(() => {
      if (opts.signal?.aborted || !canvas.isConnected) return;
      describeMap();

    });
    function draw() {
      const W = canvas.clientWidth,
        H = canvas.clientHeight;
      if (!W || !H || !values.length) return;
      const pixel = Math.min(2, devicePixelRatio || 1);
      canvas.width = W * pixel;
      canvas.height = H * pixel;
      g.scale(pixel, pixel);
      const axis = a.registered || a,
        ids = a.ids.map((_, i) => i).filter((i) => !field || a.fov[i] === field.value);
      const [xmin, xmax] = bounds(ids.map((i) => axis.x[i])),
        [ymin, ymax] = bounds(ids.map((i) => axis.y[i]));
      const span = Math.min((W - 28) / (xmax - xmin || 1), (H - 28) / (ymax - ymin || 1)) * zoom;
      const ox = W / 2 + dx - ((xmin + xmax) * span) / 2,
        oy = H / 2 + dy - ((ymin + ymax) * span) / 2;
      const r = Math.max(
        1,
        axis.diameter
          ? (axis.diameter * span) / 2
          : Math.min(10, Math.sqrt((W * H) / (ids.length || 1)) * 0.29) * zoom,
      );
      tissue?.draw(ox,oy,span);
      const overlay = background?.value === 'yes' && axis.img;
      if (overlay) {
        g.globalAlpha = 0.52;
        g.drawImage(axis.img, ox, oy, axis.img.width * span, axis.img.height * span);
        g.globalAlpha = 1;
      }
      points = [];

      if (mode === 'smooth' || density) g.filter = 'blur(' + Math.min(14, Math.max(2, r * 0.7)) + 'px)';
      for (const i of ids) {
        const x = axis.x[i] * span + ox,
          y = axis.y[i] * span + oy,
          v = values[i];
        if (x < -r || x > W + r || y < -r || y > H + r) continue;
        const missing = v == null || (opts.continuous && !valid(v));
        g.fillStyle = missing
          ? '#bec6cc'
          : opts.continuous
            ? valueScale.color(v)
            : paletteMap.get(v);
        const faded =
          (selected != null && !opts.domain && (opts.path ? domain[i] !== selected : v !== selected)) ||
          (focus != null && cell[i] !== focus);
        g.globalAlpha = faded ? 0.19 : missing ? 0.32 : overlay ? 0.83 : 1;
        const size = r * (opts.niche ? 0.73 : 1);
        g.beginPath();
        if (mode === 'hex') {
          for (let j = 0; j < 6; j++)
            g.lineTo(x + size * Math.cos((j * Math.PI) / 3), y + size * Math.sin((j * Math.PI) / 3));
          g.closePath();
        } else g.arc(x, y, density ? size * 1.9 : size, 0, Math.PI * 2);
        g.fill();
        if (opts.domain && selected === v) {
          g.strokeStyle = '#193955';
          g.lineWidth = 1.2;
          g.stroke();
        }
        points.push({ x, y, i, r: size });
      }
      g.globalAlpha = 1;
      g.filter = 'none';
    }
    const domain = opts.path ? layer(a, 'domain') : null,
      cell = opts.niche ? layer(a, 'cell') : null;
    const ro = new ResizeObserver(draw);
    ro.observe(canvas);
    opts.signal?.addEventListener('abort', () => ro.disconnect(), { once: true });
    function pick(e) {
      let best = null,
        min = Infinity;
      for (const b of points) {
        const d = Math.hypot(e.offsetX - b.x, e.offsetY - b.y);
        if (d < Math.max(6, b.r) && d < min) {
          best = b.i;
          min = d;
        }
      }
      if (best != null)
        read.textContent =
          a.ids[best] +
          ' · ' +
          (opts.continuous ? fmt(values[best]) : (values[best] ?? 'Unassigned')) +
          ' · ' + (a.pooled ? 'Grid' : a.coordinates ? 'Model' : 'Native') + ' x, y ' + a.x[best] + ', ' + a.y[best] +
          (a.registered ? ' · Image pixels ' + fmt(a.registered.x[best]) + ', ' + fmt(a.registered.y[best]) : '');
      return best;
    }
    canvas.onpointerdown = (e) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      drag = { x: e.clientX, y: e.clientY, dx, dy };
    };
    canvas.onpointermove = (e) => {
      if (!drag) {
        pick(e);
        return;
      }
      dx = drag.dx + e.clientX - drag.x;
      dy = drag.dy + e.clientY - drag.y;
      draw();
    };
    canvas.onpointerup = (e) => {
      if (drag && Math.hypot(dx - drag.dx, dy - drag.dy) < 4) {
        const i = pick(e);
        if (i != null) opts.pick?.(values[i], i);
      }
      drag = null;
    };
    canvas.onpointercancel = () => (drag = null);
    for (const pane of [canvas,tissue?.ref]) pane?.addEventListener(
      'wheel',
      (e) => {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          zoomBy(e.deltaY > 0 ? 0.85 : 1.18);
        }
      },
      { passive: false },
    );
    canvas.onkeydown = (e) => {
      if (['+', '=', '-', '0'].includes(e.key)) e.key === '0' ? reset() : zoomBy(e.key === '-' ? 0.8 : 1.25);
    };
    tissue?.sync();
    return {
      set(v, s = '') {
        if (v.length !== a.ids.length) throw Error('Map values and coordinates have different lengths.');
        values = v;

        read.textContent = '';
        legend.replaceChildren();
        if (opts.continuous) {
          valueScale = window.STMeasure.scale(v);
          valueScale.legend(legend, choice => { rangeMode=choice; draw(); }, s, rangeMode);
          if (field) note(legend,'Sample-wide scale across fields.');
        } else {
          const n = counts(v);
          paletteMap = new Map([...n.keys()].sort(cmp).map((k, i) => [k, palette[i % palette.length]]));
          for (const [k, color] of paletteMap) {
            const b = btn(legend, (opts.name?.(k) || k) + (opts.niche ? ' · ' + n.get(k) : ''), () =>
              opts.pick?.(k),
            );
            b.dataset.key = k;
            const dot = el(null, 'i', 'mx-led');
            dot.style.background = color;
            b.prepend(dot);
          }
        }
        draw();
      },
      highlight(k) {
        selected = k;
        for (const b of legend.querySelectorAll('button'))
          b.setAttribute('aria-pressed', b.dataset.key === String(k));
        draw();
      },
      focus(k) {
        focus = k;
        draw();
      },
      density(v) {
        density = v;
        draw();
      },
      colors: () => paletteMap,
    };
  }
  function genePanel(ctx, p) {
    let ticket = 0;
    return async (name) => {
      if (!name) return;
      const id = ++ticket;
      p.replaceChildren();
      const c = card(p, 'sg', name + ' · Spatial Expression');
      const link = new URL('details.html', location.href);
      link.search = location.search;
      link.searchParams.set('dataset', ctx.id);
      link.searchParams.set('gene', name);
      link.searchParams.set('layer', 'gene');
      link.hash = 'spatial-map';
      el(c,'a','','Open this gene in Sample Overview').href = link.href;
      await guard(c, async () => {
        const [a, v] = await Promise.all([geometry(ctx), expression(ctx, name)]);
        if (ticket !== id) return;
        spatialMap(c, a, { continuous: true, title: name, signal: ctx.signal }).set(
          v,
          window.STReview.english(a.notes?.gene || 'Recorded expression'),
        );
      });
    };
  }
  function dots(box, rows, x, y, name, xlabel, ylabel, color, click, cut = {}) {
    box.replaceChildren();
    rows = rows.filter((r) => valid(x(r)) && valid(y(r)));
    if (!rows.length) return note(box, 'No plottable values for this selection.');
    const [xl, xh] = bounds(rows.map(x)),
      [yl, yh] = bounds(rows.map(y)),
      s = chart(box, 940, 485, ylabel + ' by ' + xlabel);
    const xm = Math.max(Math.abs(xl), Math.abs(xh), cut.x || 0, 0.1) * 1.08;
    const a = cut.symmetric ? -xm : Math.min(xl, 0),
      b = cut.symmetric ? xm : Math.max(xh, 0.1) * 1.06,
      c = Math.min(0, yl),
      d = Math.max(0.1, yh, cut.y || 0) * 1.05;
    const X = (v) => 85 + ((v - a) / (b - a)) * 800,
      Y = (v) => 419 - ((v - c) / (d - c)) * 365;
    const line = (x1, y1, x2, y2, stroke = '#dbe3ea', dash = '') =>
      svg(s, 'line', { x1, y1, x2, y2, stroke, 'stroke-dasharray': dash });
    for (let i = 0; i <= 5; i++) {
      const u = a + ((b - a) * i) / 5,
        v = c + ((d - c) * i) / 5;
      line(85, Y(v), 885, Y(v));
      label(s, 76, Y(v) + 4, fmt(v), { 'text-anchor': 'end' });
      label(s, X(u), 441, fmt(u), { 'text-anchor': 'middle' });
    }
    line(85, 54, 85, 419, '#697987');
    line(85, 419, 885, 419, '#697987');
    if (cut.x != null) for (const z of [-cut.x, cut.x]) line(X(z), 54, X(z), 419, '#658aba', '5 4');
    if (cut.y != null) {
      line(85, Y(cut.y), 885, Y(cut.y), '#658aba', '5 4');
      label(s, 887, Y(cut.y), cut.label || '', { 'font-size': 10 });
    }
    label(s, 485, 470, xlabel, { 'text-anchor': 'middle' });
    label(s, 0, 0, ylabel, { transform: 'translate(20 230) rotate(-90)', 'text-anchor': 'middle' });
    rows.forEach((r) => {
      const e = svg(s, 'circle', { cx: X(x(r)), cy: Y(y(r)), r: 4, fill: color(r), opacity: 0.8 });
      const description = cut.describe?.(r) || name(r) + ' · ' + fmt(x(r)) + ' · ' + fmt(y(r));
      interactive(e, description, () => click(r));
      if (cut.preview) {
        e.onpointerenter = () => cut.preview(r, description);
        if (cut.muted(r)) e.setAttribute('data-muted','');
        if (cut.feature(r)) {
          e.setAttribute('data-active','');
          e.setAttribute('r','6');
        }
      }
      e.tabIndex = -1;
    });
    for (const dot of s.querySelectorAll('circle[data-active]')) s.append(dot);
  }
  function download(p, title, rows, ctx, item, filters) {
    const control = btn(p, 'Download TSV', () => {
      const provenance = {
        source_dataset: ctx.id,
        source_release: ctx.meta.version,
        source_access: ctx.meta.access,
        source_public_admission: ctx.meta.public_admission,
        source_review_status: ctx.meta.review_status,
        source_result_id: item.id,
        source_result_title: item.title,
        source_result_status: item.status,
        source_filters: JSON.stringify(filters),
      };
      const fields = [...new Set([...Object.keys(rows[0]), ...Object.keys(provenance)])];
      const clean = (value) =>
        String(value ?? '')
          .replace(/[\t\r\n]/g, ' ')
          .replace(/^[=+@-](?=\D)/, "'$&");
      const lines = rows.map((row) => {
        const record = { ...row, ...provenance };
        return fields.map((field) => clean(record[field])).join('\t');
      });
      const text = [fields.join('\t'), ...lines].join('\n') + '\n';
      const link = el(null, 'a');
      link.download = (ctx.id + '-' + title).replace(/[^\w.-]+/g, '_') + '.tsv';
      link.href = URL.createObjectURL(new Blob([text], { type: 'text/tab-separated-values' }));
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    });
    control.disabled = !rows.length;
  }
  async function deg(root, ctx, tables, review) {
    const models = window.STReview.degModels(ctx.meta);
    tables.hidden = true;
    tables.open = false;
    tables.ontoggle = null;
    if (!models.length) {
      const reason = note(root, window.STReview.degReason(ctx.meta));
      reason.dataset.degState = 'unavailable';
      return;
    }

    // Some datasets have both donor tests and descriptive effects. The overall
    // feature status can predate an added model, so prioritize at model level.
    const descriptive = (item) => item.status.includes('descriptive') || item.status === 'effects_only';
    let selected = models.find(item => item.title === 'GSE314158__QC_all_skin__LS_vs_NL') ||
      models.find(item => !descriptive(item)) || models[0];
    const filter = card(root, 'dg', 'Analysis Filters');
    filter.classList.add('mx-filter');
    const tools = div(filter, 'dg-tools');
    if (models.length > 1) {
      const comparison = select(tools, 'Comparison', models.map(o => [o.id, o.title]), selected.id);
      comparison.dataset.degComparison = '';
      comparison.onchange = () => {
        selected = models.find(o => String(o.id) === comparison.value);
        load();
      };
    }
    const search = input(tools, 'Gene Search', 'KRT14, COL1A1…', () => paint());
    const cutoff = select(tools, 'FDR cutoff', [0.001, 0.01, 0.05, 0.1, 1], 0.05, () => paint()),
      effect = select(tools, '|log2FC| cutoff', [0, 0.5, 1, 1.5, 2], 1, () => paint());
    const extra = div(filter),
      summary = div(filter, 'dg-summary'),
      outcome = note(filter, ''),
      plot = card(null, 'dg', 'Volcano Plot'),
      chartBox = div(plot, 'dg-volcano'),
      hover = div(plot, 'mx-chart-readout'),
      key = div(plot, 'dg-legend');
    const result = card(root, 'dg', 'DEG Table'),
      controls = div(result, 'dg-controls');
    const names = ['Upregulated', 'Downregulated', 'Not Significant', 'Untested'],
      colors = ['#e76a7d', '#347ec1', '#ccd1d6', '#8b7a5b'];
    const direction = select(controls, 'Regulation', ['All', ...names], 'All', () => paint()),
      save = div(controls),
      list = div(result),
      detail = div(root);
    outcome.setAttribute('role', 'status');
    let rows = [],
      epoch = 0;
    const fc = (r) =>
      first(
        r,
        'logFC',
        'log2FC',
        'log2_fold_change',
        'mean_difference_log2',
        'difference_log2CPM',
        'difference_log2_1p_cp10k',
        'difference',
      );
    const group = (r) =>
      !valid(fdr(r)) || !valid(fc(r))
        ? 3
        : +fdr(r) <= +cutoff.value && Math.abs(+fc(r)) >= +effect.value
          ? +fc(r) > 0
            ? 0
            : +fc(r) < 0
              ? 1
              : 2
          : 2;
    function choose(r) {
      detail.replaceChildren();
      const c = card(detail, 'dg', 'Gene Details · ' + gene(r) + ' · ' + selected.title);
      const pair = div(c, 'dg-grid'),
        left = card(pair, 'dg', 'Expression Comparison'),
        right = card(pair, 'dg', 'Spatial Expression Maps');
      const means = Object.entries(r).filter(
        ([key, v]) => /(case_mean|reference_mean|mean_case|mean_reference|mean_log2CPM_(case|reference))/.test(key) && valid(v),
      );
      if (means.length)
        gridTable(left, means, [
          ['Archived group measure', (x) => pretty(x[0])],
          ['Value', (x) => x[1], fmt],
        ]);
      else
        note(
          left,
          'Donor-level expression values were not supplied in this result. See the model statistics and design below.',
        );
      gridTable(left, Object.entries(r), [
        ['Model field', (x) => pretty(x[0])],
        ['Value', (x) => (isProbability(x[0]) ? probability(x[1]) : valid(x[1]) ? fmt(x[1]) : x[1])],
      ]);
      note(c, 'Effect ' + fmt(fc(r)) + (valid(fdr(r))
        ? ' · Adjusted P ' + probability(fdr(r)) + ' · ' + names[group(r)]
        : ' · Descriptive only. No significance test.'));
      const info = div(right);
      note(
        right,
        'Recorded expression for ' +
          ctx.id +
          '. The map covers the sample and does not isolate the model groups.',
      );
      if (ctx.entry('Spatial Expression')) genePanel(ctx, info)(gene(r));
      else note(info, 'No spatial coordinates for this object.');
      const linked = ctx.meta.options.filter(
        (o) => o.feature === 'DEG' && o.title.startsWith(selected.title + ' · '),
      );
      for (const item of linked) {
        const d = details(c, item.title);
        d.ontoggle = () => {
          if (d.open && !d.querySelector('.mx-wrap')) {
            const slot = div(d, 'mx-wrap');
            guard(slot, async () => {
              const t = await ctx.table(item);
              gridTable(
                slot,
                t.rows,
                t.columns.map((k) => [pretty(k), k]),
              );
              note(
                slot,
                t.rows.length + ' of ' + t.count + ' rows. Use full result tables for additional pages.',
              );
            });
          }
        };
      }
    }
    function paint() {
      if (!rows.length) return;
      const searchText = search.value.trim().toLowerCase(),
        matched = rows.filter(
          (r) =>
            String(gene(r)).toLowerCase().includes(searchText) &&
            (direction.value === 'All' || names[group(r)] === direction.value),
        );
      const tested = rows.some((r) => valid(fdr(r)) && valid(fc(r)));
      result.hidden = false;
      if (tested) result.before(plot);
      else plot.remove();
      direction.disabled = !tested;
      direction.parentElement.hidden = !tested;
      cutoff.parentElement.hidden = effect.parentElement.hidden = !tested;
      result.firstChild.textContent = tested ? 'DEG Table' : 'Descriptive effects by gene';
      cutoff.disabled = !tested;
      effect.disabled = !tested;
      summary.replaceChildren();
      key.replaceChildren();
      save.replaceChildren();
      detail.replaceChildren();
      const counts = names.map(() => 0);
      for (const r of rows) counts[group(r)]++;
      const hasHits = counts[0] + counts[1] > 0;
      const anyAtFdr = rows.some(r => valid(fdr(r)) && +fdr(r) <= +cutoff.value);
      outcome.dataset.degState = !tested ? 'descriptive' : hasHits ? 'tested' : 'no-hits';
      outcome.textContent = !tested
        ? 'Only descriptive effects are available. No significance test was performed for this comparison.'
        : hasHits ? '' : anyAtFdr
          ? 'Testing was completed. No genes meet both the selected FDR and effect-size cutoffs.'
          : 'Testing was completed. No genes are significant at the selected FDR cutoff.';
      outcome.hidden = !outcome.textContent;
      names.forEach((name, i) => {
        const n = counts[i];
        if ((i === 3 && !n) || (!tested && i !== 3)) return;
        const stat = div(summary, 'dg-stat');
        stat.style.borderLeft = '4px solid ' + colors[i];
        stat.append(name + ': ');
        el(stat, 'b', '', n);
        const k = el(key, 'span');
        el(k, 'i', 'mx-led').style.cssText = 'width:10px;height:10px;background:' + colors[i];
        k.append(name);
      });
      el(
        summary,
        'div',
        'dg-stat',
        rows.length.toLocaleString() +
          ' measured genes · ' +
          matched.length.toLocaleString() +
          ' match filters',
      );
      hover.replaceChildren();
      if (tested) {
        const min = rows.reduce((m, r) => (+fdr(r) > 0 ? Math.min(m, +fdr(r)) : m), 1);
        const describe = r => gene(r) + ' · Effect ' + fmt(fc(r)) + ' · Adjusted P ' + probability(fdr(r)) + ' · ' + names[group(r)];
        const readout = el(hover,'span','','Hover for values. Select a gene to inspect its expression and model.');
        let current;
        const show = btn(hover,'Gene details', () => { if (current) openGene(current); });
        show.hidden=true;
        const inspect = (r, label) => {
          current = r;
          readout.textContent = label;
          show.hidden=false;
        };
        const openGene = r => {
          inspect(r,describe(r));
          choose(r);
          detail.scrollIntoView({block:'start'});
        };
        const selectedRows = new Set(matched);
        if (matched.length === 1) inspect(matched[0], describe(matched[0]));
        dots(
          chartBox,
          rows,
          fc,
          (r) => (valid(fdr(r)) ? (+fdr(r) > 0 ? -Math.log10(+fdr(r)) : 1 - Math.log10(min)) : null),
          gene,
          'log2 fold change',
          '−log10(adjusted P)',
          (r) =>
            searchText && String(gene(r)).toLowerCase().includes(searchText) ? '#181f29' : colors[group(r)],
          openGene,
          { symmetric: true, x: +effect.value, y: -Math.log10(+cutoff.value), label: 'FDR ' + cutoff.value,
            describe, preview: inspect, muted: r => !selectedRows.has(r),
            feature: r => !!searchText && selectedRows.has(r) },
        );
        if (rows.some((r) => valid(fdr(r)) && +fdr(r) === 0))
          note(key, 'Reported zeros have unknown precision. They appear one log unit above the largest finite value for display only.');
      }
      gridTable(
        list,
        matched,
        [
          ['Gene', gene],
          [rows[0].difference_log2CPM != null ? 'Difference in log2 CPM' :
            rows[0].mean_difference_log2 != null ? 'Mean log2 difference' : 'Effect', fc, fmt],
          ...(tested ? [
            ['P', (r) => first(r, 'P', 'PValue', 'p'), probability],
            ['Adjusted P', fdr, probability],
            ['Regulation', (r) => names[group(r)]],
          ] : []),
        ],
        choose,
        null,
        12,
      );
      download(save, selected.title, matched, ctx, selected, {
        ...(selected.scopeLabel ? { comparison_scope: selected.scopeLabel, interpretation: selected.interpretation } : {}),
        fdr: tested ? cutoff.value : null,
        min_abs_log2_fold_change: tested ? effect.value : null,
        regulation: direction.value,
        query: searchText,
      });
    }
    function clearComparison() {
      rows = [];
      tables.open = false;
      tables.hidden = true;
      review.replaceChildren();
      plot.remove();
      result.hidden = true;
      search.value = '';
      direction.value = 'All';
      for (const control of [search, cutoff, effect]) control.parentElement.hidden = true;
      for (const element of [summary, chartBox, hover, list, key, save, detail, extra, outcome]) element.replaceChildren();
      outcome.hidden = true;
      delete outcome.dataset.degState;
    }
    tables.ontoggle = () => {
      if (tables.open && !review.childElementCount && !ctx.signal.aborted)
        window.STReview.openDegTables(review, ctx.meta, selected);
    };
    async function load() {
      const n = ++epoch;
      clearComparison();
      const item = selected;
      summary.textContent = 'Loading comparison…';
      el(extra, 'strong', '', item.title);
      if (item.design_summary) note(extra, item.design_summary);
      if (item.scopeLabel) note(extra, item.scopeLabel + ' · ' + item.interpretation);
      const d = methods(extra, ctx, 'DEG');
      note(d, window.STReview.english(item.note + ' · ' + item.status));
      const finish = window.MultiSAIDLoading?.start('Loading differential expression…', { signal: ctx.signal });
      try {
        const all = await ctx.all(item);
        if (n !== epoch || ctx.signal.aborted) return;
        rows = all;
        if (!rows.length) {
          summary.textContent = 'No recorded genes for this comparison.';
          return;
        }
        search.parentElement.hidden = false;
        tables.hidden = false;
        paint();
      } catch (error) {
        if (n !== epoch || ctx.signal.aborted) return;
        clearComparison();
        warn(extra, 'Could not load the selected comparison. ' + error.message);
        btn(extra, 'Retry', load);
      } finally {
        finish?.();
      }
    }
    await load();
  }
  function geneList(p, ctx, genes) {
    const links = div(p, 'mx-row'),
      target = div(p),
      open = genePanel(ctx, target);
    for (const g of unique(genes)) btn(links, g, () => open(g));
  }
  async function go(root, ctx) {
    const panel = card(root, 'sg', 'GO Enrichment · gene-set overview');
    methods(panel, ctx, 'GO Enrichment');
    const archive = ctx.entry('GO Enrichment');
    if (!archive) return warn(panel, 'No archived enrichment for this sample.');
    const tools = div(panel, 'sg-controls'),
      ont = select(tools, 'Ontology', ['ALL', 'BP', 'CC', 'MF'], 'ALL', update),
      cutoff = select(tools, 'GO FDR cutoff', [0.001, 0.01, 0.05, 0.1, 1, ['all', 'All archived terms']], 0.05, update),
      top = select(tools, 'Top N Terms', [10, 15, 20, 30], 15, update);
    let timer,
      epoch = 0;
    const search = input(tools, 'Search GO term / ID', 'Term or GO ID', () => {
      clearTimeout(timer);
      timer = setTimeout(update, 300);
    });
    const plot = div(panel, 'sg-scroll'),
      legend = div(panel, 'sg-scale');
    let visible = [], plotted = [];
    const result = card(root, 'sg', 'GO Results Table'),
      status = note(result, ''),
      list = div(result),
      nav = div(result, 'mx-row');
    const net = card(root, 'sg', 'Interactive Gene–GO Network'),
      detail = div(net, 'mx-network');
    function choose(r) {
      detail.replaceChildren();
      note(
        detail,
        pretty(r.term) + ' · ' + r.go_id + ' · ' + r.hit_n + ' overlapping genes · adjusted P ' + probability(fdr(r)),
      );
      for (const point of plot.querySelectorAll('[data-term]'))
        point.setAttribute('stroke', point.dataset.term === r.go_id ? '#173f5e' : 'white');
      if (r.hit_genes && window.STReview.network)
        window.STReview.network(div(detail), r, plotted.includes(r) ? plotted : visible, (name, box) => genePanel(ctx, box)(name));
      else geneList(detail, ctx, String(r.hit_genes || '').split(/[|;,]/));
      net.scrollIntoView({ block: 'start' });
    }
    async function update(e, offset = 0) {
      const n = ++epoch;
      const filters = {
        ...(cutoff.value === 'all' ? {} : {fdr: cutoff.value}),
        q: search.value.trim(),
        f_ontology: ont.value === 'ALL' ? '' : ont.value,
        offset,
        limit: 100,
      };
      const finish = window.MultiSAIDLoading?.start('Loading GO enrichment…', { signal: ctx.signal });
      try {
        const d = await ctx.table(archive, filters);
        if (n !== epoch || ctx.signal.aborted) return;
        visible = d.rows;
        detail.replaceChildren();
        net.hidden = !d.count;
        if (d.count) note(detail, 'Select a GO term in the plot or results table to inspect its linked genes.');
        if (!offset) {
          plot.replaceChildren();
          legend.replaceChildren();
          const rows = d.rows.slice(0, +top.value);
          if (rows.length) {
            const s = chart(plot, 990, 70 + rows.length * 33, 'GO term enrichment');
            s.style.minWidth = '780px';
            const ratio = (r) => +r.hit_n / +r.input_n,
              max = Math.max(0.001, ...rows.map(ratio)),
              size = Math.max(1, ...rows.map((r) => +r.hit_n));
            plotted = d.rows;
            const radius = (n) => 4 + 10 * Math.sqrt(n / size);
            // Keep the Demo's fixed adjusted-P scale across searches and studies.
            const color = (r) => {
              if (!valid(fdr(r))) return '#aaa';
              const t = Math.max(0, Math.min(1, (-Math.log10(+fdr(r)) - 1) / 5));
              const mid = [152, 122, 174];
              const a = t < 0.5 ? [57, 127, 186] : mid;
              const b = t < 0.5 ? mid : [214, 107, 128];
              return 'rgb(' + a.map((v, i) => Math.round(v + (b[i] - v) * (2 * t - (t < 0.5 ? 0 : 1)))).join(',') + ')';
            };
            for (let i = 0; i <= 5; i++) {
              const x = 460 + i * 98;
              svg(s, 'line', { x1: x, x2: x, y1: 8, y2: rows.length * 33 + 10, stroke: '#e6eaef' });
              label(s, x, rows.length * 33 + 30, fmt((max * i) / 5), { 'text-anchor': 'middle' });
            }
            rows.forEach((r, i) => {
              const y = 25 + i * 33,
                g = svg(s, 'g');
              label(g, 442, y + 4, pretty(r.term).slice(0, 52), { 'text-anchor': 'end' });
              svg(g, 'circle', {
                cx: 460 + (490 * ratio(r)) / max,
                cy: y,
                r: radius(+r.hit_n),
                fill: color(r), stroke: 'white', 'stroke-width': 2, 'data-term': r.go_id,
              });
              interactive(g, r.go_id + ' · ' + r.term + ' · ' + probability(fdr(r)), () => choose(r));
            });
            label(s, 706, rows.length * 33 + 56, 'Gene ratio · overlapping genes / input genes', { 'text-anchor': 'middle' });
            el(legend, 'i', 'sg-q-scale');
            el(legend, 'span', '', 'Adjusted P (log scale)   ≥ 0.1  →  3.16 × 10⁻⁴  →  ≤ 10⁻⁶');
            const counts = div(legend, 'mx-row sg-counts');
            counts.append('Overlapping genes');
            for (const n of new Set([1, Math.max(1, Math.round(size / 2)), size])) {
              const icon = chart(counts, 75, 32, n + ' overlapping genes');
              svg(icon, 'circle', { cx: 16, cy: 16, r: radius(n), fill: '#987aae' });
              label(icon, 35, 21, n);
            }
          } else {
            plotted = [];
            const filtered = filters.q || filters.f_ontology;
            const msg = !filtered && filters.fdr
              ? 'No GO terms pass the selected FDR cutoff (' + filters.fdr + ').'
              : filtered ? 'No archived GO terms match these filters.' : 'The archived GO table contains no terms.';
            note(plot, msg);
            if (filters.fdr || filtered) btn(plot, 'View all archived terms', () => {
              search.value = '';
              ont.value = 'ALL';
              cutoff.value = 'all';
              update();
            });
          }
        }
        status.textContent =
          d.count +
          (filters.fdr ? ' matching terms. ' : ' terms without FDR filtering. Check adjusted P values before interpretation. ') +
          'GO uses the archived gene set and background. SVG table filters do not change this analysis.';
        gridTable(
          list,
          d.rows,
          [
            ['GO ID', 'go_id'],
            ['Term', (r) => pretty(r.term)],
            ['Ontology', 'ontology'],
            ['Hits', 'hit_n'],
            ['Background', 'background_n'],
            ['Adjusted P', fdr, probability],
          ],
          choose,
        );
        nav.replaceChildren();
        list.hidden = !d.count;
        if (!d.count) return;
        btn(nav, 'Previous', () => update(null, offset - 100)).disabled = !offset;
        el(nav, 'span', '', d.count ? offset + 1 + '–' + (offset + d.rows.length) : '0');
        btn(nav, 'Next', () => update(null, offset + 100)).disabled = offset + 100 >= d.count;
        download(nav, 'GO-page', d.rows, ctx, archive, filters);
      } catch (error) {
        if (n === epoch && !ctx.signal.aborted) {
          status.textContent = 'Could not load the selected GO enrichment. ' + error.message;
          for (const target of [plot, legend, list, nav, detail]) target.replaceChildren();
          btn(nav, 'Retry', () => update(null, offset));
        }
      } finally {
        finish?.();
      }
    }
    update();
  }
  async function ranking(root, ctx, path) {
    const k = path ? 'sv' : 'sg',
      title = path ? 'Spatially Variable Pathways' : 'SVG';
    if (!path && !ctx.entry(title)) methods(root, ctx, title);
    const tools = div(root, path ? 'sv-tools' : 'sg-controls');
    sample(tools, ctx, path ? 'Sample' : 'Sample / Technology');
    const requested = !path && new URL(location.href).searchParams.get('gene')?.trim();
    let queryNote;
    if (requested) {
      queryNote = note(root, '');
      const link = new URL('details.html', location.href);
      link.search = location.search;
      link.searchParams.set('dataset', ctx.id);
      link.searchParams.set('gene', requested);
      link.searchParams.set('layer', 'gene');
      link.hash = 'spatial-map';
      el(queryNote, 'a', '', 'Check ' + requested + ' expression in Sample Overview').href = link.href;
    }
    if (!ctx.entry(title)) return warn(root, 'No ' + title + ' result for this sample.');
    if (path) select(tools, 'Pathway score display', ['Archived gene-set activity']);
    const metric = select(tools, path ? 'Spatial variability method' : 'SVG Method', ['Moran’s I · recorded graph']);
    const cutoff = select(
      tools,
      path ? 'FDR cutoff' : 'SVG FDR cutoff',
      [
        [0.001, '.001'],
        [0.01, '.01'],
        [0.05, '.05'],
        [0.1, '.1'],
        ['all', 'All'],
      ],
      0.05,
      paint,
    );
    const evidence = path
      ? select(
          tools,
          'Evidence filter',
          [
            ['all', 'Include untested candidates'],
            ['tested', 'Tested FDR-pass only'],
            ['any', 'All ranked pathways'],
          ],
          'all',
          paint,
        )
      : null;
    methods(root, ctx, title, path ? 'Methodology · activity vs spatial variability' : 'Methodology', path);
    const pair = div(root, k + '-grid'),
      left = card(pair, k, path ? 'SVP Ranking Table' : 'SVG Ranking Table'),
      right = card(pair, k, 'Spatial map');
    const heading = right.firstChild;
    heading.className = 'mx-map-title';
    let rows = [];
    let ready = false;
    const search = input(
      left,
      path ? 'Search pathway' : 'Search candidate gene',
      path ? 'Pathway name' : 'KRT14, COL1A1…',
      paint,
    );
    const count = note(left, ''),
      list = div(left),
      slot = div(right),
      read = note(right, '');
    const lower = div(root);
    if (!path) go(lower, ctx);
    count.textContent = 'Loading the ranking and spatial coordinates…';
    const scope = window.STScopeData[ctx.id];
    const separate = !path && window.STScope.svgSeparate(scope);
    const [current, records, historical] = await Promise.all([
      geometry(ctx), ctx.all(title), separate ? ctx.read('svg-map') : null,
    ]);
    let a = current;
    if (separate) {
      const {ids, x, y} = historical;
      const shown = new Set(current.ids);
      if (historical.scope_revision !== window.STScope.revision || !historical.axis_key ||
          ids.length !== scope.svg || new Set(ids).size !== ids.length ||
          shown.size !== scope.map || ids.filter(id => shown.has(id)).length !== scope.svgOverlap ||
          [x,y].some(c => c.length !== ids.length || !c.every(Number.isFinite)))
        throw Error('The SVG and expression maps do not match the reviewed observation lists.');
      a = {...historical, fov:ids.map(() => ''), layers:{}, displayUnit:current.displayUnit,
        notes:{gene:historical.scale}};
      a.registered = window.STHistology.axis(ctx.id, a, ctx.signal);
      note(right, 'SVG input · ' + historical.scale);
    }
    const adjusted = records.some(r => 'I_adjusted_for_log_depth' in r || 'depth_adjusted_I' in r);
    if (adjusted) {
      choices(metric, ['Moran’s I · depth adjusted']);
      note(left, 'The host panel was adjusted for log depth. Recorded zero P values indicate numerical underflow.');
    }
    rows = path ? records.map(r => ({
      ...r, pathway:r.pathway ?? r.program, symbols:r.symbols ?? r.measured_symbols,
      detected_members:r.detected_members ?? r.measured_members,
    })) : records;
    ready = true;
    rows.sort((r, s) => cmp(moran(s), moran(r)));
    let selected = null, filteredRows = [],
      ticket = 0,
      region = null,
      regions = [],
      redrawHeat = () => {};
    const map = spatialMap(slot, a, {
      continuous: true,
      path,
      signal: ctx.signal,
      clear: () => {
        region = null;
        map.highlight(null);
      },
      pick: (_, i) => {
        if (path) {
          region = layer(a, 'domain')[i];
          map.highlight(region);
        }
      },
    });
    if (!path && !separate) methods(right, ctx, 'Spatial Expression');
    const key = (r) => (path ? r.pathway : gene(r));
    async function choose(r) {
      const n = ++ticket;
      selected = r;
      heading.textContent = pretty(key(r)) + (path ? ' · Activity' : ' · Spatial Expression');
      read.textContent = 'Loading measured values…';
      slot.hidden = true;
      try {
        let values,
          coverage = '',
          sampled = false;
        if (path) {
          const d = await ctx.table('Activity map', { target: r.pathway, limit: 1, plot: 1 }),
            byId = new Map(d.chart.map((x) => [x.obs_id || x.cell_id, x.activity]));
          if (byId.has(undefined) || byId.size !== d.chart.length)
            throw Error('The activity map has ambiguous observation IDs.');
          values = a.ids.map((id) => byId.get(id) ?? null);
          if (!values.some(valid))
            throw Error('No measured activity aligned to this map. See the full result table.');
          if (d.stride > 1) sampled = true;
          if (sampled)
            coverage =
              ' The archive displays a sampled activity layer (' + d.chart.length + ' of ' + d.count + ').';
        } else if (separate) {
          const d = await ctx.read('svg-gene', {target:key(r)});
          if (d.scope_revision !== window.STScope.revision || d.axis_key !== a.axis_key ||
              d.target !== key(r) || d.values.length !== a.ids.length || !d.values.every(Number.isFinite))
            throw Error('The SVG gene and coordinate lists differ.');
          values = d.values;
        } else values = await expression(ctx, key(r));
        if (n !== ticket) return;
        slot.hidden = false;
        map.set(values, path ? 'Archived pathway activity' : window.STReview.english(a.notes?.gene || 'Recorded expression'));
        read.textContent =
          values.filter(valid).length.toLocaleString() +
          ' measured ' + a.displayUnit.toLowerCase() + 's. Grey indicates missing or undisplayed values.' +
          coverage;
        if (separate) {
          const link = new URL('details.html', location.href);
          link.search = new URLSearchParams({dataset:ctx.id, layer:'gene', gene:key(r)});
          link.hash = 'spatial-map';
          el(read, 'a', '', ' Compare with the current expression map').href = link.href;
        }
        if (sampled)
          btn(read, 'Load all recorded positions', async (e) => {
            const button = e.currentTarget;
            button.disabled = true;
            button.textContent = 'Loading archived pages…';
            try {
              const all = await ctx.all('Activity map', { target: r.pathway });
              if (n !== ticket) return;
              const pairs = new Map(all.map((row) => [row.obs_id || row.cell_id, row.activity]));
              if (pairs.has(undefined) || pairs.size !== all.length) throw Error();
              const full = a.ids.map((id) => pairs.get(id) ?? null);
              map.set(full, 'Archived pathway activity');
              read.firstChild.textContent =
                full.filter(valid).length.toLocaleString() +
                ' measured positions. Grey indicates missing values.';
              button.remove();
            } catch {
              button.textContent = 'Retry loading all positions';
              button.disabled = false;
            }
          });
        if (path && r.symbols) {
          const d = details(read, 'Detected members');
          geneList(d, ctx, r.symbols.split('|'));
        }
      } catch (e) {
        if (n === ticket) read.textContent = e.message;
      }
    }
    function paint() {
      if (!ready || !rows.length) return;
      const q = search.value.toLowerCase().trim();
      const shown = rows.filter((r) => {
        const tested = valid(fdr(r));
        return (
          String(key(r)).toLowerCase().includes(q) &&
          (evidence?.value === 'any' ||
            (tested ? cutoff.value === 'all' || +fdr(r) <= +cutoff.value : evidence?.value !== 'tested'))
        );
      });
      count.textContent =
        shown.length +
        ' shown / ' +
        rows.length +
        ' candidates.' +
        (path ? '' : ' Search affects the table only.');
      filteredRows = shown;
      if (!shown.includes(selected)) choose(shown[0] || rows[0]);
      if (!shown.length) count.textContent += ' The map shows the leading unfiltered candidate.';
      gridTable(
        list,
        shown,
        [
          [path ? 'Pathway Name' : 'Gene', (r) => pretty(key(r))],
          ['Moran’s I', moran, fmt],
          ...(path ? [['Gene Count', 'detected_members']] : []),
          ['Adjusted P', fdr, probability],
        ],
        row => {
          if (!path) {
            const url=new URL(location.href);
            url.searchParams.set('gene',key(row));
            url.searchParams.set('layer','gene');
            history.replaceState(history.state,'',url);
            document.dispatchEvent(new CustomEvent('multisaid:spatial-feature',{detail:{gene:key(row)}}));
            if (queryNote) queryNote.hidden=true;
          }
          choose(row);
        },
        selected,
        1000,
      );
      redrawHeat();
    }
    if (!rows.length) {
      count.textContent = 'No archived candidates.';
      return warn(left, 'The recorded screen contains no candidates.');
    }
    if (requested) {
      const match = rows.find((r) => gene(r) === requested) ||
        rows.find((r) => String(gene(r)).toLowerCase() === requested.toLowerCase());
      if (match) {
        if (valid(fdr(match)) && +fdr(match) > +cutoff.value) cutoff.value = 'all';
        choose(match);
        queryNote.prepend('Requested gene selected at initial load. Check its adjusted P value in the ranking. ');
      } else {
        queryNote.prepend(requested + ' is outside this SVG ranking. The map below follows the ranked table. ');
      }
    }
    paint();
    if (path) {
      if (!ctx.entry('Region means'))
        return note(lower, 'No compatible regional activity means were archived. Individual activity maps remain available.');
      const panel = card(lower, 'sv', 'Pathway × Region Heatmap'),
        tools = div(panel, 'sv-tools');
      const top = select(tools, 'Top pathways', [10, 15, 20], 15, () => redrawHeat()),
        order = select(
          tools,
          'Column order',
          [
            ['rank', 'Moran’s I descending'],
            ['peak', 'Activity pattern (peak domain)'],
          ],
          'rank',
          () => redrawHeat(),
        );
      const h = div(panel);
      regions = await ctx.all('Region means');
      redrawHeat = () => {
        const names = filteredRows
          .filter((r) => regions.some((x) => x.pathway === r.pathway))
          .slice(0, +top.value)
          .map(key);
        if (order.value === 'peak') {
          const peak = (k) =>
            regions.filter((r) => r.pathway === k).sort((a, b) => +b.mean_activity - +a.mean_activity)[0]
              ?.region;
          names.sort((a, b) => cmp(peak(a), peak(b)));
        }
        heat(
          h,
          regions.filter((r) => names.includes(r.pathway)),
          unique(regions.map((r) => r.region)),
          names.map(pretty),
          (r) => r.region,
          (r) => pretty(r.pathway),
          (r) => r.relative_z_across_regions_ddof0,
          (r) => {
            region = r.region;
            map.highlight(region);
            choose(rows.find((x) => x.pathway === r.pathway));
            right.scrollIntoView({ block: 'center' });
          },
          { pathway: true, diverge: true, title: 'Relative activity across regions (z score)' },
        );
      };
      redrawHeat();
      methods(panel, ctx, title, 'Heatmap methodology & annotation provenance');
    }
  }
  async function domains(root, ctx) {
    const tools = div(root, 'dm-tools');
    sample(tools, ctx);
    const display = select(tools, 'Domain display', ['Domain Overlay']);
    methods(root, ctx, 'Spatial Domains', 'Methodology · Labels and descriptive markers', true);
    if (!ctx.entry('Spatial Domains')) return warn(root, 'No spatial domain assignments for this sample.');
    const [a, rows] = await Promise.all([
      geometry(ctx),
      ctx.entry('Cluster Markers') ? ctx.all('Cluster Markers') : [],
    ]);
    const values = layer(a, 'domain'),
      n = counts(values),
      keys = [...n.keys()].sort(cmp),
      group = (r) => marker(r).domain;
    const cp10k = rows.some(r => r.mean_CP10k_in != null);
    const detections = rows.some(r => valid(marker(r).detected));
    // The signed ranking supplies explicit ranks, or descending CP10k
    // enrichment on the host-only panel. Keep ties in source order.
    const ranked = new Map(keys.map(key => [key, []]));
    for (const r of rows) ranked.get(group(r))?.push(r);
    for (const list of ranked.values()) list.sort((a, b) =>
      cp10k ? +marker(b).effect - +marker(a).effect : +a.rank - +b.rank);
    const top = keys.map(k => ranked.get(k).slice(0, 5).map(gene));
    if (!keys.length) return warn(root, 'No spatial domain labels on this observation axis.');
    const pair = div(root, 'dm-top'),
      left = card(pair, 'dm', 'Spatial Domain Map'),
      right = card(pair, 'dm', 'Domain Information'),
      info = div(right);
    const map = spatialMap(left, a, {
      domain: display,
      signal: ctx.signal,
      pick: (k) => {
        if (k != null) choose(k);
      },
    });
    map.set(values);
    methods(left, ctx, 'Spatial Domains');
    const below = div(root, 'dm-bottom'),
      ranking = card(below, 'dm', 'Domain-specific Marker Ranking'),
      plot = card(below, 'dm', 'Domain × Marker Gene Dot Plot');
    const search = input(ranking, 'Search marker', 'Gene name', paint);
    note(ranking, 'Archived ranking and original within-domain statistics.');
    const list = div(ranking);
    const open = genePanel(ctx, div(root));
    let current;
    const highlight = rows.length ? window.STDomainDots.mount(div(plot), {
      dataset: ctx.id, signal: ctx.signal, choose, open,
      check: d => d.axis_key === a.axis_key && d.domains.length === keys.length &&
        keys.every((key, i) => d.domains[i] === key && d.assigned[i] === n.get(key)) &&
        JSON.stringify(top) === JSON.stringify(d.top),
    }) : null;
    if (!highlight) note(plot, 'No marker ranking is available for these domains.');
    const explanation = details(plot, 'Expression and detection');
    note(explanation, 'Columns combine the first five ranked markers from each domain, without duplicates. ' +
      'Color shows the arithmetic mean of ' + (cp10k ? 'host counts per 10,000 host transcripts' :
        'ln(1 + counts per 10,000)') + ' across all measured observations in each domain, including measured zeros. ' +
      'Dot area shows the fraction with a positive count. An open circle marks zero detection. ' +
      'Unmeasured values are not counted as zeros.');
    if (ctx.id.includes(':S-BIAD2376:')) note(explanation,
      'This plot uses the original domain cohort, including observations in the supplemental counts matrix. ' +
      'The spatial gene viewer uses a stricter cell filter.');
    if (rows.some(r => r.target_mean != null)) note(explanation,
      'The archived ranking may use a different observation set. This plot uses the current domain assignments.');
    function choose(k) {
      current = k;
      highlight?.(k);
      map.highlight(k);
      info.replaceChildren();
      const filtered = ranked.get(k);
      gridTable(
        info,
        [
          ['Domain ID', k],
          ['Biological Annotation', 'Recorded spatial domain'],
          ['Observation Count', n.get(k)],
          ['Percentage of Map', ((100 * n.get(k)) / a.ids.length).toFixed(1) + '%'],
          ...(window.STScopeData[ctx.id].domain < a.ids.length ? [
            ['Percentage of Assigned Positions', ((100 * n.get(k)) / window.STScopeData[ctx.id].domain).toFixed(1) + '%'],
            ['Unassigned on Map', a.ids.length - window.STScopeData[ctx.id].domain],
          ] : []),
          ['Top Marker Genes', filtered.slice(0, 5).map(gene).join(', ') || 'Unavailable'],
          ['Clustering Method', window.STReview.english(a.notes.domain || 'See methodology')],
          ['Annotation Confidence', 'Interpret with the sample-specific evidence.'],
          ['Evidence / Crosswalk', 'Matched on the reviewed observation axis.'],
        ],
        [
          ['', (r) => r[0]],
          ['', (r) => r[1]],
        ],
      );
      const head = info.querySelector('thead');
      if (head) head.hidden = true;
      paint();
    }
    function paint() {
      const q = search.value.trim().toLowerCase(),
        local = ranked.get(current).filter(r => String(gene(r)).toLowerCase().includes(q));
      if (!ranked.get(current).length) {
        list.replaceChildren();
        return note(list, 'No markers met the ranking criteria in this domain.');
      }
      gridTable(
        list,
        local,
        [
          ...(rows.some(r => r.rank != null) ? [['Rank', 'rank']] : []),
          ['Gene', gene],
          [cp10k ? 'CP10k in' : 'Mean in', r => marker(r).mean, fmt],
          [cp10k ? 'CP10k out' : 'Mean out', r => marker(r).other, fmt],
          [cp10k ? 'log2 ratio (mean CP10k + 1)' : 'Difference', r => marker(r).effect, fmt],
          ...(detections ? [['Detected', r => marker(r).detected, fmt]] : []),
        ],
        (r) => open(gene(r)),
      );
    }
    choose(keys[0]);
  }
  function composition(a, group) {
    const n = layer(a, group),
      cell = layer(a, 'cell'),
      by = new Map();
    for (let i = 0; i < n.length; i++) {
      if (n[i] == null || cell[i] == null) continue;
      if (!by.has(n[i])) by.set(n[i], new Map());
      const m = by.get(n[i]);
      m.set(cell[i], (m.get(cell[i]) || 0) + 1);
    }
    const names = unique(cell);
    return [...by].flatMap(([group, m]) => {
      const weight = [...m.values()].reduce((a, b) => a + b, 0);
      return names.map((type) => ({ group, type, weight, value: (m.get(type) || 0) / weight }));
    });
  }
  function relative(rows) {
    const sums = new Map(), weights = new Map();
    for (const r of rows) {
      if (!valid(r.value) || !valid(r.weight) || r.weight <= 0) continue;
      sums.set(r.type, (sums.get(r.type) || 0) + r.value * r.weight);
      weights.set(r.type, (weights.get(r.type) || 0) + r.weight);
    }
    return r => sums.get(r.type) > 0 ? r.value * weights.get(r.type) / sums.get(r.type) : null;
  }
  async function niches(root, ctx) {
    const tools = div(root, 'nc-tools');
    sample(tools, ctx, 'Sample');
    methods(root, ctx, 'Niche Discovery', 'Methodology & interpretation', true);
    const model = ctx.meta.composition;
    const nicheFeature = ctx.meta.features.find(f => f.feature === 'Niche Discovery');
    if (!ctx.entry('Niche Discovery') || (model && Number(nicheFeature?.has_usable_result) === 0)) {
      const reason = nicheFeature?.limitations || model?.reason;
      return warn(root, 'No applicable niche assignment for this sample.' + (reason ? ' ' + window.STReview.english(reason) : ''));
    }
    const a = layerAxis(await geometry(ctx), 'niche'),
      values = layer(a, 'niche').map(v => v == null ? null : String(v)),
      keys = unique(values).sort(cmp);
    if (!keys.length) return warn(root, a.compositionError || 'No niche labels on this observation axis.');
    const pair = div(root, 'nc-top'),
      left = card(pair, 'nc', 'Niche Spatial Map'),
      right = card(pair, 'nc', 'Niche × Cell-type Composition');
    let current = keys[0],
      markerSelect,
      drawMarkers = () => {};
    function choose(k) {
      if (k == null) return;
      current = k;
      map.highlight(k);
      if (markerSelect) markerSelect.value = k;
      drawMarkers();
    }
    const map = spatialMap(left, a, {
      niche: true,
      signal: ctx.signal,
      name: (k) => 'Niche ' + k,
      pick: choose,
    });
    map.set(values);
    map.highlight(current);
    const mixed = isMixture(model);
    const signal = model?.kind === 'abundance';
    const field = signal ? 'mean_signal_index' : 'mean_RNA_fraction';
    let rows = [];
    const table = ctx.meta.options.find(o => o.title === 'Composition' && o.feature === 'Niche Discovery');
    if (table) {
      const raw = await ctx.all(table);
      const centers = counts(values);
      rows = raw.map(r => ({
        group: String(r.niche),
        type: first(r, 'cell_type', 'lineage', 'marker_group', 'label', 'reference_label'),
        weight: +first(r, 'observations', 'centers'),
        value: mixed ? r[field] : first(r, 'fraction', 'mean_RNA_fraction', 'share_resolved_local_profiles'),
      })).filter(r => r.type && valid(r.value) && centers.has(r.group))
        .map(r => ({ ...r, value: +r.value }));
      if (mixed && rows.some(r => !model.valid_features.includes(r.type) ||
          r.weight !== centers.get(r.group) || r.value < 0 || r.value > 1.00001))
        throw Error('The niche means and their supported observation counts do not match the selected model.');
    }
    let indexTitle = 'Composition (%)';
    if (mixed) {
      const quantile = model.method === 'ganier_cell2location' ? 'q05' : 'q50';
      indexTitle = signal ? 'Mean ' + quantile + ' signal index × 100' : 'Mean RNA contribution (%)';
      right.querySelector('h3').textContent = signal ? 'Niche × Relative Signal' : 'Niche × RNA Contribution';
      note(right, modelName(model) + ' · ' + scaleName(model.scale) + '. ' + (signal
        ? 'Each spot’s ' + quantile + ' signal is divided by the sum of its subtype signals before averaging within a niche. This descriptive index does not estimate cell fractions or a joint posterior.'
        : 'Means use the original fitted RNA weights. Only validated lineages are shown, so totals may be below 100%.'));
      if (!rows.length) note(right, 'No verified composition means for the selected model.');
    } else if (!rows.length) {
      rows = composition(a, 'niche');
      note(right, 'Shares of recorded labels among assigned observations.');
    }
    const options = div(right, 'nc-tools'),
      view = select(options, 'View', ['Heatmap', 'Stacked Bar Plot'], 'Heatmap', draw),
      metric = select(options, 'Metric', [['Composition', indexTitle], 'Enrichment ratio'], 'Composition', draw);
    options.hidden = !rows.length;
    const plot = div(right);
    const canFocus = new Set(layer(a, 'cell'));
    if (rows.length) note(right, 'The ratio compares each niche with the observation-weighted mean for that feature. Selecting a feature highlights matching labels when present.');
    function draw() {
      plot.replaceChildren();
      if (!rows.length) return;
      const ratio = metric.value === 'Enrichment ratio',
        value = ratio ? relative(rows) : r => 100 * r.value;
      // Enrichment ratios have no common denominator and must never be stacked.
      view.disabled = ratio;
      if (ratio) view.value = 'Heatmap';
      if (ratio && !rows.some(r => valid(value(r)))) return note(plot, 'No positive reference means for these features.');
      const types = unique(rows.map((r) => r.type)),
        pick = (r) => {
          choose(r.group);
          const name = canFocus.has(r.type) ? r.type : window.STScope.standard(ctx.id,r.type);
          map.focus(name !== 'Unmapped' && canFocus.has(name) ? name : null);
        };
      if (view.value === 'Heatmap' || !rows.length)
        heat(
          plot,
          rows,
          keys,
          types,
          (r) => r.group,
          (r) => r.type,
          value,
          pick,
          {
            numbers: true,
            min: 0,
            max: ratio ? undefined : 100,
            title: ratio ? 'Enrichment ratio' : indexTitle,
          },
        );
      else {
        const s = chart(plot, 510, keys.length * 38 + 35, indexTitle);
        const max = 100;
        note(plot, indexTitle + ' · fixed range 0–100');
        keys.forEach((k, i) => {
          let x = 88;
          label(s, 4, 34 + 38 * i, 'Niche ' + k);
          rows
            .filter((r) => r.group === k)
            .forEach((r) => {
              const w = (400 * (value(r) || 0)) / max;
              interactive(
                svg(s, 'rect', {
                  x,
                  y: 16 + 38 * i,
                  width: w,
                  height: 26,
                  fill: palette[types.indexOf(r.type) % palette.length],
                }),
                r.type + ' · ' + fmt(value(r)),
                () => pick(r),
              );
              x += w;
            });
        });
        const legend = div(plot, 'mx-legend');
        types.forEach((k, i) => {
          const b = btn(legend, k, () => map.focus(k));
          b.disabled = !canFocus.has(k);
          b.style.borderLeft = '5px solid ' + palette[i % palette.length];
        });
      }
    }
    draw();
    const panel = card(
        root,
        'nc',
        a.layers.cluster ? 'Cell-type-specific Niche Marker Comparison' : 'Niche-associated Markers',
      ),
      toolbar = div(panel, 'nc-tools');
    markerSelect = select(
      toolbar,
      'Niche',
      keys.map((k) => [k, 'Niche ' + k]),
      current,
      () => choose(markerSelect.value),
    );
    select(toolbar, 'Comparison', ['Archived contrast']);
    const search = input(toolbar, 'Gene search', 'Gene name', () => drawMarkers()),
      sort = select(
        toolbar,
        'Sort',
        ['Effect size ↓', 'Gene A–Z', 'Mean expression ↓'],
        'Effect size ↓',
        () => drawMarkers(),
      );
    const pair2 = div(panel, 'nc-bottom'),
      list = div(pair2),
      side = div(pair2),
      heading = el(side, 'h3', '', 'Effect size vs Mean Expression'),
      scatter = div(side),
      open = genePanel(ctx, div(root));
    const entry = ctx.entry('Niche markers') || ctx.entry('Markers');
    if (!entry) {
      side.hidden = toolbar.hidden = true;
      return note(list, 'Niche assignments are available without a separate marker ranking for this sample.');
    }
    const markers = await ctx.all(entry),
      groupOf = r => first(r, 'marker_group', 'cell_type_scope', 'cell_type'),
      groups = unique(markers.map(groupOf)).filter(k => k !== 'mixed spatial units');
    const type = groups.length
      ? select(toolbar, 'Cell type', [['', 'All recorded types'], ...groups], '', () => drawMarkers())
      : null;
    const effect = (r) =>
        first(r, 'difference_log2_1p_cp10k', 'mean_donor_delta_log2_1p_CP10k', 'difference', 'logFC'),
      mean = (r) => first(r, 'selected_cp10k', 'mean_in', 'mean_expression');
    drawMarkers = () => {
      const filtered = markers.filter(
        (r) =>
          (!type?.value || groupOf(r) === type.value) &&
          String(r.niche) === String(current) &&
          String(gene(r)).toLowerCase().includes(search.value.toLowerCase().trim()),
      );
      filtered.sort((a, b) =>
        sort.selectedIndex === 1
          ? cmp(gene(a), gene(b))
          : sort.selectedIndex === 2
            ? cmp(mean(b), mean(a))
            : cmp(effect(b), effect(a)),
      );
      const hasMean = filtered.some((r) => valid(mean(r))),
        cols = [
          ['Gene', gene],
          ['Effect', effect, fmt],
        ];
      if (hasMean) cols.push(['Mean', mean, fmt], ['Other', 'other_cp10k', fmt]);
      if (groups.length) cols.push(['Group', groupOf]);
      if (filtered.some(r => valid(r.matched_donors))) cols.push(['Matched donors', 'matched_donors']);
      gridTable(list, filtered, cols, (r) => open(gene(r)));
      heading.textContent = hasMean ? 'Effect size vs Mean Expression' : 'Effect size vs Matched Donors';
      dots(
        scatter,
        filtered,
        hasMean ? mean : (r) => r.matched_donors,
        effect,
        gene,
        hasMean ? 'Mean expression' : 'Matched donors',
        'Effect size',
        () => map.colors().get(current),
        (r) => open(gene(r)),
      );
    };
    drawMarkers();
    methods(panel, ctx, 'Niche Discovery');
  }
  const compositionRevision = 'st-composition-20261218-v1';
  const isMixture = m => m?.kind === 'rna' || m?.kind === 'abundance';
  const scaleName = scale => ({
    native_cell: 'Cell', native_visium: 'Spot', grid32um: '32 µm grid bin', connected_visium_pool: 'Adjacent spot pool',
  })[scale];
  const modelName = model => ({
    ganier_cell2location: 'Author cell2location · q05',
    cell2location_prior10: 'Project cell2location · q50 (prior 10)',
    candidate: 'Robust NNLS',
    legacy_comparable: 'Study-balanced NNLS',
    none: 'No validated lineage',
  })[model.method] || pretty(model.method);
  function supportedComposition(ctx) {
    const m = ctx.meta.composition;
    return isMixture(m) && m.revision === compositionRevision && m.method !== 'none' &&
      +m.supported > 0 && Array.isArray(m.valid_features) && m.valid_features.length > 0;
  }
  function modelNote(m) {
    if (!isMixture(m)) return '';
    if (!+m.supported) return m.reason || 'No lineage passed validation. All units remain unresolved.';
    const meaning = m.kind === 'rna'
      ? 'Relative RNA contributions on the measured genes. Validated lineages retain their original weights and may sum to less than one.'
      : m.method === 'ganier_cell2location'
        ? 'Marginal fifth percentiles summarize conservative subtype signals. Do not add them to estimate a total.'
        : 'Posterior medians are model estimates. The reference lacks adipocytes.';
    return modelName(m) + ' · ' + scaleName(m.scale) + '. ' + meaning + ' These values are not cell fractions.';
  }
  function mappingNote(m) {
    if (!isMixture(m)) return '';
    const n = x => Number(x).toLocaleString('en-US');
    const feature = m.kind === 'rna' ? 'RNA contribution' :
      (m.method === 'ganier_cell2location' ? 'marginal q05 signal' : 'posterior median signal');
    return n(m.rows) + ' units · ' + n(m.supported) + ' supported · ' + n(m.resolved) +
      ' dominant labels. ' + (+m.supported
        ? 'Labels identify the dominant ' + feature + ' in mixed units. Label percentages describe locations, not cell fractions. '
        : '') +
      (+m.resolved < +m.rows ? 'Units without sufficient support or a clear leader remain unresolved.' : '');
  }
  async function readAbundance(ctx) {
    const model = ctx.meta.composition;
    if (!supportedComposition(ctx))
      throw Error(model?.reason || 'No validated deconvolution for this sample.');
    const data = await ctx.read('composition');
    ctx.signal.throwIfAborted();
    if (data.dataset !== ctx.id || data.version !== ctx.meta.version ||
        data.composition_revision !== compositionRevision || data.sources?.length !== 1 ||
        (data.composition && data.composition.matrix_sha256 !== model.matrix_sha256))
      throw Error('The composition result does not match the current sample and revision.');
    const [s] = data.sources;
    const permitted = new Set(model.valid_features);
    if (s.method !== model.method || s.scale !== model.scale || !scaleName(s.scale) ||
        !s.lineages?.length || s.fields?.length !== s.lineages.length ||
        new Set(s.lineages).size !== s.lineages.length || s.lineages.length !== permitted.size ||
        s.lineages.some(k => !permitted.has(k)) || s.rows?.length !== +model.supported ||
        new Set(s.rows.map(r => r[0])).size !== s.rows.length ||
        s.rows.some(r => !r[0] || !valid(r[1]) || !valid(r[2]) || r.length !== 4 + s.lineages.length ||
          r.slice(4).some(v => !valid(v) || +v < 0)))
      throw Error('The composition units or validated lineages disagree with the selected model.');
    return { data, key: data.composition_revision + '/' + model.method };
  }
  async function abundance(host, ctx) {
    const model = ctx.meta.composition;
    const title = model.kind === 'rna' ? 'RNA contribution' : 'Estimated abundance';
    const status = note(host, 'Loading supported estimates…');
    const cached = await ctx.abundance;
    if (ctx.signal.aborted) return;
    const payload = cached || await readAbundance(ctx);
    const parent = await geometry(ctx).catch(() => null);
    if (ctx.signal.aborted) return;
    const { data, key } = payload;
    const catalog = new Map();
    for (const source of data.sources) {
      source.lineages.forEach((lineage, i) => catalog.set(lineage, { source, i }));
    }
    const names = [...catalog.keys()].sort(cmp);
    status.remove();
    const bar = div(host, 'mx-tools');
    const lineage = select(bar, 'Lineage', names, names[0], show);
    const exportSlot = div(bar, 'mx-row');
    const explanation = note(host, '');
    const pair = div(host, 'mx-pair');
    const mapBox = card(pair, 'dm', title + ' by location');
    const tableBox = card(pair, 'dm', 'Supported observations');
    const hint = note(tableBox, '');
    const grid = div(tableBox);
    let current, plot, stop;
    const clear = () => stop?.abort();
    ctx.signal.addEventListener('abort', clear, { once: true });
    function show() {
      const { source: s, i } = catalog.get(lineage.value);
      const values = s.rows.map(r => r[4+i]);
      const scale = scaleName(s.scale);
      const units = s.rows.length.toLocaleString('en-US');
      explanation.textContent = (host.classList.contains('mx-abundance') ? '' : modelNote(model) + ' ') +
        'Only supported units are shown. Missing locations are not zero.' +
        (s.scale === 'native_visium' ? '' : ' Estimates apply to pools only.');
      if (current !== s) {
        clear();
        stop = new AbortController();
        current = s;
        mapBox.replaceChildren();
        el(mapBox, 'h3', '', title + ' by location');
        const axis = { ids:s.rows.map(r=>r[0]), x:s.rows.map(r=>r[1]), y:s.rows.map(r=>r[2]),
          fov:[], layers:{}, displayUnit:scale, coordinates:s.coordinates };
        axis.dataset = ctx.id;
        axis.registered = window.STHistology.axis(ctx.id, axis, stop.signal, parent);
        plot = spatialMap(mapBox, axis, { continuous:true, title, signal:stop.signal });
      }
      plot.set(values, lineage.value + ' · ' + s.valueUnit);
      hint.textContent = units + ' supported units · ' + s.coordinates + '.';
      const rows = s.rows.map(([unit_id,x,y,native_members],j) => ({
        unit_id,x,y,native_members,lineage:lineage.value,estimate:values[j],unit:s.unit,
        method:s.method,composition_revision:data.composition_revision,scale:s.scale,kind:model.kind,
        value_unit:s.valueUnit,coordinate_units:s.coordinates,source_field:s.fields[i],
      }));
      gridTable(grid, rows, [['Unit','unit_id'],['Estimate','estimate',fmt],['X','x',fmt],['Y','y',fmt],['Members','native_members']], null, null, 20);
      exportSlot.replaceChildren();
      download(exportSlot, model.kind + '-' + lineage.value, rows, ctx,
        {id:key,title:lineage.value,status:data.mode}, {lineage:lineage.value,scale:s.scale,method:s.method});
    }
    show();
  }
  async function cells(root, ctx) {
    const resource = ctx.meta.features.find(f => f.feature === 'Deconvolution');
    const model = ctx.meta.composition;
    const mixed = isMixture(model);
    const supported = supportedComposition(ctx);
    const labelView = mixed ? 'Label frequencies' : 'Composition';
    const estimateView = model?.kind === 'rna' ? 'RNA contribution' : 'Abundance';
    ctx.supportsAbundance = supported;
    const qualification = window.STScope?.qualification?.(ctx.id);
    if (mixed && qualification) note(root, qualification);
    const tools = div(root, 'mx-tools');
    sample(tools, ctx, 'Sample');
    if (!ctx.entry('Cell-type Mapping')) {
      if (supported) return abundance(root, ctx);
      return warn(root, window.STReview.english(model?.reason || 'No compatible cell assignments for this sample.'));
    }
    const nativeMap = await geometry(ctx);
    const a = layerAxis(nativeMap, 'cell'),
      values = layer(a, 'cell'),
      n = counts(values),
      types = [...n.keys()].sort(cmp);
    if (a.compositionError) return warn(root, a.compositionError);
    // Compare the archived model counts before grouping labels by reference name.
    const original = a.sourceCell ? a.sourceCell.codes.map(i => a.sourceCell.labels[i]) : values;
    if (model && (model.revision !== compositionRevision || a.ids.length !== +model.rows ||
        original.filter(v => v != null && v !== 'unresolved').length !== +model.resolved))
      return warn(root, 'The mapped labels do not match the selected composition revision or spatial units.');
    if (!types.length) return supported ? abundance(root, ctx) :
      warn(root, window.STReview.english(model?.reason || 'No recorded cell-type labels on the mapped observation axis.'));
    // The independent check is never a substitute for a fitted abundance
    // estimate. It only uses the recorded, version-matched observation axis.
    const check = div(root, 'st-marker-check');
    window.STReference?.control(check, ctx.id, nativeMap, showCheck);
    const hasLabels = !mixed || +model.resolved > 0;
    const modes = ['Spatial Map', ...(hasLabels ? ['Density Map', labelView, 'Enrichment'] : []),
      ...(supported ? [estimateView] : [])];
    const view = select(tools, 'View', modes, supported && !hasLabels ? estimateView : 'Spatial Map', draw);
    view.parentElement.hidden = modes.length === 1;
    const which = select(tools, mixed ? 'Dominant label' : 'Cell type', [['', 'All labels'], ...types], '', draw);
    if (mixed) {
      note(root, modelNote(model));
      note(root, mappingNote(model));
      if (+model.supported && model.reason)
        note(details(root, 'Model selection and limitations'), window.STReview.english(model.reason));
    } else {
      // The annotated layer note also contains the raw pipeline description.
      // Keep the full provenance in Overview and explain the counts here.
      note(root, qualification || window.STReview.english(a.notes?.cell || 'Recorded cell labels.'));
    }
    const sameDomainAxis = a.layers.domain && !a.layers.domain.axis;
    const incompatible = a.pooled
      ? 'Domain enrichment is unavailable. Cell labels use a separate grid and no validated domain assignment exists for these units.'
      : 'Domain enrichment requires domain labels on this observation axis.';
    if (!sameDomainAxis && hasLabels) {
      const option = view.querySelector('option[value="Enrichment"]');
      option.disabled = true;
      option.setAttribute('aria-disabled', 'true');
      note(root, incompatible);
    }
    const pair = div(root, 'mx-pair'),
      left = card(pair, 'dm', 'Spatial Map'),
      right = card(pair, 'dm', mixed ? 'Dominant Label Frequencies' : 'Cell-type Composition'),
      other = div(root);
    function pick(k) {
      if (checked) {
        const items = [...referenceBars.querySelectorAll('button')];
        const clear = items.some(b => b.dataset.key === k && b.getAttribute('aria-pressed') === 'true');
        map.highlight(clear ? null : k);
        for (const b of items) b.setAttribute('aria-pressed',String(!clear && b.dataset.key === k));
        return;
      }
      which.value = which.value === k ? '' : k || '';
      if (view.value !== 'Density Map') view.value = 'Spatial Map';
      draw();
    }
    const abundanceHost = div(root, 'mx-abundance');
    const referenceBars = div(right, 'mx-scroll');
    referenceBars.hidden = true;
    let checked = false;
    function showCheck(source) {
      checked = !!source.referenceMode;
      view.parentElement.hidden = checked || modes.length === 1;
      which.parentElement.hidden = checked || !hasLabels;
      referenceBars.hidden = !checked;
      for (const child of right.children) {
        if (child !== referenceBars && child !== right.firstChild) child.hidden = checked;
      }
      if (!checked) {
        left.firstChild.textContent = 'Spatial Map';
        map.highlight(null);
        right.firstChild.textContent = mixed ? 'Dominant Label Frequencies' : 'Cell-type Composition';
        map.set(values);
        draw();
        return;
      }
      pair.hidden = false;
      other.replaceChildren();
      abundanceHost.hidden = true;
      left.firstChild.textContent = source.layers.cell.title;
      right.firstChild.textContent = 'Share of all mapped observations';
      const labels = layer(source, 'cell');
      map.density(false);
      map.highlight(null);
      map.set(labels);
      referenceBars.replaceChildren();
      const tally = counts(labels);
      for (const [name, size] of [...tally].sort((a,b) => b[1] - a[1])) {
        const item = btn(referenceBars, name + ' · ' + size.toLocaleString('en-US') +
          ' (' + percent(100 * size / labels.length) + ')', () => pick(name));
        item.dataset.key = name;
        item.setAttribute('aria-pressed','false');
        item.style.borderLeft = '5px solid ' + map.colors().get(name);
      }
      note(referenceBars, labels.filter(x => x == null).length.toLocaleString('en-US') +
        ' positions lack corroborating evidence. Grey points remain in the denominator.');
    }
    let started = false;
    if (!mixed && resource?.status === 'exploratory_fits_only')
      note(root, 'No lineage passed the reference and spatial support criteria. Exploratory fits are excluded from the abundance map.');
    const percent = v => v > 0 && v < .05 ? '<0.05%' :
      v > 99.95 && v < 100 ? '>99.95%' : v.toFixed(1) + '%';
    const labelled = values.filter(v => v != null).length;
    const partial = labelled < a.ids.length;
    const coverage = 'Percentages use all ' + a.ids.length.toLocaleString('en-US') +
      (a.pooled ? ' ' + a.displayUnit + 's.' : ' mapped observations.') +
      (partial ? ' ' + labelled.toLocaleString('en-US') + ' have a recorded label. ' +
        (a.ids.length - labelled).toLocaleString('en-US') + ' have no recorded label and appear in grey on the spatial map.' : '') +
      (n.has('Unknown') ? ' “Unknown” is a recorded category.' : '') +
      (n.has('unresolved') ? ' Recorded labels include ' + n.get('unresolved').toLocaleString('en-US') +
        ' marked unresolved.' : '');
    if (partial || a.pooled) note(right, coverage);
    const map = spatialMap(left, a, { signal: ctx.signal, pick });
    map.set(values);
    const bars = div(right, 'mx-scroll');
    for (const k of types) {
      const b = btn(
        bars,
        k + ' · ' + n.get(k).toLocaleString('en-US') + ' (' + percent(100 * n.get(k) / a.ids.length) + ')' +
          (partial ? ' · ' + percent(100 * n.get(k) / labelled) + ' of labelled' : ''),
        () => pick(k),
      );
      b.style.cssText =
        'display:block;width:100%;text-align:left;margin-bottom:6px;border-left:5px solid ' +
        map.colors().get(k);
      b.dataset.key = k;
    }
    function draw() {
      if (checked) return;
      pair.hidden = view.value !== 'Spatial Map' && view.value !== 'Density Map';
      which.parentElement.hidden = pair.hidden || !hasLabels;
      abundanceHost.hidden = view.value !== estimateView;
      other.replaceChildren();
      if (!abundanceHost.hidden) {
        if (!started) {
          started = true;
          const open = () => {
            abundanceHost.replaceChildren();
            abundance(abundanceHost, ctx).catch(err => {
              if (ctx.signal.aborted) return;
              abundanceHost.replaceChildren();
              warn(abundanceHost, err.message);
              btn(abundanceHost, 'Retry', open);
            });
          };
          open();
        }
        return;
      }
      for (const b of bars.children) b.setAttribute('aria-pressed', b.dataset.key === which.value);
      if (!pair.hidden) {
        left.firstChild.textContent = view.value;
        map.highlight(which.value || null);
        map.density(view.value === 'Density Map');
        if (view.value === 'Density Map')
          note(
            other,
            'Density is a visual overlay of recorded label positions. Blur does not represent a fitted probability.',
          );
        return;
      }
      // The chart replaces the map pair. Keep the registered section
      // alongside the chart and remove the thumbnail on returning to a map.
      if (pair.querySelector('.st-tissue-pair') || abundanceHost.querySelector('.st-tissue-pair'))
        window.STHistology.context(other,ctx.id,ctx.signal);
      if (view.value === labelView) {
        note(other, coverage);
        const s = chart(other, 900, types.length * 42 + 24, labelView);
        types.forEach((k, i) => {
          const v = (100 * n.get(k)) / a.ids.length,
            g = svg(s, 'g');
          label(g, 5, 34 + i * 42, k);
          svg(g, 'rect', { x: 280, y: 15 + i * 42, width: 5.3 * v, height: 25, fill: map.colors().get(k) });
          label(g, 288 + 5.3 * v, 34 + i * 42, percent(v));
          interactive(g, k, () => pick(k));
        });
      } else {
        if (!sameDomainAxis) return warn(other, incompatible);
        const rows = composition(a, 'domain'),
          regions = unique(rows.map((r) => r.group));
        if (!regions.length) return warn(other, 'No compatible domain and cell labels.');
        const region = select(div(other, 'mx-tools'), 'Region', regions),
          table = div(other),
          ratio = relative(rows);
        region.onchange = () =>
          gridTable(
            table,
            rows.filter((r) => r.group === region.value),
            [
              ['Cell type', 'type'],
              ['Region proportion / pooled proportion', ratio, fmt],
            ],
            (r) => pick(r.type),
          );
        region.onchange();
        heat(
          div(other),
          rows,
          unique(rows.map((r) => r.group)),
          types,
          (r) => r.group,
          (r) => r.type,
          relative(rows),
          (r) => pick(r.type),
          { numbers: true, title: 'Domain label share / pooled label share' },
        );
        note(
          other,
          'Descriptive ratio among ' +
            [...new Map(rows.map(r => [r.group, r.weight])).values()].reduce((sum, n) => sum + n, 0).toLocaleString('en-US') +
            ' observations with both labels. No significance test is implied.',
        );
      }
    }
    draw();
    methods(root, ctx, 'Cell-type Mapping', 'Precomputed / On-demand / Required Data');
  }
  // Cross-study uses the same keyed axes, registered tissue and display scales.
  window.STSpatialViews = Object.freeze({
    context, spatialMap, geometry, expression, layerAxis, layer, readAbundance,
    supportedComposition, modelNote, mappingNote, scaleName,
  });
  let controller;
  function mount(meta) {
    if (!meta) return;
    controller?.abort();
    controller = new AbortController();
    const ctx = context(meta, controller.signal);
    labels.forEach((id, i) => {
      const section = document.getElementById(id);
      if (!section) return;
      const review = section.querySelector('.st-review[data-panel]');
      if (!review) return;
      let extra = section.querySelector(':scope > .mx-extra');
      if (!extra) {
        extra = el(section, 'details', 'mx-extra');
        el(extra, 'summary', '', 'Full result tables, downloads and additional views');
        const legacy = section.querySelector(':scope > .st-legacy');
        extra.append(review);
        if (legacy) {
          extra.append(legacy);
          if (legacy.open) extra.open = true;
        }
      }
      const open = () => {
        if (extra.open) review.dispatchEvent(new Event('st:open-review'));
      };
      if (id !== 'deg') {
        extra.ontoggle = open;
        open();
      }
      section.querySelector(':scope > .mx')?.remove();
      const root = div(null, 'mx ' + style[i]);
      section.insertBefore(root, extra);
      const loading = el(root, 'p', 'mx-pending', 'Loading reviewed results…');
      guard(root, () =>
        [(r, c) => deg(r, c, extra, review), (r, c) => ranking(r, c, false), (r, c) => ranking(r, c, true), domains, niches, cells][i](
          root,
          ctx,
        ),
      ).finally(() => {
        loading.remove();
        if (!ctx.signal.aborted && !root.querySelector('.st-tissue-pair'))
          root.prepend(window.STHistology.context(root,ctx.id,ctx.signal));
      });
    });
  }
  document.addEventListener('st:review-changing', () => controller?.abort());
  document.addEventListener('st:review-ready', (e) => mount(e.detail.meta));
  if (window.STReview?.meta) mount(window.STReview.meta);
})();
