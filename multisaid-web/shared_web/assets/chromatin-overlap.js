"use strict";

window.createChromatinOverlap = function ({fetchPage}) {
    const panel = document.getElementById("chromatin-overlap");
    const status = panel.querySelector("#chromatin-overlap-status");
    const results = panel.querySelector("#chromatin-overlap-results");
    const provenance = panel.querySelector("#chromatin-overlap-provenance");
    const primaryLegend = panel.querySelector("#chromatin-overlap-primary");
    const secondaryLegend = panel.querySelector("#chromatin-overlap-secondary");
    const chart = panel.querySelector("#chromatin-overlap-chart");
    const metrics = Array.from(panel.querySelectorAll("[data-chromatin-overlap]"));
    const whole = new Intl.NumberFormat("en-US");
    const percent = new Intl.NumberFormat("en-US", {style: "percent", maximumFractionDigits: 2});
    const pageSize = 80;
    const maxPages = 3;
    const chartHeight = 128;
    const colors = ["#337ab7", "#9b553c", "#455361"];
    let request;
    let drawing;

    function validatePage(page, query, offset, meta) {
        const start = Number(query.start);
        const end = Number(query.end);
        const validRows = Array.isArray(page?.rows) && page.rows.length <= pageSize && page.rows.every(row =>
            Number.isSafeInteger(row?.start0) && Number.isSafeInteger(row?.end0) &&
            row.start0 >= 0 && row.end0 > row.start0 && row.start0 < end && row.end0 > start);
        if (!validRows || page.experiment !== query.experiment || page.peak_set !== query.peak_set ||
            page.assembly !== meta.assembly || page.chrom !== query.chrom || page.start0 !== start || page.end0 !== end ||
            page.sample !== meta.sample || page.control !== meta.control || page.offset !== offset || page.page_size !== pageSize ||
            (page.next_offset !== null && (page.rows.length !== pageSize || page.next_offset !== offset + pageSize))) {
            throw new Error("The peak archive returned an unexpected comparison page.");
        }
    }

    async function readPeakSet(query, firstPage, meta, signal) {
        let offset = 0;
        const rows = [];
        for (let i = 0; i < maxPages; i++) {
            signal.throwIfAborted();
            const page = i === 0 && firstPage?.offset === 0 ? firstPage : await fetchPage(query, offset, signal);
            signal.throwIfAborted();
            validatePage(page, query, offset, meta);
            rows.push(...page.rows);
            if (page.next_offset === null) return rows;
            offset = page.next_offset;
        }
        return null;
    }

    function merge(rows, start, end) {
        const intervals = rows.map(row => [Math.max(start, row.start0), Math.min(end, row.end0)])
            .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
        const merged = [];
        for (const interval of intervals) {
            const previous = merged.at(-1);
            if (previous && interval[0] <= previous[1]) previous[1] = Math.max(previous[1], interval[1]);
            else merged.push(interval);
        }
        return merged;
    }

    function intersect(primary, secondary) {
        const shared = [];
        let i = 0;
        let j = 0;
        while (i < primary.length && j < secondary.length) {
            const a = primary[i];
            const b = secondary[j];
            const start = Math.max(a[0], b[0]);
            const end = Math.min(a[1], b[1]);
            if (start < end) shared.push([start, end]);
            if (a[1] <= b[1]) i++;
            if (b[1] <= a[1]) j++;
        }
        return shared;
    }

    function coveredBases(intervals) {
        return intervals.reduce((sum, [start, end]) => sum + end - start, 0);
    }

    function draw() {
        if (!drawing || results.hidden) return;
        const width = chart.clientWidth;
        const margin = 12;
        if (width <= 2 * margin) return;
        const {start, end, tracks} = drawing;
        const scale = Math.min(2, window.devicePixelRatio || 1);
        chart.width = Math.round(width * scale);
        chart.height = Math.round(chartHeight * scale);
        const context = chart.getContext("2d");
        if (!context) return;
        context.scale(chart.width / width, chart.height / chartHeight);
        const plotWidth = width - 2 * margin;
        const x = position => margin + (position - start) * plotWidth / (end - start);
        tracks.forEach((intervals, i) => {
            const y = 31 + i * 33;
            context.fillStyle = "#cfd6dc";
            context.fillRect(margin, y, plotWidth, 1);
            context.fillStyle = colors[i];
            for (const [first, last] of intervals) context.fillRect(x(first), y - 8, x(last) - x(first), 16);
        });
        context.font = `300 12px ${getComputedStyle(chart).fontFamily}`;
        context.fillStyle = "#455361";
        context.textAlign = "left";
        context.fillText(whole.format(start), margin, 118);
        context.textAlign = "right";
        context.fillText(whole.format(end), width - margin, 118);
    }

    function render(query, meta, primaryRows, secondaryRows) {
        const start = Number(query.start);
        const end = Number(query.end);
        const primary = merge(primaryRows, start, end);
        const secondary = merge(secondaryRows, start, end);
        const shared = intersect(primary, secondary);
        const primaryBP = coveredBases(primary);
        const secondaryBP = coveredBases(secondary);
        const sharedBP = coveredBases(shared);
        const union = primaryBP + secondaryBP - sharedBP;
        const values = {
            "primary-peaks": whole.format(primaryRows.length), "secondary-peaks": whole.format(secondaryRows.length),
            "primary-bp": whole.format(primaryBP), "secondary-bp": whole.format(secondaryBP),
            "shared-bp": whole.format(sharedBP), "primary-only": whole.format(primaryBP - sharedBP),
            "secondary-only": whole.format(secondaryBP - sharedBP), "union-bp": whole.format(union),
            jaccard: union ? percent.format(sharedBP / union) : "N/A"
        };
        for (const metric of metrics) metric.textContent = values[metric.dataset.chromatinOverlap] ?? "";
        primaryLegend.textContent = meta.primaryLabel;
        secondaryLegend.textContent = meta.secondaryLabel;
        chart.setAttribute("aria-label", `${meta.assembly} ${query.chrom}:${whole.format(start)}–${whole.format(end)}. ` +
            `Covered bases in three aligned lanes, ${meta.primaryLabel}, ${meta.secondaryLabel}, and shared coverage. ` +
            `${values["shared-bp"]} shared bases out of ${values["union-bp"]} bases in the union.`);
        status.textContent = union ? "Compared both complete peak sets at this locus." : "Both profiles contain zero peaks in this interval.";
        drawing = {start, end, tracks: [primary, secondary, shared]};
        results.hidden = false;
        draw();
    }

    function clear() {
        request?.abort();
        request = null;
        drawing = null;
        panel.hidden = true;
        results.hidden = true;
        status.textContent = "";
        provenance.textContent = "";
        primaryLegend.textContent = "";
        secondaryLegend.textContent = "";
        chart.removeAttribute("aria-label");
        for (const metric of metrics) metric.textContent = "";
    }

    async function load(query, secondary, primaryPage, meta) {
        const finishLoading = window.MultiSAIDLoading?.start("Loading overlapping peaks…");
        try {
            clear();
            const pending = new AbortController();
            request = pending;
            panel.hidden = false;
            status.textContent = "Loading complete peak sets…";
            provenance.textContent = `${meta.assembly} · Target library ${meta.sample} · ${meta.controlLabel} ${meta.control}.` +
                (meta.controlNote ? ` ${meta.controlNote}` : "");
            const primaryQuery = {...query};
            const secondaryQuery = {...query, peak_set: secondary};
            try {
                const [primaryRows, secondaryRows] = await Promise.all([
                    readPeakSet(primaryQuery, primaryPage, meta, pending.signal),
                    readPeakSet(secondaryQuery, null, meta, pending.signal)
                ]);
                if (pending.signal.aborted || request !== pending) return;
                if (primaryRows === null || secondaryRows === null) {
                    status.textContent = "Shorten the genomic interval to compare both complete peak sets.";
                    return;
                }
                render(primaryQuery, meta, primaryRows, secondaryRows);
            } catch (error) {
                if (pending.signal.aborted || request !== pending) return;
                pending.abort();
                status.textContent = error.message || "The peak-set comparison is temporarily unavailable.";
            }
        } finally {
            finishLoading?.();
        }
    }

    new ResizeObserver(draw).observe(chart.parentElement);
    document.fonts?.load('300 12px "Inter Variable"').then(faces => {
        if (faces.length && chart.isConnected) draw();
    }, () => {});
    return {load, clear};
};
