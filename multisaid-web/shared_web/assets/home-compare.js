// Reuse the exact catalogs consumed by the two viewers. Never combine assays
// on different assemblies or interpret one study as the other's control.
(() => {
    'use strict';
    const form = document.getElementById('hc-form');
    const {STScopeData, SpatialPublicMetadata, STTissueIndex, epigenomicsTracks} = window;
    if (!form || !STScopeData || !epigenomicsTracks?.libraries) return;

    const species = form.querySelector('#hc-species');
    const target = form.querySelector('#hc-target');
    const switches = [...form.querySelectorAll('.hc-switch button')];
    const context = form.querySelector('.hc-context');
    const grid = form.querySelector('.hc-pair');
    const assemblies = {human:'GRCh38', mouse:'GRCm38'};
    const initial = {
        spatial: {
            human:['human:GSE312129:SSC1', 'human:GSE206391:P15509_1001_1'],
            mouse:['mouse:GSE178758:V19N18-025-A1', 'mouse:GSE306162:GSM9194282']
        },
        tracks: {
            human:['GSM3633635','GSM3020119'],
            mouse:['GSM7295284','GSM1501997']
        }
    };
    const sorter = new Intl.Collator('en', {numeric:true});
    const created = (tag, parent, text = '') => {
        const e = document.createElement(tag);
        e.textContent = text;
        parent.append(e);
        return e;
    };
    const pick = (host, label, index) => {
        const field = created('label', host);
        const title = created('span', field, label);
        const select = created('select', field);
        const name = value => {
            title.textContent = value;
            select.setAttribute('aria-label', value + ' ' + (index + 1));
        };
        name(label);
        return {select, name};
    };
    const setOptions = (select, choices, preferred) => {
        select.replaceChildren(...choices.map(([id, name]) => new Option(name, id)));
        if (choices.some(([id]) => id === preferred)) select.value = preferred;
    };
    const label = (...parts) => parts.filter(Boolean).join(' · ');
    const fields = [0,1].map(i => {
        const column = created('div', grid);
        const preview = created('div', column);
        preview.className = 'hc-preview';
        const choices = created('div', column);
        const study = pick(choices, 'Study', i);
        const sample = pick(choices, 'Sample', i);
        const info = created('p', choices);
        const roi = created('a', choices, 'Select a region ↗');
        roi.setAttribute('aria-label', 'Select a region in sample ' + (i + 1));
        return {preview, study:study.select, sample:sample.select, rename:sample.name, info, roi};
    });
    const preferences = new Map();
    let spatial = true, rows, studies, stateKey;
    const mode = () => spatial ? 'spatial' : 'tracks';
    const ids = () => fields.map(f => f.sample.value);
    const save = () => preferences.set(stateKey, {ids:ids(), target:target.value});
    function linkRegion(field) {
        const query = new URLSearchParams({dataset:field.sample.value});
        const gene = target.value.trim();
        if (gene && !gene.includes(':')) query.set('gene', gene);
        field.roi.href = '/assays/spatial/regions.html?' + query + '#roi-selection';
    }
    function preview(field, row, initiated) {
        const {preview, roi, info} = field;
        field.cancel?.();
        preview.replaceChildren();
        roi.hidden = !spatial;
        if (!spatial) {
            created('span', preview, row.mark || row.assay);
            created('small', preview, row.mark ? row.assay : 'DNA methylation');
            info.textContent = label(row.tissue, row.condition, row.frip < .01 && 'FRiP <1%');
            return;
        }
        const tissue = STTissueIndex?.[row.id];
        info.textContent = label(row.platform, row.condition, row.site || row.tissue);
        linkRegion(field);
        if (/GeoMx/i.test(row.platform)) {
            created('span', preview, STScopeData[row.id].map + ' areas');
            created('small', preview, 'Compare by area ID');
            roi.textContent = 'Select areas ↗';
            return;
        }
        roi.textContent = 'Select a region ↗';
        if (!tissue) {
            created('span', preview, row.platform);
            created('small', preview, 'No registered image');
            return;
        }
        const image = created('img', preview);
        image.alt = tissue.stain + ' · ' + row.name;
        image.loading = initiated ? 'eager' : 'lazy';
        created('small', preview, tissue.stain);
        if (tissue.dapi) {
            info.append(' · Approximate H&E alignment. DAPI is available in the region viewer.');
        }
        if (['Cell outlines','Nuclear outlines'].includes(tissue.stain)) {
            info.append(' · ' + tissue.method);
        }
        if (row.study === 'S-BIAD2376') {
            const credit = created('small', info, tissue.microns
                ? ' · DAPI thumbnail sampled and contrast adjusted from '
                : ' · Segmentation rendered from ');
            const study = created('a', credit, 'Paula Restrepo and Andrew L. Ji');
            study.href = 'https://doi.org/10.6019/S-BIAD2376';
            credit.append(' · ');
            const license = created('a', credit, 'CC BY 4.0');
            license.href = 'https://creativecommons.org/licenses/by/4.0/';
            for (const link of [study,license]) {
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
            }
        }
        const done = initiated && window.MultiSAIDLoading?.start('Loading spatial reference…');
        const finish = () => {
            done && done();
            field.cancel = null;
            image.onload = image.onerror = null;
        };
        field.cancel = () => { finish(); image.removeAttribute('src'); };
        image.onload = finish;
        image.onerror = () => {
            finish();
            preview.replaceChildren();
            created('small', preview, 'Image unavailable');
        };
        image.src = '/assets/st-histology/' + tissue.file + '.webp';
    }
    function populate(field, id, initiated) {
        const choices = studies.get(field.study.value);
        setOptions(field.sample, choices.map(r => [r.id, r.name]), id);
        preview(field, rows.get(field.sample.value), initiated);
    }
    function updateStudy(i, preferred) {
        const field = fields[i];
        const except = i ? fields[0].study.value : '';
        const choices = [...studies].filter(([id]) => id !== except)
            .sort(([a],[b]) => sorter.compare(a,b))
            .map(([id,group]) => [id, spatial ? id : label(id, group[0].assay)]);
        setOptions(field.study, choices, rows.get(preferred)?.study);
    }
    function mount(initiated) {
        const ref = assemblies[species.value];
        const previous = preferences.get(mode() + '-' + species.value);
        const preferred = previous?.ids || initial[mode()][species.value];
        const gene = target.value.trim();
        stateKey = mode() + '-' + species.value;
        rows = new Map();
        studies = new Map();
        for (const [id, data] of Object.entries(spatial ? STScopeData : epigenomicsTracks.libraries)) {
            if (spatial ? !id.startsWith(species.value + ':') : data.excluded || data.assembly !== ref) continue;
            const [,condition,tissue,site] = SpatialPublicMetadata?.[id] || [];
            const row = spatial ? {id, study:data.study, platform:data.platform, name:id.split(':').slice(2).join(':'), condition,tissue,site}
                : {...data,id,name:label(id,data.mark || data.assay)};
            rows.set(id, row);
            if (!studies.has(row.study)) studies.set(row.study, []);
            studies.get(row.study).push(row);
        }
        if (studies.size < 2) { form.hidden = true; return; }
        switches.forEach(button => button.setAttribute('aria-pressed', String(button.value === mode())));
        target.setCustomValidity('');
        target.value = previous?.target ?? (gene && !/^krt14$/i.test(gene) && !gene.includes(':') ? gene :
            species.value === 'mouse' ? 'Krt14' : 'KRT14');
        form.querySelector('#hc-target-label').textContent = spatial ? 'Gene' : 'Gene or interval';
        context.textContent = spatial ?
            studies.size + ' studies · ' + rows.size + ' samples. Expression coverage varies by panel. Add more samples in the comparison view.' :
            ref + ' · ' + studies.size + ' studies · ' + rows.size + ' libraries. Exploratory tracks under QC review. Each library has its own scale.';
        fields.forEach((field,i) => {
            field.rename(spatial ? 'Sample' : 'Library');
            updateStudy(i, preferred[i]);
            populate(field, preferred[i], initiated);
        });
        form.hidden = false;
        save();
    }
    fields.forEach((field,i) => {
        field.study.onchange = () => {
            populate(field, null, true);
            if (!i) {
                const prior = fields[1].sample.value;
                updateStudy(1, prior);
                if (fields[1].study.value !== rows.get(prior).study) populate(fields[1], null, true);
            }
            save();
        };
        field.sample.onchange = () => { preview(field, rows.get(field.sample.value), true); save(); };
    });
    switches.forEach(button => button.onclick = () => {
        if (button.value === mode()) return;
        spatial = button.value === 'spatial';
        mount(true);
    });
    species.onchange = () => mount(true);
    target.oninput = () => {
        target.setCustomValidity('');
        if (spatial) fields.forEach(linkRegion);
        save();
    };
    form.onsubmit = event => {
        event.preventDefault();
        const gene = target.value.trim();
        if (!gene || (spatial && gene.includes(':'))) {
            target.setCustomValidity(spatial ? 'Enter a gene symbol or ID.' : 'Enter a gene or genomic interval.');
            target.reportValidity();
            return;
        }
        const [a,b] = ids();
        if (!rows.has(a) || !rows.has(b) || rows.get(a).study === rows.get(b).study) {
            context.textContent = 'Select samples from two different studies.';
            return;
        }
        const destination = new URL(spatial ? '/assays/spatial/cross-study.html' : '/assays/methylation/', location.origin);
        destination.search = new URLSearchParams(spatial ? {dataset:a,compare:b,gene,topic:'expression'} :
            {analysis:'landscape',assembly:assemblies[species.value],tracks:[a,b].join(','),[gene.includes(':')?'locus':'gene']:gene});
        location.assign(destination.href);
    };
    mount(false);
})();
