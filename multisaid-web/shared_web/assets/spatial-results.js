/* Both sites use the reviewed results endpoint. Registered slides and the
   inventory remain usable if a reviewed result is unavailable. */
(() => {
  'use strict';
  const endpoint = '/api/review/spatial/analysis';
  const $ = (root, selector) => root.querySelector(selector);
  // Translate presentation only. Query keys and downloaded source rows stay unchanged.
  let terms = [];
  const english = value => {
    let s = String(value ?? '');
    if (!/\p{Script=Han}/u.test(s)) return s;
    for (const [original, label] of terms) s = s.replaceAll(original, label);
    return s.replace(/[\p{Script=Han}，、；。（）“”：]+/gu, '[source wording in export]');
  };
  const esc = value => raw(english(value));
  const raw = (v) =>
    String(v ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const add = (parent, tag, cls = '') => {
    const el = document.createElement(tag);
    el.className = cls;
    parent.append(el);
    return el;
  };
  const opt = (v, title, selected = false) =>
    `<option value="${raw(v)}" ${selected ? 'selected' : ''}>${esc(title)}</option>`;
  const field = (s) => s.replaceAll('_', ' ');
  const num = (v) => (v == null || !String(v).trim() || !Number.isFinite(Number(v)) ? null : Number(v));
  const short = (v, key) => window.STMeasure.isProbability(key) ? window.STMeasure.probability(v)
    : num(v) === null || !/[.eE]/.test(String(v)) ? v : window.STMeasure.number(v);
  const crop = (v, n = 29) => { const s=english(v); return s.length > n ? s.slice(0,n-1)+'…' : s; };
  const pick = (keys, names) => names.split(' ').find((k) => keys.includes(k));
  const palette = [
    '#1265ac',
    '#bd5230',
    '#138577',
    '#8251a4',
    '#aa7431',
    '#cb547b',
    '#487639',
    '#617fbc',
    '#b04b58',
    '#007e98',
    '#6b617f',
    '#985319',
  ];
  const groups = {
    deg: ['DEG'],
    'svg-go': ['SVG', 'GO Enrichment', 'Spatial Expression'],
    pathways: ['Spatially Variable Pathways'],
    domains: ['Spatial Domains', 'Cluster Markers'],
    niches: ['Niche Discovery'],
    'cell-distribution': ['Cell-type Mapping', 'Deconvolution'],
    neighborhood: ['Neighborhood Enrichment'],
    cci: ['Spatial CCI'],
    gradients: ['Spatial Gradients'],
    'roi-selection': ['Region Explorer', 'Spatial Expression'],
    'region-comparison': ['Region Comparison'],
    'cross-study-comparison': ['Cross-study Comparison'],
    'metadata-qc': ['QC', 'Normalization', 'Spatial Expression'],
    'region-markers': ['Cluster Markers'],
  };
  const legacy = {
    'svg-go': 'Registered tissue expression',
    domains: 'Registered tissue and stain coverage',
    neighborhood: 'Registered slide adjacency and local selection',
    'roi-selection': 'Draw and export regions on registered tissue',
    'region-comparison': 'Compare drawn regions',
    'cross-study-comparison': 'Compare measured features across two samples',
  };
  const ccBy = '<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>';
  function referenceNote(feature) {
    if (feature === 'Spatially Variable Pathways')
      return `<p>Scores use measured members of <a href="https://www.gsea-msigdb.org/gsea/msigdb_license_terms.jsp">MSigDB 2025.1 Hallmarks</a> (© 2004–2025 Broad Institute, MIT and Regents of the University of California, ${ccBy}).</p>`;
    if (['SVG', 'GO Enrichment', 'DEG'].includes(feature))
      return `<p>Where available, enrichment results use terms from the <a href="https://geneontology.org/docs/go-citation-policy/">Gene Ontology Consortium</a> (${ccBy}), filtered to the tested genes.</p>`;
    return '';
  }
  const reviewBadge = '<span class="sr-source">Reviewed results</span>', exportScope = 'reviewed';
  const initial = new URL(location.href);
  let samples = [],
    active = '',
    sampleRequest,
    revision = 0;
  const mounts = new Map(),
    pending = new WeakMap();
  async function api(params, signal) {
    const finish = window.MultiSAIDLoading?.start('Loading spatial results…', {signal, announce:false});
    try {
      return await readResult(params, signal);
    } finally {
      finish?.();
    }
  }
  async function readResult(params, signal) {
    const result = await window.readSpatialResource(endpoint + '?' + new URLSearchParams(params), {
      signal,
      cache: 'no-store',
    });
    if (!result.ok)
      throw Error(
        result.status === 400
          ? 'The selected feature is absent, ambiguous or incompatible with this result. Check its exact name and the available fields.'
          : 'This result could not be read. The public tissue tools remain available.',
      );
    const data = await result.json();
    if (params.dataset && data.dataset !== params.dataset)
      throw Error('Unexpected spatial dataset.');
    if (data.composition_revision && data.composition_revision !== 'st-composition-20261218-v1')
      throw Error('The composition reference has changed. Reload this sample.');
    if (params.view === 'overview-map')
      return window.STScope?.annotate?.(params.dataset, data) || data;
    if (params.view === 'review-index' && params.dataset && window.STScope)
      window.STScope.apply(data);
    return data;
  }
  function save(text, name, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  const records = (cols, rows) => rows.map((r) => Object.fromEntries(cols.map((k, i) => [k, r[i]])));
  const color = (v, lo, hi) => {
    if (num(v) === null) return '#e0e6eb';
    const t =
      lo < 0 ? Math.min(1, Math.abs(v) / Math.max(Math.abs(lo), Math.abs(hi))) : (v - lo) / (hi - lo || 1);
    return `hsl(${v < 0 ? 12 : 208} 65% ${93 - 58 * t}%)`;
  };
  const text = (x, y, s, attrs = '') => `<text x="${x}" y="${y}" ${attrs}>${esc(s)}</text>`;
  const point = (i, s, html) => `<g data-point="${i}"><title>${esc(s)}</title>${html}</g>`;
  const svg = (body, h = 392) =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 ${h}" role="img" aria-label="Spatial result chart">${body}</svg>`;
  const line = (x, y, u, v) => `<path d="M${x} ${y} L${u} ${v}" fill="none" stroke="#9db2c4"/>`;
  const describe = (r) =>
    Object.entries(r)
      .map(([k, v]) => field(k) + '  ' + english(v ?? '—'))
      .join(' · ');
  const uniq = (a) => Array.from(new Set(a));
  // Archived tables can contain filtered coordinates, local fields or pooled
  // observations without a verified axis key. Show the section at its own
  // scale. Never infer a transform from the extents of a chart subset.
  function sampleReference(plot, {dataset, signal, gene}) {
    if (!window.STHistology || !dataset || signal?.aborted) return;
    const frame = document.createElement('div');
    frame.className = 'sr-map-frame';
    plot.before(frame);
    frame.append(plot);
    const card = window.STHistology.context(frame, dataset, signal);
    card.dataset.reference = dataset;
    const caption = card.querySelector('div');
    if (!caption) return;
    const label = document.createElement('span');
    label.textContent = dataset.split(':').slice(1).join(' · ') + ' · Separate view. Zoom applies to the plot only.';
    caption.prepend(label);
    // A gene opened from a marker or pathway row belongs to this chart,
    // even if the page-level gene search changes later.
    const link = card.querySelector('a[data-region-source]');
    if (gene && link) {
      const url = new URL(link.href);
      url.searchParams.set('gene', gene);
      url.searchParams.set('layer', 'gene');
      delete link.dataset.regionSource;
      link.href = url.href;
    }
  }
  function graph(box, rows, columns, onPick, options) {
    const {mode = '', threshold = 0.05, minEffect = 0} = options;
    box.replaceChildren();
    if (!rows.length) return;
    const x = pick(columns, 'x x_um v20_x x_centroid spatial_pxl_col_in_fullres'),
      y = pick(columns, 'y y_um v20_y y_centroid spatial_pxl_row_in_fullres');
    const effect = pick(columns, 'logFC log2FC mean_difference_log2 difference_log2CPM log2_fold_change');
    const fdr = pick(columns, 'FDR fdr_bh padj q_value BH');
    const axis = pick(columns, 'center bin_index bin');
    const metric = pick(columns, 'mean mean_log1p_cp10k value');
    const label = pick(columns, 'term pathway program gene gene_name gene_id symbol feature go_id ligand region cell_type');
    const pair = [
      ['type_a', 'type_b', 'edge_end_pearson_r z observed_expected'],
      ['lineage_a', 'lineage_b', 'edge_end_pearson_r z'],
      ['niche', 'cell_type', 'fraction proportion summed_predicted_abundance'],
      ['ligand', 'receptor', 'score candidate_directed_edges'],
      ['domain', 'gene', 'difference mean_in'],
      ['domain', 'gene_name', 'mean_log_normalized_difference target_mean'],
      ['internal_domain', 'gene', 'log2_ratio_mean_CP10k_plus1 mean_CP10k_in'],
      ['region', 'pathway', 'relative_z_across_regions_ddof0 mean_activity'],
      ['region', 'gene', 'mean_expression'],
      ['bin_index', 'cell_type', 'value'],
    ].find(([a, b, m]) => columns.includes(a) && columns.includes(b) && pick(columns, m));
    const rank = pick(
      columns,
      'moran_i morans_I I_adjusted_for_log_depth depth_adjusted_I hit_n logFC mean_difference_log2 difference_log2CPM mean_log_normalized_difference log2_ratio_mean_CP10k_plus1 difference_log2_1p_cp10k difference score mean_expression summary_score fraction_detected mean_activity',
    );
    const values = columns.filter(
      (k) => ![x, y, 'obs_id', 'source_obs_row', 'row_index', 'feature'].includes(k),
    );
    const preferred =
      pick(
        values,
        'source_value activity axis_0_1 domain internal_domain niche marker_group neighborhood reference_top_label scsaid_level_1 cell_type_broad label',
      ) || values[0];
    const layers = x && y && preferred ? values.map((k) => [k, 'Map · ' + field(k)]) : [];
    if (effect && fdr) layers.push(['volcano', 'Volcano · adjusted significance']);
    if (pair) layers.push(['matrix', 'Pair matrix']);
    if (axis && metric) layers.push(['profile', 'Gradient profile']);
    if (label && rank) layers.push(['rank', 'Ranked values']);
    if (!layers.length) return;
    const chosen = layers.some(([k]) => k === mode) ? mode : preferred && x && y ? preferred : layers[0][0];
    box.innerHTML = `<div class="sr-line"><label>Display<select data-display>${layers.map(([k, t]) => opt(k, t, k === chosen)).join('')}</select></label><button data-zoom="1.3" aria-label="Zoom in">Zoom +</button><button data-zoom=".77" aria-label="Zoom out">Zoom −</button><button data-zoom="0">Reset view</button><button data-save>Save SVG</button></div><div class="sr-chart"></div><div class="sr-key"></div><p class="sr-sub" data-caption></p>`;
    if (layers.length === 1) $(box, '[data-display]').parentElement.hidden = true;
    const plot = $(box, '.sr-chart'),
      key = $(box, '.sr-key'),
      caption = $(box, '[data-caption]');
    let spatial = false,
      body = '',
      height = 392,
      scale = 1;
    const note = (t) => (caption.textContent = t);
    const extent = (vals) => [Math.min(...vals), Math.max(...vals)];
    function legend(left, right, colors) {
      key.innerHTML = `<span>${esc(left)} <i></i> ${esc(right)}</span>`;
      const swatch = $(key, 'i');
      swatch.style.width = '128px';
      swatch.style.background = 'linear-gradient(90deg,' + colors + ')';
    }
    const ramp = (k, lo, hi) =>
      legend(field(k) + ' · ' + short(lo), short(hi) + ' · grey indicates missing values',
        [color(lo, lo, hi), lo < 0 ? '#edf4fa' : null, color(hi, lo, hi)].filter(Boolean));
    if (chosen === 'matrix') {
      const [a, b, m] = pair,
        k = pick(columns, m),
        symmetric = k === 'edge_end_pearson_r' && columns.includes('undirected_edges'),
        shared = uniq(rows.flatMap((r) => [r[a], r[b]])).slice(0, 14),
        xs = symmetric ? shared : uniq(rows.map((r) => r[b])).slice(0, 14),
        ys = symmetric ? shared : uniq(rows.map((r) => r[a])).slice(0, 22);
      const bins = new Map();
      rows.forEach((r, i) => {
        if (xs.includes(r[b]) && ys.includes(r[a]) && num(r[k]) !== null) {
          const id = JSON.stringify([r[a], r[b]]);
          if (!bins.has(id) || +r[k] > +rows[bins.get(id)][k]) bins.set(id, i);
        }
      });
      if (bins.size) {
        const [lo, hi] = extent([...bins.values()].map((i) => +rows[i][k])),
          w = 536 / xs.length,
          h = Math.min(42, 420 / ys.length);
        height = 150 + ys.length * h;
        ys.forEach((v, j) => (body += text(197, 20 + j * h + h / 2, crop(v, 25), 'text-anchor="end"')));
        xs.forEach((v, j) => {
          const x = 204 + (j + 0.5) * w,
            y = 32 + ys.length * h;
          body += text(x, y, crop(v, 17), `transform="rotate(40 ${x} ${y})"`);
        });
        const candidateMax = Math.max(0, ...rows.map((r) => num(r.candidate_pairs) || 0));
        const bubbles = a === 'ligand' && candidateMax > 0;
        const pearson = (v) => `hsl(${v < 0 ? 212 : 354} 57% ${97 - 56 * Math.abs(v)}%)`;
        const drawCell = (i, u, v) => {
          const r = rows[i],
            cx = 204 + xs.indexOf(v) * w,
            cy = 14 + ys.indexOf(u) * h;
          const dot = bubbles
            ? (num(r.candidate_pairs) ?? 0) / candidateMax
            : a === 'domain' || a === 'internal_domain'
              ? num(window.STMeasure.marker(r).detected)
              : null;
          const fill = symmetric ? pearson(+r[k]) : color(r[k], lo, hi);
          let mark =
            dot !== null
              ? `<circle cx="${cx + w / 2}" cy="${cy + h / 2}" r="${Math.sqrt(Math.max(0, dot)) * Math.min(w, h) * 0.46}" fill="${fill}" stroke="#70859b" stroke-width=".4"/>`
              : `<rect x="${cx}" y="${cy}" width="${w - 1}" height="${h - 1}" fill="${fill}"/>`;
          if (symmetric && w >= 42)
            mark += text(
              cx + w / 2,
              cy + h / 2 + 5,
              (+r[k]).toFixed(2),
              `text-anchor="middle" font-size="14" fill="${Math.abs(+r[k]) > 0.55 ? 'white' : '#333'}"`,
            );
          body += point(i, describe(r), mark);
        };
        for (const i of bins.values()) {
          const r = rows[i];
          drawCell(i, r[a], r[b]);
          if (symmetric && r[a] !== r[b] && !bins.has(JSON.stringify([r[b], r[a]]))) drawCell(i, r[b], r[a]);
        }
        if (symmetric)
          legend('−1', '+1 · edge-end Pearson correlation', [pearson(-1), 'white', pearson(1)]);
        else ramp(k, lo, hi);
        note(
          symmetric
            ? 'Each undirected pair is shown in both orientations. Select either cell to inspect the same recorded pair.'
            : `${field(a)} × ${field(b)}. Up to 22 rows and 14 columns. Blank cells lack a displayed value. Repeated pairs show the largest displayed value. ${bubbles ? 'Dot area shows candidate pairs.' : a === 'domain' ? 'Dot area shows the detected fraction.' : ''}`,
        );
      }
    } else if (chosen === 'rank') {
      const top = rows
        .map((r, i) => [r, i])
        .filter(([r]) => num(r[rank]) !== null)
        .sort(([a], [b]) => Math.abs(+b[rank]) - Math.abs(+a[rank]))
        .slice(0, 18);
      const [lo, hi] = extent([0, ...top.map(([r]) => +r[rank])]),
        pos = (v) => 262 + (404 * (v - lo)) / (hi - lo || 1);
      height = 42 + 24 * top.length;
      top.forEach(([r, i], j) => {
        const y = 19 + 24 * j;
        body += point(
          i,
          describe(r),
          text(250, y + 4, crop(r[label], 32), 'text-anchor="end"') +
            `<rect x="${Math.min(pos(0), pos(r[rank]))}" y="${y - 7}" width="${Math.max(0.4, Math.abs(pos(r[rank]) - pos(0)))}" height="14" rx="3" fill="${+r[rank] < 0 ? palette[1] : palette[0]}"/>` +
            text(677, y + 4, short(r[rank])),
        );
      });
      note('Largest absolute ' + field(rank) + ' values in the chart subset. Select an item for details.');
    } else {
      const volcano = chosen === 'volcano',
        profile = chosen === 'profile',
        map = !volcano && !profile;
      spatial = map;
      const points = rows
        .map((r, i) => [
          num(r[map ? x : profile ? axis : effect]),
          volcano
            ? num(r[fdr]) === null || +r[fdr] < 0
              ? null
              : -Math.log10(Math.max(1e-300, +r[fdr]))
            : num(r[map ? y : metric]),
          i,
        ])
        .filter(([a, b]) => a !== null && b !== null);
      if (points.length) {
        let [a, b] = extent(points.map((p) => p[0])),
          [c, d] = extent(points.map((p) => p[1]));
        const fit = Math.min(645 / (b - a || 1), 303 / (d - c || 1));
        const px = (v) => (map ? 391 + (v - (a + b) / 2) * fit : 80 + (645 * (v - a)) / (b - a || 1));
        const py = (v) => (map ? 179 + (v - (c + d) / 2) * fit : 330 - (303 * (v - c)) / (d - c || 1));
        const categories = uniq(rows.map((r) => r[chosen]).filter(Boolean));
        const discrete =
          map &&
          (categories.some((v) => num(v) === null) ||
            ['domain', 'internal_domain', 'niche', 'cellcharter_k10', 'bin_index'].includes(chosen));
        const [lo, hi] = extent(rows.map((r) => num(r[chosen])).filter((v) => v !== null));
        if (map && discrete) {
          key.innerHTML = categories.slice(0, 48).map((v) => `<span><i></i>${esc(v)}</span>`).join('');
          key.querySelectorAll('i').forEach((swatch, i) => { swatch.style.background = palette[i % palette.length]; });
        }
        else if (map) ramp(chosen, lo, hi);
        if (volcano) {
          const cutoff = -Math.log10(Math.max(threshold, 1e-300));
          const guide = (x1, y1, x2, y2) =>
            `<path d="M${x1} ${y1} L${x2} ${y2}" stroke="#7f9ebd" stroke-dasharray="6 4" fill="none"/>`;
          if (cutoff >= c && cutoff <= d) body += guide(80, py(cutoff), 732, py(cutoff));
          for (const value of uniq([-minEffect, minEffect]))
            if (value >= a && value <= b) body += guide(px(value), 20, px(value), 330);
        }
        if (!map) {
          body +=
            line(80, 20, 80, 330) +
            line(80, 330, 732, 330) +
            text(394, 380, field(profile ? axis : effect), 'text-anchor="middle"') +
            text(80, 16, profile ? field(metric) : '−log₁₀ ' + fdr);
          for (let j = 0; j <= 4; j++) {
            const u = a + ((b - a) * j) / 4,
              v = c + ((d - c) * j) / 4;
            if (j === 0 || a !== b) body += text(px(u), 351, +u.toPrecision(3), 'text-anchor="middle"');
            if (j === 0 || c !== d) body += text(71, py(v) + 4, +v.toPrecision(3), 'text-anchor="end"');
          }
        }
        if (
          profile &&
          uniq(rows.map((r) => [r.block, r.gene_symbol || r.cell_type || r.gene].join('/'))).length === 1
        ) {
          points.sort((l, r) => l[0] - r[0]);
          points
            .slice(1)
            .forEach(([u, v], i) => (body += line(px(points[i][0]), py(points[i][1]), px(u), py(v))));
        }
        for (const [u, v, i] of points) {
          const r = rows[i],
            fill = map
              ? discrete
                ? palette[categories.indexOf(r[chosen]) % palette.length] || '#c8ced5'
                : color(r[chosen], lo, hi)
              : volcano
                ? +r[fdr] > threshold || Math.abs(u) < minEffect || u === 0
                  ? '#a6b4c0'
                  : u < 0
                    ? palette[0]
                    : '#e7637c'
                : palette[0];
          body += point(
            i,
            describe(r),
            `<circle cx="${px(u)}" cy="${py(v)}" r="${profile ? 4 : map && points.length < 1400 ? 3.9 : 2.4}" opacity=".87" fill="${fill}"/>`,
          );
        }
        note(
          map
            ? (columns.includes('fov')
                ? 'Filter by field of view before interpreting local coordinates. '
                : '') +
                'Native coordinates, equal scale. Select a point for its recorded fields. ' +
                (categories.length > 12 && discrete
                  ? 'Colors repeat beyond 12 labels. Filter or inspect exact labels.'
                  : '')
            : volcano
              ? `Blue and pink show negative and positive effects at adjusted P ≤ ${threshold} and absolute effect ≥ ${minEffect}. Grey marks other points. Reported zeros are plotted at 10⁻³⁰⁰.`
              : 'Recorded bins only. Filter to one gene or cell type to inspect a single profile.',
        );
      }
    }
    if (!body) {
      box.textContent = 'No plottable values for this selection. See the source rows below.';
      return;
    }
    plot.innerHTML = svg(body, height);
    if (spatial) sampleReference(plot, options);
    $(box, '[data-display]').onchange = (e) => {
      const focused = e.target === document.activeElement;
      graph(box, rows, columns, onPick, {...options, mode:e.target.value});
      if (focused) $(box, '[data-display]')?.focus({preventScroll:true});
    };
    box.querySelectorAll('[data-zoom]').forEach(
      (b) =>
        (b.onclick = () => {
          const n = +b.dataset.zoom;
          scale = n ? Math.min(6, Math.max(0.6, scale * n)) : 1;
          plot.firstChild.style.width = scale * 100 + '%';
        }),
    );
    $(box, '[data-save]').onclick = () =>
      save(new XMLSerializer().serializeToString(plot.firstChild), 'ST-' + exportScope + '.svg', 'image/svg+xml');
    key.querySelectorAll('span:has(i)').forEach((item, i) => {
      if (!x || !y || !item.querySelector('i') || !plot.querySelector('circle') ||
          !item.querySelector('i').style.background || item.querySelector('i').style.width) return;
      const category = item.textContent;
      item.setAttribute('role','button');
      item.tabIndex=0;
      item.onclick=()=>{
        const row=rows.find(r=>english(r[chosen])===category);
        if(row) onPick(row);
      };
      item.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();item.click();}};
    });
    plot.onclick = (e) => {
      const p = e.target.closest('[data-point]');
      if (p) onPick(rows[+p.dataset.point]);
    };
  }

  function network(root, row, page, openGene) {
    if (!row.hit_genes) return;
    const terms = [row, ...page.filter((t) => t.go_id !== row.go_id && t.hit_genes)];
    const members = (t) => uniq(t.hit_genes.split(/[|,;\s]+/).filter(Boolean));
    root.innerHTML = `<h4>Gene–GO network</h4>
      <div class="sr-line"><label>Terms from this page<select data-limit>${[1, 5, 10, 20].map((n) => opt(n, n, n === 5)).join('')}</select></label>
      <label>Find a linked gene<input type="search" data-match placeholder="Gene symbol"></label>
      <button data-reset>Clear selection</button><button data-network-save>Save network SVG</button></div>
      <p class="sr-sub" data-info></p><div class="sr-chart"></div><div data-linked></div>`;
    const frame = $(root, '.sr-chart'),
      linked = $(root, '[data-linked]'),
      match = $(root, '[data-match]'),
      limit = $(root, '[data-limit]');
    let focus = '';
    function draw() {
      const active = terms.slice(0, +limit.value),
        lists = active.map(members);
      const genes = uniq(lists.flat()).filter((g) =>
        g.toLowerCase().includes(match.value.trim().toLowerCase()),
      );
      // Sort by the number of displayed terms linked to each recorded hit.
      const counts = new Map(genes.map((g) => [g, lists.filter((hits) => hits.includes(g)).length]));
      const shown = genes.sort((a, b) => counts.get(b) - counts.get(a) || a.localeCompare(b)).slice(0, 35);
      const height = Math.max(125, 30 + Math.max(active.length * 39, shown.length * 23));
      const ty = (i) => 20 + ((height - 44) * (i + 0.5)) / active.length,
        gy = (j) => 20 + ((height - 44) * (j + 0.5)) / shown.length;
      let edges = '',
        nodes = '';
      active.forEach((term, i) => {
        const y = ty(i),
          hit = !focus || lists[i].includes(focus);
        nodes +=
          `<g data-term="${i}" opacity="${hit ? 1 : 0.36}"><title>${esc(term.term)} · ${esc(term.go_id)}</title>` +
          text(12, y - 3, crop(term.term, 37)) +
          text(12, y + 13, term.go_id, 'font-size="11"') +
          `<circle cx="308" cy="${y}" r="5" fill="#1265ac"/></g>`;
        shown.forEach((gene, j) => {
          if (lists[i].includes(gene))
            edges += `<path d="M308 ${y} L542 ${gy(j)}" fill="none" stroke="${gene === focus ? '#007d6e' : '#a8bdce'}" stroke-width="${gene === focus ? 2.5 : 1}" opacity="${!focus || focus === gene ? 1 : 0.18}"/>`;
        });
      });
      shown.forEach((gene, j) => {
        const y = gy(j);
        nodes += point(
          j,
          gene,
          `<circle cx="542" cy="${y}" r="${focus === gene ? 7 : 4.5}" fill="#167d72"/>` +
            text(554, y + 4, gene + ' · ' + counts.get(gene)),
        );
      });
      frame.innerHTML = svg(edges + nodes, height);
      $(root, '[data-info]').textContent =
        `${active.length} terms, starting with the selected row. Showing ${shown.length} of ${genes.length} matching reported hits, ordered by the number of linked terms. Select a term to isolate it or a gene for its expression map.`;
      frame.onclick = (e) => {
        const p = e.target.closest('[data-point]'),
          t = e.target.closest('[data-term]');
        if (p) {
          focus = shown[+p.dataset.point];
          draw();
          openGene(focus, linked);
        }
        if (t) {
          const term = active[+t.dataset.term];
          terms.splice(terms.indexOf(term), 1);
          terms.unshift(term);
          limit.value = '1';
          focus = '';
          linked.replaceChildren();
          draw();
        }
      };
    }
    const reset = () => {
      focus = '';
      linked.replaceChildren();
      draw();
    };
    match.oninput = reset;
    limit.onchange = reset;
    $(root, '[data-reset]').onclick = () => {
      match.value = '';
      limit.value = '5';
      reset();
    };
    $(root, '[data-network-save]').onclick = () =>
      save(new XMLSerializer().serializeToString(frame.firstChild), 'ST-GO-' + exportScope + '.svg', 'image/svg+xml');
    draw();
  }
  // Use the current review table as the single source of selection. Linked
  // panels fetch only named companions belonging to the same indexed object.
  function workspace({ id, meta, o, out, page, chart, data, query, signal, inspect, linked, selectOption }) {
    const primary = $(out, '[data-chart]'),
      detail = $(out, '[data-selected]');
    const table = $(out, '.sr-scroll'),
      pager = $(out, '[data-prev]').parentNode;
    const find = (title) => meta.options.find((t) => t.title === title);
    const result = async (entry, params = {}) => {
      if (!entry) throw Error('No matching reviewed layer for this sample.');
      return api({ view: 'review-table', dataset: meta.dataset, id: entry.id, limit: 20, ...params }, signal);
    };
    const pane = (parent, title) => {
      const panel = add(parent, 'div', 'sr-pane');
      add(panel, 'h3').textContent = title;
      return panel;
    };
    const grid = document.createElement('div');
    grid.className = 'sr-work';
    out.prepend(grid);
    const report = (target, e) => {
      if (!signal.aborted) target.textContent = e.message;
    };
    const renderChart = (target, d, pick) => {
      if (!d.chart.length) {
        target.textContent = 'No recorded values for this selection.';
        return;
      }
      graph(target, records(d.projection, d.chart), d.projection, pick, {dataset:meta.dataset, signal});
      if (d.stride > 1)
        add(target, 'p', 'sr-sub').textContent =
          `${d.chart.length.toLocaleString()} of ${d.count.toLocaleString()} matching rows displayed.`;
    };
    function action(parent, label, click) {
      const button = add(parent, 'button');
      button.type = 'button';
      button.textContent = label;
      button.onclick = click;
      return button;
    }
    // Keep the linked ranking beside its chart. Every value comes from the
    // selected archive table, including missing fields and untested families.
    function linkedTable(parent, title, rows, columns, choose) {
      const host = pane(parent, title);
      const keys = columns.filter(k => rows.some(r => k in r));
      if (!rows.length || !keys.length) {
        add(host, 'p').textContent = 'No matching archived rows.';
        return host;
      }
      const scroll = add(host, 'div', 'sr-scroll');
      const paint = (order) => {
        scroll.innerHTML = '<table><thead><tr>' + keys.map(k =>
          '<th><button type="button">' + esc(field(k)) + '</button></th>').join('') +
          '</tr></thead><tbody>' + order.map(r => '<tr tabindex="0">' + keys.map(k =>
            '<td>' + esc(short(r[k] ?? '', k)) + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
        scroll.querySelectorAll('th button').forEach((b, i) => b.onclick = () => {
          const k = keys[i], sign = scroll.dataset.sort === k ? -1 : 1;
          scroll.dataset.sort = sign === 1 ? k : '';
          paint([...rows].sort((a, b) => sign * (num(a[k]) !== null && num(b[k]) !== null
            ? +a[k] - +b[k] : String(a[k]).localeCompare(String(b[k])))));
          scroll.querySelectorAll('th')[i].setAttribute('aria-sort', sign === 1 ? 'ascending' : 'descending');
        });
        scroll.querySelectorAll('tbody tr').forEach((tr, i) => {
          tr.onclick = () => {
            scroll.querySelector('.sr-active')?.classList.remove('sr-active');
            tr.classList.add('sr-active');
            choose(order[i]);
          };
          tr.onkeydown = e => { if (e.key === 'Enter') tr.click(); };
        });
      };
      paint(rows);
      return host;
    }
    function linkedGO(entry) {
      const area = add(out, 'div', 'sr-linked-go');
      add(area, 'h3').textContent = 'GO Enrichment · Gene Set Overview';
      const toolbar = add(area, 'form', 'sr-line');
      toolbar.innerHTML = '<label>Ontology<select name="group"><option value="">All</option></select></label>' +
        '<label>Term or gene<input type="search" name="search"></label>' +
        '<label>Adjusted P ≤<input type="number" name="cutoff" min="0" max="1" step="any"></label><button>Apply</button>';
      action(toolbar, 'Full GO table and export', () => selectOption(entry, params()));
      const message = add(area, 'p', 'sr-sub'), body = add(area, 'div', 'sr-work'), detail = add(area, 'div');
      const params = () => ({q:toolbar.elements.search.value, fdr:toolbar.elements.cutoff.value,
        ...(toolbar.elements.group.value ? {f_ontology: toolbar.elements.group.value} : {})});
      let turn = 0;
      async function update() {
        const ticket = ++turn;
        body.replaceChildren();
        detail.replaceChildren();
        message.textContent = 'Reading GO terms…';
        try {
          const d = await result(entry, {...params(), limit:20});
          if (ticket !== turn || signal.aborted) return;
          const groups = toolbar.elements.group;
          if (groups.length === 1 && d.facets.ontology)
            d.facets.ontology.forEach(v => groups.add(new Option(v,v)));
          groups.parentNode.hidden = groups.length === 1;
          const rows = records(d.columns, d.rows);
          message.textContent = rows.length ? 'First ' + rows.length + ' of ' + d.count.toLocaleString() +
            ' matching terms in archive sort order. Select a term to explore its reported genes.' : 'No matching GO terms.';
          if (!rows.length) return;
          const chart = pane(body, 'Genes per Term');
          const open = row => {
            detail.replaceChildren();
            add(detail, 'p').textContent = [row.go_id, row.term].filter(Boolean).join(' · ');
            if (row.hit_genes) network(add(detail, 'div'), row, rows, linked);
          };
          graph(add(chart, 'div'), rows, d.columns, open, {mode:'rank', dataset:meta.dataset, signal});
          linkedTable(body, 'GO Results Table', rows, ['go_id','term','ontology','hit_n','fdr_bh'], open);
          open(rows[0]);
        } catch (e) { if (ticket === turn) report(message, e); }
      }
      toolbar.onsubmit = e => { e.preventDefault(); update(); };
      toolbar.elements.group.onchange = update;
      update();
    }
    function nicheEffects(host, rows, choose) {
      const x = 'selected_cp10k', y = 'difference_log2_1p_cp10k';
      const points = rows.filter(r => num(r[x]) !== null && +r[x]>=0 && num(r[y]) !== null);
      if (!points.length) return;
      const high = Math.max(...points.map(r=>Math.log1p(+r[x])), 1e-9);
      const lo = Math.min(0,...points.map(r=>+r[y])), hi = Math.max(0,...points.map(r=>+r[y]));
      const px = v => 85+620*Math.log1p(v)/high, py = v => 320-260*(v-lo)/(hi-lo || 1);
      let body = line(85,45,85,320)+line(85,320,710,320)+text(85,26,'Difference in log₂(1 + CP10K)')+
        text(395,380,'Mean CP10K in selected niche · log(1 + value) axis','text-anchor="middle"');
      for(let i=0;i<=4;i++) {
        const u = Math.expm1(i*high/4), v = lo+i*(hi-lo)/4;
        body += text(px(u),345,+u.toPrecision(3),'text-anchor="middle"') + text(77,py(v)+4,+v.toPrecision(3),'text-anchor="end"');
      }
      points.forEach((r,i)=>{body+=point(i,describe(r),'<circle cx="'+px(+r[x])+'" cy="'+py(+r[y])+'" r="6" fill="'+(+r[y]<0?'#397fba':'#c75467')+'" opacity=".85"/>');});
      const plot = add(pane(host,'Effect Size vs Mean Expression'),'div','sr-chart');
      plot.innerHTML = svg(body);
      plot.onclick = e => {const hit=e.target.closest('[data-point]');if(hit)choose(points[+hit.dataset.point]);};
    }
    function markerPanel(entry, kind, key) {
      const panel = add(out, 'div', 'sr-linked-markers');
      grid.after(panel);
      const bar = add(panel, 'div', 'sr-line');
      const group = add(panel, 'div', 'sr-work');
      const map = add(panel, 'div');
      const open = gene => linked(gene, map);
      const title = kind === 'niche' ? 'Niche-associated Markers' : 'Domain-specific Marker Ranking';
      let turn = 0, highlight;
      if (kind === 'domain') {
        const plot = add(pane(group, 'Domain × Marker Gene Dot Plot'), 'div');
        highlight = window.STDomainDots.mount(plot, {
          dataset: meta.dataset, signal, open, choose: domain => selection({[key]: domain}),
        });
      }
      return async name => {
        const ticket = ++turn;
        highlight?.(name);
        map.replaceChildren();
        bar.textContent = 'Reading markers…';
        if (highlight) group.querySelector('.sr-linked-ranking')?.remove();
        else group.replaceChildren();
        try {
          const d = await result(entry, {['f_'+key]:name,limit:50});
          if (signal.aborted || ticket !== turn) return;
          bar.replaceChildren();
          const rows = records(d.columns,d.rows);
          add(bar,'strong').textContent = field(key)+' '+name+' · '+rows.length+' of '+d.count+' markers';
          action(bar,'All markers and export',()=>selectOption(entry,{['f_'+key]:name}));
          const choose = r => { const gene=window.STMeasure.marker(r).gene; if(gene) open(gene); };
          const ranking = linkedTable(group,title,rows,['rank','gene','gene_id','gene_name','symbol','feature','mean_in','mean_out','difference','target_mean','other_mean',
            'mean_log_normalized_difference','mean_CP10k_in','mean_CP10k_other','log2_ratio_mean_CP10k_plus1','difference_log2_1p_cp10k','selected_cp10k'],choose);
          if(kind==='niche') nicheEffects(group,rows,choose);
          else {
            ranking.classList.add('sr-linked-ranking');
            group.prepend(ranking);
          }
        } catch(e) { if(ticket===turn)report(bar,e); }
      };
    }
    let selection = () => {};
    const activate = (row) => {
      for (const tr of table.querySelectorAll('[data-row]'))
        tr.classList.toggle('sr-active', page[+tr.dataset.row] === row);
      selection(row);
    };
    out.addEventListener('st-pick', (e) => activate(e.detail), { signal });
    function scaledMap(target, entry, params, selected) {
      const slot = document.createElement('div');
      target.replaceChildren(slot);
      slot.textContent = 'Opening recorded map…';
      result(entry, params)
        .then((d) => renderChart(slot, d, selected))
        .catch((e) => report(slot, e));
    }
    function compact(columns, parent, title) {
      const panel = pane(parent, title),
        toggle = add(panel, 'button', 'sr-columns');
      toggle.type = 'button';
      toggle.textContent = 'All columns';
      table.classList.add('sr-compact');
      const visible = data.columns.map((k) => columns.includes(k));
      if (visible.some(Boolean)) {
        for (const tr of table.querySelectorAll('tr'))
          [...tr.children].forEach((cell, i) => cell.classList.toggle('sr-secondary', !visible[i]));
      }
      toggle.onclick = () => {
        const compact = table.classList.toggle('sr-compact');
        toggle.textContent = compact ? 'All columns' : 'Key columns';
      };
      panel.append(table, pager);
      return panel;
    }
    function present(title) {
      const top = add(grid, 'div', 'sr-pane');
      add(top, 'h3').textContent = title;
      top.append(primary);
      return top;
    }
    function recordLine(target, r) {
      target.textContent = describe(r);
      target.className = 'sr-sub sr-readout';
    }
    if (
      (o.feature === 'SVG' || o.title === 'Spatially Variable Pathways') &&
      (page[0].gene || page[0].pathway || page[0].program)
    ) {
      const pathway = !!(page[0].pathway || page[0].program);
      grid.classList.add('sr-ranking');
      compact(
        ['gene', 'pathway', 'moran_i', 'morans_I', 'program', 'depth_adjusted_I', 'I_adjusted_for_log_depth', 'detected_members', 'measured_members', 'fdr_bh', 'FDR'],
        grid,
        pathway ? 'SVP Ranking Table' : 'SVG Ranking Table',
      );
      const map = pane(grid, ''),
        area = add(map, 'div'),
        info = add(map, 'p', 'sr-sub');
      selection = (r) => {
        const name = pathway ? (r.pathway || r.program) : r.gene;
        if (!name) return;
        map.firstChild.textContent = name + (pathway ? ' · Activity' : ' · Spatial Expression');
        area.replaceChildren();
        info.textContent = '';
        const slot = add(area, 'div');
        if (pathway) scaledMap(slot, find('Activity map'), { target: name }, (v) => recordLine(info, v));
        else linked(name, slot);
      };
      activate(page[0]);
      const extra = document.createElement('details');
      extra.className = 'sr-supplement';
      extra.innerHTML = '<summary>Ranked values</summary>';
      grid.after(extra);
      extra.append(primary);
      if (!pathway && find('GO Enrichment')) linkedGO(find('GO Enrichment'));
      if (pathway && find('Region means')) {
        const panel = pane(out, 'Pathway × Region Heatmap'),
          plot = add(panel, 'div');
        result(find('Region means'))
          .then((d) =>
            renderChart(plot, d, (r) => {
              const match = page.find((t) => t.pathway === r.pathway);
              if (match) inspect(match);
              else selection(r);
              map.scrollIntoView({ block: 'nearest' });
            }),
          )
          .catch((e) => report(plot, e));
      }
    } else if (o.feature === 'DEG' && data.effect && data.fdr) {
      grid.classList.add('sr-wide');
      present('Volcano Plot');
      const summary = add(grid, 'div', 'sr-counts');
      const cutoff = num(query.fdr) ?? 0.05,
        size = num(query.effect) ?? 0;
      const pass = (r) =>
        num(r[data.fdr]) !== null && +r[data.fdr] <= cutoff && Math.abs(+r[data.effect]) >= size;
      const up = chart.filter((r) => pass(r) && +r[data.effect] > 0).length,
        down = chart.filter((r) => pass(r) && +r[data.effect] < 0).length;
      const showCounts = (u, d, n, scope) => {
        summary.innerHTML = `<small>${scope}</small><span>Upregulated <b>${u}</b></span><span>Downregulated <b>${d}</b></span><span>Other <b>${n - u - d}</b></span><small>Adjusted P ≤ ${cutoff} · absolute effect ≥ ${size}</small>`;
      };
      showCounts(up, down, chart.length, data.stride > 1 ? 'Chart subset only' : 'All matching rows');
      if (data.stride > 1) {
        // Query the full filtered row counts separately. Never report plot
        // subsampling as a study-level count or create an unmeasured statistic.
        const count = async (direction) => {
          if (query.direction && query.direction !== direction) return 0;
          const match = await api(
            { ...query, offset: 0, limit: 1, plot: 0, direction, fdr: cutoff, effect: size },
            signal,
          );
          return match.count;
        };
        Promise.all([count('up'), count('down')])
          .then(([u, d]) => {
            if (!signal.aborted && u + d <= data.count) showCounts(u, d, data.count, 'All matching rows');
          })
          .catch(() => {}); // The explicitly labelled chart subset remains valid.
      }
      grid.prepend(summary);
      compact(['gene', 'feature', 'logFC', 'PValue', 'P', 'FDR'], grid, 'DEG Table');
    } else if (o.feature === 'Spatial Domains' && (page[0].domain || page[0].internal_domain)) {
      grid.classList.add('sr-domain');
      present('Spatial Domain Map');
      const info = pane(grid, 'Domain Information'),
        summary = add(info, 'div'),
        markers = add(info, 'div');
      const key = page[0].domain ? 'domain' : 'internal_domain';
      const markerEntry = find('Cluster Markers');
      const showMarkers = markerEntry ? markerPanel(markerEntry, 'domain', key) : null;
      let generation = 0;
      selection = (r) => {
        if (!r[key]) return;
        const ticket = ++generation,
          domain = r[key],
          n = chart.filter((t) => t[key] === domain).length;
        summary.innerHTML = `<dl><dt>Domain</dt><dd>${esc(domain)}</dd><dt>Displayed observations</dt><dd>${n} / ${chart.length}</dd><dt>Annotation</dt><dd>Recorded domain label</dd></dl>`;
        showMarkers?.(domain);
        for (const g of primary.querySelectorAll('[data-point]'))
          g.style.opacity = chart[+g.dataset.point]?.[key] === domain ? '1' : '.26';
        markers.textContent = 'Reading marker ranking…';
        const entry = find('Cluster Markers');
        if (!entry) {
          markers.textContent = 'No reviewed marker table.';
          return;
        }
        result(entry, { ['f_' + key]: domain, limit: 12 })
          .then((d) => {
            if (ticket !== generation) return;
            const rows = records(d.columns, d.rows);
            markers.innerHTML = '<h4>Domain-specific Marker Ranking</h4>';
            const list = add(markers, 'div', 'sr-marker-list'),
              map = add(markers, 'div');
            for (const row of rows) {
              const gene = window.STMeasure.marker(row).gene;
              if (!gene) continue;
              const b = add(list, 'button');
              b.type = 'button';
              b.textContent = gene;
              b.title = describe(row);
              b.onclick = () => linked(gene, map);
            }
            const more = add(markers, 'button');
            more.textContent = 'Open marker table';
            more.onclick = () => selectOption(entry, { ['f_' + key]: domain });
          })
          .catch((e) => {
            if (ticket === generation) report(markers, e);
          });
      };
      action(info, 'Show all domains', () => primary.querySelectorAll('[data-point]').forEach(g => g.style.opacity = ''));
      activate(page[0]);
    } else if (o.feature === 'Niche Discovery' && o.title === 'Niche Discovery' && find('Composition')) {
      present('Niche Spatial Map');
      const panel = pane(grid, 'Niche × Cell-type Composition'),
        plot = add(panel, 'div'),
        info = add(panel, 'p');
      const entry = find('Niche markers');
      const showMarkers = entry ? markerPanel(entry, 'niche', 'niche') : null;
      selection = (r) => {
        if (!r.niche) return;
        showMarkers?.(r.niche);
        for (const g of primary.querySelectorAll('[data-point]'))
          g.style.opacity = chart[+g.dataset.point]?.niche === r.niche ? '1' : '.18';
        recordLine(info, r);
      };
      activate(page[0]);
      result(find('Composition'))
        .then((d) => renderChart(plot, d, (r) => inspect(r)))
        .catch((e) => report(plot, e));
      const clear = add(panel, 'button');
      clear.textContent = 'Clear highlight';
      clear.onclick = () => {
        primary.querySelectorAll('[data-point]').forEach((g) => (g.style.opacity = ''));
        info.textContent = '';
      };
    } else if (o.feature === 'Cell-type Mapping' && primary.querySelector('svg')) {
      present('Cell-type Distribution');
      const panel = pane(grid,'Cell-type Composition');
      const key = pick(data.projection,'reference_top_label scsaid_level_1 broad_reference_label Gross_Map cell_type_broad cell_type label marker_group');
      if (!key) panel.append(table,pager);
      else {
        add(panel,'p','sr-sub').textContent = 'Counts among the displayed observations with a recorded ' + field(key) +
          '. Select a label to highlight its locations. Top labels do not measure abundance within mixed spots.';
        const counts = new Map();
        for(const r of chart) if(r[key]) counts.set(r[key], (counts.get(r[key]) || 0)+1);
        const ranked = [...counts].sort((a,b)=>b[1]-a[1]);
        const list = add(panel,'div','sr-bars');
        const highlight = name => {
          for (const g of primary.querySelectorAll('[data-point]'))
            g.style.opacity = !name || chart[+g.dataset.point]?.[key] === name ? '1' : '.13';
          for(const [i,b] of [...list.children].entries()) b.classList.toggle('sr-active',ranked[i][0]===name);
        };
        for (const [name,n] of ranked) {
          const b=action(list,'',()=>highlight(name));
          b.innerHTML='<span>'+esc(name)+'</span><i><b></b></i><span>'+n.toLocaleString()+'</span>';
          Object.assign($(b,'b').style,{left:'0',width:(100*n/ranked[0][1])+'%',background:'#337ab7'});
        }
        action(panel,'Clear highlight',()=>highlight(null));
        selection = r => highlight(r[key]);
      }
    } else if (id === 'neighborhood' && primary.querySelector('svg')) {
      present('Neighborhood Heatmap');
      const panel = pane(grid, 'Ranked Cell Pairs');
      const value = pick(data.columns, 'edge_end_pearson_r z observed_expected'),
        a = pick(data.columns, 'type_a lineage_a'),
        b = pick(data.columns, 'type_b lineage_b');
      if (value && a && b) {
        const ranked = chart
          .filter((r) => num(r[value]) !== null)
          .sort((a, b) => Math.abs(+b[value]) - Math.abs(+a[value]))
          .slice(0, 22);
        const high = Math.max(1e-12, ...ranked.map((r) => Math.abs(+r[value])));
        add(panel, 'p', 'sr-sub').textContent =
          'Largest absolute ' +
          field(value) +
          ' values in the displayed subset. Select a pair to inspect it.';
        const list = add(panel, 'div', 'sr-bars');
        for (const r of ranked) {
          const button = add(list, 'button'),
            v = +r[value],
            w = (50 * Math.abs(v)) / high;
          button.type = 'button';
          button.title = describe(r);
          button.innerHTML = `<span>${esc(r[a])} · ${esc(r[b])}</span><i><b></b></i><span>${esc(short(v))}</span>`;
          Object.assign($(button, 'b').style, {
            left: (v < 0 ? 50 - w : 50) + '%', width: w + '%', background: v < 0 ? '#3977b4' : '#c64049',
          });
          button.onclick = () => inspect(r);
        }
        selection = (r) => {
          primary
            .querySelectorAll('[data-point]')
            .forEach((g) => (g.style.opacity = chart[+g.dataset.point] === r ? '1' : '.28'));
          for (const [i, button] of [...list.children].entries())
            button.classList.toggle('sr-active', ranked[i] === r);
        };
      } else panel.append(table, pager);
    } else if (id === 'cci' && page[0].ligand && page[0].receptor && primary.querySelector('svg')) {
      const panel = pane(grid, 'Ligand–Receptor Network'),
        plot = add(panel, 'div', 'sr-chart'),
        hint = add(panel, 'p', 'sr-sub');
      present('LR Interaction Matrix');
      const top = chart
        .slice()
        .sort((a, b) => (num(b.score) ?? 0) - (num(a.score) ?? 0))
        .slice(0, 28);
      const left = uniq(top.map((r) => r.ligand)),
        right = uniq(top.map((r) => r.receptor));
      const h = Math.max(320, 34 * Math.max(left.length, right.length) + 40),
        pos = (list, v) => 32 + ((list.indexOf(v) + 0.5) * (h - 52)) / list.length;
      let body = text(40, 20, 'Ligand') + text(610, 20, 'Receptor');
      const high = Math.max(1e-12, ...top.map((r) => Math.abs(num(r.score) ?? 0)));
      top.forEach((r, i) => {
        const a = pos(left, r.ligand),
          b = pos(right, r.receptor),
          w = 2 + (8 * Math.abs(num(r.score) ?? 0)) / high;
        body += point(
          i,
          describe(r),
          `<path d="M150 ${a} C360 ${a} 410 ${b} 600 ${b}" stroke="#337ab7" stroke-width="${w}" fill="none" opacity=".63"/>`,
        );
      });
      for (const [list, x, anchor] of [
        [left, 150, 'end'],
        [right, 600, 'start'],
      ])
        for (const name of list) {
          const y = pos(list, name);
          body +=
            `<circle cx="${x}" cy="${y}" r="7" fill="${x === 150 ? '#337ab7' : '#158577'}"/>` +
            text(x + (x === 150 ? -14 : 14), y + 6, name, `text-anchor="${anchor}" font-size="19"`);
        }
      plot.innerHTML = svg(body, h);
      hint.textContent =
        'Up to 28 reported pairs from the chart subset. Width follows the absolute recorded score where supplied. Select an edge for expression maps. These candidates do not establish signaling.';
      plot.onclick = (e) => {
        const p = e.target.closest('[data-point]');
        if (p) inspect(top[+p.dataset.point]);
      };
      selection = (r) => {
        plot.querySelectorAll('[data-point]').forEach((g) => {
          const t = top[+g.dataset.point];
          g.style.opacity = t.ligand === r.ligand && t.receptor === r.receptor ? '1' : '.2';
        });
        primary.querySelectorAll('[data-point]').forEach((g) => {
          const t = chart[+g.dataset.point];
          g.style.opacity = t.ligand === r.ligand && t.receptor === r.receptor ? '1' : '.22';
        });
      };
    } else if (id === 'gradients' && o.target === 'gene' && find('Axis')) {
      const panel = pane(grid, 'Spatial Reference'),
        plot = add(panel, 'div'),
        info = add(panel, 'p');
      scaledMap(plot, find('Axis'), {}, (r) => recordLine(info, r));
      present('Expression Along the Spatial Axis');
      const types = find('Cell types');
      if (types) {
        const panel = pane(out,'Cell Types Along the Spatial Axis'), plot=add(panel,'div'), info=add(panel,'p','sr-sub');
        grid.after(panel);
        result(types).then(d => renderChart(plot,d,r=>recordLine(info,r))).catch(e=>report(plot,e));
      }
    } else {
      grid.remove();
    }
  }

  // Native coordinates belong to the reviewed object. They are not registered
  // image pixels. Keep their selections separate from the tissue ROI download.
  const nativeRegions = [];
  let nativeSerial = 0;
  const tabLine = (cells) => cells.map((v) => String(v ?? '').replace(/[\t\r\n]/g, ' ')).join('\t');

  async function batches(query, data, signal, progress, consume) {
    for (let offset = 0; offset < data.count; offset += 2500) {
      progress(offset);
      const batch = await api({ ...query, plot: '0', limit: '2500', offset }, signal);
      if (batch.count !== data.count || batch.rows.length !== Math.min(2500, data.count - offset) ||
          JSON.stringify(batch.columns) !== JSON.stringify(data.columns))
        throw Error('The selected table changed. Refresh and retry.');
      consume(batch.rows);
    }
  }

  function regionSummary() {
    const host = document.querySelector('[data-native-summary]');
    if (!host) return;
    host.hidden = !nativeRegions.length;
    host.innerHTML = '<h3>Selected source regions</h3><p>Counts are descriptive. Each observation appears in every matching region. Source coordinates and labels can differ between samples. Save these selections before leaving this page.</p>' +
      '<div class="sr-scroll"><table><thead><tr><th>ROI</th><th>Sample</th><th>Selection</th><th>Observations</th><th>Recorded groups</th><th></th></tr></thead><tbody></tbody></table></div>' +
      '<button data-native-save>Save all source regions (TSV)</button>';
    for (const r of nativeRegions) {
      const groups = new Map();
      for (const row of r.rows) {
        const label = row.domain || row.compartment || row.condition_group || 'Unassigned';
        groups.set(label, (groups.get(label) || 0) + 1);
      }
      const tr = $(host, 'tbody').insertRow();
      const summary = [...groups].map(([name, n]) => name + ' (' + n + ')').join(', ');
      for (const value of [r.id, r.dataset, r.description, r.rows.length, summary]) tr.insertCell().textContent = value;
      const remove = add(tr.insertCell(), 'button');
      remove.textContent = 'Remove';
      remove.onclick = () => {
        nativeRegions.splice(nativeRegions.indexOf(r), 1);
        regionSummary();
      };
    }
    $(host, '[data-native-save]').onclick = () => {
      const fields = uniq(nativeRegions.flatMap((r) => Object.keys(r.rows[0])));
      const lines = [tabLine(['roi_id', 'dataset_id', 'selection', 'filters', ...fields])];
      for (const r of nativeRegions)
        for (const row of r.rows)
          lines.push(tabLine([r.id, r.dataset, r.description, r.filters, ...fields.map((k) => row[k])]));
      save(lines.join('\n') + '\n', 'ST-' + exportScope + '-source-regions.tsv', 'text/tab-separated-values');
    };
  }

  function nativeSelection(out, data, query, signal, loadedAreas) {
    const xy = !loadedAreas && data.columns.includes('x') && data.columns.includes('y');
    const form = document.createElement('form');
    form.dataset.native = '';
    form.innerHTML = '<h3>Source region selection</h3><p>' +
      (xy ? 'Enter inclusive bounds in native units, or pick two observations on the map or table as opposite corners. Leave a bound blank to include that side.'
          : 'This sample has area IDs without registered coordinates. Select areas by exact observation ID, one per line, or leave blank to include all matching areas.') +
      ' Selection uses all rows matching the applied filters, including observations omitted from the chart.</p>' +
      '<div class="sr-line">' + (xy
        ? ['xMin', 'xMax', 'yMin', 'yMax'].map((name) => `<label>${name}<input type="number" step="any" name="${name}" class="sr-small"></label>`).join('')
        : '<label>Area IDs<textarea name="ids" rows="2"></textarea></label>') +
      '<button class="sr-primary">Add source region</button><button type="reset">Reset selection</button></div><p role="status"></p>';
    if (loadedAreas) {
      form.classList.add('st-review');
      form.querySelector('h3').textContent = 'Select areas';
      form.querySelector('p').textContent = 'Check rows or enter one area ID per line. Leave the list blank to include all areas. This assay has no registered point coordinates.';
    }
    out.prepend(form);
    const status = $(form, '[role="status"]');
    let corner;
    const checks = new Map();
    function syncChecks() {
      const ids = new Set(form.elements.ids.value.split('\n').map(value => value.trim()));
      for (const [id, box] of checks) box.checked = ids.has(id);
    }
    if (loadedAreas) {
      const ids = form.elements.ids;
      ids.addEventListener('input', syncChecks);
      const header = out.querySelector('thead tr');
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = 'Select';
      header.prepend(th);
      for (const [i,row] of [...out.querySelectorAll('tbody tr')].entries()) {
        const id = loadedAreas[i].obs_id;
        const label = add(row.insertCell(0), 'label', 'sx-area-check');
        const checkbox = add(label, 'input');
        checkbox.type = 'checkbox';
        checkbox.setAttribute('aria-label','Select area ' + id);
        checks.set(id, checkbox);
        checkbox.onchange = () => {
          const selected = new Set(ids.value.split('\n').map(value => value.trim()).filter(Boolean));
          if (checkbox.checked) selected.add(id);
          else selected.delete(id);
          ids.value = [...selected].join('\n');
        };
      }
    }
    form.onreset = () => {
      corner = null;
      status.textContent = '';
      for (const box of checks.values()) box.checked = false;
    };
    out.addEventListener('st-pick', ({ detail: row }) => {
      if (!form.isConnected) return;
      if (!xy) {
        const ids = form.elements.ids;
        ids.value = uniq([...ids.value.split('\n').filter(Boolean), row.obs_id]).join('\n');
      } else if (num(row.x) !== null && num(row.y) !== null) {
        if (!corner) {
          corner = row;
          status.textContent = `First corner (${row.x}, ${row.y}). Pick the opposite corner.`;
        } else {
          for (const axis of ['x', 'y']) {
            form.elements[axis + 'Min'].value = Math.min(+corner[axis], +row[axis]);
            form.elements[axis + 'Max'].value = Math.max(+corner[axis], +row[axis]);
          }
          corner = null;
          status.textContent = 'Bounds set. Check the selection before adding it.';
        }
      }
    }, { signal });
    form.onsubmit = async (event) => {
      event.preventDefault();
      const params = { ...query };
      const bounds = Object.fromEntries(new FormData(form));
      const ids = new Set((bounds.ids || '').split('\n').map((s) => s.trim()).filter(Boolean));
      const [x0, x1, y0, y1] = ['xMin', 'xMax', 'yMin', 'yMax'].map((k, i) => num(bounds[k]) ?? (i % 2 ? Infinity : -Infinity));
      if (x0 > x1 || y0 > y1) { status.textContent = 'Minimum bounds must not exceed maximum bounds.'; return; }
      if (xy && !params.f_fov && data.facets.fov?.length > 1) {
        status.textContent = 'Apply a single field of view first. Different fields can reuse local coordinates.';
        return;
      }
      const button = $(form, 'button');
      if (button.disabled) return;
      button.disabled = true;
      const selected = [], seen = new Set();
      try {
        if (loadedAreas) {
          for (const row of loadedAreas) if (!ids.size || ids.has(row.obs_id)) {
            selected.push(row);
            seen.add(row.obs_id);
          }
        } else {
          await batches(params, data, signal, (offset) => {
            status.textContent = `Reading all matching observations (${offset.toLocaleString()} / ${data.count.toLocaleString()})…`;
          }, (batch) => {
            for (const row of records(data.columns, batch)) {
              if (xy ? (num(row.x) === null || num(row.y) === null || +row.x < x0 || +row.x > x1 || +row.y < y0 || +row.y > y1)
                     : ids.size && !ids.has(row.obs_id)) continue;
              selected.push(row);
              if (!xy) seen.add(row.obs_id);
            }
          });
        }
        if (signal.aborted || !form.isConnected) return;
        if ([...ids].some((id) => !seen.has(id))) throw Error(loadedAreas
          ? 'One or more area IDs are absent from this sample. Check the list and try again.'
          : 'One or more area IDs are absent from the filtered sample. Check the IDs and filters.');
        if (!selected.length) throw Error('No observations match this selection.');
        const filters = Object.entries(params).filter(([k, v]) => (k === 'q' || k.startsWith('f_')) && v);
        const description = (xy ? `x [${x0}, ${x1}], y [${y0}, ${y1}]` : ids.size ? 'Exact area IDs' : 'All matching areas') +
          filters.map(([k, v]) => ' · ' + k.replace(/^f_/, '') + ' = ' + v).join('');
        nativeRegions.push({ id: ++nativeSerial, dataset: params.dataset, description, filters: JSON.stringify(filters), rows: selected });
        regionSummary();
        status.textContent = `Region ${nativeSerial} added with ${selected.length.toLocaleString()} observations. Compare and export below.`;
      } catch (error) {
        if (!signal.aborted) status.textContent = error.message;
      } finally {
        button.disabled = false;
      }
    };
  }

  function switchSample(id, section) {
    const next = new URL(location.href);
    next.searchParams.set('dataset', id);
    next.searchParams.delete('id');
    if (section) next.hash = section;
    location.assign(next);
  }
  function chooser(candidates, selected, title) {
    return `<label class="sr-grow">${esc(title)}<select data-choose>${selected ? '' : opt('', 'Choose a sample…')}${candidates.map((s) => opt(s.id, s.id.split(':').slice(2).join(':') + ' · ' + s.platform + ' · ' + s.id.split(':')[1], s.id === selected)).join('')}</select></label>`;
  }
  // A reviewed table ID is local to its dataset. Related design and enrichment
  // tables are children of a comparison, not additional comparisons.
  function degModels(meta) {
    return meta.options.filter(o => o.feature === 'DEG' && !/ · (design|enrichment)/i.test(o.title));
  }
  function degReason(meta) {
    const record = meta.features.find(f => f.feature === 'DEG');
    if (!record) return 'The differential expression index is unavailable for this dataset.';
    if (record.status === 'provisional_only')
      return 'Donor pairing is unconfirmed. The study-level comparisons cannot be assigned to this section reliably.';
    const review = record.design_review || '';
    const study = meta.dataset.split(':')[1];
    // Keep distinctions between different reasons within the same study.
    switch (record.comparison_scope) {
      case 'design_confounded':
        return 'Controls and tumours were processed on separate slides. Disease and slide effects cannot be separated.';
      case 'qc_gap':
        return 'Too few control sections passed quality checks at each time point to compare independent animals.';
      case 'unpaired':
        return review.startsWith('This is a healthy section')
          ? 'This healthy section was not part of the paired acne comparison, which used non-lesional skin from affected donors.'
          : 'No lesion from the same donor could be confirmed for this section.';
      case 'insufficient_units':
        return ({
          GSE166948: 'The wound and genotype groups lack independent biological replicates.',
          GSE167889: 'Only one section is available for each comparison diagnosis. The two diagnoses cannot be pooled.',
          GSE168013: 'This pilot panel has only one patient per diagnostic group.',
          GSE178758: 'Only one spatial section is available per time point.',
          GSE206391: 'Both captures come from one patient with overlapping diagnoses and cannot be assigned to separate disease groups.',
          GSE278169: 'Only one section is available at day 12 and one at day 21.',
          GSE286129: 'The two developmental stages lack independent biological replicates.',
          GSE295061: 'Only one section is available per genotype.',
          GSE301486: 'Only one case is available, and the case and control share a capture.',
          GSE310658: 'The mock and treatment groups have only one spatial sample each.',
        })[study] || 'There are too few independent biological replicates for this comparison.';
      case 'missing_key':
        if (study === 'GSE306130') return review.startsWith('This mixed tissue microarray')
          ? 'Tissue cores cannot be linked reliably to patients, tumour types and immune status.'
          : 'Only one immunocompetent sample per tumour type is available, and donor independence is unconfirmed.';
        return ({
          GSE182825: 'Regions and biopsies cannot be linked reliably to individual patients.',
          GSE294009: 'Regions cannot be linked reliably to the individual patients.',
          GSE298774: 'Nevus and tumour regions cannot be distinguished reliably without lesion labels for each barcode.',
          GSE306162: 'Baseline and post-challenge tissue share a capture. Bins cannot be assigned reliably to individual mice and time points.',
          GSE326639: 'The regions cannot be linked to independent animals within matched genotype and time groups.',
        })[study] || review || 'Sample identities or group assignments could not be verified.';
      case 'no_comparator':
        return ({
          'E-MTAB-15458': 'Only healthy skin sections are available. No matching atopic dermatitis section was included.',
          GSE144239: 'Both tumour sections come from one patient. No matched normal spatial sample is available.',
          GSE173651: 'Repeat sections from two specimens do not establish replicated treatment groups.',
          GSE181297: 'Only one keloid section is available, with no matching spatial control.',
          GSE281086: 'This capture pools tissue from three mice under one condition. There is no comparison group.',
          GSE308929: 'Both sections come from one healthy donor.',
          GSE308952: 'Only a control wound section is available at day 4. No treated section was included.',
          GSE312129: 'No matching healthy spatial controls are available. Healthy controls were measured by Multiome only.',
          GSE312932: 'No independent healthy spatial control group is available for these donors.',
          GSE333479: 'Both sections are from untreated skin, and animal identities are unconfirmed.',
          'S-BIAD2376': 'This section did not meet the cell-type and donor criteria for any paired epidermis–dermis comparison.',
        })[study] || review || 'No matching comparison group is available.';
      default:
        return review || 'No verified differential comparison is linked to this dataset.';
    }
  }
  function render(root, id, meta, model) {
    const group = groups[id],
      all = meta.options
        .filter((o) => group.includes(o.feature) &&
          (!model || o === model || o.title.startsWith(model.title + ' · ')))
        .sort((a, b) => group.indexOf(a.feature) - group.indexOf(b.feature));
    const features = meta.features.filter((f) => group.includes(f.feature));
    const candidates = samples.filter((s) => s.available.includes(group[0]));
    const label = features[0]?.feature || group[0];
    if (id === 'deg' && !degModels(meta).length) {
      root.replaceChildren();
      add(root, 'p', 'sr-hint').textContent = degReason(meta);
      return;
    }
    const sampleControl = id === 'deg' ? '' : chooser(samples, meta.dataset, 'Sample / Technology');
    const resultLabel = id === 'deg' ? 'Result table' : 'Analysis view';
    const restoreFocus = id === 'roi-selection' && $(root, '.sr-select [data-choose]') === document.activeElement;
    root.innerHTML = `<div class="sr-line sr-select">${sampleControl}${all.length ? `<label class="sr-grow">${resultLabel}<select data-result>${all.map((o) => opt(o.id, o.title)).join('')}</select></label>` : ''}${reviewBadge}</div><div data-content></div>`;
    const picker = $(root, '[data-choose]');
    if (restoreFocus) picker.focus({preventScroll:true});
    if (picker) picker.onchange = (e) => {
      if (!e.target.value) return;
      if (id !== 'roi-selection') return switchSample(e.target.value, id);
      // Change the review sample without discarding drawn or saved regions.
      const select = e.target;
      const request = new AbortController();
      pending.get(root)?.abort();
      pending.set(root, request);
      // Keep the sample selector active for a subsequent change. A new
      // selection must never appear alongside the previous sample's image.
      const previous = $(root, '[data-result]');
      if (previous) previous.disabled = true;
      body.textContent = 'Opening archived sample…';
      api({ view: 'review-index', dataset: select.value }, request.signal)
        .then((next) => { if (!request.signal.aborted) render(root, id, next); })
        .catch((err) => {
          if (request.signal.aborted) return;
          render(root, id, meta);
          const warning = add(root, 'p');
          warning.textContent = err.message;
        });
    };
    const body = $(root, '[data-content]');
    if (!all.length) {
      const reasons = {
        not_applicable: 'This analysis does not apply to this sample.',
        not_estimable: 'The available design does not support an estimate.',
        screened_zero: 'Screening was completed. No candidates passed.',
        computed_no_FDR_hits: 'The analysis was completed. No results passed the recorded FDR cutoff.',
      };
      const reason = features[0]?.design_review || reasons[features[0]?.status] || 'No ' + label + ' table is connected for this sample.';
      body.innerHTML = `<p class="sr-hint">${esc(reason)}</p>${features.length ? '<details class="sr-method"><summary>Design and coverage</summary><p>'+esc(features.map(f=>[f.limitations,f.result_detail].filter(Boolean).join(' · ')).join(' '))+'</p></details>' : ''}<div class="sr-line">${chooser(candidates, '', candidates.length + ' samples indexed for ' + label)}</div>`;
      $(body, '[data-choose]').onchange = (e) => {
        if (e.target.value) switchSample(e.target.value);
      };
      return;
    }
    const result = $(root, '[data-result]');
    let cancel,
      serial = 0;
    function select(target = '', defaults = {}) {
      cancel?.abort();
      const o = all.find((v) => String(v.id) === result.value),
        f = features.find((v) => v.feature === o.feature);
      const isGene = o.target === 'gene';
      const isMap = o.target === 'pathway';
      const query = { view: 'review-table', dataset: meta.dataset, id: o.id, limit: '20', offset: '0' };
      if (isGene || isMap)
        query.target = target || (isGene ? initial.searchParams.get('gene') || 'KRT14' : '');
      const evidence = [
        f.method,
        f.analysis_denominator,
        f.limitations,
        f.result_detail,
        f.within_file_selector,
        f.feature_version,
        (meta.review_status || meta.public_admission) === 'HOLD' && 'The original review flagged this collection for follow-up (HOLD). Interpret each result using its design, coverage and limitations.',
      ].filter(Boolean);
      body.innerHTML = `<details class="sr-method"><summary>Methodology · ${esc(field(o.status))} · ${esc(f.observation_unit)}</summary><p>${esc(o.note)}</p>${evidence.map((t) => `<p>${esc(t)}</p>`).join('')}${referenceNote(o.feature)}</details>
        <form class="sr-line" data-form>${isGene || isMap ? `<label>${isMap ? 'Exact pathway' : 'Measured gene'}<input name="target" value="${esc(query.target)}" placeholder="${isMap ? 'First available pathway' : 'Gene or feature ID'}"></label>` : ''}
        <label>${id === 'deg' ? 'Gene search' : id === 'pathways' ? 'Search pathway' : 'Search'}<input name="q" type="search" placeholder="Gene, term or ID"></label><span data-filters class="sr-line"></span>
        <button class="sr-primary">Apply</button><button type="button" data-clear>Clear</button></form>
        <p role="status" data-status></p><div data-out></div>`;
      const form = $(body, 'form'),
        status = $(body, '[data-status]'),
        out = $(body, '[data-out]');
      $(body, '[data-clear]').onclick = () => select();
      form.onsubmit = (e) => {
        e.preventDefault();
        Object.assign(query, Object.fromEntries(new FormData(form)), { offset: '0' });
        load();
      };
      form.addEventListener('change', (e) => {
        if (e.target.tagName === 'SELECT') form.requestSubmit();
      });
      function filters(data) {
        const host = $(form, '[data-filters]');
        host.innerHTML =
          Object.entries(data.facets)
            .filter(([, vs]) => vs.length > 1)
            .map(
              ([k, vs]) =>
                `<label>${esc(field(k))}${vs.length === 300 ? ' (first 300)' : ''}<select name="f_${k}">${opt('', 'All')}${vs.map((v) => opt(v, v, v === query['f_' + k])).join('')}</select></label>`,
            )
            .join('') +
          (data.fdr
            ? `<label>${esc(field(data.fdr))} ≤<input class="sr-small" type="number" name="fdr" min="0" max="1" step="any" value="${esc(query.fdr)}"></label>`
            : '') +
          (data.effect
            ? `<label>Absolute effect ≥<input class="sr-small" type="number" name="effect" min="0" step="any" value="${esc(query.effect)}"></label><label>Direction<select name="direction">${opt('', 'Both')}${opt('up', 'Positive', query.direction === 'up')}${opt('down', 'Negative', query.direction === 'down')}</select></label>`
            : '');
      }
      async function load() {
        cancel?.abort();
        cancel = new AbortController();
        pending.set(root, cancel);
        const signal = cancel.signal,
          ticket = ++serial;
        status.textContent = 'Reading recorded results…';
        out.replaceChildren();
        try {
          const data = await api(query, signal);
          if (signal.aborted || ticket !== serial) return;
          filters(data);
          const page = records(data.columns, data.rows),
            chart = records(data.projection, data.chart);
          const start = data.offset + 1,
            end = data.offset + page.length;
          status.textContent = data.count
            ? `${data.count.toLocaleString()} matching rows · table ${start}–${end}${data.stride > 1 ? ' · chart subset uses every ' + data.stride + 'th matching source row (' + chart.length.toLocaleString() + ' rows)' : ''}.`
            : data.examined === 0 ? 'The connected result contains no rows.' :
              data.fdr && query.fdr && !query.q && !query.effect && !query.direction && !Object.keys(query).some(k => k.startsWith('f_') && query[k]) && data.testedFdr
                ? 'No adjusted values meet this cutoff among ' + data.testedFdr + ' rows with reported values.'
                : 'No rows match these filters. Missing statistics are not treated as non-significant.';
          if (o.status === 'computed_no_FDR_hits')
            status.textContent += ' No hits passed the original FDR cutoff. Displayed rows are tested results.';
          if (o.status === 'screened_zero')
            status.textContent += ' No candidates passed the original screen.';
          if (!page.length) return;
          out.innerHTML = `<div data-chart></div><div data-selected></div>
            <div class="sr-line"><button data-prev ${data.offset ? '' : 'disabled'}>Previous</button><button data-next ${end < data.count ? '' : 'disabled'}>Next</button>
            <button data-export>Save filtered TSV</button><span class="sr-sub">Select a row for its fields and available links.</span></div>
            <div class="sr-scroll"><table><thead><tr>${data.columns.map((k, j) => `<th><button data-sort="${j}">${esc(field(k))} ${data.sort === k ? (query.descending === '1' ? '↓' : '↑') : ''}</button></th>`).join('')}</tr></thead>
            <tbody>${data.rows.map((r, j) => `<tr data-row="${j}" tabindex="0">${r.map((v,i) => `<td title="${esc(crop(v, 1600))}">${esc(crop(String(short(v,data.columns[i])), 120))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
          const detail = $(out, '[data-selected]');
          async function linked(gene, target) {
            const expr = meta.options.find((t) => t.feature === 'Spatial Expression');
            if (!expr) {
              target.textContent = 'No compatible expression map for this sample.';
              return;
            }
            target.textContent = 'Reading ' + gene + '…';
            const request = (target.dataset.request = gene);
            try {
              const map = await api(
                { view: 'review-table', dataset: meta.dataset, id: expr.id, target: gene, limit: 1 },
                signal,
              );
              if (target.dataset.request !== request) return;
              target.innerHTML = `<h4>${esc(gene)} · recorded source values</h4><p>${map.chart.length} of ${map.count} observations. Native coordinates. This map does not establish interaction or differential expression.</p><div></div><p data-map-info></p>`;
              graph(
                $(target, 'div'),
                records(map.projection, map.chart),
                map.projection,
                (r) => ($(target, '[data-map-info]').textContent = describe(r)),
                {dataset:meta.dataset, signal, gene},
              );
            } catch (err) {
              if (!signal.aborted && target.dataset.request === request) target.textContent = err.message;
            }
          }
          function inspect(r) {
            out.dispatchEvent(new CustomEvent('st-pick', { detail: r }));
            detail.innerHTML = `<p class="sr-hint sr-readout">${esc(describe(r))}</p><div class="sr-line" data-links></div><div data-extra></div><div class="sr-split" data-maps></div>`;
            const links = $(detail, '[data-links]'),
              extra = $(detail, '[data-extra]'),
              maps = $(detail, '[data-maps]');
            const button = (name, handler) => {
              const b = document.createElement('button');
              b.textContent = name;
              b.onclick = handler;
              links.append(b);
            };
            const gene = r.gene || r.gene_name || r.gene_symbol || r.symbol || r.gene_id || (o.feature === 'DEG' ? r.feature : '');
            if (gene) button('Map ' + gene, () => linked(gene, maps));
            if (r.ligand && r.receptor)
              button('Compare ligand and receptor maps', () => {
                maps.replaceChildren();
                for (const g of [r.ligand, r.receptor]) {
                  const sub = document.createElement('div');
                  maps.append(sub);
                  linked(g, sub);
                }
              });
            if ((r.pathway || r.program) && all.some((v) => v.title === 'Activity map'))
              button('Open activity map', () => {
                result.value = all.find((v) => v.title === 'Activity map').id;
                select(r.pathway || r.program);
              });
            if (r.hit_genes) network(extra, r, page, linked);
            if (
              id === 'domains' &&
              (r.domain || r.internal_domain) &&
              o.feature === 'Spatial Domains' &&
              all.some((v) => v.feature === 'Cluster Markers')
            )
              button('Markers for ' + (r.domain || r.internal_domain), () => {
                result.value = all.find((v) => v.feature === 'Cluster Markers').id;
                select('', r.domain ? {f_domain:r.domain} : {f_internal_domain:r.internal_domain});
              });
          }
          if (o.status !== 'screened_zero') graph(
            $(out, '[data-chart]'),
            chart,
            data.projection,
            (r) => {
              const full = r.go_id ? page.find((t) => t.go_id === r.go_id) : null;
              if (r.go_id && !full) {
                form.elements.q.value = r.go_id;
                form.requestSubmit();
                return;
              }
              inspect(full || r);
            },
            {dataset:meta.dataset, signal, gene:isGene ? query.target : '',
              threshold:num(query.fdr) ?? 0.05, minEffect:num(query.effect) ?? 0},
          );
          if (id === 'roi-selection' && o.feature === 'Region Explorer') nativeSelection(out, data, query, signal);
          if (page[0].hit_genes) inspect(page[0]);
          out.querySelectorAll('[data-row]').forEach((tr) => {
            tr.onclick = () => inspect(page[+tr.dataset.row]);
            tr.onkeydown = (e) => {
              if (e.key === 'Enter') tr.click();
            };
          });
          out.querySelectorAll('[data-sort]').forEach(
            (b) =>
              (b.onclick = () => {
                const k = data.columns[+b.dataset.sort];
                query.descending = data.sort === k && query.descending !== '1' ? '1' : '0';
                query.sort = k;
                query.offset = '0';
                load();
              }),
          );
          $(out, '[data-prev]').onclick = () => {
            query.offset = String(Math.max(0, data.offset - 20));
            load();
          };
          $(out, '[data-next]').onclick = () => {
            query.offset = String(end);
            load();
          };
          $(out, '[data-export]').onclick = async (e) => {
            const b = e.currentTarget;
            b.disabled = true;
            const tsv = [tabLine(data.columns)];
            try {
              await batches(query, data, signal, (offset) => {
                b.textContent = `Saving ${offset.toLocaleString()} / ${data.count.toLocaleString()}`;
              }, (rows) => {
                for (const row of rows) tsv.push(tabLine(row));
              });
              save(
                tsv.join('\n') + '\n',
                ('ST-' + exportScope + '-' + meta.dataset + '-' + o.title).replace(/[^\w.-]/g, '_') + '.tsv',
                'text/tab-separated-values',
              );
            } catch (err) {
              if (!signal.aborted) status.textContent = err.message;
            } finally {
              b.disabled = false;
              b.textContent = 'Save filtered TSV';
            }
          };
          workspace({
            id,
            meta,
            o,
            out,
            page,
            chart,
            data,
            query,
            signal,
            inspect,
            linked,
            selectOption: (entry, defaults) => {
              result.value = entry.id;
              select('', defaults);
            },
          });
        } catch (err) {
          if (!signal.aborted) status.textContent = err.message;
        }
      }
      Object.assign(query, defaults);
      if (defaults.q) form.elements.q.value = defaults.q;
      load();
    }
    result.onchange = () => select();
    select();
  }

  // All viewers on a page can use one admitted roster. Keep dataset-level
  // queries independent so that switching samples still cancels stale work.
  const indexReady = api({ view: 'review-index' });
  window.STReview = Object.freeze({
    mountAreaSelection(out, dataset, rows, signal) {
      nativeSelection(out, {columns:Object.keys(rows[0])}, {dataset}, signal, rows);
    },
    indexReady, api, english, switchSample, referenceNote, network, degModels, degReason,
    openDegTables(root, meta, model) {
      if (meta !== currentMeta || !degModels(meta).includes(model)) return;
      pending.get(root)?.abort();
      render(root, 'deg', meta, model);
    },
    get samples() { return samples; },
    get active() { return active; },
    get meta() { return currentMeta; },
  });
  let currentMeta = null;

  async function show(id) {
    const exact = samples.find((s) => s.id === id),
      matches = samples.filter((s) => s.id.endsWith(':' + id));
    const sample = exact?.id || (matches.length === 1 ? matches[0].id : null);
    if (!sample) {
      if (!active) for (const [, box] of mounts) {
        box.replaceChildren();
        add(box, 'p', 'sr-hint').textContent = 'No unique spatial dataset matches this link. Select a dataset in the Sample Browser.';
        const browser = add(box, 'a');
        browser.href = '/assays/spatial/#dataset-preview';
        browser.textContent = 'Open Sample Browser';
      }
      return;
    }
    if (sample === active) return;
    active = sample;
    currentMeta = null;
    sampleRequest?.abort();
    sampleRequest = new AbortController();
    const token = ++revision;
    document.dispatchEvent(new Event('st:review-changing'));
    const notices = [];
    for (const [id, box] of mounts) {
      const section = document.getElementById(id);
      if (section && document.querySelector('script[src*="-exact.js"]')) {
        section.querySelector(':scope > [data-sample-status]')?.remove();
        section.querySelector(':scope > .mx, :scope > .sx')?.replaceChildren();
        const more = section.querySelector(':scope > .mx-extra, :scope > .sx-more');
        if (more) more.hidden = true;
        const notice = document.createElement('p');
        notice.dataset.sampleStatus = '';
        notice.setAttribute('role', 'status');
        notice.textContent = 'Opening ' + sample + '…';
        section.firstElementChild.after(notice);
        notices.push({ notice, more });
      }
      pending.get(box)?.abort();
      box.textContent = 'Opening ' + sample + '…';
    }
    try {
      const meta = await api({ view: 'review-index', dataset: sample }, sampleRequest.signal);
      if (token !== revision) return;
      for (const { notice, more } of notices) {
        notice.remove();
        if (more) more.hidden = false;
      }
      for (const [id, box] of mounts) {
        if ((['deg','svg-go','pathways','domains','niches','cell-distribution'].includes(id) &&
            document.querySelector('script[src*="spatial-molecular-exact"]')) ||
            (['neighborhood','cci','gradients','roi-selection','region-comparison'].includes(id) &&
            document.querySelector('script[src*="spatial-interactions-exact"]'))) {
          box.replaceChildren();
          // The DEG workspace opens the tables for its current model on demand.
          if (id === 'deg') continue;
          box.addEventListener('st:open-review', () => {
            if (token === revision) render(box,id,meta);
          }, {once:true});
        } else render(box,id,meta);
        const legacy = document.getElementById(id)?.querySelector(':scope > details.st-legacy');
        if (legacy && id === 'domains' && initial.searchParams.get('layer') === 'coverage') legacy.open = true;
      }
      currentMeta = meta;
      document.dispatchEvent(new CustomEvent('st:review-ready', {detail:{dataset:sample, meta}}));
    } catch (e) {
      if (token !== revision) return;
      active = '';
      for (const [, box] of mounts) box.textContent = e.message;
      for (const { notice } of notices) {
        notice.textContent = 'Unable to open ' + sample + '. ' + e.message + ' ';
        const retry = add(notice, 'button');
        retry.type = 'button';
        retry.textContent = 'Retry';
        retry.onclick = () => show(sample);
      }
    }
  }
  async function start() {
    const style = document.createElement('link');
    style.rel = 'stylesheet';
    style.href = '/assets/spatial-results.css?v=20261219-archive';
    document.head.append(style);
    const index = await indexReady;
    terms = Object.entries(index.english || {}).sort(([a], [b]) => b.length - a.length);
    samples = index.samples;
    for (const id of Object.keys(groups)) {
      const section = document.getElementById(id);
      if (!section) continue;
      const box = document.createElement('div');
      box.className = 'st-review';
      box.dataset.panel = id;
      if (id === 'cross-study-comparison') {
        const more = add(section,'details','st-method');
        add(more,'summary').textContent = 'Study summaries and source tables';
        more.append(box);
      } else if (id === 'metadata-qc') {
        document.getElementById('ov-qc-full').append(box);
      } else if (id === 'region-markers') {
        document.getElementById('ov-markers-full').append(box);
      } else {
        const title = section.firstElementChild,
          earlier = document.createElement('details');
        earlier.className = 'st-legacy';
        const summary = document.createElement('summary');
        summary.textContent = legacy[id] || 'Previous display';
        earlier.append(summary);
        for (const el of [...section.children]) if (el !== title) earlier.append(el);
        earlier.hidden = !legacy[id];
        earlier.open = ['roi-selection', 'region-comparison', 'cross-study-comparison'].includes(id);
        if (earlier.open) {
          const live = document.createElement('div');
          live.className = 'st-legacy sr-live';
          live.append(...[...earlier.children].slice(1));
          section.append(live, box);
        } else section.append(box, earlier);
        for(const note of earlier.querySelectorAll('.st-availability')) note.remove();
        if (['svg-go', 'domains'].includes(id)) {
          const note = document.createElement('p');
          note.className = 'st-review';
          note.textContent =
            'Registered slide measurements can cover a different set of observations.';
          summary.after(note);
        }
      }
      if (id === 'roi-selection') {
        const summary = add(section, 'div', 'st-review');
        summary.dataset.nativeSummary = '';
        summary.hidden = true;
      }
      mounts.set(id, box);
    }
    document.addEventListener('multisaid:spatial-slide', (e) => show(e.detail.sample));
    await show(
      new URL(location.href).searchParams.get('dataset') || initial.searchParams.get('id') || 'SSC1',
    );
  }
  start().catch(() => {
    const note = document.createElement('p');
    note.className = 'analysis-note';
    note.setAttribute('role', 'status');
    note.textContent = 'Reviewed spatial results are unavailable. Existing tissue and inventory tools remain available.';
    const retry = add(note, 'button');
    retry.type = 'button';
    retry.textContent = 'Reload spatial results';
    retry.onclick = () => location.reload();
    document.querySelector('main')?.prepend(note);
  });
})();
