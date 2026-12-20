// Updated TED estimates belong to the original spots. Require a verified
// section and exact coverage, even when a barcode recurs across sections.
(() => {
    'use strict';
    const doi = '10.5281/zenodo.7562864';
    const names = {
        B:'B cell', Sebocyte:'Sebocyte', T:'T cell', Fibro:'Fibroblast', KC:'Keratinocyte', Langerhans:'Langerhans',
        Mast:'Mast cell', Endo:'Endothelial', HairFollicle:'Hair follicle',
        VSMC:'Vascular SMC', Myeloid:'Myeloid', Melanocyte:'Melanocyte', Lymphatic:'Lymphatic'
    };
    function requireMatch(ok) {
        if (!ok) throw Error('Unverified author RNA fractions');
    }
    function parse(text, map, regions, entry) {
        const lines = text.split('\n');
        requireMatch(lines.pop() === '' && lines.length === map.ids.length + 1);
        const header = lines.shift().split('\t');
        const types = header.slice(6,-1);
        requireMatch(header.slice(0,6).join() === 'dataset,geo_sample,author_sample,spot,pixel_x,pixel_y' &&
            header.at(-1) === 'source_doi' && types.includes('KC') &&
            new Set(types).size === types.length && types.every(t => Object.hasOwn(names,t)));
        let matched = 0;
        const rows = lines.map((line,i) => {
            const fields = line.split('\t');
            const metadata = [map.dataset,regions.gsm,regions.sample,map.ids[i],String(map.x[i]),String(map.y[i])];
            requireMatch(fields.length === header.length && fields.at(-1) === doi &&
                metadata.every((value,j) => value === fields[j]));
            const cells = fields.slice(6,-1);
            if (regions.codes[i] === -1) {
                requireMatch(cells.every(v => v === ''));
                return null;
            }
            const row = cells.map(Number);
            requireMatch(cells.every(v => v.trim() !== '') && row.every(v => v >= 0 && v <= 1) &&
                Math.abs(row.reduce((a,b) => a+b,0) - 1) < 1e-12);
            matched++;
            return row;
        });
        requireMatch(matched === entry.n);
        const downloadUrl = 'data:text/tab-separated-values;charset=utf-8,' + encodeURIComponent(text);
        return {
            types, names,
            layer(type) {
                const column = types.indexOf(type);
                requireMatch(column >= 0);
                return {
                    title:(type === 'VSMC' ? 'Vascular smooth muscle' : names[type]) + ' · estimated RNA share',
                    values:rows.map(row => row && row[column] * 100),
                    note:'Updated BayesPrism (TED) estimates for ' + regions.sample + ' (' + regions.gsm +
                        '). The map shows percentages. The TSV contains the original fractions from 0 to 1 for all cell types, ordered by the public spots.'
                };
            },
            describe(parent) {
                parent.textContent = 'The authors estimated each cell type’s share of spot RNA. Grey spots have no estimate. ';
                const link = (label,url) => {
                    const el = document.createElement('a');
                    el.textContent = label;
                    el.href = url;
                    return el;
                };
                const download = link('Download all fractions (TSV)',downloadUrl);
                download.download = regions.gsm + '-author-rna-fractions.tsv';
                const source = link('Sidhu & Prystupa (2023)','https://doi.org/' + doi);
                const license = link('CC BY 4.0','https://creativecommons.org/licenses/by/4.0/');
                for (const a of [source,license]) {
                    a.target = '_blank';
                    a.rel = 'noopener noreferrer';
                }
                parent.append(download,' · ',source,' · ',license);
            }
        };
    }
    function section(map, regions) {
        const entry = window.STFractionIndex?.[map.dataset];
        if (!entry || !regions || entry.gsm !== regions.gsm || entry.sample !== regions.sample ||
            !/^GSM\d{7}$/.test(entry.gsm) || !/^[0-9a-f]{64}$/.test(entry.sha256)) return null;
        const url = '/assets/spatial-fractions-' + entry.gsm + '-' + entry.sha256.slice(0,12) + '.txt';
        return async signal => {
            const result = await window.readSpatialResource(url,{signal});
            requireMatch(result.ok);
            const bytes = await result.arrayBuffer();
            const hash = await crypto.subtle.digest('SHA-256',bytes);
            requireMatch(Array.from(new Uint8Array(hash),b => b.toString(16).padStart(2,'0')).join('') === entry.sha256);
            return parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes),map,regions,entry);
        };
    }
    window.STAuthorFractions = Object.freeze({section});
})();
