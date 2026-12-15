/* Shared display helpers. Scales only affect colors, never source fields or downloads. */
window.STMeasure = (() => {
  'use strict';
  const valid = v => v != null && String(v).trim() !== '' && Number.isFinite(+v);
  const number = v => {
    if (!valid(v)) return '—';
    return +v !== 0 && (Math.abs(+v) < .001 || Math.abs(+v) >= 1e6)
      ? (+v).toExponential(2) : Number((+v).toPrecision(4)).toString();
  };
  const probability = v => {
    if (!valid(v) || +v < 0 || +v > 1) return '—';
    if (+v === 0) {
      // Preserve a decimal string that is smaller than the JS floating-point range.
      const source = String(v).trim();
      return /[1-9]/.test(source.split(/[Ee]/)[0]) ? source : '0 (reported)';
    }
    return number(v);
  };
  const isProbability = key => /^(p|p[._ -]?val(?:ue)?|p[._ -]?adj|adj[._ -]?p(?:[._ -]?val(?:ue)?)?|adjusted p|q[._ -]?value|fdr(?:_bh)?|bh|p_bh|p_perm|p_nominal)$/i.test(key);
  function unit(platform, recorded) {
    const value = recorded || platform || '';
    if (/segmented|stereo[- ]seq/i.test(value)) return 'Cell bin';
    if (/visium hd|^bin$/i.test(value)) return 'Bin';
    if (/merfish|xenium|cosmx|^cell$/i.test(value)) return 'Cell';
    if (/geomx|roi|aoi/i.test(value)) return 'Area';
    if (/slide-seq|bead/i.test(value)) return 'Bead';
    if (/visium|^spot$/i.test(value)) return 'Spot';
    return 'Observation';
  }
  const sequential = ['#e1ebf4','#a4d6e2','#53b2c9','#217ca9','#344999','#351269'];
  const diverging = ['#234c9e','#529fc4','#f5f5f1','#ed996a','#a52a52'];
  function palette(stops) {
    const rgb = stops.map(hex => hex.slice(1).match(/../g).map(v => parseInt(v,16)));
    return Array.from({length:257}, (_,i) => {
      const t=i/256*(rgb.length-1), k=Math.min(rgb.length-2,Math.floor(t));
      return 'rgb('+rgb[k].map((v,j)=>Math.round(v+(rgb[k+1][j]-v)*(t-k))).join(',')+')';
    });
  }
  const ramps = [palette(sequential),palette(diverging)];
  function scale(values, indices) {
    const nonzero = [];
    let lo=Infinity, hi=-Infinity, n=0;
    const take = v => {
      if (!valid(v)) return;
      lo=Math.min(lo,+v); hi=Math.max(hi,+v); n++;
      if (+v !== 0) nonzero.push(Math.abs(+v));
    };
    if (indices) for (const i of indices) take(values[i]);
    else for (const v of values) take(v);
    const signed=lo<0, constant=n>0 && lo===hi;
    const peak = Math.max(Math.abs(lo),Math.abs(hi));
    nonzero.sort((a,b)=>a-b);
    const cap = nonzero[Math.ceil(.98*nonzero.length)-1] ?? peak;
    const clipped = nonzero.reduce((total,v)=>total+(v>cap),0);
    const colors=ramps[Number(signed)];
    let upper=clipped ? cap : peak;
    function color(v) {
      if (!valid(v)) return '#a6acb4';
      if (constant) return +v === 0 ? colors[0] : colors[signed ? (lo<0 ? 0 : 256) : 154];
      const t=signed ? .5 + (+v/upper)*.5 : +v/upper;
      return colors[Math.max(0,Math.min(256,Math.round(256*t)))];
    }
    function legend(box, redraw, title, preferred='robust') {
      box.replaceChildren();
      const add = (p,tag,t,cls) => {
        const e=document.createElement(tag);
        if(cls)e.className=cls;
        e.textContent=t;p.append(e);return e;
      };
      const row=add(box,'div','','st-value-scale');
      if (title) add(row,'span',title,'st-scale-title');
      if (!n) { add(row,'span','No measured values'); return; }
      if (constant) {
        add(row,'i','','st-single-value').style.backgroundColor=color(lo);
        add(row,'span','Constant value · '+number(lo));
        return;
      }
      const strip=add(row,'div','','st-strip');
      const bar=add(strip,'div','','st-gradient');
      bar.style.backgroundImage='linear-gradient(90deg,'+(signed?diverging:sequential).join(',')+')';
      const labels=add(strip,'div','','st-ticks');
      const control=clipped ? add(row,'select','') : null;
      if (control) {
        control.setAttribute('aria-label','Color range');
        control.add(new Option('P98 · nonzero','robust'));
        control.add(new Option('Full range','full'));
        control.value=preferred;
        control.onchange=()=>{ update();redraw(control.value); };
      }
      const note=add(row,'span','','st-scale-note');
      function update() {
        const capped=clipped && control.value==='robust';
        upper=capped?cap:peak;
        labels.replaceChildren();
        for (const v of (signed?[-upper,0,upper]:[0,upper/2,upper])) add(labels,'span',number(v));
        note.textContent=capped ? clipped.toLocaleString('en-US')+' saturated · '+(signed?'max |value| ':'max ')+number(peak) : 'Full range';
        row.title='Source range '+number(lo)+' to '+number(hi)+'. Color limits use the 98th percentile of nonzero absolute values or the full range. Measurements are unchanged.';
      }
      update();
    }
    return {color,legend};
  }
  // Field aliases are for display. Preserve the measured scale and raw export columns.
  function marker(r) {
    return {
      domain: r.domain ?? r.internal_domain,
      gene: r.gene || r.gene_name || r.symbol || r.gene_id || r.feature,
      mean: r.mean_in ?? r.target_mean ?? r.mean_CP10k_in,
      other: r.mean_out ?? r.other_mean ?? r.mean_CP10k_other,
      effect: r.difference ?? r.mean_log_normalized_difference ?? r.log2_ratio_mean_CP10k_plus1,
      detected: r.fraction_detected_in ?? r.detection_frac_in,
    };
  }
  return {number,probability,isProbability,scale,unit,marker};
})();
