"use strict";

window.createMirnaTargetEnrichment = function createMirnaTargetEnrichment({onResults} = {}) {
    const panel = document.getElementById("mirna-target-enrichment");
    const elements = Object.fromEntries([
        "alias", "alias-label", "status", "retry", "content", "summary", "controls", "top", "filter", "plot", "scale",
        "detail", "pathway-label", "pathway-link", "metrics", "overlap", "unmapped", "unmapped-genes", "example"
    ].map(name => [name, document.getElementById(`mirna-enrich-${name}`)]));
    const {alias, status, retry, content, summary, controls, top, filter, plot, scale, detail, metrics, overlap, unmapped, example} = elements;
    const whole = new Intl.NumberFormat();
    const decimal = new Intl.NumberFormat(undefined, {maximumFractionDigits: 3});
    const probability = new Intl.NumberFormat(undefined, {maximumSignificantDigits: 6, useGrouping: false});
    const accessionPattern = /^MIMAT[0-9]+$/;
    const pathwayPattern = /^R-HSA-[0-9]+$/;
    const genePattern = /^ENSG[0-9]{11}$/;
    const topOptions = new Set(["10", "20", "30"]);
    const filterOptions = new Set(["all", "significant"]);
    const keys = ["enrich_mirna", "enrich_pathway", "enrich_top", "enrich_filter"];
    let indexRequest, pendingIndex;
    let active;

    function node(tag, value, className) {
        const element = document.createElement(tag);
        if (value !== undefined) element.textContent = value;
        if (className) element.className = className;
        return element;
    }

    function readIndex() {
        if (indexRequest) return indexRequest;
        const controller = pendingIndex = new AbortController();
        indexRequest = fetch("/data/mirna-enrichment/target-enrichment-v98.json", {signal: controller.signal, headers: {Accept: "application/json"}})
            .then(async response => {
                if (!response.ok) throw new Error();
                const data = await response.json();
                const facts = data?.summary;
                if (data?.schema !== 1 || data.source?.name !== "Reactome" || data.source.version !== 98 ||
                    data.source.doi !== "10.5281/zenodo.24067822" || !Array.isArray(data.background) ||
                    data.background.length !== facts?.backgroundGenes || !data.pathways || !data.profiles ||
                    !Number.isSafeInteger(facts.testedPathways) || facts.minMappedTargets !== 5 || facts.fdrThreshold !== 0.05) {
                    throw new Error();
                }
                if (pendingIndex === controller) pendingIndex = null;
                return data;
            }).catch(error => {
                if (pendingIndex === controller) {
                    pendingIndex = null;
                    indexRequest = null;
                }
                throw error;
            });
        return indexRequest;
    }

    function matureOptions(profile) {
        const aliases = new Map();
        const ambiguous = new Set();
        for (const item of Array.isArray(profile.aliases) ? profile.aliases : []) {
            const {name, accession} = item ?? {};
            if (typeof name !== "string" || !name.trim() || !accessionPattern.test(accession)) continue;
            const key = name.toLowerCase();
            if (aliases.has(accession) && aliases.get(accession).key !== key) ambiguous.add(accession);
            else aliases.set(accession, {name, accession, key});
        }
        for (const accession of ambiguous) aliases.delete(accession);
        return aliases;
    }

    function requestedSettings(aliases, restore) {
        const params = new URLSearchParams(restore ? window.location.search : "");
        const [accession, pathway, topCount = "10", display = "all"] = keys.map(key => params.getAll(key)[0]);
        if (keys.some(key => params.getAll(key).length > 1) || (accession !== undefined && !aliases.has(accession)) ||
            (pathway !== undefined && (!accession || !pathwayPattern.test(pathway))) ||
            !topOptions.has(topCount) || !filterOptions.has(display)) return null;
        return {accession, pathway, topCount, display};
    }

    function updateAddress(state) {
        const url = new URL(window.location.href);
        const choices = state ? [state.alias?.accession, state.selected?.pathway,
            state.topCount !== "10" ? state.topCount : null, state.display !== "all" ? state.display : null] : [];
        keys.forEach((key, i) => {
            if (choices[i]) url.searchParams.set(key, choices[i]);
            else url.searchParams.delete(key);
        });
        if (url.href !== window.location.href) history.replaceState(history.state, "", url);
    }

    function renderAliasOptions(state, prompt = false) {
        const options = [...state.aliases.values()].map(item => new Option(`${item.name} · ${item.accession}`, item.accession));
        if (prompt) {
            const placeholder = new Option("Choose a mature microRNA", "", true, true);
            placeholder.disabled = true;
            options.unshift(placeholder);
        }
        alias.replaceChildren(...options);
        alias.disabled = options.length === 0;
        elements["alias-label"].hidden = options.length === 0;
    }

    function clearDetail() {
        detail.hidden = true;
        elements["pathway-label"].textContent = "";
        elements["pathway-link"].removeAttribute("href");
        elements["pathway-link"].removeAttribute("aria-label");
        metrics.replaceChildren();
        overlap.replaceChildren();
    }

    function clearContent() {
        content.hidden = true;
        controls.hidden = true;
        plot.replaceChildren();
        scale.textContent = "";
        summary.textContent = "";
        unmapped.hidden = true;
        unmapped.open = false;
        elements["unmapped-genes"].replaceChildren();
        if (example) example.hidden = true;
        clearDetail();
    }

    function clear() {
        // Retain completed indexes across feature selections. A late failure
        // from a cancelled fetch must never evict the next request.
        if (pendingIndex) {
            pendingIndex.abort();
            pendingIndex = null;
            indexRequest = null;
        }
        active = null;
        panel.hidden = true;
        clearContent();
        status.textContent = "";
        if (retry) retry.hidden = true;
        alias.replaceChildren();
        elements["alias-label"].hidden = true;
    }

    function showExample() {
        if (example?.hasAttribute("href")) example.hidden = false;
    }

    function scrollToPanel(state) {
        if (!state.scroll) return;
        state.scroll = false;
        requestAnimationFrame(() => {
            if (state === active && !panel.hidden) panel.scrollIntoView({block: "start"});
        });
    }

    function showInvalid(state) {
        clearContent();
        if (retry) retry.hidden = true;
        state.selected = null;
        state.alias = null;
        state.topCount = "10";
        state.display = "all";
        renderAliasOptions(state, true);
        status.textContent = "This enrichment link is invalid for the selected sequence cluster. Choose a mature microRNA to continue.";
        scrollToPanel(state);
    }

    function readProfile(index, item) {
        if (!Object.hasOwn(index.profiles, item.key)) return null;
        const record = index.profiles[item.key];
        if (typeof record?.name !== "string" || record.name.toLowerCase() !== item.key ||
            !Number.isSafeInteger(record.totalTargets) || !Number.isSafeInteger(record.mappedTargets) ||
            record.mappedTargets < 0 || record.mappedTargets > record.totalTargets ||
            record.mappedTargets > index.summary.backgroundGenes || !Array.isArray(record.unmappedGenes) ||
            record.unmappedGenes.length !== record.totalTargets - record.mappedTargets ||
            !record.unmappedGenes.every(gene => genePattern.test(gene?.id) && typeof gene.symbol === "string") ||
            !Array.isArray(record.results)) {
            throw new Error();
        }
        const seen = new Set();
        for (const row of record.results) {
            const pathway = index.pathways[row?.pathway];
            if (!pathwayPattern.test(row?.pathway) || seen.has(row.pathway) || !pathway ||
                typeof pathway.name !== "string" || !pathway.name.trim() || !Number.isSafeInteger(pathway.size) || pathway.size < 1 ||
                !Number.isFinite(row.p) || !Number.isFinite(row.q) || row.p <= 0 || row.p > row.q || row.q > 1 ||
                !Array.isArray(row.overlap) || !row.overlap.length || row.overlap.length > Math.min(pathway.size, record.mappedTargets) ||
                !row.overlap.every(gene => genePattern.test(gene?.id) && typeof gene.symbol === "string")) throw new Error();
            seen.add(row.pathway);
        }
        return record;
    }

    function score(row) {
        return Math.max(0, -Math.log10(row.q));
    }

    function visibleResults(state) {
        const results = state.record.results;
        const filtered = state.display === "significant" ? results.filter(row => row.q < state.index.summary.fdrThreshold) : results;
        return filtered.slice(0, Number(state.topCount));
    }

    function facts(target, entries) {
        target.replaceChildren(...entries.map(([key, label, value, exact]) => {
            const row = node("div");
            const measurement = node("dd", value);
            measurement.dataset.mirnaEnrichMetric = key;
            if (exact !== undefined) {
                measurement.dataset.exactValue = String(exact);
                measurement.title = `${label} ${exact}`;
                measurement.setAttribute("aria-label", `${label} ${exact}`);
            }
            row.append(node("dt", label), measurement);
            return row;
        }));
    }

    function reportedProbability(value) {
        return value < 0.001 ? Number(value.toPrecision(6)).toExponential() : probability.format(value);
    }

    function selectPathway(state, id, share) {
        const selected = state.visible.find(row => row.pathway === id);
        if (!selected) return;
        state.selected = selected;
        for (const button of plot.querySelectorAll("button[data-mirna-enrich-pathway]")) {
            button.setAttribute("aria-pressed", String(button.dataset.mirnaEnrichPathway === selected.pathway));
        }
        const pathway = state.index.pathways[selected.pathway];
        const mapped = state.record.mappedTargets;
        const background = state.index.summary.backgroundGenes;
        const observed = selected.overlap.length;
        const expected = mapped * pathway.size / background;
        const label = elements["pathway-label"];
        const link = elements["pathway-link"];
        label.textContent = pathway.name;
        link.href = `https://reactome.org/content/detail/${selected.pathway}`;
        link.setAttribute("aria-label", `Open ${selected.pathway} in Reactome`);
        facts(metrics, [
            ["raw-p", "Raw p-value", reportedProbability(selected.p), selected.p],
            ["fdr", "FDR", reportedProbability(selected.q), selected.q],
            ["overlap", "Overlap", `${whole.format(observed)} of ${whole.format(pathway.size)}`],
            ["pathway-size", "Pathway genes in background", whole.format(pathway.size)],
            ["mapped-targets", "Mapped target genes", whole.format(mapped)],
            ["background", "Background genes", whole.format(background)],
            ["expected", "Expected overlap", decimal.format(expected)],
            ["fold", "Fold enrichment", `${decimal.format(observed / expected)}×`]
        ]);
        overlap.replaceChildren(...selected.overlap.map(gene => node("li", `${gene.symbol} · ${gene.id}`)));
        detail.hidden = false;
        if (share) updateAddress(state);
    }

    function renderBars(state, preferred, share = false) {
        const rows = visibleResults(state);
        state.visible = rows;
        const maximum = Math.max(1, ...state.record.results.map(score));
        scale.textContent = `−log₁₀(FDR) · 0–${decimal.format(maximum)} across all pathways for this accession`;
        state.selected = null;
        clearDetail();
        plot.replaceChildren(...rows.map(row => {
            const pathway = state.index.pathways[row.pathway];
            const item = node("li");
            const button = node("button", undefined, "mirna-enrich-bar");
            button.type = "button";
            button.dataset.mirnaEnrichPathway = row.pathway;
            button.setAttribute("aria-pressed", "false");
            button.setAttribute("aria-label", `${pathway.name}. ${row.overlap.length} of ${pathway.size} genes overlap. FDR ${row.q}.`);
            const track = node("span", undefined, "mirna-enrich-track");
            track.setAttribute("aria-hidden", "true");
            const fill = node("span", undefined, "mirna-enrich-fill");
            fill.style.setProperty("--mirna-enrich-width", `${100 * score(row) / maximum}%`);
            track.append(fill);
            button.append(node("span", pathway.name, "mirna-enrich-term"), track,
                node("span", `${row.overlap.length}/${pathway.size}`, "mirna-enrich-score"));
            item.append(button);
            return item;
        }));
        if (onResults) onResults({
            mappedTargets: state.record.mappedTargets,
            rows: rows.map(row => ({
                id: row.pathway, name: state.index.pathways[row.pathway].name,
                count: row.overlap.length, p: row.p, q: row.q,
            })),
        });
        status.textContent = rows.length ? "" : state.display === "significant"
            ? "No pathways meet FDR < 0.05. Choose All overlaps to view reported overlaps."
            : "No tested pathways contain mapped targets for this accession.";
        if (rows.length) selectPathway(state, rows.some(row => row.pathway === preferred) ? preferred : rows[0].pathway, false);
        if (share) updateAddress(state);
    }

    function renderCoverage(state) {
        const {record, index} = state;
        summary.textContent = `${whole.format(record.mappedTargets)} of ${whole.format(record.totalTargets)} curated target genes mapped · ` +
            `${whole.format(index.summary.backgroundGenes)} background genes · ` +
            `${whole.format(index.summary.testedPathways)} reference pathways`;
        const genes = record.unmappedGenes;
        elements["unmapped-genes"].replaceChildren(...genes.map(gene => node("li", gene.symbol ? `${gene.symbol} · ${gene.id}` : gene.id)));
        unmapped.hidden = genes.length === 0;
    }

    async function showProfile(state, settings, share = false) {
        const finishLoading = window.MultiSAIDLoading?.start("Loading target enrichment…");
        try {
            const operation = Symbol();
            state.operation = operation;
            state.retry = () => showProfile(state, settings, share);
            clearContent();
            if (retry) retry.hidden = true;
            alias.disabled = true;
            status.textContent = "Loading curated target enrichment…";
            try {
                const index = await readIndex();
                if (state !== active || state.operation !== operation) return;
                const item = settings.accession ? state.aliases.get(settings.accession)
                    : [...state.aliases.values()].find(entry => Object.hasOwn(index.profiles, entry.key)) ?? state.aliases.values().next().value;
                const record = readProfile(index, item);
                Object.assign(state, {alias: item, record, index, topCount: settings.topCount, display: settings.display, selected: null});
                const sufficient = record && record.mappedTargets >= index.summary.minMappedTargets;
                if (settings.pathway && (!sufficient || !visibleResults(state).some(row => row.pathway === settings.pathway))) {
                    showInvalid(state);
                    return;
                }
                renderAliasOptions(state);
                alias.value = item.accession;
                top.value = state.topCount;
                filter.value = state.display;
                if (record) renderCoverage(state);
                if (!record) {
                    status.textContent = `No indexed enrichment input for ${item.name} in this release.`;
                    showExample();
                } else if (!sufficient) {
                    status.textContent = `At least ${index.summary.minMappedTargets} mapped target genes are required for enrichment.`;
                    showExample();
                } else {
                    content.hidden = false;
                    controls.hidden = false;
                    renderBars(state, settings.pathway);
                }
                if (share) updateAddress(state);
                scrollToPanel(state);
            } catch {
                if (state !== active || state.operation !== operation) return;
                clearContent();
                renderAliasOptions(state, true);
                status.textContent = "Curated target enrichment is temporarily unavailable.";
                if (retry) retry.hidden = false;
                scrollToPanel(state);
            }
        } finally {
            finishLoading?.();
        }
    }

    alias.addEventListener("change", () => {
        if (active?.aliases.has(alias.value)) {
            showProfile(active, {accession: alias.value, topCount: active.topCount, display: active.display}, true);
        }
    });
    for (const input of [top, filter]) input.addEventListener("change", () => {
        if (!active || content.hidden) return;
        const preferred = active.selected?.pathway;
        active.topCount = top.value;
        active.display = filter.value;
        renderBars(active, preferred, true);
    });
    plot.addEventListener("click", event => {
        const button = event.target.closest("button[data-mirna-enrich-pathway]");
        if (button && active && !content.hidden) selectPathway(active, button.dataset.mirnaEnrichPathway, true);
    });
    retry?.addEventListener("click", () => active?.retry?.());

    function render(profile, {restore = false} = {}) {
        clear();
        if (!restore) updateAddress(null);
        if (!profile) return;
        const aliases = matureOptions(profile);
        const state = {aliases, topCount: "10", display: "all", scroll: restore && window.location.hash === "#mirna-target-enrichment"};
        active = state;
        panel.hidden = false;
        if (!aliases.size) {
            status.textContent = "No exact mature accession is available for this sequence cluster.";
            showExample();
            scrollToPanel(state);
            return;
        }
        const settings = requestedSettings(aliases, restore);
        if (!settings) {
            showInvalid(state);
            return;
        }
        renderAliasOptions(state);
        showProfile(state, settings);
    }

    return {render, clear};
};
