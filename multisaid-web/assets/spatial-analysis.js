"use strict";

(() => {
    const shell = document.querySelector("[data-st-shell]");
    const live = shell?.querySelector("[data-st-live]");
    if (!live) return;

    const page = live.dataset.stLive;
    const url = new URL(location.href);
    const status = live.querySelector("[role=status]");
    const dataset = url.searchParams.get("dataset") || url.searchParams.get("id");
    const registeredId = dataset?.match(/^human:GSE312129:(SSC[1-9][0-9]*)$/)?.[1];
    const gene = url.searchParams.get("gene");
    const controls = {
        molecular: [],
        architecture: ["spatial-tissue"],
        interactions: ["spatial-tissue", "spatial-pair"],
        regions: ["spatial-regions"],
        "cross-study": ["spatial-patterns"]
    };

    function loadScript(name) {
        return new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.src = `/assets/${name}.js?v=20261201-st-demo`;
            script.onload = resolve;
            script.onerror = () => reject(new Error("Could not load the registered spatial tools."));
            document.head.append(script);
        });
    }

    async function mountReviewer() {
        const finishLoading = window.MultiSAIDLoading?.start("Loading the spatial reviewer…");
        try {
            const response = await fetch("/review/spatial/");
            if (!response.ok) throw new Error("Could not load the registered spatial tools.");
            const source = new DOMParser().parseFromString(await response.text(), "text/html");
            const fragment = document.createDocumentFragment();
            const tools = document.createElement("div");
            tools.className = "spatial-review st-live-tools";
            tools.dataset.spatialChapter = page;
            for (const name of ["catalog", "form", "status", "result"]) {
                const block = source.getElementById(`spatial-${name}`);
                if (!block) throw new Error("The registered spatial tools have an unexpected layout.");
                fragment.append(document.importNode(block, true));
            }
            tools.append(fragment);
            const find = selector => tools.querySelector(selector);
            if (dataset) tools.dataset.requestedSlide = registeredId || dataset;
            if (gene && /^[a-z0-9][a-z0-9_.-]{0,63}$/i.test(gene)) find("#spatial-query").value = gene;
            if (page === "molecular" || page === "architecture") {
                const zoom = document.createElement("div");
                zoom.className = "st-map-zoom";
                zoom.setAttribute("role", "group");
                zoom.setAttribute("aria-label", "Tissue map zoom");
                for (const [action, label] of [["in", "Zoom +"], ["out", "Zoom −"], ["reset", "Reset zoom"]]) {
                    const button = document.createElement("button");
                    button.type = "button";
                    button.className = "secondary";
                    button.dataset.stMapZoom = action;
                    button.textContent = label;
                    zoom.append(button);
                }
                find(".spatial-map-toolbar").prepend(zoom);
            }
            if (page === "architecture") {
                tools.dataset.initialLayer = "histology";
                find("#spatial-tissue-panel").open = true;
            } else if (page === "interactions") {
                find("#spatial-pair-panel").open = true;
            } else if (page === "regions") {
                find("#spatial-region-clear").textContent = "Clear ROIs";
            } else if (page === "cross-study") {
                find(".spatial-result-grid").hidden = true;
                const pairing = find("#spatial-patterns-panel");
                pairing.open = true;
                const summary = pairing.querySelector("summary");
                summary.lastChild.textContent = "Paired expression maps";
                const second = find("#spatial-patterns-slide");
                const secondLabel = second.closest("label");
                secondLabel.firstChild.textContent = "Second sample";
                second.setAttribute("form", "spatial-patterns-form");
                find("#spatial-slide").closest("label").firstChild.textContent = "First sample";
                find("#spatial-query").closest("label").before(secondLabel);
            }
            await Promise.all(controls[page].map(loadScript));
            status.hidden = true;
            live.append(tools);
            await loadScript("spatial-review");
        } finally {
            finishLoading?.();
        }
    }

    function renderPanels(sample) {
        window.MultiSAIDSpatialPanels?.mount(shell, sample);
        const slot = shell.querySelector("[data-st-live-slot]");
        if (slot && !slot.contains(live)) slot.replaceChildren(live);
    }

    const selected = registeredId || dataset;
    renderPanels(/^SSC[1-9][0-9]*$/.test(selected || "") ? { sample: selected, platform: "Visium" } : selected);
    document.addEventListener("multisaid:spatial-slide", event => renderPanels(event.detail));
    mountReviewer().catch(error => {
        status.hidden = false;
        status.textContent = error.message;
    });
})();
