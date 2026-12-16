(() => {
  'use strict';
  const el = id => document.getElementById('release-' + id);
  const endpoint = '/data/assay-supplement/20261215-v3/manifest.json';
  const pageSize = 8;
  const fmt = x => x.toLocaleString('en-US');
  const node = (tag, text) => {
    const element = document.createElement(tag);
    if (text != null) element.textContent = text;
    return element;
  };
  const q = new URLSearchParams(location.search);
  if (Array.from(el('assay').options).some(o => o.value === q.get('assay'))) el('assay').value = q.get('assay');
  el('query').value = (q.get('file') || '').slice(0, 140);
  let files, matches = [], page = 0;
  function render() {
    page = Math.max(0,Math.min(page,Math.ceil(matches.length / pageSize)-1));
    const first = page * pageSize;
    const list = el('list');
    list.replaceChildren();
    const size = matches.reduce((total, item) => total + item.bytes, 0);
    el('status').textContent = matches.length ? fmt(matches.length) + ' of ' + files.length + ' files · ' + fmt(size) + ' bytes' : 'No matching supplement files. Try a broader term or clear the filters.';
    el('export').disabled = !matches.length;
    const batch = matches.slice(first, first + pageSize);
    for (const item of batch) {
      const row = node('div');
      const info = node('details');
      const title = node('summary', [item.assay, item.description, item.study, item.sample].filter(Boolean).join(' · '));
      const label = item.path.split('/')[3] + ' · ' + item.path.split('/').pop();
      info.append(title, node('div', label), node('code', 'SHA-256 ' + item.sha256));
      const link = node('a', 'JSON ↓');
      link.href = item.path;
      link.download = item.path.split('/').pop();
      link.setAttribute('aria-label', 'Download ' + title.textContent + ' as JSON');
      row.append(info, node('span', fmt(item.bytes) + ' B'), link);
      list.append(row);
    }
    el('pages').hidden = matches.length <= pageSize;
    el('prev').disabled = page === 0;
    el('next').disabled = first + pageSize >= matches.length;
    el('range').textContent = !batch.length ? 'No files' : (first + 1) + '–' + (first + batch.length) + ' of ' + matches.length;
  }
  function filter(update) {
    const query = el('query').value.trim();
    const assay = el('assay').value;
    if (update) {
      const url = new URL(location.href);
      for (const [key, value] of [['assay',assay],['file',query]]) {
        if (value) url.searchParams.set(key, value);
        else url.searchParams.delete(key);
      }
      url.searchParams.delete('filesPage');
      url.hash = 'release-files';
      history.replaceState(history.state, '', url);
    }
    if (!files) return;
    matches = files.filter(item => (!assay || item.assay === assay) &&
      [item.assay, item.description, item.study, item.sample, item.path, item.sha256].join(' ').toLowerCase().includes(query.toLowerCase()));
    const requested = new URLSearchParams(location.search).get('filesPage');
    page = /^[1-9][0-9]{0,4}$/.test(requested) ? Number(requested)-1 : 0;
    render();
  }
  async function load() {
    el('status').textContent = 'Loading index…';
    el('list').replaceChildren();
    try {
      const response = await fetch(endpoint, {signal: AbortSignal.timeout(30000)});
      if (!response.ok) throw new Error();
      const doc = await response.json();
      if (doc.version !== '20261215-v3' || doc.files.length !== 214 ||
        new Set(doc.files.map(item => item.path)).size !== doc.files.length ||
        !doc.files.every(item => /^\/data\/assay-supplement\/20261215-v[12]\/(?:spatial\/)?[A-Za-z0-9]+\.json$/.test(item.path)
          && /^[0-9a-f]{64}$/.test(item.sha256) && Number.isSafeInteger(item.bytes) && item.bytes > 0)) throw new Error();
      files = doc.files;
      filter(false);
    } catch {
      el('status').textContent = 'File index unavailable. Other downloads remain accessible below.';
      const retry = node('button', 'Retry loading index');
      retry.onclick = load;
      el('list').append(retry);
    }
  }
  el('query').oninput = el('assay').onchange = () => filter(true);
  el('filters').onsubmit = e => {e.preventDefault(); filter(true);};
  el('filters').onreset = () => setTimeout(() => filter(true), 0);
  for (const [key, delta] of [['next',1],['prev',-1]]) {
    el(key).onclick = () => {
      page += delta;
      render();
      const dest = new URL(location.href);
      if (page) dest.searchParams.set('filesPage',String(page+1));
      else dest.searchParams.delete('filesPage');
      dest.hash = 'release-files';
      history.replaceState(history.state,'',dest);
      if (el('status').getBoundingClientRect().top < 55) el('status').scrollIntoView({block:'start'});
    };
  }
  el('export').onclick = () => {
    if (!matches.length) return;
    const header = ['assay','description','study','sample','bytes','sha256','url'];
    const lines = matches.map(item => header.map(k => k === 'url' ? new URL(item.path, location.origin).href : item[k]).join('\t'));
    const url = URL.createObjectURL(new Blob([[header.join('\t'), ...lines, ''].join('\n')],{type:'text/tab-separated-values;charset=utf-8'}));
    const a = node('a');
    a.href = url;
    a.download = 'multiSAID-assay-supplements-20261215.tsv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };
  load();
})();
