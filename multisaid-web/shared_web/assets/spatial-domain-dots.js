/* Shared by the Domain workspace and its expanded review. A selection never
   determines the gene set, observation denominator, or scale. */
(() => {
  'use strict';
  const cache = new Map();
  const number = value => Number(value.toPrecision(4)).toString();
  const color = t => 'rgb(' + [229 - 199*t, 241 - 151*t, 250 - 102*t].map(Math.round).join(',') + ')';

  function add(parent, tag, css, text) {
    const e = document.createElement(tag);
    e.className = css;
    if (text != null) e.textContent = text;
    parent.append(e);
    return e;
  }
  function button(parent, css, text, action) {
    const b = add(parent, 'button', css, text);
    b.type = 'button';
    b.onclick = action;
    return b;
  }

  async function load(dataset, signal) {
    if (cache.has(dataset)) return cache.get(dataset);
    const query = new URLSearchParams({view: 'domain-markers', dataset});
    const response = await window.readSpatialResource('/api/review/spatial/catalog?' + query, {signal});
    if (!response.ok) throw Error('Domain expression could not be loaded.');
    const data = await response.json();
    const {domains, genes, top, n, assigned, mean, detected} = data;
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    if (data.dataset !== dataset || data.version !== 'domains-20261216-v1' ||
        !['CP10k', 'log1p(CP10k)'].includes(data.scale) || !domains.length || !genes.length ||
        !same(genes, Array.from(new Set(top.flat()))) || new Set(domains).size !== domains.length ||
        [top, n, assigned, mean, detected].some(v => v.length !== domains.length) ||
        domains.some((_, i) => !Number.isInteger(n[i]) || n[i] < 0 || n[i] > assigned[i] ||
          top[i].length > 5 || mean[i].length !== genes.length || detected[i].length !== genes.length ||
          genes.some((_, j) => {
            const m = mean[i][j], h = detected[i][j];
            if (m === null && h === null) return false;
            return !n[i] || !Number.isFinite(m) || m < 0 || !Number.isInteger(h) || h < 0 || h > n[i];
          }))) throw Error('The domain expression record is incomplete.');
    if (cache.size >= 8) cache.delete(cache.keys().next().value);
    cache.set(dataset, data);
    return data;
  }

  function dot(parent, fraction, fill) {
    const element = tag => document.createElementNS('http://www.w3.org/2000/svg', tag);
    const svg = element('svg'), circle = element('circle');
    svg.setAttribute('viewBox', '-10 -10 20 20');
    svg.setAttribute('aria-hidden', 'true');
    circle.setAttribute('r', fraction === 0 ? 2 : 9 * Math.sqrt(fraction));
    circle.setAttribute('fill', fraction === 0 ? 'none' : fill);
    circle.setAttribute('stroke', fraction === 0 ? '#7b8fa1' : '#396d97');
    circle.setAttribute('stroke-width', fraction === 0 ? '1' : '0.45');
    svg.append(circle);
    parent.append(svg);
  }

  function render(box, data, choose, open) {
    const {domains, genes, top, n, mean, detected, scale} = data;
    const peak = Math.max(0, ...mean.flat().filter(Number.isFinite));
    const short = domains.filter((_, i) => top[i].length < 5);
    const caption = 'Top 5 markers per domain · ' + genes.length + ' unique genes';
    const info = add(box, 'p', 'sd-caption', caption);
    const hint = add(info, 'span', 'sd-overflow', 'Scroll horizontally for more genes.');
    hint.hidden = true;
    const view = add(box, 'div', 'sd-viewport');
    view.setAttribute('role', 'region');
    view.setAttribute('aria-label', 'Mean expression and detection by domain');
    const grid = add(view, 'div', 'sd-grid');
    grid.style.setProperty('--sd-count', genes.length);
    const heading = add(grid, 'div', 'sd-row sd-heading');
    add(heading, 'span', 'sd-key', 'Domain');
    genes.forEach(g => button(heading, 'sd-gene', g, () => open(g)));
    const readout = add(box, 'div', 'sd-readout');
    const saved = 'Select a gene to view its spatial expression.';
    readout.textContent = saved;
    const rows = domains.map((domain, i) => {
      const row = add(grid, 'div', 'sd-row sd-values');
      row.dataset.domain = domain;
      const label = button(row, 'sd-key', domain, () => choose(domain));
      label.title = 'Domain ' + domain + ' · ' + n[i].toLocaleString('en-US') + ' measured observations';
      genes.forEach((gene, j) => {
        const m = mean[i][j], hits = detected[i][j];
        const prefix = gene + ' · ' + domain + ' · ';
        if (m == null || hits == null) {
          const blank = add(row, 'span', 'sd-missing', '—');
          blank.title = prefix + 'No measurement available';
          return;
        }
        const fraction = hits / n[i];
        const desc = prefix + 'Mean ' + number(m) + ' · Detected ' + number(fraction * 100) +
          '% (' + hits.toLocaleString('en-US') + '/' + n[i].toLocaleString('en-US') + ')';
        const cell = button(row, 'sd-point', '', () => { choose(domain); open(gene); });
        cell.title = desc;
        cell.setAttribute('aria-label', desc);
        cell.dataset.mean = m;
        cell.dataset.detected = hits;
        cell.dataset.n = n[i];
        dot(cell, fraction, color(peak ? m / peak : 0));
        cell.onpointerenter = cell.onfocus = () => { readout.textContent = desc; };
        cell.onpointerleave = cell.onblur = () => { readout.textContent = saved; };
      });
      return row;
    });
    const overflow = () => { hint.hidden = view.scrollWidth <= view.clientWidth + 1; };
    overflow();
    // The viewport can change when a collapsed review is opened.
    if (window.ResizeObserver) new ResizeObserver(overflow).observe(view);
    const keys = add(box, 'div', 'sd-keys');
    const range = add(keys, 'div', 'sd-range');
    add(range, 'span', '', 'Mean ' + scale);
    add(range, 'span', '', '0');
    const ramp = add(range, 'i', '');
    ramp.style.background = 'linear-gradient(90deg,' + color(0) + ',' + color(1) + ')';
    add(range, 'span', '', number(peak));
    const sizes = add(keys, 'div', 'sd-sizes');
    add(sizes, 'span', '', 'Detected');
    for (const pct of [0, 25, 50, 100]) {
      const item = add(sizes, 'span', '');
      dot(item, pct / 100, color(0.58));
      item.append(pct + '%');
    }
    if (box.querySelector('.sd-missing')) add(keys, 'span', '', '— Not measured');
    if (short.length) add(box, 'p', 'sd-caption', 'Available markers only: ' +
      short.map(k => k + ' (' + top[domains.indexOf(k)].length + ')').join(', ') + '.');
    return key => {
      for (const row of rows) {
        const active = row.dataset.domain === key;
        row.classList.toggle('sd-active', active);
        row.firstChild.setAttribute('aria-pressed', String(active));
      }
    };
  }

  function mount(box, {dataset, signal, choose, open, check}) {
    box.classList.add('st-domain-dots');
    let selected, highlight;
    async function start() {
      box.textContent = 'Loading domain expression…';
      try {
        const data = await load(dataset, signal);
        if (signal.aborted || !box.isConnected) return;
        if (check && !check(data)) throw Error('Marker ranks and spatial domains do not match.');
        box.replaceChildren();
        highlight = render(box, data, choose, open);
        highlight(selected);
      } catch (error) {
        if (signal.aborted) return;
        box.textContent = 'Domain expression is unavailable for this sample. ';
        button(box, 'sd-retry', 'Retry', start);
      }
    }
    start();
    return key => { selected = key; highlight?.(key); };
  }
  window.STDomainDots = {mount, load, render};
})();
