// The sample detail pages share the same four-field study brief as scSAID.
// Assay-specific provenance, QC and navigation remain outside the brief.
(() => {
    'use strict';
    const shapes = {
        overview: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 11v5m0-9v1',
        'Data exploration': 'M4 17V9m5 8V5m6 12v-6m5 6V3',
        'Downstream analysis': 'm12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5',
        'Study analyses': 'M4 5h6l2 2h8v12H4V5Zm4 7h8m-8 3h5',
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
    window.arrangeSampleSidebar = aside => {
        const rail = aside.querySelector('nav');
        const back = aside.querySelector('.mi-back');
        back.textContent = 'Sample Browser';
        if (!aside.querySelector('p')) {
            const title = document.createElement('p');
            title.textContent = 'Analyses';
            back.after(title);
        }
        const overview = rail.querySelector('a[href="#overview"]');
        if (overview) {
            overview.replaceChildren(mark('overview'), 'Sample Overview');
            rail.prepend(overview);
        }
        for (const heading of rail.querySelectorAll('h3')) heading.prepend(mark(heading.textContent));
        for (const a of rail.querySelectorAll('[role="group"] a, .mi-subsection')) {
            const icon = a.querySelector('svg');
            if (icon) icon.replaceWith(mark('item'));
            else a.prepend(mark('item'));
        }
    };

    window.renderStudyOverview = (box, {title, summary, design, pmids = []}) => {
        box.classList.add('study-overview');
        box.setAttribute('aria-label', 'Experimental design');
        box.replaceChildren();
        function field(label, text, tag = 'div') {
            const content = typeof text === 'string' ? text.trim() : '';
            if (!content || /^(?:n\/?a|not (?:reported|available|provided)|unknown|null|[-—])$/i.test(content)) return;
            const row = document.createElement('div');
            row.className = 'study-field';
            const key = document.createElement('span');
            key.className = 'study-label';
            key.textContent = label;
            const value = document.createElement(tag);
            value.className = 'study-value';
            value.textContent = content;
            row.append(key, value);
            box.append(row);
            return value;
        }
        field('Study', title, 'h2');
        field('Summary', summary);
        field('Overall Design', design);
        const ids = [...new Set([].concat(pmids || []).map(id => String(id).trim()).filter(id => /^[1-9]\d{0,8}$/.test(id)))];
        if (ids.length) {
            const value = field('PubMed', 'PubMed');
            value.replaceChildren();
            for (const id of ids) {
                const a = document.createElement('a');
                a.href = 'https://pubmed.ncbi.nlm.nih.gov/' + id + '/';
                a.target = '_blank';
                a.rel = 'noopener noreferrer';
                a.textContent = 'PMID: ' + id;
                if (value.childNodes.length) value.append(' · ');
                value.append(a);
            }
        }
        box.hidden = !box.childElementCount;
        return box;
    };
})();
