'use strict';

const atacSources = window.atacSources;
const prefix = '/api/review/atac/';
const byId = id => document.getElementById(id);
const form = byId('review-form');
const resultArea = byId('review-results');
const indexStatus = byId('index-status');
const status = byId('results-status');
const canvas = byId('locus-chart');
const format = new Intl.NumberFormat('en-US');
const decimal = new Intl.NumberFormat('en-US', {maximumSignificantDigits: 5});
const colors = ['#2b7766', '#ae673d'];
const margin = 13;
const trackHeight = 51;
const pageSize = 80;
const maxOffset = 20_000;
const elementId = /^EH38E[0-9]+$/;
const natural = /^[0-9]{1,9}$/;
let catalog;
let pageData;
let activeQuery;
let request;
let retryLocus;
let selectedElement = null;
const inspector = window.createAtacElementInspector?.({onSelect: selectElement});

const ranking = window.createAtacIntervalRanking?.({
    api, pageSize, maxOffset,
    async inspect(fields, row, source) {
        // Keep the editor in sync with the result the user chose, even after unsent edits.
        for (const [id,key] of [['library','library'],['compare','compare'],['chrom','chrom'],
            ['region-start','start'],['region-end','end']]) byId(id).value = fields[key];
        syncComparisonOptions();
        syncChromosomeBounds();
        if (pageData?.offset===row.offset) inspector.select(row.element);
        else await query(fields,row.offset,{preferredId:row.element});
        if (selectedElement===row.element && document.activeElement===source) {
            byId('atac-element-select').focus({preventScroll:true});
            byId('atac-element-inspector').scrollIntoView({block:'center'});
        }
    },
});
const backLink = document.querySelector('.atac-review a.back-link');
if (backLink && new URL(backLink.href).searchParams.has('locus')) backLink.hash='genome';

function node(tag, value) {
    const element = document.createElement(tag);
    element.textContent = value;
    return element;
}

function retryButton(message, label, action) {
    const button = node('button', label);
    button.type = 'button';
    button.className = 'secondary';
    const container = document.createElement('div');
    container.hidden = true;
    container.append(button);
    button.addEventListener('click', action);
    message.after(container);
    return button;
}

const catalogRetry = retryButton(indexStatus, 'Retry catalog', boot);
const locusRetry = retryButton(status, 'Retry locus', () => retryLocus?.());

function hideRetry(button, message) {
    if (document.activeElement === button) {
        message.tabIndex = -1;
        message.focus({preventScroll: true});
    }
    button.parentElement.hidden = true;
}

function option(value, label) {
    const element = node('option', label);
    element.value = value;
    return element;
}

async function api(endpoint, params = null, signal = undefined) {
    const suffix = params ? `?${new URLSearchParams(params)}` : '';
    const finish = window.MultiSAIDLoading?.start('Loading ATAC evidence…', {signal, announce: false});
    try {
        const response = await fetch(prefix + endpoint + suffix, {signal, headers: {Accept: 'application/json'}});
        const data = await response.json().catch(() => { throw new Error('The reviewer returned an unavailable response.'); });
        if (!response.ok) throw new Error(data.error || 'The reviewer request failed.');
        return data;
    } finally {
        finish?.();
    }
}

function selectedFields() {
    return {library: byId('library').value, compare: byId('compare').value, chrom: byId('chrom').value,
        start: byId('region-start').value, end: byId('region-end').value};
}

function accessibleTable(page) {
    const columns = byId('element-columns');
    while (columns.children.length > 4) columns.lastElementChild.remove();
    for (const library of page.libraries) {
        const column = node('th', `${atacSources.label(library)} insertions`);
        column.scope = 'col';
        columns.append(column);
    }
    byId('element-rows').replaceChildren(...page.rows.map(row => {
        const tr = document.createElement('tr');
        const name = document.createElement('th');
        name.scope = 'row';
        if (inspector) {
            const select = node('button', row.element);
            select.type = 'button';
            select.dataset.atacElement = row.element;
            select.setAttribute('aria-label', `Inspect cCRE ${row.element}`);
            select.setAttribute('aria-pressed', String(row.element === selectedElement));
            name.append(select);
        } else {
            name.textContent = row.element;
        }
        tr.append(name, node('td', format.format(row.start0)), node('td', format.format(row.end0)), node('td', row.classes));
        row.insertions.forEach((hits, i) => {
            const cell = node('td', format.format(hits));
            cell.append(node('small', `${decimal.format(row.per_million_ccre_insertions[i])} per million`));
            tr.append(cell);
        });
        return tr;
    }));
}

function plotHeight(libraries) {
    return 54 + 82 * libraries.length;
}

function trackBottom(index) {
    return 88 + 82 * index;
}

function plotPosition(value, width, start, end) {
    const visible = Math.max(start, Math.min(end, value));
    return margin + (visible - start) * (width - 2 * margin) / (end - start);
}

function drawLocus() {
    if (!pageData || resultArea.hidden || byId('locus-figure').hidden) return;
    const width = canvas.clientWidth;
    if (width <= 2 * margin) return;
    const {rows, assembly, chrom, offset, start0, end0, libraries} = pageData;
    const height = plotHeight(libraries);
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    const g = canvas.getContext('2d');
    if (!g) return;
    g.scale(canvas.width / width, canvas.height / height);
    const max = Math.max(1, ...rows.flatMap(row => row.per_million_ccre_insertions));
    const position = value => plotPosition(value, width, start0, end0);
    const left = margin;
    const right = width - margin;
    const selected = rows.find(row => row.element === selectedElement);
    canvas.setAttribute('aria-label', `${assembly} ${chrom}:${format.format(start0)}–${format.format(end0)}. ` +
        `Regulatory elements ${format.format(offset + 1)}–${format.format(offset + rows.length)} on this page. ` +
        `Fragment endpoints per million assigned cCRE insertions for ${libraries.map(library => atacSources.label(library)).join(' and ')}.` +
        (selected ? ` Selected cCRE ${selected.element}.` : ''));
    g.font = `300 12px ${getComputedStyle(canvas).fontFamily}`;
    g.textAlign = 'left';
    libraries.forEach((library, i) => {
        const bottom = trackBottom(i);
        const markedStart = selected ? position(selected.start0) : null;
        const markedSpan = selected ? position(selected.end0) - markedStart : 0;
        if (selected) {
            g.fillStyle = 'rgba(51,122,183,.17)';
            g.fillRect(markedStart, bottom - trackHeight, markedSpan, trackHeight + 3);
        }
        g.fillStyle = '#394f44';
        g.fillText(atacSources.label(library), left, bottom - 63);
        g.textAlign = 'right';
        g.fillText(`${decimal.format(max)} per million`, right, bottom - 63);
        g.textAlign = 'left';
        g.strokeStyle = '#cdd7cb';
        g.beginPath();
        g.moveTo(left, bottom);
        g.lineTo(right, bottom);
        g.stroke();
        for (const row of rows) {
            const start = position(row.start0);
            const end = position(row.end0);
            if (row.insertions[i] === 0) {
                const marker = Math.max(2, end - start);
                g.strokeStyle = '#68756f';
                const markerStart = Math.max(left, Math.min(right - marker, (start + end - marker) / 2));
                g.strokeRect(markerStart, bottom - 4, marker, 4);
            } else {
                const bar = Math.max(1, row.per_million_ccre_insertions[i] * trackHeight / max);
                g.fillStyle = colors[i];
                g.fillRect(start, bottom - bar, Math.min(right - start, Math.max(1, end - start)), bar);
            }
        }
        if (selected) {
            g.strokeStyle = '#337ab7';
            g.lineWidth = 1;
            g.strokeRect(markedStart + 0.5, bottom - trackHeight + 0.5, Math.max(0, markedSpan - 1), trackHeight + 2);
        }
    });
    g.fillStyle = '#394f44';
    g.fillText(format.format(start0), left, height - 12);
    g.textAlign = 'right';
    g.fillText(format.format(end0), right, height - 12);
}

function selectElement(id) {
    if (!pageData || resultArea.hidden) return;
    selectedElement = id;
    for (const button of byId('element-rows').querySelectorAll('button[data-atac-element]')) {
        button.setAttribute('aria-pressed', String(button.dataset.atacElement === id));
    }
    drawLocus();
    shareLocus();
}

byId('element-rows').addEventListener('click', event => {
    const button = event.target.closest('button[data-atac-element]');
    if (button && !resultArea.hidden) inspector?.select(button.dataset.atacElement);
});

canvas.addEventListener('click', event => {
    if (!inspector || !pageData || resultArea.hidden) return;
    const {libraries, rows, start0, end0} = pageData;
    const rect = canvas.getBoundingClientRect();
    const width = canvas.clientWidth;
    const x = (event.clientX - rect.left) * width / rect.width;
    const y = (event.clientY - rect.top) * plotHeight(libraries) / rect.height;
    if (x < margin || x >= width - margin || !libraries.some((_, i) => {
        const bottom = trackBottom(i);
        return y >= bottom - trackHeight && y <= bottom + 4;
    })) return;
    const exact = [];
    const nearby = [];
    for (const row of rows) {
        const start = plotPosition(row.start0, width, start0, end0);
        const end = plotPosition(row.end0, width, start0, end0);
        if (x >= start && x < end) exact.push(row.element);
        else if (x >= start - 4 && x <= end + 4) nearby.push(row.element);
    }
    inspector.chooseAt(exact.length ? exact : nearby);
});

function render(page, preferredId) {
    pageData = page;
    selectedElement = inspector?.update(page, preferredId) ?? null;
    resultArea.hidden = false;
    byId('region-title').textContent = `${page.chrom}:${format.format(page.start0)}–${format.format(page.end0)}`;
    byId('library-summaries').replaceChildren(...page.libraries.map(library => {
        const summary = document.createElement('div');
        const source = atacSources.info(library);
        summary.append(node('dt', `${atacSources.label(library)} · ${library.study}`), node('dd', `${format.format(library.nuclei)} nuclei`));
        if (source.matrix) summary.append(node('dd', 'ATAC fragments · ' + source.atac + ' / Paired matrix · ' + source.matrix));
        const details = node('a', 'Open this locus in ATAC-seq');
        const range = {chrom:page.chrom, start:page.start0, end:page.end0};
        const aliases = [library.accession, source.atac].filter(Boolean);
        details.href = epigenomicsViewer.detail({
            dataset:library.accession, assembly:page.assembly, ...range,
            aliases:[...aliases, ...aliases.map(id => ['human',library.study,id].join(':'))],
            gene:atacSources.geneAt(range,page.assembly)
        });
        summary.append(details);
        const labels = library.gross_calls === null ? 'Paired scSAID labels unavailable' :
            `${format.format(library.gross_calls)} broad · ${format.format(library.fine_calls)} fine scSAID candidate calls`;
        summary.append(node('dd', labels));
        return summary;
    }));
    accessibleTable(page);
    byId('locus-figure').hidden = page.rows.length === 0;
    byId('previous-page').disabled = page.offset === 0;
    byId('next-page').disabled = page.next_offset === null;
    byId('page-label').textContent = page.rows.length ? `Elements ${page.offset + 1}–${page.offset + page.rows.length}` : 'No elements';
    status.textContent = page.rows.length ? '' : page.offset > 0
        ? 'No regulatory elements are available on this results page.' : 'No shared regulatory elements overlap this interval.';
    drawLocus();
}

function shareLocus() {
    const {libraries, chrom, start0, end0, offset} = pageData;
    const url = new URL(window.location.href);
    const params = {dataset: libraries[0].accession, chrom, start: start0, end: end0, offset,
        compare: libraries[1]?.accession, element: selectedElement};
    if (!atacSources.geneAt({chrom,start:start0,end:end0},pageData.assembly)) url.searchParams.delete('gene');
    if (url.searchParams.has('locus')) url.searchParams.set('locus',chrom+':'+start0+'-'+end0);
    if (url.searchParams.has('assembly')) url.searchParams.set('assembly',pageData.assembly);
    for (const [key, value] of Object.entries(params)) {
        if (value == null) url.searchParams.delete(key);
        else url.searchParams.set(key, value);
    }
    if (url.href !== window.location.href) history.replaceState(history.state, '', url);
}

function validQuery({library, compare, chrom, start, end}, offset) {
    const size = catalog.chromosomes[chrom];
    return catalog.libraries.some(entry => entry.accession === library) &&
        (!compare || (compare !== library && catalog.libraries.some(entry => entry.accession === compare))) &&
        Number.isSafeInteger(size) && natural.test(start) && natural.test(end) && Number(end) > Number(start) &&
        Number(end) <= size && Number(end) - Number(start) <= catalog.max_window &&
        Number.isSafeInteger(offset) && offset >= 0 && offset <= maxOffset && offset % pageSize === 0;
}

function readSharedLocus(params) {
    if (params.has('assembly') && (params.getAll('assembly').length!==1 ||
        !['GRCh38','hg38'].includes(params.get('assembly')))) return null;
    const keys = ['compare', 'chrom', 'start', 'end', 'offset', 'element'];
    if (!keys.some(key => params.has(key))) return undefined;
    const [compare, chrom, start, end, offset, element] = keys.map(key => params.get(key));
    const hasCoordinates = [chrom, start, end].some(value => value !== null);
    if (keys.some(key => params.getAll(key).length > 1) || compare === '' ||
        (!hasCoordinates && (offset !== null || element !== null)) ||
        (hasCoordinates && [chrom, start, end].some(value => !value)) ||
        (offset !== null && !natural.test(offset)) || (element !== null && !elementId.test(element))) return null;
    const second = compare && atacSources.resolve(catalog.libraries,compare);
    if (compare && !second) return null;
    const fields = {...selectedFields(), compare: second?.accession ?? ''};
    if (hasCoordinates) Object.assign(fields, {chrom, start, end});
    const pageOffset = Number(offset ?? 0);
    return validQuery(fields, pageOffset) ? {fields, offset: pageOffset, element} : null;
}

async function query(fields, offset, {share = true, preferredId = null} = {}) {
    request?.abort();
    ranking?.cancel();
    retryLocus = undefined;
    hideRetry(locusRetry, status);
    const previous = pageData ? ' The last locus remains visible.' : '';
    if (!validQuery(fields, offset)) {
        request = null;
        form.removeAttribute('aria-busy');
        status.textContent = 'Choose a valid GRCh38 interval. A comparison requires two distinct libraries.' + previous;
        return;
    }
    request = new AbortController();
    const pending = request;
    const locus = `${fields.chrom}:${format.format(Number(fields.start))}–${format.format(Number(fields.end))}`;
    status.textContent = `Loading locus ${locus}…${previous}`;
    form.setAttribute('aria-busy', 'true');
    try {
        const page = await api('interval', {...fields, offset}, pending.signal);
        if (request !== pending) return;
        const expectedLibraries = [fields.library, fields.compare].filter(Boolean);
        if (page.assembly !== catalog.assembly || page.chrom !== fields.chrom || page.start0 !== Number(fields.start) ||
            page.end0 !== Number(fields.end) || page.offset !== offset || page.page_size !== pageSize || !Array.isArray(page.rows) ||
            !Array.isArray(page.libraries) || page.libraries.length !== expectedLibraries.length ||
            !expectedLibraries.every((id, index) => id === page.libraries[index].accession)) {
            throw new Error('The returned ATAC locus did not match the requested libraries and interval.');
        }
        render(page, preferredId);
        activeQuery = fields;
        ranking?.update(page,catalog,fields);
        if (share) shareLocus();
    } catch (error) {
        if (request === pending && !pending.signal.aborted) {
            status.textContent = `Could not load ${locus}. ${error.message}${previous}`;
            retryLocus = () => query(fields, offset, {share, preferredId});
            locusRetry.parentElement.hidden = false;
        }
    } finally {
        if (request === pending) {
            request = null;
            form.removeAttribute('aria-busy');
        }
    }
}

function syncComparisonOptions() {
    const library = byId('library').value;
    const compare = byId('compare');
    if (compare.value === library) compare.value = '';
    for (const candidate of compare.options) candidate.disabled = candidate.value !== '' && candidate.value === library;
}

function syncChromosomeBounds() {
    const size = catalog.chromosomes[byId('chrom').value];
    byId('region-start').max = size - 1;
    byId('region-end').max = size;
}

async function boot() {
    hideRetry(catalogRetry, indexStatus);
    indexStatus.textContent = 'Loading library catalog…';
    try {
        catalog = await api('catalog');
        const libraries = catalog.libraries.map(library => option(library.accession, `${atacSources.label(library)} · ${library.study}`));
        byId('library').replaceChildren(...libraries);
        byId('compare').replaceChildren(option('', 'Single library'), ...libraries.map(item => item.cloneNode(true)));
        byId('chrom').replaceChildren(...Object.keys(catalog.chromosomes).map(chrom => option(chrom, chrom)));
        byId('chrom').value = 'chr1';
        byId('region-start').value = '804000';
        byId('region-end').value = '809000';
        indexStatus.textContent = `${catalog.libraries.length} libraries · ${format.format(catalog.features)} shared elements · ${catalog.registry}`;
        form.hidden = false;

        const params = new URLSearchParams(window.location.search);
        const datasets = params.getAll('dataset');
        const library = byId('library');
        const refreshNavigation = window.initializeGenomeNavigation({
            start: byId('region-start'), end: byId('region-end'),
            limits: () => library.value && {
                chromosomeSize: catalog.chromosomes[byId('chrom').value], maxUnits: catalog.max_window
            },
            onMove: () => form.requestSubmit()
        });
        if (datasets.length) {
            const selected = datasets.length === 1 && atacSources.resolve(catalog.libraries,datasets[0]);
            if (!selected) {
                const prompt = option('', 'Choose a library');
                prompt.disabled = true;
                library.prepend(prompt);
                library.value = '';
                syncComparisonOptions();
                syncChromosomeBounds();
                refreshNavigation();
                status.textContent = 'The requested ATAC dataset is unavailable. Choose a library to view a locus.';
                return;
            }
            library.value = selected.accession;
        }
        const shared = readSharedLocus(params);
        if (shared) {
            byId('compare').value = shared.fields.compare;
            byId('chrom').value = shared.fields.chrom;
            byId('region-start').value = shared.fields.start;
            byId('region-end').value = shared.fields.end;
        }
        syncComparisonOptions();
        syncChromosomeBounds();
        refreshNavigation();
        if (document.activeElement === indexStatus) library.focus({preventScroll: true});
        if (shared === null) {
            status.textContent = 'This locus link is invalid. Choose a library and interval to continue.';
            return;
        }
        await query(selectedFields(), shared?.offset ?? 0, {share: Boolean(shared), preferredId: shared?.element});
    } catch (error) {
        indexStatus.textContent = `The review catalog is unavailable. ${error.message}`;
        catalogRetry.parentElement.hidden = false;
    }
}

form.addEventListener('submit', event => {
    event.preventDefault();
    query(selectedFields(), 0);
});
byId('library').addEventListener('change', syncComparisonOptions);
byId('chrom').addEventListener('change', syncChromosomeBounds);
byId('previous-page').addEventListener('click', () => query(activeQuery, Math.max(0, pageData.offset - pageData.page_size)));
byId('next-page').addEventListener('click', () => query(activeQuery, pageData.next_offset));
new ResizeObserver(drawLocus).observe(canvas.parentElement);
document.fonts?.load('300 12px "Inter Variable"').then(faces => {
    if (faces.length && canvas.isConnected) drawLocus();
}, () => {});
boot();
