/* The comparison grid is a reader of sample-specific reviewed outputs.
   It does not pool observations, transfer labels, or fit models. */
(() => {
  'use strict';

  const rows = {
    expression: [['expression', 'Spatial expression', 'Spatial Expression']],
    molecular: [
      ['svg', 'Spatially variable genes', 'SVG'],
      ['go', 'GO enrichment', 'GO Enrichment'],
      ['pathways', 'Spatially variable pathways', 'Spatially Variable Pathways'],
    ],
    architecture: [
      ['domain', 'Spatial domains', 'Spatial Domains'],
      ['markers', 'Domain × marker gene dot plot', 'Cluster Markers'],
    ],
    microenvironment: [
      ['cell', 'Cell-type distribution', 'Cell-type Mapping'],
      ['abundance', 'Deconvolution', 'Deconvolution'],
      ['niche', 'Niche discovery', 'Niche Discovery'],
    ],
    interactions: [
      ['neighborhood', 'Neighborhood enrichment', 'Neighborhood Enrichment'],
      ['cci', 'Spatial CCI', 'Spatial CCI'],
      ['gradient', 'Spatial gradients · gene', 'Spatial Gradients'],
      ['profile', 'Spatial gradients · cell types', 'Spatial Gradients'],
    ],
  };
  const cautions = {
    expression: 'Compare spatial patterns, not absolute intensities. Each map uses the sample’s own scale and source values. Gray means unmeasured.',
    molecular: 'Rankings use the tested panel of each sample. Compare coverage and background genes before interpreting enrichment or adjusted P values.',
    architecture: 'Domain numbers and colors are local to each section. Compare markers rather than matching domain IDs. Expression scales are sample-specific.',
    microenvironment: 'Labels and colors are sample-specific. Dominant signals describe mixed spatial units. RNA weights and cell2location quantiles have different meanings and scales.',
    interactions: 'Co-occurrence and ligand–receptor candidates do not establish signaling. Recorded axes can differ in direction, scale and anatomical reference.',
  };
  const measure = window.STMeasure;
  const english = s => window.STReview.english(s);
  const cellName = (id, name) => window.STScope?.displayName?.(id, name) ?? name;
  const num = x => x != null && String(x).trim() && Number.isFinite(+x) ? +x : null;
  const fmt = measure.number;
  const count = x => x.toLocaleString('en-US');
  const unique = a => [...new Set(a)];
  const pick = (r, ...keys) => keys.map(k => r[k]).find(x => x != null && x !== '');
  const pretty = s => english(s).replace(/^(HALLMARK|GO[PMCBF]{2})_/, '').replaceAll('_', ' ');
  function add(p, tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    p.append(el);
    return el;
  }
  const div = (p, cls, text) => add(p, 'div', cls, text);
  const note = (p, text) => add(p, 'p', 'cp-note', english(text));
  function button(p, label, fn) {
    const b = add(p, 'button', 'cp-button', label);
    b.type = 'button';
    b.onclick = fn;
    return b;
  }
  function select(p, label, options, change, display = value => value) {
    const row = add(p, 'label', 'cp-select', label);
    const field = add(row, 'select');
    options.forEach((v, i) => field.add(new Option(english(display(v) || 'Unspecified'), String(i))));
    field.onchange = () => change(options[field.selectedIndex]);
    return field;
  }
  function link(record, samples, gene, page = 'details', hash = 'sample-overview') {
    const url = new URL(page + '.html', location.href);
    url.search = location.search;
    const q = url.searchParams;
    q.delete('id');
    q.set('dataset', record.id);
    if (samples.length === 2) q.set('compare', samples.find(s => s.id !== record.id).id);
    else q.delete('compare');
    if (gene) q.set('gene', gene);
    url.hash = hash;
    return url.href;
  }

  function download(name, data) {
    // Encode panels separately so a multi-sample export need not create a
    // single large JS string. Keep raw values, nulls, source units and IDs.
    const parts = ['{"panels":['];
    for (const [i, obj] of data.entries()) {
      if (i) parts.push(',');
      parts.push(new Blob([JSON.stringify(obj)]));
    }
    parts.push(']}');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(parts, {type: 'application/json'}));
    a.download = 'ST-' + name.replace(/[^a-z0-9_-]+/gi, '-') + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }

  function enlarge(panel) {
    const {card, body, signal} = panel;
    const dialog = add(card, 'dialog', 'cp-dialog');
    const header = div(dialog, 'cp-head');
    add(header, 'strong', '', panel.sample.sample + ' · ' + panel.title);
    button(header, 'Close', () => dialog.close());
    dialog.append(body);
    dialog.setAttribute('aria-label', panel.title + ' · ' + panel.sample.sample);
    const close = () => dialog.close();
    signal.addEventListener('abort', close, {once: true});
    dialog.onclose = () => {
      signal.removeEventListener('abort', close);
      card.append(body);
      dialog.remove();
    };
    dialog.showModal();
  }

  function panelFor(grid, row, sample, options) {
    const [key, title, feature] = row;
    const card = div(grid, 'cp-cell');
    card.dataset.row = key;
    card.dataset.sample = sample.id;
    card.setAttribute('role', 'group');
    card.setAttribute('aria-label', title + ' · ' + sample.sample);
    const tools = div(card, 'cp-head');
    const name = add(tools, 'span', '', sample.sample);
    name.title = sample.id;
    const body = div(card, 'cp-body', 'Loading…');
    const panel = {key, title, feature, sample, card, body, signal: options.signal, options};
    const zoom = button(tools, 'Enlarge', () => enlarge(panel));
    const save = button(tools, 'JSON', () => download(sample.id + '-' + key, [panel.export()]));
    save.title = 'Export this panel with source values and method';
    zoom.disabled = save.disabled = true;
    const provenance = {
      dataset: sample.id, study: sample.study, platform: sample.platform, species: sample.species,
      analysis: title, topic: options.topic, gene: options.gene, caveat: cautions[options.topic],
    };
    const source = window.STScope?.annotationSource(sample.id);
    if (source) provenance.sample_annotation = {
      source: window.STScope.annotationSources[source],
      method: window.STScope.qualification(sample.id),
      marker_check: window.STReference?.status(sample.id),
      matrix_check: window.STReference?.matrixStatus(sample.id) || undefined,
    };
    panel.export = () => ({...provenance, ...panel.values?.()});
    panel.done = (values, method) => {
      panel.values = values;
      card.dataset.state = 'ready';
      zoom.disabled = save.disabled = false;
      const d = add(body, 'details', 'cp-method');
      add(d, 'summary', '', 'Method and limits');
      for (const key of ['method', 'analysis_denominator', 'limitations']) if (method?.[key]) note(d, method[key]);
      if (method?.status) note(d, 'Source status · ' + pretty(method.status));
      d.insertAdjacentHTML('beforeend', window.STReview.referenceNote(feature));
    };
    panel.empty = (message, error = false) => {
      card.dataset.state = error ? 'error' : 'unavailable';
      body.replaceChildren();
      div(body, 'cp-missing', english(message));
      panel.values = () => ({state: card.dataset.state, reason: message});
    };
    panel.context = ctx => {
      let method = ctx.meta.features.find(f => f.feature === feature);
      if (feature === 'Cross-study Comparison') {
        provenance.review_status = ctx.meta.review_status;
        provenance.caveat = 'Separate sample scales. Area IDs do not supply point coordinates.';
        provenance.source_table = feature;
        if (method) method = {
          feature: title, observation_unit: method.observation_unit, feature_version:method.feature_version,
          status:method.status, has_usable_result:method.has_usable_result,
          analysis_denominator:method.analysis_denominator,
          method:'Match the full target name in this sample. Check each reporter separately against its area count and total.',
          limitations:'Pooled areas can share a donor. A measurement describes the whole area. Each sample has its own scale.',
        };
      }
      const scope = [sample.species, sample.platform, method?.observation_unit, method?.feature_version, method?.method];
      if (scope.every(Boolean)) panel.scaleGroup = JSON.stringify(scope);
      Object.assign(provenance, {version: ctx.meta.version, attribution: ctx.meta.attribution, method});
      return method;
    };
    return panel;
  }

  function appendMap(panel, axis, values, title, continuous, pickLabel, signal = panel.signal) {
    const host = div(panel.body, 'cp-map mx');
    const chart = window.STSpatialViews.spatialMap(host, axis, {
      continuous, title, signal, pick: pickLabel, name: english,
    });
    chart.set(values, title);
    const canvas = host.querySelector('canvas');
    canvas.dataset.observations = axis.ids.length;
    const field = host.querySelector('.mx-row label select');
    return {chart, host, canvas, field: field && axis.fov.length && unique(axis.fov).length > 1 ? field : null};
  }

  function composition(container, columns, samples) {
    container.replaceChildren();
    const sources = columns.filter(Boolean);
    if (!sources.length) return;
    const cellOnly = sources.length === samples.length && sources.every(c => c.axis.displayUnit === 'Cell');
    add(container, 'h4', '', cellOnly ? 'Cell labels by field' : 'Observation labels by field');
    note(container, 'Percent of spatial units with each label in the displayed field, including unresolved and unassigned units. A dash means the label was not recorded here. These percentages do not estimate cell fractions in mixed units.');
    if (sources.some(c => c.axis.referenceMode)) note(container,
      'Columns marked scSAID show broad lineage evidence. Other columns retain their recorded labels. Only compare columns with the same method.');
    const table = add(div(container, 'cp-table-wrap'), 'table');
    const header = table.createTHead().insertRow();
    add(header, 'th', '', 'Label');
    const sets = columns.map(c => {
      if (!c) return null;
      const labels = window.STSpatialViews.layer(c.axis, 'cell');
      const freq = new Map();
      let n = 0;
      labels.forEach((v, i) => {
        if (c.map.field && c.axis.fov[i] !== c.map.field.value) return;
        const name = v ?? 'Unassigned';
        freq.set(name, (freq.get(name) || 0) + 1);
        n++;
      });
      return {freq, n};
    });
    samples.forEach((s, i) => {
      const a = columns[i]?.axis;
      add(header, 'th', '', s.sample + (a ? ' · ' + a.displayUnit.toLowerCase() + 's' +
        (a.referenceMode ? ' · ' + a.layers.cell.title : ' · recorded labels') : ' · unavailable'));
    });
    const body = table.createTBody();
    for (const label of unique(sets.flatMap(s => s ? [...s.freq.keys()] : [])).sort()) {
      const tr = body.insertRow();
      add(tr, 'th', '', english(label));
      for (const s of sets) {
        const hit = s?.freq.get(label);
        const td = add(tr, 'td', '', hit == null || !s.n ? '—' : fmt(100 * hit / s.n) + '%');
        if (hit != null) td.title = count(hit) + ' / ' + count(s.n);
      }
    }
  }

  // Match the field summary, keeping distinct study names even when they share
  // a standardized label. The export needs counts, not another vector of IDs.
  function labelSummary(native, axis, displayed, field) {
    const raw = native.sourceCell || native.layers.cell;
    const standard = axis.layers.cell;
    const shown = displayed.layers.cell;
    if (!raw || !standard || !shown) return {status:'unavailable'};
    if (raw.axis && axis === native) return {status:'separate_grid'};
    const origin = raw.axis || native;
    if (origin.ids !== axis.ids || displayed.ids !== axis.ids ||
        [raw,standard,shown].some(layer => layer.codes?.length !== axis.ids.length))
      return {status:'unavailable'};
    const groups = new Map();
    let observations = 0;
    for (let i = 0; i < axis.ids.length; i++) {
      if (field != null && axis.fov[i] !== field) continue;
      const a = raw.codes[i], b = standard.codes[i], c = shown.codes[i];
      const key = a + '/' + b + '/' + c;
      if (!groups.has(key)) groups.set(key, {
        source_label:raw.labels[a] ?? null, standardized_label:standard.labels[b] ?? null,
        displayed_label:shown.labels[c] ?? null, count:0,
      });
      groups.get(key).count++;
      observations++;
    }
    return {status:'available', field:field ?? null, observations, rows:[...groups.values()]};
  }

  async function mapped(panel, ctx, update) {
    const {key, sample, options, body} = panel;
    const shared = window.STSpatialViews;
    const native = await shared.geometry(ctx);
    const axis = shared.layerAxis(native, key);
    let displayed = axis;
    const continuous = key === 'expression';
    let values = continuous ? await shared.expression(ctx, options.gene) : shared.layer(axis, key);
    ctx.signal.throwIfAborted();
    if (!values.some(x => continuous ? num(x) != null : x != null))
      return panel.empty('No measured values on this observation axis.');
    const title = continuous ? sample.sample + ' · ' + options.gene + ' spatial expression' : panel.title;
    let selected = null;
    const choose = v => {
      selected = v === selected ? null : v;
      map.chart.highlight(selected);
      if (key === 'domain') ctx.focusMarker?.(selected);
    };
    const map = appendMap(panel, axis, values, title, continuous, continuous ? null : choose);
    if (continuous) map.canvas.classList.add('st-pair-map');
    if (key === 'domain') ctx.focusDomain = d => map.chart.highlight(d);
    const alignedCell = axis.layers.cell && !axis.layers.cell.axis;
    if (alignedCell && (key === 'cell' || continuous)) {
      const summarize = () => update({sample, map, axis:displayed});
      summarize();
      map.field?.addEventListener('change', summarize);
      const control = div(body, 'st-marker-check');
      const toggle = window.STReference?.control(control, sample.id, native, next => {
        // Expression retains its measured values. Only the label table and a
        // discrete cell map can switch to the independent reference layer.
        displayed = next.referenceMode ? next : axis;
        if (!continuous) {
          selected = null;
          map.chart.highlight(null);
          values = shared.layer(displayed, 'cell');
          map.chart.set(values);
          map.canvas.setAttribute('aria-label', displayed.referenceMode ? displayed.layers.cell.title : title);
        }
        summarize();
      });
      const matrix = control.querySelector('.st-matrix-toggle');
      if (matrix) matrix.setAttribute('aria-label', (continuous ? 'Check labels in the field summary' : 'Check cell labels') +
        ' against the scSAID RNA fit for ' + sample.sample);
      if (toggle) toggle.setAttribute('aria-label', (continuous ? 'Check labels in the field summary' : 'Check cell labels') +
        ' against scSAID markers for ' + sample.sample);
    }
    const model = ctx.meta.composition;
    const interpretation = key === 'cell' ? shared.mappingNote(model) :
      key === 'niche' ? shared.modelNote(model) : '';
    const source = interpretation || axis.notes?.[continuous ? 'gene' : key];
    if (source) note(body, source);
    if (continuous && axis.layers.cell?.axis)
      note(body, 'Cell labels are on a separate pooled grid. See Cellular Microenvironment for their distribution.');
    if (continuous) note(body, count(values.filter(x => num(x) != null).length) + ' of ' + count(values.length) + ' measured across all fields.');
    else note(body, 'Select a label to highlight it. Select it again to reset.');
    const {ids, fov, x, y, axis_key, unit} = axis;
    return () => ({axis_key, ids, x, y, unit, fov, visible_field: map.field?.value, source, values,
      observation_unit: axis.displayUnit,
      composition: key === 'cell' || key === 'niche' || (continuous && alignedCell) ? model : undefined,
      label_method: displayed.referenceMode ? displayed.layers.cell.title : undefined,
      marker_check: displayed.referenceMode && displayed.referenceMode !== 'matrix' ? displayed.notes.cell : undefined,
      matrix_check: displayed.referenceMode === 'matrix' ? displayed.notes.cell : undefined,
      label_summary: continuous || key === 'cell' ? labelSummary(native, axis, displayed, map.field?.value) : undefined,
      cell_labels: continuous && alignedCell ? shared.layer(displayed, 'cell') : undefined});
  }

  async function markers(panel, ctx) {
    const [axis, data] = await Promise.all([window.STSpatialViews.geometry(ctx), window.STDomainDots.load(ctx.id, ctx.signal)]);
    ctx.signal.throwIfAborted();
    // The signed matrix must refer to precisely the domains plotted above.
    const n = new Map();
    for (const v of window.STSpatialViews.layer(axis, 'domain')) if (v != null) n.set(v, (n.get(v) || 0) + 1);
    if (axis.axis_key !== data.axis_key || data.domains.length !== n.size ||
        data.domains.some((v, i) => n.get(v) !== data.assigned[i])) throw Error('Marker and domain axes do not match.');
    const box = div(div(panel.body, 'cp-dot-holder'), 'st-domain-dots');
    const selectDomain = d => {
      ctx.focusDomain?.(d);
      ctx.focusMarker(d);
    };
    ctx.focusMarker = window.STDomainDots.render(box, data, selectDomain, panel.options.onGeneChange);
    note(panel.body, 'Open circles mark zero detection. Dashes represent missing measurements. Select a gene for the corresponding expression maps.');
    if (ctx.id.includes(':S-BIAD2376:')) note(panel.body, 'The marker cohort includes the supplemental count matrix. Interactive gene maps can cover fewer cells.');
    return () => ({matrix: data});
  }

  async function abundance(panel, ctx, method) {
    const shared = window.STSpatialViews;
    const model = ctx.meta.composition;
    if (!shared.supportedComposition(ctx))
      return panel.empty(model?.kind === 'cell' ? 'This sample has cell labels. Deconvolution does not apply to segmented cells.' :
        model?.reason || method.limitations || 'No validated deconvolution for this sample.');
    const [{data},parent] = await Promise.all([shared.readAbundance(ctx),shared.geometry(ctx).catch(() => null)]);
    ctx.signal.throwIfAborted();
    const [s] = data.sources;
    const filter = select(panel.body, 'Lineage', s.lineages, draw, name => cellName(ctx.id, name));
    const host = div(panel.body);
    const caption = note(panel.body, '');
    let controller, values;
    ctx.signal.addEventListener('abort', () => controller?.abort(), {once: true});
    function draw() {
      const i = filter.selectedIndex, lineage = s.lineages[i];
      controller?.abort();
      controller = new AbortController();
      const axis = {
        ids: s.rows.map(r => r[0]), x: s.rows.map(r => r[1]), y: s.rows.map(r => r[2]),
        fov: [], layers: {}, displayUnit: shared.scaleName(s.scale), coordinates: s.coordinates,
      };
      axis.dataset = ctx.id;
      axis.registered = window.STHistology.axis(ctx.id,axis,controller.signal,parent);
      const estimates = s.rows.map(r => r[4 + i]);
      host.replaceChildren();
      appendMap({...panel, body: host}, axis, estimates, cellName(ctx.id, lineage) + ' · ' + s.valueUnit, true, null, controller.signal);
      caption.textContent = english(shared.modelNote(model) + ' ' + count(estimates.length) + ' of ' +
        count(+model.rows) + ' units supported. Missing locations are not zero.');
      values = {lineage, model: s.method, estimate_version: data.version, unit: s.unit, scale: s.scale,
        kind: model.kind, composition_revision: data.composition_revision, coordinate_units: s.coordinates,
        value_unit: s.valueUnit, field: s.fields[i], ids: axis.ids, x: axis.x, y: axis.y, members: s.rows.map(r => r[3]), estimates};
    }
    draw();
    return () => values;
  }

  const fdr = r => pick(r, 'fdr_bh', 'FDR', 'padj', 'q_value', 'BH');
  const moran = r => num(pick(r, 'moran_i', 'morans_I', 'Moran_I', 'I_adjusted_for_log_depth', 'depth_adjusted_I'));
  const symbol = r => pick(r, 'gene', 'gene_name', 'symbol', 'feature', 'gene_id', 'feature_id');

  // Recompute the row after each column loads or changes stratum. Raw edge
  // counts depend on graph size. Leave them and incomplete methods independent.
  function alignBars(panel, scale) {
    panel.barScale = scale;
    for (const column of panel.peers) {
      const current = column.barScale;
      if (!current) continue;
      const peers = column.scaleGroup && current.metric !== 'Directed edges'
        ? panel.peers.filter(p => p.scaleGroup === column.scaleGroup && p.barScale?.metric === current.metric)
        : [column];
      const signed = peers.some(p => p.barScale.neg);
      const max = Math.max(...peers.map(p => p.barScale.extent));
      const columns = peers.map(p => panel.peers.indexOf(p) + 1).join(', ');
      current.caption.textContent = (peers.length > 1 ? 'Shared scale for columns ' + columns : 'Sample scale') +
        ' · ' + (signed ? '−' + fmt(max) : '0') + ' to ' + fmt(max);
      for (const {value, mark} of current.bars) {
        const span = max ? Math.abs(value) / max * (signed ? 50 : 100) : 0;
        mark.style.width = span + '%';
        mark.style.left = ((signed ? 50 : 0) - (value < 0 ? span : 0)) + '%';
        mark.parentElement.classList.toggle('cp-centered', signed);
      }
    }
  }

  function ranking(panel, host, records, metric, high, molecular) {
    const extent = Math.max(high || 0, ...records.map(d => Math.abs(d.value)));
    const neg = records.some(d => d.value < 0);
    const bars = [];
    const line = div(host, 'cp-caption');
    add(line, 'span', '', metric);
    if (molecular) add(line, 'span', '', 'FDR');
    const chart = div(host, 'cp-bars' + (molecular ? ' cp-fdr' : ''));
    const detail = div(host, 'cp-readout');
    const info = note(detail, '');
    const action = div(detail);
    function inspect(b, d) {
      chart.querySelectorAll('button').forEach(node => node.setAttribute('aria-pressed', String(b === node)));
      info.textContent = b.title;
      action.replaceChildren();
      if (panel.key === 'svg') {
        button(action, 'Compare current expression', () => panel.options.onGeneChange(d.name));
      } else if (panel.key === 'go' && d.r.hit_genes) {
        const net = add(action, 'details', 'cp-method');
        add(net, 'summary', '', 'Gene–GO network');
        net.ontoggle = () => {
          if (!net.open || net.querySelector('.st-review')) return;
          window.STReview.network(div(net, 'st-review'), d.r, records.map(e => e.r), panel.options.onGeneChange);
        };
      } else if (panel.key === 'cci') {
        for (const gene of unique([d.r.ligand, d.r.receptor]).filter(Boolean))
          button(action, 'Compare ' + gene, () => panel.options.onGeneChange(gene));
      }
    }
    for (const d of records) {
      const b = add(chart, 'button');
      b.type = 'button';
      b.title = english([d.name, metric + ' ' + fmt(d.value), d.info].filter(Boolean).join(' · '));
      add(b, 'span', 'cp-name', english(d.name));
      const track = add(b, 'span', 'cp-track');
      const mark = add(track, 'i');
      bars.push({value:d.value, mark});
      if (d.value < 0) mark.className = 'cp-negative';
      add(b, 'span', '', fmt(d.value));
      if (molecular) add(b, 'span', num(fdr(d.r)) != null && +fdr(d.r) <= .05 ? 'cp-pass' : '', measure.probability(fdr(d.r)));
      b.onclick = () => inspect(b, d);
      if (b === chart.firstElementChild) inspect(b, d);
      else b.setAttribute('aria-pressed', 'false');
    }
    alignBars(panel, {metric, extent, neg, bars, caption:note(host, '')});
  }

  async function molecular(panel, ctx) {
    const {key, feature, body} = panel;
    const isGO = key === 'go';
    const table = isGO ? await ctx.table(feature, {fdr: 0.05, limit: 100}) : null;
    const all = table ? table.rows : await ctx.all(feature);
    ctx.signal.throwIfAborted();
    if (!all.length) return panel.empty(isGO ? 'No archived terms pass the GO FDR cutoff of 0.05.' : 'This screen has no ranked results.');
    const ranked = all.map(r => {
      if (isGO) return {
        name: pretty(r.term), value: +r.input_n > 0 && num(r.hit_n) != null ? r.hit_n / r.input_n : null,
        info: r.go_id + ' · ' + r.hit_n + ' of ' + r.input_n + ' genes', r,
      };
      const name = key === 'svg' ? symbol(r) : pretty(r.pathway || r.program);
      const size = r.detected_members ?? r.measured_members;
      return {name, value: moran(r), info: size != null ? size + ' measured members' : '', r};
    }).filter(d => d.name && d.value != null);
    if (!ranked.length) return panel.empty('No numeric ranking metric was recorded in this archive.');
    ranked.sort((a, b) => isGO ? +fdr(a.r) - +fdr(b.r) : b.value - a.value);
    const adjusted = 'I_adjusted_for_log_depth' in all[0] || 'depth_adjusted_I' in all[0];
    const metric = isGO ? 'Gene ratio' : adjusted ? 'Depth-adjusted Moran’s I' : 'Moran’s I';
    const subset = ranked.slice(0, 10);
    ranking(panel, body, subset, metric, isGO ? 1 : null, true);
    note(body, isGO ? 'Showing ' + subset.length + ' terms by FDR from the first ' + all.length + ' of ' + count(table.count) + ' passing the 0.05 cutoff.'
      : 'Top ' + subset.length + ' of ' + count(ranked.length) + ' by ' + metric + '. Teal marks FDR ≤ 0.05. A dash means FDR is unavailable.');
    return () => ({metric, displayed_rows: subset.map(d => d.r), source_rows: table?.count ?? all.length,
      cutoff: isGO ? 0.05 : undefined, ranking_pool: ranked.length});
  }

  async function paired(panel, ctx) {
    const {body, feature, key} = panel;
    const cci = key === 'cci';
    const entry = ctx.meta.options.find(o => o.feature === feature);
    const all = await ctx.all(entry);
    ctx.signal.throwIfAborted();
    if (!all.length || entry.status === 'screened_zero')
      return panel.empty('The screen was run. No eligible ' + (cci ? 'interactions' : 'neighborhood pairs') + ' were retained.');
    const stratum = r => [r.donor, r.condition].filter(Boolean).join(' · ');
    const strata = unique(all.map(stratum));
    if (strata.length > 1) select(body, 'Donor and condition', strata, draw);
    const pane = div(body);
    let current;
    function draw(filter) {
      pane.replaceChildren();
      const group = all.filter(r => stratum(r) === filter);
      const isScore = 'score' in group[0], pearson = 'edge_end_pearson_r' in group[0];
      const metric = cci ? isScore ? 'Candidate score' : 'Directed edges' : pearson ? 'Edge Pearson r' : 'Enrichment z score';
      if (pearson && ctx.meta.composition)
        note(pane, window.STSpatialViews.modelNote(ctx.meta.composition) +
          ' Neighbor correlations use continuous signals on supported edges, including units lacking a dominant label.');
      const display = name => cellName(ctx.id, name);
      const pairs = group.map(r => cci ? {
        name: r.ligand + ' → ' + r.receptor, value: num(isScore ? r.score : r.candidate_directed_edges), r,
        info: [r.sender_label, r.receiver_label].filter(Boolean).map(display).join(' → '),
      } : {
        name: [r.type_a || r.lineage_a || r.marker_group_a, r.type_b || r.lineage_b || r.marker_group_b].map(display).join(' × '),
        value: num(r.edge_end_pearson_r ?? r.z_score ?? r.z), r,
      }).filter(d => d.value != null);
      pairs.sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
      current = {stratum: filter, metric, rows: group};
      if (pairs.length) ranking(panel, pane, pairs.slice(0, 10), metric, pearson ? 1 : null, false);
      else {
        alignBars(panel, null);
        return note(pane, 'No measured pairs in this group.');
      }
      note(pane, 'Showing ' + Math.min(10, pairs.length) + ' of ' + count(pairs.length) + ' by absolute magnitude. ' +
        (cci ? 'Select a pair for its sender and receiver. Repeated pairs can refer to different labels.' :
          'Negative values are shown in orange. Correlations and z scores are different measures.'));
    }
    draw(strata[0]);
    return () => current;
  }

  function curve(host, label, points) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    host.append(svg);
    const draw = (tag, attrs, text, parent = svg) => {
      const e = document.createElementNS(svg.namespaceURI, tag);
      Object.entries(attrs).forEach(([k, v]) => e.setAttribute(k, v));
      if (text != null) e.textContent = text;
      parent.append(e);
      return e;
    };
    svg.setAttribute('viewBox', '0 0 410 230');
    svg.setAttribute('aria-label', english(label));
    svg.setAttribute('role', 'img');
    svg.classList.add('cp-curve');
    const finite = points.filter(d => d.y != null);
    const ymin = Math.min(0, ...finite.map(d => d.y)), ymax = Math.max(0, ...finite.map(d => d.y));
    const low = points[0].x, high = points.at(-1).x;
    const X = x => low === high ? 218 : 66 + 308 * (x - low) / (high - low);
    const Y = y => 177 - 154 * (y - ymin) / (ymax - ymin || 1);
    for (const y of ymin === ymax ? [ymin] : [ymin, (ymin + ymax) / 2, ymax]) {
      draw('line', {x1: 66, x2: 374, y1: Y(y), y2: Y(y), stroke: '#dce6ec'});
      draw('text', {x: 59, y: Y(y) + 4, 'text-anchor': 'end'}, fmt(y));
    }
    for (const x of unique([low, (low + high) / 2, high]))
      draw('text', {x: X(x), y: 198, 'text-anchor': 'middle'}, fmt(x));
    draw('text', {x: 220, y: 223, 'text-anchor': 'middle'}, points[0].axis);
    const status = note(host, 'Point to a bin for its recorded value.');
    points.forEach((d, i) => {
      if (d.y == null) return;
      const previous = points[i - 1];
      if (previous?.y != null && d.bin - previous.bin === 1)
        draw('line', {x1: X(previous.x), x2: X(d.x), y1: Y(previous.y), y2: Y(d.y), stroke: '#2677ac', 'stroke-width': 2});
      const title = d.axis + ' ' + fmt(d.x) + ' · ' + english(label) + ' ' + fmt(d.y);
      const point = draw('circle', {cx: X(d.x), cy: Y(d.y), r: 4, fill: '#216fa6', tabindex: 0, 'aria-label': title});
      draw('title', {}, title, point);
      point.onpointerenter = point.onfocus = () => { status.textContent = title; };
    });
  }
  async function gradient(panel, ctx, method) {
    const {body, options, key} = panel;
    const isGene = key === 'gradient';
    const entries = ctx.meta.options.filter(o => o.feature === panel.feature &&
      (isGene ? /^(Spatial Gradients|.* · Gene profile)$/ : /^(?:.* · )?(Cell types|Composition)$/).test(o.title));
    if (!entries.length) return panel.empty('No archived ' + (isGene ? 'gene' : 'cell-type') + ' profile for this section.');
    const profiles = [];
    for (const item of entries) {
      try {
        const data = await ctx.all(item, isGene ? {target: options.gene} : {});
        const prefix = item.title.split(' · ').slice(0, -1).join(' · ');
        for (const r of data) profiles.push({section: prefix || r.block || '', row: r});
      } catch (e) {
        if (!isGene || !e.message.includes('absent, ambiguous')) throw e;
      }
    }
    ctx.signal.throwIfAborted();
    if (!profiles.length) return panel.empty(isGene ? 'No unique archived gradient for ' + options.gene + ' on this reference axis.' :
      'No measured cell-type profile for this reference axis.');
    if (!isGene && ctx.meta.composition?.kind && ctx.meta.composition.kind !== 'cell')
      note(body, window.STSpatialViews.modelNote(ctx.meta.composition));
    const components = unique(profiles.map(p => p.section));
    if (components.length > 1) select(body, 'Component', components, draw);
    const host = div(body);
    let current;
    function draw(section) {
      host.replaceChildren();
      const data = profiles.filter(p => p.section === section).map(p => p.row);
      const label = r => isGene ? r.gene || options.gene :
        pick(r, 'cell_type', 'broad_lineage', 'reference_label', 'author_label') || 'Cell type';
      const labels = unique(data.map(label));
      const display = name => isGene ? name : cellName(ctx.id, name);
      if (labels.length > 1) select(host, isGene ? 'Gene' : 'Cell type', labels, plot, display);
      const slot = div(host);
      function plot(name) {
        slot.replaceChildren();
        const selected = data.filter(r => label(r) === name);
        current = {component: section, label: name, rows: selected};
        const series = selected.map((r, i) => {
          const bin = num(r.bin_index ?? r.bin) ?? i;
          const lower = num(r.lower_native ?? r.native_lower), upper = num(r.upper_native ?? r.native_upper);
          const center = num(r.center) ?? (lower != null && upper != null ? (lower + upper) / 2 : null);
          const y = num(isGene ? r.mean ?? r.mean_log1p_cp10k : r.value ?? r.mean ?? r.fraction);
          return {x: center ?? bin, y, bin, axis: center == null ? 'Recorded bin' : 'Recorded axis center'};
        }).sort((a, b) => a.x - b.x);
        if (!series.some(d => d.y != null)) return note(slot, 'No measured bins for this selection.');
        const metric = isGene ? ' · mean expression' : '';
        div(slot, 'cp-caption', english(display(name) + metric));
        curve(slot, display(name), series);
        if (selected[0]?.metric) note(slot, selected[0].metric);
      }
      plot(labels[0]);
    }
    draw(components[0]);
    note(body, method.limitations || method.method);
    return () => current;
  }

  async function areaExpression(panel, ctx) {
    const {body, signal, sample, options} = panel;
    const info = await window.STAreaExpression.summary(ctx, options.gene);
    signal.throwIfAborted();
    const open = () => {
      add(body, 'a', 'cp-roi', 'Open Region Explorer').href = link(sample, options.samples, options.gene, 'regions', 'roi-selection');
    };
    if (!info.reporters.length) {
      panel.empty('No matching measured target for ' + options.gene + ' in this area panel. Expression is unavailable.');
      open();
      return;
    }
    const {unit, metric, reporters} = info;
    div(body, 'cp-caption', reporters[0].target + ' · ' + count(info.areas) + ' areas');
    const hold = ctx.meta.review_status;
    note(body, 'Areas have IDs without point coordinates. ' + info.note + (hold ? ' Review status · ' + hold + '.' : ''));
    let current, rows, selected, request;
    if (reporters.length > 1) select(body, 'Reporter', reporters, choose, item => item.reporter);
    const caption = div(body, 'cp-area-score');
    const controls = div(body, 'cp-head');
    const load = button(controls, 'Show area values', read);
    load.setAttribute('aria-expanded', 'false');
    const status = div(body, 'cp-note');
    status.setAttribute('role', 'status');
    const output = div(body);
    open();
    function choose(item) {
      request?.abort();
      request = null;
      rows = selected = null;
      current = item;
      caption.textContent = metric + ' · ' + item.score.toLocaleString('en-US', {maximumSignificantDigits:7}) +
        (info.scale === 'counts' ? ' · ' + item.positive_areas + ' of ' + info.areas + ' above zero' : '');
      output.replaceChildren();
      status.textContent = '';
      load.textContent = 'Show area values';
      load.setAttribute('aria-expanded', 'false');
    }
    function show() {
      const peak = Math.max(...rows.map(r => r.value));
      // Drop just the repeated beginning. Keep IDs intact for search,
      // accessible names, the selected row and the JSON download.
      let shared = rows[0].area;
      for (const row of rows) {
        while (shared && !row.area.startsWith(shared)) shared = shared.slice(0, -1);
      }
      const prefix = Math.max(0, shared.length - 2);
      const label = add(output, 'label', 'cp-select', 'Area ID');
      const search = add(label, 'input');
      search.type = 'search';
      search.placeholder = 'Filter by ID';
      const readout = div(output, 'cp-readout');
      readout.setAttribute('aria-live', 'polite');
      const bars = div(output, 'cp-bars cp-table-wrap');
      function inspect(row, el) {
        selected = row;
        for (const b of bars.children) b.setAttribute('aria-pressed', String(b === el));
        readout.textContent = row ? row.area + ' · ' + row.value + ' ' + unit : 'No matching area IDs.';
      }
      search.oninput = () => {
        const term = search.value.trim().toLowerCase();
        const filtered = rows.filter(r => r.area.toLowerCase().includes(term));
        status.textContent = count(filtered.length) + ' of ' + count(rows.length) + ' areas · ' + unit +
          ' · scale 0 to ' + peak + '. JSON includes all areas for this reporter.';
        bars.replaceChildren();
        for (const row of filtered) {
          const b = button(bars, '', () => inspect(row, b));
          b.setAttribute('aria-label', row.area + ' · ' + row.value + ' ' + unit);
          b.title = row.area;
          add(b, 'span', 'cp-name', (row.source_obs_row + 1) + ' · ' + row.area.slice(prefix));
          const bar = add(add(b, 'span', 'cp-track'), 'i');
          bar.style.left = '0';
          bar.style.width = (peak ? row.value / peak * 100 : 0) + '%';
          add(b, 'span', '', row.value);
        }
        inspect(filtered[0] || null, bars.firstElementChild);
        bars.scrollTop = 0;
      };
      search.oninput();
    }
    async function read() {
      if (request) { request.abort(); return; }
      if (rows) { choose(current); return; }
      const ctrl = request = new AbortController();
      const cancel = () => ctrl.abort();
      signal.addEventListener('abort', cancel, {once:true});
      const finish = window.MultiSAIDLoading?.start('Loading area measurements…', {signal:ctrl.signal});
      load.textContent = 'Cancel';
      status.textContent = 'Checking the area IDs and the selected reporter…';
      try {
        const local = window.STSpatialViews.context(ctx.meta, ctrl.signal);
        const result = await window.STAreaExpression.values(local, info, current);
        ctrl.signal.throwIfAborted();
        rows = result;
        show();
      } catch {
        if (request === ctrl) status.textContent = ctrl.signal.aborted ? 'Area lookup cancelled.' :
          'Area values are unavailable or incomplete. Only the summary is shown. The lookup checks up to 5,000 matches.';
      } finally {
        finish?.();
        signal.removeEventListener('abort', cancel);
        if (request === ctrl) {
          request = null;
          load.textContent = rows ? 'Hide area values' : 'Show area values';
          load.setAttribute('aria-expanded', String(!!rows));
        }
      }
    }
    panel.cancel = () => request?.abort();
    choose(reporters[0]);
    return () => ({analysis:'GeoMx area expression', observation_unit:'ROI/AOI', review_status:hold,
      caveat:info.note, unit, metric, reporters, selected_reporter:current.reporter, area_count:info.areas,
      values:rows, selected_area:selected?.area, area_method:ctx.meta.features.find(f => f.feature === 'Region Comparison')});
  }

  async function fill(panel, ctx, update) {
    const {key, feature, body, sample, options} = panel;
    const method = panel.context(ctx);
    body.replaceChildren();
    if (key === 'expression' && /GeoMx/i.test(sample.platform) && options.gene) {
      if (!method || method.has_usable_result !== '1') return panel.empty('No area measurements for this sample.');
      const result = await areaExpression(panel, ctx);
      if (result) panel.done(result, method);
      return;
    }
    if (/GeoMx/i.test(sample.platform) && !ctx.meta.options.some(o => o.feature === feature)) {
      panel.empty('This assay records areas by ID without point coordinates.');
      add(body, 'a', '', 'Open Region Explorer').href = link(sample, options.samples, options.gene, 'regions', 'roi-selection');
      return;
    }
    if (!method || (Number(method.has_usable_result) === 0 && !ctx.meta.options.some(o => o.feature === feature) &&
        !(key === 'abundance' && window.STSpatialViews.supportedComposition(ctx))))
      return panel.empty(method?.limitations || 'No applicable archived ' + feature.toLowerCase() + ' result.');
    if (['expression', 'gradient'].includes(key) && !options.gene)
      return panel.empty('Choose a gene to inspect these measurements.');
    if (key !== 'abundance' && !ctx.meta.options.some(o => o.feature === feature)) {
      return panel.empty('No archived ' + feature.toLowerCase() + ' table for this section. ' + (method.limitations || ''));
    }
    const drawer = {
      svg: molecular, go: molecular, pathways: molecular,
      expression: mapped, domain: mapped, niche: mapped, cell: mapped,
      markers, abundance, neighborhood: paired, cci: paired, gradient, profile: gradient,
    }[key];
    const result = await drawer(panel, ctx, drawer === mapped ? update : method);
    if (method.analysis_denominator && Number(method.has_usable_result) === 1 &&
        !body.textContent.includes(method.analysis_denominator))
      note(body, method.analysis_denominator);
    if (result) panel.done(result, method);
  }

  async function render(container, options) {
    const {samples, topic, gene, signal} = options;
    container.replaceChildren();
    if (!samples.length || signal.aborted) return;
    const intro = div(container, 'cp-intro');
    const warnings = [];
    if (unique(samples.map(s => s.species)).length > 1)
      warnings.push('Mixed species. Symbols are queried separately, without ortholog mapping. Do not treat matches as equivalent.');
    if (unique(samples.map(s => s.platform)).length > 1)
      warnings.push('Different platforms. Observation units and measured panels may differ.');
    if (topic === 'molecular' || topic === 'interactions')
      warnings.push('Bars share a scale only for matching species, platform, unit, method and metric.');
    if (topic === 'microenvironment' || topic === 'interactions')
      warnings.push('Where scSAID names differ, source labels follow in parentheses. Each estimate retains its original group.');
    const caution = topic === 'expression' && samples.some(s => /GeoMx/i.test(s.platform)) ?
      'GeoMx reports areas by ID. Each sample has its own units and scale. Compare patterns within each sample.' : cautions[topic];
    note(intro, [...warnings, caution, 'Descriptive only.'].join(' '));
    const all = [];
    const save = button(intro, 'Export visible results', () => download(topic + '-comparison', all.map(p => p.export())));
    save.disabled = true;
    save.title = 'JSON for the displayed sample columns, including missing results';
    const parent = div(container, 'cp-scroll');
    parent.setAttribute('role', 'region');
    parent.setAttribute('aria-label', 'Side-by-side comparison');
    parent.tabIndex = 0;
    const grid = div(parent, 'cp-grid');
    grid.style.setProperty('--cp-columns', samples.length);
    const columns = samples.map(sample => {
      const head = div(grid, 'cp-sample');
      const a = add(head, 'a', '', sample.sample);
      a.href = link(sample, samples, gene);
      add(head, 'span', '', [sample.study, sample.platform, sample.species].filter(Boolean).join(' · '));
      window.STHistology.context(head,sample.id,signal);
      const info = add(head, 'details', 'cp-method');
      add(info, 'summary', '', 'Resolution and annotations');
      for (const description of [window.STScope?.physical(sample.id),
          window.STScope?.qualification(sample.id), window.STReference?.status(sample.id),
          window.STReference?.matrixStatus(sample.id)])
        if (description) note(info, description);
      const region = add(head, 'a', 'cp-roi', 'Select a region');
      region.href = link(sample, samples, gene, 'regions', 'roi-selection');
      return {sample, panels: []};
    });
    for (const row of rows[topic]) {
      const heading = add(grid, 'h4', 'cp-heading');
      add(heading, 'span', '', row[1] + (row[0] === 'gradient' || row[0] === 'expression' ? ' · ' + (gene || 'Select a gene') : ''));
      const peers = [];
      for (const column of columns) {
        const area = row[0] === 'expression' && /GeoMx/i.test(column.sample.platform);
        const p = panelFor(grid, area ? ['expression','GeoMx area expression','Cross-study Comparison'] : row, column.sample, options);
        p.peers = peers;
        peers.push(p);
        column.panels.push(p);
        all.push(p);
      }
    }
    const summary = div(container, 'cp-composition');
    const labels = new Array(samples.length).fill(null);
    let next = 0;
    async function worker() {
      while (next < samples.length && !signal.aborted) {
        const i = next++, {sample, panels} = columns[i];
        let ctx;
        try {
          const meta = await window.STReview.api({view: 'review-index', dataset: sample.id}, signal);
          ctx = window.STSpatialViews.context(meta, signal);
        } catch {
          if (!signal.aborted) panels.forEach(p => p.empty('The reviewed sample index could not be loaded. Please retry.', true));
          continue;
        }
        for (const p of panels) {
          if (signal.aborted) return;
          try {
            await fill(p, ctx, values => {
              labels[i] = values;
              composition(summary, labels, samples);
            });
          } catch (e) {
            if (signal.aborted) return;
            if (e.message.includes('absent, ambiguous'))
              p.empty('No unique measurement for ' + gene + ' in the selected result. Check the source panel or feature ID.');
            else p.empty('This result could not be loaded or matched safely. Retry or inspect the sample page.', true);
          }
        }
      }
    }
    // Bound concurrent requests even for long comparisons. A failed column
    // does not prevent any other sample from rendering.
    await Promise.all([worker(), worker()]);
    if (signal.aborted) return;
    save.disabled = false;
    if (all.some(p => p.card.dataset.state === 'error')) button(intro, 'Retry', () => {
      all.forEach(p => p.cancel?.());
      render(container, options);
    });
  }

  window.SpatialComparePlots = Object.freeze({render});
})();
