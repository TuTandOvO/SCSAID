"use strict";

window.createMirnaExpression = function ({onSelect}) {
    const section = document.getElementById("mirna-expression");
    const context = section.querySelector("#mirna-expression-context");
    const caption = context.querySelector("span");
    const scale = section.querySelector("#mirna-expression-scale");
    const rows = section.querySelector("#mirna-expression-rows");
    const inspector = section.querySelector("#mirna-expression-inspector");
    const status = section.querySelector("#mirna-expression-inspector-status");
    const meta = section.querySelector("#mirna-expression-meta");
    const details = section.querySelector("#mirna-expression-details") ?? meta;
    const integer = new Intl.NumberFormat();
    const cpmDisplay = new Intl.NumberFormat(undefined, {maximumFractionDigits: 2});
    const cpmExact = new Intl.NumberFormat(undefined, {maximumFractionDigits: 6});
    let entriesByRun = new Map();
    let activeRun = null;

    function node(tag, content, className) {
        const element = document.createElement(tag);
        if (content !== undefined) element.textContent = content;
        if (className) element.className = className;
        return element;
    }

    function readCount(value) {
        return Number.isSafeInteger(value) && value >= 0 ? integer.format(value) : "Unavailable";
    }

    function validCpm(value) {
        return Number.isFinite(value) && value >= 0;
    }

    function addMetric(target, key, label, value) {
        const item = node("div");
        const measure = node("dd", value);
        measure.dataset.mirnaMetric = key;
        item.append(node("dt", label), measure);
        target.append(item);
    }

    function buildEntry(entry, maximum) {
        const {value, library} = entry;
        const button = node("button", undefined, "mirna-expression-button");
        const isValid = validCpm(value.cpm);
        const measuredZero = value.count === 0 && value.cpm === 0;
        button.type = "button";
        button.dataset.mirnaExpressionRun = value.run;
        button.setAttribute("aria-pressed", "false");
        if (measuredZero) button.classList.add("mirna-expression-zero");
        const specimen = [library.sample, library.specimen].filter(Boolean).join(" · ");
        const description = isValid ? `${cpmExact.format(value.cpm)} CPM` : "CPM unavailable";
        button.setAttribute("aria-label", `${value.run}, ${specimen}, ${description}${measuredZero ? ", zero assigned reads" : ""}`);

        const label = node("span", undefined, "mirna-expression-label");
        label.append(node("strong", value.run, "mirna-expression-run"), node("small", specimen, "mirna-expression-specimen"));
        const track = node("span", undefined, "mirna-expression-track");
        track.setAttribute("aria-hidden", "true");
        const bar = node("span", undefined, "mirna-expression-bar");
        const width = isValid ? Math.min(100, value.cpm * 100 / maximum) : 0;
        bar.style.setProperty("--mirna-cpm-width", `${width}%`);
        track.append(bar);
        const amount = isValid ? `${cpmDisplay.format(value.cpm)} CPM` : "Unavailable";
        button.append(label, track, node("span", amount, "mirna-expression-value"));
        entriesByRun.set(value.run, {entry, button});
        const row = node("li", undefined, "mirna-expression-row");
        row.append(button);
        return row;
    }

    function select(run) {
        const previous = entriesByRun.get(activeRun);
        previous?.button.setAttribute("aria-pressed", "false");
        const selected = entriesByRun.get(run);
        activeRun = selected ? run : null;
        selected?.button.setAttribute("aria-pressed", "true");
        meta.replaceChildren();
        details.hidden = !selected;
        if (!selected) {
            status.textContent = entriesByRun.size ? "Choose a library to inspect its measurements." : "";
            return;
        }

        const {value, library} = selected.entry;
        const group = /^matched_(\d+)$/.exec(library.matched_group);
        status.textContent = `Inspecting ${value.run} · ${library.geo_sample}.`;
        addMetric(meta, "count", "Cluster reads", readCount(value.count));
        addMetric(meta, "denominator", "Exact-canonical library reads", readCount(library.canonical_reads));
        addMetric(meta, "cpm", "CPM", validCpm(value.cpm) ? cpmExact.format(value.cpm) : "Unavailable");
        addMetric(meta, "specimen", "Source specimen", library.specimen || "Unavailable");
        addMetric(meta, "preservation", "Preservation", library.preservation === "FF" ? "Fresh frozen" : library.preservation || "Unavailable");
        addMetric(meta, "matched-set", "Matched set", group ? `Matched set ${group[1]}` : library.matched_group || "No recorded matched set");
    }

    rows.addEventListener("click", event => {
        const button = event.target.closest("button[data-mirna-expression-run]");
        if (!button) return;
        const run = button.dataset.mirnaExpressionRun;
        select(run);
        onSelect(run);
    });

    return {
        render({entries, maxCpm, selectedRun}) {
            entriesByRun = new Map();
            const maximum = validCpm(maxCpm) ? Math.max(1, maxCpm) : 1;
            const children = entries.map(entry => buildEntry(entry, maximum));
            if (!children.length) children.push(node("li", "No libraries match this view.", "mirna-expression-empty"));
            rows.replaceChildren(...children);
            if (caption) caption.textContent = "Counts per million exact-canonical reads. Zero means no reads assigned to the cluster.";
            if (scale) scale.textContent = `Scale 0–${cpmExact.format(maximum)} CPM across all libraries for this cluster`;
            section.hidden = false;
            inspector.hidden = entriesByRun.size === 0;
            select(selectedRun);
        },
        select,
        clear() {
            entriesByRun = new Map();
            rows.replaceChildren();
            if (scale) scale.textContent = "";
            inspector.hidden = true;
            section.hidden = true;
            select(null);
        }
    };
};
