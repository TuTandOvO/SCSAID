"use strict";

const elements = Object.fromEntries([
    "catalog", "form", "species", "assay", "query", "experiment", "match", "locus", "chrom", "start", "end",
    "details", "title", "summary", "method", "study", "libraries", "status", "result", "region", "rows",
    "table", "pages", "previous", "page", "next", "peak-set", "peak-set-label", "control-evidence",
    "compare-set", "compare-set-label"
].map(name => [name, document.getElementById(`chromatin-${name}`)]));
const number = new Intl.NumberFormat();
const percent = new Intl.NumberFormat(undefined, {style: "percent", maximumFractionDigits: 1});
const unsigned = /^[0-9]{1,9}$/;
const pageSize = 80;
const maxOffset = 4 * 2 ** 20;
const policyLabels = {archive_policy: "Archive duplicate policy", deduplicated_sensitivity: "Deduplicated"};
const controlLabels = {negative_control: "Negative control", igg: "IgG control"};
const methodLabels = {
    single_replicate_passthrough: "Single library",
    pooled_narrow_peaks_with_replicate_overlap: "Pooled narrow peaks with replicate overlap",
    pooled_broad_peaks_with_replicate_overlap: "Pooled broad peaks with replicate overlap",
};
let catalog;
let experiments;
let selection;
let submitted;
let currentRequest;
let primaryPage = null;
let displayedPage = null;
let peakOptions = new Map();
let requireExperimentChoice = false;
let refreshNavigation;
const overlap = window.createChromatinOverlap?.({fetchPage});

async function api(route, query, signal) {
    const search = query ? `?${new URLSearchParams(query)}` : "";
    const finish = window.MultiSAIDLoading?.start("Loading chromatin evidence…", {signal, announce: false});
    try {
        const response = await fetch(`/api/review/chromatin/${route}${search}`, {signal});
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || "The chromatin archive is temporarily unavailable.");
        return data;
    } finally {
        finish?.();
    }
}

function fetchPage(query, offset, signal) {
    return api("interval", {...query, offset}, signal);
}

function cell(tag, content) {
    const node = document.createElement(tag);
    node.textContent = content ?? "—";
    return node;
}

function renderPage(data) {
    const branch = peakOptions.get(data.peak_set)?.label ?? (data.peak_set === "matched_input" ? "Matched input" : "Archive");
    elements.region.textContent = `${data.assembly} · ${data.chrom}:${number.format(data.start0)}–${number.format(data.end0)} · ${branch}`;
    const sampleLink = document.querySelector('.epi-open-locus');
    sampleLink.textContent = 'Open this locus in Histone signal tracks';
    sampleLink.href = epigenomicsViewer.detail({dataset:data.experiment, assembly:data.assembly,
        chrom:data.chrom, start:data.start0, end:data.end0});
    elements.rows.replaceChildren(...data.rows.map(peak => {
        const row = document.createElement("tr");
        const name = cell("th", peak.name);
        name.scope = "row";
        row.append(name, ...[peak.start0, peak.end0, peak.summit0, peak.caller_score].map(value =>
            cell("td", value === null ? null : number.format(value))),
        ...[peak.signal_value, peak.minus_log10_p, peak.minus_log10_q].map(value => cell("td", value)));
        return row;
    }));
    const hasRows = data.rows.length > 0;
    elements.table.hidden = !hasRows;
    elements.pages.hidden = !hasRows && data.offset === 0;
    elements.previous.disabled = data.offset === 0;
    elements.next.disabled = data.next_offset === null;
    elements.page.textContent = hasRows ? `Peaks ${number.format(data.offset + 1)}–${number.format(data.offset + data.rows.length)}` : "No peaks on this page";
    elements.previous.onclick = () => loadPeaks(Math.max(0, data.offset - data.page_size));
    elements.next.onclick = () => loadPeaks(data.next_offset);
    elements.status.textContent = hasRows ? elements.page.textContent : data.offset > 0
        ? "No peaks are available on this results page." : "No peaks overlap this interval.";
    elements.result.hidden = false;
}

function updateAddress() {
    const url = new URL(window.location.href);
    const {experiment, chrom, start, end, peak_set: peakSet} = submitted;
    if (url.searchParams.get('dataset') !== experiment || url.searchParams.get('chrom') !== chrom ||
        url.searchParams.get('start') !== String(start) || url.searchParams.get('end') !== String(end)) {
        url.searchParams.delete('gene');
        url.searchParams.delete('locus');
    }
    const params = {dataset: experiment, assembly: selection.assembly, peak_set: peakSet, compare_peak_set: elements["compare-set"]?.value,
        chrom, start, end, offset: displayedPage.offset};
    for (const [key, value] of Object.entries(params)) {
        if (value == null || value === "") url.searchParams.delete(key);
        else url.searchParams.set(key, value);
    }
    if (url.href !== window.location.href) history.replaceState(history.state, "", url);
}

function resetOverlap() {
    primaryPage = displayedPage = null;
    overlap?.clear();
}

function compareCurrentLocus() {
    if (!overlap || !submitted || !displayedPage || elements.result.hidden) return;
    const secondary = elements["compare-set"]?.value;
    const primary = peakOptions.get(submitted.peak_set);
    const other = comparisonOptions(submitted.peak_set).find(([id]) => id === secondary)?.[1];
    if (!primary || !other) return;
    const {sample, control, control_kind: kind, control_note: controlNote} = primary.comparison;
    overlap.load(submitted, secondary, primaryPage, {primaryLabel: primary.label, secondaryLabel: other.label,
        sample, control, controlLabel: controlLabels[kind], assembly: selection.assembly, controlNote});
}

async function loadPeaks(offset = 0, {share = true, compareAfter = false} = {}) {
    if (!submitted || offset === null) return;
    currentRequest?.abort();
    const request = new AbortController();
    currentRequest = request;
    const query = submitted;
    elements.status.textContent = "Loading peaks…";
    elements.previous.disabled = true;
    elements.next.disabled = true;
    try {
        const data = await fetchPage(query, offset, request.signal);
        if (currentRequest !== request || submitted !== query) return;
        if (data.experiment !== query.experiment || data.assembly !== selection.assembly ||
            data.chrom !== query.chrom || data.start0 !== query.start || data.end0 !== query.end ||
            (data.peak_set ?? "archive") !== query.peak_set || data.offset !== offset ||
            data.page_size !== pageSize || !Array.isArray(data.rows)) {
            throw new Error("The returned peak page did not match the requested experiment, peak set and locus.");
        }
        displayedPage = data;
        if (offset === 0) primaryPage = data;
        renderPage(data);
        if (share) updateAddress();
        if (compareAfter) compareCurrentLocus();
    } catch (error) {
        if (currentRequest !== request || request.signal.aborted) return;
        elements.result.hidden = true;
        elements.status.textContent = error.message;
    }
}

function setChromosomeLimits() {
    const size = catalog.chromosomes[selection.assembly][elements.chrom.value];
    elements.start.max = size - 1;
    elements.end.max = size;
}

function queryPeaks(query, offset = 0, share = true) {
    submitted = Object.freeze(query);
    resetOverlap();
    elements.result.hidden = true;
    loadPeaks(offset, {share, compareAfter: true});
}

function submitLocus({offset = 0, share = true} = {}) {
    if (!selection) return;
    const start = elements.start.valueAsNumber;
    const end = elements.end.valueAsNumber;
    elements.end.setCustomValidity("");
    if (end <= start || end - start > catalog.max_window) {
        elements.end.setCustomValidity(`Enter an end after the start and within ${number.format(catalog.max_window)} bp.`);
    }
    if (!elements.form.reportValidity()) return;
    queryPeaks({experiment: selection.id, chrom: elements.chrom.value, start, end,
        peak_set: elements["peak-set"].value}, offset, share);
}

function renderPeakSet() {
    const {assembly, peaks, peak_type: peakType, method, fallback, matched_input: matched} = selection;
    const peakSet = elements["peak-set"].value;
    const showingMatched = peakSet === "matched_input";
    const chosen = peakOptions.get(peakSet);
    const total = chosen?.profile.peaks ?? (showingMatched ? matched.peaks : peaks);
    elements.summary.textContent = `${assembly} · ${peakType} · ${number.format(total)} peaks`;
    elements.libraries.textContent = chosen ? "" : `· ${selection.replicates.join(", ")}`;
    elements["control-evidence"].hidden = !chosen;
    if (chosen) {
        const {comparison, profile} = chosen;
        const control = controlLabels[comparison.control_kind];
        elements.method.textContent = `Single library ${comparison.sample} · ${policyLabels[profile.policy]} · ${profile.arm === "matched_control" ? `${control} ${comparison.control}` : "No control"}`;
        const overlap = percent.format(comparison.control_jaccard[profile.policy]);
        const sensitivity = percent.format(comparison.duplicate_policy_jaccard);
        elements["control-evidence"].textContent = `Genome-wide covered-base Jaccard with and without ${comparison.control} is ${overlap}. Between controlled profiles across duplicate policies it is ${sensitivity}.${comparison.control_note ? ` ${comparison.control_note}` : ""}`;
        return;
    }
    elements.method.textContent = showingMatched
        ? `Single library · ${matched.treatment} · Matched input ${matched.input}`
        : `${methodLabels[method] || method}${fallback ? " · Reproducibility fallback" : ""}`;
}

function setPeakOptions() {
    peakOptions = new Map();
    const archiveLabel = selection?.replicates.length > 1 ? "Archive · pooled control-free" : "Archive · control-free";
    const options = [new Option(archiveLabel, "archive")];
    if (selection?.matched_input) options.push(new Option("Matched input", "matched_input"));
    for (const comparison of selection?.control_comparisons ?? []) {
        const group = document.createElement("optgroup");
        group.label = comparison.sample;
        for (const profile of comparison.profiles) {
            const arm = profile.arm === "matched_control" ? controlLabels[comparison.control_kind] : "No control";
            const label = `${policyLabels[profile.policy]} · ${arm}`;
            const optionLabel = `${profile.policy === "archive_policy" ? "Archive policy" : policyLabels[profile.policy]} · ${arm}`;
            peakOptions.set(profile.id, {comparison, profile, label, optionLabel});
            group.append(new Option(optionLabel, profile.id));
        }
        options.push(group);
    }
    elements["peak-set"].replaceChildren(...options);
    elements["peak-set-label"].hidden = options.length === 1;
}

function comparisonOptions(peakSet) {
    const primary = peakOptions.get(peakSet);
    if (!primary) return [];
    return [...peakOptions].filter(([, candidate]) => candidate.comparison === primary.comparison &&
        (candidate.profile.policy === primary.profile.policy) !== (candidate.profile.arm === primary.profile.arm));
}

function setCompareOptions(preferred = "") {
    const select = elements["compare-set"];
    if (!select) return;
    const candidates = overlap ? comparisonOptions(elements["peak-set"].value) : [];
    select.replaceChildren(new Option("No comparison", ""), ...candidates.map(([id, candidate]) => new Option(candidate.optionLabel, id)));
    select.value = candidates.some(([id]) => id === preferred) ? preferred : "";
    elements["compare-set-label"].hidden = candidates.length === 0;
}

function readSharedLocus(params) {
    const assembly = params.get("assembly");
    if (params.getAll("assembly").length > 1 || (assembly && assembly !== selection.assembly &&
        ({hg38: "GRCh38", mm10: "GRCm38"})[assembly] !== selection.assembly)) return null;
    const keys = ["peak_set", "compare_peak_set", "chrom", "start", "end", "offset"];
    if (!keys.some(key => params.has(key))) return undefined;
    if (!params.has("dataset")) return null;
    const [peakSet = "archive", compareSet, chrom, start, end, offset] = keys.map(key => params.getAll(key)[0]);
    const coordinates = [chrom, start, end].some(value => value !== undefined);
    if (keys.some(key => params.getAll(key).length > 1) ||
        ![...elements["peak-set"].options].some(option => option.value === peakSet) ||
        (compareSet !== undefined && !comparisonOptions(peakSet).some(([id]) => id === compareSet)) ||
        (offset !== undefined && (!coordinates || !unsigned.test(offset)))) return null;
    const page = Number(offset ?? 0);
    if (page > maxOffset || page % pageSize !== 0) return null;
    const locus = coordinates ? {chrom, start: Number(start), end: Number(end)} : {
        chrom: elements.chrom.value, start: elements.start.valueAsNumber, end: elements.end.valueAsNumber
    };
    const size = catalog.chromosomes[selection.assembly][locus.chrom];
    if ((coordinates && (!unsigned.test(start) || !unsigned.test(end))) || !Number.isSafeInteger(size) ||
        !Number.isSafeInteger(locus.start) || !Number.isSafeInteger(locus.end) || locus.start < 0 || locus.end <= locus.start ||
        locus.end > size || locus.end - locus.start > catalog.max_window) return null;
    return {...locus, peakSet, compareSet, offset: page};
}

function selectExperiment(initialParams) {
    currentRequest?.abort();
    submitted = null;
    resetOverlap();
    elements.result.hidden = true;
    elements.status.textContent = requireExperimentChoice
        ? "The requested chromatin dataset is unavailable. Choose an experiment to inspect its peaks." : "";
    selection = experiments.get(elements.experiment.value);
    elements.details.hidden = !selection;
    elements.locus.disabled = !selection;
    setPeakOptions();
    setCompareOptions();
    if (!selection) {
        refreshNavigation();
        return;
    }
    const {id, target, assembly, assay, study, example} = selection;
    const assayLabel = catalog.assays[assay];
    elements.title.textContent = `${target} · ${assayLabel}`;
    elements.title.title = id;
    elements.study.textContent = study;
    elements.study.href = `https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=${encodeURIComponent(study)}`;
    const chromosomes = Object.keys(catalog.chromosomes[assembly]).sort((a, b) => a.localeCompare(b, "en", {numeric: true}));
    elements.chrom.replaceChildren(...chromosomes.map(chrom => new Option(chrom, chrom)));
    elements.chrom.value = example.chrom;
    elements.start.value = example.start0;
    elements.end.value = example.end0;
    const shared = initialParams ? readSharedLocus(initialParams) : undefined;
    if (shared) {
        elements["peak-set"].value = shared.peakSet;
        setCompareOptions(shared.compareSet);
        elements.chrom.value = shared.chrom;
        elements.start.value = shared.start;
        elements.end.value = shared.end;
    }
    renderPeakSet();
    setChromosomeLimits();
    refreshNavigation();
    if (shared === null) {
        elements.status.textContent = "This locus link is invalid. Choose an available peak set and genomic interval to continue.";
        return;
    }
    submitLocus({offset: shared?.offset ?? 0, share: !initialParams || Boolean(shared)});
}

function filterExperiments(preferred = elements.experiment.value, initialParams) {
    const term = elements.query.value.trim().toLowerCase();
    const old = elements.experiment.value;
    const matches = catalog.experiments.filter(exp =>
        (elements.species.value === "all" || exp.species === elements.species.value) &&
        (elements.assay.value === "all" || exp.assay === elements.assay.value) &&
        [exp.target, exp.study, exp.id, exp.matched_input?.treatment, exp.matched_input?.input, ...exp.replicates,
            ...(exp.control_comparisons ?? []).map(comparison => comparison.control)]
            .some(value => value?.toLowerCase().includes(term)));
    const options = matches.map(exp => new Option(
        [exp.target, exp.matched_input?.treatment, exp.study, exp.assembly, exp.replicates.join(", ")]
            .filter(Boolean).join(" · "), exp.id));
    if (requireExperimentChoice && options.length) {
        const prompt = new Option("Choose an experiment", "");
        prompt.disabled = true;
        options.unshift(prompt);
    }
    elements.experiment.replaceChildren(...options);
    elements.experiment.disabled = matches.length === 0;
    if (requireExperimentChoice) elements.experiment.value = "";
    else if (matches.some(exp => exp.id === preferred)) elements.experiment.value = preferred;
    elements.match.textContent = matches.length
        ? `${number.format(matches.length)} matching ${matches.length === 1 ? "experiment" : "experiments"}`
        : "No matching experiments.";
    if (old !== elements.experiment.value || !selection) selectExperiment(initialParams);
}

elements.form.addEventListener("submit", event => {
    event.preventDefault();
    submitLocus();
});
for (const input of [elements.start, elements.end]) input.addEventListener("input", () => elements.end.setCustomValidity(""));
elements.chrom.addEventListener("change", () => {
    setChromosomeLimits();
    elements.start.value = 0;
    elements.end.value = Math.min(Number(elements.end.max), 2000);
    elements.end.setCustomValidity("");
});
elements.experiment.addEventListener("change", () => {
    if (elements.experiment.value) requireExperimentChoice = false;
    selectExperiment();
});
elements["peak-set"].addEventListener("change", () => {
    if (!selection) return;
    setCompareOptions(elements["compare-set"]?.value);
    renderPeakSet();
    if (submitted?.experiment === selection.id) {
        queryPeaks({...submitted, peak_set: elements["peak-set"].value});
    }
});
elements["compare-set"]?.addEventListener("change", () => {
    overlap?.clear();
    if (!submitted || !displayedPage || elements.result.hidden) return;
    updateAddress();
    compareCurrentLocus();
});
for (const filter of [elements.species, elements.assay]) filter.addEventListener("change", () => filterExperiments());
elements.query.addEventListener("input", () => filterExperiments());

async function initialize() {
    try {
        catalog = await api("catalog");
        experiments = new Map(catalog.experiments.map(exp => [exp.id, exp]));
        elements.assay.append(...Object.entries(catalog.assays).map(([id, label]) => new Option(label, id)));
        elements.catalog.textContent = `${number.format(catalog.summary.experiments)} audited experiments · ${number.format(catalog.summary.peak_rows)} native peak records`;
        elements.form.hidden = false;
        refreshNavigation = window.initializeGenomeNavigation({
            start: elements.start, end: elements.end,
            limits: () => selection && {
                chromosomeSize: catalog.chromosomes[selection.assembly][elements.chrom.value], maxUnits: catalog.max_window
            },
            onMove: submitLocus
        });
        const initialParams = new URLSearchParams(window.location.search);
        const datasets = initialParams.getAll("dataset");
        const preferred = datasets.length === 1 && experiments.has(datasets[0]) ? datasets[0] : "";
        requireExperimentChoice = datasets.length > 0 && !preferred;
        filterExperiments(preferred, initialParams);
    } catch (error) {
        elements.catalog.textContent = error.message;
    }
}

initialize();
