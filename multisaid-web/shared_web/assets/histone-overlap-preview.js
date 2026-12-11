"use strict";

(() => {
    const panel = document.querySelector("[data-histone-peak-overlap]");
    if (!panel) return;

    const endpoint = "/api/review/chromatin/peak-overlap";
    const numbers = new Intl.NumberFormat("en-US");
    const ratios = new Intl.NumberFormat("en-US", {maximumFractionDigits: 4});
    const pageSize = 40;
    const node = (tag, text, className) => {
        const element = document.createElement(tag);
        if (text) element.textContent = text;
        if (className) element.className = className;
        return element;
    };
    const button = (label, action) => {
        const element = node("button", label, "chip-button");
        element.type = "button";
        if (action) element.addEventListener("click", action);
        return element;
    };
    function table(label, headings, records) {
        const frame = node("div", null, "chip-table-wrap");
        frame.tabIndex = 0;
        frame.setAttribute("role", "region");
        frame.setAttribute("aria-label", label);
        const grid = node("table");
        grid.setAttribute("aria-label", label);
        const head = grid.createTHead().insertRow();
        headings.forEach(label => {
            const cell = node("th", label);
            cell.scope = "col";
            head.append(cell);
        });
        const body = grid.createTBody();
        records.forEach(values => {
            const row = body.insertRow();
            values.forEach(value => { row.insertCell().textContent = value; });
        });
        frame.append(grid);
        return frame;
    }

    const statuses = node("p", "", "chip-note");
    statuses.setAttribute("role", "status");
    const retry = button("Retry");
    retry.hidden = true;

    const form = node("form");
    const selection = node("fieldset", null, "histone-overlap-choices");
    selection.append(node("legend", "Peak sets"));
    const checkboxes = node("div", null, "histone-overlap-libraries");
    selection.append(checkboxes);
    const start = button("Compare peak sets");
    start.type = "submit";
    start.classList.add("chip-primary");
    start.disabled = true;
    form.append(selection, start);

    const results = node("section", null, "histone-overlap-results");
    results.setAttribute("aria-label", "Overlap results");
    results.hidden = true;
    const summaries = node("div");
    const actions = node("div", null, "chip-controls");
    const filterLabel = node("label", "Exact membership", "chip-field");
    const filter = node("select");
    filterLabel.append(filter);
    const download = button("Download filtered TSV", exportRows);
    actions.append(filterLabel, download);
    const pager = node("div", null, "chip-actions");
    const previous = button("Previous intervals", () => navigate(-pageSize));
    const next = button("Next intervals", () => navigate(pageSize));
    const page = node("span");
    pager.append(previous, page, next);
    const intervals = node("div");
    results.append(summaries, actions, intervals, pager);
    panel.append(form, statuses, retry, results);

    let catalog = new Map(), current = null, active = null, exporting = false, lastAction = null, retryNeeded = false;
    const selected = () => Array.from(checkboxes.querySelectorAll(":checked"), input => input.value);
    const options = (sets, mask, offset) => ({
        view: "comparison", sets: sets.join(","), mask, offset, limit: pageSize,
    });
    const textLabel = id => catalog.get(id).label;
    const exactLabel = (sets, membership) => membership.map(index => textLabel(sets[index - 1])).join(" + ");

    async function fetchJSON(parameters, signal) {
        const response = await fetch(endpoint + "?" + new URLSearchParams(parameters), {
            signal, headers: {Accept: "application/json"},
        });
        if (!response.ok) throw new Error("The local overlap data could not be loaded.");
        return response.json();
    }

    async function run(label, target, action, work) {
        active?.abort();
        const task = new AbortController();
        active = task;
        lastAction = action;
        retryNeeded = false;
        if (document.activeElement !== retry) retry.hidden = true;
        statuses.textContent = label;
        target.setAttribute("aria-busy", "true");
        const finish = window.MultiSAIDLoading?.start(label, {signal: task.signal, announce: false});
        try {
            await work(task.signal);
        } catch (error) {
            if (!task.signal.aborted) {
                statuses.textContent = error.message;
                retryNeeded = true;
                retry.hidden = false;
            }
        } finally {
            finish?.();
            if (active === task) {
                target.removeAttribute("aria-busy");
                active = null;
            }
        }
    }

    function readCatalog() {
        return run("Loading corrected peak sets…", form, readCatalog, async signal => {
            const data = await fetchJSON({view: "catalog"}, signal);
            if (signal.aborted) return;
            catalog = new Map(data.overlap.map(entry => [entry.id, entry]));
            if (catalog.size < 2) throw new Error("This preview needs at least two corrected peak sets.");
            const libraryNodes = data.overlap.map((entry, index) => {
                const label = node("label", null, "histone-overlap-library");
                const checkbox = node("input");
                checkbox.type = "checkbox";
                checkbox.value = entry.id;
                checkbox.checked = index < 2;
                label.append(checkbox, node("span", entry.label));
                return label;
            });
            checkboxes.replaceChildren(...libraryNodes);
            start.disabled = false;
            statuses.textContent = "Choose two to four peak sets, then select Compare peak sets.";
        });
    }

    function drawSummaries(data, sets) {
        const jaccard = sets.map((id, index) => [
            textLabel(id), ...data.jaccard[index].map(value => value === null ? "—" : ratios.format(value)),
        ]);
        summaries.replaceChildren(
            node("h2", "Whole-genome summary"),
            table("Peak set coverage", ["Peak set", "Peaks", "Shared peaks", "Unique peaks", "Covered bp"],
                data.sets.map(set => [textLabel(set.id), ...[
                    set.peaks, set.shared_peaks, set.unique_peaks, set.covered_bp,
                ].map(value => numbers.format(value))])),
            node("h3", "Base-pair Jaccard"),
            table("Base-pair Jaccard", ["Peak set", ...sets.map(textLabel)], jaccard),
        );
        filter.replaceChildren(new Option("All memberships", "0"), ...data.intersections.map(entry =>
            new Option(exactLabel(sets, entry.sets), String(entry.mask))));
    }

    function showComparison(sets, mask = 0, offset = 0) {
        return run("Loading overlap intervals…", results, () => showComparison(sets, mask, offset), async signal => {
            const data = await fetchJSON(options(sets, mask, offset), signal);
            if (signal.aborted) return;
            if (!current || current.sets.join(",") !== sets.join(",")) drawSummaries(data, sets);
            current = {sets, mask, offset, total: data.total};
            filter.value = String(mask);
            intervals.replaceChildren(data.rows.length ? table(
                "Genomic intervals", ["Chromosome", "Start", "End", "Base pairs", "Peak sets"],
                data.rows.map(row => [
                    row.chrom, numbers.format(row.start), numbers.format(row.end), numbers.format(row.bp),
                    row.experiment_ids.split(",").map(textLabel).join(" + "),
                ]),
            ) : node("p", "No intervals match this exact membership.", "chip-note"));
            previous.setAttribute("aria-disabled", String(offset === 0));
            next.setAttribute("aria-disabled", String(offset + data.rows.length >= data.total));
            download.disabled = data.total === 0;
            page.textContent = data.total ? `${numbers.format(offset + 1)}–${numbers.format(offset + data.rows.length)} of ${numbers.format(data.total)}` : "0 intervals";
            results.hidden = false;
            statuses.textContent = `${numbers.format(data.total)} genomic intervals match this membership.`;
        });
    }

    function navigate(delta) {
        if (!current) return;
        const offset = current.offset + delta;
        if (offset < 0 || offset >= current.total) return;
        showComparison(current.sets, current.mask, offset);
    }

    async function exportRows() {
        if (!current || exporting) return;
        const {sets, mask} = current;
        exporting = true;
        statuses.textContent = "Preparing filtered overlap TSV…";
        const finish = window.MultiSAIDLoading?.start("Preparing filtered overlap TSV…", {announce: false});
        try {
            const query = new URLSearchParams({view: "comparison", sets: sets.join(","), mask, format: "tsv"});
            const response = await fetch(endpoint + "?" + query);
            if (!response.ok) throw new Error("The filtered TSV could not be downloaded. Try again.");
            const url = URL.createObjectURL(await response.blob());
            const link = node("a");
            link.href = url;
            link.download = "histone-peak-overlap.tsv";
            document.body.append(link);
            link.click();
            link.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 10000);
            statuses.textContent = "The filtered TSV has been downloaded.";
        } catch (error) {
            statuses.textContent = error.message;
        } finally {
            finish?.();
            exporting = false;
        }
    }

    form.addEventListener("submit", event => {
        event.preventDefault();
        const sets = selected();
        if (sets.length < 2 || sets.length > 4) {
            statuses.textContent = "Select two to four peak sets to compare.";
            return;
        }
        showComparison(sets);
    });
    filter.addEventListener("change", () => showComparison(current.sets, Number(filter.value)));
    retry.addEventListener("click", () => lastAction?.());
    retry.addEventListener("blur", () => { if (!retryNeeded) retry.hidden = true; });
    window.addEventListener("pagehide", event => { if (!event.persisted) active?.abort(); });
    readCatalog();
})();
