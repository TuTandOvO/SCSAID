// Reviewed experiments are served only through the private preview.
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
          : 'Internal archive unavailable. Retry after checking the preview connection.',
      );
    const result = await response.json();
    if (result.scope !== 'internal_hold') throw Error('Unexpected archive scope.');
    return result;
  }
  const num = (v) =>
    v == null || v === '' || !Number.isFinite(+v) ? '—' : Number((+v).toPrecision(5)).toString();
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
    async function run(offset = 0) {
      current = offset;
      const token = ++serial;
      container.replaceChildren(state('Loading reviewed records…'));
      try {
        const args = config();
        const result = await read({ ...args, offset });
        if (token !== serial || signal.aborted) return;
        const content = el('div');
        render(content, result, args);
        if (result.total) {
          const prev = button('Previous', () => run(Math.max(0, current - result.pageSize)));
          const next = button('Next', () => run(current + result.pageSize));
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
  let catalog;
  try {
    catalog = await read({ view: 'catalog' });
    if (signal.aborted) return;
    if (
      catalog.study !== experiment.study ||
      !catalog.libraries.some((l) => experiment.replicates.includes(l.library.split('_')[0]))
    )
      throw Error('No matching reviewed experiment.');
  } catch (e) {
    if (!signal.aborted) for (const box of Object.values(refs)) box.append(state(e.message));
    return;
  }
  const notice = () =>
    note(
      'Internal review · HOLD · 3 Dec 2026 · ' +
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
  const gene = input('Symbols or Ensembl IDs');
  const tssOut = el('div');
  const loadTss = pages(
    tssOut,
    () => ({
      view: 'tss',
      library: library.value,
      group: group.value,
      grid: grid.value,
      q: gene.value.trim(),
    }),
    (out, r, args) => {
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
          'Blue shows the mean. Orange shows the median. Curves summarize the selected reference set in strand-oriented 100 bp windows. Gene search filters matrix rows only.',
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
  landscape.replaceChildren(
    el('h3', 'Reference TSS profiles and heatmaps'),
    notice(),
    controls(
      field('Reviewed library', library),
      field('Reference set', group),
      field('TSS grid', grid),
      field('Find genes', gene),
      button('Apply', loadTss),
    ),
    tssOut,
  );
  [library, group, grid].forEach((s) => (s.onchange = loadTss));
  gene.onkeydown = (e) => {
    if (e.key === 'Enter') loadTss();
  };
  loadTss();

  if (!catalog.contrasts.length) {
    for (const root of [differential, enrichment])
      root.replaceChildren(
        notice(),
        state(
          'No applicable reviewed comparison was indexed for this study and mark. No differential or enrichment result can be inferred.',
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
  async function change(value) {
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
      diff.append(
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
          field('Gene or interval (0-based, end excluded)', q),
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
        const ids = Object.keys(r.heat[0]).filter((k) => k.startsWith('GSM'));
        diff.append(
          el('h4', 'Archived differential region heatmap · log CPM'),
          ...matrix(
            'Differential signal by library',
            ids,
            r.heat.map((row) => ids.map((id) => Number(row[id]))),
            r.heat.map((row) => button(row.gene_symbol + ' · ' + row.region_id, () => find(row.region_id))),
          ),
        );
      }
      if (!r.sets.length) {
        terms.append(state('No eligible enrichment was archived for this comparison.'));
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
          out.append(
            tsv('Terms page', cols, data),
            table(
              'Enrichment results',
              cols,
              data.map((row, i) => {
                const genes = el('div');
                genes.className = 'chip-archive-genes';
                for (const symbol of row[9].split(',').filter(Boolean))
                  genes.append(
                    button(symbol, () => find(symbol)),
                    ' ',
                  );
                return [
                  row[0],
                  row[1],
                  row[2],
                  row[3],
                  ...row.slice(4, 9).map(num),
                  row[9] ? details('Inspect genes and linked regions', genes) : '—',
                ];
              }),
            ),
          );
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
  choice.onchange = () => change(choice.value);
  second.onchange = () => change(second.value);
  change(choice.value);
};
