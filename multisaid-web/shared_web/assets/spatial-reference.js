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
    if (id === 'mouse:GSE308952:GSM9256713' && r.status === 'discordance')
      return 'All nine comparable neural labels agreed, below the minimum of 20. No other lineage passed all marker and agreement checks.';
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
  function matrixStatus(id) {
    const r = window.STMatrixEvidence?.[id];
    if (!r) return '';
    if (!r.valid) return 'No lineage passed the scSAID RNA model checks for this section.';
    if (!r.dominant) return 'No spot had a sufficiently dominant signal in the scSAID RNA fit.';
    if (!r.compared) return 'The scSAID RNA fit and the recorded labels have no comparable spots.';
    const overlap = r.compared < 20 ? ' Fewer than 20 spots could be compared.' : '';
    return 'The scSAID RNA fit and recorded labels agree on broad lineage at ' +
      number(r.agreed) + ' of ' + number(r.compared) + ' comparable spots (' +
      number(r.units) + ' total).' + overlap +
      ' Grey spots lack a comparable result or disagree. A spot can contain multiple cell types.';
  }
  function layer(id, source, matrixMode = false) {
    const r = matrixMode ? window.STMatrixEvidence?.[id] : record(id);
    const q = window.STScopeData?.[id], cell = source?.layers?.cell;
    if (!r?.packed || !q || !cell || cell.axis || source.referenceMode ||
        source.kind !== 'points' || source.dataset !== id || source.access !== 'public' ||
        source.public_admission !== 'public' || r.axis !== source.axis_key ||
        source.ids?.length !== q.map || cell.codes?.length !== q.map ||
        (r.composition || null) !== (source.composition?.matrix_sha256 || null)) return null;
    const independent = !matrixMode && r.status === 'signature';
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
    const title = matrixMode ? 'Agreement with scSAID RNA fit'
      : independent ? 'scSAID marker signal' : 'Agreement with scSAID markers';
    const view = {title, labels: independent ? labels.map(label => label + ' signal') : labels, codes};
    return {...source, sourceCell:raw, referenceMode:matrixMode ? 'matrix' : r.status,
            layers:{...source.layers, cell:view}, notes:{...source.notes, cell:matrixMode ? matrixStatus(id) : status(id)}};
  }
  const matrix = (id,source) => layer(id,source,true);
  function control(host, id, source, onChange) {
    if (!host || !record(id)) return;
    const inputs = [];
    function option(mode, alternate, description, expected, method, explanation) {
      if (!description) return;
      const message = document.createElement('p');
      message.className = 'st-scope';
      message.textContent = expected && !alternate
        ? 'This reference check does not match the current map version.' : description;
      host.append(message);
      if (!alternate) return;
      const label = document.createElement('label'), toggle = document.createElement('input');
      toggle.type = 'checkbox';
      toggle.className = 'st-' + mode + '-toggle';
      inputs.push(toggle);
      label.append(toggle,document.createTextNode(' Show ' + alternate.layers.cell.title.replace(/^Agreement/, 'agreement')));
      toggle.addEventListener('change',() => {
        for (const other of inputs) if (other !== toggle) other.checked = false;
        onChange(toggle.checked ? alternate : source);
      });
      const details = document.createElement('details'), summary = document.createElement('summary');
      summary.textContent = method;
      const text = document.createElement('p');
      text.textContent = explanation;
      details.append(summary,text);
      host.append(label,details);
      return toggle;
    }
    const alternate = layer(id,source);
    const marker = option('marker', alternate, status(id), record(id).packed, 'How the scSAID check works',
      'The reference uses separate human and mouse studies. Each broad lineage must pass tests on held-out studies. ' +
      'A call needs at least two detected markers and must still lead after removing its strongest marker. ' +
      'Other markers must support the lineage in the same sample after matching sequencing depth. ' +
      (alternate?.referenceMode === 'signature' ? 'This layer shows marker signals only. ' :
        'Only positions where the original label and the marker signal agree at broad lineage level are shown. ') +
      'Unassigned positions lack sufficient evidence for this check. This check does not estimate cell fractions.');
    option('matrix', matrix(id,source), matrixStatus(id), window.STMatrixEvidence?.[id]?.packed,
      'How the RNA comparison works',
      'A second model fits the same spot RNA to scSAID profiles. All lineages compete. A match requires ' +
      'a supported lineage with at least 60% of fitted RNA, a lead of 15 percentage points, ' +
      'and the same broad lineage in the recorded label. Only spots with two comparable results count ' +
      'towards agreement. This descriptive comparison cannot identify individual cells or estimate their proportions.');
    return marker;
  }
  window.STReference = Object.freeze({status,layer,matrix,matrixStatus,control});
})();
