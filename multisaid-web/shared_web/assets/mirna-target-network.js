"use strict";

window.createMirnaTargetNetwork = function createMirnaTargetNetwork() {
    const elements = Object.fromEntries([
        "network", "alias", "alias-label", "status", "retry", "content", "summary", "gene", "graph", "source-node",
        "nodes", "pages", "previous", "next", "page", "evidence", "evidence-heading", "evidence-rows"
    ].map(name => [name, document.getElementById(`mirna-target-${name}`)]));
    const {network, alias, status, retry, content, summary, gene, nodes, pages, previous, next, page, evidence} = elements;
    const whole = new Intl.NumberFormat();
    const pageSize = 12;
    const accessionPattern = /^MIMAT[0-9]+$/;
    const genePattern = /^ENSG[0-9]{11}$/;
    const pmidPattern = /^[1-9][0-9]{0,9}$/;
    const columns = ["Reported target", "Site (hg38)", "Reporter cell model", "Regulation", "Seed pattern", "Publications"];
    let indexRequest, pendingIndex;
    let current;

    function readIndex() {
        if (indexRequest) return indexRequest;
        const controller = pendingIndex = new AbortController();
        indexRequest = fetch("/data/mirna-targets/target-evidence-v4.json", {signal: controller.signal, headers: {Accept: "application/json"}})
            .then(async response => {
                if (!response.ok) throw new Error();
                const data = await response.json();
                if (data?.schema !== 1 || data.source?.doi !== "10.5281/zenodo.19744622" ||
                    !data.profiles || typeof data.profiles !== "object" || Array.isArray(data.profiles)) throw new Error();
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

    function node(tag, value, className) {
        const element = document.createElement(tag);
        if (value !== undefined) element.textContent = value;
        if (className) element.className = className;
        return element;
    }

    function updateAddress(accession, id) {
        const url = new URL(window.location.href);
        for (const [key, value] of [["target_mirna", accession], ["target_gene", id]]) {
            if (value) url.searchParams.set(key, value);
            else url.searchParams.delete(key);
        }
        if (url.href !== window.location.href) history.replaceState(history.state, "", url);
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

    function requestedSelection(aliases, restore) {
        if (!restore) return {};
        const params = new URLSearchParams(window.location.search);
        const accessions = params.getAll("target_mirna");
        const genes = params.getAll("target_gene");
        const [accession] = accessions;
        const [id] = genes;
        if (accessions.length > 1 || genes.length > 1 || (accession !== undefined && !aliases.has(accession)) ||
            (id !== undefined && (!accession || !genePattern.test(id)))) return null;
        return {accession, id};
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

    function clearContent() {
        content.hidden = true;
        evidence.hidden = true;
        pages.hidden = true;
        summary.textContent = "";
        elements["source-node"].textContent = "";
        elements["evidence-heading"].textContent = "";
        elements["evidence-rows"].replaceChildren();
        nodes.replaceChildren();
        gene.replaceChildren();
    }

    function clear() {
        // Retain completed indexes across feature selections. A late failure
        // from a cancelled fetch must never evict the next request.
        if (pendingIndex) {
            pendingIndex.abort();
            pendingIndex = null;
            indexRequest = null;
        }
        current = null;
        network.hidden = true;
        status.textContent = "";
        if (retry) retry.hidden = true;
        alias.replaceChildren();
        elements["alias-label"].hidden = true;
        clearContent();
    }

    function jumpToPanel(state) {
        if (!state.scroll) return;
        state.scroll = false;
        requestAnimationFrame(() => {
            if (current === state && !network.hidden) network.scrollIntoView({block: "start"});
        });
    }

    function showInvalid(state) {
        clearContent();
        if (retry) retry.hidden = true;
        state.alias = null;
        state.targets = [];
        state.selected = null;
        renderAliasOptions(state, true);
        status.textContent = "This target link is invalid for the selected sequence cluster. Choose a mature microRNA to continue.";
        jumpToPanel(state);
    }

    function readTargets(index, item) {
        if (!Object.hasOwn(index.profiles, item.key)) return [];
        const profile = index.profiles[item.key];
        if (typeof profile?.name !== "string" || profile.name.toLowerCase() !== item.key || !Array.isArray(profile.targets)) {
            throw new Error();
        }
        const identifiers = new Set();
        for (const target of profile.targets) {
            if (!genePattern.test(target?.id) || identifiers.has(target.id) || typeof target.symbol !== "string" ||
                !target.symbol.trim() || !Array.isArray(target.evidence) || !target.evidence.length ||
                !target.evidence.every(record => record && ["Up", "Down"].includes(record.regulation) && Array.isArray(record.pmids))) {
                throw new Error();
            }
            identifiers.add(target.id);
        }
        return profile.targets;
    }

    function renderNodes(state) {
        const first = state.page * pageSize;
        const last = Math.min(first + pageSize, state.targets.length);
        const selected = state.selected?.id;
        nodes.replaceChildren(...state.targets.slice(first, last).map(target => {
            const item = node("li", undefined, "mirna-target-node");
            const button = node("button", target.symbol);
            button.type = "button";
            button.dataset.mirnaTargetGene = target.id;
            button.setAttribute("aria-label", `Inspect ${target.symbol} (${target.id})`);
            button.setAttribute("aria-pressed", String(target.id === selected));
            item.append(button);
            return item;
        }));
        pages.hidden = state.targets.length <= pageSize;
        page.textContent = `Targets ${whole.format(first + 1)}–${whole.format(last)} of ${whole.format(state.targets.length)}`;
        previous.disabled = first === 0;
        next.disabled = last === state.targets.length;
    }

    function renderEvidence(target) {
        elements["evidence-heading"].textContent = `${target.symbol} · ${target.id}`;
        elements["evidence-rows"].replaceChildren(...target.evidence.map(record => {
            const row = node("tr");
            row.setAttribute("role", "row");
            const values = [record.reportedTarget, record.site, record.cellType, record.regulation, record.seedPattern, ""];
            values.forEach((value, i) => {
                const field = node("td", typeof value === "string" && value.trim() ? value : "Not reported");
                field.setAttribute("role", "cell");
                field.dataset.label = columns[i];
                if (i === columns.length - 1) {
                    const citations = record.pmids.filter(id => typeof id === "string" && pmidPattern.test(id));
                    if (citations.length) {
                        field.replaceChildren();
                        citations.forEach((id, index) => {
                            if (index) field.append(", ");
                            const link = node("a", `PMID ${id}`);
                            link.href = `https://pubmed.ncbi.nlm.nih.gov/${id}/`;
                            field.append(link);
                        });
                    }
                }
                row.append(field);
            });
            return row;
        }));
        evidence.hidden = false;
    }

    function selectGene(state, id, share) {
        const index = state.targets.findIndex(target => target.id === id);
        if (index < 0) return;
        const target = state.targets[index];
        const targetPage = Math.floor(index / pageSize);
        state.selected = target;
        gene.value = target.id;
        if (state.page !== targetPage) {
            state.page = targetPage;
            renderNodes(state);
        } else {
            for (const button of nodes.querySelectorAll("button[data-mirna-target-gene]")) {
                button.setAttribute("aria-pressed", String(button.dataset.mirnaTargetGene === target.id));
            }
        }
        renderEvidence(target);
        if (share) updateAddress(state.alias.accession, target.id);
    }

    async function showTargets(state, selection, share = false) {
        const finishLoading = window.MultiSAIDLoading?.start("Loading the target network…");
        try {
            const operation = Symbol();
            state.operation = operation;
            state.retry = () => showTargets(state, selection, share);
            clearContent();
            if (retry) retry.hidden = true;
            status.textContent = "Loading curated target evidence…";
            alias.disabled = true;
            try {
                const index = await readIndex();
                if (current !== state || state.operation !== operation) return;
                const item = selection.accession ? state.aliases.get(selection.accession)
                    : [...state.aliases.values()].find(entry => Object.hasOwn(index.profiles, entry.key)) ?? state.aliases.values().next().value;
                const targets = readTargets(index, item);
                if (selection.id && !targets.some(target => target.id === selection.id)) {
                    showInvalid(state);
                    return;
                }
                renderAliasOptions(state);
                alias.value = item.accession;
                state.alias = item;
                state.targets = targets;
                state.page = 0;
                state.selected = null;
                if (!targets.length) {
                    status.textContent = `No indexed target evidence for ${item.name} in this release.`;
                    if (share) updateAddress(item.accession, null);
                    jumpToPanel(state);
                    return;
                }
                status.textContent = "";
                elements["source-node"].textContent = `${item.name} · ${item.accession}`;
                const count = targets.reduce((sum, target) => sum + target.evidence.length, 0);
                summary.textContent = `${whole.format(targets.length)} target ${targets.length === 1 ? "gene" : "genes"} · ` +
                    `${whole.format(count)} evidence ${count === 1 ? "record" : "records"}`;
                gene.replaceChildren(...targets.map(target => new Option(`${target.symbol} · ${target.id}`, target.id)));
                content.hidden = false;
                renderNodes(state);
                selectGene(state, selection.id ?? targets[0].id, share);
                jumpToPanel(state);
            } catch {
                if (current !== state || state.operation !== operation) return;
                status.textContent = "Curated target evidence is temporarily unavailable.";
                if (retry) retry.hidden = false;
                jumpToPanel(state);
            }
        } finally {
            finishLoading?.();
        }
    }

    alias.addEventListener("change", () => {
        if (current?.aliases.has(alias.value)) showTargets(current, {accession: alias.value}, true);
    });
    gene.addEventListener("change", () => {
        if (current && !content.hidden) selectGene(current, gene.value, true);
    });
    nodes.addEventListener("click", event => {
        const button = event.target.closest("button[data-mirna-target-gene]");
        if (button && current && !content.hidden) selectGene(current, button.dataset.mirnaTargetGene, true);
    });
    previous.addEventListener("click", () => {
        if (current?.page > 0 && !content.hidden) {
            current.page--;
            renderNodes(current);
        }
    });
    next.addEventListener("click", () => {
        if (current && !content.hidden && (current.page + 1) * pageSize < current.targets.length) {
            current.page++;
            renderNodes(current);
        }
    });
    retry?.addEventListener("click", () => current?.retry?.());

    function render(profile, {restore = false} = {}) {
        clear();
        if (!restore) updateAddress(null, null);
        if (!profile) return;
        const aliases = matureOptions(profile);
        const state = {aliases, scroll: restore && window.location.hash === "#mirna-target-network"};
        current = state;
        network.hidden = false;
        if (!aliases.size) {
            status.textContent = "No exact mature accession is available for this sequence cluster.";
            jumpToPanel(state);
            return;
        }
        const selection = requestedSelection(aliases, restore);
        if (!selection) {
            showInvalid(state);
            return;
        }
        renderAliasOptions(state);
        showTargets(state, selection);
    }

    return {render, clear};
};
