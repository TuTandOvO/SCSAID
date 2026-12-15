'use strict';

window.createAtacElementInspector = function ({onSelect}) {
    const inspector = document.getElementById('atac-element-inspector');
    const picker = inspector.querySelector('#atac-element-select');
    const status = inspector.querySelector('#atac-element-status');
    const details = inspector.querySelector('#atac-element-details');
    const metadata = inspector.querySelector('#atac-element-meta');
    const libraries = inspector.querySelector('#atac-element-libraries');
    const note = inspector.querySelector('#atac-element-note');
    const whole = new Intl.NumberFormat('en-US');
    const decimal = new Intl.NumberFormat('en-US', {maximumFractionDigits: 6});
    let page;
    let elements = new Map();

    function node(tag, content) {
        const element = document.createElement(tag);
        if (content !== undefined) element.textContent = content;
        return element;
    }

    function metric(label, value) {
        const row = node('div');
        row.append(node('dt', label), node('dd', value));
        return row;
    }

    function coordinateRange(row) {
        return `${whole.format(row.start0)}–${whole.format(row.end0)}`;
    }

    function count(value) {
        return Number.isSafeInteger(value) && value >= 0 ? whole.format(value) : 'Unavailable';
    }

    function libraryCard(library, index, row) {
        const card = node('article');
        card.className = `atac-element-library atac-element-library-${index}`;
        card.dataset.library = library.accession;
        const denominator = library.ccre_insertions;
        const rate = row.per_million_ccre_insertions?.[index];
        const supported = Number.isSafeInteger(denominator) && denominator > 0;
        const rateText = supported && Number.isFinite(rate) && rate >= 0 ? decimal.format(rate) : 'Unavailable';
        const measures = node('dl');
        measures.append(metric('Fragment endpoints', count(row.insertions?.[index])),
            metric('Endpoints per million', rateText), metric('Assigned cCRE insertions', count(denominator)));
        card.append(node('h4', window.atacSources.label(library)), node('p', library.study), measures);
        return card;
    }

    function commit(id, message) {
        const row = elements.get(id);
        details.hidden = !row;
        picker.value = row?.element ?? '';
        if (!row) {
            metadata.replaceChildren();
            libraries.replaceChildren();
            note.textContent = '';
            if (message) status.textContent = message;
            else if (!page) status.textContent = '';
            else if (elements.size === 0) status.textContent = 'This interval contains zero shared cCREs.';
            else if (id) status.textContent = 'The requested cCRE is unavailable on this results page. Choose a cCRE to inspect.';
            else status.textContent = 'Choose a cCRE to inspect its coordinates and library counts.';
            return null;
        }

        metadata.replaceChildren(metric('cCRE accession', row.element), metric('Assembly', page.assembly),
            metric('Coordinates', `${page.chrom}:${coordinateRange(row)}`), metric('SCREEN class', row.classes || 'Unavailable'));
        libraries.replaceChildren(...page.libraries.map((library, index) => libraryCard(library, index, row)));
        note.textContent = 'Counts cover the whole cCRE. Endpoints per million use all insertions assigned to cCREs within each library as the denominator.';
        status.textContent = `Inspecting ${row.element}.`;
        return row.element;
    }

    function select(id) {
        onSelect(commit(id));
    }

    picker.addEventListener('change', () => select(picker.value || null));

    return {
        update(nextPage, preferredId) {
            page = nextPage;
            elements = new Map((page?.rows ?? []).map(row => [row.element, row]));
            inspector.hidden = !page;
            const placeholder = node('option', 'Choose a cCRE');
            placeholder.value = '';
            const options = [...elements.values()].map(row => {
                const option = node('option', `${row.element} · ${coordinateRange(row)}`);
                option.value = row.element;
                return option;
            });
            picker.replaceChildren(placeholder, ...options);
            picker.disabled = elements.size === 0;
            return commit(preferredId);
        },
        select,
        chooseAt(ids) {
            const matches = [...new Set(ids)].filter(id => elements.has(id));
            if (matches.length === 1) select(matches[0]);
            if (matches.length > 1) {
                onSelect(commit(null, `This position overlaps ${matches.join(', ')}. Choose a cCRE from the list.`));
                picker.focus();
            }
        }
    };
};
