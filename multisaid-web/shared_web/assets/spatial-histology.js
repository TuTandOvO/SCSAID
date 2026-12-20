/* Registration is explicit for a dataset and axis revision. Never fit a
   photograph to a point cloud or substitute a different section. */
(() => {
  'use strict';
  const registry = window.STTissueIndex || {};
  const preview = file => '/assets/st-histology/' + file + '.webp';
  const hasDapi = r => r.stain === 'H&E' && /^[a-f0-9]{64}$/.test(r.dapi);
  // The ssDNA preview was fitted to one reviewed cell-bin frame. A different
  // outline export, axis revision or transform needs a new validation.
  function hasSsDNA(id, r) {
    return id === 'mouse:GSE308952:GSM9256713' && r.gsm === 'GSM9256713' &&
      r.stain === 'Cell outlines' && Array.isArray(r.axes) && r.axes.length === 1 &&
      r.axes[0] === '23895bdbb4ffc47178410533fa1e30b395355efe89d2e8480cdc7750342e1f68' &&
      r.file === 'c1874e034318472e59ebfad8c8ebdbc85ed59624480fe45f12dd14d3df8b811e' &&
      r.width === 3746 && r.height === 4036 && r.scale === 0.32 &&
      (r.scaleY === undefined || r.scaleY === r.scale) && r.offsetX === -1386 && r.offsetY === -2346 &&
      typeof r.ssDNA === 'string' && /^[a-f0-9]{64}$/.test(r.ssDNA) && r.ssDNA !== r.file &&
      (r.ssError95 === undefined || (Number.isFinite(r.ssError95) && r.ssError95 >= 0));
  }
  function alternateReference(id, r) {
    if (hasDapi(r)) return {name:'DAPI', file:r.dapi, title:'DAPI nuclear microscopy'};
    if (hasSsDNA(id, r)) return {name:'ssDNA', file:r.ssDNA, title:'ssDNA microscopy (approximate alignment)'};
    return null;
  }
  function stains(id) {
    const r = registry[id];
    if (!r) return [];
    const other = alternateReference(id, r);
    return other ? [r.stain, other.name] : [r.stain];
  }
  function unavailable(id, axis) {
    if (axis && registry[id]) return 'This layer uses coordinates without a verified image transform.';
    const study = id?.split(':')[1];
    if (study === 'S-BIAD2376') {
      if (['D077_SKIN_NS_S07_R02','D077_SKIN_NS_S11_R01'].includes(id.split(':')[2]))
        return 'The archive has no matching DAPI mosaic for this acquisition region.';
      return 'The archive groups H&E slides by donor. A registration for this region has not been verified.';
    }
    if (study === 'GSE314158') return 'The deposit contains cell outlines and field positions without a matching microscopy image.';
    if (['GSE166120','GSE168013','GSE182825','GSE220998','GSE221000','GSE294009','GSE319968'].includes(study))
      return 'This assay reports selected areas without a registered tissue image.';
    if (id === 'human:GSE301280:11629-JD-1_C1')
      return 'The deposited DAPI image has unreadable tiles and lacks a verified image scale.';
    if (study === 'GSE308952')
      return 'No verified ssDNA alignment is available for this view.';
    if (['GSE295061','GSE320484','GSE301280','GSE306130'].includes(study))
      return 'A source DAPI stack is listed, but the complete image and cell alignment have not been verified.';
    if (study === 'GSE333479')
      return 'A tissue image is listed, but alignment to the released cell bins has not been verified.';
    return 'No registered image is available for this sample.';
  }
  function isOutline(r) {
    return r?.stain === 'Cell outlines' || r?.stain === 'Nuclear outlines';
  }
  function describe(r) {
    return r.stain === 'DAPI' ? 'DAPI nuclear microscopy' : r.stain;
  }
  function attribution(parent, id, r) {
    const study = id.split(':')[1];
    const ebi = study.startsWith('E-MTAB-'), bia = study === 'S-BIAD2376';
    const link = element(parent, 'a', '', bia ? 'BIA' : ebi ? 'Study' : 'GEO');
    link.href = bia ? 'https://doi.org/10.6019/S-BIAD2376'
      : ebi ? 'https://www.ebi.ac.uk/biostudies/arrayexpress/studies/' + study
      : 'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=' + (r.gsm || study);
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.title = (isOutline(r) ? 'Segmentation' : 'Microscopy') + ' source · ' + (r.gsm || study);
    link.setAttribute('aria-label',link.title);
    return link;
  }
  function credit(parent, r, id) {
    if (hasDapi(r)) {
      const note = element(parent,'small','st-tissue-credit',
        'Approximate H&E alignment for tissue-scale orientation only. ' +
        'The 95th percentile of patch discrepancies is ' + r.error95 + ' µm. ');
      if (r.missingHE > 0) note.append(r.missingHE.toLocaleString('en-US') +
        (r.missingHE === 1 ? ' center lies' : ' centers lie') +
        ' at or beyond the H&E edge or in a damaged area. Hatching marks missing or damaged H&E. DAPI covers all positions. ');
      const full = element(note,'a','st-he-full','Lossless H&E ↗');
      full.href = preview(r.lossless || r.file);
      full.target = '_blank';
      full.rel = 'noopener noreferrer';
      note.append(' · ');
      const link = element(note,'a','st-dapi-preview','Open DAPI preview ↗');
      link.href = preview(r.dapi);
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      return note;
    }
    if (hasSsDNA(id, r)) {
      const note = element(parent,'small','st-tissue-credit',
        'Cell-bin outlines cover 68,156 of 68,159 adjusted bins. ' +
        'MultiSAID estimated the ssDNA alignment across this chip for tissue-scale orientation only. ');
      if (Number.isFinite(r.ssError95))
        note.append('The 95th percentile of patch offsets in the preview is ' + r.ssError95 + ' µm. ');
      const link = element(note,'a','st-ssdna-preview','Open ssDNA preview ↗');
      link.href = preview(r.ssDNA);
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      return note;
    }
    const outlines = isOutline(r);
    if (!outlines && !r.microns) return null;
    const selection = r.stain === 'Nuclear outlines'
      ? 'Both maps select cell centers. Nuclear boundaries may be offset.'
      : id.includes(':GSE308952:') ? 'Both maps select all recorded cell-bin centers.'
      : 'Both maps select all recorded cell centers.';
    const line = element(parent,'small','st-tissue-credit',outlines
      ? r.method + '. ' + selection
      : 'DAPI thumbnail · ' + r.microns + ' µm/px · Sampled and contrast adjusted');
    if (!id.includes(':S-BIAD2376:')) return line;
    if (outlines) line.append(' Rendered from segmentation polygons');
    line.append(' · Paula Restrepo and Andrew L. Ji · ');
    const license = element(line,'a','','CC BY 4.0');
    license.href = 'https://creativecommons.org/licenses/by/4.0/';
    license.target = '_blank';
    license.rel = 'noopener noreferrer';
    return line;
  }
  function axis(id, a, signal, parent) {
    const r = registry[id];
    if (!r || signal?.aborted || !Array.isArray(r.axes)) return null;
    // A supported subset (e.g. abundance) has no independent key. Verify
    // every observation and coordinate on the exact reviewed parent grid.
    if (!r.axes.includes(a.axis_key)) {
      if (!parent || parent.dataset !== id) return null;
      const valid = [parent, parent.layers?.cell?.axis].some(grid => {
        if (!grid || !r.axes.includes(grid.axis_key) || a.coordinates !== grid.unit) return false;
        const lookup = new Map(grid.ids.map((k,i) => [k,i]));
        return lookup.size === grid.ids.length && a.ids.every((k,i) => {
          const j = lookup.get(k);
          return j != null && Math.abs(a.x[i]-grid.x[j]) <= .01 && Math.abs(a.y[i]-grid.y[j]) <= .01;
        });
      });
      if (!valid) return null;
    }
    if (!a.ids?.length || a.x?.length !== a.ids.length || a.y?.length !== a.ids.length) return null;
    const {scale:sx, scaleY:sy=sx, offsetX:tx=0, offsetY:ty=0} = r;
    if (![sx,sy,tx,ty].every(Number.isFinite) || sx<=0 || sy<=0) return null;
    // Molecular displays use preview pixels. Overview and ROI use native
    // coordinates, so the preview origin and both pixel pitches must be inverted.
    const registration = {...r, id, signal, x:a.x.map(x => x*sx+tx), y:a.y.map(y => y*sy+ty),
      bounds:[-tx/sx,(r.width-tx)/sx,-ty/sy,(r.height-ty)/sy],
      frame(x,y,zoom) { return [x-tx*zoom/sx,y-ty*zoom/sy,zoom/sx,zoom/sy]; }
    };
    if (registration.x.some((x,i) => !(x >= 0 && x < r.width &&
        registration.y[i] >= 0 && registration.y[i] < r.height))) return null;
    registration.ready = readImage(r, r.file, signal).then(img => {
      if (!signal?.aborted && img) registration.img = img;
      registration.done = true;
    });
    return registration;
  }
  async function readImage(r, file, signal) {
    if (signal?.aborted) return;
    const img = new Image();
    img.decoding = 'async';
    const finish = window.MultiSAIDLoading?.start('Loading spatial reference…', {signal});
    const stop = () => img.removeAttribute('src');
    signal?.addEventListener('abort', stop, {once:true});
    try {
      img.src = preview(file);
      await img.decode();
      if (signal?.aborted) return;
      // A decoded image with a different frame is unsafe to overlay.
      if (img.naturalWidth !== r.width || img.naturalHeight !== r.height) return null;
      return img;
    } catch {
      // Cancellation and unavailable images leave the previous frame intact.
    } finally {
      signal?.removeEventListener('abort', stop);
      finish?.();
    }
  }

  function element(parent, type, cls, text) {
    const node = document.createElement(type);
    node.className = cls;
    node.textContent = text || '';
    parent?.append(node);
    return node;
  }
  function linkRegion(link) {
    const target = new URL('regions.html', location.href);
    target.search = location.search;
    target.searchParams.delete('id');
    target.searchParams.set('dataset',link.dataset.regionSource);
    target.hash = 'roi-selection';
    if (link.href !== target.href) link.href = target.href;
  }
  document.addEventListener('multisaid:spatial-feature', () => {
    document.querySelectorAll('a[data-region-source]').forEach(linkRegion);
  });
  function context(host, id, signal) {
    const r = registry[id];
    const card = element(host, 'aside', 'st-histology-context');
    if (!r) {
      card.textContent = unavailable(id);
      return card;
    }
    const link = element(card, 'a', '');
    link.href = preview(r.file);
    link.target = '_blank';
    link.rel = 'noopener';
    const img = element(link,'img','');
    img.alt = describe(r) + ' · ' + id.split(':').at(-1);
    const caption = element(card,'div','',hasDapi(r) ? r.method : isOutline(r) ? r.stain : describe(r) + ' · ' + r.method);
    attribution(caption, id, r);
    credit(caption, r, id);
    // Comparison columns already have an action with the correct peer.
    // Navigation from the region summary would discard in-memory selections.
    if (!/\/(?:cross-study|regions)\.html$/.test(location.pathname)) {
      const region = element(caption,'a','','Draw ROI');
      region.dataset.regionSource = id;
      linkRegion(region);
    }
    const finish = window.MultiSAIDLoading?.start('Loading spatial reference…',{signal});
    function done() {
      signal?.removeEventListener('abort', cancel);
      img.onload = img.onerror = null;
      finish?.();
    }
    function cancel() {
      done();
      img.removeAttribute('src');
    }
    if (signal?.aborted) return card;
    signal?.addEventListener('abort', cancel, {once:true});
    img.onload = done;
    img.onerror = () => {
      link.replaceWith(document.createTextNode('The registered image could not be loaded.'));
      done();
    };
    img.src = link.href;
    return card;
  }
  // Keep the alternate image local to its own pane. Multiple charts can
  // share one registration. Expression overlays keep the primary reference.
  function stainControl(box, reg, other, apply) {
    const group = element(null,'span','st-stain-control');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', 'Reference image for ' + reg.id.split(':').at(-1));
    box.prepend(group);
    element(group,'span','','Reference image');
    const primary = element(group,'button','',reg.stain);
    const secondary = element(group,'button','',other.name);
    const status = element(group,'span','');
    status.setAttribute('role','status');
    let alternate, pending;
    function activate(image) {
      primary.setAttribute('aria-pressed', String(!image));
      secondary.setAttribute('aria-pressed', String(!!image));
      status.textContent = '';
      apply(image);
    }
    primary.type = secondary.type = 'button';
    primary.disabled = secondary.disabled = true;
    primary.setAttribute('aria-pressed','true');
    secondary.setAttribute('aria-pressed','false');
    primary.onclick = () => {
      pending?.abort();
      pending = null;
      secondary.removeAttribute('aria-busy');
      activate(null);
    };
    secondary.onclick = async () => {
      if (pending || reg.signal?.aborted) return;
      if (alternate) return activate(alternate);
      const request = pending = new AbortController();
      const cancel = () => request.abort();
      reg.signal?.addEventListener('abort', cancel, {once:true});
      status.textContent = '';
      secondary.setAttribute('aria-busy','true');
      try {
        const image = await readImage(reg, other.file, request.signal);
        if (request.signal.aborted || !box.isConnected) return;
        if (!image) {
          const visible = reg.stain + (isOutline(reg) ? ' are' : ' is') + ' still visible.';
          status.textContent = image === null
            ? other.name + ' dimensions do not match this map. ' + visible
            : other.name + ' unavailable. ' + visible + ' Select ' + other.name + ' to retry.';
          return;
        }
        alternate = image;
        activate(image);
      } finally {
        reg.signal?.removeEventListener('abort', cancel);
        if (request === pending) {
          pending = null;
          secondary.removeAttribute('aria-busy');
        }
      }
    };
    reg.ready.then(() => {
      if (reg.img) primary.disabled = secondary.disabled = false;
      else group.remove();
    });
    return group;
  }
  function pair(canvas, reg, label, redraw) {
    if (!reg) return null;
    const box = element(null,'div','st-tissue-pair');
    canvas.before(box);
    const map = element(box,'div','st-tissue-map');
    element(map,'span','st-tissue-label',label || 'Spatial map');
    map.append(canvas);
    const side = element(box,'div','st-tissue-reference');
    const caption = element(side,'span','st-tissue-label');
    const link = element(caption,'a','');
    link.target = '_blank';
    link.rel = 'noopener';
    caption.append(' · ');
    const source = attribution(caption, reg.id, reg);
    const other = alternateReference(reg.id, reg);
    const ref = element(side,'canvas','st-tissue-image');
    const byline = credit(box, reg, reg.id);
    let alternate;
    function describeImage(image) {
      const title = image ? other.title : describe(reg);
      link.textContent = (image ? other.name : reg.stain) + ' ↗';
      link.href = preview(image ? other.file : reg.file);
      link.title = 'Open ' + title + ' preview' + (image ? '' : ' · ' + reg.method);
      link.setAttribute('aria-label',link.title);
      if (other && isOutline(reg)) {
        source.title = (image ? 'Microscopy' : 'Segmentation') + ' source · ' + reg.gsm;
        source.setAttribute('aria-label',source.title);
      }
      ref.setAttribute('aria-label', (image && isOutline(reg) ? '' : 'Registered ') + title +
        ' for ' + reg.id.split(':').at(-1) + '. View and selection match the adjacent map.');
    }
    describeImage();
    const controls = other && stainControl(box, reg, other, image => {
      alternate = image;
      describeImage(image);
      redraw();
    });
    function ready() {
      if (!box.isConnected) return;
      if (!reg.img) {
        box.classList.add('st-tissue-error');
        ref.hidden = true;
        if (!controls) byline?.remove();
        caption.textContent = 'Image unavailable. The coordinates are still accessible.';
      }
      redraw();
    }
    reg.ready.then(ready);
    return {
      ref,
      draw(ox,oy,scale,scaleY=scale) {
        if (!reg.img || box.hidden) return null;
        ref.width = canvas.width;
        ref.height = canvas.height;
        const g = ref.getContext('2d');
        g.setTransform(canvas.getContext('2d').getTransform());
        g.drawImage(alternate || reg.img,ox,oy,reg.width*scale,reg.height*scaleY);
        return g;
      },
      sync() {
        for (const event of ['pointerdown','pointermove','pointerup','pointerleave','pointercancel','lostpointercapture','keydown']) {
          ref['on'+event] = canvas['on'+event];
        }
        if (ref.onkeydown) ref.tabIndex = 0;
      },
      show(visible) {
        box.classList.toggle('st-tissue-alone', !visible);
        side.hidden = !visible;
        if (byline) byline.hidden = !visible;
        if (controls) controls.hidden = !visible;
      }
    };
  }
  window.STHistology = Object.freeze({axis,context,pair,unavailable,isOutline,stains});
})();
