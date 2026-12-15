// Shared presentation for epigenomics details. Assay scripts own the measurements,
// studies, section anchors and analysis views.
(() => {
    'use strict';
    function node(tag, text, cls) {
        const n = document.createElement(tag);
        if (text != null) n.textContent = text;
        if (cls) n.className = cls;
        return n;
    }
    function sourceLink(label, href) {
        const link = node('a', label);
        link.href = href;
        return link;
    }
    // Keep accession links, data-use notices and assay-specific controls separate
    // from the four study fields. Omit missing publication metadata.
    window.appendEpigenomicsStudy = (content, { study, accession, sample, summary }) => {
        const brief = node('section', null, 'mi-study');
        brief.setAttribute('aria-label', 'Study and publication');
        const supplement = node('section', null, 'study-supplement');
        supplement.setAttribute('aria-label', 'Study sources and related data');
        const sources = node('p');
        const geo = id => sourceLink(id, 'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=' + encodeURIComponent(id));
        sources.append('GEO series ', geo(accession));
        if (sample) sources.append(' · GEO sample ', geo(sample));
        supplement.append(sources);

        let design = study?.design?.trim() || '';
        if (/^https?:\/\/\S+$/i.test(design)) {
            const encode = design.match(/^https?:\/\/(?:www\.)?encodeproject\.org\/(?:experiments\/)?(ENCSR[A-Z0-9]+)\/?$/i);
            sources.append(' · ', sourceLink(encode ? 'ENCODE ' + encode[1] : design, design));
            design = '';
        }
        // These GEO records give a name or only a list of assays in the design field.
        if (accession === 'GSE226567' && design === 'Phan, Quan') {
            sources.append(' · GEO design entry: ', design);
            design = '';
        }
        if (design === 'ChIP-Seq' || design === 'ATAC-Seq, CUT&RUN, ChIP-seq') {
            sources.append(' · Assays: ', design);
            design = '';
        }
        const text = (study?.summary || summary || '').trim();
        const notice = text.search(/\bFor data usage terms and conditions\b/i);
        if (notice >= 0) supplement.append(node('p', text.slice(notice)));
        const description = notice < 0 ? text : text.slice(0, notice).trim();
        window.renderStudyOverview(brief, {
            title: study?.title, summary: description, design, pmids: study?.pmids || [],
        });
        if (brief.childElementCount) content.append(brief);
        content.append(supplement);
    };
    window.makeEpigenomicsOverview = ({ nav, id, species, condition, tissue, technology, study,
        accession, title, sampleTitle, facts }) => {
        window.arrangeSampleSidebar(nav);
        const hero = node('section', null, 'mi-hero');
        hero.id = 'overview';
        const inner = node('div', null, 'mi-inner');
        const label = node('p', 'Dataset', 'mi-eyebrow');
        label.append(node('code', id));
        const speciesLabel = species ? species.charAt(0).toUpperCase() + species.slice(1) : '';
        // Keep full treatment protocols in Metadata & QC.
        const conditionName = condition && condition.length <= 65 ? condition : technology;
        const name = title || [conditionName, tissue].filter(Boolean).join(' — ');
        const heading = node('h1', [speciesLabel, name].filter(Boolean).join(' · '));
        const subtitle = node('p', study?.title || sampleTitle || accession, 'mi-subtitle');
        const metrics = node('dl', null, 'mi-hero-facts');
        const [primary, ...other] = facts;
        for (const [key,v] of [primary,['Study ID',accession],['Species',speciesLabel || 'Not reported'],...other,['Technology',technology]]) {
            const pair = node('div');
            pair.append(node('dt',key),node('dd',v ?? 'Not reported'));
            metrics.append(pair);
        }
        inner.append(label,heading,subtitle,metrics);
        hero.append(inner);
        return hero;
    };
})();
