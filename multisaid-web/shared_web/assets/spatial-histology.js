/* Registration is explicit for a dataset and axis revision. Never fit a
   photograph to a point cloud or substitute a different section. */
(() => {
  'use strict';
  const registry = window.STTissueIndex || {};
  function source(id) {
    const r = registry[id];
    return r && '/assets/st-histology/' + r.file + '.webp';
  }
  function unavailable(id, axis) {
    if (axis && registry[id]) return 'The selected coordinates have no verified image transform.';
    if (id?.includes(':S-BIAD2376:')) return 'No histology is registered to these fields of view.';
    return 'No registered image was released for this sample.';
  }
  function axis(id, a, signal, parent) {
    const r = registry[id];
    if (!r || signal?.aborted) return null;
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
    const registration = {...r, id, x:a.x.map(x => x*r.scale), y:a.y.map(y => y*r.scale)};
    if (registration.x.some((x,i) => !(x >= 0 && x < r.width &&
        registration.y[i] >= 0 && registration.y[i] < r.height))) return null;
    const img = new Image();
    img.decoding = 'async';
    const finish = window.MultiSAIDLoading?.start('Loading registered tissue…', {signal});
    const stop = () => img.removeAttribute('src');
    signal?.addEventListener('abort', stop, {once:true});
    img.src = source(id);
    registration.ready = img.decode().then(() => {
      if (!signal?.aborted && img.naturalWidth === r.width && img.naturalHeight === r.height)
        registration.img = img;
    }).catch(() => {}).finally(() => {
      registration.done = true;
      signal?.removeEventListener('abort', stop);
      finish?.();
    });
    return registration;
  }

  function element(parent, type, cls, text) {
    const node = document.createElement(type);
    node.className = cls;
    node.textContent = text || '';
    parent?.append(node);
    return node;
  }
  function context(host, id, signal) {
    const r = registry[id];
    const card = element(host, 'aside', 'st-histology-context');
    if (!r) {
      card.textContent = unavailable(id);
      return card;
    }
    const link = element(card, 'a', '');
    link.href = source(id);
    link.target = '_blank';
    link.rel = 'noopener';
    const img = element(link,'img','');
    img.alt = r.stain + ' · ' + id.split(':').at(-1);
    const caption = element(card,'div','',r.stain + ' · ' + r.method);
    const region = element(caption,'a','','Draw ROI');
    region.href = 'regions.html?dataset=' + encodeURIComponent(id) + '#roi-selection';
    const finish = window.MultiSAIDLoading?.start('Loading registered tissue…',{signal});
    img.onload = () => finish?.();
    img.onerror = () => {
      card.textContent = 'The registered image could not be loaded.';
      finish?.();
    };
    img.src = link.href;
    return card;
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
    const link = element(caption,'a','',reg.stain + ' ↗');
    link.href = source(reg.id);
    link.target = '_blank';
    link.rel = 'noopener';
    link.title = 'Open the complete image · ' + reg.method;
    const ref = element(side,'canvas','st-tissue-image');
    ref.setAttribute('aria-label', 'Registered ' + reg.stain + ' for ' + reg.id.split(':').at(-1) +
      '. View and selection match the adjacent map.');
    function ready() {
      if (!box.isConnected) return;
      if (!reg.img) {
        box.classList.add('st-tissue-error');
        ref.hidden = true;
        caption.textContent = 'Image unavailable. The coordinates are still accessible.';
      }
      redraw();
    }
    reg.ready.then(ready);
    return {
      ref,
      draw(ox,oy,scale) {
        if (!reg.img || box.hidden) return null;
        ref.width = canvas.width;
        ref.height = canvas.height;
        const g = ref.getContext('2d');
        g.setTransform(canvas.getContext('2d').getTransform());
        g.drawImage(reg.img,ox,oy,reg.width*scale,reg.height*scale);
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
      }
    };
  }
  window.STHistology = Object.freeze({axis,context,pair,unavailable});
})();
