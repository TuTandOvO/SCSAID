(() => {
    'use strict';

    const unavailable = 'Data not yet connected';
    const status = explanation => `<p class="st-status"><strong>${unavailable}.</strong> ${explanation}</p>`;
    const toolbar = (...controls) => `<div class="st-toolbar">${controls.join('')}</div>`;
    const select = (label, options = []) => `<label>${label}<select disabled>
        <option>Unavailable</option>${options.map(value => `<option>${value}</option>`).join('')}
    </select></label>`;
    const sample = (label = 'Sample') => `<label>${label}<select disabled><option data-st-sample-label>No sample selected</option></select></label>`;
    const search = label => `<label>${label}<input type="search" disabled></label>`;
    const range = label => `<label>${label}<input type="range" disabled></label>`;
    const checkbox = label => `<label><input type="checkbox" disabled> ${label}</label>`;
    const buttons = (...labels) => labels.map(label => `<button type="button" disabled>${label}</button>`).join('');
    const zoom = () => buttons('Zoom +', 'Zoom −', 'Reset');
    const detail = (label, note) => `<details><summary>${label}</summary><p>${note}</p></details>`;
    const card = (title, content) => `<div class="st-card"><h3>${title}</h3>${content}</div>`;
    const chart = (description, note = unavailable) => `<figure class="st-empty" aria-label="${description}"><figcaption>${note}</figcaption></figure>`;
    const grid = (left, right, modifier = '') => `<div class="st-result-grid ${modifier}">${left}${right}</div>`;
    const table = (label, columns) => `<div class="st-table-scroll" tabindex="0" aria-label="${label}"><table aria-label="${label}">
        <thead><tr>${columns.map(column => `<th scope="col">${column}</th>`).join('')}</tr></thead>
        <tbody><tr><td colspan="${columns.length}">${unavailable}.</td></tr></tbody>
    </table></div>`;

    function deg() {
        return `${detail('Methodology', 'Differential expression requires a defined contrast, independent biological replicates and adjusted significance values.')}
            <h3>Analysis Filters</h3>
            ${toolbar(select('Study / Cohort'), select('Comparison'), select('Cell Type'), search('Gene Search'),
                select('FDR cutoff', ['0.01', '0.05', '0.1']), select('|log2FC| cutoff', ['0.5', '1', '1.5', '2']))}
            ${status('A validated differential expression contrast is required.')}
            <dl class="st-deg-counts">
                <div><dt>Upregulated</dt><dd>—</dd></div>
                <div><dt>Downregulated</dt><dd>—</dd></div>
                <div><dt>Not Significant</dt><dd>—</dd></div>
            </dl>
            ${card('Volcano Plot', chart('Volcano plot'))}
            ${card('DEG Table', `${toolbar(select('Regulation', ['Upregulated', 'Downregulated', 'Not Significant']))}
                ${table('Differentially expressed genes', ['Gene', 'log2FC', 'Adjusted P', 'Regulation'])}
                ${toolbar(buttons('Previous', 'Next'))}`)}
            <h3>Gene Details</h3>
            ${grid(card('Expression Comparison', chart('Expression by group', 'Available after selecting a gene from a connected contrast.')),
                card('Spatial Expression Maps', `${toolbar(zoom())}
                    ${grid(chart('Reference group spatial expression'), chart('Comparison group spatial expression'))}`), 'wide-right')}`;
    }

    function svgGo() {
        return `${detail('Methodology', 'Spatial variability statistics use measured genes and a spatial graph. GO enrichment requires a versioned annotation and the measured gene background.')}
            ${toolbar(sample('Sample / Technology'), select('SVG Method', ['Moran’s I · binary radius graph']),
                select('SVG FDR cutoff', ['0.001', '0.01', '0.05', '0.1']))}
            ${status('Spatially variable gene rankings and GO enrichment results are required.')}
            ${grid(card('SVG Ranking Table', `${toolbar(search('Search candidate gene'))}
                    ${table('Spatially variable gene rankings', ['Gene', 'Moran’s I', 'Adjusted P'])}`),
                card('Spatial Expression', `${toolbar(select('Display Mode', ['Spot View', 'Hexagon View', 'Smoothed View', 'Cell Expression View']))}
                    <div data-st-live-slot></div>`), 'wide-right')}
            ${card('GO Enrichment · gene-set overview', `${toolbar(select('Ontology', ['All', 'BP', 'MF', 'CC']),
                select('GO FDR cutoff', ['0.001', '0.01', '0.05', '0.1', '1']), select('Top N Terms', ['10', '15', '20', '30']),
                search('Search GO term / ID'))}${chart('GO enrichment dot plot')}`)}
            ${card('GO Results Table', table('GO enrichment results', ['GO ID', 'Description', 'Ontology', 'GeneRatio', 'Count', 'Adjusted P', 'Associated Genes']))}
            ${card('Interactive Gene–GO Network', `${toolbar(zoom(), buttons('Clear Selection'))}${chart('Gene–GO network')}
                <h4>Associated Genes</h4><p>Available after selecting a term from connected GO results.</p>`)}`;
    }

    function pathways() {
        return `${toolbar(sample(), select('Pathway score display', ['Mean normalized gene-set expression', 'Mean expression, sample-centered']),
                select('Spatial variability method', ['Moran’s I · radius graph 65 µm']), select('FDR cutoff', ['0.01', '0.05', '0.1']),
                select('Evidence filter', ['Include untested candidates', 'Tested FDR-pass only']))}
            ${detail('Methodology · activity vs spatial variability', 'Pathway scores summarize measured genes. Spatial variability tests require those scores and a valid spatial graph.')}
            ${status('Pathway scores, spatial variability rankings and region annotations are required.')}
            ${grid(card('SVP Ranking Table', `${toolbar(search('Search pathway'))}
                    ${table('Spatially variable pathway rankings', ['Pathway Name', 'Moran’s I', 'Adjusted P', 'Gene Count'])}`),
                card('Pathway Spatial Map', `${toolbar(select('Display', ['Spot View', 'Hexagon View', 'Smoothed View', 'Cell View']), zoom(), buttons('Clear Region'))}
                    ${chart('Pathway score spatial map')}`), 'wide-right')}
            ${card('Pathway × Region Heatmap', `${toolbar(select('Top pathways', ['10', '15', '20']),
                select('Column order', ['Moran’s I descending', 'Activity pattern (peak domain)', 'Pathway name']))}
                ${chart('Pathway scores by region')}
                ${detail('Heatmap methodology &amp; annotation provenance', 'Heatmap columns require spatial region annotations aligned to the sample and its pathway scores.')}`)}`;
    }

    function domains(visium) {
        const fields = ['Domain ID', 'Biological Annotation', visium ? 'Spot Count' : 'Cell Count', 'Percentage of Sample',
            'Top Marker Genes', 'Clustering Method', 'Annotation Confidence', 'Evidence / Crosswalk'];
        return `${toolbar(sample('Sample / Technology'), select('Domain display', ['H&amp;E + Domain Overlay', 'Domain Overlay']))}
            ${detail('Methodology · domain labels and descriptive markers', 'Domain labels must use the coordinates and observation identifiers from this sample. Descriptive markers summarize the connected labels.')}
            ${status('Spatial domain assignments and corresponding marker results are required.')}
            ${grid(card('Spatial Domain Map', '<div data-st-live-slot></div>'),
                card('Domain Information', `<table aria-label="Domain information"><tbody>
                    ${fields.map(field => `<tr><th scope="row">${field}</th><td>—</td></tr>`).join('')}
                </tbody></table>`), 'wide-left')}
            ${grid(card('Domain-specific Marker Ranking', `${toolbar(search('Search marker'))}
                    ${table('Domain marker rankings', ['Gene', 'log2FC', 'Mean Expr.', 'Detection %'])}`),
                card('Domain × Marker Gene Dot Plot', chart('Domain by marker gene dot plot')), 'wide-right')}
            ${card('Spatial Expression Map', `${toolbar(select('Display', ['H&amp;E + Spots', 'Hexagon View', 'Smoothed View', 'Cell Expression View']), zoom())}
                ${chart('Selected domain marker spatial expression', 'Available after selecting a marker from connected domain results.')}`)}`;
    }

    function niches(visium) {
        return `${toolbar(sample())}
            ${detail('Methodology &amp; interpretation', 'Niche assignments depend on a spatial neighborhood graph and validated cell labels or abundance estimates.')}
            ${status('Niche assignments, composition and marker results are required.')}
            ${grid(card('Niche Spatial Map', `${toolbar(buttons('Zoom +', 'Zoom −', 'Reset View', 'Clear cell-type highlight'))}${chart('Spatial niche assignments')}`),
                card('Niche × Cell-type Composition', `${toolbar(select('View', ['Heatmap', 'Stacked Bar Plot']),
                    select('Metric', ['Composition', 'Enrichment ratio']))}${chart('Niche by cell-type composition')}`), 'wide-left')}
            <h3>${visium ? 'Niche-associated Spot-level Markers' : 'Cell-type-specific Niche Marker Comparison'}</h3>
            ${toolbar(select('Niche'), select('Cell Type'), select('Comparison', ['Other niches']), search('Gene search'),
                select('Sort', ['Effect size ↓', 'Gene A–Z', 'Mean expression ↓']))}
            ${grid(card('Niche Marker Table', table('Niche markers', ['Gene', 'log2FC', 'Mean', 'Detection %'])),
                card('Effect size vs Mean Expression', chart('Niche marker comparison plot')))}
            ${card('Spatial Expression', `${toolbar(select('Display', ['Spot View', 'Cell Expression', 'Hexagon View', 'Smoothed View']), zoom())}
                ${chart('Selected niche marker spatial expression', 'Available after selecting a gene from connected niche results.')}`)}`;
    }

    function distribution() {
        return `${toolbar(sample(), select('View', ['Spatial Map', 'Density Map', 'Composition', 'Enrichment']))}
            ${status('Validated cell-type assignments or abundance results are required.')}
            ${card('Cell-type Spatial Map', chart('Spatial distribution of cell types'))}`;
    }

    function neighborhood(visium) {
        const cutoff = visium ? 'Spot graph cutoff (µm)' : 'Distance cutoff (µm)';
        const heatmap = visium ? 'Abundance Association Heatmap' : 'Enrichment Heatmap';
        const pairs = visium ? 'Ranked Cell-type Abundance Pairs' : 'Ranked Cell Pairs · Homo + Hetero';
        return `${toolbar(sample(), select(cutoff))}
            ${detail('Methodology', 'Neighborhood results require real spatial coordinates, a defined graph and appropriate cell labels or spot abundances.')}
            ${status('A validated spatial neighbor graph and neighborhood results are required.')}
            ${grid(card(heatmap, chart('Neighborhood enrichment heatmap')),
                card(pairs, chart('Ranked neighborhood pairs')), 'wide-right')}
            ${card('Spatial Neighbor Viewer', `${toolbar(buttons('Zoom In', 'Zoom Out', 'Reset View'),
                select('Drag mode', ['Pan canvas', 'Select ROI']), checkbox('Show edges'), range('Edge Width'), range('Edge Opacity'))}
                ${chart('Selected neighborhood pair in tissue', 'Available after selecting a pair from connected neighborhood results.')}`)}`;
    }

    function cci(visium) {
        const network = visium ? 'Spot-level Interaction Network · region aggregates' : 'Communication Network';
        return `${toolbar(sample())}
            ${detail('Shared data &amp; candidate rules', 'Ligand–receptor results require the annotation release, sender and receiver identities, and the spatial evidence supporting each reported interaction.')}
            ${status('Validated ligand–receptor interaction results are required.')}
            ${toolbar(buttons('Reset / Show All'))}
            ${grid(card(network, chart('Directional interaction network')),
                card('LR Interaction Matrix', chart('Ligand–receptor interaction matrix')), 'wide-right')}
            ${card('Interactive Spatial CCI Viewer', `${toolbar(buttons('Clear LR Selection', 'Zoom In', 'Zoom Out', 'Reset View', 'Show entire tissue', 'Focus on Hotspot'))}
                ${toolbar(checkbox('Show links'), checkbox('Show ROI'), range(visium ? 'Spot size' : 'Cell size'), range('Tissue opacity'))}
                ${chart('Selected interaction in tissue', 'Available after selecting a direction or ligand–receptor pair from connected results.')}`)}`;
    }

    function gradients() {
        return `${toolbar(sample())}
            ${detail('Spatial Reference / Methodology', 'A spatial gradient requires a documented coordinate reference, tissue regions and a measured or validated quantity along the reference axis.')}
            ${toolbar(select('Analysis Target', ['Gene Expression', 'Cell-type Abundance']))}
            ${status('An annotated tissue reference and gradient results are required.')}
            <h3>1. Tissue regions &amp; spatial reference</h3>
            ${grid(card('Region Annotation Map', chart('Annotated regions in tissue')),
                card('Region Composition Along Spatial Axis', chart('Region composition along the spatial axis')))}
            ${toolbar(buttons('Clear selection'))}
            ${detail('Spatial reference &amp; visualization provenance', 'Region boundaries, axis direction and units follow the connected spatial reference.')}
            ${card('2. Multi-gene Gradient Heatmap', `${toolbar(select('Gene order', ['Pattern', 'Peak position', 'End-to-start change']))}
                ${chart('Binned gradient heatmap')}`)}
            <h3>3. Selected gene in the tissue region</h3>
            ${grid(card('Spatial Expression Map', `${toolbar(zoom())}${chart('Selected gradient in tissue')}`),
                card('Expression Gradient Curve', chart('Expression along the spatial axis')))}`;
    }

    const panels = new Map([
        ['deg', deg], ['svg-go', svgGo], ['pathways', pathways], ['domains', domains], ['niches', niches],
        ['cell-distribution', distribution], ['neighborhood', neighborhood], ['cci', cci], ['gradients', gradients],
    ]);

    function mount(root, record) {
        const identifier = record?.sample || record?.id;
        const technology = record?.technology || record?.platform;
        const label = typeof record === 'string' ? record : [identifier, technology].filter(Boolean).join(' · ');
        const visium = /\bvisium\b/i.test(technology || label);
        for (const panel of root.querySelectorAll('[data-st-panel]')) {
            const render = panels.get(panel.dataset.stPanel);
            if (!render) continue;
            const layout = visium ? "visium" : "other";
            if (panel.dataset.stPanelLayout !== layout) {
                panel.innerHTML = render(visium);
                panel.dataset.stPanelLayout = layout;
            }
            if (label) {
                const option = panel.querySelector('[data-st-sample-label]');
                if (option) option.textContent = label;
            }
        }
    }

    window.MultiSAIDSpatialPanels = {mount};
})();
