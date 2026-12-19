/* One set of unit-aware descriptions for the public index and its readers.
   The release builder also calls describe() to publish the same denominators. */
(() => {
  'use strict';
  const revision = 'st-scope-20261218-v1';
  const n = x => x == null ? 'not available' : x.toLocaleString('en-US');
  const svgSeparate = s => s && s.svg != null &&
    (s.svgOverlap !== s.svg || s.svgOverlap !== s.expression);
  const unit = s => s.grid ? '32 µm grids' : s.platform === 'Visium' ? 'spots' :
    s.platform === 'Stereo-seq' ? 'cell bins' : 'cells';
  const native = s => s.grid ? '8 µm bins' : unit(s);
  function describe(s) {
    const q = {}, area = s.expression == null, u = unit(s), v = native(s);
    const tissue = s.study === 'GSE314158', ssc = s.study === 'GSE312129';
    const mer = s.doublets != null;
    const qc = area ? n(s.map) + ' areas (AOIs). No point coordinates.' :
      n(s.expression) + ' measured ' + v + ' of ' + n(s.map) + ' map positions.';
    const mask = area ? '' : mer ? ' Excludes ' + n(s.outside) + ' outside tissue and ' +
      n(s.doublets) + ' tissue doublets from expression.' :
      tissue ? ' Skin only, after author QC. The inventory includes other tissues.' :
      s.study === 'GSE289263' ? ' Recovered host panel. Strict sensitivity subset: ' + n(s.strict) + ' cells.' :
      ssc ? ' Stain coverage ≥50% and positive counts.' :
      s.expression < s.source ? ' Uses the retained tissue mask.' : '';
    q.QC = 'Inventory: ' + n(s.source) + '. Reviewed object: ' + n(s.current) + '. ' + qc + mask;
    q.Normalization = q.QC;
    const reg = n(s.map) + (area ? ' AOIs.' : ' mapped ' + v + '.') +
      (mer ? ' Includes ' + n(s.doublets) + ' tissue doublets excluded from the expression viewer.' : '');
    q['Region Explorer'] = reg;
    q['Cross-study Comparison'] = 'Source gene summaries use ' + reg;
    q['Region Comparison'] = area ? reg : 'Domain summaries use ' + n(s.domain) +
      ' assigned positions. Custom regions use the selected observations with measurements.' +
      (mer ? ' Domain summaries include tissue doublets.' : '');
    if (area) return q;
    q['Spatial Expression'] = qc + mask;
    const svg = n(s.svg) + ' ' + v + ' tested across ' + n(s.svgTested) + ' genes.' +
      (svgSeparate(s) ? ' ' + n(s.svgOverlap) + ' shared with the current expression map (' +
       n(s.expression) + '). ' + (ssc ? 'Tissue spots with ≥500 counts and ≥200 genes.' :
       'Cells with ≥20 counts and ≥5 genes.') : '');
    q.SVG = svg + (s.svgSensitivity == null ? '' :
      ' Mask sensitivity: rank correlation ' + s.svgSensitivity.toFixed(3) + ', ' +
      n(s.svgCommonTop) + '/50 shared top genes. This is a within-sample check.');
    q['GO Enrichment'] = n(s.svgSelected) + ' selected genes from ' + n(s.svgTested) +
      ' tested on ' + n(s.svg) + ' ' + v + '. Each ontology uses eligible annotated genes. Table filters do not change GO.';
    q['Spatially Variable Pathways'] = n(s.pathway) + ' ' + v + ' on the expression mask.' +
      (svgSeparate(s) ? ' SVG uses a different QC mask.' : '');
    q['Spatial Domains'] = n(s.domain) + ' of ' + n(s.map) + ' ' + v + ' assigned.' +
      (s.domain < s.map ? ' ' + n(s.map - s.domain) + ' unassigned.' : '') +
      (mer ? ' Includes ' + n(s.doublets) + ' tissue doublets.' : '');
    q['Cluster Markers'] = 'Ranking input: ' + n(s.rank) + '. Dot plot: ' + n(s.domain) +
      ' assigned ' + v + '.' + (s.rankOnly ? ' ' + n(s.rankOnly) + ' ranking positions are outside this map.' : '');
    const cell = s.grid ? n(s.grid) + ' pooled 32 µm grids from ' + n(s.gridSource) + ' contributing bins. Native domains use ' + n(s.map) + ' 8 µm bins.' :
      n(s.cell) + ' of ' + n(s.map) + ' mapped ' + v + ' have a recorded label.' +
      (s.cellSource !== s.cell ? ' Source table: ' + n(s.cellSource) + '.' : '');
    q['Cell-type Mapping'] = cell + (s.unresolved ? ' Unresolved: ' + n(s.unresolved) + '.' : '') +
      (s.unknown ? ' Unknown: ' + n(s.unknown) + '.' : '') +
      (s.lowConfidence ? ' Low confidence: ' + n(s.lowConfidence) + ', including ' + n(s.lowNamed) +
       ' named top predictions. Confidence and label categories can overlap.' : '') +
      (s.study === 'GSE308952' ? ' Labels cover only the nerve-bundle ROI.' :
       s.study === 'GSE312932' ? ' Requires ≥100 transcripts. Unresolved cells are not typed graph nodes.' :
       tissue ? ' Only marker-classified QC skin cells are labelled.' : '');
    if (s.abundance != null) {
      const pool = s.abundanceUnit === 'connected_visium_pool';
      q.Deconvolution = (s.abundanceStatus === 'author_5th_percentile' ? 'Author 5th percentile. ' : '') + n(s.abundance) + ' supported ' + (pool ? 'local pools' : u) +
        ' across methods.' + (pool ? ' Covers ' + n(s.abundanceNative) + ' native spots.' : '') +
        (ssc ? ' The fit used ' + n(s.abundanceSource) + ' historical spots.' : '') +
        ' Support varies by method and lineage. RNA abundance is not a cell fraction.';
    } else if (s.abundanceStatus === 'exploratory_fits_only') {
      q.Deconvolution = 'Exploratory fit only. No supported abundance map.';
    } else if (s.study === 'GSE333479') q.Deconvolution = 'Six author scores per cell bin. Not a calibrated cell fraction.';
    const frozen = s.study === 'GSE312932', host = s.study === 'GSE289263';
    if (s.niche != null) q['Niche Discovery'] = n(s.nicheMap) + ' mapped ' + u + ' with niche assignments.' +
      (mer ? ' Author table: ' + n(s.niche) + ' cells before tissue filtering. The map retains doublets.' :
       host ? ' Centers may be untyped if at least three neighbors are labelled.' :
       frozen ? ' Uses the original graph, unlike the revised neighborhood analysis.' :
       ssc ? ' Requires complete posterior medians and at least two neighbors.' : '');
    const network = (eligible, end, edges) => n(eligible) + ' eligible ' + u + ', ' + n(end) +
      ' with neighbors, ' + n(edges) + ' undirected edges.';
    q['Neighborhood Enrichment'] = network(s.nb,s.nbEndpoints,s.nbEdges) +
      (frozen ? ' QC before graph construction. ' + n(s.sharedEdges) + ' edges shared with the original graph.' :
       ssc ? ' Both ends require complete posterior medians.' : tissue ? ' Within-field edges only.' : '');
    q['Spatial CCI'] = network(s.cci,s.cciEndpoints,s.cciEdges) +
      (s.graph > s.cci ? ' Source table: ' + n(s.graph) + ' rows.' : '') +
      (frozen ? ' Original graph, before the neighborhood revision.' : '') +
      (host || ssc ? ' Type-independent screen.' : '') + ' Scores use the relevant directed pairs only.' +
      (s.cciStatus === 'screened_zero' ? ' No pairs passed the screen. This does not exclude communication.' : '');
    if (s.gradient != null) q['Spatial Gradients'] = n(s.gradientShown) + ' of ' + n(s.gradient) +
      ' positions on the gradient axis contribute to supported bins.' +
      (tissue ? ' Only five connected components contribute.' : '') +
      (s.gradientType === 'author_compartment' ? ' Restricted to the epidermal–dermal interface band.' :
       s.gradientType === 'component_axes' ? ' Each connected component has its own axis.' : '');
    return q;
  }
  const titles = {
    'svg-go': ['SVG','GO Enrichment'], pathways:['Spatially Variable Pathways'],
    domains:['Spatial Domains','Cluster Markers'], niches:['Niche Discovery'],
    'cell-distribution':['Cell-type Mapping','Deconvolution'], neighborhood:['Neighborhood Enrichment'],
    cci:['Spatial CCI'], gradients:['Spatial Gradients'], 'roi-selection':['Region Explorer'],
    'region-comparison':['Region Comparison']
  };
  function apply(meta) {
    const s = window.STScopeData[meta.dataset];
    if (!s || meta.version !== 'st_scientific_review_20261202_01' ||
        (meta.scope_revision && meta.scope_revision !== revision)) throw Error('The QC reference has changed. Reload the page.');
    const notes = describe(s);
    for (const f of meta.features) {
      if (meta.composition && f.feature_version === meta.composition.revision) continue;
      if (notes[f.feature] && f.has_usable_result === '1') f.analysis_denominator = notes[f.feature];
      else if (f.has_usable_result === '0' && f.feature !== 'DEG') f.analysis_denominator = '';
    }
    return meta;
  }
  // Only transform the discrete cell layer. Composition weights, uncertainty,
  // graph edges and assay-specific results retain their original axes and units.
  const quality = id => window.STQuality?.records?.[id];
  function standard(id, raw) {
    if (raw == null || raw === '') return raw;
    const study = window.STScopeData?.[id]?.study;
    const map = window.STQuality?.names?.[study];
    if (!map) return raw;
    return Object.prototype.hasOwnProperty.call(map, raw) ? map[raw] : 'Unmapped';
  }
  // A source column can identify a subtype, model term or marker group.
  // Show an exact reviewed alias without merging distinct estimates or
  // changing the key used to retrieve a series.
  function displayName(id, raw) {
    const name = standard(id, raw);
    return name === raw || name === 'Unmapped' ? raw : name + ' (' + raw + ')';
  }
  // Reference provenance is independent of name standardization and marker agreement.
  const annotationSources = Object.freeze({
    scsaid: 'scSAID reference',
    study: 'Study annotations',
    other: 'Other models',
    unresolved: 'No accepted lineage',
    area: 'Areas only',
  });
  function annotationSource(id) {
    switch (quality(id)?.method) {
      case 'legacy_comparable': case 'candidate_mouse': case 'corrected_centroids': case 'broad':
        return 'scsaid';
      case 'merfish': case 'ganier_cell2location': case 'stereo_six': case 'stereo_manual':
        return 'study';
      case 'candidate_human': case 'archived': case 'xenium': case 'cosmx':
      case 'cell2location_prior10': case 'host':
        return 'other';
      case 'none': return 'unresolved';
      case 'area': return 'area';
      default: return '';
    }
  }
  function qualification(id) {
    const q = quality(id);
    if (!q) return '';
    const source = window.STQuality.methods[q.method];
    if (q.method === 'area' || q.method === 'none') return source;
    const caution = {
      stereo_six: ' The scSAID fit was sensitive to marker selection. The author labels are retained.',
      stereo_manual: ' The scSAID fit was sensitive to marker selection. Only the authors’ annotated regions have source labels.',
      merfish: ' Most measured cells across this study had a weak fit to the full scSAID reference. The marker check tests broad lineages separately.',
      ganier_cell2location: ' Marker agreement cannot reproduce the original abundance estimates for mixed spots.',
      cell2location_prior10: ' Marker agreement cannot reproduce the original abundance estimates for mixed spots.',
      archived: ' The marker check supports broad groups only and cannot validate every subtype.',
      xenium: ' Broad marker agreement cannot establish subtype identity on this targeted panel.',
      cosmx: ' Skin groups use the measured panel. Marker agreement covers only supported broad lineages.',
      host: ' Only host transcripts are available for the reference check.',
    }[q.method] || '';
    const missing = q.unmapped?.map(name => name + ' (' +
      window.STQuality.unmapped[window.STScopeData[id].study][name] + ')');
    return source + caution + ' ' + n(q.mapped) + ' of ' + n(q.units) +
      ' units have a scSAID name at cell type or lineage level.' +
      (q.unresolved ? ' ' + n(q.unresolved) + ' unresolved or unassigned.' : '') +
      (missing?.length ? ' Unmapped ' + n(q.units - q.mapped - q.unresolved) + ' units. ' + missing.join(', ') + '.' : '');
  }
  function physical(id) {
    const q = quality(id);
    if (!q) return '';
    const scale = window.STQuality.scales[q.scale];
    const screen = q.grid || q.native;
    if (!screen) return scale;
    const [units, genes, signal, flagged] = screen;
    const size = q.medianArea ? ' Median area ' + n(q.medianArea) + ' µm².' :
      q.diameter ? ' ROI diameter ' + n(q.diameter) + ' µm.' : '';
    const unit = q.grid ? 'occupied 50 × 50 µm squares' : q.scale === 'spot' ? 'spots' : 'areas';
    const readout = q.scale === 'area_q3' ?
      n(genes) + ' targets above the negative control and ' + n(signal) + ' total Q3 signal' :
      q.scale === 'area_filtered' ?
        n(genes) + ' study-reported gene detections and ' + n(signal) + ' retained target counts' :
        q.scale === 'area' ?
          n(genes) + ' nonzero targets and ' + n(signal) + ' probe counts' :
          n(genes) + ' detected genes and ' + n(signal) + ' counts';
    return scale + size + ' Medians across ' + n(units) + ' ' + unit + ' were ' + readout + '. ' +
      n(flagged) + ' fell outside this dataset’s 1st–99th percentiles for either metric. All were retained.';
  }
  function annotate(id, data) {
    const cell = data?.layers?.cell;
    if (!cell || data.kind === 'areas' || data.sourceCell || !quality(id) ||
        (data.dataset && data.dataset !== id) || !Array.isArray(cell.labels) ||
        !cell.labels.length || !Array.isArray(cell.codes)) return data;
    const labels = [];
    const indices = cell.labels.map(raw => {
      const value = standard(id,raw);
      const index = labels.indexOf(value);
      return index === -1 ? labels.push(value) - 1 : index;
    });
    const codes = cell.codes.map(i => {
      if (!Number.isInteger(i) || i < -1 || i >= indices.length) throw Error('Invalid source cell annotation.');
      return i === -1 ? i : indices[i];
    });
    const layer = {...cell, labels, codes};
    const note = [data.notes?.cell, qualification(id)].filter(Boolean).join(' ');
    return {...data, sourceCell:cell, layers:{...data.layers, cell:layer}, notes:{...data.notes, cell:note}};
  }
  window.STScope = Object.freeze({revision,describe,apply,svgSeparate,standard,displayName,annotationSource,annotationSources,qualification,physical,annotate});
  if (typeof document === 'undefined') return;
  const clear = () => document.querySelectorAll('[data-st-coverage]').forEach(el => el.remove());
  document.addEventListener('st:review-changing',clear);
  document.addEventListener('st:review-ready',({detail:{meta}}) => queueMicrotask(() => {
    clear();
    for (const [id, features] of Object.entries(titles)) {
      const header = document.querySelector('#' + id + ' > h2');
      if (!header) continue;
      const list = features.map(name => meta.features.find(f => f.feature === name))
        .filter(f => f?.has_usable_result === '1' && f.analysis_denominator);
      if (!list.length) continue;
      const message = document.createElement('p');
      message.className = 'st-scope';
      message.dataset.stCoverage = meta.dataset;
      message.textContent = list.map(f=>f.analysis_denominator).join(' ');
      header.after(message);
    }
  }));
})();
