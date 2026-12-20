/* Standalone histology references. These images have no map coordinates.
   MERFISH donor references
   Source https://doi.org/10.6019/S-BIAD2376, Restrepo and Ji, CC BY 4.0.
   tools/build_spatial_adjacent.py uses DonorIDs, never numeric filename ranges. */
(() => {
  'use strict';
  const archive = 'https://ftp.ebi.ac.uk/biostudies/fire/S-BIAD/376/S-BIAD2376/Files/nsatlas/histology/';
  // Original name, bytes, listed donors, optional reviewed thumbnail SHA-256.
  const slides = [
    ["D028.ndpi", 257173974, ["D028"], "494c2fdb6ec758931f3712c17eef883819938bf69772e65611e8701ed69eb238"],
    ["D041-D043_mohs.ndpi", 324924026, ["D042"]],
    ["D048-D142_panniculectomy.ndpi", 184400596, ["D048", "D084", "D086", "D119", "D141", "D142"]],
    ["D077_1-5.ndpi", 394426411, ["D077"], "8326052e07202de4af82cb2da98bdcab8043ab9938659ce20ae309456f2cb1d2"],
    ["D077_6-12.ndpi", 315751410, ["D077"], "b3d1e4e2362813b48bafbe4a864197ea8a700076e61ed1e83ee959c593930466"],
    ["D082_1-7.ndpi", 320872670, ["D082"], "b430f2b9ac4b44dd554c4e0fb4d7f7ac9030eabcda23fbae317b63563d6719ec"],
    ["D082_4-12.ndpi", 375161030, ["D082"], "8e458385062d5ec7cf3a056df8b6a3ad0b83245255bc2333a46f86a2d5ec3aea"],
    ["D083_1-6.ndpi", 151798397, ["D083"], "53269cca198cba30b9045792fafb9530d61d346ff3c2d6f5f3c8ce5650ebde89"],
    ["D107_1-6.ndpi", 310462251, ["D107"], "b506a64698bd9572c41948635f3edc0fa9bf54a61596925b351e8297b3887d0e"],
    ["D107_7-12.ndpi", 331551055, ["D107"], "a208a450dce9a1c45ad896767e9db8dfb492db8c2ecc512a2fff5eb5fe3d18ba"],
    ["D134-D143-D173_mohs.ndpi", 267358412, ["D134", "D143", "D173"]],
    ["D145_1-6.ndpi", 281978504, ["D145"], "3c004a0ee6c4b066afc7cbf0c936fdb45e25f50f2707b878ed27ab6e94ca0ac3"],
    ["D145_7-12.ndpi", 249754153, ["D145"], "d894338ee194b47e9a65e42d2b1814016d4a53bf461904b05436470489b81f64"],
    ["D149_1-6.ndpi", 359636766, ["D149"], "51362a932c70fac0bdd6d4960f61a859d393bd0ffdd30671c262602e152880cf"],
    ["D149_7-12.ndpi", 143927344, ["D149"], "c1de77f2bee6365f7559160fbfab241aae02c5451a5f6c90d696b1f9bd43086f"],
    ["D151_1-6.ndpi", 433132895, ["D151"], "7c65bc958e3ef0940090d2119f061c8166c4939a518242958fdeaa9154d17169"],
    ["D151_7-12.ndpi", 320511947, ["D151"], "27797dcfdc4ddf3bee12f6402d344ea2d236844c4c1283041df5b63df683b74d"],
    ["D165_1-6.ndpi", 409210863, ["D165"], "d263ec740abff26d410f85193da8da8a69eea613ee9085f9ef37324276ba434f"],
    ["D165_7-12.ndpi", 443917827, ["D165"], "bd5c20fd4e0fcc88515d9b0b04fad8bc231d4259470e86ff390d154198a631a4"],
  ];

  // GSE306130, Amit and Na’ara, CC BY 4.0. Use only reviewed specimen pairs.
  // 4_SCC and 6_BCC have conflicting image identities. Never infer pairs by name.
  const xeniumArchive = 'https://doi.org/10.5281/zenodo.22675354';
  const xeniumSlides = new Map([
    ['human:GSE306130:TMA_003393', {gsm:'GSM9193806', kind:'tma', name:'TMA1_36606.tif',
      bytes:3855760723, hash:'ed06e9e4e57c3e5e0987719743fa3825cf2c48bf0b04baabe11baaba2f1c0376'}],
    ['human:GSE306130:TMA_003406', {gsm:'GSM9193807', kind:'tma', name:'TMA2_41305.tif',
      bytes:4982934919, hash:'c5f928636276fe1f522d7f50df6df7e5dd42f90082439b2f1e1bf97aa80cc108'}],
    ['human:GSE306130:23_SCC', {gsm:'GSM9193797', kind:'serial', name:'23_SCC.tif',
      bytes:700396885, hash:'bbac106e216aecbf7697d3934ef405f507d39a008531941a72caef78681c8ca0'}],
    ['human:GSE306130:218_SCC', {gsm:'GSM9193799', kind:'serial', name:'218_SCC.tif',
      bytes:721495769, hash:'05be0f696146e949ac021d2955b0e681bfc68cfbb2d8d4dfa3a86d61681229bf'}],
    ['human:GSE306130:336_SCC', {gsm:'GSM9193800', kind:'serial', name:'336_SCC.tif',
      bytes:726584761, hash:'f68665ef30201a3fec6b374f50f3189a70c534193127f793d8a1a8f03880821b'}],
    ['human:GSE306130:564_BCC', {gsm:'GSM9193801', kind:'serial', name:'564_BCC.tif',
      bytes:1226957419, hash:'9323dcc8e9eca223b26d3133bffcb8a6909749bbc3401240a73f48c5a1d9934f'}],
    ['human:GSE306130:654_BCC', {gsm:'GSM9193802', kind:'serial', name:'654_BCC.tif',
      bytes:1228644415, hash:'0b48a5cd0b47081f443e039b51012a15c3c84e6384850a4015d259dc694616d0'}],
    ['human:GSE306130:723_SCC', {gsm:'GSM9193803', kind:'serial', name:'723_SCC.tif',
      bytes:607901051, hash:'194fc45f7d1ea0dda934981adc5701676efe9c2d3bbe14ab955ffe1e077fa1b0'}],
    ['human:GSE306130:738_SCC', {gsm:'GSM9193804', kind:'serial', name:'738_SCC.tif',
      bytes:1507824217, hash:'8ddf359aad5e1361acb2921b36d0ffd7b885ef891bd79a6b5b1a61b8f73ad233'}],
    ['human:GSE306130:813_SCC', {gsm:'GSM9193805', kind:'serial', name:'813_SCC.tif',
      bytes:1523911735, hash:'0f0565f99cb9b4002da2b13ec170ba6828962b81855be1266dc9fc1737f29e6c'}],
  ]);

  // Published panels. These references have no transform into the released coordinate system.
  const papers = {
    GSE278431: {
      credit:'© 2025 Kirby et al.', study:'https://doi.org/10.1172/JCI172595',
      source:'https://pmc-oa-opendata.s3.amazonaws.com/PMC11910212.1/jci-135-172595-s008.pdf',
      partial:false
    },
    GSE286129: {
      credit:'© 2026 Lee et al.', study:'https://doi.org/10.1038/s12276-026-01692-5',
      source:'https://pmc-oa-opendata.s3.amazonaws.com/PMC13144478.1/12276_2026_1692_MOESM1_ESM.pdf',
      partial:true
    }
  };
  const paperPanels = new Map([
    ['mouse:GSE278431:RLKO1', {gsm:'GSM8546224', figure:'S14D row 1', page:14,
      hash:'ba38a63dfcd874fee210d3822aaaeecc48b75bf5ca0caaea4738a8a7199453f5'}],
    ['mouse:GSE278431:RLKO2', {gsm:'GSM8546225', figure:'S14D row 2', page:14, reflected:true,
      hash:'bacaecc00865bb94c5070298774101b4a7cea99a35aa652c23075058c9a52bd3'}],
    ['mouse:GSE278431:RLKO3', {gsm:'GSM8546226', figure:'S14D row 3', page:14,
      hash:'e7ed56deb46ee81548a8a7ce6750f0a03113bf480165d66f86488bb14de73d7d'}],
    ['mouse:GSE278431:WT1', {gsm:'GSM8546227', figure:'S14F row 1', page:14,
      hash:'e4ac004c15234854472ac2359c9a445480b04b51d2b2dcd3d32e45a28c9f7de3'}],
    ['mouse:GSE278431:WT2', {gsm:'GSM8546228', figure:'S14F row 2', page:14, reflected:true, uncertainScale:true,
      hash:'c63463eff83439f0651352fce110acb1d8fcff1d97e15c0ad1cbd2c756991712'}],
    ['mouse:GSE278431:WT3', {gsm:'GSM8546229', figure:'S14F row 3', page:14,
      hash:'2b46d2abd4138a0a7f69d00df2b739994c0b87464f8f742cc9576a8024e10a5c'}],
    ['mouse:GSE286129:E18_reseg', {gsm:'GSM8718496', figure:'S8a', page:9,
      hash:'9244812252d721f6c64e1edbb3519be5f8bfbbc3ba55c79ee310e91aef62078d'}],
    ['mouse:GSE286129:PD2_reseg', {gsm:'GSM8718497', figure:'S9d', page:10,
      hash:'2b80f1d94bec1612a4efe55a45c84b148e0718f52ea208baab63ad81d7af6b70'}],
  ]);

  function context(id) {
    const donor = /^human:S-BIAD2376:(D\d{3})_SKIN_NS_S\d{2}_R\d{2}$/.exec(id)?.[1];
    const entry = xeniumSlides.get(id);
    const xenium = entry && {...entry, archive:xeniumArchive,
      download:'https://zenodo.org/api/records/22675354/files/' + entry.name + '/content'};
    const panel = paperPanels.get(id);
    const paper = panel && {...papers[id.split(':')[1]], ...panel};
    return {donor, paper, matching: donor ? slides.filter(([, , donors]) => donors.includes(donor)) : [], xenium};
  }
  if (typeof document === 'undefined') {
    module.exports = context;
    return;
  }

  const host = document.querySelector('#spatial-map > .analysis-panel__body');
  const sample = document.getElementById('detailId');
  if (!host || !sample) return;

  function add(parent, tag, text) {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    parent.append(el);
    return el;
  }

  function link(parent, text, url) {
    const a = add(parent, 'a', text);
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  }

  async function showPreview({frame, hash, alt}, signal) {
    if (frame.querySelector('img') || signal.aborted) return;
    const finish = window.MultiSAIDLoading?.start('Loading H&E reference…', {signal});
    const image = new Image();
    image.alt = alt;
    const cancel = () => image.removeAttribute('src');
    signal.addEventListener('abort', cancel, {once:true});
    try {
      image.src = '/assets/st-adjacent/' + hash + '.webp';
      await image.decode();
      if (!signal.aborted) frame.replaceChildren(image);
    } catch {
      if (!signal.aborted) frame.textContent = 'Preview unavailable. The source is linked below.';
    } finally {
      signal.removeEventListener('abort', cancel);
      finish?.();
    }
  }

  function preview(slide, hash, alt) {
    const frame = add(slide, 'div');
    frame.className = 'st-adjacent-preview';
    return {frame, hash, alt};
  }

  function paperReference(panel, entry) {
    const label = entry.partial ? 'Partial field' : 'Wound section';
    add(panel, 'summary', 'H&E reference · ' + label);
    const notes = [entry.partial
      ? 'This published field shows only part of the tissue.'
      : 'The authors highlighted the wound on this section after Xenium imaging.'];
    if (entry.reflected) notes.push('The figure is mirrored relative to the map.');
    if (entry.uncertainScale) notes.push('The printed scale differs from the map estimate. Avoid measuring from this figure.');
    notes.push('This image is unregistered. Use the DAPI map to select regions of interest (ROIs).');
    add(panel, 'p', notes.join(' '));
    const list = add(panel, 'div');
    list.className = 'st-adjacent-slides';
    const figure = add(list, 'figure');
    const image = preview(figure, entry.hash, label + ' stained with H&E for ' + entry.gsm +
      ', published figure ' + entry.figure + ', unregistered reference');
    const caption = add(figure, 'figcaption');
    link(caption, 'View figure ' + entry.figure + ' ↗', entry.source + '#page=' + entry.page);
    add(caption, 'span', 'Supplement · PDF');
    const credit = add(panel, 'small');
    credit.className = 'st-tissue-credit';
    link(credit, entry.credit, entry.study);
    credit.append(' · ');
    link(credit, 'CC BY 4.0', 'https://creativecommons.org/licenses/by/4.0/');
    credit.append(' · ');
    link(credit, entry.gsm, 'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=' + entry.gsm);
    credit.append(' · Cropped from the published figure');
    return [image];
  }

  function xeniumReference(panel, entry) {
    const array = entry.kind === 'tma';
    const label = array ? 'Tissue microarray' : 'Serial section';
    add(panel, 'summary', 'H&E reference · ' + label);
    const note = array
      ? 'The authors stained this tissue microarray after Xenium. The slide includes multiple tissue cores.'
      : 'The study used serial sections from this specimen. The H&E image shows a separate section.';
    add(panel, 'p', note + ' This image is unregistered. Use the DAPI map to locate cells and select regions of interest (ROIs).');
    const list = add(panel, 'div');
    list.className = 'st-adjacent-slides';
    const figure = add(list, 'figure');
    const image = preview(figure, entry.hash, label + ' stained with H&E for ' + entry.gsm + ', unregistered reference');
    const caption = add(figure, 'figcaption');
    link(caption, 'Download ' + entry.name + ' ↗', entry.download);
    add(caption, 'span', 'TIFF · ' + (entry.bytes / 1e6).toFixed(1) + ' MB');
    const credit = add(panel, 'small');
    credit.className = 'st-tissue-credit';
    credit.append('Moran Amit and Shorook Na’ara · ');
    link(credit, 'Zenodo 22675354', entry.archive);
    credit.append(' · ');
    link(credit, 'CC BY 4.0', 'https://creativecommons.org/licenses/by/4.0/');
    credit.append(' · ');
    link(credit, 'Study methods', 'https://doi.org/10.1016/j.cell.2026.07.031');
    credit.append(' · ');
    link(credit, entry.gsm, 'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=' + entry.gsm);
    credit.append(' · Downsampled tissue preview');
    return [image];
  }

  function donorReferences(panel, donor, matching) {
    add(panel, 'summary', 'Adjacent H&E sections · Donor ' + donor);
    add(panel, 'p', 'The study stained adjacent sections separately from the MERFISH section. ' +
      'These slides are linked by donor only. They cannot identify the mapped cells or a region of interest (ROI).');
    const list = add(panel, 'div');
    list.className = 'st-adjacent-slides';
    const previews = [];
    for (const [name, bytes, donors, hash] of matching) {
      const slide = add(list, 'figure');
      if (hash) {
        previews.push(preview(slide, hash, 'H&E tissue overview from ' + name + ' for donor reference only'));
      }
      const caption = add(slide, 'figcaption');
      if (donors.length > 1) {
        add(caption, 'p', 'This slide includes multiple donors (' + donors.join(', ') +
          '). The archive does not identify individual tissue pieces by donor.');
      } else if (name.includes('_mohs')) {
        add(caption, 'p', 'The archive lists only ' + donor +
          ' for this grouped slide. Its filename does not identify individual tissue pieces.');
      }
      link(caption, 'Download ' + name + ' ↗', archive + name);
      add(caption, 'span', 'NDPI · ' + (bytes / 1e6).toFixed(1) + ' MB');
    }
    const credit = add(panel, 'small');
    credit.className = 'st-tissue-credit';
    credit.append('Paula Restrepo and Andrew L. Ji · ');
    link(credit, 'BioImage Archive S-BIAD2376', 'https://doi.org/10.6019/S-BIAD2376');
    credit.append(' · ');
    link(credit, 'CC BY 4.0', 'https://creativecommons.org/licenses/by/4.0/');
    credit.append(' · ');
    link(credit, 'Study methods', 'https://doi.org/10.1038/s41588-026-02552-8');
    if (previews.length) credit.append(' · Downsampled tissue previews');
    return previews;
  }

  function render(id) {
    const {donor, matching, xenium, paper} = context(id);
    const reference = window.STTissueIndex?.[id];
    if (paper && (reference?.gsm !== paper.gsm || reference.stain !== 'DAPI')) return;
    if ((!matching.length && !xenium && !paper) || !reference || document.getElementById('st-adjacent')) return;
    const panel = add(host, 'details');
    panel.className = 'ov-extra';
    panel.id = 'st-adjacent';
    const previews = paper ? paperReference(panel, paper)
      : xenium ? xeniumReference(panel, xenium) : donorReferences(panel, donor, matching);
    let loading;
    function update() {
      loading?.abort();
      if (!panel.open || !previews.length) return;
      loading = new AbortController();
      for (const preview of previews) showPreview(preview, loading.signal);
    }
    // A shared link can resolve before the asynchronous map above it takes up space.
    let pendingMap;
    function reveal() {
      pendingMap?.abort();
      if (location.hash !== '#st-adjacent' || !panel.isConnected) return;
      panel.open = true;
      const summary = panel.querySelector('summary');
      const align = () => summary.scrollIntoView({block:'start', behavior:'instant'});
      align();
      const map = document.getElementById('ov-tools');
      if (!map?.hidden) return;
      const wait = pendingMap = new AbortController();
      const stop = () => wait.abort();
      const observer = new MutationObserver(() => {
        if (map.hidden) return;
        observer.disconnect();
        requestAnimationFrame(() => {
          if (!wait.signal.aborted && panel.open && panel.isConnected && location.hash === '#st-adjacent') align();
          stop();
        });
      });
      observer.observe(map, {attributes:true, attributeFilter:['hidden']});
      wait.signal.addEventListener('abort', () => observer.disconnect(), {once:true});
      // Never move the viewport back after the reader starts interacting.
      for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown', 'pagehide']) {
        window.addEventListener(event, stop, {capture:true, passive:true, signal:wait.signal});
      }
    }
    panel.addEventListener('toggle', update);
    window.addEventListener('hashchange', reveal);
    reveal();
    window.addEventListener('pagehide', () => loading?.abort());
    window.addEventListener('pageshow', event => { if (event.persisted) update(); });
  }

  // The catalog supplies the canonical sample ID after resolving URL aliases.
  if (sample.title) render(sample.title);
  else {
    const observer = new MutationObserver(() => {
      observer.disconnect();
      render(sample.title);
    });
    observer.observe(sample, {attributes:true, attributeFilter:['title']});
  }
})();
