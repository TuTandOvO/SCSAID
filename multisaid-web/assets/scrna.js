(() => {
    'use strict';

    const svgNamespace = 'http://www.w3.org/2000/svg';
    const analysisIcons = {
        ExperimentInformation: 'specimen-card',
        CellProportion: 'composition-ring',
        CellClustering: 'cell-clusters',
        DEGResults: 'differential-bars',
        GeneSetScoring: 'score-list',
        CellPhoneDBAnalysis: 'cell-signals',
        EnrichmentAnalysis: 'pathway-enrichment',
        RegulatoryNetwork: 'regulatory-network',
        AIInterpretation: 'annotated-note',
    };

    function createIcon(name) {
        const icon = document.createElementNS(svgNamespace, 'svg');
        icon.classList.add('concept-icon');
        icon.setAttribute('width', '18');
        icon.setAttribute('height', '18');
        icon.setAttribute('aria-hidden', 'true');
        icon.setAttribute('focusable', 'false');
        const use = document.createElementNS(svgNamespace, 'use');
        use.setAttribute('href', `/assets/vellum-icons.svg#${name}`);
        icon.append(use);
        return icon;
    }

    function replaceIcon(original, name) {
        if (!original) return;
        const icon = createIcon(name);
        icon.classList.add(...original.classList);
        original.replaceWith(icon);
    }

    const details = document.querySelector('.scrna-page .details-box');
    if (details) {
        const analyses = details.querySelector('.sidebar__nav');
        for (const [section, name] of Object.entries(analysisIcons)) {
            replaceIcon(analyses?.querySelector(`a[href="#${section}"] > svg.nav-item__icon`), name);
            const titleSelector = section === 'ExperimentInformation' ? '.dataset-hero__title' : '.header-title';
            const title = details.querySelector(`#${section} ${titleSelector}`);
            if (title) {
                const icon = createIcon(name);
                icon.classList.add('concept-icon--analysis-heading');
                title.prepend(icon);
            }
        }
    }

    const browse = document.querySelector('.scrna-page .browse-page');
    if (!browse) return;

    replaceIcon(browse.querySelector('#integrate-button > svg'), 'integrated-embedding');

    const filterForm = browse.querySelector('#filter-form');
    if (filterForm) {
        const filterSelects = '#filter-species, #filter-condition, #filter-tissue';
        for (const select of filterForm.querySelectorAll(filterSelects)) {
            const label = select.closest('.filter-group')?.querySelector('label');
            if (label) label.htmlFor = select.id;
        }
        filterForm.addEventListener('change', event => {
            if (event.target.matches(filterSelects)) filterForm.requestSubmit();
        });
    }

    const page = browse.querySelector('.pagination__input-group input[name="page"]');
    page?.setAttribute('aria-label', 'Page number');
})();
