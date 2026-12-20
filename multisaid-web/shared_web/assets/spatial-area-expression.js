/* Read only the selected public result. The GEO dictionaries describe probes,
   never panel membership. Membership must be established by the sample table. */
(() => {
  'use strict';
  const integrity = 'sha256-iPBORAKlb6RaVKb4EX+jjvg7AMStl6ogDK4iZa6DAFM=';
  const source = 'Cross-study Comparison';
  const scales = {
    counts: ['Probe counts', 'Counts per million', 'Each reporter has its own count. Multiple reporters can measure the same target.'],
    q3: ['log2(1 + deposited Q3)', 'Mean log2(1 + deposited Q3)', 'The deposited Q3 signal has a positive floor. A positive value alone does not establish detection.'],
    filtered: ['Filtered counts', 'Counts per million', 'These retained targets have a positive floor. Use the study’s full assay for detection rates.'],
  };
  let dictionaries;
  function check(condition) {
    if (!condition) throw Error('Unmatched area data.');
  }
  function numeric(v) {
    check((typeof v === 'string' || typeof v === 'number') && String(v).trim() && Number.isFinite(+v) && +v >= 0);
    return +v;
  }
  function index(v) {
    const i = numeric(v);
    check(Number.isSafeInteger(i));
    return i;
  }
  async function lookup(study, signal) {
    if (!dictionaries) {
      const res = await window.readSpatialResource('/assets/spatial-area-probes.txt?v=88f04e4402a5', {signal, integrity});
      check(res.ok);
      dictionaries = await res.json();
    }
    check(Object.hasOwn(dictionaries, study));
    return dictionaries[study];
  }
  function expanded(label, lookup) {
    // The expanded assay includes reporters outside the narrower workbook.
    const [key, embedded] = label.split('_');
    if (!key || !embedded || !/^RNA\d+$/.test(key)) return null;
    const name = embedded.startsWith('V2tl.') ? embedded.split('.')[1] : embedded;
    if (!name || name.startsWith('NegProbe')) return null;
    check(!Object.hasOwn(lookup, key) || lookup[key] === name);
    return name;
  }
  async function query(ctx, title, opts) {
    const item = ctx.meta.options.find(o => o.feature === title && o.status.startsWith('available'));
    check(item && ctx.meta.options.filter(o => o.feature === title).length === 1);
    const page = await ctx.table(item, opts);
    check(page.dataset === ctx.id && page.version === ctx.meta.version && page.id === item.id &&
      index(page.offset) === (opts.offset || 0) && page.rows.length <= index(page.count));
    return page;
  }
  async function summary(ctx, gene) {
    const [, study, sample] = ctx.id.split(':');
    const scope = window.STScopeData[ctx.id];
    check(scope?.study === study && /^GeoMx/.test(scope.platform) && scope.map > 0);
    const scale = ['GSE220998','GSE221000'].includes(study) ? 'q3' : study === 'GSE319968' ? 'filtered' : 'counts';
    const names = scale === 'counts' ? await lookup(study, ctx.signal) : null;
    const embedded = study === 'GSE168013' && sample === 'expanded';
    const target = gene.trim().toLowerCase();
    const keys = names && !embedded ? Object.keys(names).filter(k => names[k].toLowerCase() === target) : [target];
    const seen = new Set(), results = [];
    // Combine lookups for adjacent probe IDs without requesting an entire assay.
    const common = keys.length ? keys[0].slice(0, keys.reduce((n, k) => {
      let i = 0;
      while (i < n && keys[0][i] === k[i]) ++i;
      return i;
    }, keys[0].length)) : '';
    const terms = common.length >= 5 ? [common] : keys;
    for (const q of terms) {
      const page = await query(ctx, source, {q});
      check(page.rows.length === page.count);
      for (const r of page.rows) {
        const name = embedded ? expanded(r.gene, names) : names ?
          (Object.hasOwn(names, r.gene) ? names[r.gene] : null) : r.gene;
        if (!name || name === 'NegProbe-WTX' || name.toLowerCase() !== target) continue;
        const column = index(r.source_var_row);
        check(!seen.has(column) && !results.some(t => t.reporter === r.gene));
        seen.add(column);
        const positive = index(r.n_detected), sum = numeric(r.sum_source);
        check(positive <= scope.map && (positive === 0) === (sum === 0));
        results.push({target:name, reporter:r.gene, source_var_row:column,
          positive_areas:positive, sum, score:numeric(r.summary_score)});
      }
    }
    check(new Set(results.map(r => r.target)).size <= 1);
    const [unit, metric, note] = scales[scale];
    return {scale, unit, metric, note, areas:scope.map, reporters:results.sort((a,b) => a.source_var_row - b.source_var_row)};
  }

  async function values(ctx, info, reporter) {
    const areas = await query(ctx, 'Region Explorer', {});
    const map = await ctx.read('overview-map');
    const ids = new Set(map.ids), rows = new Map();
    check(map.kind === 'areas' && ids.size === info.areas && ids.size === map.ids.length &&
      areas.count === info.areas && areas.rows.length === info.areas);
    for (const r of areas.rows) {
      const i = index(r.source_obs_row);
      check(i < info.areas && !rows.has(i) && map.ids[i] === r.obs_id && ids.delete(r.obs_id));
      rows.set(i, {area:r.obs_id, source_obs_row:i, value:null});
    }
    // Public search is substring-based across all columns. Match the precise
    // column and validate completeness against the independent gene summary.
    const q = String(reporter.source_var_row);
    let offset = 0, found = 0, total = 0;
    while (found < reporter.positive_areas && offset < 5000) {
      // The column itself is often a substring of thousands of other
      // column IDs. Numeric sorting keeps this reporter's records together.
      const page = await query(ctx, 'Region Comparison', {q,offset,sort:'source_var_row'});
      for (const r of page.rows) {
        if (index(r.source_var_row) !== reporter.source_var_row) continue;
        const row = rows.get(index(r.source_obs_row));
        check(row && row.value === null);
        row.value = numeric(r.value);
        total += row.value;
        if (row.value > 0) found++;
      }
      offset += page.rows.length;
      if (offset >= page.count || !page.rows.length) break;
    }
    check(found === reporter.positive_areas && Math.abs(total - reporter.sum) <=
      (info.scale === 'q3' ? Math.max(1, reporter.sum) * 0.000002 : 0));
    // The archive is sparse. Only a complete, reconciled column permits zeros.
    return [...rows.values()].sort((a,b) => a.source_obs_row - b.source_obs_row)
      .map(r => ({...r, value:r.value ?? 0}));
  }
  window.STAreaExpression = Object.freeze({summary, values});
})();
