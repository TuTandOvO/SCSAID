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
    const shapes = {
        overview: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 11v5m0-9v1',
        'Data exploration': 'M4 17V9m5 8V5m6 12v-6m5 6V3',
        'Downstream analysis': 'm12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5',
        Workspace: 'M9 3H4v5m11-5h5v5M4 16v5h5m11-5v5h-5M8 8h8v8H8Z',
        item: 'M5 4v8h14m-4-4 4 4-4 4',
    };
    function mark(name) {
        const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
        for (const [attr,value] of Object.entries({
            'aria-hidden':'true', viewBox:'0 0 24 24', fill:'none', stroke:'currentColor',
            'stroke-width':'1.6', 'stroke-linecap':'round','stroke-linejoin':'round',
        })) svg.setAttribute(attr,value);
        const path = document.createElementNS(svg.namespaceURI, 'path');
        path.setAttribute('d', shapes[name] || shapes.item);
        svg.append(path);
        return svg;
    }
    function arrangeSidebar(aside) {
        const rail = aside.querySelector('nav');
        const back = aside.querySelector('.mi-back');
        back.textContent = 'Sample Browser';
        if (!aside.querySelector('p')) back.after(node('p','Analyses'));
        const overview = rail.querySelector('a[href="#overview"]');
        if (overview) {
            overview.replaceChildren(mark('overview'), 'Sample Overview');
            rail.prepend(overview);
        }
        for (const heading of rail.querySelectorAll('h3')) heading.prepend(mark(heading.textContent));
        for (const icon of rail.querySelectorAll('[role="group"] a svg')) icon.replaceWith(mark('item'));
    }
    function seriesSummary(brief, study) {
        if (!brief || !study?.summary || study.summary === study.design) return;
        const item = node('div');
        const value = node('div', null, 'mi-study-value');
        const [text, terms] = study.summary.trim().split(/\s+(?=For data usage terms and conditions)/);
        const design = Array.from(brief.querySelectorAll('.mi-study-value')).find(v=>v.textContent===study.design);
        if (design && /^https:\/\/www\.encodeproject\.org\/ENCSR[A-Z0-9]+\/$/.test(study.design)) {
            const a = node('a', 'ENCODE · '+study.design.split('/')[3]);
            a.href = study.design;
            design.replaceChildren(a);
        }
        if (text.length > 420) {
            // Keep the full submitted text accessible without truncating a sentence.
            const lead = text.match(/^.{30,360}?[.!?](?=\s)/s)?.[0];
            if (lead) value.append(lead);
            const details = node('details');
            details.append(node('summary','Full study summary'),text.slice(lead?.length || 0));
            value.append(details);
        } else value.textContent = text;
        if (terms) {
            const details = node('details');
            details.append(node('summary','Data use terms'),terms);
            value.append(details);
        }
        item.append(node('span','Summary','mi-study-label'),value);
        brief.firstElementChild?.after(item);
    }
    window.makeEpigenomicsOverview = ({ nav, id, species, condition, tissue, technology, study,
        accession, title, sampleTitle, facts, brief }) => {
        arrangeSidebar(nav);
        seriesSummary(brief, study);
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
