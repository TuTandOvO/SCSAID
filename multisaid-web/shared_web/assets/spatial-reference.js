/* Optional broad signal checks on the public observation axis. Source labels,
   reference weights and derived statistics retain their original meaning. */
(() => {
  'use strict';
  const data = window.STReferenceData;
  if (!data) return;
  const record = id => data.records[id];
  const number = x => x.toLocaleString('en-US');
  const waiting = {
    area: 'These GeoMx areas have no public point-level expression axis for scSAID transfer.',
    pooled: 'The selected scSAID model uses pooled locations. This check cannot assign a pooled label to individual native observations.',
    panel: 'Fewer than three lineages had enough distinct scSAID markers on this panel.',
    challenge: 'No lineage passed the held-out scSAID study check on this panel.',
    few: 'No calibrated lineage had 20 observations with a clear marker lead.',
    markers: 'Additional markers did not confirm a lineage across enough depth-matched observations.',
    discordance: 'Too few labels agreed with the scSAID signal to show a corroborated lineage.'
  };
  function status(id) {
    const r = record(id), scope = window.STScopeData?.[id];
    if (!r || !scope) return '';
    if (r.limitedOverlap) return 'Fewer than 20 original labels were available for comparison in each qualifying lineage.';
    if (waiting[r.status]) return waiting[r.status];
    const count = r.counts.reduce((a,b) => a+b,0);
    const total = number(count) + ' of ' + number(scope.map) + ' map positions';
    const result = r.status === 'signature'
      ? 'A dominant scSAID marker signal was detected at ' + total + '. Original labels remain unresolved.'
      : 'A broad scSAID marker signal agrees with the original label at ' + total + '.';
    const note = scope.doublets ? ' Tissue doublets are excluded.' :
      scope.platform === 'Visium' ? ' A spot can contain multiple cell types.' : '';
    return result + note;
  }
  function layer(id, source) {
    const r = record(id), q = window.STScopeData?.[id], cell = source?.layers?.cell;
    if (!r?.packed || !q || !cell || cell.axis || source.referenceMode ||
        source.kind !== 'points' || source.dataset !== id || source.access !== 'public' ||
        source.public_admission !== 'public' || r.axis !== source.axis_key ||
        source.ids?.length !== q.map || cell.codes?.length !== q.map ||
        (r.composition || null) !== (source.composition?.matrix_sha256 || null)) return null;
    const independent = r.status === 'signature';
    const flags = atob(r.packed);
    if (flags.length !== Math.ceil(q.map / (independent ? 2 : 8))) return null;
    const codes = new Array(q.map), totals = data.classes.map(() => 0);
    const labels = data.classes.filter((name,i) => r.counts[i] > 0);
    const nameIndex = data.classes.map(name => labels.indexOf(name));
    const raw = source.sourceCell || cell;
    const lookup = raw.labels.map(name => {
      const canonical = window.STScope.standard(id,name);
      return data.classes.indexOf(data.lineage[canonical]);
    });
    for (let i=0; i<q.map; ++i) {
      codes[i] = -1;
      let index;
      if (independent) {
        index = ((flags.charCodeAt(i >> 1) >> (4*(i%2))) & 15) - 1;
        if (index === -1) continue;
      } else {
        if (!(flags.charCodeAt(i >> 3) & (1 << (i%8)))) continue;
        // A bit can only retain the current public lineage. It cannot add a
        // source label or change a disagreement to a positive assignment.
        index = lookup[raw.codes[i]];
      }
      if (!Number.isInteger(index) || index<0 || nameIndex[index] == null || nameIndex[index]<0) return null;
      ++totals[index];
      codes[i] = nameIndex[index];
    }
    if (totals.some((n,i) => n !== r.counts[i])) return null;
    const title = independent ? 'scSAID marker signal' : 'Agreement with scSAID markers';
    const view = {title, labels: independent ? labels.map(label => label + ' signal') : labels, codes};
    return {...source, sourceCell:raw, referenceMode:r.status,
            layers:{...source.layers, cell:view}, notes:{...source.notes, cell:status(id)}};
  }
  function control(host, id, source, onChange) {
    if (!host || !record(id)) return;
    const message = document.createElement('p');
    message.className = 'st-scope';
    message.textContent = status(id);
    host.append(message);
    const alternate = layer(id,source);
    if (!alternate) {
      if (record(id).packed) message.textContent = 'The reference check does not match this map version. Showing the original labels.';
      return;
    }
    const label = document.createElement('label'), toggle = document.createElement('input');
    toggle.type = 'checkbox';
    label.append(toggle,document.createTextNode(' Show ' + alternate.layers.cell.title));
    toggle.addEventListener('change',()=>onChange(toggle.checked ? alternate : source));
    const details = document.createElement('details'), summary = document.createElement('summary');
    summary.textContent = 'How the scSAID check works';
    const text = document.createElement('p');
    const independent = alternate.referenceMode === 'signature';
    text.textContent = 'The reference uses separate human and mouse studies. Each broad lineage must pass tests on held-out studies. ' +
      'A call needs at least two detected markers and must still lead after removing its strongest marker. ' +
      'Other markers must support the lineage in the same sample after matching sequencing depth. ' +
      (independent ? 'This layer shows marker signals only. ' :
        'Only positions where the original label and the marker signal agree at broad lineage level are shown. ') +
      'Unassigned positions lack sufficient evidence for this check. This check does not estimate cell fractions.';
    details.append(summary,text);
    host.append(label,details);
    return toggle;
  }
  window.STReference = Object.freeze({status,layer,control});
})();
