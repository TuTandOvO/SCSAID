"use strict";

const mirna = Object.fromEntries([
    "catalog", "form", "query", "search-status", "match-control", "match", "status", "result", "feature",
    "summary", "aliases", "yield", "filter-status", "rows", "group", "group-control", "matched-link"
].map(name => [name, document.getElementById(`mirna-${name}`)]));
const integer = new Intl.NumberFormat();
const decimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const libraryScope = document.body.dataset.release === "public-data" ? "focused libraries" : "staged libraries";
const yieldOptions = new Set(["all", "clears_threshold", "below_threshold"]);
const clusterPattern = /^h_mirbase_[0-9]{5}$/;
let libraries = new Map();
let groups = new Set();
let threshold;
let activeProfile;
let currentRequest;
let libraryPicker;
let selectedRun = null;
const expression = window.createMirnaExpression?.({onSelect: commitSelection});
const targetNetwork = window.createMirnaTargetNetwork?.();
const targetEnrichment = window.createMirnaTargetEnrichment?.();

async function request(path, params, signal) {
    const query = params ? `?${new URLSearchParams(params)}` : "";
    const finish = window.MultiSAIDLoading?.start("Loading microRNA evidence…", {signal, announce: false});
    try {
        const resp = await fetch(`/api/review/mirna/${path}${query}`, {signal});
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) throw new Error(data.error || "The microRNA reviewer is temporarily unavailable.");
        return data;
    } finally {
        finish?.();
    }
}

function text(tag, content) {
    const node = document.createElement(tag);
    node.textContent = content;
    return node;
}

function groupLabel(group) {
    if (group === "all") return "All specimens";
    if (group === "unmatched") return "Unmatched specimens";
    return `Matched set ${group.replace(/^matched_/, "")}`;
}

function currentScope() {
    return {dataset: libraryPicker?.value, group: mirna.group?.value || "all", yieldFilter: mirna.yield.value};
}

function libraryInScope(library, {dataset, group, yieldFilter}) {
    return Boolean(library) && (!dataset || library.run === dataset) &&
        (group === "all" || (library.matched_group || "unmatched") === group) &&
        (yieldFilter === "all" || library.mature_yield_review === yieldFilter);
}

function renderRow({value, library}, maxCpm) {
    const row = document.createElement("tr");
    row.setAttribute("role", "row");
    const header = document.createElement("th");
    header.scope = "row";
    header.setAttribute("role", "rowheader");
    const link = text("a", library.run);
    link.href = `https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=${encodeURIComponent(library.geo_sample)}`;
    header.append(link, text("small", library.sample));
    if (expression) {
        const inspect = text("button", "Inspect");
        inspect.type = "button";
        inspect.dataset.mirnaSelect = value.run;
        inspect.setAttribute("aria-label", `Inspect expression for ${value.run}`);
        inspect.setAttribute("aria-pressed", String(value.run === selectedRun));
        header.append(inspect);
    }
    const specimen = text("td", library.specimen);
    const preservation = library.preservation === "FF" ? "Fresh frozen" : library.preservation;
    specimen.append(text("small", library.matched_group ? `${preservation} · ${groupLabel(library.matched_group)}` : preservation));
    const count = text("td", integer.format(value.count));
    count.append(text("small", `of ${integer.format(library.canonical_reads)} exact-canonical reads`));
    const cpm = text("td", decimal.format(value.cpm));
    const meter = document.createElement("meter");
    meter.max = maxCpm;
    meter.value = value.cpm;
    meter.setAttribute("aria-hidden", "true");
    cpm.append(meter);
    const qc = text("td", `${decimal.format(library.broad_mature_yield_pct)}% broad mature yield`);
    qc.append(text("small", library.mature_yield_review === "below_threshold"
        ? `Below ${threshold}% review threshold` : `Clears ${threshold}% review threshold`),
    text("small", `${decimal.format(library.canonical_yield_pct)}% exact-canonical yield`),
    text("small", `${decimal.format(library.median_shared_top20)} of 20 shared in half-depth splits (median)`));
    for (const [cell, label] of [[specimen, ""], [count, "Cluster reads"], [cpm, "CPM"], [qc, "Library QC"]]) {
        cell.setAttribute("role", "cell");
        if (label) {
            const caption = text("span", label);
            caption.className = "mirna-mobile-label";
            caption.setAttribute("aria-hidden", "true");
            cell.prepend(caption);
        }
    }
    row.dataset.yield = library.mature_yield_review;
    row.dataset.mirnaRun = value.run;
    row.dataset.selected = String(value.run === selectedRun);
    row.append(header, specimen, count, cpm, qc);
    return row;
}

function renderScope() {
    if (!activeProfile) return;
    const scope = currentScope();
    const profiles = activeProfile.values.map(value => ({value, library: libraries.get(value.run)}));
    const scoped = profiles.filter(({library}) => libraryInScope(library, {...scope, yieldFilter: "all"}));
    const shown = scope.yieldFilter === "all" ? scoped
        : scoped.filter(({library}) => library.mature_yield_review === scope.yieldFilter);
    if (scope.dataset) selectedRun = shown[0]?.library.run ?? null;
    else if (!shown.some(({library}) => library.run === selectedRun)) selectedRun = null;
    const maxCpm = Math.max(1, ...activeProfile.values.map(row => row.cpm));
    mirna.rows.replaceChildren(...shown.map(entry => renderRow(entry, maxCpm)));
    expression?.render({entries: shown, maxCpm, selectedRun});
    const datasetProfile = scoped.find(({library}) => library.run === scope.dataset)?.value;
    mirna.summary.textContent = datasetProfile
        ? `${activeProfile.id} · ${datasetProfile.run} · ${integer.format(datasetProfile.count)} reads`
        : `${activeProfile.id} · Detected in ${activeProfile.detected_libraries} of ${libraries.size} libraries · ${integer.format(activeProfile.total_count)} reads`;
    mirna["filter-status"].textContent = scope.dataset
        ? (shown.length ? "Showing the selected library" : "The selected library does not match this review filter.")
        : scope.group === "all" ? `Showing ${shown.length} of ${libraries.size} ${libraryScope}`
            : `Showing ${shown.length} of ${scoped.length} libraries in ${groupLabel(scope.group)}`;
}

function showProfile(profile) {
    activeProfile = profile;
    const matrix = document.getElementById("mr-study-matrix");
    if (matrix) {
        const query = new URLSearchParams({tab:"expression",study:"GSE36236",mirna:profile.id});
        matrix.href = "/assays/mirna/?" + query + "#study-expression";
    }
    mirna.feature.textContent = profile.name;
    mirna.aliases.replaceChildren(...profile.aliases.map(({ name, accession }) => text("li", `${name} · ${accession}`)));
    mirna.result.hidden = false;
    renderScope();
    updateMatchedLink();
    mirna.status.textContent = "";
}

function updateAddress() {
    const url = new URL(window.location.href);
    const scope = currentScope();
    const settings = {dataset: scope.dataset, cluster: activeProfile.id, library: selectedRun,
        group: scope.group === "all" ? null : scope.group,
        yield: scope.yieldFilter === "all" ? null : scope.yieldFilter};
    for (const [key, value] of Object.entries(settings)) {
        if (value) url.searchParams.set(key, value);
        else url.searchParams.delete(key);
    }
    if (url.href !== window.location.href) history.replaceState(history.state, "", url);
}

function updateMatchedLink() {
    const link = mirna["matched-link"];
    if (!link) return;
    const run = libraryPicker?.value;
    const library = libraries.get(run);
    link.hidden = !activeProfile || !library?.matched_group;
    if (link.hidden) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("dataset");
    url.searchParams.set("cluster", activeProfile.id);
    url.searchParams.set("group", library.matched_group);
    url.searchParams.set("library", run);
    const yieldFilter = mirna.yield.value;
    if (yieldFilter === library.mature_yield_review) url.searchParams.set("yield", yieldFilter);
    else url.searchParams.delete("yield");
    link.href = url.pathname + url.search + url.hash;
}

function commitSelection(run) {
    if (!activeProfile || mirna.result.hidden || !libraryInScope(libraries.get(run), currentScope())) return;
    selectedRun = run;
    for (const row of mirna.rows.querySelectorAll("tr[data-mirna-run]")) {
        const selected = String(row.dataset.mirnaRun === run);
        row.dataset.selected = selected;
        row.querySelector("button[data-mirna-select]")?.setAttribute("aria-pressed", selected);
    }
    updateAddress();
}

function applyScope() {
    if (!activeProfile || mirna.result.hidden) return;
    renderScope();
    updateMatchedLink();
    updateAddress();
}

function beginRequest() {
    currentRequest?.abort();
    currentRequest = new AbortController();
    activeProfile = null;
    mirna.result.hidden = true;
    expression?.clear();
    targetNetwork?.clear();
    targetEnrichment?.clear();
    updateMatchedLink();
    return currentRequest;
}

function showError(message, operation) {
    if (operation === currentRequest && !operation.signal.aborted) {
        activeProfile = null;
        expression?.clear();
        updateMatchedLink();
        mirna.status.textContent = message;
        mirna.result.hidden = true;
    }
}

async function loadProfile(cluster, operation, {share = true, restoreTarget = false} = {}) {
    mirna.status.textContent = "Loading library profiles…";
    try {
        const profile = await request("profile", {cluster}, operation.signal);
        if (operation !== currentRequest || operation.signal.aborted) return;
        if (profile.id !== cluster || !Array.isArray(profile.aliases) || !Array.isArray(profile.values) ||
            profile.values.length !== libraries.size || new Set(profile.values.map(row => row.run)).size !== libraries.size ||
            !profile.values.every(row => libraries.has(row.run) && Number.isSafeInteger(row.count) && row.count >= 0 &&
                Number.isFinite(row.cpm) && row.cpm >= 0)) {
            throw new Error("The microRNA profile did not match the selected sequence cluster and catalog libraries.");
        }
        showProfile(profile);
        if (share) updateAddress();
        targetNetwork?.render(profile, {restore: restoreTarget});
        targetEnrichment?.render(profile, {restore: restoreTarget});
    } catch (error) {
        showError(error.message, operation);
    }
}

async function search({share = true, restoreTarget = false} = {}) {
    const operation = beginRequest();
    mirna["match-control"].hidden = true;
    mirna["search-status"].textContent = "";
    if (libraryPicker && !libraryPicker.value) {
        showError("The requested microRNA dataset is unavailable. Choose a library to explore its expression.", operation);
        return;
    }
    mirna.status.textContent = "Searching mature sequence clusters…";
    try {
        const answer = await request("search", {q: mirna.query.value.trim()}, operation.signal);
        if (operation !== currentRequest || operation.signal.aborted) return;
        if (!answer.matches.length) {
            showError("No mature sequence cluster matches this query.", operation);
            return;
        }
        mirna.match.replaceChildren(...answer.matches.map(({ id, name, detected_libraries: detected }) =>
            new Option(`${name} · ${id} · ${detected} libraries detected`, id)));
        mirna["match-control"].hidden = answer.matches.length === 1;
        if (answer.more) mirna["search-status"].textContent = "Showing the first 20 matches. Enter a longer query to narrow the results.";
        await loadProfile(mirna.match.value, operation, {share, restoreTarget});
    } catch (error) {
        showError(error.message, operation);
    }
}

function selectDataset(datasets) {
    const label = text("label", "Dataset library");
    label.className = "mirna-matches";
    libraryPicker = document.createElement("select");
    libraryPicker.id = "mirna-library";
    libraryPicker.required = true;
    libraryPicker.append(...Array.from(libraries.values(), library =>
        new Option(`${library.run} · ${library.geo_sample} · ${library.sample}`, library.run)));
    if (datasets.length === 1 && libraries.has(datasets[0])) {
        libraryPicker.value = datasets[0];
    } else {
        const prompt = new Option("Choose a library", "");
        prompt.disabled = true;
        libraryPicker.prepend(prompt);
        libraryPicker.value = "";
    }
    libraryPicker.addEventListener("change", () => {
        if (activeProfile && !mirna.result.hidden) applyScope();
        else if (mirna.query.value && clusterPattern.test(mirna.query.value)) {
            loadProfile(mirna.query.value, beginRequest());
        } else search();
    });
    label.append(libraryPicker);
    mirna.form.prepend(label);
    mirna.yield.options[0].textContent = "Any review status";
    if (mirna["group-control"]) mirna["group-control"].hidden = true;
}

function setGroupOptions() {
    const matched = Array.from(new Set(Array.from(libraries.values(), library => library.matched_group).filter(Boolean)))
        .sort((a, b) => a.localeCompare(b, "en", {numeric: true}));
    groups = new Set(["all", ...matched, "unmatched"]);
    mirna.group?.replaceChildren(...Array.from(groups, group => new Option(groupLabel(group), group)));
}

function readSettings(params) {
    const keys = ["cluster", "group", "yield", "library"];
    if (!keys.some(key => params.has(key))) return undefined;
    const [cluster, group = "all", yieldFilter = "all", run] = keys.map(key => params.getAll(key)[0]);
    const dataset = libraryPicker?.value;
    if (keys.some(key => params.getAll(key).length > 1) || (cluster !== undefined && !clusterPattern.test(cluster)) ||
        !groups.has(group) || !yieldOptions.has(yieldFilter) || (dataset && group !== "all") ||
        (run !== undefined && !libraryInScope(libraries.get(run), {dataset, group, yieldFilter}))) return null;
    return {cluster, group, yieldFilter, run};
}

function restoreCohortReturn(params, run) {
    if (libraryPicker || !run) return;
    const returns = params.getAll("return");
    const path = "/assays/mirna/";
    const raw = returns[0];
    if (returns.length !== 1 || !raw.startsWith(`${path}?`) || raw.includes("#")) return;
    const target = new URL(raw, window.location.origin);
    const datasets = target.searchParams.getAll("dataset");
    if (target.origin !== window.location.origin || target.pathname !== path || datasets.length !== 1 ||
        datasets[0] !== libraries.get(run)?.geo_sample) return;
    const back = document.querySelector(".mirna-review a.back-link[href]");
    if (back) back.href = target.pathname + target.search;
}

mirna.form.addEventListener("submit", event => {
    event.preventDefault();
    search();
});
mirna.match.addEventListener("change", () => loadProfile(mirna.match.value, beginRequest()));
mirna.yield.addEventListener("change", applyScope);
mirna.group?.addEventListener("change", applyScope);
mirna.rows.addEventListener("click", event => {
    const button = event.target.closest("button[data-mirna-select]");
    if (!button) return;
    const run = button.dataset.mirnaSelect;
    expression?.select(run);
    commitSelection(run);
});

request("catalog").then(catalog => {
    libraries = new Map(catalog.libraries.map(library => [library.run, library]));
    threshold = catalog.yield_review_threshold_pct;
    const excludedCount = catalog.excluded_count ?? catalog.excluded.length;
    mirna.catalog.textContent = `${libraries.size} ${libraryScope} · ${integer.format(catalog.feature_count)} mature sequence clusters · ${excludedCount} library excluded at raw-depth QC`;
    setGroupOptions();
    const params = new URLSearchParams(window.location.search);
    const datasets = params.getAll("dataset");
    if (datasets.length) selectDataset(datasets);
    mirna.form.hidden = false;
    if (libraryPicker && !libraryPicker.value) {
        mirna.status.textContent = "The requested microRNA dataset is unavailable. Choose a library to explore its expression.";
        return;
    }
    const settings = readSettings(params);
    if (settings === null) {
        mirna.status.textContent = "This expression link is invalid. Choose a microRNA and review scope to continue.";
        return;
    }
    if (settings) {
        if (mirna.group) mirna.group.value = settings.group;
        mirna.yield.value = settings.yieldFilter;
        selectedRun = settings.run ?? null;
        restoreCohortReturn(params, selectedRun);
        if (settings.cluster) {
            mirna.query.value = settings.cluster;
            loadProfile(settings.cluster, beginRequest(), {restoreTarget: true});
            return;
        }
    }
    search({share: Boolean(settings), restoreTarget: true});
}).catch(error => {
    mirna.catalog.textContent = error.message;
});
