// Selected cytokine-positive spots only. Use the validated native section
// geometry without requiring the spot to also have a tissue label.
(() => {
    'use strict';
    const doi = '10.1038/s41467-022-35319-w';
    const groups = [
        ['apc','APCs'], ['lymphoid','Lymphoid & Mast'],
        ['dermal','Dermal non-immune'], ['epidermal','Epidermal non-immune']
    ];
    function section(map, regions) {
        const data = window.STTangramData?.[map?.dataset];
        if (!data || !regions || data.gsm !== regions.gsm || data.axis !== map.axis_key ||
            map.access !== 'public' || map.public_admission !== 'public' || map.kind !== 'points' ||
            data.version !== map.version || map.unit !== 'source_pixel_coordinates' ||
            regions.sample !== map.dataset.split(':')[2].replace(/_\d+$/,'') ||
            ![map.ids,map.x,map.y].every(a => Array.isArray(a) && a.length === data.size) ||
            !Array.isArray(data.rows) || !data.rows.length) return null;
        const bySpot = new Map();
        for (const [point,row] of data.rows.entries()) {
            if (!Array.isArray(row) || row.length !== 9) return null;
            const [i,id,x,y,count,...raw] = row;
            const weights = raw.map(Number);
            const total = weights.reduce((a,b) => a+b,0);
            if (!Number.isInteger(i) || i < 0 || i >= data.size || bySpot.has(i) ||
                id !== map.ids[i] || map.x[i] !== x || map.y[i] !== y ||
                !Number.isInteger(count) || count <= 0 || !raw.every(v => typeof v === 'string' && v.trim()) ||
                !weights.every(v => v >= 0 && v <= 1) || total <= .995 || total > 1) return null;
            bySpot.set(i, {point, count, weights, raw});
        }
        const layers = Object.fromEntries(groups.map(([slug,name],col) => [
            'tangram-' + slug, {
                title: name + ' · Tangram',
                values: map.ids.map((_,i) => bySpot.get(i)?.weights[col] ?? null),
                note: 'The authors grouped modeled cell types into four categories. APCs are antigen-presenting cells. ' +
                    'The weights may sum to less than one. They do not establish cell identities, cell counts or RNA fractions. ' +
                    'The Source Data worksheets report broader groups than the lymphoid detail in the figure.',
                group: col
            }
        ]));
        function tsv() {
            const headings = ['dataset','geo_sample','author_sample','spot','pixel_x','pixel_y',
                'transcript','location_sheet','weights_sheet','source_point','transcript_count',
                'weight_apcs','weight_lymphoid_and_mast','weight_dermal_nonimmune','weight_epidermal_nonimmune',
                'source_doi','map_version'];
            const rows = map.ids.map((id,i) => {
                const item = bySpot.get(i);
                return [map.dataset,data.gsm,regions.sample,id,map.x[i],map.y[i],data.gene,
                    '4'+data.locations,'4'+data.weights,item?.point ?? '',item?.count ?? '',
                    ...(item?.raw ?? ['','','','']),doi,map.version].join('\t');
            });
            return [headings.join('\t'),...rows,''].join('\n');
        }
        return {data, layers, bySpot, tsv};
    }

    function link(label,url) {
        const a = document.createElement('a');
        a.textContent = label;
        a.href = url;
        return a;
    }

    function related(dataset, parent) {
        if (!dataset.startsWith('human:GSE206391:') || !parent || !window.STTangramData) return;
        const box = document.createElement('div');
        box.className = 'study-brief__item';
        const label = document.createElement('span');
        label.className = 'study-brief__label';
        label.textContent = 'Tangram weights';
        const list = document.createElement('div');
        list.className = 'study-brief__value';
        for (const [target,data] of Object.entries(window.STTangramData)) {
            const dest = new URL('details.html',location.href);
            dest.searchParams.set('dataset',target);
            dest.searchParams.set('layer','tangram-apc');
            dest.hash = 'spatial-map';
            if (list.childNodes.length) list.append(' · ');
            list.append(link(data.gene + ' (' + data.rows.length + ' spots)',dest.href));
        }
        box.append(label,list);
        parent.append(box);
    }

    function controls(table, select, summary, readings, choose) {
        const {data,bySpot} = table;
        select.replaceChildren(new Option('Select a spot',''));
        for (const [index,item] of bySpot) {
            const n = item.count;
            select.add(new Option('Point ' + item.point + ' · ' + n + ' transcript' + (n === 1 ? '' : 's'),index));
        }
        select.onchange = () => choose(select.value === '' ? -1 : Number(select.value));
        const cells = groups.map(([,name]) => {
            const box = document.createElement('div');
            const title = document.createElement('dt');
            const weight = document.createElement('dd');
            title.textContent = name;
            box.append(title,weight);
            readings.append(box);
            return weight;
        });
        const download = link('Download weights (TSV)', '#');
        download.download = data.gsm + '-tangram-weights.tsv';
        download.onclick = () => {
            const url = URL.createObjectURL(new Blob([table.tsv()],{type:'text/tab-separated-values;charset=utf-8'}));
            download.href = url;
            setTimeout(() => URL.revokeObjectURL(url),10000);
        };
        const source = link('Source Data 4' + data.locations + ' and 4' + data.weights,
            'https://pmc.ncbi.nlm.nih.gov/articles/PMC9747967/#MOESM4');
        const license = link('CC BY 4.0','https://creativecommons.org/licenses/by/4.0/');
        for (const a of [source,license]) {
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
        }
        return {
            show(visible) {
                select.parentElement.hidden = !visible;
                if (!visible) {readings.hidden=true;return;}
                summary.textContent = 'Model weights for ' + bySpot.size + ' selected ' + data.gene +
                    '-positive spots. Outlines mark scored spots. Grey spots have no published weight. ' +
                    'Weights are not percentages or cell counts. ';
                summary.append(download,' · Schäbitz et al. (2022) · ',source,' · ',license);
            },
            inspect(index, col) {
                const item = bySpot.get(index);
                select.value = item ? String(index) : '';
                readings.hidden = false;
                cells.forEach((cell,i) => {
                    cell.textContent = item ? String(Number(item.weights[i].toPrecision(6))) : '—';
                    cell.title = item ? item.raw[i] : 'No selected weight';
                    cell.parentElement.classList.toggle('ov-current-weight',i===col);
                });
                if (!item) return '';
                return '\nPoint ' + item.point + ' · ' + data.gene + ' transcripts ' + item.count;
            }
        };
    }
    window.STTangram = Object.freeze({section, controls, related});
})();
