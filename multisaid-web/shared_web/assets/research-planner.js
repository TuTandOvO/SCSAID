/* Local research planner. Retrieve from the same public catalogs as the browsers.
 * No prompt or transcript is submitted. Network requests contain only catalog
 * names, selected record IDs and, for measurement checks, feature identifiers.
 */
(() => {
  'use strict';
  const names = {
    spatial: 'ST', accessibility: 'ATAC-seq', chromatin: 'Histone ChIP/CUT',
    methylation: 'WGBS', mirna: 'microRNA', scrna: 'scRNA-seq',
  };
  const topics = {
    expression: 'Gene Expression', molecular: 'Molecular Patterns',
    architecture: 'Tissue Architecture', microenvironment: 'Cellular Microenvironment',
    interactions: 'Spatial Interactions',
  };
  const panels = {
    expression: ['details', 'spatial-map', 'Spatial Expression', 'Inspect the map and expression units. Separate unmeasured features from measured zeros.'],
    architecture: ['architecture', 'domains', 'Spatial Domains', 'Match marker profiles and location rather than domain numbers. Dot area encodes detection and color encodes mean expression.'],
    microenvironment: ['architecture', 'cell-distribution', 'Cell-type Mapping', 'Check reference annotations, proportions and unassigned coverage. Spot mixtures are not cell counts.'],
    niche: ['architecture', 'niches', 'Niche Discovery', 'Compare niche composition. Numeric labels are local to each dataset.'],
    deconvolution: ['architecture', 'cell-distribution', 'Deconvolution', 'Inspect the reference and cell mixtures. Do not equate inferred proportions with measured cell counts.'],
    molecular: ['molecular', 'svg-go', 'SVG', 'Inspect the SVG ranking, then check the term background and adjusted P values. Spatial variability is distinct from differential expression.'],
    pathways: ['molecular', 'pathways', 'Spatially Variable Pathways', 'Compare gene-set coverage and scoring methods before interpreting spatial scores.'],
    interactions: ['interactions', 'neighborhood', 'Neighborhood Enrichment', 'Check the neighbor definition and units. Co-location alone cannot establish signaling.'],
    cci: ['interactions', 'cci', 'Spatial CCI', 'Inspect sender, receiver and ligand–receptor support. These are interaction hypotheses.'],
    gradients: ['interactions', 'gradients', 'Spatial Gradients', 'Check the reference origin and distance scale. A gradient is not a time course.'],
    differential: ['molecular', 'deg', 'DEG', 'Verify contrast direction, biological replicates and FDR. Descriptive effects do not support significance tests.'],
    roi: ['regions', 'roi-selection', 'Region Explorer', 'Define regions, check observation counts, then export the selection. Regions from one donor are not independent donors.'],
    qc: ['details', 'metadata-qc', 'QC', 'Check the measurement unit, platform, retained observations and experimental design.'],
  };
  const group = {niche:'microenvironment', deconvolution:'microenvironment', pathways:'molecular',
    cci:'interactions', gradients:'interactions', enrichment:'molecular'};
  const short = (s, n = 100) => String(s ?? '').trim().slice(0, n);
  const lower = s => short(s, 2500).toLowerCase();
  const uniq = a => [...new Set(a.filter(Boolean))];
  const lookup = (rows, key) => new Map((rows || []).map(x => [x[key], x]));
  const route = (path, params = {}, section = '') => {
    const q = new URLSearchParams();
    for (const [key,value] of Object.entries(params)) {
      for (const v of [].concat(value)) if (v != null && v !== '') q.append(key, String(v));
    }
    return path + (q.size ? '?' + q : '') + (section ? '#' + section : '');
  };
  const cache = new Map();
  function request(path, raw = false) {
    if (!cache.has(path)) {
      if (cache.size >= 48) cache.delete(cache.keys().next().value);
      const task = fetch(path, {signal:AbortSignal.timeout(9000), mode:'same-origin', referrerPolicy:'no-referrer'})
        .then(r => {
          if (!r.ok) throw Error('Catalog unavailable');
          return raw ? r.text() : r.json();
        }).catch(() => {
          cache.delete(path);
          return null;
        });
      cache.set(path, task);
    }
    return cache.get(path);
  }
  const stApi = (view, params = {}) => request(route('/api/review/spatial/analysis', {view,...params}));
  async function annotations() {
    if (window.SpatialPublicMetadata) return window.SpatialPublicMetadata;
    // This existing asset is a generated JSON object in a JS wrapper. Never
    // execute downloaded text. The review metadata remains an independent fallback.
    const source = await request('/assets/spatial-overview-metadata.js', true);
    const json = source?.match(/window\.SpatialPublicMetadata\s*=\s*Object\.freeze\((\{[\s\S]*?\n\})\);/)?.[1];
    // The generated JS may have a final trailing comma after the last row.
    try { return json && JSON.parse(json.replace(/,\s*\}$/, '}')); } catch { return null; }
  }
  async function catalog() {
    const data=await request('/data/assay-supplement/20261215-v3/search.json');
    return data?.records && window.MultiSAIDSearchRecords ?
      {...data,records:window.MultiSAIDSearchRecords(data.records)} : data;
  }
  const matrix = () => request('/api/review/mirna/analysis?view=catalog');
  const indexType = {extra:'accessibility',registry:'mirna'};
  async function inventory(keys) {
    const want = key => keys.includes(key);
    const [base, human, mouse] = await Promise.all([
      catalog(), ...['human','mouse'].map(s => want('scrna') && request('/datasets?species=' + s)),
    ]);
    const all = (base?.records || []).map(r => ({...r, module:indexType[r.type] || r.type}));
    for (const [species, rows] of [['human',human],['mouse',mouse]]) {
      for (const r of rows || []) all.push({
        id:r.said, module:'scrna', type:'scrna', study:r.gse, species, aliases:[r.gsm],
        title:r.gsm, condition:r.condition, tissue:r.tissue,
      });
    }
    return {all, incomplete:!base?.records || (want('scrna') && (!human || !mouse))};
  }
  async function decorate(rows, module) {
    const list = rows.filter(r => r.module === module);
    if (module === 'spatial') {
      const [meta, review, points, source] = await Promise.all([
        stApi('review-metadata'), stApi('review-index'), stApi('overview-index'), annotations(),
      ]);
      const info = lookup(meta?.datasets, 'dataset_id');
      const index = lookup(review?.samples, 'id');
      const axes = lookup(points?.objects, 'dataset');
      for (const r of list) {
        const a = source?.[r.id];
        const m = info.get(r.id);
        const current = index.get(r.id);
        Object.assign(r, {
          species:r.id.split(':')[0], condition:a?.[1] || m?.condition, tissue:a?.[2] || m?.tissue,
          extra:a?.[3] || m?.anatomic_site, platform:current?.platform, available:current?.available,
          axis:axes.get(r.id)?.kind, scope:current?.differential_scope,
        });
      }
      return !index.size || !axes.size || (!source && !info.size);
    }
    if (module === 'mirna') {
      const m = await matrix();
      const studies = lookup(m?.studies, 'study');
      for (const r of list) {
        const study = studies.get(r.study);
        r.species = study?.species;
        r.condition = study?.domain;
        r.extra = study?.study_title;
        r.models = m?.contrasts?.filter(c => c.study === r.study);
      }
      return !studies.size;
    }
    if (module === 'scrna') return false;
    const paths = {accessibility:'atac-studies', methylation:'wgbs-studies', chromatin:'chip-evidence/catalog'};
    const meta = await request('/assets/' + paths[module] + '.json');
    for (const r of list) {
      const m = meta?.samples?.[r.id] || meta?.experiments?.[r.id];
      const build = m?.assembly || r.description.match(/GRCh38|GRCm3[89]|mm10/)?.[0];
      r.species = m?.species || r.id.match(/^(human|mouse):/)?.[1] ||
        (build === 'GRCh38' ? 'human' : build ? 'mouse' : '');
      r.build = build || (r.study === 'GSE312129' ? 'GRCh38' : '');
      r.tissue = m?.tissue || m?.tissues?.join(' ');
      r.condition = m?.condition || m?.conditions?.join(' ');
      r.extra = [m?.title, m?.titles?.join(' '), meta?.studies?.[r.study]?.title].join(' ');
    }
    return !meta;
  }

  // Expand site vocabulary before scoring. Keep the unmodified accession for exact
  // lookup. Search terms are matched to data annotations, never to gene expression.
  const expand = value => lower(value)
    .replace(/\b(?:psoriatic skin|pso)\b|银屑病/g,' psoriasis ')
    .replace(/\b(?:ssc|scleroderma)\b|系统性硬化/g,' systemic sclerosis ')
    .replace(/\b(?:bcc|mbcc)\b|基底细胞癌/g,' basal cell carcinoma ')
    .replace(/\bc?scc\b|鳞状细胞癌/g,' squamous cell carcinoma ')
    .replace(/\b(?:eczema|ad)\b|特应性皮炎/g,' atopic dermatitis ')
    .replace(/脱发/g,' alopecia ').replace(/黑色素瘤/g,' melanoma ')
    .replace(/瘢痕疙瘩/g,' keloid ').replace(/银屑/g,' psoriasis ')
    .replace(/健康|正常|\bnormal\b/g,' healthy ').replace(/创伤|伤口/g,' wound ')
    .replace(/纤维化/g,' fibrosis ').replace(/毛囊/g,' hair follicle ')
    .replace(/肿瘤|\btumour\b/g,' tumor ').replace(/发育/g,' development ')
    .replace(/[_.]/g, ' ').replace(/non[- ]lesional/g,' uninvolved ');
  const tokens = text => expand(text).match(/[a-z0-9]+/g) || [];
  const features = /(visium|xenium|merfish|geomx|stereo-seq|cosmx|h[23][a-z]\d+(?:me[123]|ac)?)/ig;
  const conditions = /\b(?:psoriasis|psoriatic arthritis|systemic sclerosis|lichen planus|atopic dermatitis|basal cell carcinoma|squamous cell carcinoma|alopecia(?: areata)?|hair follicle|keloid|lupus|acne|melanoma|eczema|nevus|leprosy|fibrosis|wound|healthy|tumor|uninvolved|lesional|anagen|fibroblasts?|keratinocytes?|epidermis|dermis|scalp|forearm|back skin|dorsal skin|whole skin|lower leg|face|temple|development)\b/g;
  const words = query => uniq([...(expand(query).match(conditions) || []), ...(lower(query).match(features) || [])]);
  function rank(rows, focus, feature) {
    // BM25 with a field bonus for direct phenotype matches and a small coverage
    // prior. A large study should not dominate the results by adding more rows.
    const terms = uniq(focus.flatMap(tokens));
    const df = new Map(terms.map(t => [t,0]));
    const docs = rows.map(r => {
      const labels = [r.condition,r.tissue,r.platform,r.title].join(' ');
      const doc = tokens([labels,r.extra,r.description].join(' '));
      const count = new Map();
      for (const t of doc) if (df.has(t)) count.set(t, (count.get(t) || 0) + 1);
      for (const t of count.keys()) df.set(t, df.get(t)+1);
      return {r, labels:expand(labels), count, n:doc.length};
    });
    const avg = docs.reduce((s,d) => s+d.n,0) / docs.length || 1;
    return docs.map(({r,labels,count,n}) => {
      let score = 0;
      for (const [word,tf] of count) {
        const idf = Math.log(1 + (docs.length - df.get(word) + 0.5) / (df.get(word) + 0.5));
        score += idf * tf * 2.2 / (tf + 1.2 * (0.25 + 0.75*n/avg));
      }
      const direct = focus.filter(s => labels.includes(s)).length;
      const matched = focus.filter(s => tokens(s).every(w => count.has(w)));
      const covered = r.available?.includes(feature) || r.models?.length;
      return {...r, score:score + direct*6 + matched.length*4 + (covered ? 1 : 0) +
        (r.models?.some(m => m.level === 'Limited inference') ? 0.4 : 0) +
        (r.axis === 'points' ? 0.3 : 0), matched};
    }).sort((a,b) => b.score-a.score);
  }

  const modules = {
    scrna:/\b(?:scrna|snrna|single[- ]cells?\b|single[- ]cell rna|single[- ]cell transcriptom\w*|single[- ]nucleus rna|featureplot|said\d+)\b|单细胞转录组/i,
    spatial:/\b(?:st|spatial(?:ly)?|visium|xenium|merfish|geomx|cosmx|svg|svgs|domains?|niches?|slides?|roi)\b|空间|结构域/i,
    accessibility:/\b(?:[a-z]*atac|accessibility|open chromatin|chromvar|cicero|motifs?|footprint\w*)\b|开放性|可及性/i,
    chromatin:/\b(?:histones?|chip|cut[ &+-]*(?:and )?(?:tag|run)|h[23][a-z]\d+\w+|chromhmm)\b|组蛋白/i,
    methylation:/\b(?:wgbs|(?:hyper|hypo)?methylat\w*|cpgs?|bisulfite|dmrs?)\b|甲基化/i,
    mirna:/\b(?:mirnas?|micro[- ]?rnas?|small rna|mir-\d+\w*|mimat\d+)\b|小[分子]*RNA/i,
  };
  const analyses = [
    ['differential',/\b(?:differential\w*|deg[s]?|de|contrasts?|volcano|fold change)\b|差异/i],
    ['dmr',/\bdmrs?\b/i], ['motif',/\bmotifs?|footprint\w*|chromvar\b/i],
    ['tss',/\btss\b|transcription start|promoters?/i], ['roi',/\broi\b|region of interest|圈选/i],
    ['gradients',/gradient|梯度/i], ['cci',/\bcci\b|ligand|communication|通讯/i],
    ['interactions',/neighbor|neighbour|interaction|互作/i], ['deconvolution',/deconvol|解卷积/i],
    ['niche',/niche|生态位/i], ['microenvironment',/microenvironment|cell[- ]type|cell composition|细胞类型|微环境/i],
    ['architecture',/architecture|domain|组织结构|结构域/i], ['pathways',/pathways?|通路/i],
    ['molecular',/\bsvgs?\b|variable genes|molecular patterns|空间变异/i],
    ['enrichment',/\b(?:go|kegg|enrichment)\b|富集/i], ['target',/targets?|靶基因/i],
    ['qc',/\bqc\b|quality|coverage|质控/i], ['expression',/express\w*|signals?|表达/i],
  ];
  const accession = /\b(?:GSM\d+|GSE\d+|E-MTAB-\d+|S-BIAD\d+|SAID\d+)\b/ig;
  const identifier = /^[a-z][a-z0-9.-]{1,39}$/i;
  const ignore = new Set(('ST DE DEG DEGS GO QC DNA RNA SCI GEO ID FDR ROI UMAP SVG SVGS TSS WGBS ATAC CHIP CUT TAG RUN ' +
    'CCI PCA SEQ TSSS DMR DMRS KEGG GSEA GEO SAID CO CPM TPM FPKM UMI GSM GSE SSC SCT PSO BCC SCC SLE AD TF TFs HD ' +
    'BMI CSS HLA mRNA microRNA miRNA miRNAs SCRNA API SHOW ALL AND OR IN OF ON FOR NOT IS IT NO VS HOW WHY ONLY MY NEW ' +
    'CAN WHAT ARE THE ANY WHICH FROM TO WITH COMPARE THIS THAT SAME NEXT STEP STUDY MOUSE HUMAN GENE GENES GIVE ME AS DO ' +
    'MM10 MM39 GRCH38 GRCM38 GRCM39 HG38 MERFISH VISIUM XENIUM GEOMX COSMX CPG CPGS DLE GSMs').toUpperCase().split(' '));
  const safeGene = word => !!word && identifier.test(word) && !ignore.has(word.toUpperCase()) &&
    !/^(?:GSE|GSM|SAID|MIMAT|SSC|chr|H[23][a-z]|A[A-Z]?AC)\d|^(?:mmu-|hsa-)?mi[rR]-|^S-BIAD/i.test(word);
  function geneNames(text) {
    const plain = text.replace(accession,' ').replace(/\b(?:mmu-|hsa-)?(?:miR|let)-\d+[\w-]*/ig,' ')
      .replace(/\b\S*[_:]\S+/g,' ');
    return uniq((plain.match(/\b[a-z][a-z0-9.-]{1,39}\b/gi) || []).filter(w =>
      safeGene(w) && (/^[A-Z][A-Z0-9.-]+$/.test(w) || /^[a-z]{2,8}\d{1,6}[a-z0-9.-]*$/i.test(w) ||
        /^(?:egfr|tnf|vegfa|tp53|foxp3|il1b|vimentin|vim|cdh1|col1a1|actb|gapdh|sox9|lyz|fn1|jak|stat|tgfb|cdkn|ifng)$/i.test(w)))
      .map(w => w === w.toLowerCase() ? w.toUpperCase() : w)).slice(0,12);
  }
  function values(question, context, previous) {
    const intent = context.intent || {};
    const old = previous?.memory || {};
    const q = short(question, 1500);
    const features = words(q);
    const ids = uniq((q.match(accession) || []).map(x => x.toUpperCase()));
    const asked = Object.keys(modules).filter(k => modules[k].test(q));
    const explicit = analyses.find(([,re]) => re.test(q))?.[0];
    const regulated = /regulatory explorer|regulatory network|regulation|调控网络/i.test(q);
    const priority = /prioriti[zs]|target ranking|靶点优先/i.test(q);
    const linked = /cross[- ]?omics?|across (?:assays|modalities|omics)|multi[- ]?omics?|(?:link|integrate|combine).*\b(?:expression|chromatin)\b.*(?:methylation|accessibility|chromatin)|跨组学|联合分析/i.test(q);
    const compare = /compar(?:e|i\w*)|side[- ]by[- ]side|across stud|cross[- ]?stud|between stud|vs\.?\b|versus|比较|对比|跨研究/i.test(q);
    const current = /\b(?:this|here|current|selected|these|on screen)\b|当前|这个|这些/i.test(q);
    const single = /single study|one sample|only this|just this|individual|仅当前|单样本/i.test(q);
    const species = /\b(mouse|mice|murine|mm10|mm39|mmu)\b|小鼠/i.test(q) ? 'mouse' :
      /\b(human|hg38|grch38|hsa)\b|人类|人源/i.test(q) ? 'human' : '';
    const newFocus = features.length && !current;
    const newModule = asked.length && !asked.includes(old.module || (context.module === 'cross-study' ? 'spatial' : context.module));
    const anchor = current || !old.module || newModule;
    const here = context.module === 'cross-study' ? 'spatial' : context.module;
    const base = (anchor ? here : old.module) || here;
    let module = asked[0] || (current && here) || (newFocus && intent.module) || base || intent.module;
    if (!asked.length && !current && !ids.length) {
      if (intent.module && Object.hasOwn(names, intent.module) &&
        ['microenvironment','molecular','architecture','interactions','roi'].includes(explicit)) module = intent.module;
      if (explicit === 'target' && !linked && !priority && !regulated) module = 'mirna';
      if (compare && !['mirna','scrna','spatial'].includes(module) && intent.module === 'cross-study') module = 'spatial';
    }
    let mode = priority ? 'priority' : linked || asked.length>1 ? 'integration' :
      regulated && !asked.length ? 'regulatory' : single ? 'single' : compare ? 'compare' :
      newModule || old.module && old.module !== module || asked.length && ['integration','priority','regulatory'].includes(old.mode) ? 'single' :
      old.mode || (context.module === 'cross-study' ? 'compare' : (!ids.length && !asked.length && intent.mode));
    if (module === 'cross-study') {module = 'spatial';mode = 'compare';}
    if (module === 'cross-omics') mode = ['priority','regulatory'].includes(mode) ? mode : 'integration';
    if (!['single','compare','integration','priority','regulatory'].includes(mode)) mode = 'single';
    const inherited = !newModule && !current;
    const typed = Object.hasOwn(panels,intent.topic) || ['target','enrichment','motif','dmr','tss'].includes(intent.topic);
    const fallback = typed && !ids.length && !asked.length && !/^compare (?:these|across|the)/i.test(q) ? intent.topic : '';
    const topic = explicit || (inherited && old.topic && !fallback ? old.topic : '') ||
      fallback || (!newModule && context.topic) || 'expression';
    const parsed = geneNames(q);
    const sym = safeGene(context.gene) ? context.gene : '';
    const independent = !current && (newFocus || (newModule && !old.module) || (module === 'mirna' && /\b(?:mir-|let-|MIMAT)/i.test(q)));
    const genes = parsed.length ? parsed : independent ? [] : current && sym ? [sym] :
      old.genes?.length ? old.genes : sym ? [sym] : [];
    const selected = uniq([context.dataset,...(context.samples || [])]);
    const pins = (newFocus || (species && species !== old.species && !current)) ? [] :
      (current || context.module === 'cross-study' && selected.length>1 || !old.module) ?
        selected : (old.samples || []);
    return {
      asked, module, topic, mode, ids, current, genes, pins, q,
      mirna:q.match(/\b(?:(?:mmu|hsa)-)?(?:miR|let)-\d+[\w-]*|\bMIMAT\d+/i)?.[0] || old.mirna,
      focus:features.length ? features : current || ids.length ? [] : old.focus || [],
      species:species || (!current && !ids.length && old.species) || '',
      across:/across stud|between stud|different stud|cross[- ]?stud|independent stud|跨研究/i.test(q),
      count:Math.min(6,Math.max(2, Number(q.match(/\b([2-6]) (?:samples|slides|datasets|studies|sections)\b/i)?.[1]) ||
        (/\bthree\b|三个/i.test(q) ? 3 : 2))),
    };
  }
  function identify(input, all, context) {
    // Avoid matching a common noun such as "skin" to the sample named Skin.
    // Case matters for specimen names: SSC1 and SSc1 are different sections.
    const parts = (input.q.match(/[a-z0-9][a-z0-9._:+-]{1,199}/ig) || []).map(v => v.replace(/\.$/,''));
    const identifiers = r => [r.id,...(r.aliases || [])];
    const exact = (r, id) => identifiers(r).some(v => lower(v) === lower(id));
    const matches = new Map();
    for (const term of parts.filter(t => /\d/.test(t))) {
      const same = all.filter(r => identifiers(r).includes(term));
      const hits = same.length ? same : all.filter(r => exact(r,term));
      for (const r of hits) if (!matches.has(r)) matches.set(r,term);
    }
    const matched = [...matches.keys()];
    const studies = input.ids.filter(id => all.some(r => r.study === id));
    const missing = input.ids.filter(id => !studies.includes(id) && !matched.some(r => exact(r,id)));
    const candidates = matched.length ? matched : all.filter(r => studies.includes(r.study));
    const options = uniq(candidates.map(r => r.module));
    if (options.length && !input.asked.length && !options.includes(input.module)) {
      input.module = options.includes('spatial') ? 'spatial' : options[0];
    }
    if (input.module === 'cross-omics') input.module = 'spatial';
    if (!input.module || !Object.hasOwn(names,input.module)) input.module = 'spatial';
    const scoped = matched.filter(r => r.module === input.module && (!studies.length || studies.includes(r.study)));
    const explicit = scoped.map(r => r.id);
    const ids = explicit.length ? explicit :
      input.ids.length ? [] : input.pins.filter(id => all.some(r => r.module === input.module && r.id === id));
    if (!ids.length && !studies.length && !input.ids.length && !input.focus.length &&
        context.study && !input.asked.some(k => k !== context.module)) studies.push(context.study);
    if (input.module === 'spatial' && (ids.length > 1 || studies.length > 1) && input.mode === 'single') input.mode = 'compare';
    return {ids, studies, options, missing};
  }
  const stUrl = (r,panel,gene) => route('/assays/spatial/' + panel[0] + '.html',
    {dataset:r.id, gene},panel[1]);
  function compareUrl(ids,topic,gene) {
    const path = '/assays/spatial/cross-study.html';
    const hash = 'cross-study-comparison';
    const link = route(path,{dataset:ids[0],sample:ids,topic,gene},hash);
    if (link.length < 6000) return link;
    // Keep the complete ordered selection without an oversized HTTP request.
    return route(path,{dataset:ids[0],topic,gene},hash) + route('',{sample:ids});
  }
  const browser = module => module === 'scrna' ? '/browse.jsp' : '/assays/' + module + '/';
  function output(input) {
    const sentences = [], steps = [], suggestions = [];
    function add(id,title,detail,href) {
      if (!steps.some(s => s.href === href)) steps.push({id,title,detail,href});
    }
    const memory = {
      module:input.module,topic:input.topic,mode:input.mode,genes:input.genes,focus:input.focus,
      samples:[],species:input.species,mirna:input.mirna,
    };
    return {
      say:s => {if (s) sentences.push(s);}, add, memory, suggestions,
      done:() => ({answer:sentences.join('\n\n'), steps, suggestions:uniq(suggestions).slice(0,3), memory}),
    };
  }
  const clean = x => x && !/[\u3400-\u9fff]/u.test(x) ? short(x,75) : '';
  const label = r => r.module === 'spatial' ? r.id.split(':').slice(2).join(':') : r.title || r.id;
  const describe = r => [r.study,label(r),r.platform || r.build,clean(r.condition)?.replaceAll('_',' ')].filter(Boolean).join(' · ');
  const offer = (o,module) => o.add('browse-' + module, 'Browse ' + names[module] + ' datasets',
    'Filter by study or sample and check the source and design before interpreting the result.',browser(module));
  const record = (o, r) => {
    o.memory.samples.push(r.id);
    if (!o.memory.species) o.memory.species = r.species;
  };

  async function geneCheck(r,gene) {
    if (!gene || r.axis === 'areas') return;
    const result = await stApi('overview-search',{dataset:r.id,target:gene});
    if (result?.dataset !== r.id || !Array.isArray(result.matches)) return;
    const found = result.matches.filter(pair => Array.isArray(pair) && pair.some(g => lower(g) === lower(gene)));
    return found.length === 1 ? found[0].find(g => lower(g) === lower(gene)) : false;
  }
  async function spatial(input, refs, candidates, o) {
    const {mode, topic, genes, focus, count} = input;
    const gene = genes[0];
    const compare = mode === 'compare';
    const key = Object.hasOwn(panels,topic) ? topic : group[topic] || 'expression';
    const category = group[key] || key;
    const comparison = Object.hasOwn(topics,category) ? category : 'expression';
    const panel = panels[key];
    const selected = [];
    const pin = lookup(candidates,'id');
    const push = r => {if (r && !selected.includes(r)) selected.push(r);};
    for (const id of refs.ids) push(pin.get(id));
    const informative = candidates.filter(r => (!focus.length || r.matched.length) &&
      (!selected.length || r.species === selected[0].species));
    const eligible = informative.filter(r => !r.available || r.available.includes(panel[2]));
    // When possible pair a lesional section with another lesional section.
    // Matching a disease word alone can also retrieve unaffected adjacent skin.
    const like = (a,b) => {
      const x = expand(a.condition), y = expand(b.condition);
      return (x.includes('lesional') && y.includes('lesional') || x.includes('uninvolved') && y.includes('uninvolved') || x===y)
        ? 2 : 0;
    };
    const pool = eligible.length && !refs.studies.length ? eligible : informative;
    if (focus.length===1 && pool.length>1) {
      const first = pool[0];
      pool.sort((a,b) => like(b,first) - like(a,first) || b.score - a.score);
    }
    for (const study of refs.studies) {
      if (!selected.some(r => r.study === study)) push(pool.find(r => r.study === study));
    }
    if (compare && focus.length>1 && !pool.some(r => r.matched.length === focus.length)) {
      // Select the rarer phenotype first, then look for the other group
      // in the same species and, where possible, the same study and assay.
      const matches = term => pool.filter(r => r.matched.includes(term));
      const order = focus.slice().sort((a,b) => matches(a).length - matches(b).length);
      for (const word of order) {
        if (selected.length>=count || selected.some(r => r.matched.includes(word))) continue;
        const other = matches(word).filter(r => !selected.length || r.species === selected[0].species);
        const best = other.find(r => selected.length && !input.across && r.study===selected[0].study) ||
          other.find(r => selected.length && r.platform===selected[0].platform && r.study!==selected[0].study);
        push(best || other[0]);
      }
    }
    let sampleGene = gene;
    if (gene && category === 'expression') {
      // Small bounded lookup. A missing feature is never interpreted as zero.
      // Never replace a hand-selected sample on the basis of gene coverage.
      const max = compare ? count : 1;
      const unique = uniq(pool.map(r => r.study)).map(study => pool.find(r => r.study === study));
      if (selected.length) unique.sort((a,b) => Number(b.platform === selected[0].platform) - Number(a.platform === selected[0].platform));
      const shortlist = selected.concat(selected.length<max
        ? [...new Set([...unique.slice(0,4),...pool.slice(0,4)])].filter(r => !selected.includes(r)).slice(0,4) : []);
      await Promise.all(shortlist.slice(0,6).map(async r => {r.hit = await geneCheck(r,gene);}));
      const measured = shortlist.filter(r => r.hit);
      if (!selected.length && measured.length) push(measured[0]);
      for (const r of measured) {
        if (selected.length>=max) break;
        if (r.species === selected[0].species && !selected.some(s => s.study === r.study)) push(r);
      }
      for (const r of measured) {
        if (selected.length<max && r.species === selected[0].species) push(r);
      }
    }
    if (!selected.length) push(pool[0]);
    const r = selected[0];
    if (!r) {
      o.say('I could not verify a matching spatial dataset with these filters. Try a study accession or broaden the sample criteria.');
      offer(o,'spatial');
      return;
    }
    if (compare) {
      const compatible = pool.filter(x => x.species === r.species && x.axis === r.axis);
      const ordered = [...compatible.filter(x => x.platform === r.platform),...compatible];
      for (const other of ordered) {
        if (selected.length >= count) break;
        if (!selected.some(s => s.study === other.study)) push(other);
      }
      if (!input.across || !refs.studies.length) {
        for (const other of ordered) if (selected.length < count) push(other);
      }
    }
    selected.forEach(x => record(o,x));
    const absentTerms = focus.filter(term => !selected.some(x => x.matched.includes(term)));
    if (absentTerms.length) o.say('No selected sample matched all requested filters. Verify ' +
      absentTerms.join(', ') + ' in the sample browser before making a comparison.');
    const seen = uniq(selected.map(x => x.study));
    const missing = selected.filter(x => x.available && !x.available.includes(panel[2]));
    const area = selected.filter(x => x.axis === 'areas');
    const absent = selected.filter(x => x.hit === false);
    const measured = selected.filter(x => x.hit);
    if (measured.length) sampleGene = measured[0].hit;
    if (genes.length>1 && category === 'expression') o.say('The shared gene picker shows one feature at a time. Start with ' +
      gene + ', then switch to ' + genes.slice(1).join(', ') + ' after checking coverage.');
    if (focus.length && !refs.ids.length) {
      const series = uniq(informative.map(item => item.study));
      if (series.length>1) o.say('Candidate studies in the sample annotations include ' +
        series.slice(0,4).join(', ') + (series.length>4 ? ' and ' + (series.length-4) + ' more.' : '.'));
    }
    const lines = selected.slice(0,5).map(x => describe(x) + (x.hit ? ' · ' + x.hit + ' indexed' : ''));
    const note = selected.length > lines.length ? '\n+ ' + (selected.length-lines.length) + ' more selected' : '';
    if (compare) {
      const kept = selected.filter(s => refs.ids.includes(s.id)).length;
      const added = selected.length - kept;
      const action = !kept ? 'suggested samples' : added ? kept + ' selected, ' + added + ' suggested' : 'your selection';
      o.say(topics[comparison] + ' · ' + action + ' (' + seen.length + (seen.length===1 ? ' study' : ' studies') + ')\n' +
        lines.map((line,i) => kept && added && i>=kept ? 'Suggested · '+line : line).join('\n') + note);
      if (added) o.say('Suggestions are examples for visual comparison, not validated biological controls.');
      if (selected.length<2) o.say('Add another compatible sample in Step 1 to start the comparison.');
      else if (seen.length === 1) o.say('This is a within-study selection. Add an independent study before assessing reproducibility.');
      if (uniq(selected.map(x => x.species)).length>1) o.say('The selected species differ. Review orthologs and annotations separately.');
      if (['differential','qc','roi'].includes(category)) {
        o.say('The comparison shows expression maps. Review ' + panel[2] + ' in each dataset separately. No pooled test is run.');
      }
      o.add('spatial-comparison', 'Compare ' + topics[comparison],
        'Review sample order, choose a topic and open the aligned plots. ' +
        (comparison==='expression' ? 'Use the same measured gene and check each scale before export.' : panel[3]),
        compareUrl(o.memory.samples, comparison, sampleGene));
    } else {
      o.say(describe(r) + (r.hit ? ' · ' + r.hit + ' indexed' : '') + '. ' +
        (refs.ids.length ? 'I used the selected dataset.' :
          'This is a starting sample from ' + informative.length + ' matching spatial record' + (informative.length===1?'':'s') + '.'));
    }
    if (absent.length) o.say('No unique match for ' + gene + ' in ' + absent.map(label).join(', ') + '. This is not evidence of zero expression.');
    if (gene && category==='expression' && selected.some(x => x.hit == null && x.axis !== 'areas'))
      o.say('Some panel matches are unverified. Check the gene picker in each map.');
    if (area.length) o.say('Area measurements without point coordinates are available for ' + area.slice(0,3).map(label).join(', ') + '. Use the region view.');
    if (missing.length && key === 'differential') {
      const meta = await stApi('review-index', {dataset:missing[0].id});
      const deg = meta?.features?.find(x => x.feature === 'DEG');
      const reason = deg?.design_review;
      o.say('No assigned differential model for ' + label(missing[0]) + '. ' +
        (reason && !/[\u3400-\u9fff]/u.test(reason) ? short(reason,390) : 'Check the design note in the DEG section.') +
        ' This differs from a completed comparison with no significant genes.');
    } else if (missing.length) o.say(panel[2] + ' is not listed for ' + missing.slice(0,3).map(label).join(', ') + '. Check the sample coverage before interpreting missing panels.');
    if (compare) {
      if (seen.includes('GSE312129') && seen.includes('GSE312932'))
        o.say('GSE312129 and GSE312932 share donors. Do not treat them as independent replication.');
      const mismatch = uniq(selected.map(x => x.platform)).length > 1 ? 'Platforms differ. ' : '';
      o.say(mismatch + 'Compare patterns rather than raw magnitudes. Verify scale, cell labels and donor overlap. Sections are not independent replicates.');
    }
    const individual = compare ? selected.slice(0,2) : [r];
    for (const x of individual) {
      const target = x.axis === 'areas' && category==='expression' ? panels.roi : panel;
      const detail = x.hit === false && category === 'expression' ?
        'Check panel coverage and choose a measured feature.' : target[3];
      o.add('inspect-' + key + '-' + x.id, (compare ? label(x) + ' · ' : '') + target[2], detail,
        stUrl(x,target,x.hit === false ? '' : x.hit || gene));
    }
    if (!compare) {
      const more = key === 'expression' ? panels.architecture : panels.qc;
      if (r.available?.includes(more[2])) o.add('st-context', more[2], more[3],stUrl(r,more,gene));
      o.add('spatial-comparison','Compare across studies',
        'Add a compatible sample. Check species, tissue, platform and expression units.',
        compareUrl([r.id],comparison,sampleGene));
    }
    o.suggestions.push(compare?'Compare domain markers in the same samples':'Compare these spatial samples across studies',
      key==='interactions'?'Check cell composition':'Inspect spatial interactions', 'Check differential expression eligibility');
  }

  function singleCell(input, r, o) {
    const gene = input.genes[0];
    const p = {gene,species:r?.species || input.species};
    const de = input.topic === 'differential';
    const panel = {interactions:'CellPhoneDBAnalysis',cci:'CellPhoneDBAnalysis',enrichment:'EnrichmentAnalysis',
      pathways:'EnrichmentAnalysis',architecture:'CellClustering',microenvironment:'CellProportion',
      differential:'DEGResults',target:'RegulatoryNetwork',expression:'CellClustering'}[input.topic] || 'ExperimentInformation';
    if (r) {
      record(o,r);
      o.say(r.id + ' · ' + describe(r) + '. Check the experiment and cell labels before transferring markers to tissue maps.');
      o.add('scrna-context', 'Inspect ' + r.id, 'Check tissue, condition, cell grouping and the original study.',
        route('/details.jsp',{said:r.id},panel));
    } else offer(o,'scrna');
    if (gene) o.add('scrna-feature', 'View ' + gene + ' expression',
      'This is the integrated view. Confirm species and cell populations. It is not a sample-specific effect.',
      route('/featureplot.jsp',{gene}));
    o.add('scrna-gene', de?'Search DEGs':'Search markers',
      'Check the relevant cell type and effect direction. Distinguish cell markers from condition contrasts.',
      route(de?'/deg-search.jsp':'/gene-search.jsp',p));
    if (input.mode==='compare' || de) o.add('scrna-compare','Compare conditions',
      'Choose comparable groups and verify the units of replication.',route('/compare.jsp',{species:p.species}));
    o.suggestions.push('Compare conditions in scRNA-seq','Find spatial data for the same condition');
  }

  async function mirna(input,r,context,o) {
    const study = r?.study;
    const model = r?.models?.find(c => c.version === context.contrast) ||
      r?.models?.find(c => c.level === 'Limited inference') || r?.models?.[0];
    const contrast = model?.version;
    const species = input.species || r?.species || 'human';
    const evidence = /predict|mirDB|预测/i.test(input.q) ? 'computational_prediction' : 'experimental_reporter';
    const mi = input.mirna || context.mirna;
    const gene = input.genes[0];
    const header = {study,...(r?.type === 'mirna' ? {dataset:r.id} : {})};
    const target = ['target','targets','pathways','enrichment'].includes(input.topic);
    const url = (tab,args) => route('/assays/mirna/',{...header,tab,...args},tab==='expression'?'study-expression':tab);
    if (r) {
      record(o,r);
      const c = r.models?.length;
      o.say(study + (clean(r.extra) ? ' · '+clean(r.extra) : '') + (Number.isInteger(c) ?
        '. ' + c + ' archived contrast' + (c===1?'':'s') + '.' : '.'));
    }
    if (r?.type === 'registry') {
      o.say('This is a catalog-only study. No public expression matrix is linked.');
      o.add('mirna-registry','Check the study index','Verify input availability and original methods.',url('studies',{search:study}));
      return;
    }
    if (input.mode === 'compare' || input.topic === 'cross-study') {
      o.say('Cross-study evidence covers predefined analyses. Check mature identifiers, cohort overlap and direction before comparing effects.');
      o.add('mirna-cross','Review cross-study evidence','Select a supported comparison and inspect the included studies.',url('cross-study'));
    }
    if (mi && target) {
      const ref = {reference:species,contrast:species,direction:'up',evidence};
      const data = await request(route('/api/review/mirna/analysis',{view:'network',...ref}));
      const possible = data?.choices.filter(([id,name]) => [id,name,name.replace(/^(hsa|mmu)-/,'')].map(lower).includes(lower(mi)));
      const match = possible?.length===1 ? possible[0] : null;
      if (match) {
        o.say(match[1] + ' · ' + match[0] + ' is indexed in the ' + species + ' reference. ' +
          (evidence === 'experimental_reporter' ? 'Reporter evidence does not prove regulation in this tissue.' : 'miRDB predictions need experimental support.'));
      } else o.say('I could not verify a unique ' + species + ' mature ID for ' + short(mi,36) + '. Check the arm and species in the reference before selecting targets.');
      o.add('mirna-reference','Check ' + species + ' reference targets',
        'Inspect mature IDs, evidence type and individual interactions independently of differential significance.',
        route('/assays/mirna/', {tab:'targets',reference:species,evidence,mirnas:match?.[0],gene},'targets'));
    }
    if (r && input.topic !== 'differential' && !target) o.add('mirna-expression','Explore expression',
      'Check the layer, mature sequence, units and study groups. Do not pool unharmonized counts.',url('expression',{mirna:mi}));
    if (model) {
      o.say('One reviewed comparison is ' + model.case + ' vs ' + model.reference + ' (' + model.level +
        '). ' + model.BH05 + ' of ' + model.tested + ' tests met the archived BH threshold (0.05).');
      o.add('mirna-de','Inspect the archived contrast',
        'Check the model, direction and evidence grade. No significant hits does not establish equivalence.',url('differential',{contrast}));
      o.add('mirna-targets','Review targets and enrichment',
        'Select direction and evidence family. Reporter-supported and predicted edges have different meanings.',
        url('targets',{contrast,evidence,gene,collection:/kegg/i.test(input.q)?'KEGG':''}));
    } else if (r && !target) o.say('No preferred contrast was verified here. Missing results do not establish a null effect.');
    if (!r && !mi) offer(o,'mirna');
    o.suggestions.push('Compare microRNA evidence across studies','Review predicted targets','Prioritize targets across assays');
  }
  function epigenome(input,r,context,o) {
    const key = input.module;
    if (!r) { offer(o,key);return; }
    record(o,r);
    const wg = key === 'methylation', atac = key === 'accessibility';
    const gene = input.genes[0];
    const params = r.type === 'extra' ? {study:r.study,archiveLibrary:r.id} : {dataset:r.id,gene};
    if (atac && gene) params.atacGene=gene;
    const same = r.build && context.assembly === r.build;
    if (same && /^chr([0-9]{1,2}|[XY])$/.test(context.chrom) && /^\d+$/.test(context.start) &&
      /^\d+$/.test(context.end) && +context.end > +context.start && +context.end - +context.start <= 200000) {
      Object.assign(params,{assembly:r.build,chrom:context.chrom,start:context.start,end:context.end});
    }
    const at = hash => route(browser(key),params,hash);
    o.say(describe(r) + '. ' + (r.type === 'extra' ? 'This is an exploratory archive library. Verify coverage first.' :
      wg ? 'Verify the reference assembly, depth and callable sites before comparing methylation.' :
      atac ? 'Check the source accession, peak count and cell quality. Gene activity is not a direct RNA measurement.' :
      'Compare the same mark, assay, signal units and genome build. Histone occupancy does not establish expression.'));
    if (atac && r.study === 'GSE312129') o.say('The paired matrix and fragment accessions refer to the same biological library.');
    if (context.assembly && r.build && !same) o.say('The active assembly differs. Coordinates have not been transferred.');
    const motif=wg?'genome':atac?'downstream-motif':'enrichment';
    const primary = atac && (r.recovered || gene && ['expression','activity','genome',''].includes(input.topic || '')) ? 'gene-regions' : {
      differential:'differential',dmr:'genome',enrichment:motif,pathways:motif,
      tss:wg?'genome':'landscape',motif,qc:'overview',architecture:wg?'genome':'regions',
    }[input.topic] || (atac?'gene-regions':'genome');
    const actions = {
      'gene-regions':['Inspect nearby peaks','Select a peak to view accessibility across nuclei on this library’s UMAP.'],
      'downstream-motif':['Inspect motif enrichment','Check matched background, corrected significance and motif-family ambiguity.'],
      genome:['Open the genome browser','Choose a locus on the same assembly and check coverage.'],
      genes:['Inspect gene-associated signals','Review ' + (gene || 'a measured gene') + ' and the region definition. Check symbol and annotation version.'],
      landscape:['Inspect the signal landscape','Review the TSS window, strand and normalization for this library.'],
      differential:['Check differential regions','Verify applicable contrasts, biological replication and effect direction. Missing comparisons are not null results.'],
      regions:['Inspect regions and annotation','Check interval overlap and annotation rules. A nearby gene is a candidate, not a causal target.'],
      enrichment:['Review sequence motifs','Check motif background and adjusted significance.'],
      overview:['Review sample provenance','Verify study, condition, assembly and quality indicators.'],
    };
    const steps = r.recovered || r.type === 'extra' ? ['gene-regions','overview'] : uniq([primary,'overview',gene?'genes':wg?'genome':'regions']);
    for (const hash of steps) o.add(key+'-'+hash,...actions[hash],at(hash));
    const assembly=({hg38:'GRCh38',mm10:'GRCm38'})[r.build]||r.build;
    if (!atac && ['GRCh38','GRCm38'].includes(assembly)) {
      const locus=params.chrom && params.chrom+':'+params.start+'-'+params.end;
      const library=wg?r.id:r.aliases?.find(x=>/^GSM\d+$/.test(x));
      o.add('epigenomics-landscape','Compare studies in Epigenomics Landscape',
        'Add compatible methylation or histone libraries on this assembly. Check units for each track.',
        route(browser('methylation'),{analysis:'landscape',assembly,tracks:library,locus,gene}));
    }
    if (r.recovered) {
      o.suggestions.push('Inspect another gene','Find ATAC studies in mouse skin');
      return;
    }
    o.suggestions.push('Check differential regions',wg?'Inspect DMRs':'Inspect sequence motifs','Integrate expression and chromatin across assays');
  }
  async function cross(input,context,o) {
    const gene = input.genes[0];
    const genes = input.genes.join(',');
    const base = await catalog();
    const source = base?.records?.find(r => r.id === context.dataset);
    const onNetwork = ['regulatory','priority'].includes(context.tool);
    const limits = input.species === 'mouse' || onNetwork && context.species==='mouse' && input.species!=='human' || /^(?:mm10|mm39|GRCm3[89])$/.test(context.assembly) ||
      source && (/^(?:mouse:|EXP__mouse__)/.test(source.id) || /GRCm3[89]/.test(source.description));
    const params = {target:gene,species:limits?'mouse':'human',contrast:context.module==='mirna'?context.contrast:''};
    if (onNetwork && params.species===context.species) {
      Object.assign(params,context.params);
      if (gene && gene!==context.gene) {params.target=gene;delete params.picked;}
    }
    const matrixParams = {gene,genes,assembly:'GRCh38'};
    if (context.tool==='integration' && (!gene || gene===context.gene)) Object.assign(matrixParams,context.params);
    // The integration page has a smaller, assembly-specific source index.
    // Never silently map an arbitrary same-species sample to the reference panel.
    if (source && !limits) {
      if (source.type==='chromatin' && source.study!=='GSE226425') matrixParams.experiment = source.id;
      else if (source.type==='methylation') matrixParams.methylome = source.id;
      else if (source.type==='accessibility' && source.study==='GSE312129') matrixParams.library = source.id.split(':')[2];
      else if (source.type==='spatial' && source.id==='human:GSE312129:SSC1') matrixParams.slide = 'SSC1';
      else o.say('The current sample is outside the integration reference panel. Use the matrix for independent context only.');
    }
    const routeMatrix = () => o.add('cross-matrix','Compare gene evidence',
      'Review the selected assays, TSS window, source libraries and interval tracks. Check coverage before ranking.',
      route('/cross-omics/',matrixParams,'integration'));
    const network = () => o.add('cross-network','Open Regulatory Explorer',
      'Choose a microRNA comparison and direction. Separate reporter support from miRDB predictions.',
      route('/cross-omics/',params,'regulatory'));
    const priority = () => o.add('cross-priority','Prioritize targets',
      'Inspect supporting mature IDs and evidence per gene. Network degree is not causal evidence.',
      route('/cross-omics/',params,'priority'));
    o.say((gene ? 'For ' + input.genes.join(', ') + ', check' : 'Check') +
      ' gene identity, species, assembly and study provenance first. Independent datasets cannot establish paired effects or causality.');
    if (limits) {
      o.say('The integration matrix uses human GRCh38. I did not transfer mouse coordinates or assume orthology.');
      if (!onNetwork) for (const m of input.asked.length?input.asked:['scrna']) offer(o,m);
    } else if (input.mode === 'integration') routeMatrix();
    if (input.mode === 'priority') priority();
    if (input.mode === 'integration') {
      if (input.asked.includes('scrna') && gene)
        o.add('scrna-feature','Locate expression in single cells',
          'Check cell labels and species. These cells may come from a different cohort.',route('/featureplot.jsp',{gene}));
      if (input.asked.includes('spatial') && !limits)
        o.add('cross-spatial','Choose spatial samples',
          'Check the gene panel, matching tissue and biological unit before comparing locations.',
          compareUrl(source?.type==='spatial'?[source.id]:[], 'expression', gene));
      if (input.asked.includes('accessibility') && !limits)
        o.add('cross-pair','Check paired RNA and ATAC',
          'Inspect the matched donor design in the RNA–ATAC workspace before interpreting the association.',
          route('/cross-omics/research/',{mode:'rna-atac',gene}));
    }
    if (!limits || onNetwork || input.mode !== 'integration' || input.asked.includes('mirna')) network();
    if (!limits) routeMatrix();
    if (onNetwork || input.mode !== 'integration' || input.asked.includes('mirna')) priority();
    o.suggestions.push('Check expression in scRNA-seq','Inspect ATAC-seq accessibility','Compare expression in spatial studies');
  }
  async function plan({question = '', goal = '', context = {}, previous, history = []}) {
    const input = values(question || goal,context,previous);
    if (!input.genes.length && !input.mirna && !previous?.memory && history.length) {
      const last = history.slice().reverse().find(m => m.role==='user' && geneNames(m.content).length);
      if (last) input.genes = geneNames(last.content);
    }
    if (['integration','priority','regulatory'].includes(input.mode)) {
      const o = output(input);
      await cross(input,context,o);
      return o.done();
    }
    const {all,incomplete} = await inventory(input.ids.length || input.module==='scrna' ? ['scrna'] : []);
    const refs = identify(input,all,context);
    const key = input.module;
    const o = output(input);
    if (incomplete) o.say('Part of the public index is unavailable. Coverage and candidate counts may be incomplete.');
    if (refs.missing.length || refs.options.length && !refs.options.includes(key)) {
      o.say(refs.missing.length ? 'I could not verify ' + refs.missing.join(', ') + ' in the available catalogs.' :
        'The identifier is listed under ' + refs.options.map(x => names[x]).join(' and ') + ', outside this assay.');
      for (const m of uniq([key,...refs.options])) offer(o,m);
      return o.done();
    }
    if (!input.asked.length && !input.ids.length && !refs.ids.length && !input.genes.length && !input.focus.length &&
        !input.mirna && !previous?.memory && (!context.module || context.module === 'general') && !context.intent?.module) {
      o.say('Which dataset, gene or condition would you like to explore? I can look up a public accession, compare spatial maps or guide a cross-assay search.');
      o.suggestions.push('Find spatial datasets for psoriasis','Compare KRT14 across spatial studies','Integrate KRT14 across assays');
      return o.done();
    }
    const error = await decorate(all,key);
    if (error) o.say('Some sample annotations or feature indexes are unavailable. Confirm the selection in the browser.');
    const rows = all.filter(r => r.module === key && (!input.species || !r.species || r.species===input.species) &&
      (!refs.studies.length || refs.studies.includes(r.study)));
    const panel = panels[input.topic] || panels[group[input.topic]] || panels.expression;
    const ranked = rank(rows,input.focus,panel[2]);
    const options = refs.ids.length ? ranked.filter(r => refs.ids.includes(r.id)) :
      input.focus.length ? ranked.filter(r => r.matched.length) : ranked;
    if (!options.length) {
      o.say('I found no verified match in the ' + names[key] + ' catalog for this selection. Try a study accession or broaden the filters.');
      offer(o,key);
    } else if (key === 'spatial') await spatial(input,refs,ranked,o);
    else {
      const r = !input.species && !refs.ids.length && !refs.studies.length && !input.focus.length ?
        options.find(r => r.species === 'human') || options[0] : options[0];
      const selected = refs.ids.length || refs.studies.length || input.focus.length;
      if (input.focus.length) {
        const candidates = uniq(options.map(item => item.study));
        if (candidates.length > 1) o.say('Candidate studies include ' + candidates.slice(0,4).join(', ') +
          (candidates.length>4 ? ' and ' + (candidates.length-4) + ' more.' : '.'));
      }
      if (!selected && key !== 'scrna' && !(key === 'mirna' && input.mirna && input.topic==='target')) o.say('No dataset was specified. I used a catalog example. Replace it with a study that matches your question.');
      if (key === 'mirna') await mirna(input,!selected && input.mirna && input.topic==='target'?null:r,context,o);
      else if (key === 'scrna') singleCell(input,selected?r:null,o);
      else epigenome(input,r,context,o);
    }
    if (!o.done().answer) o.say('Start with a compatible ' + names[key] + ' dataset and check the experimental design.');
    return o.done();
  }
  window.MultiSAIDPlanner = {plan};
})();
