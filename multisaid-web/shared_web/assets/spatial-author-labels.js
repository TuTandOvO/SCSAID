// Study annotations stay on the original spot axis, even when the composition
// layer uses pooled observations. A tissue region never supplies a cell label.
(() => {
    'use strict';
    const studies = {
        GSE202011: {
            source: 'Data File S3',
            url: 'https://www.ebi.ac.uk/biostudies/files/S-EPMC10502701/NIHMS1915255-supplement-data_file_S3.xlsx',
            numbered: true,
            description: 'Each region groups spots with similar expression. A spot may contain several cell types.',
            method: 'Cluster numbers and names follow Data File S3'
        },
        GSE206391: {
            source: 'Supplementary Fig. 3A',
            url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC9747967/#MOESM4',
            description: 'The authors assigned tissue layers to selected spots expressing immune markers. DERdepth indicates depth in the dermis.',
            method: 'Tissue layers follow Supplementary Fig. 3A, including spots near the epidermal boundary'
        },
        GSE241124: {
            source: 'GEO AnnoType',
            url: 'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE241124',
            description: 'These names describe expression patterns. Even intact skin has spots labeled Wound_edges.',
            method: 'Region names follow the authors’ AnnoType column'
        }
    };

    async function match(dataset, map) {
        const study = dataset.split(':')[1];
        const info = studies[study];
        const index = window.STAuthorRegionData;
        const data = study === 'GSE202011' ? index : index?.studies?.[study];
        const row = data?.sections?.[dataset];
        const unit = study === 'GSE206391' ? 'source_pixel_coordinates' : 'full-resolution image pixels';
        if (!row || !info || map.unit !== unit || !globalThis.crypto?.subtle || map.dataset !== dataset ||
            map.kind !== 'points' || map.access !== 'public' || map.public_admission !== 'public' ||
            row.axis !== map.axis_key || row.codes.length !== map.ids?.length ||
            map.x?.length !== row.codes.length || map.y?.length !== row.codes.length) return null;

        // Compare the exact ordered IDs, pixels and original study names,
        // including the positions of all gaps, before enabling display or export.
        const text = JSON.stringify([dataset, map.ids, map.x, map.y, row.gsm, row.sample, data.labels, row.codes]);
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
        const key = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,'0')).join('');
        if (key !== row.check) return null;
        const codes = Array.from(row.codes, letter => letter === '.' ? -1 : letter.charCodeAt(0) - 65);
        if (codes.some(code => code < -1 || code >= data.labels.length)) return null;
        return {
            title: 'Author regions', codes, labels: data.labels, sample: row.sample, gsm: row.gsm,
            info, note: info.method + ' for ' + row.sample + ' (' + row.gsm + ').'
        };
    }

    window.STAuthorLabels = Object.freeze({
        // The ordinary domain and expression maps also work without this layer.
        layer: (dataset, map) => match(dataset, map).catch(() => null)
    });
})();
