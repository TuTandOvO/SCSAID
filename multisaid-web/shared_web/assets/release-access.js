(() => {
  'use strict';
  const el = id => document.getElementById('release-' + id);
  const index = el('index');
  const manifest = el('manifest');
  const indexFile = {bytes: 55857, sha256: '4b31f885c68bf5d3f826269e4edf9b96b43aab02936294b3ffdee53d8e2745cf'};
  const packageFile = {bytes: 65740, sha256: '5bdfceabe39ae25074ddab286d36fb757f72d7fd5acd8e046ba39576696d97f9'};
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
  const pending = new Map();

  function save(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = node('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  async function checkedFile(url, expected, signal) {
    const response = await fetch(url, {signal, redirect: 'error'});
    if (!response.ok) throw new Error('File unavailable');
    const data = await response.arrayBuffer();
    if (data.byteLength !== expected.bytes) throw new Error('File size mismatch');
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
    if (Array.from(digest, b => b.toString(16).padStart(2, '0')).join('') !== expected.sha256) {
      throw new Error('Checksum mismatch');
    }
    signal.throwIfAborted();
    return data;
  }

  // Keep the original control in place so keyboard users can cancel without moving focus.
  async function run(control, label, action, failed) {
    if (pending.has(control)) return pending.get(control).abort();
    const controller = new AbortController();
    const {signal} = controller;
    const timeout = setTimeout(() => controller.abort(new DOMException('Timed out', 'TimeoutError')), 30000);
    const finish = window.MultiSAIDLoading?.start(label, {signal});
    pending.set(control, controller);
    const original = control.textContent;
    const name = control.getAttribute('aria-label');
    control.textContent = 'Cancel';
    control.setAttribute('aria-label', 'Cancel ' + (name || original));
    try {
      await action(signal);
    } catch (error) {
      failed(signal.aborted && signal.reason?.name === 'AbortError');
    } finally {
      clearTimeout(timeout);
      finish?.();
      pending.delete(control);
      control.textContent = original;
      if (name) control.setAttribute('aria-label', name);
      else control.removeAttribute('aria-label');
    }
  }

  function download(link, item, message) {
    if (new URL(link.href).origin !== location.origin) return;
    link.onclick = event => {
      if (event.button || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      event.preventDefault();
      const filename = new URL(link.href).pathname.split('/').pop();
      message.textContent = '';
      run(link, 'Checking download…', async signal => {
        const data = await checkedFile(link.href, item, signal);
        save(new Blob([data], {type: 'application/json'}), filename);
        message.textContent = filename + ' verified. Download started.';
      }, canceled => {
        message.textContent = canceled ? 'Download canceled.' : 'Could not verify ' + filename + '. Please retry.';
      });
    };
  }

  window.addEventListener('pagehide', () => {
    for (const controller of pending.values()) controller.abort();
  });

  function render() {
    page = Math.max(0,Math.min(page,Math.ceil(matches.length / pageSize)-1));
    const first = page * pageSize;
    const list = el('list');
    for (const [control, controller] of pending) {
      if (list.contains(control)) controller.abort();
    }
    list.replaceChildren();
    const size = matches.reduce((total, item) => total + item.bytes, 0);
    el('status').textContent = matches.length ? fmt(matches.length) + ' of ' + files.length + ' files · ' + fmt(size) + ' bytes' : 'No matching supplement files. Try a broader term or clear the filters.';
    el('export').disabled = !matches.length;
    const batch = matches.slice(first, first + pageSize);
    for (const item of batch) {
      const row = node('div');
      const info = node('details');
      const title = node('summary', [item.assay, item.description, item.study, item.sample].filter(Boolean).join(' · '));
      const id = node('code', item.id);
      const label = node('div', 'File ID ');
      label.append(id);
      info.append(title, label, node('code', 'SHA-256 ' + item.sha256));
      const message = node('div');
      message.setAttribute('role', 'status');
      if (navigator.clipboard?.writeText) {
        const copy = node('button', 'Copy ID');
        copy.type = 'button';
        copy.onclick = async () => {
          try {
            await navigator.clipboard.writeText(item.id);
            message.textContent = 'File ID copied.';
          } catch {
            message.textContent = 'Select the file ID to copy it manually.';
          }
        };
        label.append(copy);
      }
      const link = node('a', 'JSON ↓');
      link.href = item.path;
      link.download = item.path.split('/').pop();
      link.setAttribute('aria-label', 'Download ' + title.textContent + ' as JSON');
      download(link, item, message);
      row.append(info, node('span', fmt(item.bytes) + ' B'), link, message);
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
    const term = query.toLowerCase();
    const available = files.filter(item => !assay || item.assay === assay);
    const exact = available.find(item => item.id.toLowerCase() === term);
    matches = exact ? [exact] : available.filter(item =>
      [item.assay, item.description, item.study, item.sample, item.path, item.sha256].join(' ').toLowerCase().includes(term));
    const requested = new URLSearchParams(location.search).get('filesPage');
    page = /^[1-9][0-9]{0,4}$/.test(requested) ? Number(requested)-1 : 0;
    render();
  }
  const retry = el('retry');
  async function load() {
    await run(retry, 'Loading supplement index…', async signal => {
      el('status').textContent = 'Loading index…';
      const data = await checkedFile(index.href, indexFile, signal);
      const doc = JSON.parse(new TextDecoder().decode(data));
      files = doc.files.map(item => ({...item, id: item.path.slice('/data/assay-supplement/'.length, -5)}));
      filter(false);
    }, canceled => {
      el('status').textContent = canceled ? 'Index loading canceled.' :
        'File index unavailable. Other downloads remain accessible below.';
      retry.hidden = false;
    });
    retry.textContent = files ? 'Refresh index' : 'Retry loading index';
  }
  retry.onclick = load;
  download(index, indexFile, el('message'));
  download(manifest, packageFile, el('message'));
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
    const columns = ['assay','description','study','sample','bytes','sha256'];
    const header = [...columns, 'url', 'artifact_id', 'manifest_url'];
    const lines = matches.map(item => [...columns.map(k => item[k]), new URL(item.path, manifest.href).href,
      item.id, manifest.href].join('\t'));
    save(new Blob([[header.join('\t'), ...lines, ''].join('\n')], {type:'text/tab-separated-values;charset=utf-8'}),
      'multiSAID-assay-supplements-20261215.tsv');
  };
  load();
})();
