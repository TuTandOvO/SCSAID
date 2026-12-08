(() => {
    'use strict';

    const palette = ['#deebf7', '#a6cde6', '#69a7cc', '#337ab7', '#10466e'];
    const upperBounds = [0.6, 0.7, 0.8, 0.9];
    const labels = ['50% to <60%', '60% to <70%', '70% to <80%', '80% to <90%', '90%–100%'];
    const formatCount = new Intl.NumberFormat();
    const formatPercent = new Intl.NumberFormat(undefined, {style: 'percent', maximumFractionDigits: 1});
    const unavailable = 'Unavailable';

    function binOf(fraction) {
        if (!Number.isFinite(fraction) || fraction < 0.5 || fraction > 1) return -1;
        const index = upperBounds.findIndex(bound => fraction < bound);
        return index < 0 ? upperBounds.length : index;
    }

    function color(spot) {
        return palette[binOf(spot?.stain_fraction)] ?? null;
    }

    function fact(label, value) {
        const row = document.createElement('div');
        const term = document.createElement('dt');
        const detail = document.createElement('dd');
        term.textContent = label;
        detail.textContent = value;
        row.append(term, detail);
        return row;
    }

    function summarizeCoverage(coverage) {
        if (!coverage.length) return [unavailable, unavailable];
        coverage.sort((a, b) => a - b);
        const middle = Math.floor(coverage.length / 2);
        const median = coverage.length % 2 ? coverage[middle] : (coverage[middle - 1] + coverage[middle]) / 2;
        return [formatPercent.format(median), `${formatPercent.format(coverage[0])}–${formatPercent.format(coverage.at(-1))}`];
    }

    window.createSpatialTissue = function createSpatialTissue() {
        const panel = document.getElementById('spatial-tissue-panel');
        const overview = document.getElementById('spatial-tissue-overview');
        const scope = document.getElementById('spatial-tissue-scope');
        const summary = document.getElementById('spatial-tissue-summary');
        const bins = document.getElementById('spatial-tissue-bins');

        function update(section, regionBounds) {
            if (!panel || !overview || !scope || !summary || !bins) return;
            const spots = section?.spots;
            const deposited = section?.slide?.author_tissue_spots;
            const retained = section?.slide?.retained_spots;
            const validTotals = Array.isArray(spots) && Number.isSafeInteger(deposited) &&
                Number.isSafeInteger(retained) && retained === spots.length && deposited >= retained;
            overview.replaceChildren(
                fact('Deposited in-tissue spots', validTotals ? formatCount.format(deposited) : unavailable),
                fact('Retained spots', validTotals ? formatCount.format(retained) : unavailable),
                fact('Retained fraction', validTotals && deposited > 0 ? formatPercent.format(retained / deposited) : unavailable),
            );

            const region = regionBounds != null;
            const title = region ? 'Selected region' : 'Whole slide';
            const validRegion = !region || (Array.isArray(regionBounds) && regionBounds.length === 4 &&
                regionBounds.every(Number.isFinite) && regionBounds[0] <= regionBounds[2] && regionBounds[1] <= regionBounds[3]);
            if (!Array.isArray(spots) || !validRegion) {
                scope.textContent = `${title} · Measurements unavailable`;
                summary.replaceChildren(fact('Spots assessed', unavailable), fact('Median stain coverage', unavailable),
                    fact('Stain coverage range', unavailable));
                bins.replaceChildren(...labels.map(label => fact(label, unavailable)));
                return;
            }

            const [left, top, right, bottom] = regionBounds ?? [];
            const inScope = region ? spots.filter(spot => {
                const {x, y} = spot ?? {};
                return Number.isFinite(x) && Number.isFinite(y) && x >= left && x <= right && y >= top && y <= bottom;
            }) : spots;
            const coverage = [];
            const counts = labels.map(() => 0);
            for (const spot of inScope) {
                const fraction = spot?.stain_fraction;
                const index = binOf(fraction);
                if (index < 0) continue;
                coverage.push(fraction);
                counts[index]++;
            }

            scope.textContent = title;
            if (!inScope.length) scope.textContent += ' · No retained spot centers';
            else if (coverage.length !== inScope.length) {
                scope.textContent += ` · ${formatCount.format(coverage.length)} of ${formatCount.format(inScope.length)} spots have valid measurements`;
            }
            const [median, range] = summarizeCoverage(coverage);
            summary.replaceChildren(fact('Spots assessed', formatCount.format(coverage.length)),
                fact('Median stain coverage', median), fact('Stain coverage range', range));
            bins.replaceChildren(...labels.map((label, i) => {
                const row = fact(label, formatCount.format(counts[i]));
                row.dataset.tissueBin = i;
                row.classList.add(`tissue-bin-${i}`);
                const meter = document.createElement('meter');
                meter.min = 0;
                meter.max = Math.max(coverage.length, 1);
                meter.value = counts[i];
                meter.setAttribute('aria-hidden', 'true');
                row.lastElementChild.prepend(meter);
                return row;
            }));
        }

        return {update, color};
    };
})();
