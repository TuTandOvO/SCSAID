"use strict";

const view = Object.fromEntries([
    "catalog", "form", "sample", "support", "chrom", "start", "end", "status", "result", "region", "description",
    "geo", "summaries", "chart", "columns", "rows"
].map(name => [name, document.getElementById(`wgbs-${name}`)]));
const whole = new Intl.NumberFormat();
const decimal = new Intl.NumberFormat(undefined, {maximumFractionDigits: 1});
const percent = new Intl.NumberFormat(undefined, {style: "percent", maximumFractionDigits: 1});
const colors = ["#4c625a", "#197d68", "#9b553c"];
const chartHeight = 246;
const plotMargin = 16;
const trackHeight = 71;
const trackTops = [32, 146];
let catalog;
let active;
let controller;
let selectedBin = null;
const binInspector = window.createWgbsBinInspector?.({onSelect: selectBin});

function label(profile) {
    return profile === "baseline" ? "Unmasked baseline" : profile.replaceAll("-", " / ");
}

function node(tag, content) {
    const element = document.createElement(tag);
    element.textContent = content;
    return element;
}

async function api(route, query, signal) {
    const search = query ? `?${new URLSearchParams(query)}` : "";
    const finish = window.MultiSAIDLoading?.start("Loading methylation evidence…", {signal, announce: false});
    try {
        const response = await fetch(`/api/review/wgbs/${route}${search}`, {signal});
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || "The methylation review is temporarily unavailable.");
        return data;
    } finally {
        finish?.();
    }
}

function chart() {
    if (!active || view.result.hidden) return;
    const {rows, start0, end0, profiles} = active;
    const width = view.chart.clientWidth;
    if (width <= 2 * plotMargin) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    view.chart.width = Math.round(width * ratio);
    view.chart.height = Math.round(chartHeight * ratio);
    const g = view.chart.getContext("2d");
    if (!g) return;
    g.scale(view.chart.width / width, view.chart.height / chartHeight);
    g.font = `300 12px ${getComputedStyle(view.chart).fontFamily}`;
    const left = plotMargin;
    const right = width - plotMargin;
    const x = value => left + (right - left) * (value - start0) / (end0 - start0);
    const peakDepth = Math.max(1, ...rows.flatMap(row => row.values.map(value => value.mean_depth ?? 0)));
    const selected = rows.find(row => row.start0 === selectedBin);
    view.chart.setAttribute("aria-label", `${active.assembly} ${active.chrom}:${range(start0, end0)}. ` +
        `Methylated calls from 0 to 100 percent and mean depth from 0 to ${decimal.format(peakDepth)} times by processing profile.` +
        (selected ? ` Selected bin ${range(selected.start0, selected.end0)}.` : ""));
    for (const [title, key, max, top, textMax] of [
        ["Methylated calls", "methylation_fraction", 1, trackTops[0], "100%"],
        ["Mean depth", "mean_depth", peakDepth, trackTops[1], `${decimal.format(peakDepth)}×`]
    ]) {
        g.fillStyle = "#394f44";
        g.textAlign = "left";
        g.fillText(title, left, top - 11);
        g.textAlign = "right";
        g.fillText(textMax, right, top - 11);
        const bottom = top + trackHeight;
        if (selected) {
            const leftBin = x(selected.start0);
            const binWidth = x(selected.end0) - leftBin;
            g.fillStyle = "rgba(51,122,183,0.17)";
            g.fillRect(leftBin, top, binWidth, trackHeight);
            g.strokeStyle = "#337ab7";
            g.lineWidth = 1;
            g.strokeRect(leftBin + 0.5, top + 0.5, Math.max(0, binWidth - 1), trackHeight - 1);
        }
        g.strokeStyle = "#cdd7cb";
        g.lineWidth = 1;
        for (const y of [top, bottom]) {
            g.beginPath(); g.moveTo(left, y); g.lineTo(right, y); g.stroke();
        }
        profiles.forEach((_, i) => {
            g.strokeStyle = colors[i];
            g.fillStyle = colors[i];
            g.lineWidth = 1.7;
            g.setLineDash(i === 0 ? [4, 3] : []);
            g.beginPath();
            let continuing = false;
            for (const row of rows) {
                const value = row.values[i][key];
                if (value === null) {
                    continuing = false;
                    continue;
                }
                const px = x((row.start0 + row.end0) / 2);
                const py = bottom - (bottom - top) * value / max;
                if (continuing) g.lineTo(px, py);
                else g.moveTo(px, py);
                g.fillRect(px - 1, py - 1, 2, 2);
                continuing = true;
            }
            g.stroke();
        });
        g.setLineDash([]);
    }
    const axis = trackTops[1] + trackHeight;
    g.fillStyle = "#394f44";
    g.strokeStyle = "#87938b";
    g.lineWidth = 1;
    for (const [position, tick, alignment] of [[left, start0, "left"], [right, end0, "right"]]) {
        g.beginPath();
        g.moveTo(position, axis);
        g.lineTo(position, axis + 5);
        g.stroke();
        g.textAlign = alignment;
        g.fillText(whole.format(tick), position, axis + 20);
    }
}

function selectBin(start0) {
    if (!active || view.result.hidden) return;
    selectedBin = start0;
    chart();
    shareLocus();
}

view.chart.addEventListener("click", event => {
    if (!active || view.result.hidden || !binInspector) return;
    const box = view.chart.getBoundingClientRect();
    const width = view.chart.clientWidth;
    const x = (event.clientX - box.left) * width / box.width;
    const y = (event.clientY - box.top) * chartHeight / box.height;
    if (x < plotMargin || x >= width - plotMargin ||
        !trackTops.some(top => y >= top && y <= top + trackHeight)) return;
    const position = active.start0 + (active.end0 - active.start0) * (x - plotMargin) / (width - 2 * plotMargin);
    const bin = active.rows.find(row => position >= row.start0 && position < row.end0);
    if (bin) binInspector.select(bin.start0);
});

function range(start, end) {
    return `${whole.format(start)}–${whole.format(end)}`;
}

function display(data, preferredBin) {
    active = data;
    const sampleLink = document.querySelector('.epi-open-locus');
    sampleLink.href = epigenomicsViewer.detail({dataset:data.sample, assembly:data.assembly,
        chrom:data.chrom, start:data.requested_start0, end:data.requested_end0});
    sampleLink.textContent = data.requested_end0 - data.requested_start0 > 200000
        ? 'Open this interval in the original 10 kb track'
        : 'Open corrected single CpGs at this interval';
    selectedBin = binInspector?.update(data, preferredBin) ?? null;
    const {sample, profiles, rows, summaries, support, start0, end0} = data;
    view.region.textContent = `${data.assembly} · ${data.chrom}:${range(start0, end0)}`;
    view.description.textContent = support === "common"
        ? "CpG positions with at least five calls in every profile. Each mask is evaluated at the same positions."
        : "CpG positions with at least five calls in each profile. The positions included can vary across masks.";
    view.geo.textContent = `${sample} on GEO`;
    view.geo.href = `https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=${encodeURIComponent(sample)}`;
    view.summaries.replaceChildren(...summaries.map((summary, i) => {
        const item = node("div", "");
        const fraction = summary.methylation_fraction === null ? "No qualifying positions" : percent.format(summary.methylation_fraction);
        item.append(node("dt", label(profiles[i])), node("dd", `${fraction} · ${whole.format(summary.positions)} CpG positions`));
        return item;
    }));
    view.columns.replaceChildren(...["Bin", ...profiles.map(label)].map(text => {
        const header = node("th", text);
        header.scope = "col";
        return header;
    }));
    view.rows.replaceChildren(...rows.map(row => {
        const item = node("tr", "");
        const span = node("th", range(row.start0, row.end0));
        span.scope = "row";
        item.append(span, ...row.values.map(value => {
            const cell = node("td", value.mean_depth === null ? "No qualifying positions" :
                `${percent.format(value.methylation_fraction)} · ${decimal.format(value.mean_depth)}× mean`);
            cell.append(node("small", `${whole.format(value.methylated)} methylated · ${whole.format(value.unmethylated)} unmethylated`),
                node("small", `${whole.format(value.positions)} positions`));
            return cell;
        }));
        return item;
    }));
    const snapped = start0 !== data.requested_start0 || end0 !== data.requested_end0;
    view.status.textContent = `${whole.format(rows.length)} bins${snapped ? " · Expanded to whole bins" : ""}`;
    view.result.hidden = false;
    chart();
}

function shareLocus() {
    const url = new URL(window.location.href);
    if (url.searchParams.get('dataset') !== active.sample || url.searchParams.get('chrom') !== active.chrom ||
        url.searchParams.get('start') !== String(active.requested_start0) || url.searchParams.get('end') !== String(active.requested_end0)) {
        url.searchParams.delete('gene');
        url.searchParams.delete('locus');
    }
    if (url.searchParams.has('assembly')) url.searchParams.set('assembly',active.assembly);
    const params = {dataset: active.sample, chrom: active.chrom, start: active.requested_start0,
        end: active.requested_end0, support: active.support};
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    if (selectedBin === null) url.searchParams.delete("bin");
    else url.searchParams.set("bin", selectedBin);
    if (url.href !== window.location.href) history.replaceState(history.state, "", url);
}

function validCoordinates(chrom, start, end) {
    const size = catalog.chromosomes[chrom];
    const bin = catalog.bin_width;
    return Number.isSafeInteger(size) && Number.isSafeInteger(start) && Number.isSafeInteger(end) &&
        start >= 0 && end > start && end <= size && Math.ceil(end / bin) - Math.floor(start / bin) <= catalog.max_bins;
}

function sharedLocus(params) {
    if (params.has('assembly') && (params.getAll('assembly').length !== 1 ||
        ![catalog.assembly, 'mm10'].includes(params.get('assembly')))) return null;
    const fields = ["chrom", "start", "end", "support", "bin"];
    if (!fields.some(key => params.has(key))) return undefined;
    const [chrom, start, end, support = "common", bin] = fields.map(key => params.getAll(key)[0]);
    const natural = value => typeof value === "string" && /^\d{1,9}$/.test(value);
    if (fields.some(key => params.getAll(key).length > 1) || !natural(start) || !natural(end) ||
        !validCoordinates(chrom, Number(start), Number(end)) || (support !== "common" && support !== "profile") ||
        (bin !== undefined && !natural(bin))) return null;
    return {chrom, start: Number(start), end: Number(end), support, bin: bin === undefined ? null : Number(bin)};
}

async function load({share = true, preferredBin} = {}) {
    view.end.setCustomValidity("");
    const start = view.start.valueAsNumber;
    const end = view.end.valueAsNumber;
    const query = {sample: view.sample.value, support: view.support.value, chrom: view.chrom.value, start, end};
    const contextChanged = active && (active.sample !== query.sample || active.chrom !== query.chrom);
    if (contextChanged) selectedBin = null;
    controller?.abort();
    if (!validCoordinates(view.chrom.value, start, end)) {
        view.end.setCustomValidity(`Choose coordinates within the chromosome spanning at most ${catalog.max_bins} bins.`);
    }
    if (!view.form.reportValidity()) {
        if (contextChanged) view.result.hidden = true;
        if (view.result.hidden) view.status.textContent = "Choose a valid library and interval to view methylation.";
        return;
    }
    const selection = preferredBin === undefined ? selectedBin : preferredBin;
    const request = new AbortController();
    controller = request;
    view.result.hidden = true;
    view.status.textContent = "Loading methylation and depth…";
    try {
        const result = await api("bins", query, request.signal);
        if (request.signal.aborted || request !== controller) return;
        if (result.assembly !== catalog.assembly || result.sample !== query.sample || result.chrom !== query.chrom || result.support !== query.support ||
            result.requested_start0 !== start || result.requested_end0 !== end) {
            throw new Error("The returned methylation locus did not match the requested library and interval.");
        }
        display(result, selection);
        if (share) shareLocus();
    } catch (error) {
        if (!request.signal.aborted) view.status.textContent = error.message;
    }
}

function limitCoordinates() {
    const size = catalog.chromosomes[view.chrom.value];
    view.start.max = size - 1;
    view.end.max = size;
    view.end.setCustomValidity("");
    if (view.end.valueAsNumber > size) {
        view.start.value = 0;
        view.end.value = Math.min(size, 100000);
    }
}

view.form.addEventListener("submit", event => { event.preventDefault(); load(); });
for (const input of [view.start, view.end]) input.addEventListener("input", () => view.end.setCustomValidity(""));
view.chrom.addEventListener("change", () => {
    limitCoordinates();
    load();
});
view.support.addEventListener("change", () => load());
view.sample.addEventListener("change", () => load());
new ResizeObserver(chart).observe(view.chart.parentElement);
document.fonts?.load('300 12px "Inter Variable"').then(faces => {
    if (faces.length && view.chart.isConnected) chart();
}, () => {});

async function initialize() {
    try {
        catalog = await api("catalog");
        const profiles = catalog.libraries.reduce((sum, library) => sum + library.profiles.length, 0);
        view.catalog.textContent = `${catalog.study} · ${catalog.libraries.length} libraries · ${profiles} processing profiles`;
        view.sample.replaceChildren(...catalog.libraries.map(row => new Option(row.sample, row.sample)));
        view.sample.required = true;
        const names = Object.keys(catalog.chromosomes).sort((a, b) => a.localeCompare(b, "en", {numeric: true}));
        view.chrom.replaceChildren(...names.map(chrom => new Option(chrom, chrom)));
        view.chrom.value = "chr1";
        limitCoordinates();
        view.form.hidden = false;

        const params = new URLSearchParams(window.location.search);
        const datasets = params.getAll("dataset");
        const refreshNavigation = window.initializeGenomeNavigation({
            start: view.start, end: view.end,
            limits: () => view.sample.value && {
                chromosomeSize: catalog.chromosomes[view.chrom.value],
                unitSize: catalog.bin_width, maxUnits: catalog.max_bins
            },
            onMove: load
        });
        if (datasets.length) {
            if (datasets.length !== 1 || !catalog.libraries.some(library => library.sample === datasets[0])) {
                const prompt = new Option("Choose a library", "");
                prompt.disabled = true;
                view.sample.prepend(prompt);
                view.sample.value = "";
                refreshNavigation();
                view.status.textContent = "The requested WGBS dataset is unavailable. Choose a library to view a locus.";
                return;
            }
            view.sample.value = datasets[0];
        }
        const shared = sharedLocus(params);
        if (shared === null) {
            refreshNavigation();
            view.status.textContent = "This locus link is invalid. Choose a chromosome, interval and CpG support to continue.";
            return;
        }
        if (shared) {
            view.chrom.value = shared.chrom;
            view.start.value = shared.start;
            view.end.value = shared.end;
            view.support.value = shared.support;
            limitCoordinates();
        }
        refreshNavigation();
        load({share: Boolean(shared), preferredBin: shared?.bin});
    } catch (error) {
        view.catalog.textContent = error.message;
    }
}

initialize();
