/* Donor-level histology references. These slides have no MERFISH coordinates.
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

  function context(id) {
    const donor = /^human:S-BIAD2376:(D\d{3})_SKIN_NS_S\d{2}_R\d{2}$/.exec(id)?.[1];
    return {donor, matching: donor ? slides.filter(([, , donors]) => donors.includes(donor)) : []};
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

  async function showPreview({frame, hash, name}, signal) {
    if (frame.querySelector('img') || signal.aborted) return;
    const finish = window.MultiSAIDLoading?.start('Loading adjacent H&E reference…', {signal});
    const image = new Image();
    image.alt = 'H&E tissue overview from ' + name + ' for donor reference only';
    const cancel = () => image.removeAttribute('src');
    signal.addEventListener('abort', cancel, {once:true});
    try {
      image.src = '/assets/st-adjacent/' + hash + '.webp';
      await image.decode();
      if (!signal.aborted) frame.replaceChildren(image);
    } catch {
      if (!signal.aborted) frame.textContent = 'Preview unavailable. The original slide is linked below.';
    } finally {
      signal.removeEventListener('abort', cancel);
      finish?.();
    }
  }

  function render(id) {
    const {donor, matching} = context(id);
    if (!matching.length || !window.STTissueIndex?.[id] || document.getElementById('st-adjacent')) return;
    const panel = add(host, 'details');
    panel.className = 'ov-extra';
    panel.id = 'st-adjacent';
    add(panel, 'summary', 'Adjacent H&E sections · Donor ' + donor);
    add(panel, 'p', 'The study stained adjacent sections separately from the MERFISH section. ' +
      'These slides are linked by donor only. They cannot identify the mapped cells or a region of interest (ROI).');
    const list = add(panel, 'div');
    list.className = 'st-adjacent-slides';
    const previews = [];
    for (const [name, bytes, donors, hash] of matching) {
      const slide = add(list, 'figure');
      if (hash) {
        const frame = add(slide, 'div');
        frame.className = 'st-adjacent-preview';
        previews.push({frame, hash, name});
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
    if (!previews.length) return;
    credit.append(' · Downsampled tissue previews');
    let loading;
    function update() {
      loading?.abort();
      if (!panel.open) return;
      loading = new AbortController();
      for (const preview of previews) showPreview(preview, loading.signal);
    }
    panel.addEventListener('toggle', update);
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
