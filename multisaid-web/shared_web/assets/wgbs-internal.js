// Use the same archived measurements on both sites.
export async function mount({ r, panels, signal, node }) {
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
  const query = new URL(location.href).searchParams;
  async function load(fields = {}) {
    const response = await fetch(
      '/api/review/wgbs/analysis?' + new URLSearchParams({ sample: r.sample, assembly, ...fields }),
      { signal, cache: 'no-store' },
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
  if (data.sample.study !== r.study || data.sample.sample !== r.sample)
    throw Error('Library identity mismatch');
  const note = (t) => node('p', t, 'wg-note');
  const row = () => node('div', null, 'wg-controls');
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
    box.append(
      node('h3', title),
      note(
        'Scientific review · 2 Dec 2026 · ' +
          r.sample +
          ' · ' +
          assembly +
          ' · Corrected counts. Public QC views retain their original release.',
      ),
    );
    // Replace obsolete availability notices when the corresponding results load.
    if (key === 'differential' || key === 'enrichment') {
      for (const child of panels[key].querySelectorAll(':scope > .wg-card')) {
        if (/no released replicate-aware|No validated DMR-derived/.test(child.textContent))
          child.hidden = true;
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
      source_study: r.study,
      source_scope: page.scope ?? data.scope,
      source_page_offset: page.offset,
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
  function paged(box, name, params, render) {
    const out = node('div');
    out.setAttribute('aria-live', 'polite');
    box.append(out);
    let revision = 0;
    async function show(offset = 0) {
      const token = ++revision;
      const p = params();
      const finish = window.MultiSAIDLoading?.start('Loading methylation results…', { signal });
      out.replaceChildren(note('Loading…'));
      try {
        const v = await load({ ...p, offset });
        if (token !== revision || signal.aborted) return;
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
                '.',
            ),
          );
        }
        if (!v.rows?.length) {
          out.append(note(messages[v.state] || 'No rows on this page.'));
          return;
        }
        const bar = row(),
          prev = button('Previous', () => show(offset - v.limit)),
          next = button('Next', () => show(offset + v.limit));
        prev.disabled = !offset;
        next.disabled = offset + v.limit >= v.total;
        bar.append(
          prev,
          node('span', fmt(offset + 1) + '–' + fmt(offset + v.rows.length) + ' of ' + fmt(v.total)),
          next,
          button('Export page TSV', () =>
            save(
              name,
              v.rows.map((x) => ({ ...p, ...x })),
              { scope: v.scope, offset },
            ),
          ),
        );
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
  const coordinates = (x) => x.chrom + ':' + x.start0 + '-' + x.end0;
  const site = card('genome', 'Single CpG query · corrected counts', 'sites');
  const legacy = document.querySelector('#genome input[name=interval]');
  const defaultLocus = assembly === 'mm10' ? 'chr1:3000000-3005000' : 'chr1:10000-15000';
  const locus = input(query.get('locus') || defaultLocus),
    depth = input('1');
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
        showSites();
      }),
    );
  const showSites = paged(
    site,
    'sites',
    () => ({ view: 'sites', locus: locus.value.trim().replaceAll(',', ''), depth: depth.value }),
    (rows, inspect, p) => {
      let [a, b] = p.locus.split(':')[1].split('-').map(Number),
        s = plot('Single CpG β on this page', [a, b]);
      for (let x of rows) {
        let circle = svg('circle', {
          cx: 60 + (570 * (x.start0 - a)) / (b - a),
          cy: 166 - 144 * x.beta,
          r: 3,
          fill: '#337ab7',
        });
        circle.append(svg('title', {}, x.start0 + ' · β ' + fmt(x.beta)));
        circle.onclick = () => inspect(x);
        s.append(circle);
      }
      return [
        s,
        table(
          'Single CpG sites',
          [
            ['C anchor (0-based)', (x) => button(x.chrom + ':' + x.start0, () => inspect(x))],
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
    locus.value = x.chrom + ':' + x.start0 + '-' + b;
    if (legacy) {
      legacy.value = locus.value;
      legacy.form.requestSubmit();
    }
    location.hash = 'genome';
    showSites();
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
    legend = row(),
    matrix = [];
  for (const [[key, title], color] of sets.map((x, i) => [
    x,
    ['#23578b', '#aa4a19', '#3d8068', '#78549e'][i],
  ])) {
    let rows = data.tss.filter((x) => x.set === key).sort((a, b) => a.offset - b.offset),
      points = [];
    for (const x of rows) {
      if (x.beta === 'NA' || !x.beta) {
        points = [];
        continue;
      }
      let px = 60 + (570 * (Number(x.offset) + 2050)) / 4000,
        py = 166 - 144 * Number(x.beta);
      if (points.length)
        curves.append(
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
      curves.append(dot);
    }
    let label = node('span', title);
    label.style.color = color;
    legend.append(label);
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
  gene.append(note('β uses sites at ≥5×. Select a promoter to query individual CpGs.'), geneForm);
  const showGenes = paged(
    gene,
    'genes',
    () => ({ view: 'genes', q: symbol.value.trim() }),
    (rows, inspect) => [
      table(
        'Archived genes',
        [
          ['Gene', (x) => button(x.symbol || x.gene_id, () => inspect(x))],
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
    ],
  );
  submit(geneForm, 'Find genes', showGenes);
  const diff = card('differential', 'Differential methylation · archived comparisons', 'diff'),
    terms = card('enrichment', 'GO Biological Process and KEGG', 'terms');
  if (!data.comparisons.length) {
    for (let box of [diff, terms])
      box.append(
        note('Not applicable. No eligible independent group contrast was archived for this study.'),
      );
    await Promise.all([showSites(), showGenes()]);
    return;
  }
  const labels = {
    dmc: 'Individual CpGs',
    dmr: '1 kb DMRs',
    region: '50 kb regions',
    block: 'Variable blocks',
  };
  const contrasts = [...new Set(data.comparisons.map((x) => x.contrast))].map((k) => [
    k,
    k
      .split('_')
      .join(' · ')
      .replace(/ · ([^·]+)$/, ' minus $1'),
  ]);
  const scales = Object.entries(labels);
  const contrast = select(contrasts),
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
  const dForm = node('form', null, 'wg-controls'),
    summary = note('');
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
        ['Feature', (x) => labels[x.feature]],
        ['Tested', (x) => fmt(x.tested)],
        ['Calls', (x) => fmt(x.calls)],
        ['Strict', (x) => fmt(x.stable)],
      ],
      data.comparisons,
    ),
    dForm,
    summary,
  );
  const rules = {
    dmr: 'Genome-wide BH ≤ 0.05 and |Δβ| ≥ 0.10. Strict calls also pass the alternate β model, retain direction on leave-one-out and avoid blacklisted regions. All archived calls are searchable. Non-calls have counts only.',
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
      let full = ['region', 'block'].includes(feature.value);
      subset.options[2].disabled = !full;
      if (!full && subset.value === 'all') subset.value = 'calls';
      summary.textContent =
        rules[feature.value] +
        ' Annotations are available for calls. Plot and export use the displayed page.';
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
        pt.onclick = () => inspect(x);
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
  const eContrast = select(contrasts),
    eFeature = select(
      scales.filter(([k]) => k !== 'block'),
      'dmr',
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
  const eForm = node('form', null, 'wg-controls');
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
      'Enrichment uses the tested gene background, matched by tested feature count. BH covers the comparison, feature, mapping and direction family. Stress BH tests sensitivity to a dense genomic cluster. Variable blocks have no independent enrichment. Select a term for the available statistics and supporting information.',
    ),
    eForm,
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
      g.onclick = () => inspect(x);
      chart.append(g);
    });
    return chart;
  }
  const showTerms = paged(
    terms,
    'enrichment',
    () => ({
      view: 'terms',
      contrast: eContrast.value,
      feature: eFeature.value,
      panel: panel.value,
      rule: rule.value,
      direction: dir.value,
      resource: resource.value,
      cutoff: cutoff.value,
      q: term.value.trim(),
    }),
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
        ],
        rows,
      ),
    ],
  );
  contrast.addEventListener('change', () => {
    eContrast.value = contrast.value;
    showTerms();
  });
  feature.addEventListener('change', () => {
    if (feature.value !== 'block') {
      eFeature.value = feature.value;
      showTerms();
    }
  });
  submit(dForm, 'Apply', showDiff);
  submit(eForm, 'Apply', showTerms);
  await Promise.all([showSites(), showGenes(), showDiff(), showTerms()]);
}
