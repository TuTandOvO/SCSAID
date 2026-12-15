// The archive supplies study-matched results and scientific review labels.
window.renderHistoneArchive = async function (ctx, jump, refs, ui) {
  const { el, svg, state, note, button, field, select, table, details, locusButton } = ui;
  const { experiment, signal } = ctx;
  const endpoint = '/api/review/chromatin/analysis?';
  const url = (data) => endpoint + new URLSearchParams({ experiment: experiment.id, ...data });
  async function read(data) {
    const response = await fetch(url(data), { signal, cache: 'no-store' });
    if (!response.ok)
      throw Error(
        response.status === 400
          ? 'Check the selected record and filters.'
          : 'The analysis archive is unavailable. Please retry.',
      );
    const result = await response.json();
    if (!['public', 'internal_hold'].includes(result.scope)) throw Error('Unexpected archive scope.');
    return result;
  }
  const num = (v) =>
    v == null || v === '' || !Number.isFinite(+v) ? '—' : Number((+v).toPrecision(5)).toString();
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
  const archive = 'https://skin-multisaid.com/data/histone-20261208-v1/';
  function download(name, label) {
    const a = el('a', label);
    a.href = archive + name;
    return a;
  }
  function save(name, content, type) {
    const a = el('a');
    a.download = name;
    a.href = URL.createObjectURL(new Blob([content], { type }));
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  function tsv(filename, columns, rows) {
    return button(filename + ' TSV', () => {
      const clean = (v) =>
        String(v ?? 'NA')
          .replace(/[\t\r\n]/g, ' ')
          .replace(/^(?=[=+@]|-(?!\d))/, "'");
      save(
        experiment.study + '-' + filename.replaceAll(' ', '-') + '.tsv',
        [columns, ...rows].map((row) => row.map(clean).join('\t')).join('\n') + '\n',
        'text/tab-separated-values',
      );
    });
  }
  function input(placeholder, value = '', type = 'search') {
    const a = el('input');
    a.type = type;
    a.placeholder = placeholder;
    a.value = value;
    if (type === 'number') {
      a.min = 0;
      a.step = 'any';
    }
    return a;
  }
  function controls(...items) {
    const row = el('div', null, 'chip-controls');
    row.append(...items);
    return row;
  }
  function chart(title, xname, yname, xticks, ymax) {
    const g = svg('svg', {
      viewBox: '0 0 720 245',
      xmlns: 'http://www.w3.org/2000/svg',
      role: 'img',
      'aria-label': title,
      class: 'chip-chart',
    });
    g.append(svg('title', {}, title), svg('path', { d: 'M73 20V195H690', stroke: '#66737e', fill: 'none' }));
    const label = (x, y, t, anchor = 'middle') =>
      g.append(svg('text', { x, y, 'text-anchor': anchor, 'font-size': 12 }, t));
    label(73, 15, yname, 'start');
    label(385, 237, xname);
    for (const [x, txt] of xticks) label(x, 215, txt);
    for (let i = 0; i <= 4; i++) label(66, 199 - i * 43, num((ymax * i) / 4), 'end');
    const frame = el('div', null, 'chip-chart-frame');
    frame.append(g);
    const exportPlot = button('Save SVG', () =>
      save(title + '.svg', new XMLSerializer().serializeToString(g), 'image/svg+xml'),
    );
    return { g, frame, exportPlot };
  }
  function matrix(title, labels, rows, names) {
    const max = Math.max(0, ...rows.flat().filter(Number.isFinite));
    const min = Math.min(0, ...rows.flat().filter(Number.isFinite));
    const body = rows.map((r, i) => [
      names[i],
      ...r.map((v, j) => {
        const cell = el('span', num(v), 'chip-matrix-cell');
        if (Number.isFinite(v))
          cell.classList.add('chip-level-' + Math.round((5 * (v - min)) / (max - min || 1)));
        cell.title = labels[j] + ' · ' + num(v);
        return cell;
      }),
    ]);
    return [
      note(
        'Darker blue indicates larger values on this table’s scale (' +
          num(min) +
          ' to ' +
          num(max) +
          '). A dash denotes missing signal.',
      ),
      table(title, ['Feature', ...labels], body),
    ];
  }
  function pages(container, config, render) {
    let current = 0,
      serial = 0;
    async function run(offset = 0, args = config()) {
      current = offset;
      const token = ++serial;
      container.replaceChildren(state('Loading reviewed records…'));
      try {
        const result = await read({ ...args, offset });
        if (token !== serial || signal.aborted) return;
        const content = el('div');
        render(content, result, args);
        if (result.total) {
          const prev = button('Previous', () => run(Math.max(0, current - result.pageSize), args));
          const next = button('Next', () => run(current + result.pageSize, args));
          prev.disabled = !offset;
          next.disabled = offset + result.rows.length >= result.total;
          content.append(
            controls(
              prev,
              note(offset + 1 + '–' + (offset + result.rows.length) + ' of ' + result.total),
              next,
            ),
          );
        }
        container.replaceChildren(content);
      } catch (err) {
        if (token === serial && !signal.aborted) container.replaceChildren(state(err.message));
      }
    }
    return () => run(0);
  }
  const { landscape, differential, enrichment } = refs;
  let catalog, review;
  try {
    const supplement = fetch('/data/assay-supplement/20261215-v1/histone.json', {
      signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(10000) : signal,
    }).then(r => r.ok ? r.json() : null).catch(() => null);
    [catalog, review] = await Promise.all([read({ view: 'catalog' }), supplement]);
    if (review?.version !== '20261215-v1') review = null;
    if (signal.aborted) return;
    if (
      catalog.study !== experiment.study || catalog.target !== experiment.target ||
      (catalog.build !== experiment.assembly && ({hg38:'GRCh38',mm10:'GRCm38'})[catalog.build] !== experiment.assembly) ||
      !catalog.libraries.length ||
      !catalog.libraries.every((l) => experiment.replicates.includes(l.library.split('_')[0]))
    )
      throw Error('No matching reviewed experiment.');
  } catch (e) {
    if (!signal.aborted) for (const box of Object.values(refs)) box.append(state(e.message));
    return;
  }
  const notice = () =>
    note(
      'Scientific review · HOLD · 3 Dec 2026 · ' +
        catalog.study +
        ' · ' +
        catalog.target +
        ' · ' +
        catalog.build,
    );
  const library = select(
    catalog.libraries
      .slice()
      .sort((a, b) => (a.branch === 'historical_only') - (b.branch === 'historical_only'))
      .map((l) => [l.library, l.library + ' · ' + l.branch.replaceAll('_', ' ')]),
  );
  const group = select([
    ['all', 'All genes'],
    ['protein_coding', 'Protein-coding genes'],
  ]);
  const grid = select([
    ['wide', '±3 kb · 150 bp steps'],
    ['original', '±2 kb · 100 bp steps'],
  ]);
  const launch = new URL(location.href).searchParams;
  const requestedGene = launch.get('gene')?.trim() || '';
  const gene = input('Symbols or Ensembl IDs', requestedGene);
  const tssOut = el('div');
  const fetchTss = pages(
    tssOut,
    () => ({
      view: 'tss',
      library: library.value,
      group: group.value,
      grid: grid.value,
      q: gene.value.trim(),
    }),
    (out, r, args) => {
      const quality = review?.lowFrip[args.library.split('_')[0]];
      if (quality) out.append(note(
        'Low signal fraction. The original peak set contains ' + num(quality.frip * 100) +
        '% of usable fragments in peaks (FRiP). Interpret quantitative differences cautiously.' +
        (quality.canonical < 10 ? ' Only ' + quality.canonical + ' original peaks lie on canonical chromosomes.' : '')
      ));
      if (catalog.study === 'GSE226425' && /^GSM70747(?:6[7-9]|7[01])_dedup$/.test(args.library)) {
        const id = args.library.split('_')[0];
        out.append(note('Corrected downloads match this profile. The original signal browser retains its historical track.'),
          controls(download(id + '.dedup.fragment_CPM.bw', 'Corrected BigWig'),
            download(id + '.native.bed', 'Corrected peaks'),
            download(id + '.native.annotated.tsv.gz', 'Peak annotations'),
            download('union.annotated.tsv.gz', 'Union regions'),
            download('GO_camera.tsv', 'Ranked GO'),
            download('KEGG_camera.tsv', 'Ranked KEGG statistics')));
      }
      const xs = r.curve.map((d) => d.x),
        limit = Math.max(...xs);
      const top = Math.max(...r.curve.map((d) => d.mean ?? 0), ...r.curve.map((d) => d.median ?? 0)) || 1;
      const c = chart(
        args.library + '-' + args.group + '-TSS',
        'Distance from TSS (bp)',
        'CPM',
        [
          [73, -limit],
          [381, 'TSS'],
          [690, limit],
        ],
        top,
      );
      for (const [k, color] of [
        ['mean', '#23689d'],
        ['median', '#b05020'],
      ]) {
        let path = '',
          start = true;
        for (const d of r.curve) {
          if (d[k] == null) {
            start = true;
            continue;
          }
          const x = 73 + (617 * (d.x + limit)) / (2 * limit),
            y = 195 - (172 * d[k]) / top;
          path += (start ? 'M' : 'L') + x + ' ' + y;
          start = false;
          const dot = svg('circle', { cx: x, cy: y, r: 3, fill: color });
          dot.append(svg('title', {}, d.x + ' bp · ' + k + ' ' + num(d[k]) + ' · n=' + d.n));
          c.g.append(dot);
        }
        c.g.append(svg('path', { d: path, stroke: color, 'stroke-width': 1.6, fill: 'none' }));
      }
      const curve = r.curve.map((d) => [d.x, d.n, d.mean, d.median]);
      const cols = ['Offset (bp)', 'Measured genes', 'Mean CPM', 'Median CPM'];
      out.append(
        note(
          'Blue shows the mean. Orange shows the median. Curves summarize the selected reference set at ' +
            num(xs[1] - xs[0]) + ' bp steps relative to the strand-oriented TSS. Gene search filters matrix rows only.',
        ),
        c.frame,
        controls(c.exportPlot, tsv('Curve', cols, curve)),
        details('Inspect curve values', table('Reference TSS curve', cols, curve)),
      );
      if (r.figure) {
        const img = el('img');
        img.alt = 'Archived all-gene TSS heatmap and reference curves';
        img.loading = 'lazy';
        img.width = 670;
        img.src = url({ view: 'figure', library: args.library, grid: args.grid });
        out.append(details('All-gene heatmap · archived display, independent of filters', img));
      }
      if (!r.matrix) {
        out.append(state('The individual gene matrix is not connected for this track and grid.'));
        return;
      }
      if (!r.total) {
        out.append(state('No matching gene in this reference set.'));
        return;
      }
      const names = r.rows.map((d) =>
        locusButton(
          (d.symbol || d.gene) + ' · ' + d.gene,
          { chrom: d.chrom, start: Math.max(0, d.tss0 - 2000), end: d.tss0 + 2001 },
          jump,
          args.library.split('_')[0],
        ),
      );
      out.append(
        el('h4', 'Gene-level TSS heatmap'),
        note(
          'Open a gene in the original genome browser. Its native track can differ from the corrected profile selected here.',
        ),
        tsv(
          'Matrix page',
          ['Library', 'ID', 'Symbol', 'Chromosome', 'TSS0', 'Strand', ...xs],
          r.rows.map((d) => [args.library, d.gene, d.symbol, d.chrom, d.tss0, d.strand, ...d.values]),
        ),
        ...matrix(
          'Gene-level TSS CPM',
          xs,
          r.rows.map((d) => d.values),
          names,
        ),
      );
    },
  );
  function loadTss() {
    if (!library.value) {
      tssOut.replaceChildren(state('The linked library is unavailable for this experiment. Select a reviewed library to load its TSS profile.'));
      return;
    }
    fetchTss();
  }
  // Both selectors track the same biological library. Keep a manually chosen
  // archive version until the source GSM changes, then prefer corrected signal.
  ctx.followSignalLibrary = (gsm) => {
    if (gsm && library.value.split('_')[0] === gsm) return;
    const option = Array.from(library.options).find(o => o.value.split('_')[0] === gsm);
    library.value = option?.value || '';
    loadTss();
  };
  landscape.replaceChildren(
    el('h3', 'Reference TSS profiles and heatmaps'),
    notice(),
    download('manifest.tsv', 'Download Histone supplement index with links and checksums'),
    controls(
      field('Reviewed library', library),
      field('Reference set', group),
      field('TSS grid', grid),
      field('Find genes', gene),
      button('Apply', loadTss),
    ),
    tssOut,
  );
  [group, grid].forEach((s) => (s.onchange = loadTss));
  library.onchange = () => {
    const gsm = library.value.split('_')[0];
    if (ctx.signalLibrary.value !== gsm) {
      ctx.signalLibrary.value = gsm;
      ctx.signalLibrary.dispatchEvent(new Event('change'));
    }
    loadTss();
  };
  gene.onkeydown = (e) => {
    if (e.key === 'Enter') loadTss();
  };
  library.value = '';
  ctx.followSignalLibrary(ctx.signalLibrary.value);

  if (!catalog.contrasts.length) {
    for (const root of [differential, enrichment])
      root.replaceChildren(
        notice(),
        state(
          'No applicable reviewed comparison for ' + catalog.study + ' · ' + catalog.target + '. ' +
          (review?.reasons[catalog.study + '_' + catalog.target] || 'The archive lacks an eligible study design.') +
          ' No differential regions or foreground-based enrichment can be inferred.',
        ),
      );
    return;
  }
  const choice = select(
    catalog.contrasts.map((d) => [d.contrast, d.contrast + ' · ' + d.status.replaceAll('_', ' ')]),
  );
  const second = choice.cloneNode(true);
  const diff = el('div'),
    terms = el('div');
  differential.replaceChildren(
    el('h3', 'Differential regions'),
    notice(),
    field('Study comparison', choice),
    diff,
  );
  enrichment.replaceChildren(
    el('h3', 'GO and KEGG enrichment'),
    notice(),
    field('Linked comparison', second),
    terms,
  );
  let round = 0;
  function selectedModel(model) {
    const summary = review?.models[model.contrast];
    if (summary?.tested !== Number(model.tested)) return null;
    return summary;
  }
  function firstModel() {
    const options = catalog.contrasts;
    const preferred = options.filter(m => m.status === 'exploratory');
    const matches = m => experiment.replicates.some(gsm => selectedModel(m)?.members[gsm]);
    return (preferred.find(matches) || preferred[0] || options.find(matches) || options[0]).contrast;
  }
  async function change(value, updateAddress = false) {
    if (updateAddress) {
      const address = new URL(location.href);
      address.searchParams.set('contrast', value);
      history.replaceState(history.state, '', address);
    }
    const token = ++round;
    choice.value = second.value = value;
    const model = catalog.contrasts.find((d) => d.contrast === value);
    diff.replaceChildren(note(model.basis));
    terms.replaceChildren();
    if (model.status === 'not_applicable') {
      diff.append(state('Not applicable. Too few eligible regions for inference.'));
      terms.append(state('No eligible differential comparison.'));
      return;
    }
    diff.append(state('Loading comparison…'));
    terms.append(state('Loading enrichment…'));
    try {
      const r = await read({ view: 'comparison', contrast: value });
      if (token !== round || signal.aborted) return;
      diff.lastChild.remove();
      terms.replaceChildren();
      const included = r.samples.filter(s => experiment.replicates.includes(s.gsm));
      const membership = included.length
        ? 'Experiment libraries in this comparison · ' + included.map(s => s.gsm + ' (' + s.arm + ')').join(', ')
        : 'This study-level comparison does not include the source libraries of this experiment.';
      terms.append(note(membership));
      diff.append(
        note(membership),
        note(
          model.version +
            ' · ' +
            model.tested +
            ' tested · ' +
            model.BH05 +
            ' at BH < 0.05 · ' +
            model.low_FRiP +
            ' low-FRiP libraries. Study-level contrast. Check sample membership below.',
        ),
        table(
          'Comparison membership',
          ['Library', 'Arm', 'Condition', 'Block'],
          r.samples.map((s) => [s.gsm, s.arm, s.condition, s.block]),
        ),
      );
      const linked = selectedModel(model);
      if (linked && r.samples.every(s => linked.members[s.gsm] === s.arm) &&
          Object.keys(linked.members).length === r.samples.length) {
        const labels = {UQ:'Upper-quartile normalization', alt:'Alternative blocking', dropLow:'Exclude low-FRiP libraries'};
        const sensitivity = Object.entries(linked.checks).map(([key, s]) => [labels[key], num(s.rho), s.shared]);
        if (sensitivity.length) {
          const group = el('div');
          group.append(
          note('Rank correlation compares log fold changes against the primary fit. Shared regions pass BH < 0.05 with the same direction in both fits. These checks reuse the study cohort.'),
          table('Sensitivity checks', ['Alternative', 'Spearman correlation', 'Shared BH hits'], sensitivity)
          );
          diff.append(details('Model sensitivity', group));
        }
        if (linked.checks.dropLow && Number(model.BH05) > 0) {
          for (const panel of [diff, terms]) panel.append(note(
            'After excluding low-FRiP libraries, ' + linked.checks.dropLow.shared + ' of ' +
            model.BH05 + ' primary BH hits remain significant in the same direction. Enrichment uses the original foreground.'
          ));
        }
      }
      if (model.status === 'diagnostic_only')
        diff.append(state('QC diagnostic only. Do not use this model for biological inference.'));
      if (Number(model.BH05) === 0) diff.append(state('The model was tested. No regions passed BH < 0.05.'));
      const q = input('Gene, region or chr:start-end'),
        fdr = input('', 1, 'number'),
        effect = input('', 0, 'number');
      fdr.max = 1;
      const dir = select([
        ['both', 'Both'],
        ['up', 'Positive'],
        ['down', 'Negative'],
      ]);
      const regionOut = el('div');
      const loadRegions = pages(
        regionOut,
        () => ({
          view: 'regions',
          contrast: value,
          q: q.value.trim(),
          direction: dir.value,
          fdr: fdr.value,
          effect: effect.value,
        }),
        (out, x) => {
          if (!x.available) {
            out.append(state('The full regional table is not connected.'));
            return;
          }
          if (!x.total) {
            out.append(state('No tested region matches these filters.'));
            return;
          }
          const cols = ['Region', 'Interval', 'log₂ FC', 'P', 'BH', 'CI lower', 'CI upper', 'Gene links'];
          const values = x.rows.map((d) => [
            d.region,
            d.chrom + ':' + d.start0 + '-' + d.end0,
            d.logFC,
            d.p,
            d.FDR,
            d.lo,
            d.hi,
            d.links.map((g) => [g.symbol, g.gene_id, g.method].join(' ')).join(' | '),
          ]);
          out.append(
            tsv('Regions page', cols, values),
            table(
              'Differential regions',
              cols,
              x.rows.map((d, i) => [
                d.region,
                locusButton(values[i][1], { chrom: d.chrom, start: d.start0, end: d.end0 }, jump),
                ...[d.logFC, d.p, d.FDR, d.lo, d.hi].map(num),
                values[i][7],
              ]),
            ),
          );
        },
      );
      const find = (id) => {
        q.value = id;
        fdr.value = '1';
        effect.value = '0';
        dir.value = 'both';
        loadRegions();
        regionOut.scrollIntoView({ block: 'center' });
      };
      if (r.volcano) {
        const { x, y, points } = r.volcano;
        const c = chart(
          value + ' volcano',
          'log₂ fold change',
          '−log₁₀ P',
          [
            [73, num(-x)],
            [381, 0],
            [690, num(x)],
          ],
          y,
        );
        for (const [a, b, hit, count] of points) {
          const dot = svg('circle', {
            cx: 381.5 + (308.5 * a) / 90,
            cy: 195 - (172 * b) / 100,
            r: 1.8 + Math.min(5, Math.log10(count)),
            fill: hit ? (a < 0 ? '#337ab7' : '#b34d36') : '#909ba4',
            opacity: 0.65,
          });
          dot.append(svg('title', {}, count + ' regions · ' + (hit ? 'BH < 0.05' : 'BH ≥ 0.05')));
          c.g.append(dot);
        }
        diff.append(
          note(
            'All tested regions. Each point groups nearby values. Size indicates count. Blue and red indicate negative and positive effects passing BH < 0.05. Gray indicates other regions. Nominal P is floored at 10⁻³⁰⁰ for display.',
          ),
          c.frame,
          c.exportPlot,
        );
      }
      diff.append(
        controls(
          field('Gene, region ID or interval (0-based, end excluded)', q),
          field('Maximum BH', fdr),
          field('Minimum |log₂ FC|', effect),
          field('Direction', dir),
          button('Filter regions', loadRegions),
        ),
        regionOut,
      );
      q.onkeydown = (e) => {
        if (e.key === 'Enter') loadRegions();
      };
      loadRegions();
      if (r.heat.length) {
        const ids = Object.keys(r.heat[0]).filter(k => /^GSM[0-9]+$/.test(k));
        const arms = new Map(r.samples.map(s => [s.gsm, s.arm]));
        const headings = ['contrast','study','assay_target','assembly','peak_set','model_status','region_id','gene_symbol','logFC','FDR','signal_unit',...ids];
        const readSignal = raw => raw == null || !String(raw).trim() || !Number.isFinite(+raw) ? null : +raw;
        const regionLabel = row => String(row.region_id).split('_region_').pop();
        const uniqueLabels = new Set(r.heat.map(regionLabel)).size === r.heat.length;
        const feature = row => {
          const short = uniqueLabels ? regionLabel(row) : row.region_id;
          const title = [row.gene_symbol, row.region_id].filter(Boolean).join(' · ');
          const btn = button(row.gene_symbol || 'Unassigned', () => find(row.region_id));
          btn.append(el('small', 'Region ' + short));
          btn.title = title;
          btn.setAttribute('aria-label', 'Inspect ' + title);
          return btn;
        };
        const valid = ids.length > 0 && ids.length === arms.size && ids.every(id => arms.has(id)) &&
          r.heat.every(row => row.region_id && Object.keys(row).filter(k => /^GSM[0-9]+$/.test(k)).length === ids.length &&
            ids.every(id => Object.hasOwn(row, id)));
        diff.append(el('h4', 'Archived differential region heatmap · log CPM'));
        if (!valid) {
          diff.append(state('The archived heatmap has inconsistent library identifiers. Its values are unavailable.'));
        } else {
          const [legend, grid] = matrix(
            'Differential signal by library', ids,
            r.heat.map(row => ids.map(id => readSignal(row[id]))),
            r.heat.map(feature),
          );
          grid.classList.add('chip-diff-heat');
          grid.querySelectorAll('th').forEach((th, i) => {
            if (i && arms.get(ids[i-1])) th.append(el('small', arms.get(ids[i-1])));
          });
          const rows = r.heat.map(row => [
            value, experiment.study, model.target || experiment.target, experiment.assembly, model.version,
            model.status, row.region_id, row.gene_symbol, row.logFC, row.FDR, 'log CPM',
            ...ids.map(id => readSignal(row[id]) === null ? null : row[id]),
          ]);
          const download = tsv('Heatmap', headings, rows);
          diff.append(
            note(r.heat.length + ' archived regions · ' + ids.length + ' libraries. Select a feature to see its full region ID and statistics. The heatmap and its export retain the archived selection when you filter the regional table.'),
            controls(download), legend, grid,
          );
        }
      }
      if (!r.sets.length) {
        terms.append(state(model.status === 'diagnostic_only'
          ? 'QC diagnostic only. These libraries do not support biological enrichment.'
          : 'No eligible enrichment was archived for this comparison.'));
        return;
      }
      const sets = select(r.sets.map((d) => [d.key, [d.collection, d.map, d.direction].join(' · ')]));
      const term = input('Term, gene or pathway ID'),
        cut = input('', 1, 'number'),
        termOut = el('div');
      cut.max = 1;
      const loadTerms = pages(
        termOut,
        () => ({ view: 'terms', contrast: value, set: sets.value, q: term.value.trim(), fdr: cut.value }),
        (out, x) => {
          const s = x.summary;
          if (x.credit) out.append(sourceNote(x));
          out.append(
            note(
              s.universe +
                ' background genes · ' +
                s.foreground +
                ' foreground · ' +
                s.tests +
                ' terms tested · ' +
                s.degree_BH05 +
                ' stratified BH hits · ' +
                s.BH05 +
                ' conventional BH hits.',
            ),
          );
          if (s.state !== 'tested') {
            out.append(state('Not tested · ' + s.state.replaceAll('_', ' ')));
            return;
          }
          if (!Number(s.degree_BH05)) out.append(state('Tested. No terms passed stratified BH < 0.05.'));
          if (!x.available) {
            out.append(state('The full term table is not connected.'));
            return;
          }
          if (!x.total) {
            out.append(state('No tested term matches these filters.'));
            return;
          }
          const cols = [
            'Term',
            'Description',
            'Overlap',
            'Set size',
            'Fold',
            'P',
            'BH',
            'Stratified P',
            'Stratified BH',
            'Genes',
          ];
          const data = x.rows.map((d) => [
            d.term,
            d.description_or_URL,
            d.k,
            d.K,
            d.fold,
            d.p,
            d.BH,
            d.degree_p,
            d.degree_BH,
            d.genes,
          ]);
          function geneButtons(raw) {
            const genes = el('div', null, 'chip-archive-genes');
            if (!raw) { genes.append(note('No overlapping genes.')); return genes; }
            for (const symbol of raw.split(',').filter(Boolean)) {
              genes.append(
                button(symbol, () => find(symbol)),
                ' ',
              );
            }
            return genes;
          }
          const shown = x.rows.slice(0, 12),
            max = Math.max(1, ...shown.map((d) => +d.fold)),
            largest = Math.max(1, ...shown.map((d) => +d.k));
          const height = shown.length * 28 + 72;
          const plot = svg('svg', {
            viewBox: '0 0 800 ' + height,
            xmlns: 'http://www.w3.org/2000/svg',
            role: 'group',
            'aria-label': 'Term enrichment',
            class: 'chip-chart',
          });
          const selected = el('div');
          selected.setAttribute('aria-live', 'polite');
          plot.append(
            svg('path', { d: 'M310 6V' + (height - 49) + 'H764', fill: 'none', stroke: '#8b98a1' }),
          );
          for (let i = 0; i <= 4; i++)
            plot.append(
              svg(
                'text',
                { x: 310 + 113.5 * i, y: height - 30, 'text-anchor': 'middle' },
                num((max * i) / 4),
              ),
            );
          plot.append(svg('text', { x: 537, y: height - 7, 'text-anchor': 'middle' }, 'Fold enrichment'));
          const nodes = [];
          shown.forEach((d, i) => {
            const y = 20 + i * 28;
            const label = (s.collection === 'KEGG' && !x.identifier_only ? d.description_or_URL : d.term)
              .replace(/^GOBP_/, '')
              .replaceAll('_', ' ');
            const desc =
              d.term + ' · ' + d.k + ' genes · fold ' + num(d.fold) + ' · stratified BH ' + num(d.degree_BH);
            const g = svg('g', { role: 'button', tabindex: 0, 'aria-label': desc, 'aria-pressed': 'false' });
            const bg = svg('rect', {
              x: 1,
              y: y - 13,
              width: 798,
              height: 26,
              fill: '#e6f1fb',
              'fill-opacity': 0,
            });
            g.append(
              svg('title', {}, desc),
              bg,
              svg(
                'text',
                { x: 297, y: y + 4, 'text-anchor': 'end' },
                label.length > 31 ? label.slice(0, 30) + '…' : label,
              ),
              svg('circle', {
                cx: 310 + (454 * d.fold) / max,
                cy: y,
                r: Math.max(2, 10 * Math.sqrt(d.k / largest)),
                fill: +d.degree_BH < 0.05 ? '#245f8f' : '#8799a6',
              }),
            );
            const pick = () => {
              for (const [group, shade] of nodes) {
                group.setAttribute('aria-pressed', String(group === g));
                shade.setAttribute('fill-opacity', group === g ? '.7' : '0');
              }
              selected.replaceChildren(note(desc), x.identifier_only ? pathway(d.term) : geneButtons(d.genes));
            };
            nodes.push([g, bg]);
            g.addEventListener('click', pick);
            g.addEventListener('keydown', (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                pick();
              }
            });
            plot.append(g);
          });
          const frame = el('div', null, 'chip-chart-frame');
          frame.append(plot);
          const svgDownload = button('Save term plot', () =>
            save(value + '-' + s.key + '.svg', new XMLSerializer().serializeToString(plot), 'image/svg+xml'),
          );
          const context = [value, model.version, s.map, s.direction, s.collection, s.universe, s.foreground];
          out.append(
            note(
              'First ' +
                shown.length +
                ' terms on this page. Larger dots indicate more overlapping genes. Blue indicates stratified BH below 0.05. ' +
                (x.identifier_only ? 'Select a term to open its KEGG entry.' : 'Select a term, then a gene to inspect its linked regions.'),
            ),
            frame,
            selected,
            controls(
              svgDownload,
              tsv(
                'Terms page',
                [
                  'Contrast',
                  'Version',
                  'Mapping',
                  'Direction',
                  'Collection',
                  'Background',
                  'Foreground',
                  ...cols,
                ],
                data.map((row) => [...context, ...row]),
              ),
            ),
            table(
              'Enrichment results',
              cols,
              data.map((row) => {
                const box = el('div'),
                  group = details('Inspect genes and linked regions', box);
                group.addEventListener('toggle', () => {
                  if (group.open && !box.childElementCount) box.append(geneButtons(row[9]));
                });
                return [row[0], x.identifier_only ? pathway(row[0]) : row[1], row[2], row[3], ...row.slice(4, 9).map(num), x.identifier_only ? 'See KEGG' : row[9] ? group : '—'];
              }),
            ),
          );
          nodes[0][0].dispatchEvent(new Event('click'));
        },
      );
      terms.append(
        note(
          'Foreground genes come from regions passing BH < 0.05 in the selected direction. Nearest within 50 kb and promoter overlaps use separate eligible backgrounds. Stratified tests account for the number of linked regions per gene. Proximity alone does not establish regulation.',
        ),
        controls(
          field('Collection, mapping and direction', sets),
          field('Find terms or genes', term),
          field('Maximum stratified BH', cut),
          button('Filter terms', loadTerms),
        ),
        termOut,
      );
      sets.onchange = loadTerms;
      term.onkeydown = (e) => {
        if (e.key === 'Enter') loadTerms();
      };
      loadTerms();
    } catch (e) {
      if (token === round && !signal.aborted) {
        diff.append(state(e.message));
        terms.replaceChildren(state(e.message));
      }
    }
  }
  choice.onchange = () => change(choice.value, true);
  second.onchange = () => change(second.value, true);
  const requested = launch.get('contrast');
  if (requested && !catalog.contrasts.some(m => m.contrast === requested)) {
    choice.selectedIndex = second.selectedIndex = -1;
    for (const box of [diff, terms]) box.append(
      state('The linked comparison is unavailable for this study and mark.'),
      button('Show a matching study comparison', () => change(firstModel(), true)),
    );
  } else change(requested || firstModel());
};
